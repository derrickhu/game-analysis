/**
 * AI 投放中心 — 消耗与真实归因融合层：
 *  1) 兼容腾讯广告/巨量引擎 CSV 报表导入，并自动同步全局 `channel_cost_ledger`；
 *  2) 自动接通既有 `tencent_ads_daily_reports_raw` -> `ua_ad_daily_metrics`（告别双轨割裂）；
 *  3) 自动用真实归因表 `attributed_user_daily` + `user_attribution` 回填每条计划的真新增、真次留（D1）、真 D1/D7 变现收入；
 *  4) 聚合单计划双口径 ROAS、CTR 衰减（5 天素材疲劳）与健康分。
 */
import type mysql from 'mysql2/promise';
import { resolveCanonicalGameKey } from '../../shared/games';
import {
  UA_PLATFORM_META,
  allocateCohortProportionally,
  parseAdPlatformCsv,
  type UaCampaignMetricsSummary,
  type UaCampaignRecord,
  type UaDailyMetricRecord,
  type UaPlatform,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import { replaceSyncedChannelCosts } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { ensureUaAdCenterTables } from './accounts';
import { fetchOceanEngineDailyAdvertiserReport, refreshPlatformAccessToken } from './adapters';
import { decryptCredentialsPayload, encryptCredentialsPayload } from './crypto';
import { addDays, cleanNum, cleanStr, cleanUaPlatform, recordUaAuditLog, round2, round4 } from './schema';

/**
 * 导入腾讯广告 / 巨量引擎 CSV 报表，并自动同步全局 `channel_cost_ledger`。
 */
export async function importUaCsvMetrics(input: {
  platform: UaPlatform;
  game_key: string;
  account_id?: number | null;
  campaign_id?: number | null;
  csv_text: string;
  sync_cost_ledger?: boolean;
}): Promise<{
  imported: number;
  skipped: number;
  errors: string[];
  total_spend_cny: number;
  synced_cost_rows: number;
}> {
  await ensureUaAdCenterTables();
  const parsed = parseAdPlatformCsv(input.csv_text);
  if (parsed.errors.length > 0 && parsed.rows.length === 0) {
    return { imported: 0, skipped: parsed.skipped, errors: parsed.errors, total_spend_cny: 0, synced_cost_rows: 0 };
  }

  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const rawGameKey = cleanStr(input.game_key, 64);
  if (!rawGameKey) throw new Error('导入 CSV 必须明确指定所属游戏 game_key');
  const gameKey = resolveCanonicalGameKey(rawGameKey);
  const now = Date.now();

  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, campaign_name FROM ua_campaigns WHERE platform = ? AND game_key = ?`,
    [platform, gameKey],
  );
  const campNameToId = new Map<string, number>();
  for (const r of campRows) {
    campNameToId.set(cleanStr(r.campaign_name, 191), Number(r.id));
  }

  let totalSpend = 0;
  const spendByDate = new Map<string, number>();

  for (const row of parsed.rows) {
    const matchedCampId = input.campaign_id || campNameToId.get(row.campaign_name) || null;
    totalSpend += row.spend_cny;
    spendByDate.set(row.metric_date, round2((spendByDate.get(row.metric_date) || 0) + row.spend_cny));

    await pool.query(
      `INSERT INTO ua_ad_daily_metrics (
         metric_date, platform, account_id, campaign_id, campaign_name, game_key, creative_id,
         spend_cny, cash_spend_cny, incentive_spend_cny, impressions, clicks,
         platform_conversions, attributed_new_users, d1_retained_users,
         d1_revenue_cny, d7_revenue_cny, source, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'csv_import', ?)
       ON DUPLICATE KEY UPDATE
         account_id = COALESCE(VALUES(account_id), account_id),
         campaign_id = COALESCE(VALUES(campaign_id), campaign_id),
         spend_cny = VALUES(spend_cny),
         cash_spend_cny = VALUES(cash_spend_cny),
         incentive_spend_cny = VALUES(incentive_spend_cny),
         impressions = VALUES(impressions),
         clicks = VALUES(clicks),
         platform_conversions = VALUES(platform_conversions),
         d1_revenue_cny = GREATEST(d1_revenue_cny, VALUES(d1_revenue_cny)),
         d7_revenue_cny = GREATEST(d7_revenue_cny, VALUES(d7_revenue_cny)),
         updated_at = VALUES(updated_at)`,
      [
        row.metric_date,
        platform,
        input.account_id || null,
        matchedCampId,
        row.campaign_name,
        gameKey,
        row.creative_id,
        row.spend_cny,
        row.cash_spend_cny,
        row.incentive_spend_cny,
        row.impressions,
        row.clicks,
        row.platform_conversions,
        row.d1_revenue_cny,
        row.d7_revenue_cny,
        now,
      ],
    );
  }

  let syncedCostRows = 0;
  if (input.sync_cost_ledger !== false && spendByDate.size > 0) {
    const channelGroup =
      platform === 'tencent_ads' || platform === 'wx_mp_boost' ? 'paid_wechat' : 'paid_douyin';
    const costItems = Array.from(spendByDate.entries())
      .filter(([, amt]) => amt > 0)
      .map(([dateKey, amt]) => ({
        date_key: dateKey,
        game_key: gameKey,
        channel_group: channelGroup,
        channel: UA_PLATFORM_META[platform].shortLabel,
        cost_type: platform === 'wx_mp_boost' ? 'video_boost' : 'ad_spend',
        cost_cny: amt,
        note: `AI 投放中心 CSV 导入同步（${parsed.rows.length} 行）`,
      }));
    if (costItems.length > 0) {
      const res = await replaceSyncedChannelCosts(costItems, gameKey, 'ua_csv_import').catch(() => ({
        inserted: 0,
        ids: [],
      }));
      syncedCostRows = res.inserted;
    }
  }

  // 导入后顺带用真实归因队列补充真次留与 D1/D7 变现
  await enrichUaMetricsWithAttribution(14).catch(() => undefined);

  await recordUaAuditLog({
    entity_type: 'metrics',
    entity_id: `${platform}:${gameKey}`,
    action: 'import_csv',
    actor: '负责人',
    after: { rows: parsed.rows.length, total_spend_cny: round2(totalSpend) },
    note: `导入 ${platform} CSV 报表 ${parsed.rows.length} 行，总消耗 ¥${round2(totalSpend)}`,
  });

  return {
    imported: parsed.rows.length,
    skipped: parsed.skipped,
    errors: parsed.errors,
    total_spend_cny: round2(totalSpend),
    synced_cost_rows: syncedCostRows,
  };
}

/**
 * 自动将老拉数管线落盘的 `tencent_ads_daily_reports_raw` 实时同步进 `ua_ad_daily_metrics`（彻底打通双轨）。
 * 同日同账户若同时存在多种 `report_level`（例如旧的 ADGROUP 与新的 ADVERTISER），仅采纳最新 `updated_at` 对应的层级以防重复计费。
 */
export async function syncTencentAdsRawToUaMetrics(days = 14): Promise<{
  synced_rows: number;
  total_spend_cny: number;
  error?: string;
}> {
  if (!isMysqlMode()) return { synced_rows: 0, total_spend_cny: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Math.trunc(days) || 14));
  const fromDate = addDays(toShanghaiDateKey(Date.now()), -(windowDays - 1));

  let rawRows: mysql.RowDataPacket[] = [];
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, account_id, report_level, date_key, adgroup_id, adgroup_name,
              cost_cny, impression, click, activation, updated_at
         FROM tencent_ads_daily_reports_raw
        WHERE date_key >= ?`,
      [fromDate],
    );
    rawRows = rows;
  } catch (err) {
    const code = (err as { code?: string } | null)?.code;
    if (code === 'ER_NO_SUCH_TABLE') {
      return { synced_rows: 0, total_spend_cny: 0 };
    }
    const message = err instanceof Error ? err.message : String(err);
    console.error('[ua-ad-center] syncTencentAdsRawToUaMetrics failed:', message);
    return { synced_rows: 0, total_spend_cny: 0, error: message };
  }
  if (!rawRows.length) return { synced_rows: 0, total_spend_cny: 0 };

  // 同一 (game_key, account_id, date_key) 若历史混存多个 report_level，仅保留最新写入层级防重复汇总
  const latestLevelBySlot = new Map<string, { reportLevel: string; updatedAt: number }>();
  for (const r of rawRows) {
    const slot = `${cleanStr(r.game_key, 64)}|${cleanStr(r.account_id, 64)}|${cleanStr(r.date_key, 16)}`;
    const lvl = cleanStr(r.report_level, 64) || 'REPORT_LEVEL_ADVERTISER';
    const ts = cleanNum(r.updated_at);
    const prev = latestLevelBySlot.get(slot);
    if (!prev || ts > prev.updatedAt || (ts === prev.updatedAt && lvl === 'REPORT_LEVEL_ADGROUP')) {
      latestLevelBySlot.set(slot, { reportLevel: lvl, updatedAt: ts });
    }
  }
  const dedupedRows = rawRows.filter((r) => {
    const slot = `${cleanStr(r.game_key, 64)}|${cleanStr(r.account_id, 64)}|${cleanStr(r.date_key, 16)}`;
    const lvl = cleanStr(r.report_level, 64) || 'REPORT_LEVEL_ADVERTISER';
    return latestLevelBySlot.get(slot)?.reportLevel === lvl;
  });

  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, advertiser_id FROM ua_ad_accounts WHERE platform = 'tencent_ads'`,
  );
  const advToAccId = new Map<string, number>();
  for (const r of accRows) {
    const adv = cleanStr(r.advertiser_id, 64);
    if (adv) advToAccId.set(adv, Number(r.id));
  }

  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, remote_campaign_id, campaign_name, funding_source FROM ua_campaigns WHERE platform = 'tencent_ads'`,
  );
  const remoteToCamp = new Map<string, { id: number; funding: string }>();
  const nameToCamp = new Map<string, { id: number; funding: string }>();
  for (const r of campRows) {
    const info = { id: Number(r.id), funding: cleanStr(r.funding_source, 32) };
    const rid = cleanStr(r.remote_campaign_id, 128);
    const cname = cleanStr(r.campaign_name, 191);
    if (rid) remoteToCamp.set(rid, info);
    if (cname) nameToCamp.set(cname, info);
  }

  const now = Date.now();
  let synced = 0;
  let totalSpend = 0;

  // 若某个 (date_key, game_key) 已存在广告组级（REPORT_LEVEL_ADGROUP）精确消耗，清除旧账户级汇总行防双算
  const adgroupSlots = new Set<string>();
  for (const r of dedupedRows) {
    if (cleanStr(r.report_level, 64) === 'REPORT_LEVEL_ADGROUP' && cleanStr(r.date_key, 16) && cleanStr(r.game_key, 64)) {
      adgroupSlots.add(`${cleanStr(r.date_key, 16)}|${resolveCanonicalGameKey(cleanStr(r.game_key, 64))}`);
    }
  }
  for (const slot of adgroupSlots) {
    const [dKey, gKey] = slot.split('|');
    await pool
      .query(
        `DELETE FROM ua_ad_daily_metrics
          WHERE metric_date = ? AND platform = 'tencent_ads' AND game_key = ?
            AND campaign_id IS NULL AND campaign_name LIKE '腾讯广告账户_%' AND source = 'api_sync'`,
        [dKey, gKey],
      )
      .catch(() => undefined);
  }

  for (const r of dedupedRows) {
    const dateKey = cleanStr(r.date_key, 16);
    const rawGame = cleanStr(r.game_key, 64);
    if (!rawGame) continue;
    const gameKey = resolveCanonicalGameKey(rawGame);
    const adgroupId = cleanStr(r.adgroup_id, 128);
    const campName = cleanStr(r.adgroup_name, 191) || (adgroupId && adgroupId !== 'account' ? `腾讯计划_${adgroupId}` : `腾讯广告账户_${r.account_id}`);
    const matched = remoteToCamp.get(adgroupId) || nameToCamp.get(campName) || null;
    const accId = advToAccId.get(cleanStr(r.account_id, 64)) || null;
    const spend = round2(Math.max(0, cleanNum(r.cost_cny)));
    const isInc = matched?.funding === 'incentive_credit';
    const cashSpend = isInc ? 0 : spend;
    const incSpend = isInc ? spend : 0;
    const imp = Math.max(0, Math.round(cleanNum(r.impression)));
    const clk = Math.max(0, Math.round(cleanNum(r.click)));
    const conv = Math.max(0, Math.round(cleanNum(r.activation)));
    totalSpend += spend;

    await pool.query(
      `INSERT INTO ua_ad_daily_metrics (
         metric_date, platform, account_id, campaign_id, campaign_name, game_key, creative_id,
         spend_cny, cash_spend_cny, incentive_spend_cny, impressions, clicks,
         platform_conversions, attributed_new_users, d1_retained_users,
         d1_revenue_cny, d7_revenue_cny, source, updated_at
       ) VALUES (?, 'tencent_ads', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 'api_sync', ?)
       ON DUPLICATE KEY UPDATE
         account_id = COALESCE(VALUES(account_id), account_id),
         campaign_id = COALESCE(VALUES(campaign_id), campaign_id),
         spend_cny = VALUES(spend_cny),
         cash_spend_cny = VALUES(cash_spend_cny),
         incentive_spend_cny = VALUES(incentive_spend_cny),
         impressions = VALUES(impressions),
         clicks = VALUES(clicks),
         platform_conversions = VALUES(platform_conversions),
         source = 'api_sync',
         updated_at = VALUES(updated_at)`,
      [dateKey, accId, matched?.id || null, campName, gameKey, spend, cashSpend, incSpend, imp, clk, conv, now],
    );
    synced += 1;
  }

  return { synced_rows: synced, total_spend_cny: round2(totalSpend) };
}

/**
 * 自动通过巨量引擎 OpenAPI 拉取所有已连接巨量广告主近 N 天分日消耗报表并落库 `ua_ad_daily_metrics`。
 * 遇 Token 过期自动尝试 `refresh_token` 续期并写回加密凭证。
 */
export async function syncOceanEngineLiveMetrics(days = 14): Promise<{
  accounts_scanned: number;
  synced_rows: number;
  total_spend_cny: number;
  errors: string[];
}> {
  if (!isMysqlMode()) return { accounts_scanned: 0, synced_rows: 0, total_spend_cny: 0, errors: [] };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Math.trunc(days) || 14));
  const endDate = toShanghaiDateKey(Date.now());
  const startDate = addDays(endDate, -(windowDays - 1));
  const now = Date.now();

  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_ad_accounts WHERE platform = 'ocean_engine' AND advertiser_id <> ''`,
  );
  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, game_key, account_id, remote_campaign_id, campaign_name, targeting_json, notes FROM ua_campaigns WHERE platform = 'ocean_engine'`,
  );
  const campByRemoteId = new Map<string, { id: number; game_key: string; campaign_name: string }>();
  const campByProjectId = new Map<string, { id: number; game_key: string; campaign_name: string }>();
  const gamesByAcc = new Map<number, Map<string, { id: number; game_key: string; campaign_name: string }>>();
  for (const c of campRows) {
    const aid = Number(c.account_id || 0);
    const info = {
      id: Number(c.id),
      game_key: resolveCanonicalGameKey(cleanStr(c.game_key, 32)),
      campaign_name: cleanStr(c.campaign_name, 128),
    };
    const rid = cleanStr(c.remote_campaign_id, 128);
    if (rid) campByRemoteId.set(rid, info);
    let projId = '';
    try {
      const t = typeof c.targeting_json === 'string' ? JSON.parse(c.targeting_json) : c.targeting_json;
      if (t && typeof t === 'object' && t.ocean_project_id) projId = String(t.ocean_project_id).trim();
    } catch {
      // ignore
    }
    if (!projId && typeof c.notes === 'string') {
      const m = c.notes.match(/project_id=(\d+)/);
      if (m) projId = m[1];
    }
    if (projId) campByProjectId.set(projId, info);
    if (aid > 0) {
      const gMap = gamesByAcc.get(aid) || new Map();
      if (!gMap.has(info.game_key)) gMap.set(info.game_key, info);
      gamesByAcc.set(aid, gMap);
    }
  }

  let syncedRows = 0;
  let totalSpend = 0;
  const errors: string[] = [];

  for (const row of accRows) {
    const accId = Number(row.id);
    const advId = cleanStr(row.advertiser_id, 64);
    const creds = decryptCredentialsPayload(row.credentials_json);
    let accessToken = String(creds.access_token || '').trim();
    if (!accessToken) continue;

    let report = await fetchOceanEngineDailyAdvertiserReport({
      accessToken,
      advertiserId: advId,
      startDate,
      endDate,
    });
    if (!report.ok && report.token_expired && creds.refresh_token) {
      const refreshed = await refreshPlatformAccessToken({ platform: 'ocean_engine', credentials: creds });
      if (refreshed.ok && refreshed.access_token) {
        accessToken = refreshed.access_token;
        const nextCreds = {
          ...creds,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || creds.refresh_token,
          token_expires_at: refreshed.expires_at,
        };
        await pool.query(
          `UPDATE ua_ad_accounts SET credentials_json = ?, status = 'connected', updated_at = ? WHERE id = ?`,
          [encryptCredentialsPayload(nextCreds), now, accId],
        );
        report = await fetchOceanEngineDailyAdvertiserReport({
          accessToken,
          advertiserId: advId,
          startDate,
          endDate,
        });
      }
    }
    if (!report.ok) {
      errors.push(`AD-${advId}: ${report.message}`);
      continue;
    }

    const accGames = gamesByAcc.get(accId);
    // 只有当该巨量主户名下仅映射唯一一款游戏时，账户级汇总消耗才可安全归属；多款游戏共用主户且未返回项目维度时一律标 unmapped 防串账
    const singleAccGame = accGames && accGames.size === 1 ? Array.from(accGames.values())[0] : null;
    for (const r of report.rows) {
      const byPromo = r.promotion_id ? campByRemoteId.get(r.promotion_id) : undefined;
      const byProj = !byPromo && r.project_id ? (campByProjectId.get(r.project_id) || campByRemoteId.get(r.project_id)) : undefined;
      const linkedCamp = byPromo || byProj || (report.granularity === 'advertiser' ? singleAccGame : null);
      const gameKey = linkedCamp?.game_key || 'unmapped';
      const campName =
        linkedCamp?.campaign_name ||
        (r.promotion_id ? `巨量广告 ${r.promotion_id}` : r.project_id ? `巨量项目 ${r.project_id}` : `巨量引擎 AD-${advId}`);
      totalSpend += r.spend_cny;
      await pool.query(
        `INSERT INTO ua_ad_daily_metrics (
           metric_date, platform, account_id, campaign_id, campaign_name, game_key, creative_id,
           spend_cny, cash_spend_cny, incentive_spend_cny, impressions, clicks,
           platform_conversions, attributed_new_users, d1_retained_users, d1_revenue_cny, d7_revenue_cny,
           source, updated_at
         ) VALUES (?, 'ocean_engine', ?, ?, ?, ?, '', ?, ?, 0, ?, ?, ?, 0, 0, 0, 0, 'api_sync', ?)
         ON DUPLICATE KEY UPDATE
           account_id = COALESCE(VALUES(account_id), account_id),
           campaign_id = COALESCE(VALUES(campaign_id), campaign_id),
           spend_cny = VALUES(spend_cny),
           cash_spend_cny = VALUES(cash_spend_cny),
           impressions = VALUES(impressions),
           clicks = VALUES(clicks),
           platform_conversions = VALUES(platform_conversions),
           source = 'api_sync',
           updated_at = VALUES(updated_at)`,
        [
          r.metric_date,
          accId,
          linkedCamp?.id || null,
          campName,
          gameKey,
          r.spend_cny,
          r.spend_cny,
          r.impressions,
          r.clicks,
          r.conversions,
          now,
        ],
      );
      syncedRows += 1;
    }
  }

  return {
    accounts_scanned: accRows.length,
    synced_rows: syncedRows,
    total_spend_cny: round2(totalSpend),
    errors,
  };
}

/**
 * 用 GameOS 真实归因表 `attributed_user_daily` 回填 `ua_ad_daily_metrics` 的真新增、真 D1 留存与真 D1/D7 变现收入。
 * 按 (metric_date, game_key, platform) 聚合真实付费渠道队列（channel_group IN ('paid_wechat','paid_douyin')），
 * 按同日花费权重精准分摊回每条投放指标行，彻底消除 `d1_retained_users = 0` 的盲区。
 */
export async function enrichUaMetricsWithAttribution(days = 14): Promise<{
  updated_rows: number;
  cohorts_matched: number;
}> {
  if (!isMysqlMode()) return { updated_rows: 0, cohorts_matched: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Math.trunc(days) || 14));
  const fromDate = addDays(toShanghaiDateKey(Date.now()), -(windowDays - 1));

  // 查询近 N 天在 attributed_user_daily 中按注册首日 (first_seen_date) 聚合的真实付费队列留存与收入
  let cohortRows: mysql.RowDataPacket[] = [];
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT
          game_key,
          first_seen_date AS cohort_date,
          CASE
            WHEN channel_group = 'paid_douyin'
              OR analytics_platform = 'douyin'
              OR LOWER(provider) LIKE '%ocean%'
              OR LOWER(provider) LIKE '%douyin%'
              OR LOWER(provider) LIKE '%juliang%'
              OR LOWER(provider) LIKE '%bytedance%'
              THEN 'ocean_engine'
            ELSE 'tencent_ads'
          END AS ua_platform,
          COUNT(DISTINCT CASE WHEN date_key = first_seen_date THEN user_key END) AS new_users,
          COUNT(DISTINCT CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN user_key END) AS d1_retained,
          -- 严格行业队列口径：首日变现（D0，注册当日）= DATEDIFF = 0；7日累计变现（D0~D6 共7个自然日）= BETWEEN 0 AND 6
          SUM(CASE WHEN DATEDIFF(date_key, first_seen_date) = 0 THEN ad_revenue_estimated_cny ELSE 0 END) AS d1_rev,
          SUM(CASE WHEN DATEDIFF(date_key, first_seen_date) BETWEEN 0 AND 6 THEN ad_revenue_estimated_cny ELSE 0 END) AS d7_rev
        FROM attributed_user_daily
       WHERE first_seen_date >= ?
         AND (
           channel_group IN ('paid_wechat', 'paid_douyin', 'paid_ua')
           OR attribution_type IN ('click', 'click_id')
           OR LOWER(provider) IN ('tencent_ads', 'gdt', 'ocean_engine', 'oceanengine', 'douyin_ads', 'juliang', 'bytedance')
         )
       GROUP BY game_key, first_seen_date, ua_platform`,
      [fromDate],
    );
    cohortRows = rows;
  } catch {
    return { updated_rows: 0, cohorts_matched: 0 };
  }
  if (!cohortRows.length) return { updated_rows: 0, cohorts_matched: 0 };

  const cohortMap = new Map<
    string,
    { newUsers: number; d1Retained: number; d1Rev: number; d7Rev: number }
  >();
  for (const r of cohortRows) {
    const g = resolveCanonicalGameKey(cleanStr(r.game_key, 64));
    const d = cleanStr(r.cohort_date, 16);
    const p = cleanStr(r.ua_platform, 32);
    if (!g || !d) continue;
    cohortMap.set(`${d}|${g}|${p}`, {
      newUsers: Math.round(cleanNum(r.new_users)),
      d1Retained: Math.round(cleanNum(r.d1_retained)),
      d1Rev: round2(cleanNum(r.d1_rev)),
      d7Rev: round2(cleanNum(r.d7_rev)),
    });
  }

  const [metricRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, metric_date, game_key, platform, spend_cny, platform_conversions
       FROM ua_ad_daily_metrics
      WHERE metric_date >= ?`,
    [fromDate],
  );
  if (!metricRows.length) return { updated_rows: 0, cohorts_matched: cohortMap.size };

  // 按 (date, game, bucketPlatform) 分组，按当日花费或转化占比将真实归因队列回填
  const groups = new Map<string, mysql.RowDataPacket[]>();
  for (const m of metricRows) {
    const g = resolveCanonicalGameKey(cleanStr(m.game_key, 64));
    const d = cleanStr(m.metric_date, 16);
    const p = cleanStr(m.platform, 32) === 'ocean_engine' ? 'ocean_engine' : 'tencent_ads';
    const key = `${d}|${g}|${p}`;
    const arr = groups.get(key) || [];
    arr.push(m);
    groups.set(key, arr);
  }

  const now = Date.now();
  let updated = 0;
  for (const [key, list] of groups.entries()) {
    const cohort = cohortMap.get(key);
    if (!cohort || cohort.newUsers <= 0) continue;
    // 严格总量守恒分摊（最大余数法）并精确覆盖，彻底杜绝 GREATEST 导致的新增/收入虚增与漂移
    const weights = list.map((row) =>
      Math.max(0.01, cleanNum(row.spend_cny) || cleanNum(row.platform_conversions) || 1),
    );
    const allocated = allocateCohortProportionally(weights, cohort);
    for (let i = 0; i < list.length; i += 1) {
      const row = list[i];
      const part = allocated[i];
      await pool.query(
        `UPDATE ua_ad_daily_metrics
            SET attributed_new_users = ?,
                d1_retained_users = ?,
                d1_revenue_cny = ?,
                d7_revenue_cny = ?,
                updated_at = ?
          WHERE id = ?`,
        [part.newUsers, part.d1Retained, part.d1Rev, part.d7Rev, now, row.id],
      );
      updated += 1;
    }
  }

  return { updated_rows: updated, cohorts_matched: cohortMap.size };
}

/**
 * 采集当日累计消耗小时快照，用于计算「过去 1 小时真实消耗速度 / 日预算」跑飞熔断指标。
 */
export async function captureHourlySpendSnapshots(): Promise<{ captured: number }> {
  if (!isMysqlMode()) return { captured: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const today = toShanghaiDateKey(now);

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, game_key, campaign_name, SUM(spend_cny) AS spend_sum
       FROM ua_ad_daily_metrics
      WHERE metric_date = ?
      GROUP BY platform, game_key, campaign_name`,
    [today],
  );
  if (!rows.length) return { captured: 0 };

  const [latestSnapRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, game_key, campaign_name, cumulative_spend_cny, captured_at
       FROM ua_hourly_spend_snapshots
      WHERE snapshot_date = ? AND captured_at >= ?
      ORDER BY captured_at DESC`,
    [today, now - 12 * 60_000],
  );
  const latestByKey = new Map<string, number>();
  for (const s of latestSnapRows) {
    const k = `${cleanStr(s.platform, 32)}|${resolveCanonicalGameKey(cleanStr(s.game_key, 64))}|${cleanStr(s.campaign_name, 191)}`;
    if (!latestByKey.has(k)) {
      latestByKey.set(k, round2(Math.max(0, cleanNum(s.cumulative_spend_cny))));
    }
  }

  let inserted = 0;
  for (const r of rows) {
    const plat = cleanStr(r.platform, 32);
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 64));
    const cname = cleanStr(r.campaign_name, 191);
    const spend = round2(Math.max(0, cleanNum(r.spend_sum)));
    const key = `${plat}|${gk}|${cname}`;
    // 3 分钟高频巡检去重：若 12 分钟内刚落过同金额快照则跳过，避免空转膨胀快照表
    if (latestByKey.has(key) && latestByKey.get(key) === spend) continue;
    await pool.query(
      `INSERT INTO ua_hourly_spend_snapshots
        (snapshot_date, platform, game_key, campaign_name, cumulative_spend_cny, captured_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [today, plat, gk, cname, spend, now],
    );
    inserted += 1;
  }
  // 清理 7 天前历史小时快照，防止表无限膨胀
  await pool
    .query(`DELETE FROM ua_hourly_spend_snapshots WHERE captured_at < ?`, [now - 7 * 86_400_000])
    .catch(() => undefined);

  return { captured: inserted };
}

/**
 * 统计每个在投计划今日（Asia/Shanghai 自然日）累计消耗（同时兼容 campaign_id 与 campaign_name 精确匹配）。
 */
export async function computeCampaignTodaySpendMap(
  campaigns: UaCampaignRecord[],
): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  if (!isMysqlMode() || !campaigns.length) return result;
  const activeCamps = campaigns.filter((c) => c.status === 'active');
  if (!activeCamps.length) return result;

  const pool = await getMysqlPool();
  const today = toShanghaiDateKey(Date.now());
  const [todayRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT campaign_id, platform, game_key, campaign_name, SUM(spend_cny) AS spend_sum
       FROM ua_ad_daily_metrics
      WHERE metric_date = ?
      GROUP BY campaign_id, platform, game_key, campaign_name`,
    [today],
  );
  const byCampId = new Map<number, number>();
  const byNameKey = new Map<string, number>();
  for (const r of todayRows) {
    const spend = round2(Math.max(0, cleanNum(r.spend_sum)));
    const cid = Number(r.campaign_id || 0);
    if (cid > 0) byCampId.set(cid, round2((byCampId.get(cid) || 0) + spend));
    const k = `${cleanStr(r.platform, 32)}|${resolveCanonicalGameKey(cleanStr(r.game_key, 64))}|${cleanStr(r.campaign_name, 191)}`;
    byNameKey.set(k, round2((byNameKey.get(k) || 0) + spend));
  }
  for (const c of activeCamps) {
    const k = `${c.platform}|${resolveCanonicalGameKey(c.game_key)}|${c.campaign_name}`;
    const spend = Math.max(byCampId.get(c.id) || 0, byNameKey.get(k) || 0);
    if (spend > 0) result.set(c.id, round2(spend));
  }
  return result;
}

/**
 * 计算每个在投计划最近 1 小时（5~120 分钟窗，兼容 3 分钟高频巡检）的真实消耗占比 `hourlyBurnRatio = deltaSpend / dailyBudget`。
 */
export async function computeCampaignHourlyBurnMap(
  campaigns: UaCampaignRecord[],
): Promise<Map<number, number>> {
  const result = new Map<number, number>();
  if (!isMysqlMode() || !campaigns.length) return result;
  const activeCamps = campaigns.filter((c) => c.status === 'active' && c.daily_budget_cny > 0);
  if (!activeCamps.length) return result;

  const pool = await getMysqlPool();
  const now = Date.now();
  const today = toShanghaiDateKey(now);

  const todaySpendMap = await computeCampaignTodaySpendMap(activeCamps);

  // 查找 5 分钟 ~ 120 分钟前距离 1 小时（或最早有效窗）的快照，防止 15 分钟突发爆耗被 30 分钟门槛漏检
  const minTs = now - 120 * 60_000;
  const maxTs = now - 5 * 60_000;
  const [snapRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, game_key, campaign_name, cumulative_spend_cny, captured_at
       FROM ua_hourly_spend_snapshots
      WHERE snapshot_date = ? AND captured_at BETWEEN ? AND ?
      ORDER BY captured_at DESC`,
    [today, minTs, maxTs],
  );
  const prevSnapMap = new Map<string, { spend: number; capturedAt: number }>();
  for (const s of snapRows) {
    const k = `${cleanStr(s.platform, 32)}|${resolveCanonicalGameKey(cleanStr(s.game_key, 64))}|${cleanStr(s.campaign_name, 191)}`;
    const prev = prevSnapMap.get(k);
    const ts = cleanNum(s.captured_at);
    const targetTs = now - 60 * 60_000;
    if (!prev || Math.abs(ts - targetTs) < Math.abs(prev.capturedAt - targetTs)) {
      prevSnapMap.set(k, { spend: round2(Math.max(0, cleanNum(s.cumulative_spend_cny))), capturedAt: ts });
    }
  }

  for (const c of activeCamps) {
    const k = `${c.platform}|${resolveCanonicalGameKey(c.game_key)}|${c.campaign_name}`;
    const curSpend = todaySpendMap.get(c.id);
    if (curSpend === undefined || curSpend <= 0) continue;
    const prev = prevSnapMap.get(k);
    if (!prev) {
      // 当日首次出现消耗：无论上线几小时，只要单次突发消耗就超 40% 日预算，立即按本次消耗计算占比触发熔断
      if (curSpend / c.daily_budget_cny > 0.4 || (c.launched_at && now - c.launched_at <= 2 * 3600_000)) {
        result.set(c.id, round4(curSpend / c.daily_budget_cny));
      }
      continue;
    }
    const elapsedHours = Math.max(0.25, (now - prev.capturedAt) / 3600_000);
    const deltaPerHour = Math.max(0, (curSpend - prev.spend) / elapsedHours);
    result.set(c.id, round4(deltaPerHour / c.daily_budget_cny));
  }

  return result;
}

export function aggregateCampaignMetrics(
  campaign: UaCampaignRecord,
  allMetrics: UaDailyMetricRecord[],
  nowMs: number,
): UaCampaignMetricsSummary {
  const rows = allMetrics
    .filter(
      (m) =>
        m.campaign_id === campaign.id ||
        (m.campaign_name === campaign.campaign_name && m.platform === campaign.platform && m.game_key === campaign.game_key),
    )
    .sort((a, b) => a.metric_date.localeCompare(b.metric_date));

  let spend = 0;
  let cashSpend = 0;
  let incSpend = 0;
  let imp = 0;
  let clk = 0;
  let platConv = 0;
  let attrNew = 0;
  let d1Ret = 0;
  let d1Rev = 0;
  let d7Rev = 0;
  const activeDates = new Set<string>();

  for (const r of rows) {
    spend += r.spend_cny;
    cashSpend += r.cash_spend_cny;
    incSpend += r.incentive_spend_cny;
    imp += r.impressions;
    clk += r.clicks;
    platConv += r.platform_conversions;
    attrNew += r.attributed_new_users;
    d1Ret += r.d1_retained_users;
    d1Rev += r.d1_revenue_cny;
    d7Rev += r.d7_revenue_cny;
    if (r.spend_cny > 0) activeDates.add(r.metric_date);
  }

  // 严格区分 GameOS 真实归因新增与平台自报转化，不虚标归因新增
  const ctr = imp > 0 ? round4(clk / imp) : null;
  const rawCpi = attrNew > 0 && spend > 0 ? spend / attrNew : null;
  const cpi = rawCpi !== null ? (rawCpi < 0.05 ? round4(rawCpi) : round2(rawCpi)) : null;
  const nakedD1 = spend > 0 ? round4(d1Rev / spend) : null;
  const nakedD7 = spend > 0 ? round4(d7Rev / spend) : null;
  // 真实现金回报：仅当实际使用了激励广告金冲抵部分消耗（cashSpend < spend）时高于总消耗 ROAS，绝不虚构 1.5x 乘数
  const blendedD7 = cashSpend > 0 ? round4(d7Rev / cashSpend) : null;

  const hoursLive = campaign.launched_at
    ? Math.max(0, round2((nowMs - campaign.launched_at) / 3600_000))
    : activeDates.size * 24;

  let earlyCtr: number | null = null;
  let recentCtr: number | null = null;
  if (rows.length >= 4) {
    const first2 = rows.slice(0, 2);
    const last2 = rows.slice(-2);
    const fImp = first2.reduce((s, r) => s + r.impressions, 0);
    const fClk = first2.reduce((s, r) => s + r.clicks, 0);
    const lImp = last2.reduce((s, r) => s + r.impressions, 0);
    const lClk = last2.reduce((s, r) => s + r.clicks, 0);
    if (fImp > 0) earlyCtr = round4(fClk / fImp);
    if (lImp > 0) recentCtr = round4(lClk / lImp);
  }

  let healthTag: UaCampaignMetricsSummary['health_tag'] = 'watch';
  if (hoursLive < 24 || spend < Math.max(20, campaign.target_cpi_cny * 10)) {
    healthTag = 'cold_start';
  } else if (
    hoursLive >= 48 &&
    ((cpi !== null && cpi > campaign.target_cpi_cny * 1.35) ||
      (nakedD1 !== null && nakedD1 < campaign.target_d1_roas * 0.7))
  ) {
    healthTag = 'kill_alert';
  } else if (earlyCtr && recentCtr && activeDates.size >= 5 && (earlyCtr - recentCtr) / earlyCtr >= 0.25) {
    healthTag = 'fatigue';
  } else if (
    hoursLive >= 48 &&
    cpi !== null &&
    cpi <= campaign.target_cpi_cny &&
    (nakedD1 === null || nakedD1 >= campaign.target_d1_roas)
  ) {
    healthTag = 'scaling';
  } else if (spend > 0) {
    healthTag = 'healthy';
  }

  return {
    spend_cny: round2(spend),
    cash_spend_cny: round2(cashSpend),
    incentive_spend_cny: round2(incSpend),
    impressions: imp,
    clicks: clk,
    ctr,
    platform_conversions: platConv,
    attributed_new_users: attrNew,
    cpi_cny: cpi,
    d1_retained_users: d1Ret,
    d1_retention_rate: attrNew > 0 && d1Ret > 0 ? round4(d1Ret / attrNew) : null,
    d1_revenue_cny: round2(d1Rev),
    d7_revenue_cny: round2(d7Rev),
    naked_d1_roas: nakedD1,
    naked_d7_roas: nakedD7,
    blended_d7_roas_with_incentive: blendedD7,
    days_with_spend: activeDates.size,
    hours_live: hoursLive,
    recent_ctr: recentCtr,
    early_ctr: earlyCtr,
    health_tag: healthTag,
  };
}
