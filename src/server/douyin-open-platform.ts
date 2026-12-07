/**
 * 抖音小游戏版本管理双引擎适配器（与微信 wechat-open-platform.ts 严格对称）：
 *
 * Engine 1（零前置条件 · 立即可用）：基于各游戏自有抖音 AppID + AppSecret（复用 DOUYIN_PUBLISHER_GAME_MAPPINGS_JSON）：
 *   - 调官方 `POST https://minigame.zijieapi.com/mgplatform/api/apps/v2/token` 拿 access_token；
 *   - 调官方 `POST https://minigame.zijieapi.com/mgplatform/api/apps/qrcode` (appname='douyin') 实时生成正式版抖音码；
 *   - 结合 `upload_minigame.mjs`（官方 tmg CLI）上报的测试版二维码 Base64 / shortUrl / 通道号 / 有效期，在经分 Web & 幸运呱小程序直接亮码扫码测，彻底免存本地二维码文件；
 *   - 提审 / 撤审 / 发外网 / 回滚支持全流程门禁与审计日志 + 一键复制更新日志 + 直达该 AppID 抖音开放平台版本管理页。
 *
 * Engine 2（抖音开放平台第三方服务商 ISV 直连 · 填 4 个环境变量即自动激活）：
 *   - 配置 DOUYIN_OPEN_COMPONENT_APPID / DOUYIN_OPEN_COMPONENT_SECRET / DOUYIN_OPEN_TOKEN / DOUYIN_OPEN_AES_KEY 后：
 *   - 接收 component_ticket 与审核结果推送事件（SHA1 验签 + AES-256-CBC 解密）；
 *   - 生成一键扫码授权链接，名下抖音小游戏扫码授权一次即入库 authorizer_access_token & refresh_token；
 *   - 经分后台 & 幸运呱小程序直接调用抖音官方 OpenAPI：
 *     - GET  /openapi/v1/microapp/package/versions        （实时读取测试/审核/线上版本）
 *     - GET  /openapi/v1/microapp/app/qrcode              （实时生成测试/审核/线上二维码）
 *     - POST /openapi/v2/microapp/package/audit           （老板手动点提审）
 *     - POST /openapi/v1/microapp/package/revoke_audit    （撤回审核）
 *     - POST /openapi/v1/microapp/package/release         （审核通过后由老板手动点发外网，绝不自动发布）
 *     - POST /openapi/v1/microapp/package/rollback        （紧急一键回滚上一线上版）
 */

import crypto from 'node:crypto';

import {
  type DouyinAuditStatusInfo,
  type DouyinLiveVersionSnapshot,
  type DouyinOpenPlatformStatusSummary,
} from '../shared/game-release';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getConfig } from './config';
import { getMysqlPool } from './db';

const DY_MG_API = 'https://minigame.zijieapi.com';
const DY_TP_API = 'https://open.microapp.bytedance.com';
const PUBLIC_BASE = (process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/+$/, '');

interface TokenCacheEntry {
  token: string;
  expiresAt: number;
}

interface QrCacheEntry {
  buffer: Buffer;
  contentType: string;
  expiresAt: number;
}

export interface DyApiCallOutcome<T = unknown> {
  ok: boolean;
  executed_via: 'third_party' | 'direct_appsecret' | 'guided_only';
  dy_errcode?: number;
  dy_errmsg?: string;
  data?: T;
}

interface DouyinOpenPlatformConfig {
  componentAppId: string;
  componentSecret: string;
  token: string;
  encodingAesKey: string;
}

const directTokenCache = new Map<string, TokenCacheEntry>();
const qrCache = new Map<string, QrCacheEntry>();
const liveSnapshotCache = new Map<string, { snapshot: DouyinLiveVersionSnapshot; expiresAt: number }>();

let dyOpenTablesReady = false;
let dyOpenTablesPromise: Promise<void> | null = null;

export function getDouyinOpenPlatformConfig(): DouyinOpenPlatformConfig {
  return {
    componentAppId: String(process.env.DOUYIN_OPEN_COMPONENT_APPID || '').trim(),
    componentSecret: String(process.env.DOUYIN_OPEN_COMPONENT_SECRET || '').trim(),
    token: String(process.env.DOUYIN_OPEN_TOKEN || '').trim(),
    encodingAesKey: String(process.env.DOUYIN_OPEN_AES_KEY || '').trim(),
  };
}

export function isDouyinOpenPlatformConfigured(): boolean {
  const cfg = getDouyinOpenPlatformConfig();
  return Boolean(cfg.componentAppId && cfg.componentSecret && cfg.token && cfg.encodingAesKey);
}

export function buildDouyinConsoleUrl(appId: string): string {
  const clean = String(appId || '').trim();
  if (!clean) return 'https://developer.open-douyin.com/console?type=2';
  return `https://developer.open-douyin.com/microapp/${encodeURIComponent(clean)}/version`;
}

export async function ensureDouyinOpenTables(): Promise<void> {
  if (dyOpenTablesReady) return;
  if (dyOpenTablesPromise) return dyOpenTablesPromise;
  dyOpenTablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS dy_open_component_state (
        component_appid VARCHAR(64) NOT NULL PRIMARY KEY,
        verify_ticket VARCHAR(512) NOT NULL DEFAULT '',
        ticket_updated_at BIGINT NULL,
        component_access_token VARCHAR(512) NOT NULL DEFAULT '',
        token_expires_at BIGINT NULL,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS dy_open_authorizers (
        authorizer_appid VARCHAR(64) NOT NULL PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL DEFAULT '',
        nick_name VARCHAR(128) NOT NULL DEFAULT '',
        authorizer_access_token VARCHAR(512) NOT NULL DEFAULT '',
        token_expires_at BIGINT NULL,
        authorizer_refresh_token VARCHAR(512) NOT NULL DEFAULT '',
        authorized TINYINT(1) NOT NULL DEFAULT 1,
        authorized_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        KEY idx_dy_auth_game (game_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    dyOpenTablesReady = true;
  })().finally(() => {
    dyOpenTablesPromise = null;
  });
  return dyOpenTablesPromise;
}

export function resolveDouyinGameCredential(gameKeyInput: string): {
  gameKey: string;
  appId: string;
  appSecret: string;
} | null {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cfg = getConfig();
  const mapping = cfg.douyinPublisher.gameMappings.find(
    (m) => resolveCanonicalGameKey(m.gameKey) === gameKey,
  );
  if (mapping && mapping.appId) {
    return { gameKey, appId: mapping.appId.trim(), appSecret: String(mapping.appSecret || '').trim() };
  }
  const desc = getGameDescriptor(gameKey);
  if (desc?.douyinAppId) {
    const byAppId = cfg.douyinPublisher.gameMappings.find((m) => m.appId === desc.douyinAppId);
    if (byAppId) {
      return { gameKey, appId: byAppId.appId.trim(), appSecret: String(byAppId.appSecret || '').trim() };
    }
    return { gameKey, appId: desc.douyinAppId.trim(), appSecret: '' };
  }
  return null;
}

export function resolveGameKeyByDouyinAppId(appId: string): string {
  const clean = String(appId || '').trim();
  if (!clean) return '';
  const desc = ALL_GAMES.find((g) => g.douyinAppId === clean);
  if (desc) return desc.gameKey;
  const mapping = getConfig().douyinPublisher.gameMappings.find((m) => m.appId === clean);
  return mapping ? resolveCanonicalGameKey(mapping.gameKey) : '';
}

export function invalidateDouyinLiveCache(gameKey?: string): void {
  if (!gameKey) {
    liveSnapshotCache.clear();
    return;
  }
  liveSnapshotCache.delete(resolveCanonicalGameKey(gameKey));
}

async function fetchJsonWithTimeout(url: string, init?: RequestInit, timeoutMs = 15_000): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    const text = await res.text();
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { errno: res.status || -1, message: text.slice(0, 240) };
    }
  } finally {
    clearTimeout(timer);
  }
}

async function getDouyinDirectAccessToken(appId: string, appSecret: string): Promise<string> {
  if (!appId || !appSecret) throw new Error('抖音小游戏 AppID / AppSecret 未配置');
  const cached = directTokenCache.get(appId);
  if (cached && cached.expiresAt > Date.now() + 120_000) {
    return cached.token;
  }
  const json = await fetchJsonWithTimeout(`${DY_MG_API}/mgplatform/api/apps/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      appid: appId,
      secret: appSecret,
      grant_type: 'client_credential',
    }),
  });
  const data = (json.data || {}) as { access_token?: string; expires_in?: number };
  if (!data.access_token) {
    throw new Error(`抖音获取 access_token 失败: ${String(json.err_tips || json.message || JSON.stringify(json)).slice(0, 180)}`);
  }
  const expiresIn = Math.max(300, Number(data.expires_in || 7200));
  directTokenCache.set(appId, {
    token: data.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  });
  return data.access_token;
}

// ============================================================================
// Engine 2: 抖音开放平台第三方服务商（ISV）加解密、Token、授权与回调
// ============================================================================

function computeByteDanceSignature(token: string, timestamp: string, nonce: string, encrypt: string): string {
  const parts = [token, timestamp, nonce, encrypt].sort();
  return crypto.createHash('sha1').update(parts.join('')).digest('hex');
}

function decryptByteDancePayload(encodingAesKey: string, encryptedB64: string): { msg: string; appId: string } {
  const key = Buffer.from(`${encodingAesKey}=`, 'base64');
  if (key.length !== 32) {
    throw new Error('DOUYIN_OPEN_AES_KEY 长度无效（应为 43 位字符）');
  }
  const iv = key.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  decipher.setAutoPadding(false);
  const raw = Buffer.concat([decipher.update(Buffer.from(encryptedB64, 'base64')), decipher.final()]);
  const pad = raw[raw.length - 1] ?? 0;
  const unpadded = pad >= 1 && pad <= 32 ? raw.subarray(0, raw.length - pad) : raw;
  const msgLen = unpadded.readUInt32BE(16);
  const msg = unpadded.subarray(20, 20 + msgLen).toString('utf-8');
  const appId = unpadded.subarray(20 + msgLen).toString('utf-8');
  return { msg, appId };
}

function extractEncryptedField(rawBody: unknown): { encrypt: string; timestamp: string; nonce: string; signature: string } {
  if (rawBody && typeof rawBody === 'object') {
    const b = rawBody as Record<string, unknown>;
    return {
      encrypt: String(b.Encrypt || b.encrypt || ''),
      timestamp: String(b.TimeStamp || b.timestamp || ''),
      nonce: String(b.Nonce || b.nonce || ''),
      signature: String(b.MsgSignature || b.msg_signature || ''),
    };
  }
  const s = String(rawBody || '').trim();
  if (s.startsWith('{')) {
    try {
      return extractEncryptedField(JSON.parse(s));
    } catch {
      return { encrypt: '', timestamp: '', nonce: '', signature: '' };
    }
  }
  const pick = (tag: string): string => {
    const m = s.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>|<${tag}>([^<]*)<\\/${tag}>`, 'i'));
    return m ? (m[1] ?? m[2] ?? '').trim() : '';
  };
  return {
    encrypt: pick('Encrypt'),
    timestamp: pick('TimeStamp'),
    nonce: pick('Nonce'),
    signature: pick('MsgSignature'),
  };
}

export async function handleDouyinOpenCallbackPayload(input: {
  rawBody: unknown;
  msgSignature?: string;
  timestamp?: string;
  nonce?: string;
}): Promise<{ event: string; appId?: string }> {
  const cfg = getDouyinOpenPlatformConfig();
  if (!isDouyinOpenPlatformConfigured()) {
    throw new Error('抖音开放平台第三方服务商环境变量尚未配置');
  }
  const fields = extractEncryptedField(input.rawBody);
  const encrypt = fields.encrypt;
  const timestamp = input.timestamp || fields.timestamp;
  const nonce = input.nonce || fields.nonce;
  const msgSignature = input.msgSignature || fields.signature;
  if (!encrypt) throw new Error('抖音回调缺少 Encrypt 密文');

  const expected = computeByteDanceSignature(cfg.token, timestamp, nonce, encrypt);
  if (msgSignature && expected !== msgSignature) {
    throw new Error('抖音第三方平台回调签名校验失败');
  }

  const { msg } = decryptByteDancePayload(cfg.encodingAesKey, encrypt);
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(msg) as Record<string, unknown>;
  } catch {
    const pick = (tag: string): string => {
      const m = msg.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>|<${tag}>([^<]*)<\\/${tag}>`, 'i'));
      return m ? (m[1] ?? m[2] ?? '').trim() : '';
    };
    parsed = {
      Event: pick('Event') || pick('InfoType'),
      Ticket: pick('Ticket') || pick('ComponentVerifyTicket'),
      AppId: pick('AppId') || pick('AuthorizerAppid'),
    };
  }

  const event = String(parsed.Event || parsed.event || parsed.InfoType || '').trim();
  const ticket = String(parsed.Ticket || parsed.ticket || parsed.ComponentVerifyTicket || '').trim();
  const now = Date.now();
  await ensureDouyinOpenTables();
  const pool = await getMysqlPool();

  if (ticket || event === 'Ticket' || event === 'PUSH') {
    if (ticket) {
      await pool.query(
        `INSERT INTO dy_open_component_state (
           component_appid, verify_ticket, ticket_updated_at, updated_at
         ) VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           verify_ticket = VALUES(verify_ticket),
           ticket_updated_at = VALUES(ticket_updated_at),
           updated_at = VALUES(updated_at)`,
        [cfg.componentAppId, ticket, now, now],
      );
    }
    return { event: 'Ticket' };
  }

  const authAppId = String(parsed.AppId || parsed.app_id || parsed.AuthorizerAppid || '').trim();
  if ((event === 'UNAUTHORIZED' || event === 'unauthorized') && authAppId) {
    await pool.query(
      `UPDATE dy_open_authorizers SET authorized = 0, updated_at = ? WHERE authorizer_appid = ?`,
      [now, authAppId],
    );
    invalidateDouyinLiveCache(resolveGameKeyByDouyinAppId(authAppId));
  }
  return { event, appId: authAppId || undefined };
}

export async function parseDouyinOpenAppEventPayload(input: {
  rawBody: unknown;
  msgSignature?: string;
  timestamp?: string;
  nonce?: string;
}): Promise<{
  event: string;
  status?: number;
  reason?: string;
  version?: string;
  hostNames?: string[];
}> {
  const cfg = getDouyinOpenPlatformConfig();
  if (!isDouyinOpenPlatformConfigured()) {
    throw new Error('抖音开放平台第三方服务商环境变量尚未配置');
  }
  const fields = extractEncryptedField(input.rawBody);
  const encrypt = fields.encrypt;
  const timestamp = input.timestamp || fields.timestamp;
  const nonce = input.nonce || fields.nonce;
  const msgSignature = input.msgSignature || fields.signature;
  if (!encrypt) throw new Error('抖音事件缺少 Encrypt 密文');

  const expected = computeByteDanceSignature(cfg.token, timestamp, nonce, encrypt);
  if (msgSignature && expected !== msgSignature) {
    throw new Error('抖音事件签名校验失败');
  }
  const { msg } = decryptByteDancePayload(cfg.encodingAesKey, encrypt);
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(msg) as Record<string, unknown>;
  } catch {
    return { event: 'unknown' };
  }
  const event = String(parsed.Event || parsed.event || '').trim();
  const results = (parsed.EventResults || parsed.results || parsed) as Record<string, unknown>;
  const statusRaw = results.status ?? parsed.status;
  const status = statusRaw !== undefined && statusRaw !== null ? Number(statusRaw) : undefined;
  const reason = String(results.reason || results.rejectReason || parsed.reason || '').trim();
  const version = String(results.version || parsed.version || '').trim();
  const hostNames = Array.isArray(results.hostNames) ? results.hostNames.map(String) : undefined;
  return { event, status, reason, version, hostNames };
}

async function getDouyinComponentAccessToken(): Promise<string> {
  const cfg = getDouyinOpenPlatformConfig();
  if (!isDouyinOpenPlatformConfigured()) {
    throw new Error('尚未配置抖音开放平台第三方服务商（DOUYIN_OPEN_COMPONENT_*）');
  }
  await ensureDouyinOpenTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM dy_open_component_state WHERE component_appid = ? LIMIT 1`,
    [cfg.componentAppId],
  );
  const row = (rows as Array<Record<string, unknown>>)[0];
  const now = Date.now();
  if (row && row.component_access_token && Number(row.token_expires_at || 0) > now + 180_000) {
    return String(row.component_access_token);
  }
  const ticket = String(row?.verify_ticket || '').trim();
  if (!ticket) {
    throw new Error('尚未收到抖音推送的 component_ticket，请确认回调地址已配置生效');
  }
  const url = `${DY_TP_API}/openapi/v1/auth/tp/token?component_appid=${encodeURIComponent(cfg.componentAppId)}&component_appsecret=${encodeURIComponent(cfg.componentSecret)}&component_ticket=${encodeURIComponent(ticket)}`;
  const json = await fetchJsonWithTimeout(url, { method: 'GET' });
  const token = String(json.component_access_token || '').trim();
  if (!token) {
    throw new Error(`获取抖音 component_access_token 失败: ${String(json.message || JSON.stringify(json)).slice(0, 180)}`);
  }
  const expiresIn = Math.max(600, Number(json.expires_in || 7200));
  await pool.query(
    `UPDATE dy_open_component_state SET component_access_token = ?, token_expires_at = ?, updated_at = ? WHERE component_appid = ?`,
    [token, now + expiresIn * 1000, now, cfg.componentAppId],
  );
  return token;
}

export async function createDouyinOpenAuthUrl(redirectUri?: string): Promise<{
  auth_url: string;
  redirect_uri: string;
  expires_in: number;
}> {
  const cfg = getDouyinOpenPlatformConfig();
  const compToken = await getDouyinComponentAccessToken();
  const finalRedirect = (redirectUri || `${PUBLIC_BASE}/api/douyin/open/auth-callback`).trim();
  const url = `${DY_TP_API}/openapi/v2/auth/pre_auth_code?component_appid=${encodeURIComponent(cfg.componentAppId)}&component_access_token=${encodeURIComponent(compToken)}`;
  const json = await fetchJsonWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pre_auth_code_type: 1 }),
  });
  const preAuthCode = String(json.pre_auth_code || '').trim();
  if (!preAuthCode) {
    throw new Error(`获取抖音 pre_auth_code 失败: ${String(json.message || JSON.stringify(json)).slice(0, 180)}`);
  }
  const authUrl =
    `https://open.microapp.bytedance.com/mappconsole/tp/authorization?component_appid=${encodeURIComponent(cfg.componentAppId)}` +
    `&pre_auth_code=${encodeURIComponent(preAuthCode)}&redirect_uri=${encodeURIComponent(finalRedirect)}`;
  return {
    auth_url: authUrl,
    redirect_uri: finalRedirect,
    expires_in: Number(json.expires_in || 600),
  };
}

export async function completeDouyinOpenAuthCode(authorizationCode: string): Promise<{
  authorizer_appid: string;
  game_key: string;
  nick_name: string;
}> {
  const cfg = getDouyinOpenPlatformConfig();
  const compToken = await getDouyinComponentAccessToken();
  const url =
    `${DY_TP_API}/openapi/v1/oauth/token?component_appid=${encodeURIComponent(cfg.componentAppId)}` +
    `&component_access_token=${encodeURIComponent(compToken)}&authorization_code=${encodeURIComponent(authorizationCode)}&grant_type=app_to_tp_authorization_code`;
  const json = await fetchJsonWithTimeout(url, { method: 'GET' });
  const appId = String(json.authorizer_appid || '').trim();
  const accessToken = String(json.authorizer_access_token || '').trim();
  const refreshToken = String(json.authorizer_refresh_token || '').trim();
  if (!appId || !accessToken) {
    throw new Error(`换取抖音 authorizer_access_token 失败: ${String(json.message || JSON.stringify(json)).slice(0, 180)}`);
  }
  const expiresIn = Math.max(600, Number(json.expires_in || 7200));
  const gameKey = resolveGameKeyByDouyinAppId(appId);
  const desc = gameKey ? getGameDescriptor(gameKey) : undefined;
  const nickName = desc?.displayName || appId;
  const now = Date.now();
  await ensureDouyinOpenTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO dy_open_authorizers (
       authorizer_appid, game_key, nick_name, authorizer_access_token, token_expires_at,
       authorizer_refresh_token, authorized, authorized_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON DUPLICATE KEY UPDATE
       game_key = VALUES(game_key),
       nick_name = VALUES(nick_name),
       authorizer_access_token = VALUES(authorizer_access_token),
       token_expires_at = VALUES(token_expires_at),
       authorizer_refresh_token = VALUES(authorizer_refresh_token),
       authorized = 1,
       updated_at = VALUES(updated_at)`,
    [appId, gameKey, nickName, accessToken, now + expiresIn * 1000, refreshToken, now, now],
  );
  if (gameKey) invalidateDouyinLiveCache(gameKey);
  return { authorizer_appid: appId, game_key: gameKey, nick_name: nickName };
}

async function getDouyinAuthorizerAccessToken(appId: string): Promise<{ token: string; nickName: string } | null> {
  if (!appId || !isDouyinOpenPlatformConfigured()) return null;
  await ensureDouyinOpenTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM dy_open_authorizers WHERE authorizer_appid = ? AND authorized = 1 LIMIT 1`,
    [appId],
  );
  const row = (rows as Array<Record<string, unknown>>)[0];
  if (!row) return null;
  const now = Date.now();
  if (row.authorizer_access_token && Number(row.token_expires_at || 0) > now + 180_000) {
    return { token: String(row.authorizer_access_token), nickName: String(row.nick_name || '') };
  }
  const refreshToken = String(row.authorizer_refresh_token || '').trim();
  if (!refreshToken) return null;
  const cfg = getDouyinOpenPlatformConfig();
  const compToken = await getDouyinComponentAccessToken();
  const url =
    `${DY_TP_API}/openapi/v1/oauth/token?component_appid=${encodeURIComponent(cfg.componentAppId)}` +
    `&component_access_token=${encodeURIComponent(compToken)}&authorizer_refresh_token=${encodeURIComponent(refreshToken)}&grant_type=app_to_tp_refresh_token`;
  const json = await fetchJsonWithTimeout(url, { method: 'GET' });
  const newToken = String(json.authorizer_access_token || '').trim();
  if (!newToken) return null;
  const newRefresh = String(json.authorizer_refresh_token || refreshToken).trim();
  const expiresIn = Math.max(600, Number(json.expires_in || 7200));
  await pool.query(
    `UPDATE dy_open_authorizers
        SET authorizer_access_token = ?, token_expires_at = ?, authorizer_refresh_token = ?, updated_at = ?
      WHERE authorizer_appid = ?`,
    [newToken, now + expiresIn * 1000, newRefresh, now, appId],
  );
  return { token: newToken, nickName: String(row.nick_name || '') };
}

export async function getDouyinOpenPlatformStatusSummary(): Promise<DouyinOpenPlatformStatusSummary> {
  const cfg = getDouyinOpenPlatformConfig();
  const configured = isDouyinOpenPlatformConfigured();
  const totalDouyinGames = ALL_GAMES.filter((g) => Boolean(resolveDouyinGameCredential(g.gameKey)?.appId)).length;
  let hasVerifyTicket = false;
  let ticketUpdatedAt: number | null = null;
  let authorizedCount = 0;

  if (configured) {
    try {
      await ensureDouyinOpenTables();
      const pool = await getMysqlPool();
      const [cRows] = await pool.query(
        `SELECT verify_ticket, ticket_updated_at FROM dy_open_component_state WHERE component_appid = ? LIMIT 1`,
        [cfg.componentAppId],
      );
      const first = (cRows as Array<Record<string, unknown>>)[0];
      hasVerifyTicket = Boolean(first?.verify_ticket);
      ticketUpdatedAt = first?.ticket_updated_at != null ? Number(first.ticket_updated_at) : null;
      const [aRows] = await pool.query(`SELECT COUNT(*) AS cnt FROM dy_open_authorizers WHERE authorized = 1`);
      authorizedCount = Number((aRows as Array<Record<string, unknown>>)[0]?.cnt || 0);
    } catch {
      // ignore db read failure for status card
    }
  }

  return {
    configured,
    component_app_id: cfg.componentAppId,
    has_verify_ticket: hasVerifyTicket,
    ticket_updated_at: ticketUpdatedAt,
    authorized_count: authorizedCount,
    total_douyin_games: totalDouyinGames,
    callback_url: `${PUBLIC_BASE}/api/douyin/open/callback`,
    event_url_template: `${PUBLIC_BASE}/api/douyin/open/events/$APPID$`,
    auth_redirect_url: `${PUBLIC_BASE}/api/douyin/open/auth-callback`,
  };
}

// ============================================================================
// 版本快照 + 二维码 + 提审/撤审/发外网/回滚双引擎方法
// ============================================================================

function parseDouyinAuditStatus(auditObj: Record<string, unknown> | null | undefined): DouyinAuditStatusInfo | null {
  if (!auditObj) return null;
  const version = String(auditObj.version || '').trim();
  const statusRaw = auditObj.status;
  if (!version && statusRaw === undefined) return null;
  const status = Number(statusRaw ?? 0);
  // 抖音开放平台 package/versions audit.status: 0=审核中, 1=审核通过, 2=审核不通过, 3=已撤回
  const labels: Record<number, string> = {
    0: '抖音审核中',
    1: '过审待发外网',
    2: '审核被驳回',
    3: '已撤回审核',
  };
  const reasonArr = Array.isArray(auditObj.reason)
    ? auditObj.reason.map(String)
    : Array.isArray(auditObj.reasonDetail)
      ? auditObj.reasonDetail.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
      : [];
  const reason = reasonArr.join('；') || String(auditObj.reason || '').trim();
  return {
    status,
    status_label: labels[status] || `状态 ${status}`,
    reason,
    audit_version: version,
    host_names: Array.isArray(auditObj.approvedApps) ? auditObj.approvedApps.map(String) : undefined,
    submit_audit_time: auditObj.ctime ? Number(auditObj.ctime) * 1000 : undefined,
  };
}

export async function fetchDouyinLiveVersionSnapshot(
  gameKeyInput: string,
  opts?: {
    forceRefresh?: boolean;
    latestReported?: {
      version: string;
      description: string;
      updated_at: number;
      qr_data_url?: string;
      qr_short_url?: string;
      qr_expire_at?: number | null;
      test_channel?: string;
    } | null;
  },
): Promise<DouyinLiveVersionSnapshot> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cred = resolveDouyinGameCredential(gameKey);
  const appId = cred?.appId || '';
  const consoleUrl = buildDouyinConsoleUrl(appId);

  if (!opts?.forceRefresh) {
    const cached = liveSnapshotCache.get(gameKey);
    if (cached && cached.expiresAt > Date.now()) {
      const merged = { ...cached.snapshot };
      if (opts?.latestReported) {
        if (!merged.exp_version) merged.exp_version = opts.latestReported.version;
        if (!merged.exp_desc) merged.exp_desc = opts.latestReported.description;
        if (!merged.exp_commit_time) merged.exp_commit_time = opts.latestReported.updated_at;
        if (opts.latestReported.qr_data_url) merged.exp_qr_data_url = opts.latestReported.qr_data_url;
        if (opts.latestReported.qr_short_url) merged.exp_qr_short_url = opts.latestReported.qr_short_url;
        if (opts.latestReported.qr_expire_at) merged.exp_qr_expire_at = opts.latestReported.qr_expire_at;
        if (opts.latestReported.test_channel) merged.exp_channel = opts.latestReported.test_channel;
      }
      return merged;
    }
  }

  const base: DouyinLiveVersionSnapshot = {
    configured: Boolean(appId),
    app_id: appId,
    third_party_authorized: false,
    auth_mode: cred?.appSecret ? 'direct_appsecret' : 'unconfigured',
    online_version: '',
    online_desc: '',
    online_commit_time: null,
    exp_version: opts?.latestReported?.version || '',
    exp_desc: opts?.latestReported?.description || '',
    exp_commit_time: opts?.latestReported?.updated_at || null,
    exp_channel: opts?.latestReported?.test_channel || '',
    exp_qr_data_url: opts?.latestReported?.qr_data_url || '',
    exp_qr_short_url: opts?.latestReported?.qr_short_url || '',
    exp_qr_expire_at: opts?.latestReported?.qr_expire_at ?? null,
    audit_status: null,
    account_name: getGameDescriptor(gameKey)?.displayName || gameKey,
    console_url: consoleUrl,
    synced_at: Date.now(),
    sync_error: '',
  };

  if (!appId) {
    return base;
  }

  // 若已配置抖音第三方服务商且该小游戏已授权 → 拉取实时 current / audit / latest 三态
  try {
    const auth = await getDouyinAuthorizerAccessToken(appId);
    if (auth) {
      base.third_party_authorized = true;
      base.auth_mode = 'third_party';
      if (auth.nickName) base.account_name = auth.nickName;
      const cfg = getDouyinOpenPlatformConfig();
      const url = `${DY_TP_API}/openapi/v1/microapp/package/versions?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}`;
      const json = await fetchJsonWithTimeout(url, { method: 'GET' });
      const data = (json.data || {}) as {
        current?: Record<string, unknown>;
        audit?: Record<string, unknown>;
        latest?: Record<string, unknown>;
      };
      if (Number(json.errno || 0) === 0 && data) {
        if (data.current?.version) {
          base.online_version = String(data.current.version);
          base.online_desc = String(data.current.summary || '');
          base.online_commit_time = data.current.ctime ? Number(data.current.ctime) * 1000 : null;
        }
        if (data.latest?.version) {
          base.exp_version = String(data.latest.version);
          base.exp_desc = String(data.latest.summary || base.exp_desc);
          base.exp_commit_time = data.latest.ctime ? Number(data.latest.ctime) * 1000 : base.exp_commit_time;
        }
        base.audit_status = parseDouyinAuditStatus(data.audit);
      } else if (json.message) {
        base.sync_error = `抖音版本接口: ${String(json.message)}`;
      }
    }
  } catch (err) {
    base.sync_error = err instanceof Error ? err.message : String(err);
  }

  liveSnapshotCache.set(gameKey, { snapshot: base, expiresAt: Date.now() + 60_000 });
  return base;
}

export async function fetchDouyinMiniGameQrCodeBuffer(
  gameKeyInput: string,
  envVersion: 'trial' | 'release',
  fallbackTrialQrDataUrl?: string,
): Promise<{ buffer: Buffer; contentType: string; shortUrl?: string; expireAt?: number | null }> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cred = resolveDouyinGameCredential(gameKey);
  if (!cred?.appId) {
    throw new Error(`游戏 ${gameKey} 尚未登记抖音 AppID`);
  }

  // 1) 测试版码：优先返回 CLI tmg upload 上报入库的最新测试版二维码 PNG（免存本地文件、即传即看），其次走服务商 latest 码
  if (envVersion === 'trial') {
    const dataUrl = String(fallbackTrialQrDataUrl || '').trim();
    if (dataUrl.startsWith('data:image/')) {
      const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
      if (m) {
        return { buffer: Buffer.from(m[2], 'base64'), contentType: m[1] };
      }
    }
    const auth = await getDouyinAuthorizerAccessToken(cred.appId);
    if (auth) {
      const cfg = getDouyinOpenPlatformConfig();
      const url = `${DY_TP_API}/openapi/v1/microapp/app/qrcode?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}&version=latest`;
      const res = await fetch(url);
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.startsWith('image/')) {
        return { buffer: Buffer.from(await res.arrayBuffer()), contentType: ct };
      }
    }
    throw new Error('暂无最新抖音测试码。请运行 `release_minigame.mjs --platform dy`（或 `npm run unity:release-dy`）上传抖音测试版后将自动推送测试码到此处。');
  }

  // 2) 正式版码：直接用自研 AppID + AppSecret 调字节官方 minigame.zijieapi.com/mgplatform/api/apps/qrcode
  const cacheKey = `dy:${cred.appId}:release`;
  const cached = qrCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }
  if (!cred.appSecret) {
    throw new Error(`游戏 ${gameKey} (${cred.appId}) 尚未配置抖音 AppSecret，无法实时拉取正式版抖音码`);
  }
  const accessToken = await getDouyinDirectAccessToken(cred.appId, cred.appSecret);
  const res = await fetch(`${DY_MG_API}/mgplatform/api/apps/qrcode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      access_token: accessToken,
      appname: 'douyin',
      width: 430,
    }),
  });
  const ct = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  if (res.ok && ct.startsWith('image/') && buf.length > 200) {
    qrCache.set(cacheKey, { buffer: buf, contentType: ct, expiresAt: Date.now() + 300_000 });
    return { buffer: buf, contentType: ct };
  }
  let errMsg = `HTTP ${res.status}`;
  try {
    const j = JSON.parse(buf.toString('utf-8')) as { errcode?: number; errmsg?: string; message?: string };
    errMsg = j.errmsg || j.message || errMsg;
  } catch {
    // ignore
  }
  throw new Error(`抖音正式版二维码生成失败（若尚未发布正式上线版，请先查看「测试版二维码」）：${errMsg}`);
}

export async function callDouyinSubmitAudit(
  gameKeyInput: string,
  auditNote: string,
  hostNames: string[] = ['douyin'],
): Promise<DyApiCallOutcome<{ hostNames: string[] }>> {
  const cred = resolveDouyinGameCredential(gameKeyInput);
  if (!cred?.appId) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '游戏尚未登记抖音 AppID' };
  }
  const auth = await getDouyinAuthorizerAccessToken(cred.appId);
  if (!auth) {
    return {
      ok: false,
      executed_via: 'guided_only',
      dy_errmsg: '尚未完成抖音第三方服务商授权（配置 DOUYIN_OPEN_COMPONENT_* 并扫码授权后即可一键后端直调提审）',
    };
  }
  const cfg = getDouyinOpenPlatformConfig();
  const url = `${DY_TP_API}/openapi/v2/microapp/package/audit?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}`;
  const json = await fetchJsonWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      hostNames: hostNames.length ? hostNames : ['douyin'],
      auditNote: auditNote.slice(0, 200),
      auditWay: 0,
    }),
  });
  const errno = Number(json.errno ?? 0);
  if (errno === 0) {
    invalidateDouyinLiveCache(cred.gameKey);
    return { ok: true, executed_via: 'third_party', dy_errcode: 0, data: { hostNames } };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    dy_errcode: errno,
    dy_errmsg: String(json.message || '抖音提审接口返回错误'),
  };
}

export async function callDouyinUndoAudit(gameKeyInput: string): Promise<DyApiCallOutcome> {
  const cred = resolveDouyinGameCredential(gameKeyInput);
  if (!cred?.appId) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '游戏尚未登记抖音 AppID' };
  }
  const auth = await getDouyinAuthorizerAccessToken(cred.appId);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '尚未完成抖音第三方服务商授权' };
  }
  const cfg = getDouyinOpenPlatformConfig();
  const url = `${DY_TP_API}/openapi/v1/microapp/package/revoke_audit?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}`;
  const json = await fetchJsonWithTimeout(url, { method: 'POST' });
  const errno = Number(json.errno ?? 0);
  if (errno === 0) {
    invalidateDouyinLiveCache(cred.gameKey);
    return { ok: true, executed_via: 'third_party', dy_errcode: 0 };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    dy_errcode: errno,
    dy_errmsg: String(json.message || '抖音撤回审核失败'),
  };
}

export async function callDouyinReleaseOnline(gameKeyInput: string): Promise<DyApiCallOutcome> {
  const cred = resolveDouyinGameCredential(gameKeyInput);
  if (!cred?.appId) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '游戏尚未登记抖音 AppID' };
  }
  const auth = await getDouyinAuthorizerAccessToken(cred.appId);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '尚未完成抖音第三方服务商授权' };
  }
  const cfg = getDouyinOpenPlatformConfig();
  const url = `${DY_TP_API}/openapi/v1/microapp/package/release?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}`;
  const json = await fetchJsonWithTimeout(url, { method: 'POST' });
  const errno = Number(json.errno ?? 0);
  if (errno === 0) {
    invalidateDouyinLiveCache(cred.gameKey);
    return { ok: true, executed_via: 'third_party', dy_errcode: 0 };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    dy_errcode: errno,
    dy_errmsg: String(json.message || '抖音发布上线失败'),
  };
}

export async function callDouyinRollbackRelease(gameKeyInput: string): Promise<DyApiCallOutcome> {
  const cred = resolveDouyinGameCredential(gameKeyInput);
  if (!cred?.appId) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '游戏尚未登记抖音 AppID' };
  }
  const auth = await getDouyinAuthorizerAccessToken(cred.appId);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', dy_errmsg: '尚未完成抖音第三方服务商授权' };
  }
  const cfg = getDouyinOpenPlatformConfig();
  const url = `${DY_TP_API}/openapi/v1/microapp/package/rollback?component_appid=${encodeURIComponent(cfg.componentAppId)}&authorizer_access_token=${encodeURIComponent(auth.token)}`;
  const json = await fetchJsonWithTimeout(url, { method: 'POST' });
  const errno = Number(json.errno ?? 0);
  if (errno === 0) {
    invalidateDouyinLiveCache(cred.gameKey);
    return { ok: true, executed_via: 'third_party', dy_errcode: 0 };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    dy_errcode: errno,
    dy_errmsg: String(json.message || '抖音回滚线上版本失败'),
  };
}
