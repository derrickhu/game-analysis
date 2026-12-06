import { getMysqlPool, isMysqlMode } from './db';
import { getConfig } from './config';
import { getEnabledAnalyticsGames } from './config/analytics-games';
import { ALL_GAMES, resolveCanonicalGameKey } from '../shared/games';
import { toShanghaiDateKey, toShanghaiHourKey } from './time';

/**
 * 数据治理与 AI Agent 语义底座：
 * 1. metric_catalog      —— 全工作室统一指标语义字典与 SQL 防踩坑指南
 * 2. studio_annotations  —— 发版 / 热更调难 / 活动上线 / 买量起停统一变更时间轴
 * 3. bi_anomalies        —— 自动化数据质量、凭证过期与异常巡检账本
 */

let governanceReady = false;

export interface MetricCatalogEntry {
  metric_key: string;
  display_name: string;
  domain: 'executive' | 'ua' | 'product' | 'monetization' | 'tech';
  definition: string;
  formula: string;
  source_table: string;
  pitfall_warning: string;
  updated_at: number;
}

export interface StudioAnnotationRow {
  id: number;
  game_key: string;
  event_date: string;
  category: 'release' | 'liveops' | 'ua' | 'balance' | 'incident' | 'other';
  title: string;
  app_version: string;
  detail: string;
  author: string;
  created_at: number;
}

export interface BiAnomalyRow {
  anomaly_key: string;
  game_key: string;
  severity: 'P0' | 'P1' | 'P2';
  category: string;
  title: string;
  detail: string;
  metric_value: number;
  threshold_value: number;
  status: 'open' | 'resolved';
  first_detected_at: number;
  last_detected_at: number;
}

const DEFAULT_METRIC_CATALOG: Array<Omit<MetricCatalogEntry, 'updated_at'>> = [
  {
    metric_key: 'studio_gross_revenue_cny',
    display_name: '工作室毛收入（微信+抖音流量主）',
    domain: 'executive',
    definition: '全工作室已注册游戏的微信流量主 + 抖音流量主真实结算毛收入之和（未扣平台税点、未含 180 天广告金激励返还）。',
    formula: 'SUM(wechat_ad_revenue_cny + IFNULL(douyin_ad_revenue_cny, 0)) WHERE game_key IN (注册游戏白名单)',
    source_table: 'business_daily_inputs',
    pitfall_warning: '必须按 ALL_GAMES 白名单过滤，避免计入历史残留脏 Key（如 xiaochu_merged_dup）。',
  },
  {
    metric_key: 'd0_roi',
    display_name: '首日回本率（D0 ROAS）',
    domain: 'ua',
    definition: '指定日期窗口内的平台匹配真实收入除以买量消耗；wechat 看微信收入，douyin 看抖音收入，全平台看微信+抖音合计。',
    formula: 'total_real_revenue_cny / spend_cny',
    source_table: 'business_daily_inputs',
    pitfall_warning: '样本新增 < 100 时波动大不可直接下止损结论；绝对禁止直接 SUM(tencent_ads_targeting_tag_reports_raw.cost_cny)（多维叠加会膨胀 3 倍！）。',
  },
  {
    metric_key: 'slot_calibrated_ad_ltv',
    display_name: '分广告位真实 eCPM 校准 LTV',
    domain: 'monetization',
    definition: '基于 wechat_publisher_ad_daily 按 ad_slot（激励视频/插屏/原生模板）分别校准 eCPM 后累计至用户日活与队列的 LTV（含 IAP 收入）。',
    formula: '(SUM(ad_revenue_estimated_cny) + SUM(iap_revenue_cny)) / cohort_size',
    source_table: 'analytics_cohort_ltv_daily',
    pitfall_warning: '禁止用总微信收入/总曝光混算 eCPM（模板 ¥0.31 与激励 ¥42 差 135 倍）；只取 is_complete_day = 1 的成熟队列做 D3/D7 预测。',
  },
  {
    metric_key: 'dau_and_retention',
    display_name: '真实 DAU 与分队列留存率',
    domain: 'product',
    definition: '剔除 devtools/editor/GM 测试流量，并对登录前后 anonymous_id→user_id 归并后的真实活跃用户与次日/3日/7日留存。',
    formula: 'retained_users / cohort_size (cohort_date >= 2026-01-01)',
    source_table: 'analytics_user_daily / analytics_cohort_retention_daily',
    pitfall_warning: '查询原始 analytics_events 时只能覆盖近 7 天，长期分析必须读 analytics_user_daily 与 fact_*_daily 表。',
  },
  {
    metric_key: 'level_pass_and_tutorial_funnel',
    display_name: '全游通用新手与关卡漏斗',
    domain: 'product',
    definition: '按游戏×日期×平台×版本号永久留存的新手每步转化人数与每关开局/通关/失败率，自动兼容 guide_step。',
    formula: 'clear_cnt / start_cnt',
    source_table: 'fact_tutorial_funnel_daily / fact_level_progress_daily',
    pitfall_warning: '勿再只读旧表 game_level_pass_rates（该表仅限 hotpot 单游）；新分析一律读 fact_level_progress_daily。',
  },
  {
    metric_key: 'boot_and_tech_health',
    display_name: '启动加载漏斗与技术稳定性',
    domain: 'tech',
    definition: '首屏各里程碑（boot_start→home_ready）的 P50/P90 耗时、按机型档位×网络的崩溃率、丢包量与人均会话时长。',
    formula: 'error_users / active_users',
    source_table: 'fact_boot_funnel_daily / fact_tech_health_daily',
    pitfall_warning: '需确认目标游戏已升级至 @gp/publish-sdk v0.4.0+，老版本客户端缺少 boot_milestone 与 session_end.duration_ms。',
  },
];

export async function ensureGovernanceTables(): Promise<void> {
  if (!isMysqlMode() || governanceReady) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS metric_catalog (
      metric_key VARCHAR(64) PRIMARY KEY,
      display_name VARCHAR(128) NOT NULL,
      domain VARCHAR(24) NOT NULL,
      definition TEXT NOT NULL,
      formula TEXT NOT NULL,
      source_table VARCHAR(128) NOT NULL,
      pitfall_warning TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS studio_annotations (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      game_key VARCHAR(32) NOT NULL,
      event_date VARCHAR(10) NOT NULL,
      category VARCHAR(24) NOT NULL DEFAULT 'release',
      title VARCHAR(160) NOT NULL,
      app_version VARCHAR(32) NOT NULL DEFAULT '',
      detail TEXT NOT NULL,
      author VARCHAR(64) NOT NULL DEFAULT 'system',
      created_at BIGINT NOT NULL,
      INDEX idx_ann_game_date (game_key, event_date),
      INDEX idx_ann_date (event_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bi_anomalies (
      anomaly_key VARCHAR(128) PRIMARY KEY,
      game_key VARCHAR(32) NOT NULL,
      severity VARCHAR(8) NOT NULL,
      category VARCHAR(32) NOT NULL,
      title VARCHAR(160) NOT NULL,
      detail TEXT NOT NULL,
      metric_value DOUBLE NOT NULL DEFAULT 0,
      threshold_value DOUBLE NOT NULL DEFAULT 0,
      status VARCHAR(16) NOT NULL DEFAULT 'open',
      first_detected_at BIGINT NOT NULL,
      last_detected_at BIGINT NOT NULL,
      INDEX idx_anom_status_sev (status, severity),
      INDEX idx_anom_game (game_key, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const now = Date.now();
  for (const item of DEFAULT_METRIC_CATALOG) {
    await pool.query(
      `INSERT INTO metric_catalog (metric_key, display_name, domain, definition, formula, source_table, pitfall_warning, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         display_name = VALUES(display_name),
         domain = VALUES(domain),
         definition = VALUES(definition),
         formula = VALUES(formula),
         source_table = VALUES(source_table),
         pitfall_warning = VALUES(pitfall_warning),
         updated_at = VALUES(updated_at)`,
      [
        item.metric_key,
        item.display_name,
        item.domain,
        item.definition,
        item.formula,
        item.source_table,
        item.pitfall_warning,
        now,
      ],
    );
  }

  governanceReady = true;
}

export async function listMetricCatalog(): Promise<MetricCatalogEntry[]> {
  await ensureGovernanceTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query('SELECT * FROM metric_catalog ORDER BY domain ASC, metric_key ASC');
  return rows as MetricCatalogEntry[];
}

export async function listStudioAnnotations(opts: {
  gameKey?: string;
  fromDate?: string;
  toDate?: string;
  limit?: number;
} = {}): Promise<StudioAnnotationRow[]> {
  await ensureGovernanceTables();
  const pool = await getMysqlPool();
  const conds: string[] = [];
  const params: unknown[] = [];
  if (opts.gameKey && opts.gameKey !== 'all') {
    conds.push("(game_key = ? OR game_key = '*')");
    params.push(opts.gameKey);
  }
  if (opts.fromDate) {
    conds.push('event_date >= ?');
    params.push(opts.fromDate);
  }
  if (opts.toDate) {
    conds.push('event_date <= ?');
    params.push(opts.toDate);
  }
  const where = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(500, Number(opts.limit) || 100));
  const [rows] = await pool.query(
    `SELECT * FROM studio_annotations ${where} ORDER BY event_date DESC, id DESC LIMIT ?`,
    [...params, limit],
  );
  return rows as StudioAnnotationRow[];
}

export async function createStudioAnnotation(input: {
  game_key: string;
  event_date: string;
  category?: StudioAnnotationRow['category'];
  title: string;
  app_version?: string;
  detail?: string;
  author?: string;
}): Promise<StudioAnnotationRow> {
  await ensureGovernanceTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [res] = await pool.query(
    `INSERT INTO studio_annotations (game_key, event_date, category, title, app_version, detail, author, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      String(input.game_key || '*').slice(0, 32),
      String(input.event_date || '').slice(0, 10),
      String(input.category || 'release').slice(0, 24),
      String(input.title || '').slice(0, 160),
      String(input.app_version || '').slice(0, 32),
      String(input.detail || ''),
      String(input.author || 'agent').slice(0, 64),
      now,
    ],
  );
  const insertId = Number((res as { insertId?: number }).insertId || 0);
  const [rows] = await pool.query('SELECT * FROM studio_annotations WHERE id = ?', [insertId]);
  return (rows as StudioAnnotationRow[])[0];
}

export interface DataQualityAuditSummary {
  audited_at: number;
  open_anomalies: number;
  p0_count: number;
  p1_count: number;
  p2_count: number;
  expired_tokens: Array<{ provider: string; game_key: string; expired_days: number }>;
  anomalies: BiAnomalyRow[];
}

/**
 * 全工作室数据质量与外部凭证巡检：
 * 自动检测 Token 过期、归因盲区、OpenID 覆盖低、假版本号、时长丢失、刷屏异常与脏 Key，落库 bi_anomalies。
 */
export async function runStudioDataQualityAudit(): Promise<DataQualityAuditSummary> {
  await ensureGovernanceTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const detected: Array<Omit<BiAnomalyRow, 'status' | 'first_detected_at' | 'last_detected_at'>> = [];
  const expiredTokens: Array<{ provider: string; game_key: string; expired_days: number }> = [];

  // 1) 外部平台 OAuth Token 过期/临期巡检（跳过按需自动续期的 2h client_credential 缓存：wechat_publisher / douyin_publisher）
  const [tokenRows] = await pool.query(
    `SELECT provider, game_key, subject_id, expires_at FROM external_api_tokens`,
  );
  const canonicalKeys = new Set(ALL_GAMES.map((g) => g.gameKey));
  const autoRefreshingClientCredProviders = new Set(['wechat_publisher', 'douyin_publisher']);
  for (const row of tokenRows as Array<{ provider: string; game_key: string; expires_at: number }>) {
    if (!canonicalKeys.has(row.game_key)) continue;
    if (autoRefreshingClientCredProviders.has(row.provider)) continue;
    const exp = Number(row.expires_at || 0);
    if (exp <= 0) continue;
    const diffDays = Math.round((now - exp) / 86_400_000);
    if (exp < now) {
      expiredTokens.push({ provider: row.provider, game_key: row.game_key, expired_days: Math.max(1, diffDays) });
      detected.push({
        anomaly_key: `token_expired:${row.provider}:${row.game_key}`,
        game_key: row.game_key,
        severity: row.provider === 'tencent_ads' ? 'P0' : 'P1',
        category: 'token_expired',
        title: `${row.provider} 凭证已过期 ${Math.max(1, diffDays)} 天`,
        detail: `游戏 ${row.game_key} 的 ${row.provider} Token 已过期，对应投放消耗/收益同步处于静默失败状态，请尽快重新授权。`,
        metric_value: Math.max(1, diffDays),
        threshold_value: 0,
      });
    } else if (exp - now < 7 * 86_400_000 && row.provider === 'tencent_ads') {
      const remainDays = Math.max(0, Math.ceil((exp - now) / 86_400_000));
      detected.push({
        anomaly_key: `token_expiring:${row.provider}:${row.game_key}`,
        game_key: row.game_key,
        severity: 'P1',
        category: 'token_expiring',
        title: `${row.provider} 凭证将在 ${remainDays} 天内过期`,
        detail: `请提前刷新 ${row.game_key} 的 ${row.provider} Token，避免买量日报中断。`,
        metric_value: remainDays,
        threshold_value: 7,
      });
    }
  }

  // 2) 近 7 天埋点质量体检（按游戏一次聚合，极低开销）
  const [evRows] = await pool.query(`
    SELECT
      game_key,
      COUNT(*) AS events_7d,
      COUNT(DISTINCT COALESCE(NULLIF(user_id,''), anonymous_id)) AS users_7d,
      COUNT(DISTINCT NULLIF(user_id,'')) AS real_uid_7d,
      SUM(CASE WHEN app_version IN ('','0.0.0','0.1.0','1.0.0') OR app_version IS NULL THEN 1 ELSE 0 END) AS dummy_ver_cnt,
      SUM(CASE WHEN event_name = 'attribution_touchpoint' THEN 1 ELSE 0 END) AS attr_cnt,
      SUM(CASE WHEN event_name = 'session_end' THEN 1 ELSE 0 END) AS sess_end_cnt,
      SUM(CASE WHEN event_name = 'session_end' AND CAST(JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.duration_ms')) AS SIGNED) > 0 THEN 1 ELSE 0 END) AS valid_dur_cnt,
      SUM(CASE WHEN event_name = 'tutorial_step' THEN 1 ELSE 0 END) AS tut_cnt,
      SUM(CASE WHEN event_name = 'sdk_dropped' THEN 1 ELSE 0 END) AS dropped_cnt
    FROM analytics_events
    WHERE LOWER(IFNULL(platform,'')) NOT IN ('devtools','dev','editor')
    GROUP BY game_key
  `);

  const evByGame = new Map<string, Record<string, number>>();
  for (const r of evRows as Array<Record<string, unknown>>) {
    evByGame.set(String(r.game_key), {
      events_7d: Number(r.events_7d || 0),
      users_7d: Number(r.users_7d || 0),
      real_uid_7d: Number(r.real_uid_7d || 0),
      dummy_ver_cnt: Number(r.dummy_ver_cnt || 0),
      attr_cnt: Number(r.attr_cnt || 0),
      sess_end_cnt: Number(r.sess_end_cnt || 0),
      valid_dur_cnt: Number(r.valid_dur_cnt || 0),
      tut_cnt: Number(r.tut_cnt || 0),
      dropped_cnt: Number(r.dropped_cnt || 0),
    });
  }

  for (const game of getEnabledAnalyticsGames()) {
    const s = evByGame.get(game.gameKey);
    if (!s || s.events_7d === 0) continue;

    if (s.users_7d >= 10) {
      const uidRate = s.real_uid_7d / s.users_7d;
      if (uidRate < 0.6) {
        detected.push({
          anomaly_key: `low_uid_rate:${game.gameKey}`,
          game_key: game.gameKey,
          severity: uidRate < 0.2 ? 'P0' : 'P1',
          category: 'identity_gap',
          title: `真实 OpenID 覆盖率偏低（${(uidRate * 100).toFixed(1)}%）`,
          detail: `近 7 天 ${s.users_7d} 用户仅 ${s.real_uid_7d} 人携带 user_id，请检查登录与 SetUserId 时序。`,
          metric_value: Math.round(uidRate * 1000) / 10,
          threshold_value: 60,
        });
      }

      if (s.attr_cnt === 0) {
        detected.push({
          anomaly_key: `missing_attribution:${game.gameKey}`,
          game_key: game.gameKey,
          severity: 'P1',
          category: 'attribution_blind',
          title: '未上报归因触点（attribution_touchpoint = 0）',
          detail: `买量开启前需升级 @gp/publish-sdk v0.4.0+ 自动采集启动归因，否则全部新增将被归为 organic。`,
          metric_value: 0,
          threshold_value: 1,
        });
      }
    }

    const dummyRate = s.dummy_ver_cnt / s.events_7d;
    if (s.events_7d >= 50 && dummyRate > 0.5) {
      detected.push({
        anomaly_key: `dummy_app_version:${game.gameKey}`,
        game_key: game.gameKey,
        severity: 'P1',
        category: 'dummy_version',
        title: `客户端版本号为占位值（${(dummyRate * 100).toFixed(1)}%）`,
        detail: `近 7 天 ${s.dummy_ver_cnt}/${s.events_7d} 事件携带 0.1.0/1.0.0 假版本号，无法按版本对比留存与崩溃。`,
        metric_value: Math.round(dummyRate * 1000) / 10,
        threshold_value: 50,
      });
    }

    if (s.sess_end_cnt >= 20 && s.valid_dur_cnt / s.sess_end_cnt < 0.2) {
      detected.push({
        anomaly_key: `missing_duration:${game.gameKey}`,
        game_key: game.gameKey,
        severity: 'P1',
        category: 'missing_duration',
        title: `session_end 缺失有效时长（${s.valid_dur_cnt}/${s.sess_end_cnt}）`,
        detail: `请升级至 @gp/publish-sdk v0.4.0+ 自动补齐 duration_ms，恢复人均在线时长指标。`,
        metric_value: s.valid_dur_cnt,
        threshold_value: Math.ceil(s.sess_end_cnt * 0.2),
      });
    }

    if (s.users_7d >= 10 && s.tut_cnt / s.users_7d > 50) {
      const perUser = Math.round((s.tut_cnt / s.users_7d) * 10) / 10;
      detected.push({
        anomaly_key: `tutorial_spam:${game.gameKey}`,
        game_key: game.gameKey,
        severity: 'P0',
        category: 'event_spam',
        title: `tutorial_step 异常刷屏（人均 ${perUser} 次）`,
        detail: `近 7 天产生 ${s.tut_cnt} 条 tutorial_step（用户数 ${s.users_7d}），疑似重复触发 Bug，请升级 SDK 或修复客户端调用点。`,
        metric_value: perUser,
        threshold_value: 50,
      });
    }

    if (s.dropped_cnt >= 100) {
      detected.push({
        anomaly_key: `sdk_dropped:${game.gameKey}`,
        game_key: game.gameKey,
        severity: 'P2',
        category: 'sdk_dropped',
        title: `客户端埋点队列丢包偏高（7 天 ${s.dropped_cnt} 次）`,
        detail: `建议排查高频非核心事件并启用 SDK 防刷屏限流。`,
        metric_value: s.dropped_cnt,
        threshold_value: 100,
      });
    }
  }

  // 3) 历史脏 Key 检测（business_daily_inputs 中不在 ALL_GAMES 的游离 Key）
  const [bizKeyRows] = await pool.query(
    `SELECT game_key, COUNT(*) AS cnt, ROUND(SUM(wechat_ad_revenue_cny + IFNULL(douyin_ad_revenue_cny,0)),2) AS rev
       FROM business_daily_inputs
      GROUP BY game_key`,
  );
  for (const r of bizKeyRows as Array<{ game_key: string; cnt: number; rev: number }>) {
    if (!canonicalKeys.has(r.game_key)) {
      detected.push({
        anomaly_key: `dirty_game_key:${r.game_key}`,
        game_key: r.game_key,
        severity: 'P2',
        category: 'dirty_game_key',
        title: `business_daily_inputs 存在未登记历史脏 Key「${r.game_key}」`,
        detail: `含 ${r.cnt} 天记录（毛收入 ¥${r.rev}），需核对是否已合并至规范 game_key 后清理。`,
        metric_value: Number(r.rev || 0),
        threshold_value: 0,
      });
    }
  }

  // 4) 微信流量主“有埋点曝光却无流量主收入”与“汇总接口延迟超 24h”自动巡检
  const shanghaiHour = Number(toShanghaiHourKey(now).slice(11, 13));
  const configuredWxKeys = new Set(
    getConfig().wechatPublisher.gameMappings.map((m) => resolveCanonicalGameKey(m.gameKey)),
  );
  if (shanghaiHour >= 12 && configuredWxKeys.size > 0) {
    const yesterday = toShanghaiDateKey(now - 86_400_000);
    const [adShowRows] = await pool.query(
      `SELECT game_key, SUM(ad_show_cnt) AS shows
         FROM analytics_user_daily
        WHERE date_key = ? AND platform = 'wechat'
        GROUP BY game_key
       HAVING SUM(ad_show_cnt) >= 5`,
      [yesterday],
    );
    const [bizYdayRows] = await pool.query(
      `SELECT game_key, wechat_ad_revenue_cny, wechat_ad_impressions
         FROM business_daily_inputs
        WHERE date_key = ?`,
      [yesterday],
    );
    const bizYdayMap = new Map<string, { rev: number; imp: number }>();
    for (const r of bizYdayRows as Array<{ game_key: string; wechat_ad_revenue_cny: number; wechat_ad_impressions: number }>) {
      bizYdayMap.set(String(r.game_key), {
        rev: Number(r.wechat_ad_revenue_cny || 0),
        imp: Number(r.wechat_ad_impressions || 0),
      });
    }
    for (const r of adShowRows as Array<{ game_key: string; shows: number }>) {
      const gKey = resolveCanonicalGameKey(String(r.game_key));
      if (!configuredWxKeys.has(gKey)) continue;
      const shows = Number(r.shows || 0);
      const biz = bizYdayMap.get(gKey);
      if (!biz || (biz.imp <= 0 && biz.rev <= 0)) {
        detected.push({
          anomaly_key: `publisher_missing_revenue:${gKey}`,
          game_key: gKey,
          severity: 'P1',
          category: 'publisher_sync',
          title: `昨日（${yesterday}）微信有 ${shows} 次广告曝光，但流量主收入仍为 0`,
          detail: `次日 12:00 后微信 adpos_general 与 adunit_general 均未返回 ${yesterday} 数据，请排查小游戏流量主开通状态、广告位绑定或 AppSecret 权限。`,
          metric_value: shows,
          threshold_value: 5,
        });
      }
    }

    const dayBeforeYesterday = toShanghaiDateKey(now - 2 * 86_400_000);
    const [staleFallbackRows] = await pool.query(
      `SELECT game_key, COUNT(*) AS cnt
         FROM wechat_publisher_ad_daily
        WHERE date_key = ?
          AND JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$._source')) = 'adunit_fallback'
        GROUP BY game_key`,
      [dayBeforeYesterday],
    );
    for (const r of staleFallbackRows as Array<{ game_key: string; cnt: number }>) {
      const gKey = String(r.game_key);
      if (!configuredWxKeys.has(gKey)) continue;
      detected.push({
        anomaly_key: `publisher_adpos_delayed:${gKey}`,
        game_key: gKey,
        severity: 'P2',
        category: 'publisher_sync',
        title: `${dayBeforeYesterday} 微信汇总接口延迟超 24h（当前由明细兜底）`,
        detail: `微信 publisher_adpos_general 仍未补发 ${dayBeforeYesterday} 精准汇总行，看板当前以 publisher_adunit_general 聚合数据展示，待官方出数后将自动校准。`,
        metric_value: Number(r.cnt || 0),
        threshold_value: 0,
      });
    }
  }

  // 落库：标记历史已消失异常为 resolved，新增/刷新当前 open 异常
  const activeKeys = new Set(detected.map((d) => d.anomaly_key));
  const [existingRows] = await pool.query(`SELECT anomaly_key FROM bi_anomalies WHERE status = 'open'`);
  for (const row of existingRows as Array<{ anomaly_key: string }>) {
    if (!activeKeys.has(row.anomaly_key)) {
      await pool.query(`UPDATE bi_anomalies SET status = 'resolved', last_detected_at = ? WHERE anomaly_key = ?`, [
        now,
        row.anomaly_key,
      ]);
    }
  }

  for (const a of detected) {
    await pool.query(
      `INSERT INTO bi_anomalies
         (anomaly_key, game_key, severity, category, title, detail, metric_value, threshold_value, status, first_detected_at, last_detected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
       ON DUPLICATE KEY UPDATE
         severity = VALUES(severity),
         title = VALUES(title),
         detail = VALUES(detail),
         metric_value = VALUES(metric_value),
         threshold_value = VALUES(threshold_value),
         status = 'open',
         last_detected_at = VALUES(last_detected_at)`,
      [a.anomaly_key, a.game_key, a.severity, a.category, a.title, a.detail, a.metric_value, a.threshold_value, now, now],
    );
  }

  const [openRows] = await pool.query(
    `SELECT * FROM bi_anomalies WHERE status = 'open' ORDER BY FIELD(severity, 'P0', 'P1', 'P2'), game_key ASC`,
  );
  const anomalies = openRows as BiAnomalyRow[];

  return {
    audited_at: now,
    open_anomalies: anomalies.length,
    p0_count: anomalies.filter((a) => a.severity === 'P0').length,
    p1_count: anomalies.filter((a) => a.severity === 'P1').length,
    p2_count: anomalies.filter((a) => a.severity === 'P2').length,
    expired_tokens: expiredTokens,
    anomalies,
  };
}

export async function listOpenAnomalies(gameKey?: string): Promise<BiAnomalyRow[]> {
  await ensureGovernanceTables();
  const pool = await getMysqlPool();
  if (gameKey && gameKey !== 'all') {
    const [rows] = await pool.query(
      `SELECT * FROM bi_anomalies WHERE status = 'open' AND game_key = ? ORDER BY FIELD(severity, 'P0', 'P1', 'P2')`,
      [gameKey],
    );
    return rows as BiAnomalyRow[];
  }
  const [rows] = await pool.query(
    `SELECT * FROM bi_anomalies WHERE status = 'open' ORDER BY FIELD(severity, 'P0', 'P1', 'P2'), game_key ASC`,
  );
  return rows as BiAnomalyRow[];
}
