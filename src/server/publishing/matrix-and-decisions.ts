import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import { type ClientCrossPromoItem } from '../../shared/game-manage';
import {
  STUDIO_GALAXIES,
  resolveGameGalaxy,
  type CannibalizationStatus,
  type MatrixCannibalizationAlertRow,
  type MatrixCrossPromoRuleRecord,
  type MatrixFunnelRuleRow,
  type MatrixGamePoolRow,
  type PublishingDecisionAction,
  type PublishingDecisionCardRecord,
  type StudioMatrixOverviewResponse,
} from '../../shared/publishing';
import { initAttributionStorage } from '../attribution-db';
import { getMysqlPool, isMysqlMode } from '../db';
import { toShanghaiDateKey } from '../time';
import {
  addDays,
  cleanStr,
  dateEndTs,
  dateStartTs,
  ensurePublishingTables,
  parseJsonObject,
  round2,
  round4,
} from './schema';

export interface UpsertMatrixRuleInput {
  id?: number;
  source_game_key: string;
  target_game_key: string;
  target_app_id?: string;
  slot?: string;
  title?: string;
  subtitle?: string;
  badge_text?: string;
  gift_code?: string;
  creative_id?: string;
  campaign_id?: string;
  utm_query?: string;
  weight?: number;
  min_cleared_stage?: number;
  enabled?: boolean;
}

function buildMatrixUtmQuery(params: {
  source: string;
  slot: string;
  campaign: string;
  creative: string;
}): string {
  const qs = new URLSearchParams();
  qs.set('utm_source', 'studio_matrix');
  qs.set('utm_medium', params.slot || 'lobby_float');
  if (params.campaign) qs.set('utm_campaign', params.campaign);
  if (params.creative) qs.set('utm_content', params.creative);
  qs.set('from_game', params.source);
  return qs.toString();
}

function mapMatrixRuleRow(r: Record<string, unknown>): MatrixCrossPromoRuleRecord {
  return {
    id: Number(r.id),
    source_game_key: String(r.source_game_key || ''),
    target_game_key: String(r.target_game_key || ''),
    target_app_id: String(r.target_app_id || ''),
    slot: String(r.slot || 'lobby_float'),
    title: String(r.title || ''),
    subtitle: String(r.subtitle || ''),
    badge_text: String(r.badge_text || '同厂新作'),
    gift_code: String(r.gift_code || ''),
    creative_id: String(r.creative_id || ''),
    campaign_id: String(r.campaign_id || ''),
    utm_query: String(r.utm_query || ''),
    weight: Number(r.weight || 100),
    min_cleared_stage: Number(r.min_cleared_stage ?? 1),
    enabled: Number(r.enabled) === 1,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
}

export async function listMatrixCrossPromoRules(filters?: {
  sourceGameKey?: string;
  targetGameKey?: string;
  enabledOnly?: boolean;
}): Promise<MatrixCrossPromoRuleRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters?.sourceGameKey) {
    where.push('source_game_key = ?');
    params.push(resolveCanonicalGameKey(filters.sourceGameKey));
  }
  if (filters?.targetGameKey) {
    where.push('target_game_key = ?');
    params.push(resolveCanonicalGameKey(filters.targetGameKey));
  }
  if (filters?.enabledOnly) {
    where.push('enabled = 1');
  }
  const sql = `SELECT * FROM matrix_cross_promo_rules ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY enabled DESC, weight DESC, updated_at DESC`;
  const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
  return rows.map((r) => mapMatrixRuleRow(r as Record<string, unknown>));
}

export async function upsertMatrixCrossPromoRule(input: UpsertMatrixRuleInput): Promise<MatrixCrossPromoRuleRecord> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const source = resolveCanonicalGameKey(cleanStr(input.source_game_key, 32));
  const target = resolveCanonicalGameKey(cleanStr(input.target_game_key, 32));
  if (!source || !target) throw new Error('source_game_key 与 target_game_key 不能为空');
  if (source === target) throw new Error('源游戏与目标游戏不能相同');

  const targetDesc = getGameDescriptor(target);
  const slot = cleanStr(input.slot || 'lobby_float', 48) || 'lobby_float';
  const targetAppId = cleanStr(input.target_app_id || targetDesc?.wechatAppId || '', 64);
  const title = cleanStr(input.title || (targetDesc ? `《${targetDesc.displayName}》同厂新作` : target), 128);
  const subtitle = cleanStr(input.subtitle || '点击复制专属福利口令并试玩兄弟新作', 255);
  const badgeText = cleanStr(input.badge_text || '同厂新作', 32) || '同厂新作';
  const giftCode = cleanStr(input.gift_code || '', 32).toUpperCase();
  const campaignId = cleanStr(input.campaign_id || `${target}_matrix_p1`, 128);
  const creativeId = cleanStr(input.creative_id || `${target}_mat_${source}_01`, 128);
  const utmQuery = cleanStr(
    input.utm_query || buildMatrixUtmQuery({ source, slot, campaign: campaignId, creative: creativeId }),
    512,
  );
  const weight = Math.max(1, Math.min(1000, Math.round(Number(input.weight ?? 100) || 100)));
  const minClearedStage = Math.max(0, Math.min(100, Math.round(Number(input.min_cleared_stage ?? 1))));
  const enabled = input.enabled ? 1 : 0;
  const now = Date.now();

  if (input.id && Number.isFinite(Number(input.id))) {
    await pool.query(
      `UPDATE matrix_cross_promo_rules
          SET source_game_key = ?, target_game_key = ?, target_app_id = ?, slot = ?, title = ?, subtitle = ?,
              badge_text = ?, gift_code = ?, creative_id = ?, campaign_id = ?, utm_query = ?, weight = ?,
              min_cleared_stage = ?, enabled = ?, updated_at = ?
        WHERE id = ?`,
      [
        source,
        target,
        targetAppId,
        slot,
        title,
        subtitle,
        badgeText,
        giftCode,
        creativeId,
        campaignId,
        utmQuery,
        weight,
        minClearedStage,
        enabled,
        now,
        Number(input.id),
      ],
    );
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT * FROM matrix_cross_promo_rules WHERE id = ? LIMIT 1',
      [Number(input.id)],
    );
    if (rows.length > 0) return mapMatrixRuleRow(rows[0] as Record<string, unknown>);
  }

  await pool.query(
    `INSERT INTO matrix_cross_promo_rules
      (source_game_key, target_game_key, target_app_id, slot, title, subtitle, badge_text, gift_code,
       creative_id, campaign_id, utm_query, weight, min_cleared_stage, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       target_app_id = VALUES(target_app_id),
       title = VALUES(title),
       subtitle = VALUES(subtitle),
       badge_text = VALUES(badge_text),
       gift_code = VALUES(gift_code),
       creative_id = VALUES(creative_id),
       campaign_id = VALUES(campaign_id),
       utm_query = VALUES(utm_query),
       weight = VALUES(weight),
       min_cleared_stage = VALUES(min_cleared_stage),
       enabled = VALUES(enabled),
       updated_at = VALUES(updated_at)`,
    [
      source,
      target,
      targetAppId,
      slot,
      title,
      subtitle,
      badgeText,
      giftCode,
      creativeId,
      campaignId,
      utmQuery,
      weight,
      minClearedStage,
      enabled,
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM matrix_cross_promo_rules WHERE source_game_key = ? AND target_game_key = ? AND slot = ? LIMIT 1',
    [source, target, slot],
  );
  return mapMatrixRuleRow(rows[0] as Record<string, unknown>);
}

export async function deleteMatrixCrossPromoRule(id: number): Promise<boolean> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>('DELETE FROM matrix_cross_promo_rules WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

/** 供 `/api/client/v1/game-config` 非阻塞下发该源游当前生效的远程互推列表。 */
export async function getActiveClientCrossPromo(sourceGameKey: string): Promise<ClientCrossPromoItem[]> {
  if (!isMysqlMode()) return [];
  await ensurePublishingTables();
  const rules = await listMatrixCrossPromoRules({ sourceGameKey, enabledOnly: true });
  return rules
    .filter((r) => Boolean(r.target_app_id))
    .map((r) => ({
      rule_id: r.id,
      target_game_key: r.target_game_key,
      target_app_id: r.target_app_id,
      slot: r.slot,
      title: r.title,
      subtitle: r.subtitle,
      badge_text: r.badge_text,
      gift_code: r.gift_code,
      creative_id: r.creative_id,
      campaign_id: r.campaign_id,
      utm_query: r.utm_query,
      weight: r.weight,
      min_cleared_stage: r.min_cleared_stage,
    }));
}

/** 一键为指定目标游戏初始化 Top-5 高活兄弟游戏互推规则（默认仅开启已验证的 songjiang，其余就绪待负责人一键开启）。 */
export async function seedPilotMatrixRules(targetGameKey: string): Promise<{ seeded: number; rules: MatrixCrossPromoRuleRecord[] }> {
  const target = resolveCanonicalGameKey(targetGameKey || 'biehuang');
  const targetDesc = getGameDescriptor(target);
  const targetName = targetDesc?.displayName || target;
  const seeds: Array<{ source: string; slot: string; code: string; enabled: boolean; weight: number; badge: string }> = [
    { source: 'songjiang', slot: 'lobby_float', code: 'MAT01', enabled: true, weight: 120, badge: '梁山新作' },
    { source: 'blackrosa', slot: 'settle_card', code: 'MAT02', enabled: false, weight: 110, badge: '同厂新作' },
    { source: 'jiancai', slot: 'lobby_float', code: 'MAT03', enabled: false, weight: 100, badge: '同厂新作' },
    { source: 'hotpot', slot: 'welfare_wall', code: 'MAT04', enabled: false, weight: 90, badge: '试玩领礼' },
    { source: 'huahua', slot: 'welfare_wall', code: 'MAT05', enabled: false, weight: 80, badge: '试玩领礼' },
  ];
  const created: MatrixCrossPromoRuleRecord[] = [];
  for (const s of seeds) {
    if (s.source === target) continue;
    const r = await upsertMatrixCrossPromoRule({
      source_game_key: s.source,
      target_game_key: target,
      slot: s.slot,
      title: `《${targetName}》· 水泊割草新作`,
      subtitle: `输入专属口令 ${s.code} 立领招募令与元宝礼`,
      badge_text: s.badge,
      gift_code: s.code,
      creative_id: `${target}_mat_${s.source}_01`,
      campaign_id: `${target}_matrix_p1`,
      weight: s.weight,
      min_cleared_stage: 1,
      enabled: s.enabled,
    });
    created.push(r);
  }
  return { seeded: created.length, rules: created };
}

/**
 * 评估跨游互推源游 D1 防自噬状态（确定性纯函数，供中控台与 09:00 晨报共用）：
 * - 近 7 日 D1（不含今天，保证次日已成熟）与前 7 日基线 D1 对比；
 * - 双方样本均 >= 10 且下滑 >= 2.0pp 触发红色 alert（建议立即降权或调高 min_cleared_stage）；
 * - 下滑 1.0–2.0pp 触发 watch 观察态；任一方样本 < 10 返回 no_data（严禁低样本误报）。
 */
export function evaluateSourceD1Cannibalization(
  recentD1: number | null,
  baselineD1: number | null,
  recentSample: number,
  baselineSample: number,
): { delta_pp: number | null; status: CannibalizationStatus; advice: string } {
  const deltaPp =
    recentD1 !== null && baselineD1 !== null ? round2((recentD1 - baselineD1) * 100) : null;
  if (recentD1 === null || baselineD1 === null || recentSample < 10 || baselineSample < 10 || deltaPp === null) {
    return {
      delta_pp: deltaPp,
      status: 'no_data',
      advice: `样本积累中（近7日 ${recentSample} 人 / 基线 ${baselineSample} 人，双方均 ≥10 人后启用自动告警）`,
    };
  }
  if (deltaPp <= -2.0) {
    return {
      delta_pp: deltaPp,
      status: 'alert',
      advice: `源游 D1 较前 7 日基线下降 ${Math.abs(deltaPp).toFixed(1)}pp（超 -2.0pp 红线），建议立即调高 min_cleared_stage 或暂时关闭该源游互推`,
    };
  }
  if (deltaPp <= -1.0) {
    return {
      delta_pp: deltaPp,
      status: 'watch',
      advice: `源游 D1 轻微回落 ${Math.abs(deltaPp).toFixed(1)}pp（-1.0pp ~ -2.0pp 观察区），持续关注 48h`,
    };
  }
  return {
    delta_pp: deltaPp,
    status: 'safe',
    advice: deltaPp >= 0
      ? `源游 D1 稳健（+${deltaPp.toFixed(1)}pp），跨游导流零自噬`
      : `源游 D1 在正常波动范围内（${deltaPp.toFixed(1)}pp），未触发自噬红线`,
  };
}

export async function getStudioMatrixOverview(params?: {
  days?: number;
  targetGameKey?: string;
}): Promise<StudioMatrixOverviewResponse> {
  await ensurePublishingTables();
  await initAttributionStorage();
  const pool = await getMysqlPool();
  const days = Math.max(1, Math.min(90, Number(params?.days || 7)));
  const targetKey = params?.targetGameKey ? resolveCanonicalGameKey(params.targetGameKey) : '';
  const toDate = toShanghaiDateKey(Date.now());
  const fromDate = addDays(toDate, -(days - 1));
  const fromTs = dateStartTs(fromDate);
  const toTs = dateEndTs(toDate);

  // 1) 15 游近 N 天真实 WAU（优先 analytics_user_daily 全量玩家口径，兼容未跑归因的新游）
  const wauMap = new Map<string, number>();
  try {
    const [wauRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, COUNT(DISTINCT user_key) AS wau
         FROM analytics_user_daily
        WHERE date_key >= ? AND date_key <= ?
          AND is_active = 1
        GROUP BY game_key`,
      [fromDate, toDate],
    );
    for (const r of wauRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      wauMap.set(gk, (wauMap.get(gk) || 0) + Number(r.wau || 0));
    }
  } catch {
    const [wauRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, COUNT(DISTINCT user_key) AS wau
         FROM attributed_user_daily
        WHERE date_key >= ? AND date_key <= ?
        GROUP BY game_key`,
      [fromDate, toDate],
    );
    for (const r of wauRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      wauMap.set(gk, (wauMap.get(gk) || 0) + Number(r.wau || 0));
    }
  }

  // 1b) 源游 D1 防自噬对比基线：严格取已完整度过 24h 次日的成熟队列
  //     近 7 日成熟队列 [toDate-8 .. toDate-2]（其 D1 落在 [toDate-7 .. toDate-1] 已满 24h）
  //     vs 前 7 日基线 [toDate-15 .. toDate-9]，避免凌晨/上午因「昨天新客今天尚未回访」触发假红警
  const recentD1End = addDays(toDate, -2);
  const recentD1Start = addDays(toDate, -8);
  const baseD1End = addDays(toDate, -9);
  const baseD1Start = addDays(toDate, -15);
  const d1UpperBound = addDays(toDate, -1);
  const sourceD1Map = new Map<
    string,
    { recentCohort: number; recentRetained: number; baseCohort: number; baseRetained: number }
  >();
  try {
    const [d1Rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS recent_cohort,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? AND d1_retained = 1 THEN 1 ELSE 0 END) AS recent_retained,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS base_cohort,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? AND d1_retained = 1 THEN 1 ELSE 0 END) AS base_retained
         FROM (
           SELECT game_key,
                  user_key,
                  MIN(first_seen_date) AS first_seen_date,
                  MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained
             FROM analytics_user_daily
            WHERE first_seen_date BETWEEN ? AND ?
              AND date_key BETWEEN ? AND ?
            GROUP BY game_key, user_key
         ) t
        GROUP BY game_key`,
      [
        recentD1Start,
        recentD1End,
        recentD1Start,
        recentD1End,
        baseD1Start,
        baseD1End,
        baseD1Start,
        baseD1End,
        baseD1Start,
        recentD1End,
        baseD1Start,
        d1UpperBound,
      ],
    );
    for (const r of d1Rows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const cur = sourceD1Map.get(gk) || {
        recentCohort: 0,
        recentRetained: 0,
        baseCohort: 0,
        baseRetained: 0,
      };
      cur.recentCohort += Number(r.recent_cohort || 0);
      cur.recentRetained += Number(r.recent_retained || 0);
      cur.baseCohort += Number(r.base_cohort || 0);
      cur.baseRetained += Number(r.base_retained || 0);
      sourceD1Map.set(gk, cur);
    }
  } catch {
    // 兼容无 analytics_user_daily 环境
  }

  // 2) 全部规则
  const allRules = await listMatrixCrossPromoRules();

  // 3) 源游出站点击数（cross_promo_click 事件）
  const clickMap = new Map<string, number>();
  try {
    const [clickRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.target_game')), '') AS target_game,
              COUNT(1) AS clicks
         FROM analytics_events
        WHERE event_name = 'cross_promo_click'
          AND event_ts >= ? AND event_ts <= ?
        GROUP BY game_key, target_game`,
      [fromTs, toTs],
    );
    for (const r of clickRows) {
      const src = resolveCanonicalGameKey(String(r.game_key || ''));
      const tgt = resolveCanonicalGameKey(String(r.target_game || ''));
      const k = `${src}::${tgt}`;
      clickMap.set(k, (clickMap.get(k) || 0) + Number(r.clicks || 0));
    }
  } catch {
    // 若历史环境无该事件则保持 0
  }

  // 4) 目标游矩阵归因激活、D1 与估算 LTV（对齐 user_attribution.first_seen_ts + user_key）
  const installMap = new Map<string, { installs: number; d1: number; rev: number }>();
  try {
    const [instRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT ua.game_key AS target_game,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ua.raw_json, '$.from_game')), ua.channel, '') AS src_hint,
              COUNT(DISTINCT ua.user_key) AS installs,
              SUM(CASE WHEN EXISTS (
                SELECT 1 FROM analytics_user_daily d2
                 WHERE d2.game_key = ua.game_key
                   AND d2.user_key = ua.user_key
                   AND d2.is_active = 1
                   AND d2.date_key = DATE_FORMAT(DATE_ADD(DATE(FROM_UNIXTIME(ua.first_seen_ts / 1000)), INTERVAL 1 DAY), '%Y-%m-%d')
              ) THEN 1 ELSE 0 END) AS d1_users
         FROM user_attribution ua
        WHERE ua.channel_group = 'studio_matrix'
          AND ua.first_seen_ts >= ? AND ua.first_seen_ts <= ?
        GROUP BY ua.game_key, src_hint`,
      [fromTs, toTs],
    );
    for (const r of instRows) {
      const tgt = resolveCanonicalGameKey(String(r.target_game || ''));
      const src = resolveCanonicalGameKey(String(r.src_hint || '').replace(/^matrix_/, ''));
      const k = `${src}::${tgt}`;
      const cur = installMap.get(k) || { installs: 0, d1: 0, rev: 0 };
      cur.installs += Number(r.installs || 0);
      cur.d1 += Number(r.d1_users || 0);
      installMap.set(k, cur);
    }
  } catch {
    // 兼容空归因表
  }

  const outboundActiveCount = new Map<string, number>();
  const inboundActiveCount = new Map<string, number>();
  for (const r of allRules) {
    if (!r.enabled) continue;
    outboundActiveCount.set(r.source_game_key, (outboundActiveCount.get(r.source_game_key) || 0) + 1);
    inboundActiveCount.set(r.target_game_key, (inboundActiveCount.get(r.target_game_key) || 0) + 1);
  }

  const poolRows: MatrixGamePoolRow[] = ALL_GAMES.map((g) => ({
    game_key: g.gameKey,
    display_name: g.displayName,
    galaxy: resolveGameGalaxy(g.gameKey),
    wechat_app_id: g.wechatAppId || '',
    wau: wauMap.get(g.gameKey) || 0,
    active_outbound_rules: outboundActiveCount.get(g.gameKey) || 0,
    active_inbound_rules: inboundActiveCount.get(g.gameKey) || 0,
  }));

  const galaxies = STUDIO_GALAXIES.map((gal) => {
    const games = poolRows
      .filter((p) => p.galaxy === gal.id)
      .sort((a, b) => b.wau - a.wau);
    const total_wau = games.reduce((sum, x) => sum + x.wau, 0);
    return { ...gal, total_wau, games };
  });

  const filteredRules = targetKey ? allRules.filter((r) => r.target_game_key === targetKey || r.source_game_key === targetKey) : allRules;
  const rules: MatrixFunnelRuleRow[] = filteredRules.map((r) => {
    const pairKey = `${r.source_game_key}::${r.target_game_key}`;
    const clicks = clickMap.get(pairKey) || 0;
    const inst = installMap.get(pairKey) || { installs: 0, d1: 0, rev: 0 };
    const srcD1 = sourceD1Map.get(r.source_game_key) || {
      recentCohort: 0,
      recentRetained: 0,
      baseCohort: 0,
      baseRetained: 0,
    };
    const recentRate = srcD1.recentCohort > 0 ? round4(srcD1.recentRetained / srcD1.recentCohort) : null;
    const baseRate = srcD1.baseCohort > 0 ? round4(srcD1.baseRetained / srcD1.baseCohort) : null;
    const cann = evaluateSourceD1Cannibalization(recentRate, baseRate, srcD1.recentCohort, srcD1.baseCohort);
    return {
      ...r,
      source_display_name: getGameDescriptor(r.source_game_key)?.displayName || r.source_game_key,
      target_display_name: getGameDescriptor(r.target_game_key)?.displayName || r.target_game_key,
      source_galaxy: resolveGameGalaxy(r.source_game_key),
      target_galaxy: resolveGameGalaxy(r.target_game_key),
      source_wau: wauMap.get(r.source_game_key) || 0,
      clicks,
      attributed_installs: inst.installs,
      click_to_install_rate: clicks > 0 ? round4(inst.installs / clicks) : null,
      d1_retention_rate: inst.installs > 0 ? round4(inst.d1 / inst.installs) : null,
      avg_ltv_estimated_cny: inst.installs > 0 && inst.rev > 0 ? round2(inst.rev / inst.installs) : null,
      source_d1_recent: recentRate,
      source_d1_baseline: baseRate,
      source_d1_delta_pp: cann.delta_pp,
      source_d1_recent_sample: srcD1.recentCohort,
      source_d1_baseline_sample: srcD1.baseCohort,
      cannibalization_status: cann.status,
    };
  });

  // 汇总全部已开启外导源游的防自噬状态（红/黄告警靠前）
  const activeSourceKeys = Array.from(outboundActiveCount.keys());
  const cannibalizationAlerts: MatrixCannibalizationAlertRow[] = activeSourceKeys
    .map((srcKey) => {
      const srcD1 = sourceD1Map.get(srcKey) || {
        recentCohort: 0,
        recentRetained: 0,
        baseCohort: 0,
        baseRetained: 0,
      };
      const recentRate = srcD1.recentCohort > 0 ? round4(srcD1.recentRetained / srcD1.recentCohort) : null;
      const baseRate = srcD1.baseCohort > 0 ? round4(srcD1.baseRetained / srcD1.baseCohort) : null;
      const cann = evaluateSourceD1Cannibalization(recentRate, baseRate, srcD1.recentCohort, srcD1.baseCohort);
      return {
        source_game_key: srcKey,
        source_display_name: getGameDescriptor(srcKey)?.displayName || srcKey,
        recent_d1: recentRate,
        baseline_d1: baseRate,
        delta_pp: cann.delta_pp,
        recent_sample: srcD1.recentCohort,
        baseline_sample: srcD1.baseCohort,
        status: cann.status,
        enabled_rule_count: outboundActiveCount.get(srcKey) || 0,
        advice: cann.advice,
      };
    })
    .sort((a, b) => {
      const order: Record<CannibalizationStatus, number> = { alert: 0, watch: 1, safe: 2, no_data: 3 };
      return order[a.status] - order[b.status] || (a.delta_pp ?? 999) - (b.delta_pp ?? 999);
    });

  const activeSourcesToTarget = new Set(
    allRules.filter((r) => r.enabled && (!targetKey || r.target_game_key === targetKey)).map((r) => r.source_game_key),
  );
  const opportunities = poolRows
    .filter((p) => p.game_key !== targetKey && p.wau > 0 && !activeSourcesToTarget.has(p.game_key))
    .sort((a, b) => b.wau - a.wau);

  const totalStudioWau = poolRows.reduce((s, x) => s + x.wau, 0);
  const nonTargetWau = poolRows.filter((x) => x.game_key !== targetKey).reduce((s, x) => s + x.wau, 0);

  return {
    ok: true,
    window_days: days,
    target_game_key: targetKey,
    total_studio_wau: totalStudioWau,
    non_target_wau: nonTargetWau,
    active_rule_count: allRules.filter((r) => r.enabled).length,
    galaxies,
    rules,
    opportunities,
    cannibalization_alerts: cannibalizationAlerts,
  };
}

// ============================================================================
// 7. AI 48h 作战决策卡（publishing_decision_cards，老板一键拍板）
// ============================================================================

export interface UpsertDecisionCardInput {
  game_key: string;
  date_key?: string;
  window_days?: number;
  verdict_level?: string;
  headline: string;
  summary?: Record<string, unknown>;
  actions?: PublishingDecisionAction[];
  gene_verdicts?: Array<Record<string, unknown>>;
  markdown?: string;
}

function mapDecisionCardRow(r: Record<string, unknown>): PublishingDecisionCardRecord {
  const parseArr = (raw: unknown): unknown[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };
  const statusRaw = String(r.approval_status || 'pending');
  const approvalStatus: 'pending' | 'approved' | 'rejected' =
    statusRaw === 'approved' || statusRaw === 'rejected' ? statusRaw : 'pending';
  const levelRaw = String(r.verdict_level || 'cold_start');
  const verdictLevel: 'cold_start' | 'growing' | 'scale_ready' =
    levelRaw === 'growing' || levelRaw === 'scale_ready' ? levelRaw : 'cold_start';
  return {
    id: Number(r.id),
    game_key: String(r.game_key || ''),
    date_key: String(r.date_key || ''),
    window_days: Number(r.window_days || 7),
    verdict_level: verdictLevel,
    headline: String(r.headline || ''),
    summary: parseJsonObject(r.summary_json),
    actions: parseArr(r.actions_json) as PublishingDecisionAction[],
    gene_verdicts: parseArr(r.gene_verdicts_json) as Array<Record<string, unknown>>,
    markdown: String(r.markdown || ''),
    approval_status: approvalStatus,
    approved_by: String(r.approved_by || ''),
    approved_note: String(r.approved_note || ''),
    approved_at: r.approved_at != null ? Number(r.approved_at) : null,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
}

export async function listPublishingDecisionCards(gameKey?: string, limit = 15): Promise<PublishingDecisionCardRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  if (gameKey) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT * FROM publishing_decision_cards WHERE game_key = ? ORDER BY date_key DESC, updated_at DESC LIMIT ?',
      [resolveCanonicalGameKey(gameKey), safeLimit],
    );
    return rows.map((r) => mapDecisionCardRow(r as Record<string, unknown>));
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards ORDER BY date_key DESC, updated_at DESC LIMIT ?',
    [safeLimit],
  );
  return rows.map((r) => mapDecisionCardRow(r as Record<string, unknown>));
}

export async function upsertPublishingDecisionCard(
  input: UpsertDecisionCardInput,
): Promise<PublishingDecisionCardRecord> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const gk = resolveCanonicalGameKey(cleanStr(input.game_key, 32));
  if (!gk) throw new Error('game_key 不能为空');
  const dateKey = cleanStr(input.date_key || toShanghaiDateKey(Date.now()), 10);
  const windowDays = Math.max(1, Math.min(90, Number(input.window_days || 7)));
  const verdictLevel = ['cold_start', 'growing', 'scale_ready'].includes(String(input.verdict_level || ''))
    ? String(input.verdict_level)
    : 'cold_start';
  const headline = cleanStr(input.headline || '', 255);
  const summaryJson = JSON.stringify(input.summary || {});
  const actionsJson = JSON.stringify(input.actions || []);
  const geneJson = JSON.stringify(input.gene_verdicts || []);
  const markdown = String(input.markdown || '');
  const now = Date.now();

  await pool.query(
    `INSERT INTO publishing_decision_cards
      (game_key, date_key, window_days, verdict_level, headline, summary_json, actions_json,
       gene_verdicts_json, markdown, approval_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
     ON DUPLICATE KEY UPDATE
       window_days = VALUES(window_days),
       verdict_level = VALUES(verdict_level),
       headline = VALUES(headline),
       summary_json = VALUES(summary_json),
       actions_json = VALUES(actions_json),
       gene_verdicts_json = VALUES(gene_verdicts_json),
       markdown = VALUES(markdown),
       updated_at = VALUES(updated_at)`,
    [gk, dateKey, windowDays, verdictLevel, headline, summaryJson, actionsJson, geneJson, markdown, now, now],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards WHERE game_key = ? AND date_key = ? LIMIT 1',
    [gk, dateKey],
  );
  return mapDecisionCardRow(rows[0] as Record<string, unknown>);
}

export async function reviewPublishingDecisionCard(input: {
  id: number;
  status: 'approved' | 'rejected' | 'pending';
  actor?: string;
  note?: string;
}): Promise<PublishingDecisionCardRecord | null> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const actor = cleanStr(input.actor || 'producer', 64);
  const note = cleanStr(input.note || '', 255);
  const approvedAt = input.status === 'pending' ? null : now;
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE publishing_decision_cards
        SET approval_status = ?, approved_by = ?, approved_note = ?, approved_at = ?, updated_at = ?
      WHERE id = ?`,
    [input.status, actor, note, approvedAt, now, Number(input.id)],
  );
  if (res.affectedRows === 0) return null;
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards WHERE id = ? LIMIT 1',
    [Number(input.id)],
  );
  return rows.length ? mapDecisionCardRow(rows[0] as Record<string, unknown>) : null;
}

// ============================================================================
// 8. 全公司 15 游发行大盘总览（老板视角默认首页，GET /api/publishing/portfolio）
// ============================================================================
