/**
 * GameOS AI 投放中心表结构 DDL、安全字段迁移、行映射器与不可篡改财务审计日志。
 *
 * 6 张业务表：
 *  1) ua_ad_accounts             多平台账户、余额与 AES-256-GCM 加密凭证
 *  2) ua_campaigns               Draft-Only 投放计划台账（测款/放量双池）
 *  3) ua_ad_daily_metrics        分日消耗与真实归因双口径损益指标
 *  4) ua_optimization_decisions  48h AI 盯盘审批卡片
 *  5) ua_conversion_postbacks    gdt_vid / click_id 服务端 oCPX 转化回传流水
 *  6) ua_audit_logs              财务与权限关键操作审计流水
 */
import type mysql from 'mysql2/promise';
import { resolveCanonicalGameKey } from '../../shared/games';
import type {
  UaAccountAuthMode,
  UaAccountRecord,
  UaAccountStatus,
  UaAuditLogRecord,
  UaBidStrategy,
  UaCampaignRecord,
  UaCampaignStatus,
  UaDailyMetricRecord,
  UaDecisionRecord,
  UaDecisionSeverity,
  UaDecisionStatus,
  UaDecisionType,
  UaFundingSource,
  UaPlatform,
  UaPoolType,
  UaPostbackEventType,
  UaPostbackRecord,
  UaPostbackStatus,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import {
  decryptCredentialsPayload,
  hasLiveApiCredentials,
  maskCredentialsForClient,
} from './crypto';

let uaTablesReady = false;

export const VALID_PLATFORMS = new Set<UaPlatform>(['tencent_ads', 'ocean_engine', 'wx_mp_boost', 'kuaishou_ads']);
export const VALID_AUTH_MODES = new Set<UaAccountAuthMode>(['api_oauth', 'runner_bridge', 'csv_import']);
export const VALID_ACCOUNT_STATUS = new Set<UaAccountStatus>(['pending_auth', 'connected', 'token_expired', 'paused']);
export const VALID_POOLS = new Set<UaPoolType>(['test_pool', 'scale_pool']);
export const VALID_FUNDING = new Set<UaFundingSource>(['incentive_credit', 'cash', 'mixed']);
export const VALID_BID = new Set<UaBidStrategy>([
  'IAA_D1_ROI',
  'IAA_D7_ROI',
  'KEY_ACTION_AD_VIEW',
  'FIRST_LEVEL_CLEAR',
  'DIRECT_PLAY_REGISTER',
]);
export const VALID_POSTBACK_EVENTS = new Set<UaPostbackEventType>([
  'register',
  'level1_clear',
  'ad_view_3',
  'ad_revenue',
]);

export function cleanStr(v: unknown, maxLen = 255): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

export function cleanNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

export function addDays(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function cleanUaPlatform(raw: unknown): UaPlatform {
  const s = cleanStr(raw, 32) as UaPlatform;
  return VALID_PLATFORMS.has(s) ? s : 'tencent_ads';
}

async function addColumnIfMissing(
  pool: mysql.Pool,
  tableName: string,
  columnName: string,
  ddl: string,
): Promise<void> {
  try {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${ddl}`);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_FIELDNAME') throw err;
  }
}

export async function ensureUaAdCenterSchemaOnly(): Promise<void> {
  if (uaTablesReady) return;
  if (!isMysqlMode()) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_ad_accounts (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      platform VARCHAR(32) NOT NULL,
      account_name VARCHAR(128) NOT NULL,
      advertiser_id VARCHAR(64) NOT NULL DEFAULT '',
      auth_mode VARCHAR(32) NOT NULL DEFAULT 'csv_import',
      status VARCHAR(32) NOT NULL DEFAULT 'pending_auth',
      cash_balance_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      incentive_credit_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      daily_budget_cap_cny DECIMAL(12,2) NOT NULL DEFAULT 300,
      auto_emergency_pause TINYINT(1) NOT NULL DEFAULT 1,
      credentials_json MEDIUMTEXT NULL,
      notes TEXT NULL,
      last_synced_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      KEY idx_ua_acc_plat (platform, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_campaigns (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NULL,
      platform VARCHAR(32) NOT NULL,
      game_key VARCHAR(64) NOT NULL,
      campaign_name VARCHAR(191) NOT NULL,
      remote_campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      pool_type VARCHAR(32) NOT NULL DEFAULT 'test_pool',
      funding_source VARCHAR(32) NOT NULL DEFAULT 'incentive_credit',
      bid_strategy VARCHAR(64) NOT NULL DEFAULT 'KEY_ACTION_AD_VIEW',
      target_cpi_cny DECIMAL(10,2) NOT NULL DEFAULT 1.00,
      target_d1_roas DECIMAL(10,4) NOT NULL DEFAULT 0.3500,
      daily_budget_cny DECIMAL(12,2) NOT NULL DEFAULT 200.00,
      creative_ids_json TEXT NULL,
      targeting_json TEXT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'draft',
      ocpx_gate_snapshot_json TEXT NULL,
      notes TEXT NULL,
      last_scaled_at BIGINT NULL,
      launched_at BIGINT NULL,
      created_by VARCHAR(64) NOT NULL DEFAULT 'AI 投放中心',
      approved_by VARCHAR(64) NOT NULL DEFAULT '',
      approved_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      KEY idx_ua_camp_status (status, platform),
      KEY idx_ua_camp_game (game_key, platform)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_ad_daily_metrics (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      metric_date VARCHAR(16) NOT NULL,
      platform VARCHAR(32) NOT NULL,
      account_id BIGINT NULL,
      campaign_id BIGINT NULL,
      campaign_name VARCHAR(191) NOT NULL,
      game_key VARCHAR(64) NOT NULL,
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      spend_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      cash_spend_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      incentive_spend_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      impressions BIGINT NOT NULL DEFAULT 0,
      clicks BIGINT NOT NULL DEFAULT 0,
      platform_conversions BIGINT NOT NULL DEFAULT 0,
      attributed_new_users BIGINT NOT NULL DEFAULT 0,
      d1_retained_users BIGINT NOT NULL DEFAULT 0,
      d1_revenue_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      d7_revenue_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      source VARCHAR(32) NOT NULL DEFAULT 'csv_import',
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uk_ua_metric_slot (metric_date, platform, game_key, campaign_name(120), creative_id(64)),
      KEY idx_ua_metric_date (metric_date, platform),
      KEY idx_ua_metric_camp (campaign_id, metric_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_optimization_decisions (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      campaign_id BIGINT NULL,
      game_key VARCHAR(64) NOT NULL,
      platform VARCHAR(32) NOT NULL,
      decision_type VARCHAR(32) NOT NULL,
      severity VARCHAR(8) NOT NULL DEFAULT 'p1',
      title VARCHAR(255) NOT NULL,
      reason TEXT NOT NULL,
      metrics_snapshot_json TEXT NULL,
      proposed_action_json TEXT NULL,
      status VARCHAR(32) NOT NULL DEFAULT 'pending',
      reviewed_by VARCHAR(64) NOT NULL DEFAULT '',
      reviewed_at BIGINT NULL,
      execution_note TEXT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      KEY idx_ua_dec_status (status, severity, created_at),
      KEY idx_ua_dec_camp (campaign_id, decision_type, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_conversion_postbacks (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      platform VARCHAR(32) NOT NULL,
      game_key VARCHAR(64) NOT NULL,
      openid VARCHAR(128) NOT NULL DEFAULT '',
      click_id VARCHAR(191) NOT NULL DEFAULT '',
      gdt_vid VARCHAR(191) NOT NULL DEFAULT '',
      event_type VARCHAR(32) NOT NULL,
      event_value_cny DECIMAL(10,4) NOT NULL DEFAULT 0,
      status VARCHAR(32) NOT NULL DEFAULT 'dry_run',
      http_status INT NULL,
      response_snippet VARCHAR(512) NOT NULL DEFAULT '',
      retry_count INT NOT NULL DEFAULT 0,
      dedupe_key VARCHAR(191) NULL,
      created_at BIGINT NOT NULL,
      sent_at BIGINT NULL,
      KEY idx_ua_pb_created (created_at, platform, status),
      KEY idx_ua_pb_game (game_key, event_type, created_at),
      UNIQUE KEY uk_ua_pb_dedupe (dedupe_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await addColumnIfMissing(pool, 'ua_conversion_postbacks', 'dedupe_key', 'VARCHAR(191) NULL AFTER retry_count');
  await pool
    .query(`CREATE UNIQUE INDEX uk_ua_pb_dedupe ON ua_conversion_postbacks (dedupe_key)`)
    .catch(() => undefined);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_audit_logs (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(32) NOT NULL,
      entity_id VARCHAR(64) NOT NULL,
      action VARCHAR(64) NOT NULL,
      actor VARCHAR(64) NOT NULL DEFAULT 'system',
      before_json TEXT NULL,
      after_json TEXT NULL,
      note VARCHAR(512) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      KEY idx_ua_audit_created (created_at),
      KEY idx_ua_audit_entity (entity_type, entity_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_hourly_spend_snapshots (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      snapshot_date VARCHAR(16) NOT NULL,
      platform VARCHAR(32) NOT NULL,
      game_key VARCHAR(64) NOT NULL,
      campaign_name VARCHAR(191) NOT NULL,
      cumulative_spend_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      captured_at BIGINT NOT NULL,
      KEY idx_ua_hourly_lookup (snapshot_date, platform, game_key, captured_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_account_daily_cash_baselines (
      account_id BIGINT NOT NULL,
      baseline_date VARCHAR(16) NOT NULL,
      opening_cash_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      latest_cash_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (account_id, baseline_date),
      KEY idx_ua_cash_base_date (baseline_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_operator_sessions (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      platform VARCHAR(32) NOT NULL DEFAULT 'tencent_ads',
      operator_name VARCHAR(64) NOT NULL,
      operator_wechat VARCHAR(64) NOT NULL DEFAULT '',
      operator_phone VARCHAR(32) NOT NULL DEFAULT '',
      operator_role VARCHAR(32) NOT NULL DEFAULT 'media_buyer',
      bound_advertiser_ids_json TEXT NULL,
      user_status INT NOT NULL DEFAULT 0,
      user_token_enc TEXT NULL,
      user_token_masked VARCHAR(64) NOT NULL DEFAULT '',
      expire_time_ms BIGINT NULL,
      last_verified_at BIGINT NULL,
      notes VARCHAR(512) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uk_ua_op_plat_name (platform, operator_name),
      KEY idx_ua_op_exp (platform, user_status, expire_time_ms)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_remote_media_bindings (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      platform VARCHAR(32) NOT NULL DEFAULT 'tencent_ads',
      advertiser_id VARCHAR(64) NOT NULL,
      game_key VARCHAR(64) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL,
      remote_video_id VARCHAR(64) NOT NULL DEFAULT '',
      remote_cover_image_id VARCHAR(64) NOT NULL DEFAULT '',
      file_md5 VARCHAR(64) NOT NULL DEFAULT '',
      uploaded_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uk_ua_media_bind (platform, advertiser_id, creative_id),
      KEY idx_ua_media_video (platform, advertiser_id, remote_video_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS ua_creative_daily_metrics (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      metric_date VARCHAR(16) NOT NULL,
      platform VARCHAR(32) NOT NULL DEFAULT 'tencent_ads',
      advertiser_id VARCHAR(64) NOT NULL,
      game_key VARCHAR(64) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      remote_dynamic_creative_id VARCHAR(64) NOT NULL DEFAULT '',
      remote_video_id VARCHAR(64) NOT NULL DEFAULT '',
      creative_name VARCHAR(191) NOT NULL DEFAULT '',
      impressions BIGINT NOT NULL DEFAULT 0,
      clicks BIGINT NOT NULL DEFAULT 0,
      spend_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      conversions INT NOT NULL DEFAULT 0,
      revenue_cny DECIMAL(12,2) NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uk_ua_cr_daily (metric_date, platform, advertiser_id, remote_dynamic_creative_id),
      KEY idx_ua_cr_game (game_key, metric_date),
      KEY idx_ua_cr_cid (creative_id, metric_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  // 幂等清理历史测试脏数据：移除 dry_run 合成假回传与 0 播虚假高分素材晋升建议
  await pool
    .query(
      `DELETE FROM ua_conversion_postbacks
        WHERE status = 'dry_run'
           OR openid LIKE 'test_openid_%'
           OR gdt_vid LIKE 'gdt_test_%'
           OR click_id LIKE 'dy_click_%'`,
    )
    .catch(() => undefined);
  await pool
    .query(
      `DELETE FROM ua_optimization_decisions
        WHERE decision_type = 'promote_creative'
          AND status = 'pending'
          AND metrics_snapshot_json LIKE '%"organic_plays":0%'`,
    )
    .catch(() => undefined);

  uaTablesReady = true;
}

export async function recordUaAuditLog(input: {
  entity_type: UaAuditLogRecord['entity_type'];
  entity_id: string | number;
  action: string;
  actor?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  note?: string;
}): Promise<void> {
  if (!isMysqlMode()) return;
  try {
    await ensureUaAdCenterSchemaOnly();
    const pool = await getMysqlPool();
    await pool.query(
      `INSERT INTO ua_audit_logs (
         entity_type, entity_id, action, actor, before_json, after_json, note, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.entity_type,
        cleanStr(input.entity_id, 64),
        cleanStr(input.action, 64),
        cleanStr(input.actor || 'system', 64),
        input.before ? JSON.stringify(input.before).slice(0, 4000) : null,
        input.after ? JSON.stringify(input.after).slice(0, 4000) : null,
        cleanStr(input.note || '', 512),
        Date.now(),
      ],
    );
  } catch (err) {
    console.warn('[ua-audit] 审计日志写入失败:', err instanceof Error ? err.message : String(err));
  }
}

export async function listUaAuditLogs(limit = 30): Promise<UaAuditLogRecord[]> {
  if (!isMysqlMode()) return [];
  await ensureUaAdCenterSchemaOnly();
  const pool = await getMysqlPool();
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 30));
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_audit_logs ORDER BY id DESC LIMIT ?`,
    [safeLimit],
  );
  return rows.map(mapAuditLogRow);
}

export function mapAccountRow(row: mysql.RowDataPacket): UaAccountRecord {
  const platform = cleanUaPlatform(row.platform);
  const creds = decryptCredentialsPayload(row.credentials_json);
  return {
    id: Number(row.id),
    platform,
    account_name: cleanStr(row.account_name, 128),
    advertiser_id: cleanStr(row.advertiser_id, 64),
    auth_mode: (VALID_AUTH_MODES.has(row.auth_mode) ? row.auth_mode : 'csv_import') as UaAccountAuthMode,
    status: (VALID_ACCOUNT_STATUS.has(row.status) ? row.status : 'pending_auth') as UaAccountStatus,
    cash_balance_cny: round2(cleanNum(row.cash_balance_cny)),
    incentive_credit_cny: round2(cleanNum(row.incentive_credit_cny)),
    daily_budget_cap_cny: round2(cleanNum(row.daily_budget_cap_cny, 300)),
    auto_emergency_pause: Boolean(row.auto_emergency_pause),
    credentials_configured: hasLiveApiCredentials(platform, creds),
    credentials_masked: maskCredentialsForClient(creds),
    notes: cleanStr(row.notes, 1000),
    last_synced_at: row.last_synced_at ? Number(row.last_synced_at) : null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

export function mapCampaignRow(row: mysql.RowDataPacket): UaCampaignRecord {
  return {
    id: Number(row.id),
    account_id: row.account_id ? Number(row.account_id) : null,
    platform: cleanUaPlatform(row.platform),
    game_key: resolveCanonicalGameKey(cleanStr(row.game_key, 64) || 'songjiang'),
    campaign_name: cleanStr(row.campaign_name, 191),
    remote_campaign_id: cleanStr(row.remote_campaign_id, 128),
    pool_type: (VALID_POOLS.has(row.pool_type) ? row.pool_type : 'test_pool') as UaPoolType,
    funding_source: (VALID_FUNDING.has(row.funding_source) ? row.funding_source : 'incentive_credit') as UaFundingSource,
    bid_strategy: (VALID_BID.has(row.bid_strategy) ? row.bid_strategy : 'KEY_ACTION_AD_VIEW') as UaBidStrategy,
    target_cpi_cny: round2(cleanNum(row.target_cpi_cny, 1)),
    target_d1_roas: round4(cleanNum(row.target_d1_roas, 0.35)),
    daily_budget_cny: round2(cleanNum(row.daily_budget_cny, 200)),
    creative_ids: parseJsonSafe<string[]>(row.creative_ids_json, []),
    targeting: parseJsonSafe<Record<string, unknown>>(row.targeting_json, {}),
    status: cleanStr(row.status, 32) as UaCampaignStatus,
    ocpx_gate_snapshot: parseJsonSafe<Record<string, unknown> | null>(row.ocpx_gate_snapshot_json, null),
    notes: cleanStr(row.notes, 1000),
    last_scaled_at: row.last_scaled_at ? Number(row.last_scaled_at) : null,
    launched_at: row.launched_at ? Number(row.launched_at) : null,
    created_by: cleanStr(row.created_by, 64),
    approved_by: cleanStr(row.approved_by, 64),
    approved_at: row.approved_at ? Number(row.approved_at) : null,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

export function mapMetricRow(row: mysql.RowDataPacket): UaDailyMetricRecord {
  return {
    id: Number(row.id),
    metric_date: cleanStr(row.metric_date, 16),
    platform: cleanUaPlatform(row.platform),
    account_id: row.account_id ? Number(row.account_id) : null,
    campaign_id: row.campaign_id ? Number(row.campaign_id) : null,
    campaign_name: cleanStr(row.campaign_name, 191),
    game_key: resolveCanonicalGameKey(cleanStr(row.game_key, 64) || 'songjiang'),
    creative_id: cleanStr(row.creative_id, 128),
    spend_cny: round2(cleanNum(row.spend_cny)),
    cash_spend_cny: round2(cleanNum(row.cash_spend_cny)),
    incentive_spend_cny: round2(cleanNum(row.incentive_spend_cny)),
    impressions: Math.round(cleanNum(row.impressions)),
    clicks: Math.round(cleanNum(row.clicks)),
    platform_conversions: Math.round(cleanNum(row.platform_conversions)),
    attributed_new_users: Math.round(cleanNum(row.attributed_new_users)),
    d1_retained_users: Math.round(cleanNum(row.d1_retained_users)),
    d1_revenue_cny: round2(cleanNum(row.d1_revenue_cny)),
    d7_revenue_cny: round2(cleanNum(row.d7_revenue_cny)),
    source: (cleanStr(row.source, 32) || 'csv_import') as UaDailyMetricRecord['source'],
    updated_at: Number(row.updated_at),
  };
}

export function mapDecisionRow(row: mysql.RowDataPacket): UaDecisionRecord {
  return {
    id: Number(row.id),
    campaign_id: row.campaign_id ? Number(row.campaign_id) : null,
    game_key: resolveCanonicalGameKey(cleanStr(row.game_key, 64) || 'songjiang'),
    platform: cleanUaPlatform(row.platform),
    decision_type: cleanStr(row.decision_type, 32) as UaDecisionType,
    severity: (cleanStr(row.severity, 8) || 'p1') as UaDecisionSeverity,
    title: cleanStr(row.title, 255),
    reason: cleanStr(row.reason, 2000),
    metrics_snapshot: parseJsonSafe<Record<string, unknown>>(row.metrics_snapshot_json, {}),
    proposed_action: parseJsonSafe<Record<string, unknown>>(row.proposed_action_json, {}),
    status: (cleanStr(row.status, 32) || 'pending') as UaDecisionStatus,
    reviewed_by: cleanStr(row.reviewed_by, 64),
    reviewed_at: row.reviewed_at ? Number(row.reviewed_at) : null,
    execution_note: cleanStr(row.execution_note, 1000),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
  };
}

export function mapPostbackRow(row: mysql.RowDataPacket): UaPostbackRecord {
  return {
    id: Number(row.id),
    platform: cleanUaPlatform(row.platform),
    game_key: resolveCanonicalGameKey(cleanStr(row.game_key, 64) || 'songjiang'),
    openid: cleanStr(row.openid, 128),
    click_id: cleanStr(row.click_id, 191),
    gdt_vid: cleanStr(row.gdt_vid, 191),
    event_type: (VALID_POSTBACK_EVENTS.has(row.event_type) ? row.event_type : 'register') as UaPostbackEventType,
    event_value_cny: round4(cleanNum(row.event_value_cny)),
    status: (cleanStr(row.status, 32) || 'dry_run') as UaPostbackStatus,
    http_status: row.http_status !== null && row.http_status !== undefined ? Number(row.http_status) : null,
    response_snippet: cleanStr(row.response_snippet, 512),
    retry_count: Number(row.retry_count || 0),
    created_at: Number(row.created_at),
    sent_at: row.sent_at ? Number(row.sent_at) : null,
  };
}

export function mapAuditLogRow(row: mysql.RowDataPacket): UaAuditLogRecord {
  return {
    id: Number(row.id),
    entity_type: (cleanStr(row.entity_type, 32) || 'campaign') as UaAuditLogRecord['entity_type'],
    entity_id: cleanStr(row.entity_id, 64),
    action: cleanStr(row.action, 64),
    actor: cleanStr(row.actor, 64),
    before_snapshot: parseJsonSafe<Record<string, unknown> | null>(row.before_json, null),
    after_snapshot: parseJsonSafe<Record<string, unknown> | null>(row.after_json, null),
    note: cleanStr(row.note, 512),
    created_at: Number(row.created_at),
  };
}
