/**
 * AI 投放中心 — 投放账户管理、云端自动导入、AES-256-GCM 凭证存取、Token 自动续期与 OAuth2 回调。
 */
import type mysql from 'mysql2/promise';
import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY,
  MIN_DAILY_BUDGET_CNY,
  type UaAccountAuthMode,
  type UaAccountRecord,
  type UaAccountStatus,
  type UaPlatform,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import { getExternalApiToken, upsertExternalApiToken } from '../external-token-store';
import { toShanghaiDateKey } from '../time';
import {
  discoverOceanEngineChildAdvertisers,
  exchangeUaOauthCode,
  hasLiveApiCredentials,
  probeAdAccountLiveBalance,
  type UaCredentialsPayload,
} from './adapters';
import {
  decryptCredentialsPayload,
  decryptCredentialsPayloadWithMeta,
  encryptCredentialsPayload,
  verifyApprovalPin,
} from './crypto';
import {
  VALID_ACCOUNT_STATUS,
  VALID_AUTH_MODES,
  cleanNum,
  cleanStr,
  cleanUaPlatform,
  ensureUaAdCenterSchemaOnly,
  mapAccountRow,
  recordUaAuditLog,
  round2,
} from './schema';

let envSeedAttempted = false;
let keyMigrationAttempted = false;

export async function ensureUaAdCenterTables(): Promise<void> {
  await ensureUaAdCenterSchemaOnly();
  if (!envSeedAttempted && isMysqlMode()) {
    envSeedAttempted = true;
    await seedEnvTencentAdsAccounts().catch(() => undefined);
  }
  if (!keyMigrationAttempted && isMysqlMode()) {
    keyMigrationAttempted = true;
    await migrateUaAccountCredentialsToPrimaryKey().catch(() => undefined);
  }
}

/**
 * 主密钥轮换平滑迁移：当配置了独立 UA_CREDENTIALS_SECRET / STUDIO_VAULT_MASTER_KEY 后，
 * 自动将历史用登录密码加密的凭证无损重加密至独立主密钥，彻底解耦登录密码与密文存储。
 */
export async function migrateUaAccountCredentialsToPrimaryKey(): Promise<{ migrated: number }> {
  if (!isMysqlMode()) return { migrated: 0 };
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, credentials_json FROM ua_ad_accounts WHERE credentials_json IS NOT NULL AND credentials_json <> ''`,
  );
  let migrated = 0;
  for (const row of rows) {
    const { payload, usedFallbackKey } = decryptCredentialsPayloadWithMeta(row.credentials_json);
    if (!usedFallbackKey || Object.keys(payload).length === 0) continue;
    await pool.query(`UPDATE ua_ad_accounts SET credentials_json = ? WHERE id = ?`, [
      encryptCredentialsPayload(payload),
      row.id,
    ]);
    migrated += 1;
  }
  return { migrated };
}

export async function hasActiveUaCampaigns(): Promise<boolean> {
  if (!isMysqlMode()) return false;
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT 1 FROM ua_campaigns WHERE status = 'active' LIMIT 1`,
  );
  return rows.length > 0;
}

function resolveMappedGameKeysForTencentAccount(accountId: string): string[] {
  const keys = new Set<string>(['global']);
  const rawJson = String(process.env.TENCENT_ADS_GAME_MAPPINGS_JSON || '').trim();
  if (!rawJson || !accountId) return Array.from(keys);
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      for (const item of parsed as Array<{ gameKey?: string; accountId?: string }>) {
        if (String(item.accountId || '').trim() === accountId && item.gameKey) {
          keys.add(String(item.gameKey).trim());
          keys.add(resolveCanonicalGameKey(String(item.gameKey).trim()));
        }
      }
    }
  } catch {
    // ignore invalid json
  }
  return Array.from(keys);
}

async function syncPlatformTokenToExternalStore(params: {
  platform: UaPlatform;
  advertiserId: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!params.advertiserId || !params.accessToken) return;
  const gameKeys =
    params.platform === 'tencent_ads'
      ? resolveMappedGameKeysForTencentAccount(params.advertiserId)
      : ['global'];
  await Promise.all(
    gameKeys.map((gk) =>
      upsertExternalApiToken({
        provider: params.platform,
        gameKey: gk,
        subjectId: params.advertiserId,
        accessToken: params.accessToken,
        refreshToken: params.refreshToken || '',
        expiresAt: params.expiresAt || Date.now() + 86_400_000,
        metadata: params.metadata || { synced_from: 'ua_ad_center' },
      }).catch(() => undefined),
    ),
  );
}

export async function seedEnvTencentAdsAccounts(): Promise<void> {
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
    const rawGame = cleanStr(m.gameKey, 64);
    if (!rawGame) continue;
    const canonicalGame = resolveCanonicalGameKey(rawGame);
    const desc = getGameDescriptor(canonicalGame);

    // 优先尝试读取 external_api_tokens 里已续期过的最新 Token
    const storedToken = await getExternalApiToken({
      provider: 'tencent_ads',
      gameKey: canonicalGame,
      subjectId: advId,
    }).catch(() => null);

    const creds: UaCredentialsPayload = {
      client_id: clientId || undefined,
      client_secret: clientSecret || undefined,
      access_token:
        cleanStr(storedToken?.access_token || m.accessToken || process.env.TENCENT_ADS_ACCESS_TOKEN, 256) || undefined,
      refresh_token:
        cleanStr(storedToken?.refresh_token || m.refreshToken || process.env.TENCENT_ADS_REFRESH_TOKEN, 256) ||
        undefined,
      token_expires_at: storedToken?.expires_at || undefined,
    };
    await pool.query(
      `INSERT INTO ua_ad_accounts (
         platform, account_name, advertiser_id, auth_mode, status,
         cash_balance_cny, incentive_credit_cny, daily_budget_cap_cny,
         auto_emergency_pause, credentials_json, notes, last_synced_at, created_at, updated_at
       ) VALUES ('tencent_ads', ?, ?, 'api_oauth', 'pending_auth', 0, 0, 300, 1, ?, ?, ?, ?, ?)`,
      [
        `腾讯广告 · ${desc?.displayName || canonicalGame}`,
        advId,
        encryptCredentialsPayload(creds),
        `关联游戏 ${canonicalGame}（来自云端 TENCENT_ADS 配置，需验活通过后方标记为已连通）`,
        null,
        now,
        now,
      ],
    );
  }
}

export async function loadAccountCredentials(accountId: number | null): Promise<{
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
    credentials: decryptCredentialsPayload(rows[0].credentials_json),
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
  actor?: string;
  confirmed?: boolean;
  approval_pin?: string;
  request_ip?: string;
  /** 仅限 OAuth 回调与实时余额探测内部调用置 true，外部手工接口严禁伪造 connected 状态或假余额 */
  allowVerifiedStatus?: boolean;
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
  const rawCap = cleanNum(input.daily_budget_cap_cny, 300);
  if (rawCap < MIN_DAILY_BUDGET_CNY || rawCap > MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY) {
    throw new Error(
      `账户日预算安全硬顶必须在 ¥${MIN_DAILY_BUDGET_CNY} ~ ¥${MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY} 之间`,
    );
  }
  const cap = round2(rawCap);
  const cashBal = round2(Math.max(0, cleanNum(input.cash_balance_cny)));
  const incBal = round2(Math.max(0, cleanNum(input.incentive_credit_cny)));
  const autoPause = input.auto_emergency_pause !== false ? 1 : 0;
  const notes = cleanStr(input.notes, 1000);
  const now = Date.now();
  const trusted = Boolean(input.allowVerifiedStatus);

  if (input.id) {
    const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
      [input.id],
    );
    if (!existingRows[0]) throw new Error('投放账户不存在');
    const beforeAcc = mapAccountRow(existingRows[0]);
    if (!trusted && cap > beforeAcc.daily_budget_cap_cny + 0.01) {
      if (!input.confirmed) {
        throw new Error(
          `调高账户日预算硬顶（¥${beforeAcc.daily_budget_cap_cny} → ¥${cap}）涉及放宽资金敞口，必须经显式二次确认`,
        );
      }
      if (!verifyApprovalPin(input.approval_pin)) {
        throw new Error('审批二次口令（UA_APPROVAL_PIN）校验失败，拒绝放宽账户日预算硬顶');
      }
    }
    const oldCreds = decryptCredentialsPayload(existingRows[0].credentials_json);
    const mergedCreds: UaCredentialsPayload = { ...oldCreds };
    if (input.credentials && typeof input.credentials === 'object') {
      for (const [k, v] of Object.entries(input.credentials)) {
        const s = cleanStr(v, 512);
        if (s && !s.includes('***')) {
          (mergedCreds as Record<string, string>)[k] = s;
        }
      }
    }
    // 外部手工修改严禁直接伪造 connected 状态；仅允许内部验活/OAuth 置为 connected，手工仅可停用(paused)或沿用已验活态
    let inferredStatus: UaAccountStatus;
    if (trusted && VALID_ACCOUNT_STATUS.has(input.status as UaAccountStatus)) {
      inferredStatus = input.status as UaAccountStatus;
    } else if (input.status === 'paused') {
      inferredStatus = 'paused';
    } else if (beforeAcc.status === 'connected' && hasLiveApiCredentials(platform, mergedCreds)) {
      inferredStatus = 'connected';
    } else {
      inferredStatus = 'pending_auth';
    }

    // 真实 API 托管账户的现金/广告金余额禁止被手工 POST 覆盖（仅内部验活或纯 CSV 过渡账户可写余额）
    const nextCashBal = trusted || authMode === 'csv_import' ? cashBal : beforeAcc.cash_balance_cny;
    const nextIncBal = trusted || authMode === 'csv_import' ? incBal : beforeAcc.incentive_credit_cny;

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
        nextCashBal,
        nextIncBal,
        cap,
        autoPause,
        encryptCredentialsPayload(mergedCreds),
        notes,
        trusted ? now : beforeAcc.last_synced_at,
        now,
        input.id,
      ],
    );
    const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [input.id]);
    const updated = mapAccountRow(after[0]);
    await recordUaAuditLog({
      entity_type: 'account',
      entity_id: updated.id,
      action: 'update_account',
      actor: input.actor || '负责人',
      before: { daily_budget_cap_cny: beforeAcc.daily_budget_cap_cny, status: beforeAcc.status },
      after: {
        daily_budget_cap_cny: updated.daily_budget_cap_cny,
        status: updated.status,
        ...(input.request_ip ? { request_ip: input.request_ip } : {}),
      },
      note: `更新投放账户 ${updated.account_name}`,
    });
    return updated;
  }

  const creds = input.credentials || {};
  // 新增账户未通过真实 API 验活前一律标记为 pending_auth（仅内部 OAuth 回调 / 实时探活可置为 connected）
  const status: UaAccountStatus =
    trusted && VALID_ACCOUNT_STATUS.has(input.status as UaAccountStatus)
      ? (input.status as UaAccountStatus)
      : input.status === 'paused'
        ? 'paused'
        : 'pending_auth';
  const initCashBal = trusted || authMode === 'csv_import' ? cashBal : 0;
  const initIncBal = trusted || authMode === 'csv_import' ? incBal : 0;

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
      initCashBal,
      initIncBal,
      cap,
      autoPause,
      encryptCredentialsPayload(creds),
      notes,
      status === 'connected' ? now : null,
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [res.insertId]);
  const created = mapAccountRow(rows[0]);
  await recordUaAuditLog({
    entity_type: 'account',
    entity_id: created.id,
    action: 'create_account',
    actor: input.actor || '负责人',
    after: {
      platform: created.platform,
      account_name: created.account_name,
      daily_budget_cap_cny: created.daily_budget_cap_cny,
      ...(input.request_ip ? { request_ip: input.request_ip } : {}),
    },
    note: `新增投放账户 ${created.account_name}`,
  });
  return created;
}

export async function deleteUaAccount(id: number, actor = '负责人'): Promise<boolean> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [activeRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM ua_campaigns WHERE account_id = ? AND status IN ('active', 'approved_paused')`,
    [id],
  );
  const activeCnt = Number(activeRows[0]?.cnt || 0);
  if (activeCnt > 0) {
    throw new Error(`该投放账户名下仍有 ${activeCnt} 条在投/待启计划，请先止损关停后再移除账户`);
  }
  const [res] = await pool.query<mysql.ResultSetHeader>(`DELETE FROM ua_ad_accounts WHERE id = ?`, [id]);
  if (res.affectedRows > 0) {
    await recordUaAuditLog({
      entity_type: 'account',
      entity_id: id,
      action: 'delete_account',
      actor,
      note: `删除投放账户 #${id}`,
    });
  }
  return res.affectedRows > 0;
}

/**
 * 验活单个账户并同步余额（若触发自动续期 Token，同时加密回写 ua_ad_accounts 与 external_api_tokens）。
 */
export async function syncUaAccountLive(id: number): Promise<{
  account: UaAccountRecord;
  probe: { ok: boolean; status: string; message: string; token_refreshed?: boolean };
}> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`, [id]);
  if (!rows[0]) throw new Error('投放账户不存在');
  const existing = mapAccountRow(rows[0]);
  const creds = decryptCredentialsPayload(rows[0].credentials_json);

  const probe = await probeAdAccountLiveBalance({
    platform: existing.platform,
    advertiserId: existing.advertiser_id,
    credentials: creds,
  });

  const now = Date.now();
  const nextCreds = probe.refreshed_credentials || creds;
  await pool.query(
    `UPDATE ua_ad_accounts
        SET status = ?,
            cash_balance_cny = COALESCE(?, cash_balance_cny),
            incentive_credit_cny = COALESCE(?, incentive_credit_cny),
            credentials_json = ?,
            last_synced_at = ?,
            updated_at = ?
      WHERE id = ?`,
    [
      probe.status,
      probe.cash_balance_cny,
      probe.incentive_credit_cny,
      encryptCredentialsPayload(nextCreds),
      now,
      now,
      id,
    ],
  );
  if (probe.cash_balance_cny !== null && probe.cash_balance_cny !== undefined && Number.isFinite(probe.cash_balance_cny)) {
    await recordAccountDailyCashBaseline(id, probe.cash_balance_cny, now).catch(() => undefined);
  }

  // 自动回写 external_api_tokens（含关联游戏 key 与 global），保持旧腾讯拉数管线与投放中心 Token 单一真相源
  if (probe.refreshed_credentials?.access_token && existing.advertiser_id) {
    await syncPlatformTokenToExternalStore({
      platform: existing.platform,
      advertiserId: existing.advertiser_id,
      accessToken: probe.refreshed_credentials.access_token,
      refreshToken: probe.refreshed_credentials.refresh_token,
      expiresAt: probe.refreshed_credentials.token_expires_at || now + 86_400_000,
      metadata: { synced_from: 'ua_ad_center', account_id: id },
    });
  }

  const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_ad_accounts WHERE id = ?`, [id]);
  return {
    account: mapAccountRow(after[0]),
    probe: {
      ok: probe.ok,
      status: probe.status,
      message: probe.message,
      token_refreshed: Boolean(probe.refreshed_credentials),
    },
  };
}

/**
 * 定时任务：批量巡检所有已配置 API 凭证的投放账户（余额同步 + Token 自动续期）。
 */
/**
 * 记录账户当日现金余额基线（支持盘中充值自动抬升基线，不产生负扣减），用于 0 报表延迟实时净扣额熔断。
 */
export async function recordAccountDailyCashBaseline(
  accountId: number,
  cashBalanceCny: number,
  nowMs = Date.now(),
): Promise<void> {
  if (!isMysqlMode() || !Number.isFinite(cashBalanceCny) || cashBalanceCny < 0) return;
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const today = toShanghaiDateKey(nowMs);
  const cash = round2(cashBalanceCny);
  await pool.query(
    `INSERT INTO ua_account_daily_cash_baselines (account_id, baseline_date, opening_cash_cny, latest_cash_cny, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       opening_cash_cny = IF(VALUES(latest_cash_cny) > latest_cash_cny, opening_cash_cny + (VALUES(latest_cash_cny) - latest_cash_cny), opening_cash_cny),
       latest_cash_cny = VALUES(latest_cash_cny),
       updated_at = VALUES(updated_at)`,
    [accountId, today, cash, cash, nowMs],
  );
}

/**
 * 读取所有账户今日实时现金余额净扣减额（opening_cash_cny - latest_cash_cny）。
 */
export async function getTodayAccountCashDropMap(nowMs = Date.now()): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!isMysqlMode()) return out;
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const today = toShanghaiDateKey(nowMs);
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT account_id, opening_cash_cny, latest_cash_cny
       FROM ua_account_daily_cash_baselines
      WHERE baseline_date = ?`,
    [today],
  );
  for (const r of rows) {
    const aid = Number(r.account_id || 0);
    if (aid <= 0) continue;
    const drop = round2(Math.max(0, cleanNum(r.opening_cash_cny) - cleanNum(r.latest_cash_cny)));
    out.set(aid, drop);
  }
  return out;
}

/**
 * 仅对当前存在 active 在投计划的广告账户执行秒级实时余额同步（供 3 分钟跑飞哨兵零延迟扣费监控）。
 */
export async function syncActiveUaAccountBalances(): Promise<{ synced: number }> {
  if (!isMysqlMode()) return { synced: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT a.id
       FROM ua_ad_accounts a
       INNER JOIN ua_campaigns c ON c.account_id = a.id
      WHERE c.status = 'active' AND a.auth_mode = 'api_oauth'`,
  );
  let synced = 0;
  for (const r of rows) {
    try {
      const res = await syncUaAccountLive(Number(r.id));
      if (res.probe.ok) synced += 1;
    } catch {
      // 单账户拉取失败不阻塞其他账户
    }
  }
  return { synced };
}

export async function syncAllConnectedUaAccounts(): Promise<{
  total: number;
  ok_count: number;
  refreshed_count: number;
  expired_count: number;
}> {
  if (!isMysqlMode()) return { total: 0, ok_count: 0, refreshed_count: 0, expired_count: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, platform, advertiser_id, credentials_json FROM ua_ad_accounts WHERE auth_mode = 'api_oauth'`,
  );
  let okCount = 0;
  let refreshedCount = 0;
  let expiredCount = 0;
  for (const r of rows) {
    const creds = decryptCredentialsPayload(r.credentials_json);
    if (!creds.access_token || !r.advertiser_id) continue;
    try {
      const res = await syncUaAccountLive(Number(r.id));
      if (res.probe.ok) okCount += 1;
      if (res.probe.token_refreshed) refreshedCount += 1;
      if (res.probe.status === 'token_expired') expiredCount += 1;
    } catch {
      // 单账户失败不阻塞其他账户
    }
  }
  return {
    total: rows.length,
    ok_count: okCount,
    refreshed_count: refreshedCount,
    expired_count: expiredCount,
  };
}

/**
 * 完成腾讯广告 / 巨量引擎 OAuth2 回调换取 Token 并加密落库。
 */
export async function completeUaOauthCallback(params: {
  platform: UaPlatform;
  authCode: string;
  redirectUri: string;
  accountId?: number | null;
}): Promise<{ ok: boolean; account?: UaAccountRecord; message: string }> {
  await ensureUaAdCenterTables();
  const platform = cleanUaPlatform(params.platform);
  const pool = await getMysqlPool();

  let existingRow: mysql.RowDataPacket | null = null;
  if (params.accountId) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
      [params.accountId],
    );
    existingRow = rows[0] || null;
  }
  const existingCreds = existingRow ? decryptCredentialsPayload(existingRow.credentials_json) : {};
  const clientId =
    platform === 'tencent_ads'
      ? String(existingCreds.client_id || process.env.TENCENT_ADS_CLIENT_ID || '').trim()
      : String(existingCreds.app_id || process.env.OCEAN_ENGINE_APP_ID || '').trim();
  const clientSecret =
    platform === 'tencent_ads'
      ? String(existingCreds.client_secret || process.env.TENCENT_ADS_CLIENT_SECRET || '').trim()
      : String(existingCreds.app_secret || process.env.OCEAN_ENGINE_APP_SECRET || '').trim();

  if (!clientId || !clientSecret) {
    return { ok: false, message: `服务端尚未配置 ${platform} 的 Client ID / Secret` };
  }

  const exchanged = await exchangeUaOauthCode({
    platform,
    authCode: params.authCode,
    clientId,
    clientSecret,
    redirectUri: params.redirectUri,
  });
  if (!exchanged.ok || !exchanged.access_token) {
    return { ok: false, message: exchanged.message };
  }

  // 巨量引擎工作台 OAuth 回调：优先保留已有精确广告主 ID，或通过 OpenAPI 自动发现组织下真实 AD 广告主，避免被工作台组织 ID 覆盖
  let advId = existingRow ? cleanStr(existingRow.advertiser_id, 64) : '';
  let orgId = cleanStr(existingCreds.organization_id, 64);
  if (platform === 'ocean_engine') {
    const discovered = await discoverOceanEngineChildAdvertisers({
      accessToken: exchanged.access_token,
      appId: clientId,
      appSecret: clientSecret,
      organizationId: orgId || exchanged.advertiser_ids?.[0],
    });
    if (discovered.organization_ids[0]) {
      orgId = discovered.organization_ids[0];
    }
    if (!advId || (orgId && advId === orgId)) {
      advId = discovered.advertisers[0]?.advertiser_id || exchanged.advertiser_ids?.[0] || advId;
    }
  } else {
    const returnedAdvId = exchanged.advertiser_ids?.[0] || '';
    if (returnedAdvId) {
      advId = returnedAdvId;
      // 腾讯广告按返回的真实 advertiser_id 自动匹配已有记录，防止多户授权串户或生成重复账户
      if (!existingRow || cleanStr(existingRow.advertiser_id, 64) !== returnedAdvId) {
        const [matchedRows] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT * FROM ua_ad_accounts WHERE platform = ? AND advertiser_id = ? LIMIT 1`,
          [platform, returnedAdvId],
        );
        if (matchedRows[0]) {
          existingRow = matchedRows[0];
        } else if (existingRow && cleanStr(existingRow.advertiser_id, 64) && cleanStr(existingRow.advertiser_id, 64) !== returnedAdvId) {
          existingRow = null;
        }
      }
    }
  }

  const targetExistingCreds = existingRow ? decryptCredentialsPayload(existingRow.credentials_json) : {};
  const nextCreds: UaCredentialsPayload = {
    ...targetExistingCreds,
    ...(platform === 'tencent_ads'
      ? { client_id: clientId, client_secret: clientSecret }
      : { app_id: clientId, app_secret: clientSecret, ...(orgId ? { organization_id: orgId } : {}) }),
    access_token: exchanged.access_token,
    refresh_token: exchanged.refresh_token || targetExistingCreds.refresh_token,
    token_expires_at: exchanged.expires_at,
  };

  // OAuth 换取 Token 后立即执行一次真实余额探测，落盘真实状态与现金/激励广告金
  const liveProbe = advId
    ? await probeAdAccountLiveBalance({
        platform,
        advertiserId: advId,
        credentials: nextCreds,
      }).catch(() => null)
    : null;

  const account = await upsertUaAccount({
    id: existingRow ? Number(existingRow.id) : undefined,
    platform,
    account_name: existingRow
      ? cleanStr(existingRow.account_name, 128)
      : `${platform === 'tencent_ads' ? '腾讯广告' : '巨量引擎'} 账户 ${advId || ''}`.trim(),
    advertiser_id: advId,
    auth_mode: 'api_oauth',
    status: liveProbe ? liveProbe.status : 'connected',
    cash_balance_cny:
      liveProbe && liveProbe.cash_balance_cny !== null
        ? liveProbe.cash_balance_cny
        : existingRow
          ? Number(existingRow.cash_balance_cny || 0)
          : 0,
    incentive_credit_cny:
      liveProbe && liveProbe.incentive_credit_cny !== null
        ? liveProbe.incentive_credit_cny
        : existingRow
          ? Number(existingRow.incentive_credit_cny || 0)
          : 0,
    daily_budget_cap_cny: existingRow ? Number(existingRow.daily_budget_cap_cny || 300) : 300,
    credentials: liveProbe?.refreshed_credentials || nextCreds,
    notes: existingRow ? cleanStr(existingRow.notes, 1000) : '通过 GameOS OAuth2 授权完成接入',
    actor: 'OAuth 授权',
    allowVerifiedStatus: true,
  });

  if (advId) {
    await syncPlatformTokenToExternalStore({
      platform,
      advertiserId: advId,
      accessToken: (liveProbe?.refreshed_credentials || nextCreds).access_token || exchanged.access_token,
      refreshToken: (liveProbe?.refreshed_credentials || nextCreds).refresh_token || exchanged.refresh_token,
      expiresAt: (liveProbe?.refreshed_credentials || nextCreds).token_expires_at || exchanged.expires_at,
      metadata: { source: 'ua_oauth_callback', account_id: account.id },
    });
  }

  return {
    ok: true,
    account,
    message: liveProbe?.ok ? `${exchanged.message} · ${liveProbe.message}` : exchanged.message,
  };
}
