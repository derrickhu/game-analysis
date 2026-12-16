/**
 * GameOS 原生 AI 投放中心（AI UA Hub）MySQL 持久化层与全链路聚合服务。
 *
 * 维护 5 张独立业务表：
 *  1) ua_ad_accounts             多平台投放账户、余额（现金/微信180天广告金）、熔断策略与加密脱敏凭证
 *  2) ua_campaigns               AI 建单草稿与投放计划台账（强制 Draft-Only + 测款/放量双池）
 *  3) ua_ad_daily_metrics        分日计划/创意实耗与真实归因双口径损益指标
 *  4) ua_optimization_decisions  48h AI 盯盘哨兵生成的止损/加预算/换素材审批卡片
 *  5) ua_conversion_postbacks    gdt_vid / click_id 服务端 oCPX 价值回传流水
 */
import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import {
  UA_CHANNEL_ONBOARDING_SPECS,
  UA_PLATFORM_META,
  buildAiCampaignDraftSpec,
  computeUaDualLedgerSummary,
  evaluateCampaignForDecisions,
  parseAdPlatformCsv,
  validateBudgetScaleGuardrail,
  type AiCampaignDraftSpec,
  type UaAccountAuthMode,
  type UaAccountRecord,
  type UaAccountStatus,
  type UaBidStrategy,
  type UaCampaignMetricsSummary,
  type UaCampaignRecord,
  type UaCampaignStatus,
  type UaCenterOverviewResponse,
  type UaDailyMetricRecord,
  type UaDecisionRecord,
  type UaDecisionSeverity,
  type UaDecisionStatus,
  type UaDecisionType,
  type UaFundingSource,
  type UaPlatform,
  type UaPoolType,
  type UaPostbackEventType,
  type UaPostbackHealthSummary,
  type UaPostbackRecord,
  type UaPostbackStatus,
  type UaPromotableCreativeItem,
} from '../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from './db';
import {
  getOcpxGateStatus,
  getPublishingPortfolioOverview,
  insertChannelCosts,
  listPromoCreatives,
} from './publishing-db';
import { toShanghaiDateKey } from './time';
import {
  dispatchOcpxPostback,
  hasLiveApiCredentials,
  maskCredentialsForClient,
  probeAdAccountLiveBalance,
  syncApprovedCampaignToRemote,
  type UaCredentialsPayload,
} from './ua-channel-adapters';
import { getWxChannelsOverview } from './wx-channels-db';

let uaTablesReady = false;

const VALID_PLATFORMS = new Set<UaPlatform>(['tencent_ads', 'ocean_engine', 'wx_mp_boost', 'kuaishou_ads']);
const VALID_AUTH_MODES = new Set<UaAccountAuthMode>(['api_oauth', 'runner_bridge', 'csv_import']);
const VALID_ACCOUNT_STATUS = new Set<UaAccountStatus>(['pending_auth', 'connected', 'token_expired', 'paused']);
const VALID_POOLS = new Set<UaPoolType>(['test_pool', 'scale_pool']);
const VALID_FUNDING = new Set<UaFundingSource>(['incentive_credit', 'cash', 'mixed']);
const VALID_BID = new Set<UaBidStrategy>([
  'IAA_D1_ROI',
  'IAA_D7_ROI',
  'KEY_ACTION_AD_VIEW',
  'FIRST_LEVEL_CLEAR',
  'DIRECT_PLAY_REGISTER',
]);
const VALID_POSTBACK_EVENTS = new Set<UaPostbackEventType>(['register', 'level1_clear', 'ad_view_3', 'ad_revenue']);

function cleanStr(v: unknown, maxLen = 255): string {
  return String(v ?? '').trim().slice(0, maxLen);
}

function cleanNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try {
    return JSON.parse(String(raw)) as T;
  } catch {
    return fallback;
  }
}

function addDays(dateKey: string, delta: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + delta));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

export function cleanUaPlatform(raw: unknown): UaPlatform {
  const s = cleanStr(raw, 32) as UaPlatform;
  return VALID_PLATFORMS.has(s) ? s : 'tencent_ads';
}

export async function ensureUaAdCenterTables(): Promise<void> {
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
      created_at BIGINT NOT NULL,
      sent_at BIGINT NULL,
      KEY idx_ua_pb_created (created_at, platform, status),
      KEY idx_ua_pb_game (game_key, event_type, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  uaTablesReady = true;
  // 幂等自动导入云端环境变量里已配置的腾讯广告账户（不覆盖用户手工修改，仅补齐未入库的 advertiser_id）
  await seedEnvTencentAdsAccounts().catch(() => {});
}

async function seedEnvTencentAdsAccounts(): Promise<void> {
  const rawJson = String(process.env.TENCENT_ADS_GAME_MAPPINGS_JSON || '').trim();
  if (!rawJson) return;
  let mappings: Array<{ gameKey?: string; accountId?: string; accessToken?: string; refreshToken?: string }> = [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) mappings = parsed;
  } catch {
    return;
  }
  if (!mappings.length) return;
  const pool = await getMysqlPool();
  const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT advertiser_id FROM ua_ad_accounts WHERE platform = 'tencent_ads'`,
  );
  const existingIds = new Set(existingRows.map((r) => cleanStr(r.advertiser_id, 64)));
  const clientId = cleanStr(process.env.TENCENT_ADS_CLIENT_ID, 64);
  const clientSecret = cleanStr(process.env.TENCENT_ADS_CLIENT_SECRET, 128);
  const now = Date.now();

  for (const m of mappings) {
    const advId = cleanStr(m.accountId, 64);
    if (!advId || existingIds.has(advId)) continue;
    existingIds.add(advId);
    const canonicalGame = resolveCanonicalGameKey(cleanStr(m.gameKey, 64) || 'huahua');
    const desc = getGameDescriptor(canonicalGame);
    const creds: UaCredentialsPayload = {
      client_id: clientId || undefined,
      client_secret: clientSecret || undefined,
      access_token: cleanStr(m.accessToken || process.env.TENCENT_ADS_ACCESS_TOKEN, 256) || undefined,
      refresh_token: cleanStr(m.refreshToken || process.env.TENCENT_ADS_REFRESH_TOKEN, 256) || undefined,
    };
    await pool.query(
      `INSERT INTO ua_ad_accounts (
         platform, account_name, advertiser_id, auth_mode, status,
         cash_balance_cny, incentive_credit_cny, daily_budget_cap_cny,
         auto_emergency_pause, credentials_json, notes, last_synced_at, created_at, updated_at
       ) VALUES ('tencent_ads', ?, ?, 'api_oauth', 'connected', 0, 0, 300, 1, ?, ?, ?, ?, ?)`,
      [
        `腾讯广告 · ${desc?.displayName || canonicalGame}`,
        advId,
        JSON.stringify(creds),
        `自动同步自云端 TENCENT_ADS 配置（关联游戏 ${canonicalGame}；建议点「验活同步余额」校验 Token 与广告金）`,
        null,
        now,
        now,
      ],
    );
  }
}

export async function syncUaAccountLive(id: number): Promise<{
  account: UaAccountRecord;
  probe: { ok: boolean; status: string; message: string };
}> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`, [id]);
  if (!rows[0]) throw new Error('投放账户不存在');
  const existing = mapAccountRow(rows[0]);
  const creds = parseJsonSafe<UaCredentialsPayload>(rows[0].credentials_json, {});
  const probe = await probeAdAccountLiveBalance({
    platform: existing.platform,
    advertiserId: existing.advertiser_id,
    credentials: creds,
  });
  const now = Date.now();
  await pool.query(
    `UPDATE ua_ad_accounts
        SET status = ?,
            cash_balance_cny = COALESCE(?, cash_balance_cny),
            incentive_credit_cny = COALESCE(?, incentive_credit_cny),
            last_synced_at = ?,
            updated_at = ?
      WHERE id = ?`,
    [probe.status, probe.cash_balance_cny, probe.incentive_credit_cny, now, now, id],
  );
  const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [id]);
  return { account: mapAccountRow(after[0]), probe: { ok: probe.ok, status: probe.status, message: probe.message } };
}

function mapAccountRow(row: mysql.RowDataPacket): UaAccountRecord {
  const platform = cleanUaPlatform(row.platform);
  const creds = parseJsonSafe<UaCredentialsPayload>(row.credentials_json, {});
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

function mapCampaignRow(row: mysql.RowDataPacket): UaCampaignRecord {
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

function mapMetricRow(row: mysql.RowDataPacket): UaDailyMetricRecord {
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

function mapDecisionRow(row: mysql.RowDataPacket): UaDecisionRecord {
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

function mapPostbackRow(row: mysql.RowDataPacket): UaPostbackRecord {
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

async function loadAccountCredentials(accountId: number | null): Promise<{
  advertiser_id: string;
  credentials: UaCredentialsPayload | null;
}> {
  if (!accountId) return { advertiser_id: '', credentials: null };
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT advertiser_id, credentials_json FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
    [accountId],
  );
  if (!rows[0]) return { advertiser_id: '', credentials: null };
  return {
    advertiser_id: cleanStr(rows[0].advertiser_id, 64),
    credentials: parseJsonSafe<UaCredentialsPayload>(rows[0].credentials_json, {}),
  };
}

export interface UpsertUaAccountInput {
  id?: number;
  platform: UaPlatform;
  account_name: string;
  advertiser_id?: string;
  auth_mode?: UaAccountAuthMode;
  status?: UaAccountStatus;
  cash_balance_cny?: number;
  incentive_credit_cny?: number;
  daily_budget_cap_cny?: number;
  auto_emergency_pause?: boolean;
  credentials?: UaCredentialsPayload;
  notes?: string;
}

export async function upsertUaAccount(input: UpsertUaAccountInput): Promise<UaAccountRecord> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const accountName = cleanStr(input.account_name, 128);
  if (!accountName) throw new Error('请填写投放账户名称');
  const advertiserId = cleanStr(input.advertiser_id, 64);
  const authMode: UaAccountAuthMode = VALID_AUTH_MODES.has(input.auth_mode as UaAccountAuthMode)
    ? (input.auth_mode as UaAccountAuthMode)
    : hasLiveApiCredentials(platform, input.credentials)
      ? 'api_oauth'
      : 'csv_import';
  const cashBal = round2(Math.max(0, cleanNum(input.cash_balance_cny)));
  const incBal = round2(Math.max(0, cleanNum(input.incentive_credit_cny)));
  const cap = round2(Math.max(50, cleanNum(input.daily_budget_cap_cny, 300)));
  const autoPause = input.auto_emergency_pause !== false ? 1 : 0;
  const notes = cleanStr(input.notes, 1000);
  const now = Date.now();

  if (input.id) {
    const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
      [input.id],
    );
    if (!existingRows[0]) throw new Error('投放账户不存在');
    const oldCreds = parseJsonSafe<UaCredentialsPayload>(existingRows[0].credentials_json, {});
    const mergedCreds: UaCredentialsPayload = { ...oldCreds };
    if (input.credentials && typeof input.credentials === 'object') {
      for (const [k, v] of Object.entries(input.credentials)) {
        const s = cleanStr(v, 512);
        if (s && !s.includes('***')) {
          (mergedCreds as Record<string, string>)[k] = s;
        }
      }
    }
    const inferredStatus: UaAccountStatus = VALID_ACCOUNT_STATUS.has(input.status as UaAccountStatus)
      ? (input.status as UaAccountStatus)
      : hasLiveApiCredentials(platform, mergedCreds) || authMode === 'csv_import' || advertiserId
        ? 'connected'
        : 'pending_auth';

    await pool.query(
      `UPDATE ua_ad_accounts
          SET platform = ?, account_name = ?, advertiser_id = ?, auth_mode = ?, status = ?,
              cash_balance_cny = ?, incentive_credit_cny = ?, daily_budget_cap_cny = ?,
              auto_emergency_pause = ?, credentials_json = ?, notes = ?, last_synced_at = ?, updated_at = ?
        WHERE id = ?`,
      [
        platform,
        accountName,
        advertiserId,
        authMode,
        inferredStatus,
        cashBal,
        incBal,
        cap,
        autoPause,
        JSON.stringify(mergedCreds),
        notes,
        now,
        now,
        input.id,
      ],
    );
    const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [input.id]);
    return mapAccountRow(after[0]);
  }

  const creds = input.credentials || {};
  const status: UaAccountStatus = VALID_ACCOUNT_STATUS.has(input.status as UaAccountStatus)
    ? (input.status as UaAccountStatus)
    : hasLiveApiCredentials(platform, creds) || advertiserId || authMode === 'csv_import'
      ? 'connected'
      : 'pending_auth';

  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO ua_ad_accounts (
       platform, account_name, advertiser_id, auth_mode, status,
       cash_balance_cny, incentive_credit_cny, daily_budget_cap_cny,
       auto_emergency_pause, credentials_json, notes, last_synced_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      platform,
      accountName,
      advertiserId,
      authMode,
      status,
      cashBal,
      incBal,
      cap,
      autoPause,
      JSON.stringify(creds),
      notes,
      status === 'connected' ? now : null,
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [res.insertId]);
  return mapAccountRow(rows[0]);
}

export async function deleteUaAccount(id: number): Promise<boolean> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(`DELETE FROM ua_ad_accounts WHERE id = ?`, [id]);
  return res.affectedRows > 0;
}

/**
 * 调用实时 GameOS 经济模型与 oCPX 门禁生成 AI 投放计划草案（绝不自动激活）。
 */
export async function generateAiCampaignDraft(input: {
  game_key: string;
  platform: UaPlatform;
  pool_type?: UaPoolType;
  funding_source?: UaFundingSource;
  daily_budget_cny?: number;
  creative_ids?: string[];
}): Promise<{ draft: AiCampaignDraftSpec; ocpx_gate: Record<string, unknown> }> {
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const desc = getGameDescriptor(gameKey);
  const displayName = desc?.displayName || gameKey;
  const platform = cleanUaPlatform(input.platform);
  const poolType: UaPoolType = VALID_POOLS.has(input.pool_type as UaPoolType)
    ? (input.pool_type as UaPoolType)
    : 'test_pool';
  const fundingSource: UaFundingSource = VALID_FUNDING.has(input.funding_source as UaFundingSource)
    ? (input.funding_source as UaFundingSource)
    : platform === 'tencent_ads' || platform === 'wx_mp_boost'
      ? 'incentive_credit'
      : 'cash';

  const [ocpx, portfolio] = await Promise.all([
    getOcpxGateStatus(gameKey, 14).catch(() => null),
    getPublishingPortfolioOverview({ days: 14 }).catch(() => null),
  ]);

  const gameRow = (portfolio?.games || []).find((g) => g.game_key === gameKey);
  const revPerNew = gameRow && gameRow.new_users > 0 ? gameRow.total_revenue_cny / gameRow.new_users : null;
  const d7LtvCash = revPerNew !== null ? round2(revPerNew * 1.25) : null;
  const breakevenInc =
    d7LtvCash !== null
      ? round2(platform === 'tencent_ads' || platform === 'wx_mp_boost' ? d7LtvCash * 1.5 : d7LtvCash)
      : null;

  const blockingReasons = (ocpx?.checks || [])
    .filter((c) => !c.passed)
    .map((c) => `${c.label}: ${c.detail}`);

  const draft = buildAiCampaignDraftSpec({
    game_key: gameKey,
    display_name: displayName,
    platform,
    pool_type: poolType,
    funding_source: fundingSource,
    daily_budget_cny: cleanNum(input.daily_budget_cny, 200),
    creative_ids: Array.isArray(input.creative_ids)
      ? input.creative_ids.map((s) => cleanStr(s, 128)).filter(Boolean)
      : [],
    d1_retention_rate: gameRow?.d1_retention_rate ?? null,
    est_ecpm_cny: null,
    est_d7_ltv_cash_cny: d7LtvCash,
    breakeven_cpi_incentive_cny: breakevenInc,
    ocpx_ready: Boolean(ocpx?.ready_for_live),
    ocpx_blocking_reasons: blockingReasons,
  });

  return {
    draft,
    ocpx_gate: (ocpx as unknown as Record<string, unknown>) || {},
  };
}

export interface CreateUaCampaignInput {
  account_id?: number | null;
  platform: UaPlatform;
  game_key: string;
  campaign_name?: string;
  remote_campaign_id?: string;
  pool_type?: UaPoolType;
  funding_source?: UaFundingSource;
  bid_strategy?: UaBidStrategy;
  target_cpi_cny?: number;
  target_d1_roas?: number;
  daily_budget_cny?: number;
  creative_ids?: string[];
  targeting?: Record<string, unknown>;
  ocpx_gate_snapshot?: Record<string, unknown> | null;
  notes?: string;
  created_by?: string;
}

/**
 * 创建投放计划：严格强制初始状态为 `draft`（PAUSED 草稿态），禁止直接激活花钱。
 */
export async function createUaCampaignDraft(input: CreateUaCampaignInput): Promise<UaCampaignRecord> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const desc = getGameDescriptor(gameKey);
  const now = Date.now();
  const poolType: UaPoolType = VALID_POOLS.has(input.pool_type as UaPoolType)
    ? (input.pool_type as UaPoolType)
    : 'test_pool';
  const fundingSource: UaFundingSource = VALID_FUNDING.has(input.funding_source as UaFundingSource)
    ? (input.funding_source as UaFundingSource)
    : 'incentive_credit';
  const bidStrategy: UaBidStrategy = VALID_BID.has(input.bid_strategy as UaBidStrategy)
    ? (input.bid_strategy as UaBidStrategy)
    : 'KEY_ACTION_AD_VIEW';
  const dailyBudget = round2(Math.max(50, cleanNum(input.daily_budget_cny, 200)));
  const targetCpi = round2(Math.max(0.2, cleanNum(input.target_cpi_cny, 0.8)));
  const targetD1Roas = round4(Math.max(0.05, cleanNum(input.target_d1_roas, 0.35)));
  const name =
    cleanStr(input.campaign_name, 191) ||
    `${desc?.displayName || gameKey}_${UA_PLATFORM_META[platform].shortLabel}_${poolType === 'test_pool' ? '测款' : '放量'}_${toShanghaiDateKey(now)}`;
  const creativeIds = Array.isArray(input.creative_ids)
    ? input.creative_ids.map((s) => cleanStr(s, 128)).filter(Boolean)
    : [];

  // 若绑定了账户，校验是否超单账户日预算上限
  if (input.account_id) {
    const [accRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT daily_budget_cap_cny FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
      [input.account_id],
    );
    if (accRows[0] && dailyBudget > Number(accRows[0].daily_budget_cap_cny)) {
      throw new Error(
        `计划日预算 ¥${dailyBudget} 超过所选账户安全硬顶 ¥${Number(accRows[0].daily_budget_cap_cny)}，请先下调预算或调整账户硬顶。`,
      );
    }
  }

  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO ua_campaigns (
       account_id, platform, game_key, campaign_name, remote_campaign_id,
       pool_type, funding_source, bid_strategy, target_cpi_cny, target_d1_roas,
       daily_budget_cny, creative_ids_json, targeting_json, status,
       ocpx_gate_snapshot_json, notes, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
    [
      input.account_id || null,
      platform,
      gameKey,
      name,
      cleanStr(input.remote_campaign_id, 128),
      poolType,
      fundingSource,
      bidStrategy,
      targetCpi,
      targetD1Roas,
      dailyBudget,
      JSON.stringify(creativeIds),
      JSON.stringify(input.targeting || {}),
      input.ocpx_gate_snapshot ? JSON.stringify(input.ocpx_gate_snapshot) : null,
      cleanStr(input.notes, 1000),
      cleanStr(input.created_by || 'AI 投放中心', 64),
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ?`, [res.insertId]);
  return mapCampaignRow(rows[0]);
}

export async function transitionUaCampaign(params: {
  id: number;
  action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget';
  next_budget_cny?: number;
  actor?: string;
  note?: string;
}): Promise<{ campaign: UaCampaignRecord; remote_sync: { synced_remote: boolean; note: string } }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`, [params.id]);
  if (!rows[0]) throw new Error('投放计划不存在');
  const existing = mapCampaignRow(rows[0]);
  const actor = cleanStr(params.actor || '负责人', 64);
  const now = Date.now();

  let nextStatus: UaCampaignStatus = existing.status;
  let nextBudget = existing.daily_budget_cny;
  let nextLastScaled = existing.last_scaled_at;
  let nextLaunched = existing.launched_at;
  let remoteAction: 'activate' | 'pause' | 'kill' | 'scale_budget' = 'pause';

  if (params.action === 'approve_launch') {
    if (existing.status === 'killed') throw new Error('已止损关停的计划不可重新开启，请新建测试计划');
    nextStatus = 'active';
    nextLaunched = existing.launched_at || now;
    remoteAction = 'activate';
  } else if (params.action === 'pause') {
    nextStatus = 'paused';
    remoteAction = 'pause';
  } else if (params.action === 'kill') {
    nextStatus = 'killed';
    remoteAction = 'kill';
  } else if (params.action === 'scale_budget') {
    const check = validateBudgetScaleGuardrail({
      currentBudgetCny: existing.daily_budget_cny,
      nextBudgetCny: cleanNum(params.next_budget_cny, existing.daily_budget_cny),
      lastScaledAtMs: existing.last_scaled_at,
      nowMs: now,
    });
    if (!check.ok) throw new Error(check.error);
    nextBudget = round2(cleanNum(params.next_budget_cny, existing.daily_budget_cny));
    if (nextBudget > existing.daily_budget_cny) {
      nextLastScaled = now;
    }
    remoteAction = 'scale_budget';
  }

  const accInfo = await loadAccountCredentials(existing.account_id);
  const remoteSync = await syncApprovedCampaignToRemote({
    platform: existing.platform,
    action: remoteAction,
    remoteCampaignId: existing.remote_campaign_id,
    dailyBudgetCny: nextBudget,
    credentials: accInfo.credentials,
  });

  const mergedNote = [existing.notes, cleanStr(params.note, 300), `[${actor} ${params.action}] ${remoteSync.note}`]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 1000);

  await pool.query(
    `UPDATE ua_campaigns
        SET status = ?, daily_budget_cny = ?, last_scaled_at = ?, launched_at = ?,
            approved_by = ?, approved_at = ?, notes = ?, updated_at = ?
      WHERE id = ?`,
    [
      nextStatus,
      nextBudget,
      nextLastScaled,
      nextLaunched,
      actor,
      now,
      mergedNote,
      now,
      params.id,
    ],
  );
  const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ?`, [params.id]);
  return { campaign: mapCampaignRow(after[0]), remote_sync: remoteSync };
}

/**
 * 导入腾讯广告 / 巨量引擎 CSV 报表，并自动将消耗同步写入全局 `channel_cost_ledger` 保持全司 Blended ROAS 一致。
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
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const now = Date.now();

  // 尝试按 campaign_name 自动匹配已有 ua_campaigns 记录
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
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'csv_import', ?)
       ON DUPLICATE KEY UPDATE
         account_id = COALESCE(VALUES(account_id), account_id),
         campaign_id = COALESCE(VALUES(campaign_id), campaign_id),
         spend_cny = VALUES(spend_cny),
         cash_spend_cny = VALUES(cash_spend_cny),
         incentive_spend_cny = VALUES(incentive_spend_cny),
         impressions = VALUES(impressions),
         clicks = VALUES(clicks),
         platform_conversions = VALUES(platform_conversions),
         attributed_new_users = GREATEST(attributed_new_users, VALUES(platform_conversions)),
         d1_revenue_cny = VALUES(d1_revenue_cny),
         d7_revenue_cny = VALUES(d7_revenue_cny),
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
      const res = await insertChannelCosts(costItems, gameKey).catch(() => ({ inserted: 0, ids: [] }));
      syncedCostRows = res.inserted;
    }
  }

  return {
    imported: parsed.rows.length,
    skipped: parsed.skipped,
    errors: parsed.errors,
    total_spend_cny: round2(totalSpend),
    synced_cost_rows: syncedCostRows,
  };
}

function aggregateCampaignMetrics(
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
    attrNew += r.attributed_new_users || r.platform_conversions;
    d1Ret += r.d1_retained_users;
    d1Rev += r.d1_revenue_cny;
    d7Rev += r.d7_revenue_cny;
    if (r.spend_cny > 0) activeDates.add(r.metric_date);
  }

  const effectiveUsers = attrNew > 0 ? attrNew : platConv;
  const ctr = imp > 0 ? round4(clk / imp) : null;
  const cpi = effectiveUsers > 0 && spend > 0 ? round2(spend / effectiveUsers) : null;
  const nakedD1 = spend > 0 ? round4(d1Rev / spend) : null;
  const nakedD7 = spend > 0 ? round4(d7Rev / spend) : null;
  const incMult = campaign.platform === 'tencent_ads' || campaign.platform === 'wx_mp_boost' ? 1.5 : 1.0;
  const blendedD7 = spend > 0 ? round4((d7Rev * incMult) / spend) : null;

  const hoursLive = campaign.launched_at
    ? Math.max(0, round2((nowMs - campaign.launched_at) / 3600_000))
    : activeDates.size * 24;

  // 计算前2天 vs 近2天 CTR 衰减（用于 5 天素材疲劳检测）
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
  } else if (hoursLive >= 48 && cpi !== null && cpi <= campaign.target_cpi_cny && (nakedD1 === null || nakedD1 >= campaign.target_d1_roas)) {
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
    attributed_new_users: effectiveUsers,
    cpi_cny: cpi,
    d1_retained_users: d1Ret,
    d1_retention_rate: effectiveUsers > 0 && d1Ret > 0 ? round4(d1Ret / effectiveUsers) : null,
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

/**
 * 构建「🔥 素材晋升池」：直接从 GameOS 现有 `promo_creatives` + 五平台实测播放中筛选最值得买量测款的爆款素材。
 */
async function buildPromotableCreatives(campaigns: UaCampaignRecord[]): Promise<UaPromotableCreativeItem[]> {
  const [creatives, channelsOv] = await Promise.all([
    listPromoCreatives({ limit: 80 }).catch(() => []),
    getWxChannelsOverview().catch(() => null),
  ]);

  const inUaCreativeIds = new Set<string>();
  for (const c of campaigns) {
    for (const cid of c.creative_ids) inUaCreativeIds.add(cid);
  }

  // 按 creative_id 聚合自然流播放与互动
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

  const DOUYIN_LIVE_GAMES = new Set(['petTower', 'huahua']);
  const items: UaPromotableCreativeItem[] = [];

  for (const cr of creatives) {
    if (!cr.preview_url || !/^https?:\/\//.test(cr.preview_url)) continue;
    const st = statsByCreative.get(cr.creative_id) || { plays: 0, engagements: 0 };
    const engRate = st.plays > 0 ? round4(st.engagements / st.plays) : null;
    const isV11 = /v11/i.test(cr.creative_id) || /v11/i.test(cr.visual_style || '');
    const isV10 = /v10/i.test(cr.creative_id) || /v10/i.test(cr.visual_style || '');
    const isWinning = cr.status === 'winning';

    let score = 45;
    const reasons: string[] = [];
    if (isV11) {
      score += 35;
      reasons.push('V11 实拍喜剧强钩子反转版');
    } else if (isV10) {
      score += 22;
      reasons.push('V10 零站外词 1080p 30fps 标杆片');
    }
    if (isWinning) {
      score += 18;
      reasons.push('已标为赢家基因');
    }
    if (st.plays >= 1000) {
      score += 15;
      reasons.push(`自然流已验证 ${st.plays.toLocaleString()} 播`);
    } else if (st.plays >= 200) {
      score += 6;
      reasons.push(`自然流 ${st.plays} 播`);
    }
    if (engRate !== null && engRate >= 0.015) {
      score += 10;
      reasons.push(`高互动 ${(engRate * 100).toFixed(1)}%`);
    }

    const recommendedPlatform: UaPlatform = DOUYIN_LIVE_GAMES.has(cr.game_key)
      ? 'ocean_engine'
      : 'tencent_ads';
    const desc = getGameDescriptor(cr.game_key);

    items.push({
      game_key: cr.game_key,
      display_name: desc?.displayName || cr.game_key,
      creative_id: cr.creative_id,
      title: cr.title || cr.creative_id,
      hook_type: cr.hook_type || 'gameplay_hook',
      visual_style: cr.visual_style || '',
      preview_url: cr.preview_url,
      cover_url: /^https?:\/\//.test(cr.asset_source_path || '') ? cr.asset_source_path : '',
      organic_plays: st.plays,
      organic_engagements: st.engagements,
      organic_engagement_rate: engRate,
      already_in_ua: inUaCreativeIds.has(cr.creative_id),
      recommended_platform: recommendedPlatform,
      promotion_score: Math.min(100, score),
      promotion_reason: reasons.length ? reasons.join(' · ') : '高清实机母片，可直接进测款池验证 CTR',
    });
  }

  return items
    .sort((a, b) => b.promotion_score - a.promotion_score || b.organic_plays - a.organic_plays)
    .slice(0, 24);
}

async function loadPostbackHealthAndRecent(): Promise<{
  health: UaPostbackHealthSummary;
  recent: UaPostbackRecord[];
}> {
  const pool = await getMysqlPool();
  const since = Date.now() - 24 * 3600_000;
  const [recentRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_conversion_postbacks ORDER BY id DESC LIMIT 30`,
  );
  const [aggRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT event_type, status, COUNT(*) AS cnt
       FROM ua_conversion_postbacks
      WHERE created_at >= ?
      GROUP BY event_type, status`,
    [since],
  );

  let total = 0;
  let sent = 0;
  let dryRun = 0;
  let failed = 0;
  const byEvent: Record<UaPostbackEventType, number> = {
    register: 0,
    level1_clear: 0,
    ad_view_3: 0,
    ad_revenue: 0,
  };
  for (const r of aggRows) {
    const cnt = Number(r.cnt || 0);
    total += cnt;
    const st = String(r.status || '');
    if (st === 'sent') sent += cnt;
    else if (st === 'dry_run') dryRun += cnt;
    else if (st === 'failed') failed += cnt;
    const ev = String(r.event_type || '') as UaPostbackEventType;
    if (ev in byEvent) byEvent[ev] += cnt;
  }
  const attemptedLive = sent + failed;
  return {
    health: {
      total_24h: total,
      sent_24h: sent,
      dry_run_24h: dryRun,
      failed_24h: failed,
      success_rate: attemptedLive > 0 ? round4(sent / attemptedLive) : total > 0 ? 1 : null,
      by_event: byEvent,
    },
    recent: recentRows.map(mapPostbackRow),
  };
}

/**
 * 获取原生 AI 投放中心全景驾驶舱数据。
 */
export async function getUaCenterOverview(options?: {
  days?: number;
  gameKey?: string;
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

  // 按日汇总趋势
  const dayMap = new Map<
    string,
    { date: string; cash_spend_cny: number; incentive_spend_cny: number; attributed_new_users: number; d1_revenue_cny: number; d7_revenue_cny: number }
  >();
  for (let i = 0; i < windowDays; i += 1) {
    const d = addDays(fromDate, i);
    dayMap.set(d, {
      date: d,
      cash_spend_cny: 0,
      incentive_spend_cny: 0,
      attributed_new_users: 0,
      d1_revenue_cny: 0,
      d7_revenue_cny: 0,
    });
  }
  for (const m of metrics) {
    const slot = dayMap.get(m.metric_date);
    if (!slot) continue;
    slot.cash_spend_cny = round2(slot.cash_spend_cny + m.cash_spend_cny);
    slot.incentive_spend_cny = round2(slot.incentive_spend_cny + m.incentive_spend_cny);
    slot.attributed_new_users += m.attributed_new_users || m.platform_conversions;
    slot.d1_revenue_cny = round2(slot.d1_revenue_cny + m.d1_revenue_cny);
    slot.d7_revenue_cny = round2(slot.d7_revenue_cny + m.d7_revenue_cny);
  }

  const [promotableCreatives, postbackData] = await Promise.all([
    buildPromotableCreatives(campaigns),
    loadPostbackHealthAndRecent(),
  ]);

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
    summary,
    accounts,
    campaigns,
    daily_series: Array.from(dayMap.values()),
    decisions,
    promotable_creatives: promotableCreatives,
    postback_health: postbackData.health,
    recent_postbacks: postbackData.recent,
    onboarding_specs: UA_CHANNEL_ONBOARDING_SPECS,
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

  for (const camp of ov.campaigns) {
    if (camp.status !== 'active' || !camp.metrics) continue;
    const generated = evaluateCampaignForDecisions({
      campaign: camp,
      metrics: camp.metrics,
      postbackSuccessRate: ov.postback_health.success_rate,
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
      createdIds.push(res.insertId);
    }
  }

  // 若尚无在投计划但内容管线已有高分 V11/V10 爆款素材，自动产 1 条「素材晋升测款建议卡」
  const topPromo = ov.promotable_creatives.find((p) => !p.already_in_ua && p.promotion_score >= 70);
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
 * 负责人批复 AI 决策卡（approve / reject）：
 * - approve `kill` / `emergency_pause` -> 原子化执行停投/止损；
 * - approve `scale_budget` -> 经 30% + 24h 护栏强校验后更新日预算；
 * - approve `promote_creative` -> 自动创建 1 条 `PAUSED` 测试计划草案。
 */
export async function reviewUaDecision(params: {
  id: number;
  decision: 'approve' | 'reject';
  actor?: string;
  note?: string;
}): Promise<{ decision: UaDecisionRecord; execution_note: string }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_optimization_decisions WHERE id = ? LIMIT 1`,
    [params.id],
  );
  if (!rows[0]) throw new Error('决策单不存在');
  const rec = mapDecisionRow(rows[0]);
  if (rec.status !== 'pending') {
    throw new Error(`该决策单当前状态为 ${rec.status}，不可重复审批`);
  }

  const actor = cleanStr(params.actor || '负责人', 64);
  const now = Date.now();

  if (params.decision === 'reject') {
    const note = cleanStr(params.note || '负责人驳回该建议', 500);
    await pool.query(
      `UPDATE ua_optimization_decisions
          SET status = 'rejected', reviewed_by = ?, reviewed_at = ?, execution_note = ?, updated_at = ?
        WHERE id = ?`,
      [actor, now, note, now, params.id],
    );
    const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_optimization_decisions WHERE id = ?`, [params.id]);
    return { decision: mapDecisionRow(after[0]), execution_note: note };
  }

  let execNote = '已审批确认';
  if (rec.decision_type === 'kill' && rec.campaign_id) {
    const res = await transitionUaCampaign({ id: rec.campaign_id, action: 'kill', actor, note: rec.title });
    execNote = `已止损关停计划 #${rec.campaign_id}（${res.remote_sync.note}）`;
  } else if (rec.decision_type === 'emergency_pause' && rec.campaign_id) {
    const res = await transitionUaCampaign({ id: rec.campaign_id, action: 'pause', actor, note: rec.title });
    execNote = `已熔断暂停计划 #${rec.campaign_id}（${res.remote_sync.note}）`;
  } else if (rec.decision_type === 'scale_budget' && rec.campaign_id) {
    const nextBudget = cleanNum(rec.proposed_action.next_budget_cny, 0);
    const res = await transitionUaCampaign({
      id: rec.campaign_id,
      action: 'scale_budget',
      next_budget_cny: nextBudget,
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
  } else if (rec.decision_type === 'refresh_creative') {
    execNote = '已确认素材换代工单，请前往内容管线为该计划重做 3 个前 5 秒新钩子变体';
  }

  await pool.query(
    `UPDATE ua_optimization_decisions
        SET status = 'executed', reviewed_by = ?, reviewed_at = ?, execution_note = ?, updated_at = ?
      WHERE id = ?`,
    [actor, now, execNote, now, params.id],
  );
  const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_optimization_decisions WHERE id = ?`, [params.id]);
  return { decision: mapDecisionRow(after[0]), execution_note: execNote };
}

/**
 * 触发并落库一条 oCPX 转化回传（支持真实上报与一键模拟验签自检）。
 */
export async function recordAndDispatchPostback(input: {
  platform: UaPlatform;
  game_key: string;
  account_id?: number | null;
  openid?: string;
  click_id?: string;
  gdt_vid?: string;
  event_type: UaPostbackEventType;
  event_value_cny?: number;
  force_dry_run?: boolean;
}): Promise<{ postback: UaPostbackRecord; payload_preview: Record<string, unknown> }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const eventType: UaPostbackEventType = VALID_POSTBACK_EVENTS.has(input.event_type)
    ? input.event_type
    : 'register';
  const eventVal = round4(Math.max(0, cleanNum(input.event_value_cny)));
  const openid = cleanStr(input.openid || `test_openid_${Date.now().toString(36)}`, 128);
  const gdtVid = cleanStr(input.gdt_vid || (platform === 'tencent_ads' ? `gdt_test_${Date.now().toString(36)}` : ''), 191);
  const clickId = cleanStr(input.click_id || (platform === 'ocean_engine' ? `dy_click_${Date.now().toString(36)}` : ''), 191);

  // 自动查找同平台已绑定的主账户凭证
  let accId = input.account_id || null;
  if (!accId) {
    const [accRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM ua_ad_accounts WHERE platform = ? AND status = 'connected' ORDER BY id DESC LIMIT 1`,
      [platform],
    );
    if (accRows[0]) accId = Number(accRows[0].id);
  }
  const accInfo = await loadAccountCredentials(accId);

  const dispatched = await dispatchOcpxPostback({
    platform,
    advertiser_id: accInfo.advertiser_id,
    game_key: gameKey,
    openid,
    click_id: clickId,
    gdt_vid: gdtVid,
    event_type: eventType,
    event_value_cny: eventVal,
    credentials: accInfo.credentials,
    forceDryRun: input.force_dry_run,
  });

  const now = Date.now();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO ua_conversion_postbacks (
       platform, game_key, openid, click_id, gdt_vid, event_type, event_value_cny,
       status, http_status, response_snippet, retry_count, created_at, sent_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    [
      platform,
      gameKey,
      openid,
      clickId,
      gdtVid,
      eventType,
      eventVal,
      dispatched.status,
      dispatched.http_status,
      dispatched.response_snippet.slice(0, 512),
      now,
      dispatched.status === 'sent' ? now : null,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_conversion_postbacks WHERE id = ?`,
    [res.insertId],
  );
  return {
    postback: mapPostbackRow(rows[0]),
    payload_preview: dispatched.payload_preview,
  };
}

/**
 * 列出全司核心游戏列表（供前端投放建单下拉复用）。
 */
export function listUaCandidateGames(): Array<{ game_key: string; display_name: string }> {
  return ALL_GAMES.map((g) => ({ game_key: g.gameKey, display_name: g.displayName }));
}
