import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';

import {
  MANAGE_ALL_PLATFORMS_KEY,
  PLAYER_CODE_ALPHABET,
  isRealPlatformOpenId,
  normalizeManageAccountId,
  normalizeManagePlatform,
  normalizePlayerCode,
  type ClientIdentitySummary,
  type GameIdentityHealthRow,
  type PendingClaimCodeRecord,
  type PlayerIdentityRecord,
} from '../shared/game-manage';
import { ALL_GAMES, resolveCanonicalGameKey } from '../shared/games';
import { getConfig } from './config';
import { getMysqlPool } from './db';

const CLAIM_CODE_TTL_MS = 5 * 60_000;
const CLAIM_CODE_REUSE_THRESHOLD_MS = 60_000;

let identityTablesReady = false;
let identityTablesPromise: Promise<void> | null = null;

export async function ensureGameIdentityTables(): Promise<void> {
  if (identityTablesReady) return;
  if (identityTablesPromise) return identityTablesPromise;
  identityTablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_player_identities (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL,
        platform VARCHAR(32) NOT NULL,
        open_id VARCHAR(191) NOT NULL,
        user_id VARCHAR(191) NOT NULL,
        union_id VARCHAR(191) NOT NULL DEFAULT '',
        player_code VARCHAR(16) NOT NULL,
        device_brand VARCHAR(64) NOT NULL DEFAULT '',
        device_model VARCHAR(128) NOT NULL DEFAULT '',
        device_system VARCHAR(64) NOT NULL DEFAULT '',
        app_version VARCHAR(32) NOT NULL DEFAULT '',
        first_seen_at BIGINT NOT NULL,
        last_seen_at BIGINT NOT NULL,
        UNIQUE KEY uq_identity_game_plat_open (game_key, platform, open_id),
        UNIQUE KEY uq_identity_player_code (player_code),
        KEY idx_identity_union (platform, union_id),
        KEY idx_identity_open (open_id),
        KEY idx_identity_game_seen (game_key, last_seen_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_identity_claim_codes (
        code VARCHAR(16) NOT NULL PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL,
        platform VARCHAR(32) NOT NULL,
        user_id VARCHAR(191) NOT NULL DEFAULT '',
        open_id VARCHAR(191) NOT NULL DEFAULT '',
        union_id VARCHAR(191) NOT NULL DEFAULT '',
        player_code VARCHAR(16) NOT NULL DEFAULT '',
        device_brand VARCHAR(64) NOT NULL DEFAULT '',
        device_model VARCHAR(128) NOT NULL DEFAULT '',
        device_system VARCHAR(64) NOT NULL DEFAULT '',
        app_version VARCHAR(32) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        expires_at BIGINT NOT NULL,
        claimed_at BIGINT NULL,
        claimed_gm_id BIGINT UNSIGNED NULL,
        KEY idx_claim_expires (expires_at),
        KEY idx_claim_game_created (game_key, created_at),
        KEY idx_claim_lookup (game_key, platform, open_id, expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    identityTablesReady = true;
  })().finally(() => {
    identityTablesPromise = null;
  });
  return identityTablesPromise;
}

function generatePlayerCode(): string {
  const bytes = crypto.randomBytes(8);
  const chars: string[] = [];
  for (let i = 0; i < 8; i++) {
    chars.push(PLAYER_CODE_ALPHABET[bytes[i] % PLAYER_CODE_ALPHABET.length]);
  }
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`;
}

function generateNumericClaimCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function cleanShortText(raw: unknown, maxLen: number): string {
  return String(raw || '').trim().slice(0, maxLen);
}

function buildUserIdForPlatform(platform: string, openId: string, fallbackUserId?: string): string {
  const fallback = String(fallbackUserId || '').trim();
  if (fallback && fallback.includes(':')) return fallback;
  if (!openId) return fallback;
  if (platform === 'wechat') return `wx:${openId}`;
  if (platform === 'douyin') return `dy:${openId}`;
  if (platform === 'taptap') return `tap:${openId}`;
  if (platform === 'huawei') return `hw:${openId}`;
  if (platform === 'kuaishou') return `ks:${openId}`;
  return `${platform}:${openId}`;
}

function mapIdentityRow(row: Record<string, unknown>): PlayerIdentityRecord {
  return {
    id: Number(row.id),
    game_key: String(row.game_key || ''),
    platform: String(row.platform || ''),
    open_id: String(row.open_id || ''),
    user_id: String(row.user_id || ''),
    union_id: String(row.union_id || ''),
    player_code: String(row.player_code || ''),
    device_brand: String(row.device_brand || ''),
    device_model: String(row.device_model || ''),
    device_system: String(row.device_system || ''),
    app_version: String(row.app_version || ''),
    first_seen_at: Number(row.first_seen_at || 0),
    last_seen_at: Number(row.last_seen_at || 0),
  };
}

function mapClaimCodeRow(row: Record<string, unknown>): PendingClaimCodeRecord {
  return {
    code: String(row.code || ''),
    game_key: String(row.game_key || ''),
    platform: String(row.platform || ''),
    user_id: String(row.user_id || ''),
    open_id: String(row.open_id || ''),
    union_id: String(row.union_id || ''),
    player_code: String(row.player_code || ''),
    device_brand: String(row.device_brand || ''),
    device_model: String(row.device_model || ''),
    device_system: String(row.device_system || ''),
    app_version: String(row.app_version || ''),
    created_at: Number(row.created_at || 0),
    expires_at: Number(row.expires_at || 0),
    claimed_at: row.claimed_at != null ? Number(row.claimed_at) : null,
    claimed_gm_id: row.claimed_gm_id != null ? Number(row.claimed_gm_id) : null,
  };
}

export function toClientIdentitySummary(input: {
  userId?: string;
  openId?: string;
  unionId?: string;
  playerCode?: string;
}): ClientIdentitySummary {
  const openId = String(input.openId || '').trim();
  const unionId = String(input.unionId || '').trim();
  const userId = String(input.userId || '').trim();
  const playerCode = String(input.playerCode || '').trim();
  return {
    user_id: userId,
    open_id: openId,
    union_id: unionId,
    player_code: playerCode,
    union_ready: unionId.length > 0,
  };
}

export interface UpsertPlayerIdentityInput {
  gameKey: string;
  platform?: string;
  userId?: string;
  openId?: string;
  unionId?: string;
  deviceBrand?: string;
  deviceModel?: string;
  deviceSystem?: string;
  appVersion?: string;
}

/**
 * 写入或刷新玩家身份档案并分配稳定的 8 位客服短码（XXXX-XXXX）。
 * - 仅针对真实平台 OpenID 落库；匿名/本地测试 ID 返回 null，不污染档案表。
 * - 若历史记录已存有 union_id 而本次未传，保留历史 union_id（只补不抹）。
 */
export async function upsertPlayerIdentity(
  input: UpsertPlayerIdentityInput,
): Promise<PlayerIdentityRecord | null> {
  const gameKey = resolveCanonicalGameKey(String(input.gameKey || '').trim());
  const rawPlatform = normalizeManagePlatform(input.platform);
  const platform = rawPlatform === MANAGE_ALL_PLATFORMS_KEY ? 'wechat' : rawPlatform;
  const candidateOpen = String(input.openId || '').trim() || normalizeManageAccountId(String(input.userId || ''));
  if (!gameKey || !candidateOpen || !isRealPlatformOpenId(input.userId || candidateOpen)) {
    return null;
  }

  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const unionId = normalizeManageAccountId(String(input.unionId || '').trim());
  const userId = buildUserIdForPlatform(platform, candidateOpen, input.userId);
  const deviceBrand = cleanShortText(input.deviceBrand, 64);
  const deviceModel = cleanShortText(input.deviceModel, 128);
  const deviceSystem = cleanShortText(input.deviceSystem, 64);
  const appVersion = cleanShortText(input.appVersion, 32);

  const existing = await findPlayerIdentityByOpenId(pool, gameKey, platform, candidateOpen);
  if (existing) {
    const nextUnionId = unionId || existing.union_id;
    await pool.query(
      `UPDATE game_player_identities
          SET user_id = ?,
              union_id = ?,
              device_brand = CASE WHEN ? <> '' THEN ? ELSE device_brand END,
              device_model = CASE WHEN ? <> '' THEN ? ELSE device_model END,
              device_system = CASE WHEN ? <> '' THEN ? ELSE device_system END,
              app_version = CASE WHEN ? <> '' THEN ? ELSE app_version END,
              last_seen_at = ?
        WHERE id = ?`,
      [
        userId,
        nextUnionId,
        deviceBrand,
        deviceBrand,
        deviceModel,
        deviceModel,
        deviceSystem,
        deviceSystem,
        appVersion,
        appVersion,
        now,
        existing.id,
      ],
    );
    return {
      ...existing,
      user_id: userId,
      union_id: nextUnionId,
      device_brand: deviceBrand || existing.device_brand,
      device_model: deviceModel || existing.device_model,
      device_system: deviceSystem || existing.device_system,
      app_version: appVersion || existing.app_version,
      last_seen_at: now,
    };
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    const playerCode = generatePlayerCode();
    try {
      const [res] = await pool.query(
        `INSERT INTO game_player_identities (
           game_key, platform, open_id, user_id, union_id, player_code,
           device_brand, device_model, device_system, app_version, first_seen_at, last_seen_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          gameKey,
          platform,
          candidateOpen,
          userId,
          unionId,
          playerCode,
          deviceBrand,
          deviceModel,
          deviceSystem,
          appVersion,
          now,
          now,
        ],
      );
      const insertId = Number((res as mysql.ResultSetHeader).insertId);
      return {
        id: insertId,
        game_key: gameKey,
        platform,
        open_id: candidateOpen,
        user_id: userId,
        union_id: unionId,
        player_code: playerCode,
        device_brand: deviceBrand,
        device_model: deviceModel,
        device_system: deviceSystem,
        app_version: appVersion,
        first_seen_at: now,
        last_seen_at: now,
      };
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'ER_DUP_ENTRY') {
        const raced = await findPlayerIdentityByOpenId(pool, gameKey, platform, candidateOpen);
        if (raced) return raced;
        continue;
      }
      throw error;
    }
  }

  throw new Error('分配玩家短码冲突，请重试');
}

async function findPlayerIdentityByOpenId(
  pool: mysql.Pool,
  gameKey: string,
  platform: string,
  openId: string,
): Promise<PlayerIdentityRecord | null> {
  const [rows] = await pool.query(
    `SELECT * FROM game_player_identities
      WHERE game_key = ? AND platform = ? AND open_id = ?
      LIMIT 1`,
    [gameKey, platform, openId],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapIdentityRow(first) : null;
}

export async function findPlayerIdentityByCode(rawCode: string): Promise<PlayerIdentityRecord | null> {
  const code = normalizePlayerCode(rawCode);
  if (!code) return null;
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM game_player_identities WHERE player_code = ? LIMIT 1`,
    [code],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapIdentityRow(first) : null;
}

export async function findPlayerIdentityForConfig(input: {
  gameKey: string;
  platform?: string;
  openId?: string;
  userId?: string;
  playerCode?: string;
}): Promise<PlayerIdentityRecord | null> {
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();

  const playerCode = normalizePlayerCode(input.playerCode);
  if (playerCode) {
    const byCode = await findPlayerIdentityByCode(playerCode);
    if (byCode) return byCode;
  }

  const gameKey = resolveCanonicalGameKey(String(input.gameKey || '').trim());
  const openId = String(input.openId || '').trim() || normalizeManageAccountId(String(input.userId || ''));
  if (!gameKey || !openId) return null;

  const platform = normalizeManagePlatform(input.platform);
  if (platform !== MANAGE_ALL_PLATFORMS_KEY) {
    const exact = await findPlayerIdentityByOpenId(pool, gameKey, platform, openId);
    if (exact) return exact;
  }

  const [rows] = await pool.query(
    `SELECT * FROM game_player_identities
      WHERE game_key = ? AND open_id = ?
      ORDER BY last_seen_at DESC
      LIMIT 1`,
    [gameKey, openId],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapIdentityRow(first) : null;
}

/** 按一批 openId 批量查身份档案，供 recent-users 附带 player_code / union_id。 */
export async function lookupIdentitiesByOpenIds(
  gameKey: string,
  openIds: string[],
): Promise<Map<string, PlayerIdentityRecord>> {
  const result = new Map<string, PlayerIdentityRecord>();
  const cleaned = Array.from(new Set(openIds.map((id) => id.trim()).filter(Boolean)));
  if (!gameKey || cleaned.length === 0) return result;
  try {
    await ensureGameIdentityTables();
    const pool = await getMysqlPool();
    const placeholders = cleaned.map(() => '?').join(', ');
    const [rows] = await pool.query(
      `SELECT * FROM game_player_identities
        WHERE game_key = ? AND open_id IN (${placeholders})`,
      [resolveCanonicalGameKey(gameKey), ...cleaned],
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      const rec = mapIdentityRow(row);
      result.set(rec.open_id, rec);
    }
  } catch {
    // 忽略查不到，避免影响 recent-users 主链路
  }
  return result;
}

export interface CreateClaimCodeInput {
  gameKey: string;
  platform?: string;
  userId?: string;
  openId?: string;
  unionId?: string;
  playerCode?: string;
  deviceBrand?: string;
  deviceModel?: string;
  deviceSystem?: string;
  appVersion?: string;
}

/**
 * 生成 5 分钟有效、一次性 6 位真机诊断/认领码（纯旁路，不执行平台登录换取）。
 * - 接收客户端已从可靠主路径（publish-auth / 各游戏 *-api）拿到的 open_id / union_id；
 * - 同一真机账号若 1 分钟以上仍存在未过期未认领码，直接复用防刷表；
 * - 仅产生待认领记录，必须经后台 Basic Auth 管理员手动确认才会授出任何权限（fail-closed）。
 */
export async function createIdentityClaimCode(input: CreateClaimCodeInput): Promise<{
  record: PendingClaimCodeRecord;
  identity: ClientIdentitySummary;
}> {
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();

  const gameKey = resolveCanonicalGameKey(String(input.gameKey || '').trim());
  if (!gameKey) {
    throw new Error('缺少 game_key 参数');
  }

  let platform = normalizeManagePlatform(input.platform);
  if (platform === MANAGE_ALL_PLATFORMS_KEY) platform = 'wechat';

  let openId = String(input.openId || '').trim() || normalizeManageAccountId(String(input.userId || ''));
  let userId = String(input.userId || '').trim();
  let unionId = normalizeManageAccountId(String(input.unionId || '').trim());
  let playerCode = normalizePlayerCode(input.playerCode);

  if (!openId && playerCode) {
    const byCode = await findPlayerIdentityByCode(playerCode);
    if (byCode) {
      openId = byCode.open_id;
      userId = byCode.user_id;
      unionId = unionId || byCode.union_id;
      platform = byCode.platform;
    }
  }

  if (!openId && !userId) {
    throw new Error('当前账号尚未完成登录，暂无法生成诊断编号');
  }

  if (!userId && openId) {
    userId = buildUserIdForPlatform(platform, openId);
  }

  const deviceBrand = cleanShortText(input.deviceBrand, 64);
  const deviceModel = cleanShortText(input.deviceModel, 128);
  const deviceSystem = cleanShortText(input.deviceSystem, 64);
  const appVersion = cleanShortText(input.appVersion, 32);

  const identityRec = await upsertPlayerIdentity({
    gameKey,
    platform,
    userId,
    openId,
    unionId,
    deviceBrand,
    deviceModel,
    deviceSystem,
    appVersion,
  });

  if (identityRec) {
    openId = identityRec.open_id;
    userId = identityRec.user_id;
    unionId = identityRec.union_id || unionId;
    playerCode = identityRec.player_code;
  }

  const now = Date.now();
  const expiresAt = now + CLAIM_CODE_TTL_MS;

  // 同账号已有充足有效期的未认领码时直接复用并刷新设备信息
  const [reuseRows] = await pool.query(
    `SELECT * FROM game_identity_claim_codes
      WHERE game_key = ?
        AND platform = ?
        AND open_id = ?
        AND claimed_at IS NULL
        AND expires_at >= ?
      ORDER BY created_at DESC
      LIMIT 1`,
    [gameKey, platform, openId, now + CLAIM_CODE_REUSE_THRESHOLD_MS],
  );
  const reusable = (reuseRows as Array<Record<string, unknown>>)[0];
  if (reusable) {
    const existing = mapClaimCodeRow(reusable);
    const nextUnionId = unionId || existing.union_id;
    const nextPlayerCode = playerCode || existing.player_code;
    await pool.query(
      `UPDATE game_identity_claim_codes
          SET user_id = ?,
              union_id = ?,
              player_code = ?,
              device_brand = CASE WHEN ? <> '' THEN ? ELSE device_brand END,
              device_model = CASE WHEN ? <> '' THEN ? ELSE device_model END,
              device_system = CASE WHEN ? <> '' THEN ? ELSE device_system END,
              app_version = CASE WHEN ? <> '' THEN ? ELSE app_version END
        WHERE code = ?`,
      [
        userId,
        nextUnionId,
        nextPlayerCode,
        deviceBrand,
        deviceBrand,
        deviceModel,
        deviceModel,
        deviceSystem,
        deviceSystem,
        appVersion,
        appVersion,
        existing.code,
      ],
    );
    const updated: PendingClaimCodeRecord = {
      ...existing,
      user_id: userId,
      union_id: nextUnionId,
      player_code: nextPlayerCode,
      device_brand: deviceBrand || existing.device_brand,
      device_model: deviceModel || existing.device_model,
      device_system: deviceSystem || existing.device_system,
      app_version: appVersion || existing.app_version,
    };
    return {
      record: updated,
      identity: toClientIdentitySummary({
        userId: updated.user_id,
        openId: updated.open_id,
        unionId: updated.union_id,
        playerCode: updated.player_code,
      }),
    };
  }

  // 异步清理 24 小时前已过期认领码，保持表精简
  void pool
    .query('DELETE FROM game_identity_claim_codes WHERE expires_at < ?', [now - 86_400_000])
    .catch(() => {});

  for (let attempt = 0; attempt < 10; attempt++) {
    const claimCode = generateNumericClaimCode();
    try {
      await pool.query(
        `INSERT INTO game_identity_claim_codes (
           code, game_key, platform, user_id, open_id, union_id, player_code,
           device_brand, device_model, device_system, app_version, created_at, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          claimCode,
          gameKey,
          platform,
          userId,
          openId,
          unionId,
          playerCode,
          deviceBrand,
          deviceModel,
          deviceSystem,
          appVersion,
          now,
          expiresAt,
        ],
      );
      const record: PendingClaimCodeRecord = {
        code: claimCode,
        game_key: gameKey,
        platform,
        user_id: userId,
        open_id: openId,
        union_id: unionId,
        player_code: playerCode,
        device_brand: deviceBrand,
        device_model: deviceModel,
        device_system: deviceSystem,
        app_version: appVersion,
        created_at: now,
        expires_at: expiresAt,
        claimed_at: null,
        claimed_gm_id: null,
      };
      return {
        record,
        identity: toClientIdentitySummary({
          userId,
          openId,
          unionId,
          playerCode,
        }),
      };
    } catch (error) {
      const errCode = (error as { code?: string })?.code;
      if (errCode === 'ER_DUP_ENTRY') {
        // 如果碰撞的是已过期的旧码，先删后重试
        await pool.query(
          'DELETE FROM game_identity_claim_codes WHERE code = ? AND (expires_at < ? OR claimed_at IS NOT NULL)',
          [claimCode, now],
        );
        continue;
      }
      throw error;
    }
  }

  throw new Error('生成诊断编号失败，请重试');
}

export async function listPendingClaimCodes(input: {
  gameKey?: string;
  includeExpired?: boolean;
  limit?: number;
} = {}): Promise<PendingClaimCodeRecord[]> {
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const clauses: string[] = ['claimed_at IS NULL'];
  const params: unknown[] = [];

  if (!input.includeExpired) {
    clauses.push('expires_at > ?');
    params.push(now);
  }

  const rawGame = String(input.gameKey || '').trim();
  if (rawGame && rawGame !== 'all' && rawGame !== '*') {
    clauses.push('game_key = ?');
    params.push(resolveCanonicalGameKey(rawGame));
  }

  const limit = Math.max(1, Math.min(50, Number(input.limit) || 20));
  params.push(limit);

  const [rows] = await pool.query(
    `SELECT * FROM game_identity_claim_codes
      WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC
      LIMIT ?`,
    params,
  );
  return (rows as Array<Record<string, unknown>>).map(mapClaimCodeRow);
}

export async function getClaimCodeByCode(rawCode: string): Promise<PendingClaimCodeRecord | null> {
  const code = String(rawCode || '').trim().replace(/\s+/g, '');
  if (!code) return null;
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    'SELECT * FROM game_identity_claim_codes WHERE code = ? LIMIT 1',
    [code],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapClaimCodeRow(first) : null;
}

export async function markClaimCodeConsumed(code: string, gmId: number): Promise<void> {
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  await pool.query(
    `UPDATE game_identity_claim_codes
        SET claimed_at = ?, claimed_gm_id = ?
      WHERE code = ?`,
    [Date.now(), gmId, code],
  );
}

export async function deleteClaimCode(rawCode: string): Promise<boolean> {
  const code = String(rawCode || '').trim();
  if (!code) return false;
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query('DELETE FROM game_identity_claim_codes WHERE code = ?', [code]);
  return Number((res as mysql.ResultSetHeader).affectedRows) > 0;
}

/**
 * 统计各游戏近 7 天身份接入健康度（真实 OpenID vs 匿名占比、已接入短码/UnionID 数量、服务端密钥就绪情况）。
 */
export async function getGameIdentityHealth(): Promise<GameIdentityHealthRow[]> {
  await ensureGameIdentityTables();
  const pool = await getMysqlPool();
  const config = getConfig();

  const wxConfigured = new Set(
    config.wechatPublisher.gameMappings
      .filter((m) => m.appId && m.appSecret)
      .map((m) => resolveCanonicalGameKey(m.gameKey)),
  );
  const dyConfigured = new Set(
    config.douyinPublisher.gameMappings
      .filter((m) => m.appId && m.appSecret)
      .map((m) => resolveCanonicalGameKey(m.gameKey)),
  );

  const eventStats = new Map<string, { total: number; openid: number; anon: number }>();
  try {
    const since = Date.now() - 7 * 86_400_000;
    const [rows] = await pool.query(
      `SELECT game_key,
              COUNT(DISTINCT COALESCE(NULLIF(user_id, ''), anonymous_id)) AS total_users,
              COUNT(DISTINCT CASE
                WHEN user_id IS NOT NULL
                 AND user_id <> ''
                 AND user_id NOT LIKE 'anon:%'
                 AND user_id NOT LIKE 'anon_%'
                 AND user_id NOT LIKE 'local:%'
                 AND user_id NOT LIKE 'h5:%'
                THEN user_id ELSE NULL END) AS openid_users
         FROM analytics_events
        WHERE event_ts >= ?
        GROUP BY game_key`,
      [since],
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      const gk = resolveCanonicalGameKey(String(row.game_key || ''));
      const total = Number(row.total_users || 0);
      const openid = Number(row.openid_users || 0);
      const prev = eventStats.get(gk) || { total: 0, openid: 0, anon: 0 };
      prev.total += total;
      prev.openid += openid;
      prev.anon = Math.max(0, prev.total - prev.openid);
      eventStats.set(gk, prev);
    }
  } catch {
    // 若本地未建 analytics_events 表也不阻断页面
  }

  const identityStats = new Map<string, { total: number; unionCount: number; lastSeen: number | null }>();
  try {
    const [rows] = await pool.query(
      `SELECT game_key,
              COUNT(*) AS total,
              SUM(CASE WHEN union_id <> '' THEN 1 ELSE 0 END) AS union_cnt,
              MAX(last_seen_at) AS last_seen_at
         FROM game_player_identities
        GROUP BY game_key`,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      const gk = resolveCanonicalGameKey(String(row.game_key || ''));
      identityStats.set(gk, {
        total: Number(row.total || 0),
        unionCount: Number(row.union_cnt || 0),
        lastSeen: row.last_seen_at != null ? Number(row.last_seen_at) : null,
      });
    }
  } catch {
    // ignore
  }

  return ALL_GAMES.map((game) => {
    const ev = eventStats.get(game.gameKey) || { total: 0, openid: 0, anon: 0 };
    const id = identityStats.get(game.gameKey) || { total: 0, unionCount: 0, lastSeen: null };
    return {
      game_key: game.gameKey,
      display_name: game.displayName,
      has_wx_secret: wxConfigured.has(game.gameKey),
      has_dy_secret: dyConfigured.has(game.gameKey),
      events_7d_total_users: ev.total,
      events_7d_openid_users: ev.openid,
      events_7d_anon_users: ev.anon,
      identity_total: id.total,
      identity_union_count: id.unionCount,
      last_identity_seen_at: id.lastSeen,
    };
  });
}
