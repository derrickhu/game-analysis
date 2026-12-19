/**
 * AI 投放中心 — 全景驾驶舱聚合、48h AI 盯盘哨兵、素材晋升池与原子化防重入决策审批。
 */
import type mysql from 'mysql2/promise';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  UA_CHANNEL_ONBOARDING_SPECS,
  buildUaMultiGameDailySeries,
  computeUaDualLedgerSummary,
  evaluateCampaignForDecisions,
  type UaAccountRecord,
  type UaCampaignRecord,
  type UaCenterOverviewResponse,
  type UaCreativeAssetIndexItem,
  type UaDecisionRecord,
  type UaPlatform,
  type UaPromotableCreativeItem,
} from '../../shared/ua-ad-center';
import { getMysqlPool } from '../db';
import { listPromoCreatives } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { getWxChannelsOverview } from '../wx-channels-db';
import { ensureUaAdCenterTables, getTodayAccountCashDropMap } from './accounts';
import { createUaCampaignDraft, generateAiCampaignDraft, transitionUaCampaign } from './campaigns';
import { isApprovalPinRequired, verifyApprovalPin } from './crypto';
import {
  aggregateCampaignMetrics,
  computeCampaignHourlyBurnMap,
  computeCampaignTodaySpendMap,
} from './metrics-sync';
import { loadPostbackHealthAndRecent } from './postbacks';
import {
  fetchTencentCampaignRemoteDeliveries,
  getCreativeRaceItems,
  listTencentOperatorSessions,
  pauseTencentDynamicCreative,
} from './tencent-launch';
import { fetchOceanCampaignRemoteDeliveries } from './ocean-launch';
import { buildUaLivePulseSnapshot } from './live-pulse';
import {
  addDays,
  cleanNum,
  cleanStr,
  listUaAuditLogs,
  mapAccountRow,
  mapCampaignRow,
  mapDecisionRow,
  mapMetricRow,
  recordUaAuditLog,
  round2,
  round4,
} from './schema';

/**
 * 根据游戏当前真实已打通且可用的广告户余额，智能决定晋升池推荐投放渠道：
 * - 腾讯广告为单游戏一户（按 account_name 含游戏名或 advertiser_id 映射识别）；
 * - 巨量引擎可为单游戏户或主体通用户（仅在 status === 'connected' 时视作可用）；
 * - 若该游戏仅腾讯广告已连通而巨量尚待授权（如灵宠消消塔当前腾讯 80675251 有余额、巨量待周六刷脸），优先推荐腾讯广告；
 * - 若双端均已连通，优先推荐有可用余额的一端；余额均衡时抖音已上线游戏优先巨量，其余优先腾讯。
 */
export function pickRecommendedUaPlatform(
  gameKey: string,
  accounts: Pick<UaAccountRecord, 'platform' | 'account_name' | 'advertiser_id' | 'status' | 'cash_balance_cny' | 'incentive_credit_cny'>[],
  douyinLiveGames: Set<string>,
): { platform: UaPlatform; accountHint: string | null } {
  const canonical = resolveCanonicalGameKey(gameKey);
  const desc = getGameDescriptor(canonical);
  const displayName = desc?.displayName || canonical;
  const connected = accounts.filter((a) => a.status === 'connected');

  const matchesSpecificGame = (a: Pick<UaAccountRecord, 'account_name'>) =>
    Boolean(a.account_name && (a.account_name.includes(displayName) || a.account_name.toLowerCase().includes(canonical.toLowerCase())));
  const matchesOtherGame = (a: Pick<UaAccountRecord, 'account_name'>) =>
    ALL_GAMES.some(
      (g) => g.gameKey !== canonical && a.account_name && a.account_name.includes(g.displayName),
    );

  const tencentAcc = connected.find((a) => a.platform === 'tencent_ads' && matchesSpecificGame(a));
  const oceanAcc =
    connected.find((a) => a.platform === 'ocean_engine' && matchesSpecificGame(a)) ||
    (douyinLiveGames.has(canonical)
      ? connected.find((a) => a.platform === 'ocean_engine' && !matchesOtherGame(a))
      : undefined);

  const totalFunds = (a?: Pick<UaAccountRecord, 'cash_balance_cny' | 'incentive_credit_cny'>) =>
    a ? round2(Math.max(0, Number(a.cash_balance_cny || 0)) + Math.max(0, Number(a.incentive_credit_cny || 0))) : 0;

  const tencentFunds = totalFunds(tencentAcc);
  const oceanFunds = totalFunds(oceanAcc);
  const fmtFunds = (v: number) => (v > 0 ? ` · 可用 ¥${v.toFixed(2)}` : '');

  if (tencentAcc && !oceanAcc) {
    return { platform: 'tencent_ads', accountHint: `腾讯广告户已连通${fmtFunds(tencentFunds)}` };
  }
  if (oceanAcc && !tencentAcc) {
    return { platform: 'ocean_engine', accountHint: `巨量广告户已连通${fmtFunds(oceanFunds)}` };
  }
  if (tencentAcc && oceanAcc) {
    if (tencentFunds > 0 && oceanFunds <= 0) {
      return { platform: 'tencent_ads', accountHint: `腾讯广告户可用 ¥${tencentFunds.toFixed(2)}` };
    }
    if (oceanFunds > 0 && tencentFunds <= 0) {
      return { platform: 'ocean_engine', accountHint: `巨量广告户可用 ¥${oceanFunds.toFixed(2)}` };
    }
    const preferred: UaPlatform = douyinLiveGames.has(canonical) ? 'ocean_engine' : 'tencent_ads';
    const prefFunds = preferred === 'tencent_ads' ? tencentFunds : oceanFunds;
    return {
      platform: preferred,
      accountHint: `${preferred === 'tencent_ads' ? '腾讯' : '巨量'}广告户已连通${fmtFunds(prefFunds)}`,
    };
  }
  return {
    platform: douyinLiveGames.has(canonical) ? 'ocean_engine' : 'tencent_ads',
    accountHint: null,
  };
}

/**
 * 构建「🔥 素材晋升池」与全量「素材库索引表（creative_index）」：
 * 所有素材实体仍沉淀在素材库（promo_creatives），AI 投放中心通过 creative_id 索引直连在线播放。
 */
async function buildPromotableCreativesAndIndex(
  campaigns: UaCampaignRecord[],
  accounts: UaAccountRecord[],
): Promise<{
  promotableCreatives: UaPromotableCreativeItem[];
  creativeIndex: Record<string, UaCreativeAssetIndexItem>;
}> {
  const [creatives, channelsOv] = await Promise.all([
    listPromoCreatives({ limit: 240 }).catch(() => []),
    getWxChannelsOverview().catch(() => null),
  ]);

  const inUaCreativeIds = new Set<string>();
  for (const c of campaigns) {
    for (const cid of c.creative_ids) inUaCreativeIds.add(cid);
  }

  const statsByCreative = new Map<string, { plays: number; engagements: number }>();
  for (const acc of channelsOv?.accounts || []) {
    for (const post of acc.recent_posts || []) {
      const cid = cleanStr(post.linked_creative_id, 128);
      if (!cid) continue;
      const prev = statsByCreative.get(cid) || { plays: 0, engagements: 0 };
      prev.plays += Number(post.play_count || 0);
      prev.engagements +=
        Number(post.like_count || 0) + Number(post.comment_count || 0) + Number(post.forward_count || 0);
      statsByCreative.set(cid, prev);
    }
  }

  // 动态读取已配置抖音小游戏 AppID 的游戏列表，严禁硬编码 2 款
  const DOUYIN_LIVE_GAMES = new Set(ALL_GAMES.filter((g) => Boolean(g.douyinAppId)).map((g) => g.gameKey));
  const items: Array<UaPromotableCreativeItem & { _updatedAt: number }> = [];
  const creativeIndex: Record<string, UaCreativeAssetIndexItem> = {};

  for (const cr of creatives) {
    if (!cr.preview_url || !/^https?:\/\//.test(cr.preview_url)) continue;
    const st = statsByCreative.get(cr.creative_id) || { plays: 0, engagements: 0 };
    const engRate = st.plays > 0 ? round4(st.engagements / st.plays) : null;
    const desc = getGameDescriptor(cr.game_key);
    const coverUrl = /^https?:\/\//.test(cr.asset_source_path || '') ? cr.asset_source_path : '';
    creativeIndex[cr.creative_id] = {
      creative_id: cr.creative_id,
      game_key: cr.game_key,
      display_name: desc?.displayName || cr.game_key,
      title: cr.title || cr.creative_id,
      version_tag: cleanStr(cr.version_tag, 32),
      hook_type: cr.hook_type || 'gameplay_hook',
      preview_url: cr.preview_url,
      cover_url: coverUrl,
      organic_plays: st.plays,
      organic_engagements: st.engagements,
      organic_engagement_rate: engRate,
      created_at: Number(cr.created_at || 0),
    };
    const isWinning = cr.status === 'winning';

    // 评分严格基于真实自然播放、真实互动率与人工/数据标记，绝不凭文件名 v10/v11 虚加分数
    let score = 0;
    const reasons: string[] = [];
    if (st.plays >= 3000) {
      score += 45;
      reasons.push(`自然流已验证 ${st.plays.toLocaleString()} 播`);
    } else if (st.plays >= 1000) {
      score += 35;
      reasons.push(`自然流已验证 ${st.plays.toLocaleString()} 播`);
    } else if (st.plays >= 200) {
      score += 20;
      reasons.push(`自然流 ${st.plays} 播`);
    } else if (st.plays > 0) {
      score += 8;
      reasons.push(`自然流 ${st.plays} 播（待放量验证）`);
    }
    if (engRate !== null && engRate >= 0.03) {
      score += 25;
      reasons.push(`高互动 ${(engRate * 100).toFixed(1)}%`);
    } else if (engRate !== null && engRate >= 0.015) {
      score += 15;
      reasons.push(`互动 ${(engRate * 100).toFixed(1)}%`);
    }
    if (isWinning) {
      score += 20;
      reasons.push('已标为赢家基因');
    }
    if (cr.distribute_paid_ua) {
      score += 10;
      reasons.push('素材母库已标记可投');
    }

    const { platform: recommendedPlatform, accountHint } = pickRecommendedUaPlatform(
      cr.game_key,
      accounts,
      DOUYIN_LIVE_GAMES,
    );
    if (accountHint) reasons.push(accountHint);
    items.push({
      game_key: cr.game_key,
      display_name: desc?.displayName || cr.game_key,
      creative_id: cr.creative_id,
      title: cr.title || cr.creative_id,
      hook_type: cr.hook_type || 'gameplay_hook',
      visual_style: cr.visual_style || '',
      preview_url: cr.preview_url,
      cover_url: coverUrl,
      organic_plays: st.plays,
      organic_engagements: st.engagements,
      organic_engagement_rate: engRate,
      already_in_ua: inUaCreativeIds.has(cr.creative_id),
      recommended_platform: recommendedPlatform,
      promotion_score: Math.min(100, score),
      promotion_reason: reasons.length ? reasons.join(' · ') : '尚未产生真实自然流播放数据，待实测验证',
      _updatedAt: Number(cr.updated_at || cr.created_at || 0),
    });
  }

  const promotableCreatives = items
    .sort((a, b) => b.promotion_score - a.promotion_score || b.organic_plays - a.organic_plays || b._updatedAt - a._updatedAt)
    .slice(0, 48)
    .map(({ _updatedAt: _, ...rest }) => rest);

  return { promotableCreatives, creativeIndex };
}

/**
 * 获取原生 AI 投放中心全景驾驶舱数据。
 */
export async function getUaCenterOverview(options?: {
  days?: number;
  gameKey?: string;
  refreshRemote?: boolean;
}): Promise<UaCenterOverviewResponse> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Number(options?.days) || 14));
  const now = Date.now();
  const toDate = toShanghaiDateKey(now);
  const fromDate = addDays(toDate, -(windowDays - 1));
  const filterGame = options?.gameKey ? resolveCanonicalGameKey(options.gameKey) : '';

  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_ad_accounts ORDER BY FIELD(platform,'tencent_ads','ocean_engine','wx_mp_boost','kuaishou_ads'), id DESC`,
  );
  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    filterGame
      ? `SELECT * FROM ua_campaigns WHERE game_key = ? ORDER BY FIELD(status,'active','draft','approved_paused','paused','killed'), id DESC`
      : `SELECT * FROM ua_campaigns ORDER BY FIELD(status,'active','draft','approved_paused','paused','killed'), id DESC`,
    filterGame ? [filterGame] : [],
  );
  const [metricRows] = await pool.query<mysql.RowDataPacket[]>(
    filterGame
      ? `SELECT * FROM ua_ad_daily_metrics WHERE metric_date >= ? AND game_key = ? ORDER BY metric_date ASC`
      : `SELECT * FROM ua_ad_daily_metrics WHERE metric_date >= ? ORDER BY metric_date ASC`,
    filterGame ? [fromDate, filterGame] : [fromDate],
  );
  const [decRows] = await pool.query<mysql.RowDataPacket[]>(
    filterGame
      ? `SELECT * FROM ua_optimization_decisions WHERE game_key = ? ORDER BY FIELD(status,'pending','approved','executed','rejected'), FIELD(severity,'p0','p1','p2'), id DESC LIMIT 60`
      : `SELECT * FROM ua_optimization_decisions ORDER BY FIELD(status,'pending','approved','executed','rejected'), FIELD(severity,'p0','p1','p2'), id DESC LIMIT 60`,
    filterGame ? [filterGame] : [],
  );

  const accounts = accRows.map(mapAccountRow);
  const metrics = metricRows.map(mapMetricRow);
  const decisions = decRows.map(mapDecisionRow);
  const campaigns = campRows.map((row) => {
    const camp = mapCampaignRow(row);
    camp.metrics = aggregateCampaignMetrics(camp, metrics, now);
    return camp;
  });

  const dates: string[] = [];
  for (let i = 0; i < windowDays; i += 1) {
    dates.push(addDays(fromDate, i));
  }

  const [
    creativesBundle,
    postbackData,
    auditLogs,
    operatorSessions,
    creativeRace,
    tencentDeliveries,
    oceanDeliveries,
    mediaBindRows,
  ] = await Promise.all([
    buildPromotableCreativesAndIndex(campaigns, accounts),
    loadPostbackHealthAndRecent(),
    listUaAuditLogs(25).catch(() => []),
    listTencentOperatorSessions().catch(() => []),
    getCreativeRaceItems({ days: windowDays, gameKey: filterGame || undefined }).catch(() => []),
    fetchTencentCampaignRemoteDeliveries(campaigns, { force: Boolean(options?.refreshRemote) }).catch(
      () => new Map(),
    ),
    fetchOceanCampaignRemoteDeliveries(campaigns, { force: Boolean(options?.refreshRemote) }).catch(
      () => new Map(),
    ),
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT creative_id, remote_video_id FROM ua_remote_media_bindings WHERE remote_video_id <> ''`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
  ]);
  const { promotableCreatives, creativeIndex } = creativesBundle;

  const videoIdToCreativeId = new Map<string, string>();
  for (const row of mediaBindRows) {
    const vid = cleanStr(row.remote_video_id, 64);
    const cid = cleanStr(row.creative_id, 128);
    if (vid && cid) videoIdToCreativeId.set(vid, cid);
  }

  for (const camp of campaigns) {
    const rd = tencentDeliveries.get(camp.id) || oceanDeliveries.get(camp.id);
    if (rd) {
      for (let i = 0; i < rd.creatives.length; i += 1) {
        const cr = rd.creatives[i];
        let matchedCid = cr.video_id ? videoIdToCreativeId.get(cr.video_id) || '' : '';
        if (!matchedCid) {
          const letterMatch = cr.name.match(/_([A-Z])_\d{4}$/);
          if (letterMatch) {
            const idx = letterMatch[1].charCodeAt(0) - 65;
            if (idx >= 0 && idx < camp.creative_ids.length) {
              matchedCid = camp.creative_ids[idx];
            }
          }
        }
        if (!matchedCid && i < camp.creative_ids.length) {
          matchedCid = camp.creative_ids[i];
        }
        const asset = matchedCid ? creativeIndex[matchedCid] : undefined;
        if (asset) {
          cr.creative_id = asset.creative_id;
          cr.title = asset.title;
          cr.preview_url = asset.preview_url;
          cr.cover_url = asset.cover_url;
          cr.version_tag = asset.version_tag;
        }
      }
      camp.remote_delivery = rd;
    }
  }

  const livePulse = await buildUaLivePulseSnapshot({
    campaigns,
    metrics,
    force: Boolean(options?.refreshRemote),
  }).catch(() => undefined);

  const dailyBundle = buildUaMultiGameDailySeries({
    dates,
    metrics,
    campaigns,
    livePulse,
    resolveGameName: (gk) => getGameDescriptor(gk)?.displayName || gk,
  });

  const summary = computeUaDualLedgerSummary({
    windowDays,
    metrics,
    accounts,
    campaigns,
    decisions,
  });

  return {
    ok: true,
    generated_at: now,
    window_days: windowDays,
    remote_write_enabled: process.env.UA_ENABLE_REMOTE_API_WRITE === '1',
    approval_pin_required: isApprovalPinRequired(),
    summary,
    accounts,
    campaigns,
    daily_series: dailyBundle.daily_series,
    daily_by_platform: dailyBundle.daily_by_platform,
    daily_by_game: dailyBundle.daily_by_game,
    decisions,
    promotable_creatives: promotableCreatives,
    postback_health: postbackData.health,
    recent_postbacks: postbackData.recent,
    onboarding_specs: UA_CHANNEL_ONBOARDING_SPECS,
    audit_logs: auditLogs,
    operator_sessions: operatorSessions,
    creative_race: creativeRace,
    creative_index: creativeIndex,
    ...(livePulse ? { live_pulse: livePulse } : {}),
  };
}

/**
 * 运行 48h AI 盯盘巡检：自动扫描所有在投计划 + 高分自然流素材，生成 Draft-Only 审批决策卡（去重不刷屏）。
 */
export async function runUaAutopilotScan(): Promise<{
  scanned_campaigns: number;
  created_decisions: number;
  decisions: UaDecisionRecord[];
}> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const ov = await getUaCenterOverview({ days: 14 });
  const now = Date.now();

  const existingPendingKeys = new Set(
    ov.decisions
      .filter((d) => d.status === 'pending')
      .map((d) => `${d.campaign_id || 0}:${d.game_key}:${d.decision_type}`),
  );

  const createdIds: number[] = [];
  const [hourlyBurnMap, todaySpendMap, accountCashDropMap] = await Promise.all([
    computeCampaignHourlyBurnMap(ov.campaigns).catch(() => new Map<number, number>()),
    computeCampaignTodaySpendMap(ov.campaigns).catch(() => new Map<number, number>()),
    getTodayAccountCashDropMap(now).catch(() => new Map<number, number>()),
  ]);
  const accCapMap = new Map<number, number>(
    ov.accounts.map((a) => [a.id, Number(a.daily_budget_cap_cny || 0)]),
  );
  const accAutoPauseMap = new Map<number, boolean>(
    ov.accounts.map((a) => [a.id, Boolean(a.auto_emergency_pause)]),
  );
  const activeBudgetByAcc = new Map<number, number>();
  const activeCountByAcc = new Map<number, number>();
  for (const c of ov.campaigns) {
    if (c.status === 'active' && c.account_id) {
      activeBudgetByAcc.set(c.account_id, round2((activeBudgetByAcc.get(c.account_id) || 0) + c.daily_budget_cny));
      activeCountByAcc.set(c.account_id, (activeCountByAcc.get(c.account_id) || 0) + 1);
    }
  }

  for (const camp of ov.campaigns) {
    if (camp.status !== 'active' || !camp.metrics) continue;
    const accCap = camp.account_id ? accCapMap.get(camp.account_id) ?? null : null;
    const otherActive =
      camp.account_id && activeBudgetByAcc.has(camp.account_id)
        ? Math.max(0, round2((activeBudgetByAcc.get(camp.account_id) || 0) - camp.daily_budget_cny))
        : 0;
    const accCashDropToday = camp.account_id ? accountCashDropMap.get(camp.account_id) ?? null : null;
    const isSoleActiveOnAccount = Boolean(camp.account_id && activeCountByAcc.get(camp.account_id) === 1);
    const generated = evaluateCampaignForDecisions({
      campaign: camp,
      metrics: camp.metrics,
      hourlyBurnRatio: hourlyBurnMap.get(camp.id) ?? null,
      todaySpendCny: todaySpendMap.get(camp.id) ?? null,
      realtimeAccountSpendCny: isSoleActiveOnAccount ? accCashDropToday : null,
      accountCashDropTodayCny: accCashDropToday,
      postbackSuccessRate: ov.postback_health.success_rate,
      accountDailyCapCny: accCap,
      otherActiveBudgetsSumCny: otherActive,
      nowMs: now,
    });
    for (const g of generated) {
      const dedupKey = `${g.campaign_id}:${g.game_key}:${g.decision_type}`;
      if (existingPendingKeys.has(dedupKey)) continue;
      existingPendingKeys.add(dedupKey);
      const [res] = await pool.query<mysql.ResultSetHeader>(
        `INSERT INTO ua_optimization_decisions (
           campaign_id, game_key, platform, decision_type, severity, title, reason,
           metrics_snapshot_json, proposed_action_json, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
        [
          g.campaign_id,
          g.game_key,
          g.platform,
          g.decision_type,
          g.severity,
          g.title,
          g.reason,
          JSON.stringify(g.metrics_snapshot),
          JSON.stringify(g.proposed_action),
          now,
          now,
        ],
      );
      const decId = res.insertId;
      createdIds.push(decId);

      // P0 异常熔断（仅向下止损暂停，绝不自动启动或加预算）：
      // 当账户已开启 auto_emergency_pause 且处于实盘写模式时，自动远端暂停止血并留存审计记录。
      if (
        g.decision_type === 'emergency_pause' &&
        g.severity === 'p0' &&
        camp.account_id &&
        accAutoPauseMap.get(camp.account_id) &&
        process.env.UA_ENABLE_REMOTE_API_WRITE === '1'
      ) {
        try {
          const paused = await transitionUaCampaign({
            id: camp.id,
            action: 'pause',
            confirmed: true,
            actor: 'AI风控自动熔断',
            note: g.title,
          });
          const execNote = `🛡️ 账户自动熔断生效，已远端暂停止血（${paused.remote_sync.note}）`;
          await pool.query(
            `UPDATE ua_optimization_decisions
                SET status = 'executed', reviewed_by = 'AI风控自动熔断', reviewed_at = ?, execution_note = ?, updated_at = ?
              WHERE id = ?`,
            [Date.now(), execNote, Date.now(), decId],
          );
          await recordUaAuditLog({
            entity_type: 'decision',
            entity_id: decId,
            action: 'auto_emergency_pause_executed',
            actor: 'AI风控自动熔断',
            after: { campaign_id: camp.id, remote_sync: paused.remote_sync },
            note: execNote,
          });
        } catch (fuseErr) {
          const errMsg = fuseErr instanceof Error ? fuseErr.message : String(fuseErr);
          await pool
            .query(
              `UPDATE ua_optimization_decisions SET execution_note = ?, updated_at = ? WHERE id = ?`,
              [`⚠️ 自动熔断执行失败，请立即人工暂停：${errMsg}`.slice(0, 500), Date.now(), decId],
            )
            .catch(() => undefined);
        }
      }
    }
  }

  // 仅当素材在真实自然流验证达到 >= 500 播且高分时才生成晋升建议，绝不凭 0 播素材发建议卡
  const topPromo = ov.promotable_creatives.find(
    (p) => !p.already_in_ua && p.organic_plays >= 500 && p.promotion_score >= 55,
  );
  if (topPromo) {
    const key = `0:${topPromo.game_key}:promote_creative`;
    if (!existingPendingKeys.has(key)) {
      const [res] = await pool.query<mysql.ResultSetHeader>(
        `INSERT INTO ua_optimization_decisions (
           campaign_id, game_key, platform, decision_type, severity, title, reason,
           metrics_snapshot_json, proposed_action_json, status, created_at, updated_at
         ) VALUES (NULL, ?, ?, 'promote_creative', 'p2', ?, ?, ?, ?, 'pending', ?, ?)`,
        [
          topPromo.game_key,
          topPromo.recommended_platform,
          `🔥 [素材晋升] 建议将《${topPromo.display_name}》高分素材送入测款池`,
          `${topPromo.title}（评分 ${topPromo.promotion_score}/100 · ${topPromo.promotion_reason}）。点击批准将自动生成 PAUSED 测试计划草案（优先消耗微信免费激励广告金或 ¥200/天 小额测 CTR/CPI），绝不直接扣费。`,
          JSON.stringify({ creative_id: topPromo.creative_id, score: topPromo.promotion_score, organic_plays: topPromo.organic_plays }),
          JSON.stringify({
            action: 'promote_creative_to_draft',
            game_key: topPromo.game_key,
            platform: topPromo.recommended_platform,
            creative_id: topPromo.creative_id,
          }),
          now,
          now,
        ],
      );
      createdIds.push(res.insertId);
    }
  }

  // 单素材级真实数据赛马决策：仅针对真实曝光/消耗达标的亏损/衰退素材自动生成换片/止损审批卡
  for (const cr of ov.creative_race || []) {
    if (cr.ai_verdict !== 'loser' && cr.ai_verdict !== 'fatigue') continue;
    const decType = cr.ai_verdict === 'fatigue' ? 'creative_fatigue' : 'kill_underperformer';
    const key = `0:${cr.game_key}:${decType}`;
    if (existingPendingKeys.has(key)) continue;
    existingPendingKeys.add(key);
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `INSERT INTO ua_optimization_decisions (
         campaign_id, game_key, platform, decision_type, severity, title, reason,
         metrics_snapshot_json, proposed_action_json, status, created_at, updated_at
       ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        cr.game_key,
        cr.platform,
        decType,
        cr.ai_verdict === 'loser' ? 'p1' : 'p2',
        cr.ai_verdict === 'fatigue'
          ? `🎬 [素材衰退] 《${cr.display_name}》创意「${cr.title.slice(0, 22)}」点击率衰减，建议 AI 裂变新变体`
          : `✂️ [单素材止损] 《${cr.display_name}》创意「${cr.title.slice(0, 22)}」低效消耗 ¥${cr.spend_cny.toFixed(1)}`,
        `${cr.ai_suggestion}（创意 ID: ${cr.creative_id} · 远端创意 #${cr.remote_dynamic_creative_id} · 实耗 ¥${cr.spend_cny.toFixed(2)} · 曝光 ${cr.impressions} · 点击 ${cr.clicks}）`,
        JSON.stringify({
          creative_id: cr.creative_id,
          remote_dynamic_creative_id: cr.remote_dynamic_creative_id,
          spend_cny: cr.spend_cny,
          impressions: cr.impressions,
          clicks: cr.clicks,
          ctr: cr.ctr,
          conversions: cr.conversions,
        }),
        JSON.stringify({
          action: cr.ai_verdict === 'fatigue' ? 'remix_winning_hook' : 'pause_creative',
          creative_id: cr.creative_id,
          remote_dynamic_creative_id: cr.remote_dynamic_creative_id,
          advertiser_id: cr.advertiser_id,
        }),
        now,
        now,
      ],
    );
    createdIds.push(res.insertId);
  }

  const createdDecisions: UaDecisionRecord[] = [];
  if (createdIds.length > 0) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_optimization_decisions WHERE id IN (${createdIds.map(() => '?').join(',')})`,
      createdIds,
    );
    for (const r of rows) createdDecisions.push(mapDecisionRow(r));
  }

  return {
    scanned_campaigns: ov.campaigns.filter((c) => c.status === 'active').length,
    created_decisions: createdDecisions.length,
    decisions: createdDecisions,
  };
}

/**
 * 负责人批复 AI 决策卡（内置原子乐观锁 `WHERE id=? AND status='pending'`，彻底杜绝并发双击重入）。
 */
export async function reviewUaDecision(params: {
  id: number;
  decision: 'approve' | 'reject';
  confirmed?: boolean;
  approval_pin?: string;
  request_ip?: string;
  actor?: string;
  note?: string;
}): Promise<{ decision: UaDecisionRecord; execution_note: string }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const actor = cleanStr(params.actor || '负责人', 64);
  const now = Date.now();

  if (params.decision === 'approve' && !params.confirmed) {
    throw new Error('财务安全拦截：批准执行 AI 投放决策前必须经过人工二次确认（confirmed=true）');
  }

  if (params.decision === 'reject') {
    const note = cleanStr(params.note || '负责人驳回该建议', 500);
    const [upd] = await pool.query<mysql.ResultSetHeader>(
      `UPDATE ua_optimization_decisions
          SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, execution_note = ?, updated_at = ?
        WHERE id = ? AND status = 'pending'`,
      [actor, now, note, now, params.id],
    );
    if (upd.affectedRows === 0) {
      throw new Error('该决策单不存在或已被处理，不可重复操作');
    }
    const [after] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_optimization_decisions WHERE id = ?`,
      [params.id],
    );
    await recordUaAuditLog({
      entity_type: 'decision',
      entity_id: params.id,
      action: 'reject_decision',
      actor,
      note,
    });
    return { decision: mapDecisionRow(after[0]), execution_note: note };
  }

  // 原子抢占 pending -> approved（乐观锁防双击）
  const [lockRes] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE ua_optimization_decisions
        SET status = 'approved', reviewed_by = ?, reviewed_at = ?, updated_at = ?
      WHERE id = ? AND status = 'pending'`,
    [actor, now, now, params.id],
  );
  if (lockRes.affectedRows === 0) {
    throw new Error('该决策单不存在或已被审批执行，不可重复触发');
  }

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_optimization_decisions WHERE id = ? LIMIT 1`,
    [params.id],
  );
  const rec = mapDecisionRow(rows[0]);

  let execNote = '已审批确认';
  try {
    if (rec.decision_type === 'kill' && rec.campaign_id) {
      const res = await transitionUaCampaign({
        id: rec.campaign_id,
        action: 'kill',
        confirmed: true,
        approval_pin: params.approval_pin,
        request_ip: params.request_ip,
        actor,
        note: rec.title,
      });
      execNote = `已止损关停计划 #${rec.campaign_id}（${res.remote_sync.note}）`;
    } else if (rec.decision_type === 'emergency_pause' && rec.campaign_id) {
      const res = await transitionUaCampaign({
        id: rec.campaign_id,
        action: 'pause',
        confirmed: true,
        approval_pin: params.approval_pin,
        request_ip: params.request_ip,
        actor,
        note: rec.title,
      });
      execNote = `已熔断暂停计划 #${rec.campaign_id}（${res.remote_sync.note}）`;
    } else if (rec.decision_type === 'scale_budget' && rec.campaign_id) {
      const nextBudget = cleanNum(rec.proposed_action.next_budget_cny, 0);
      const expectedCurrent = cleanNum(rec.proposed_action.current_budget_cny, 0);
      const res = await transitionUaCampaign({
        id: rec.campaign_id,
        action: 'scale_budget',
        next_budget_cny: nextBudget,
        expected_current_budget_cny: expectedCurrent > 0 ? expectedCurrent : undefined,
        confirmed: true,
        approval_pin: params.approval_pin,
        request_ip: params.request_ip,
        actor,
        note: rec.title,
      });
      execNote = `已安全扩量计划 #${rec.campaign_id} 至 ¥${res.campaign.daily_budget_cny}/天（${res.remote_sync.note}）`;
    } else if (rec.decision_type === 'promote_creative') {
      const creativeId = cleanStr(rec.proposed_action.creative_id, 128);
      const { draft, ocpx_gate } = await generateAiCampaignDraft({
        game_key: rec.game_key,
        platform: rec.platform,
        pool_type: 'test_pool',
        funding_source: rec.platform === 'tencent_ads' ? 'incentive_credit' : 'cash',
        daily_budget_cny: 200,
        creative_ids: creativeId ? [creativeId] : [],
      });
      const camp = await createUaCampaignDraft({
        platform: draft.platform,
        game_key: draft.game_key,
        campaign_name: draft.campaign_name,
        pool_type: draft.pool_type,
        funding_source: draft.funding_source,
        bid_strategy: draft.bid_strategy,
        target_cpi_cny: draft.target_cpi_cny,
        target_d1_roas: draft.target_d1_roas,
        daily_budget_cny: draft.daily_budget_cny,
        creative_ids: draft.creative_ids,
        targeting: draft.targeting,
        ocpx_gate_snapshot: ocpx_gate,
        notes: `由素材晋升决策 #${rec.id} 自动生成 PAUSED 草案`,
        created_by: actor,
      });
      execNote = `已生成测试计划草案 #${camp.id}（${camp.campaign_name} · PAUSED 待启动）`;
    } else if (rec.decision_type === 'kill_underperformer') {
      if (!verifyApprovalPin(params.approval_pin)) {
        throw new Error('审批二次口令（UA_APPROVAL_PIN）校验失败，拒绝执行单创意止损动作');
      }
      const advId = cleanStr(rec.proposed_action.advertiser_id, 64);
      const dcId = cleanStr(rec.proposed_action.remote_dynamic_creative_id, 64);
      const pauseRes = await pauseTencentDynamicCreative({
        advertiserId: advId,
        dynamicCreativeId: dcId,
        actor,
      });
      if (pauseRes.mode === 'live_write' && !pauseRes.synced_remote) {
        throw new Error(`🚨 腾讯单创意止损下发失败（已 Fail-Closed 回滚待审批态）：${pauseRes.remote_error || pauseRes.note}`);
      }
      execNote = pauseRes.note;
    } else if (rec.decision_type === 'creative_fatigue' || rec.decision_type === 'refresh_creative') {
      execNote = '已确认素材换代工单，请前往内容管线基于当前赢家基因生成 3 个前 5 秒新钩子变体并加入测款池';
    }
  } catch (err) {
    // 若执行失败（如撞上预算硬顶或 24h 扩量冷却），回滚回 pending 避免单据卡死
    await pool.query(
      `UPDATE ua_optimization_decisions
          SET status = 'pending', execution_note = ?, updated_at = ?
        WHERE id = ? AND status = 'approved'`,
      [cleanStr(`审批拦截：${err instanceof Error ? err.message : String(err)}`, 500), Date.now(), params.id],
    );
    throw err;
  }

  await pool.query(
    `UPDATE ua_optimization_decisions
        SET status = 'executed', reviewed_by = ?, reviewed_at = ?, execution_note = ?, updated_at = ?
      WHERE id = ?`,
    [actor, now, execNote, now, params.id],
  );
  const [after] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_optimization_decisions WHERE id = ?`,
    [params.id],
  );
  await recordUaAuditLog({
    entity_type: 'decision',
    entity_id: params.id,
    action: `approve_${rec.decision_type}`,
    actor,
    note: execNote,
  });
  return { decision: mapDecisionRow(after[0]), execution_note: execNote };
}

export function listUaCandidateGames(): Array<{ game_key: string; display_name: string }> {
  return ALL_GAMES.map((g) => ({ game_key: g.gameKey, display_name: g.displayName }));
}
