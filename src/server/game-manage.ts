import type mysql from 'mysql2/promise';

import {
  GAME_MANAGE_SCHEMA_VERSION,
  MANAGE_ALL_GAMES_KEY,
  MANAGE_ALL_PLATFORMS_KEY,
  isPlayerCodeLike,
  isRealPlatformOpenId,
  normalizeGmPermissions,
  normalizeManageAccountId,
  normalizeManageAccountType,
  normalizeManagePlatform,
  type ClientGameConfigResponse,
  type GmAccountRecord,
  type GmAccountType,
  type GmMatchScope,
  type GmMatchedBy,
  type GmRole,
  type PendingClaimCodeRecord,
  type RecentGameUser,
} from '../shared/game-manage';
import { resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool } from './db';
import {
  ensureGameIdentityTables,
  findPlayerIdentityByCode,
  findPlayerIdentityForConfig,
  getClaimCodeByCode,
  lookupIdentitiesByOpenIds,
  markClaimCodeConsumed,
  toClientIdentitySummary,
  upsertPlayerIdentity,
} from './game-identity';
import { resolveClientReleaseControl } from './game-release';
import { getActiveClientCrossPromo } from './publishing-db';

const DEFAULT_CLIENT_TTL_SEC = 300;

let tableReady = false;
let tablePromise: Promise<void> | null = null;

async function ensureColumnExists(
  pool: mysql.Pool,
  tableName: string,
  columnName: string,
  definitionSql: string,
): Promise<void> {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [tableName, columnName],
  );
  if (Array.isArray(rows) && rows.length > 0) return;
  await pool.query(`ALTER TABLE \`${tableName}\` ADD COLUMN \`${columnName}\` ${definitionSql}`);
}

export async function ensureGameManageTables(): Promise<void> {
  if (tableReady) return;
  if (tablePromise) return tablePromise;
  tablePromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_gm_accounts (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL,
        platform VARCHAR(32) NOT NULL DEFAULT '*',
        account_type VARCHAR(16) NOT NULL DEFAULT 'openid',
        account_id VARCHAR(191) NOT NULL,
        account_id_norm VARCHAR(191) NOT NULL,
        label VARCHAR(128) NOT NULL DEFAULT '',
        role VARCHAR(32) NOT NULL DEFAULT 'admin',
        permissions_json TEXT NOT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        expires_at BIGINT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        last_hit_at BIGINT NULL,
        hit_count INT UNSIGNED NOT NULL DEFAULT 0,
        UNIQUE KEY uq_gm_game_plat_acc (game_key, platform, account_id_norm),
        KEY idx_gm_lookup (account_id_norm, enabled),
        KEY idx_gm_game (game_key, enabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await ensureColumnExists(
      pool,
      'game_gm_accounts',
      'account_type',
      "VARCHAR(16) NOT NULL DEFAULT 'openid' AFTER platform",
    );
    await ensureGameIdentityTables();
    tableReady = true;
  })().finally(() => {
    tablePromise = null;
  });
  return tablePromise;
}

function normalizeGameScope(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed === MANAGE_ALL_GAMES_KEY || trimmed.toLowerCase() === 'all') {
    return MANAGE_ALL_GAMES_KEY;
  }
  return resolveCanonicalGameKey(trimmed);
}

function normalizeRole(raw?: string | null): GmRole {
  return String(raw || '').trim().toLowerCase() === 'tester' ? 'tester' : 'admin';
}

function parsePermissionsJson(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return ['*'];
  try {
    return normalizeGmPermissions(JSON.parse(raw));
  } catch {
    return ['*'];
  }
}

function mapRow(row: Record<string, unknown>): GmAccountRecord {
  const accountId = String(row.account_id || '');
  return {
    id: Number(row.id),
    game_key: String(row.game_key || MANAGE_ALL_GAMES_KEY),
    platform: String(row.platform || MANAGE_ALL_PLATFORMS_KEY),
    account_type: normalizeManageAccountType(String(row.account_type || ''), accountId),
    account_id: accountId,
    account_id_norm: String(row.account_id_norm || ''),
    label: String(row.label || ''),
    role: normalizeRole(String(row.role || 'admin')),
    permissions: parsePermissionsJson(row.permissions_json),
    enabled: Number(row.enabled) === 1,
    expires_at: row.expires_at != null ? Number(row.expires_at) : null,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    last_hit_at: row.last_hit_at != null ? Number(row.last_hit_at) : null,
    hit_count: Number(row.hit_count || 0),
  };
}

export interface ListGmAccountsQuery {
  gameKey?: string;
  keyword?: string;
  includeGlobal?: boolean;
}

export async function listGmAccounts(query: ListGmAccountsQuery = {}): Promise<GmAccountRecord[]> {
  await ensureGameManageTables();
  const pool = await getMysqlPool();
  const clauses: string[] = [];
  const params: unknown[] = [];

  const rawGame = String(query.gameKey || '').trim();
  if (rawGame && rawGame !== 'all') {
    if (rawGame === MANAGE_ALL_GAMES_KEY) {
      clauses.push('game_key = ?');
      params.push(MANAGE_ALL_GAMES_KEY);
    } else {
      const canonical = resolveCanonicalGameKey(rawGame);
      if (query.includeGlobal !== false) {
        clauses.push('(game_key = ? OR game_key = ?)');
        params.push(canonical, MANAGE_ALL_GAMES_KEY);
      } else {
        clauses.push('game_key = ?');
        params.push(canonical);
      }
    }
  }

  const kw = String(query.keyword || '').trim();
  if (kw) {
    const like = `%${kw}%`;
    clauses.push('(account_id LIKE ? OR account_id_norm LIKE ? OR label LIKE ? OR game_key LIKE ? OR account_type LIKE ?)');
    params.push(like, like, like, like, like);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT * FROM game_gm_accounts ${whereSql} ORDER BY enabled DESC, (game_key = '*') DESC, (account_type = 'unionid') DESC, updated_at DESC, id DESC`,
    params,
  );
  const accounts = (rows as Array<Record<string, unknown>>).map(mapRow);
  await enrichOpenIdGmAccountsWithUnionId(accounts);
  return accounts;
}

/**
 * 为 OpenID 类型的 GM 记录批量关联身份档案/认领码中已上报的 UnionID，
 * 便于后台直接一键「OpenID 转全局 UnionID GM」。
 */
async function enrichOpenIdGmAccountsWithUnionId(accounts: GmAccountRecord[]): Promise<void> {
  const openIds = Array.from(
    new Set(
      accounts
        .filter((a) => a.account_type === 'openid' && a.account_id_norm)
        .map((a) => a.account_id_norm),
    ),
  );
  if (openIds.length === 0) return;

  try {
    await ensureGameIdentityTables();
    const pool = await getMysqlPool();
    const placeholders = openIds.map(() => '?').join(', ');
    const [idRows] = await pool.query(
      `SELECT game_key, open_id, union_id, player_code, last_seen_at
         FROM game_player_identities
        WHERE open_id IN (${placeholders})
        ORDER BY (union_id <> '') DESC, last_seen_at DESC`,
      openIds,
    );
    const byGameOpen = new Map<string, { union_id: string; player_code: string }>();
    const byOpenAny = new Map<string, { union_id: string; player_code: string }>();
    for (const r of idRows as Array<Record<string, unknown>>) {
      const gk = String(r.game_key || '');
      const oid = String(r.open_id || '');
      const uid = String(r.union_id || '').trim();
      const pcode = String(r.player_code || '').trim();
      const key = `${gk}::${oid}`;
      if (!byGameOpen.has(key) || (uid && !byGameOpen.get(key)?.union_id)) {
        byGameOpen.set(key, { union_id: uid, player_code: pcode });
      }
      if (!byOpenAny.has(oid) || (uid && !byOpenAny.get(oid)?.union_id)) {
        byOpenAny.set(oid, { union_id: uid, player_code: pcode });
      }
    }

    // 也补查近期认领码表（防止某次 5 连点带上了 union_id）
    const [claimRows] = await pool.query(
      `SELECT game_key, open_id, union_id, player_code
         FROM game_identity_claim_codes
        WHERE open_id IN (${placeholders}) AND union_id <> ''
        ORDER BY created_at DESC`,
      openIds,
    );
    for (const r of claimRows as Array<Record<string, unknown>>) {
      const gk = String(r.game_key || '');
      const oid = String(r.open_id || '');
      const uid = String(r.union_id || '').trim();
      const pcode = String(r.player_code || '').trim();
      const key = `${gk}::${oid}`;
      if (uid && !byGameOpen.get(key)?.union_id) {
        byGameOpen.set(key, { union_id: uid, player_code: pcode || byGameOpen.get(key)?.player_code || '' });
      }
      if (uid && !byOpenAny.get(oid)?.union_id) {
        byOpenAny.set(oid, { union_id: uid, player_code: pcode || byOpenAny.get(oid)?.player_code || '' });
      }
    }

    for (const acc of accounts) {
      if (acc.account_type !== 'openid') continue;
      const hit =
        byGameOpen.get(`${acc.game_key}::${acc.account_id_norm}`) ||
        byOpenAny.get(acc.account_id_norm);
      if (hit) {
        if (hit.union_id) acc.resolved_union_id = hit.union_id;
        if (hit.player_code) acc.resolved_player_code = hit.player_code;
      }
    }
  } catch {
    // 关联失败不影响 GM 列表正常返回
  }
}

export interface OpenIdToUnionIdLookupResult {
  found: boolean;
  open_id: string;
  union_id: string;
  game_key: string;
  platform: string;
  player_code: string;
  device_model: string;
  last_seen_at: number | null;
  already_global_gm: boolean;
  hint: string;
}

/**
 * 经分管理端「OpenID 转 UnionID」反查接口：
 * 支持粘贴纯 OpenID、wx:openid 或 8 位玩家短码，自动从身份档案与认领码库反查已上报的 UnionID。
 * （注：微信官方对小游戏不提供仅凭 OpenID 服务端直查 UnionID 的接口，必须待玩家在开放平台绑定后至少重登一次由 jscode2session 带出。）
 */
export async function lookupUnionIdByOpenId(input: {
  openId: string;
  gameKey?: string;
}): Promise<OpenIdToUnionIdLookupResult> {
  await ensureGameManageTables();
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();

  let raw = String(input.openId || '').trim();
  let gameKey =
    input.gameKey && input.gameKey !== 'all' && input.gameKey !== MANAGE_ALL_GAMES_KEY
      ? resolveCanonicalGameKey(input.gameKey)
      : '';

  let openId = normalizeManageAccountId(raw);
  let unionId = '';
  let platform = 'wechat';
  let playerCode = '';
  let deviceModel = '';
  let lastSeenAt: number | null = null;

  if (isPlayerCodeLike(raw)) {
    const byCode = await findPlayerIdentityByCode(raw);
    if (byCode) {
      openId = byCode.open_id;
      unionId = byCode.union_id;
      gameKey = byCode.game_key;
      platform = byCode.platform;
      playerCode = byCode.player_code;
      deviceModel = byCode.device_model || byCode.device_brand;
      lastSeenAt = byCode.last_seen_at;
    }
  }

  if (openId && !unionId) {
    const params: unknown[] = [openId];
    const gameClause = gameKey ? 'AND game_key = ?' : '';
    if (gameKey) params.push(gameKey);

    const [rows] = await pool.query(
      `SELECT * FROM game_player_identities
        WHERE open_id = ? ${gameClause}
        ORDER BY (union_id <> '') DESC, last_seen_at DESC
        LIMIT 1`,
      params,
    );
    const first = (rows as Array<Record<string, unknown>>)[0];
    if (first) {
      unionId = String(first.union_id || '').trim();
      gameKey = String(first.game_key || gameKey);
      platform = String(first.platform || platform);
      playerCode = String(first.player_code || playerCode);
      deviceModel = String(first.device_model || first.device_brand || deviceModel);
      lastSeenAt = Number(first.last_seen_at || 0) || null;
    }
  }

  if (openId && !unionId) {
    const [claimRows] = await pool.query(
      `SELECT * FROM game_identity_claim_codes
        WHERE open_id = ? AND union_id <> ''
        ORDER BY created_at DESC
        LIMIT 1`,
      [openId],
    );
    const first = (claimRows as Array<Record<string, unknown>>)[0];
    if (first) {
      unionId = String(first.union_id || '').trim();
      gameKey = String(first.game_key || gameKey);
      platform = String(first.platform || platform);
      playerCode = String(first.player_code || playerCode);
      deviceModel = String(first.device_model || first.device_brand || deviceModel);
      lastSeenAt = Number(first.created_at || 0) || lastSeenAt;
    }
  }

  let alreadyGlobalGm = false;
  if (unionId) {
    const [gmRows] = await pool.query(
      `SELECT id FROM game_gm_accounts
        WHERE account_type = 'unionid' AND account_id_norm = ? AND game_key = '*' AND enabled = 1
        LIMIT 1`,
      [unionId],
    );
    alreadyGlobalGm = (gmRows as Array<unknown>).length > 0;
  }

  const found = unionId.length > 0;
  const hint = found
    ? alreadyGlobalGm
      ? `已查到 UnionID（${unionId}），且该 UnionID 已在全局 GM 白名单中生效。`
      : `转换成功！可一键将 ${unionId} 录为全游戏 (*) 全局核心 GM。`
    : '该 OpenID 暂未在开放平台绑定后重新登录上报 UnionID（微信不提供仅凭 OpenID 反查 UnionID 的接口）。请用该手机重新进一次游戏（若仍命中旧登录缓存，进设置页连点底部版本号 5 次即可强制重登刷新 UnionID），随后点此按钮即可一键转换！';

  return {
    found,
    open_id: openId,
    union_id: unionId,
    game_key: gameKey,
    platform,
    player_code: playerCode,
    device_model: deviceModel,
    last_seen_at: lastSeenAt,
    already_global_gm: alreadyGlobalGm,
    hint,
  };
}

/**
 * 将一条单游戏 OpenID GM 账号一键转换为全游戏 (*) UnionID 核心 GM。
 */
export async function convertGmAccountToUnionId(
  id: number,
  opts?: { replaceOld?: boolean },
): Promise<{
  converted: boolean;
  union_id: string;
  record?: GmAccountRecord;
  created?: boolean;
  removed_old_id?: number | null;
  hint: string;
}> {
  await ensureGameManageTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM game_gm_accounts WHERE id = ? LIMIT 1`, [id]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  if (!first) {
    throw new Error('GM 账号记录不存在');
  }
  const current = mapRow(first);
  if (current.account_type === 'unionid') {
    return {
      converted: true,
      union_id: current.account_id_norm,
      record: current,
      created: false,
      removed_old_id: null,
      hint: '该账号本身已是 UnionID GM',
    };
  }

  const lookup = await lookupUnionIdByOpenId({
    openId: current.account_id_norm,
    gameKey: current.game_key,
  });
  if (!lookup.found || !lookup.union_id) {
    return {
      converted: false,
      union_id: '',
      hint: lookup.hint,
    };
  }

  const { record, created } = await upsertGmAccount({
    game_key: MANAGE_ALL_GAMES_KEY,
    platform: 'wechat',
    account_type: 'unionid',
    account_id: lookup.union_id,
    label: current.label || lookup.device_model || `由 ${current.game_key} OpenID 转换`,
    role: current.role,
    permissions: current.permissions,
    enabled: current.enabled,
    expires_at: current.expires_at,
  });

  let removedOldId: number | null = null;
  if (opts?.replaceOld === true) {
    await deleteGmAccount(current.id);
    removedOldId = current.id;
  }

  return {
    converted: true,
    union_id: lookup.union_id,
    record,
    created,
    removed_old_id: removedOldId,
    hint: `已成功转换为全游戏全局 UnionID GM（${lookup.union_id}），14 款绑定微信小游戏全部自动生效！`,
  };
}

export interface CreateGmAccountInput {
  game_key?: string;
  platform?: string;
  account_type?: string;
  account_id: string;
  label?: string;
  role?: string;
  permissions?: string[];
  enabled?: boolean;
  expires_at?: number | null;
}

async function resolveAdminAccountInput(input: {
  rawAccount: string;
  requestedType?: string;
  requestedGameKey: string;
  requestedPlatform: string;
  requestedLabel: string;
}): Promise<{
  accountType: GmAccountType;
  rawAccount: string;
  normAccount: string;
  gameKey: string;
  platform: string;
  label: string;
}> {
  let rawAccount = input.rawAccount.trim();
  let accountType = normalizeManageAccountType(input.requestedType, rawAccount);
  let gameKey = input.requestedGameKey;
  let platform = input.requestedPlatform;
  let label = input.requestedLabel;

  // 支持直接输入 8 位玩家客服短码（XXXX-XXXX），服务端自动反查真实 OpenID / UnionID
  if (isPlayerCodeLike(rawAccount)) {
    const identity = await findPlayerIdentityByCode(rawAccount);
    if (!identity) {
      throw new Error(`未找到玩家短码 ${rawAccount}，请确认该玩家已登录并上报过身份`);
    }
    if (accountType === 'unionid') {
      if (!identity.union_id) {
        throw new Error(
          `玩家短码 ${identity.player_code} 尚未上报 UnionID（请确认开放平台与公众号关注状态），可改选 OpenID 添加`,
        );
      }
      rawAccount = identity.union_id;
    } else {
      rawAccount = identity.open_id;
      if (gameKey === MANAGE_ALL_GAMES_KEY && identity.game_key) {
        gameKey = identity.game_key;
      }
    }
    if (platform === MANAGE_ALL_PLATFORMS_KEY && identity.platform) {
      platform = identity.platform;
    }
    if (!label) {
      label = identity.device_model
        ? `${identity.device_model} (${identity.player_code})`
        : `短码 ${identity.player_code}`;
    }
  }

  const normAccount = normalizeManageAccountId(rawAccount);
  if (!rawAccount || !normAccount) {
    throw new Error('账号 ID 不能为空');
  }
  if (rawAccount.length > 180 || normAccount.length > 180) {
    throw new Error('账号 ID 长度不能超过 180 个字符');
  }

  return {
    accountType,
    rawAccount,
    normAccount,
    gameKey,
    platform,
    label: label.slice(0, 120),
  };
}

export async function upsertGmAccount(input: CreateGmAccountInput): Promise<{
  record: GmAccountRecord;
  created: boolean;
}> {
  await ensureGameManageTables();
  const pool = await getMysqlPool();

  const resolved = await resolveAdminAccountInput({
    rawAccount: String(input.account_id || ''),
    requestedType: input.account_type,
    requestedGameKey: normalizeGameScope(input.game_key),
    requestedPlatform: normalizeManagePlatform(input.platform),
    requestedLabel: String(input.label || '').trim(),
  });

  const { accountType, rawAccount, normAccount, gameKey, platform, label } = resolved;
  const role = normalizeRole(input.role);
  const permissions = normalizeGmPermissions(input.permissions);
  const enabled = input.enabled !== false ? 1 : 0;
  const expiresAt =
    input.expires_at != null && Number.isFinite(Number(input.expires_at)) && Number(input.expires_at) > 0
      ? Math.trunc(Number(input.expires_at))
      : null;
  const now = Date.now();

  const [existingRows] = await pool.query(
    `SELECT id FROM game_gm_accounts WHERE game_key = ? AND platform = ? AND account_id_norm = ? LIMIT 1`,
    [gameKey, platform, normAccount],
  );
  const existing = (existingRows as Array<{ id: number }>)[0];

  if (existing) {
    await pool.query(
      `UPDATE game_gm_accounts
          SET account_type = ?,
              account_id = ?,
              label = CASE WHEN ? <> '' THEN ? ELSE label END,
              role = ?,
              permissions_json = ?,
              enabled = ?,
              expires_at = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        accountType,
        rawAccount,
        label,
        label,
        role,
        JSON.stringify(permissions),
        enabled,
        expiresAt,
        now,
        existing.id,
      ],
    );
    const record = await getGmAccountById(existing.id, pool);
    if (!record) throw new Error('更新 GM 账号失败');
    return { record, created: false };
  }

  const [res] = await pool.query(
    `INSERT INTO game_gm_accounts (
       game_key, platform, account_type, account_id, account_id_norm, label, role,
       permissions_json, enabled, expires_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      gameKey,
      platform,
      accountType,
      rawAccount,
      normAccount,
      label,
      role,
      JSON.stringify(permissions),
      enabled,
      expiresAt,
      now,
      now,
    ],
  );
  const insertId = Number((res as mysql.ResultSetHeader).insertId);
  const record = await getGmAccountById(insertId, pool);
  if (!record) throw new Error('创建 GM 账号失败');
  return { record, created: true };
}

export interface UpdateGmAccountPatch {
  game_key?: string;
  platform?: string;
  account_type?: string;
  account_id?: string;
  label?: string;
  role?: string;
  permissions?: string[];
  enabled?: boolean;
  expires_at?: number | null;
}

export async function updateGmAccount(id: number, patch: UpdateGmAccountPatch): Promise<GmAccountRecord | null> {
  await ensureGameManageTables();
  const pool = await getMysqlPool();
  const current = await getGmAccountById(id, pool);
  if (!current) return null;

  const gameKey = patch.game_key !== undefined ? normalizeGameScope(patch.game_key) : current.game_key;
  const platform = patch.platform !== undefined ? normalizeManagePlatform(patch.platform) : current.platform;
  const rawAccount = patch.account_id !== undefined ? String(patch.account_id || '').trim() : current.account_id;
  const accountType =
    patch.account_type !== undefined
      ? normalizeManageAccountType(patch.account_type, rawAccount)
      : patch.account_id !== undefined
        ? normalizeManageAccountType(current.account_type, rawAccount)
        : current.account_type;

  const resolved = await resolveAdminAccountInput({
    rawAccount,
    requestedType: accountType,
    requestedGameKey: gameKey,
    requestedPlatform: platform,
    requestedLabel: patch.label !== undefined ? String(patch.label || '').trim() : current.label,
  });

  const role = patch.role !== undefined ? normalizeRole(patch.role) : current.role;
  const permissions = patch.permissions !== undefined ? normalizeGmPermissions(patch.permissions) : current.permissions;
  const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : (current.enabled ? 1 : 0);
  let expiresAt: number | null = current.expires_at;
  if (patch.expires_at !== undefined) {
    expiresAt =
      patch.expires_at != null && Number.isFinite(Number(patch.expires_at)) && Number(patch.expires_at) > 0
        ? Math.trunc(Number(patch.expires_at))
        : null;
  }

  await pool.query(
    `UPDATE game_gm_accounts
        SET game_key = ?,
            platform = ?,
            account_type = ?,
            account_id = ?,
            account_id_norm = ?,
            label = ?,
            role = ?,
            permissions_json = ?,
            enabled = ?,
            expires_at = ?,
            updated_at = ?
      WHERE id = ?`,
    [
      resolved.gameKey,
      resolved.platform,
      resolved.accountType,
      resolved.rawAccount,
      resolved.normAccount,
      resolved.label,
      role,
      JSON.stringify(permissions),
      enabled,
      expiresAt,
      Date.now(),
      id,
    ],
  );
  return getGmAccountById(id, pool);
}

export async function deleteGmAccount(id: number): Promise<boolean> {
  await ensureGameManageTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query('DELETE FROM game_gm_accounts WHERE id = ?', [id]);
  return Number((res as mysql.ResultSetHeader).affectedRows) > 0;
}

async function getGmAccountById(id: number, pool: mysql.Pool): Promise<GmAccountRecord | null> {
  const [rows] = await pool.query('SELECT * FROM game_gm_accounts WHERE id = ? LIMIT 1', [id]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapRow(first) : null;
}

export interface ResolveClientConfigInput {
  gameKey: string;
  userId?: string;
  openId?: string;
  unionId?: string;
  playerCode?: string;
  platform?: string;
  appVersion?: string;
  deviceBrand?: string;
  deviceModel?: string;
  deviceSystem?: string;
  /** 真实客户端调用时为 true，刷新身份档案并累计命中次数；管理后台模拟联调时为 false。 */
  recordHit?: boolean;
}

export interface ResolveClientConfigResult {
  response: ClientGameConfigResponse;
  matchedRecords: GmAccountRecord[];
}

export async function resolveClientGameConfig(
  input: ResolveClientConfigInput,
): Promise<ResolveClientConfigResult> {
  await ensureGameManageTables();
  const now = Date.now();
  const gameKey = resolveCanonicalGameKey(String(input.gameKey || '').trim());
  const platform = normalizeManagePlatform(input.platform);

  let rawUserId = String(input.userId || '').trim();
  let rawOpenId = String(input.openId || '').trim();
  let rawUnionId = String(input.unionId || '').trim();
  let rawPlayerCode = String(input.playerCode || '').trim();

  // 如果只传了 8 位玩家短码（例如后台模拟器直接输短码），支持自动反查
  if (!rawOpenId && !rawUnionId && isPlayerCodeLike(rawUserId)) {
    rawPlayerCode = rawUserId;
    rawUserId = '';
  }

  // 真实客户端上报顺手维护身份档案表；模拟器联调只做只读查询
  const identityRecord = input.recordHit
    ? await upsertPlayerIdentity({
        gameKey,
        platform,
        userId: rawUserId,
        openId: rawOpenId,
        unionId: rawUnionId,
        deviceBrand: input.deviceBrand,
        deviceModel: input.deviceModel,
        deviceSystem: input.deviceSystem,
        appVersion: input.appVersion,
      }).catch(() => null)
    : await findPlayerIdentityForConfig({
        gameKey,
        platform,
        openId: rawOpenId,
        userId: rawUserId,
        playerCode: rawPlayerCode,
      }).catch(() => null);

  if (identityRecord) {
    if (!rawOpenId) rawOpenId = identityRecord.open_id;
    if (!rawUserId) rawUserId = identityRecord.user_id;
    if (!rawUnionId && identityRecord.union_id) rawUnionId = identityRecord.union_id;
    if (!rawPlayerCode) rawPlayerCode = identityRecord.player_code;
  }

  const openIdCandidates = new Set<string>();
  const unionIdCandidates = new Set<string>();

  const pushCandidate = (target: Set<string>, val?: string) => {
    const trimmed = String(val || '').trim();
    if (!trimmed) return;
    target.add(trimmed);
    const norm = normalizeManageAccountId(trimmed);
    if (norm) target.add(norm);
  };

  for (const raw of [rawUserId, rawOpenId, identityRecord?.user_id, identityRecord?.open_id]) {
    if (!raw) continue;
    const detectedType = normalizeManageAccountType(undefined, raw);
    if (detectedType === 'unionid') {
      pushCandidate(unionIdCandidates, raw);
    } else {
      pushCandidate(openIdCandidates, raw);
    }
  }
  pushCandidate(unionIdCandidates, rawUnionId);
  pushCandidate(unionIdCandidates, identityRecord?.union_id);

  const allCandidates = new Set<string>([...openIdCandidates, ...unionIdCandidates]);

  const effectiveOpenId = rawOpenId || normalizeManageAccountId(rawUserId);
  const effectiveUnionId = normalizeManageAccountId(rawUnionId);
  const identitySummary = toClientIdentitySummary({
    userId: rawUserId,
    openId: effectiveOpenId,
    unionId: effectiveUnionId,
    playerCode: rawPlayerCode,
  });

  const releaseControl = gameKey
    ? await resolveClientReleaseControl({
        gameKey,
        openId: effectiveOpenId,
        unionId: effectiveUnionId,
        appVersion: input.appVersion,
      }).catch(() => undefined)
    : undefined;

  const crossPromo = gameKey
    ? await getActiveClientCrossPromo(gameKey).catch(() => undefined)
    : undefined;

  const baseResponse: ClientGameConfigResponse = {
    ok: true,
    schema_version: GAME_MANAGE_SCHEMA_VERSION,
    game_key: gameKey,
    platform,
    server_time: now,
    ttl_sec: DEFAULT_CLIENT_TTL_SEC,
    identity: identitySummary,
    gm: {
      enabled: false,
      scope: 'none',
      matched_by: 'none',
      role: 'none',
      permissions: [],
      label: '',
      expires_at: null,
    },
    release_control: releaseControl,
    cross_promo: crossPromo,
    features: releaseControl?.feature_flags || {},
  };

  if (!gameKey || allCandidates.size === 0) {
    return { response: baseResponse, matchedRecords: [] };
  }

  const pool = await getMysqlPool();
  const candidateList = Array.from(allCandidates);
  const accPlaceholders = candidateList.map(() => '?').join(', ');

  const platformList =
    platform === MANAGE_ALL_PLATFORMS_KEY ? [MANAGE_ALL_PLATFORMS_KEY] : [platform, MANAGE_ALL_PLATFORMS_KEY];
  const platPlaceholders = platformList.map(() => '?').join(', ');

  const [rows] = await pool.query(
    `SELECT *
       FROM game_gm_accounts
      WHERE enabled = 1
        AND (expires_at IS NULL OR expires_at > ?)
        AND game_key IN (?, ?)
        AND platform IN (${platPlaceholders})
        AND (account_id_norm IN (${accPlaceholders}) OR account_id IN (${accPlaceholders}))`,
    [now, gameKey, MANAGE_ALL_GAMES_KEY, ...platformList, ...candidateList, ...candidateList],
  );

  const rawMatched = (rows as Array<Record<string, unknown>>).map(mapRow);

  // 区分 unionid 命中与 openid 命中：
  // - account_type === 'unionid' 优先要求命中 unionIdCandidates（同时兼容管理员手动把 unionid 填成 openid 类型或反之的边缘输入）
  const matched = rawMatched.filter((rec) => {
    const hitsUnion = unionIdCandidates.has(rec.account_id_norm) || unionIdCandidates.has(rec.account_id);
    const hitsOpen = openIdCandidates.has(rec.account_id_norm) || openIdCandidates.has(rec.account_id);
    if (rec.account_type === 'unionid') {
      return hitsUnion || (unionIdCandidates.size === 0 && hitsOpen);
    }
    return hitsOpen || hitsUnion;
  });

  if (matched.length === 0) {
    return { response: baseResponse, matchedRecords: [] };
  }

  // 核心路径优先级：
  // 1) UnionID 命中永远优先作为核心主线（只要携带了 UnionID 且命中 UnionID 规则，跨全游戏直接生效）
  // 2) 未传 UnionID 或无 UnionID 规则命中时，无缝回退到 OpenID 路径（绝不阻断 OpenID）
  // 3) 同级再按 单游戏 > 全局、精准平台 > 全平台、admin > tester、最近更新排序
  const isUnionHit = (rec: GmAccountRecord): number =>
    rec.account_type === 'unionid' &&
    (unionIdCandidates.has(rec.account_id_norm) || unionIdCandidates.has(rec.account_id))
      ? 1
      : 0;

  matched.sort((a, b) => {
    const aUnionHit = isUnionHit(a);
    const bUnionHit = isUnionHit(b);
    if (aUnionHit !== bUnionHit) return bUnionHit - aUnionHit;

    const aGameScore = a.game_key === gameKey ? 1 : 0;
    const bGameScore = b.game_key === gameKey ? 1 : 0;
    if (aGameScore !== bGameScore) return bGameScore - aGameScore;

    const aPlatScore = a.platform !== MANAGE_ALL_PLATFORMS_KEY ? 1 : 0;
    const bPlatScore = b.platform !== MANAGE_ALL_PLATFORMS_KEY ? 1 : 0;
    if (aPlatScore !== bPlatScore) return bPlatScore - aPlatScore;

    const aRoleScore = a.role === 'admin' ? 1 : 0;
    const bRoleScore = b.role === 'admin' ? 1 : 0;
    if (aRoleScore !== bRoleScore) return bRoleScore - aRoleScore;

    return b.updated_at - a.updated_at;
  });

  const primary = matched[0];
  const primaryByUnion = isUnionHit(primary) === 1;
  const scope: GmMatchScope = primary.game_key === gameKey ? 'game' : 'global';
  const role: GmRole = matched.some((m) => m.role === 'admin') ? 'admin' : 'tester';
  const mergedPerms = normalizeGmPermissions(matched.flatMap((m) => m.permissions));
  const matchedBy: GmMatchedBy = primaryByUnion ? 'unionid' : 'openid';

  const expiresAt = matched.some((m) => m.expires_at === null)
    ? null
    : Math.max(...matched.map((m) => m.expires_at || 0));

  if (input.recordHit) {
    const ids = matched.map((m) => m.id);
    const idPlaceholders = ids.map(() => '?').join(', ');
    void pool
      .query(
        `UPDATE game_gm_accounts
            SET last_hit_at = ?, hit_count = hit_count + 1
          WHERE id IN (${idPlaceholders})`,
        [now, ...ids],
      )
      .catch(() => {
        // 统计计数失败不影响客户端正常拿权限
      });
  }

  return {
    response: {
      ...baseResponse,
      gm: {
        enabled: true,
        scope,
        matched_by: matchedBy,
        role,
        permissions: mergedPerms,
        label: primary.label,
        expires_at: expiresAt,
      },
    },
    matchedRecords: matched,
  };
}

export interface ApproveClaimCodeInput {
  code: string;
  target_mode?: 'unionid_global' | 'game_openid';
  label?: string;
  role?: string;
  permissions?: string[];
  expires_at?: number | null;
}

/**
 * 管理员在经分后台确认 6 位认领码，将其一键绑定为「本游戏 OpenID GM」或「全局 UnionID GM」。
 */
export async function approveClaimCodeAsGm(input: ApproveClaimCodeInput): Promise<{
  record: GmAccountRecord;
  created: boolean;
  claim: PendingClaimCodeRecord;
}> {
  await ensureGameManageTables();
  const claim = await getClaimCodeByCode(input.code);
  if (!claim) {
    throw new Error(`未找到认领码 ${input.code}，请确认手机端编号是否输入正确`);
  }
  if (claim.claimed_at != null) {
    throw new Error(`认领码 ${claim.code} 已被使用，请在手机端重新获取`);
  }
  if (claim.expires_at <= Date.now()) {
    throw new Error(`认领码 ${claim.code} 已过期（有效期 5 分钟），请在手机端重新获取`);
  }

  const preferUnion = input.target_mode === 'unionid_global';
  if (preferUnion && !claim.union_id) {
    throw new Error(
      '该设备暂未上报 UnionID（请确认该小游戏已绑定同一微信开放平台且微信号已关注同主体公众号），请先按「本游戏 OpenID」认领',
    );
  }

  const defaultLabel =
    String(input.label || '').trim() ||
    [claim.device_model || claim.device_brand || '真机设备', claim.player_code ? `(${claim.player_code})` : '']
      .filter(Boolean)
      .join(' ');

  const { record, created } = await upsertGmAccount({
    game_key: preferUnion ? MANAGE_ALL_GAMES_KEY : claim.game_key,
    platform: claim.platform,
    account_type: preferUnion ? 'unionid' : 'openid',
    account_id: preferUnion ? claim.union_id : claim.open_id || claim.user_id,
    label: defaultLabel,
    role: input.role || 'admin',
    permissions: input.permissions || ['*'],
    enabled: true,
    expires_at: input.expires_at ?? null,
  });

  await markClaimCodeConsumed(claim.code, record.id);
  return {
    record,
    created,
    claim: {
      ...claim,
      claimed_at: Date.now(),
      claimed_gm_id: record.id,
    },
  };
}

/**
 * 从近期身份档案与打点事件中检索活跃账号，附带机型/系统/版本/短码/UnionID，
 * 让管理员可以按自己手机机型与「刚刚活跃」一眼定位自己的 OpenID。
 */
export async function searchRecentGameUsers(input: {
  gameKey?: string;
  keyword?: string;
  windowMinutes?: number;
  includeAnon?: boolean;
  limit?: number;
}): Promise<RecentGameUser[]> {
  const rawGame = String(input.gameKey || '').trim();
  if (!rawGame || rawGame === MANAGE_ALL_GAMES_KEY || rawGame === 'all') return [];
  const gameKey = resolveCanonicalGameKey(rawGame);
  const limit = Math.max(1, Math.min(50, Number(input.limit) || 25));
  const kw = String(input.keyword || '').trim();
  const windowMinutes = Math.max(1, Math.min(30 * 24 * 60, Number(input.windowMinutes) || 14 * 24 * 60));
  const sinceTs = Date.now() - windowMinutes * 60_000;
  const includeAnon = input.includeAnon === true;

  const merged = new Map<string, RecentGameUser>();

  // 1) 优先拉取实时身份档案表（0 延迟，直接含 player_code / union_id / device_model）
  try {
    await ensureGameIdentityTables();
    const pool = await getMysqlPool();
    const params: unknown[] = [gameKey, sinceTs];
    let kwClause = '';
    if (kw) {
      kwClause =
        'AND (open_id LIKE ? OR user_id LIKE ? OR union_id LIKE ? OR player_code LIKE ? OR device_model LIKE ? OR device_brand LIKE ?)';
      const like = `%${kw}%`;
      params.push(like, like, like, like, like, like);
    }
    params.push(limit);

    const [rows] = await pool.query(
      `SELECT open_id, user_id, union_id, player_code, platform,
              device_brand, device_model, device_system, app_version, last_seen_at
         FROM game_player_identities
        WHERE game_key = ?
          AND last_seen_at >= ?
          ${kwClause}
        ORDER BY last_seen_at DESC
        LIMIT ?`,
      params,
    );

    for (const row of rows as Array<Record<string, unknown>>) {
      const openId = String(row.open_id || '').trim();
      const userId = String(row.user_id || '').trim() || openId;
      if (!openId) continue;
      merged.set(openId, {
        user_id: userId,
        open_id: openId,
        union_id: String(row.union_id || ''),
        player_code: String(row.player_code || ''),
        account_id_norm: openId,
        platform: normalizeManagePlatform(String(row.platform || '')),
        device_brand: String(row.device_brand || ''),
        device_model: String(row.device_model || ''),
        device_system: String(row.device_system || ''),
        app_version: String(row.app_version || ''),
        last_event_name: 'game_config',
        last_seen_ts: Number(row.last_seen_at || 0),
        is_real_openid: isRealPlatformOpenId(userId),
      });
    }
  } catch {
    // ignore
  }

  // 2) 合并 analytics_events（兼容尚未接统一接口的存量老游戏，带机型/系统/版本定位）
  try {
    const pool = await getMysqlPool();
    const params: unknown[] = [gameKey, sinceTs];
    let kwClause = '';
    if (kw) {
      kwClause =
        'AND (user_id LIKE ? OR device_model LIKE ? OR device_brand LIKE ? OR device_system LIKE ? OR app_version LIKE ?)';
      const like = `%${kw}%`;
      params.push(like, like, like, like, like);
    }
    let anonClause = '';
    if (!includeAnon) {
      anonClause = `AND user_id NOT LIKE 'anon:%' AND user_id NOT LIKE 'anon_%' AND user_id NOT LIKE 'local:%'`;
    }
    params.push(limit);

    const [rows] = await pool.query(
      `SELECT e.user_id,
              SUBSTRING_INDEX(GROUP_CONCAT(e.platform ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS platform,
              SUBSTRING_INDEX(GROUP_CONCAT(e.device_brand ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS device_brand,
              SUBSTRING_INDEX(GROUP_CONCAT(e.device_model ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS device_model,
              SUBSTRING_INDEX(GROUP_CONCAT(e.device_system ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS device_system,
              SUBSTRING_INDEX(GROUP_CONCAT(e.app_version ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS app_version,
              SUBSTRING_INDEX(GROUP_CONCAT(e.event_name ORDER BY e.event_ts DESC SEPARATOR '||'), '||', 1) AS last_event_name,
              MAX(e.event_ts) AS last_seen_ts
         FROM analytics_events e
        WHERE e.game_key = ?
          AND e.event_ts >= ?
          AND e.user_id IS NOT NULL
          AND e.user_id <> ''
          ${anonClause}
          ${kwClause}
        GROUP BY e.user_id
        ORDER BY last_seen_ts DESC
        LIMIT ?`,
      params,
    );

    const eventRows = rows as Array<Record<string, unknown>>;
    const openIds = eventRows.map((r) => normalizeManageAccountId(String(r.user_id || ''))).filter(Boolean);
    const identityMap = await lookupIdentitiesByOpenIds(gameKey, openIds);

    for (const row of eventRows) {
      const userId = String(row.user_id || '').trim();
      const openId = normalizeManageAccountId(userId);
      if (!openId) continue;
      const seenTs = Number(row.last_seen_ts || 0);
      const idRec = identityMap.get(openId);
      const existing = merged.get(openId);
      if (existing) {
        if (seenTs > existing.last_seen_ts) {
          existing.last_seen_ts = seenTs;
          existing.last_event_name = String(row.last_event_name || existing.last_event_name);
        }
        if (!existing.device_brand) existing.device_brand = String(row.device_brand || '');
        if (!existing.device_model) existing.device_model = String(row.device_model || '');
        if (!existing.device_system) existing.device_system = String(row.device_system || '');
        if (!existing.app_version) existing.app_version = String(row.app_version || '');
      } else {
        merged.set(openId, {
          user_id: userId,
          open_id: openId,
          union_id: idRec?.union_id || '',
          player_code: idRec?.player_code || '',
          account_id_norm: openId,
          platform: normalizeManagePlatform(String(row.platform || '')),
          device_brand: String(row.device_brand || idRec?.device_brand || ''),
          device_model: String(row.device_model || idRec?.device_model || ''),
          device_system: String(row.device_system || idRec?.device_system || ''),
          app_version: String(row.app_version || idRec?.app_version || ''),
          last_event_name: String(row.last_event_name || ''),
          last_seen_ts: seenTs,
          is_real_openid: isRealPlatformOpenId(userId),
        });
      }
    }
  } catch {
    // ignore
  }

  return Array.from(merged.values())
    .sort((a, b) => b.last_seen_ts - a.last_seen_ts)
    .slice(0, limit);
}
