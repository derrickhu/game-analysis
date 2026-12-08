/**
 * 微信小游戏版本管理双引擎适配器：
 *
 * Engine 1（立即可用，零前置条件）：基于各游戏自有 AppID + AppSecret 的 `cgi-bin/stable_token`（force_refresh=false，不抢占旧 token）：
 *   - 实时读取线上已发布历史版本列表（/wxa/revertcoderelease?action=get_history_version）
 *   - 实时读取当前灰度计划（/wxa/getgrayreleaseplan）
 *   - 实时读取体验成员人数（/wxa/memberauth action=get_experiencer）
 *   - 实时读取小游戏主体与名称（/cgi-bin/account/getaccountbasicinfo）
 *   - 实时生成体验版 / 正式版太阳码（/wxa/getwxacodeunlimit env_version=trial|release）
 *
 * Engine 2（微信开放平台第三方平台直连，配置即自动激活）：
 *   - 环境变量配置 WECHAT_OPEN_COMPONENT_APPID / WECHAT_OPEN_COMPONENT_SECRET / WECHAT_OPEN_TOKEN / WECHAT_OPEN_AES_KEY 后：
 *   - 接收 component_verify_ticket 与审核结果推送事件（AES-256-CBC + SHA1 验签）
 *   - 生成一键授权链接，14 款小游戏扫码授权一次即可拿到 authorizer_access_token
 *   - 经分后台 & 小程序端直接调用微信官方 /wxa/getversioninfo、/wxa/submit_audit、/wxa/get_latest_auditstatus、
 *     /wxa/undocodeaudit、/wxa/release、/wxa/grayrelease、/wxa/revertgrayrelease、/wxa/revertcoderelease！
 */

import crypto from 'node:crypto';

import {
  type OpenPlatformAuthorizedGameItem,
  type OpenPlatformAuthorizerSelfTest,
  type OpenPlatformProbeCheck,
  type OpenPlatformSelfTestResult,
  type OpenPlatformStatusSummary,
  type WechatAuditStatusInfo,
  type WechatGrayPlanInfo,
  type WechatHistoryVersionItem,
  type WechatLiveVersionSnapshot,
} from '../shared/game-release';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getConfig } from './config';
import { getMysqlPool } from './db';

const WX_API = 'https://api.weixin.qq.com';
const PUBLIC_BASE = (process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/+$/, '');

interface StableTokenCacheEntry {
  token: string;
  expiresAt: number;
}

interface QrCacheEntry {
  buffer: Buffer;
  contentType: string;
  expiresAt: number;
}

export interface WxApiCallOutcome<T = unknown> {
  ok: boolean;
  executed_via: 'third_party' | 'direct_appsecret' | 'guided_only';
  wx_errcode?: number;
  wx_errmsg?: string;
  data?: T;
}

interface OpenPlatformConfig {
  componentAppId: string;
  componentSecret: string;
  token: string;
  encodingAesKey: string;
}

const stableTokenCache = new Map<string, StableTokenCacheEntry>();
const qrCache = new Map<string, QrCacheEntry>();
const liveSnapshotCache = new Map<string, { snapshot: WechatLiveVersionSnapshot; expiresAt: number }>();

let openTablesReady = false;
let openTablesPromise: Promise<void> | null = null;
let runtimeOpenConfigOverride: Partial<OpenPlatformConfig> | null = null;
let runtimeOpenConfigLoadedAt = 0;

function readEnvOpenPlatformConfig(): OpenPlatformConfig {
  return {
    componentAppId: String(process.env.WECHAT_OPEN_COMPONENT_APPID || '').trim(),
    componentSecret: String(process.env.WECHAT_OPEN_COMPONENT_SECRET || '').trim(),
    token: String(process.env.WECHAT_OPEN_TOKEN || '').trim(),
    encodingAesKey: String(process.env.WECHAT_OPEN_AES_KEY || '').trim(),
  };
}

export function getOpenPlatformConfig(): OpenPlatformConfig {
  const envCfg = readEnvOpenPlatformConfig();
  const ov = runtimeOpenConfigOverride;
  return {
    componentAppId: String(ov?.componentAppId || envCfg.componentAppId || '').trim(),
    componentSecret: String(ov?.componentSecret || envCfg.componentSecret || '').trim(),
    token: String(ov?.token || envCfg.token || '').trim(),
    encodingAesKey: String(ov?.encodingAesKey || envCfg.encodingAesKey || '').trim(),
  };
}

export function isOpenPlatformConfigured(): boolean {
  const cfg = getOpenPlatformConfig();
  return Boolean(cfg.componentAppId && cfg.componentSecret && cfg.token && cfg.encodingAesKey);
}

export async function refreshOpenPlatformRuntimeConfig(force = false): Promise<OpenPlatformConfig> {
  if (!force && runtimeOpenConfigLoadedAt && Date.now() - runtimeOpenConfigLoadedAt < 30_000) {
    return getOpenPlatformConfig();
  }
  try {
    await ensureWechatOpenTables();
    const pool = await getMysqlPool();
    const [rows] = await pool.query(
      `SELECT component_appid, component_secret, token, encoding_aes_key
         FROM wx_open_component_config
        WHERE id = 1 LIMIT 1`,
    );
    const row = (rows as Array<Record<string, unknown>>)[0];
    if (row) {
      runtimeOpenConfigOverride = {
        componentAppId: String(row.component_appid || '').trim() || undefined,
        componentSecret: String(row.component_secret || '').trim() || undefined,
        token: String(row.token || '').trim() || undefined,
        encodingAesKey: String(row.encoding_aes_key || '').trim() || undefined,
      };
    } else {
      runtimeOpenConfigOverride = null;
    }
    runtimeOpenConfigLoadedAt = Date.now();
  } catch {
    // fallback to env vars
  }
  return getOpenPlatformConfig();
}

export async function saveOpenPlatformRuntimeConfig(input: {
  component_app_id?: string;
  component_secret?: string;
  token?: string;
  encoding_aes_key?: string;
}): Promise<OpenPlatformConfig> {
  await ensureWechatOpenTables();
  const current = await refreshOpenPlatformRuntimeConfig(true);
  const nextAppId =
    input.component_app_id !== undefined ? String(input.component_app_id).trim() : current.componentAppId;
  const nextSecret =
    input.component_secret !== undefined && String(input.component_secret).trim()
      ? String(input.component_secret).trim()
      : current.componentSecret;
  const nextToken = input.token !== undefined ? String(input.token).trim() : current.token;
  const nextAesKey =
    input.encoding_aes_key !== undefined ? String(input.encoding_aes_key).trim() : current.encodingAesKey;

  if (nextAesKey && Buffer.from(`${nextAesKey}=`, 'base64').length !== 32) {
    throw new Error('WECHAT_OPEN_AES_KEY 长度无效，必须是微信开放平台生成的 43 位字母数字字符串');
  }
  const pool = await getMysqlPool();
  const now = Date.now();
  await pool.query(
    `INSERT INTO wx_open_component_config (
       id, component_appid, component_secret, token, encoding_aes_key, updated_at
     ) VALUES (1, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       component_appid = VALUES(component_appid),
       component_secret = VALUES(component_secret),
       token = VALUES(token),
       encoding_aes_key = VALUES(encoding_aes_key),
       updated_at = VALUES(updated_at)`,
    [nextAppId, nextSecret, nextToken, nextAesKey, now],
  );
  runtimeOpenConfigOverride = {
    componentAppId: nextAppId || undefined,
    componentSecret: nextSecret || undefined,
    token: nextToken || undefined,
    encodingAesKey: nextAesKey || undefined,
  };
  runtimeOpenConfigLoadedAt = now;
  return getOpenPlatformConfig();
}

async function ensureColumnIfMissing(
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const pool = await getMysqlPool();
  const [cols] = await pool.query(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [table, column],
  );
  if ((cols as Array<unknown>).length === 0) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function ensureWechatOpenTables(): Promise<void> {
  if (openTablesReady) return;
  if (openTablesPromise) return openTablesPromise;
  openTablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_open_component_config (
        id TINYINT NOT NULL PRIMARY KEY,
        component_appid VARCHAR(64) NOT NULL DEFAULT '',
        component_secret VARCHAR(128) NOT NULL DEFAULT '',
        token VARCHAR(128) NOT NULL DEFAULT '',
        encoding_aes_key VARCHAR(128) NOT NULL DEFAULT '',
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_open_component_state (
        component_appid VARCHAR(64) NOT NULL PRIMARY KEY,
        verify_ticket VARCHAR(512) NOT NULL DEFAULT '',
        ticket_updated_at BIGINT NULL,
        component_access_token VARCHAR(512) NOT NULL DEFAULT '',
        token_expires_at BIGINT NULL,
        last_callback_at BIGINT NULL,
        last_callback_info_type VARCHAR(64) NOT NULL DEFAULT '',
        last_callback_error TEXT NULL,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await ensureColumnIfMissing('wx_open_component_state', 'last_callback_at', 'BIGINT NULL');
    await ensureColumnIfMissing(
      'wx_open_component_state',
      'last_callback_info_type',
      "VARCHAR(64) NOT NULL DEFAULT ''",
    );
    await ensureColumnIfMissing('wx_open_component_state', 'last_callback_error', 'TEXT NULL');
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_open_authorizers (
        authorizer_appid VARCHAR(64) NOT NULL PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL DEFAULT '',
        nick_name VARCHAR(128) NOT NULL DEFAULT '',
        principal_name VARCHAR(128) NOT NULL DEFAULT '',
        authorizer_access_token VARCHAR(512) NOT NULL DEFAULT '',
        token_expires_at BIGINT NULL,
        authorizer_refresh_token VARCHAR(255) NOT NULL DEFAULT '',
        func_info_json TEXT NULL,
        authorized TINYINT(1) NOT NULL DEFAULT 1,
        authorized_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        KEY idx_wx_auth_game (game_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    openTablesReady = true;
  })().finally(() => {
    openTablesPromise = null;
  });
  return openTablesPromise;
}

export function resolveWechatGameCredential(gameKeyInput: string): {
  gameKey: string;
  appId: string;
  appSecret: string;
} | null {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cfg = getConfig();
  const mapping = cfg.wechatPublisher.gameMappings.find(
    (m) => resolveCanonicalGameKey(m.gameKey) === gameKey,
  );
  if (mapping && mapping.appId && mapping.appSecret) {
    return { gameKey, appId: mapping.appId, appSecret: mapping.appSecret };
  }
  const desc = getGameDescriptor(gameKey);
  if (desc?.wechatAppId) {
    const byAppId = cfg.wechatPublisher.gameMappings.find((m) => m.appId === desc.wechatAppId);
    if (byAppId && byAppId.appSecret) {
      return { gameKey, appId: byAppId.appId, appSecret: byAppId.appSecret };
    }
    return { gameKey, appId: desc.wechatAppId, appSecret: '' };
  }
  return null;
}

export function resolveGameKeyByWechatAppId(appId: string): string {
  const clean = String(appId || '').trim();
  if (!clean) return '';
  const desc = ALL_GAMES.find((g) => g.wechatAppId === clean);
  if (desc) return desc.gameKey;
  const mapping = getConfig().wechatPublisher.gameMappings.find((m) => m.appId === clean);
  return mapping ? resolveCanonicalGameKey(mapping.gameKey) : '';
}

async function fetchJson(url: string, init?: RequestInit & { timeoutMs?: number }): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init?.timeoutMs ?? 12_000);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return { errcode: res.status || -1, errmsg: text.slice(0, 200) };
    }
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * 获取小游戏自有稳定版 access_token（force_refresh=false，绝不使现有其他服务 token 失效）。
 */
export async function getWechatStableToken(appId: string, appSecret: string): Promise<string> {
  const cached = stableTokenCache.get(appId);
  if (cached && cached.expiresAt - Date.now() > 180_000) {
    return cached.token;
  }
  const data = await fetchJson(`${WX_API}/cgi-bin/stable_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credential',
      appid: appId,
      secret: appSecret,
      force_refresh: false,
    }),
  });
  const token = typeof data.access_token === 'string' ? data.access_token.trim() : '';
  const expiresIn = Number(data.expires_in || 7200);
  if (!token) {
    throw new Error(`微信 stable_token 获取失败: ${data.errcode ?? 'unknown'} ${data.errmsg ?? ''}`);
  }
  stableTokenCache.set(appId, {
    token,
    expiresAt: Date.now() + Math.max(60, expiresIn) * 1000,
  });
  return token;
}

// ============================================================================
// 微信开放平台第三方平台（加解密、Ticket、Component Token、Authorizer Token）
// ============================================================================

function sha1Hex(parts: string[]): string {
  return crypto
    .createHash('sha1')
    .update(parts.slice().sort().join(''))
    .digest('hex');
}

function extractXmlTag(xml: string, tag: string): string {
  const cdataRe = new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]><\\/${tag}>`, 'i');
  const m1 = cdataRe.exec(xml);
  if (m1) return m1[1];
  const plainRe = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, 'i');
  const m2 = plainRe.exec(xml);
  return m2 ? m2[1].trim() : '';
}

export function verifyAndDecryptWechatOpenXml(params: {
  xml: string;
  msgSignature: string;
  timestamp: string;
  nonce: string;
}): { decryptedXml: string; encrypt: string } {
  const cfg = getOpenPlatformConfig();
  if (!cfg.token || !cfg.encodingAesKey || !cfg.componentAppId) {
    throw new Error('未配置微信第三方平台环境变量');
  }
  const encrypt = extractXmlTag(params.xml, 'Encrypt');
  if (!encrypt) {
    throw new Error('回调 XML 缺少 Encrypt 字段');
  }
  const expectedSig = sha1Hex([cfg.token, params.timestamp, params.nonce, encrypt]);
  if (expectedSig !== params.msgSignature) {
    throw new Error('微信第三方平台消息签名校验失败');
  }
  const aesKey = Buffer.from(`${cfg.encodingAesKey}=`, 'base64');
  if (aesKey.length !== 32) {
    throw new Error('WECHAT_OPEN_AES_KEY 长度无效（需 43 位 Base64 字符）');
  }
  const iv = aesKey.subarray(0, 16);
  const decipher = crypto.createDecipheriv('aes-256-cbc', aesKey, iv);
  decipher.setAutoPadding(false);
  const raw = Buffer.concat([decipher.update(Buffer.from(encrypt, 'base64')), decipher.final()]);
  const pad = raw[raw.length - 1];
  const unpadded = pad > 0 && pad <= 32 ? raw.subarray(0, raw.length - pad) : raw;
  const msgLen = unpadded.readUInt32BE(16);
  const decryptedXml = unpadded.subarray(20, 20 + msgLen).toString('utf8');
  const appIdInMsg = unpadded.subarray(20 + msgLen).toString('utf8');
  if (appIdInMsg && appIdInMsg !== cfg.componentAppId) {
    throw new Error(`第三方平台 AppID 校验不匹配: ${appIdInMsg}`);
  }
  return { decryptedXml, encrypt };
}

export async function verifyWechatOpenGetSignature(params: {
  signature: string;
  timestamp: string;
  nonce: string;
}): Promise<boolean> {
  const cfg = await refreshOpenPlatformRuntimeConfig();
  if (!cfg.token) return false;
  const expected = sha1Hex([cfg.token, params.timestamp, params.nonce]);
  return expected === params.signature;
}

async function recordCallbackDiagnostic(input: {
  componentAppId: string;
  infoType?: string;
  error?: string;
}): Promise<void> {
  if (!input.componentAppId) return;
  try {
    await ensureWechatOpenTables();
    const pool = await getMysqlPool();
    const now = Date.now();
    await pool.query(
      `INSERT INTO wx_open_component_state (
         component_appid, last_callback_at, last_callback_info_type, last_callback_error, updated_at
       ) VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         last_callback_at = VALUES(last_callback_at),
         last_callback_info_type = IF(VALUES(last_callback_info_type) <> '', VALUES(last_callback_info_type), last_callback_info_type),
         last_callback_error = VALUES(last_callback_error),
         updated_at = VALUES(updated_at)`,
      [
        input.componentAppId,
        now,
        String(input.infoType || '').slice(0, 64),
        input.error ? String(input.error).slice(0, 500) : '',
        now,
      ],
    );
  } catch {
    // 诊断落库失败不影响回调主流程
  }
}

export async function handleOpenPlatformCallbackXml(params: {
  xml: string;
  msgSignature: string;
  timestamp: string;
  nonce: string;
}): Promise<{ infoType: string; appId?: string }> {
  await ensureWechatOpenTables();
  const cfg = await refreshOpenPlatformRuntimeConfig();
  let decryptedXml = '';
  try {
    decryptedXml = verifyAndDecryptWechatOpenXml(params).decryptedXml;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await recordCallbackDiagnostic({
      componentAppId: cfg.componentAppId || 'default',
      infoType: 'decrypt_failed',
      error: msg,
    });
    throw err;
  }

  const infoType = extractXmlTag(decryptedXml, 'InfoType');
  const pool = await getMysqlPool();
  const now = Date.now();

  if (infoType === 'component_verify_ticket') {
    const ticket = extractXmlTag(decryptedXml, 'ComponentVerifyTicket');
    if (ticket) {
      await pool.query(
        `INSERT INTO wx_open_component_state (
           component_appid, verify_ticket, ticket_updated_at,
           last_callback_at, last_callback_info_type, last_callback_error, updated_at
         ) VALUES (?, ?, ?, ?, ?, '', ?)
         ON DUPLICATE KEY UPDATE
           verify_ticket = VALUES(verify_ticket),
           ticket_updated_at = VALUES(ticket_updated_at),
           last_callback_at = VALUES(last_callback_at),
           last_callback_info_type = VALUES(last_callback_info_type),
           last_callback_error = '',
           updated_at = VALUES(updated_at)`,
        [cfg.componentAppId, ticket, now, now, infoType, now],
      );
    }
    return { infoType };
  }

  await recordCallbackDiagnostic({
    componentAppId: cfg.componentAppId,
    infoType: infoType || 'unknown',
    error: '',
  });

  if (infoType === 'unauthorized') {
    const authAppId = extractXmlTag(decryptedXml, 'AuthorizerAppid');
    if (authAppId) {
      await pool.query(
        `UPDATE wx_open_authorizers SET authorized = 0, updated_at = ? WHERE authorizer_appid = ?`,
        [now, authAppId],
      );
      liveSnapshotCache.delete(resolveGameKeyByWechatAppId(authAppId));
    }
    return { infoType, appId: authAppId };
  }

  if (infoType === 'authorized' || infoType === 'updateauthorized') {
    const authCode = extractXmlTag(decryptedXml, 'AuthorizationCode');
    const authAppId = extractXmlTag(decryptedXml, 'AuthorizerAppid');
    if (authCode) {
      await completeOpenPlatformAuthCode(authCode).catch(() => {
        // 授权回调偶发重放时忽略失败
      });
    }
    return { infoType, appId: authAppId };
  }

  return { infoType };
}

export async function parseOpenPlatformAppEventXml(params: {
  xml: string;
  msgSignature: string;
  timestamp: string;
  nonce: string;
}): Promise<{
  event: string;
  reason?: string;
  succTime?: number;
  failTime?: number;
  screenShot?: string;
}> {
  await refreshOpenPlatformRuntimeConfig();
  const { decryptedXml } = verifyAndDecryptWechatOpenXml(params);
  return {
    event: extractXmlTag(decryptedXml, 'Event'),
    reason: extractXmlTag(decryptedXml, 'Reason') || undefined,
    succTime: Number(extractXmlTag(decryptedXml, 'SuccTime') || 0) || undefined,
    failTime: Number(extractXmlTag(decryptedXml, 'FailTime') || 0) || undefined,
    screenShot: extractXmlTag(decryptedXml, 'ScreenShot') || undefined,
  };
}

export async function triggerWechatStartPushTicket(): Promise<{
  ok: boolean;
  wx_errcode?: number;
  wx_errmsg?: string;
  request_ip?: string;
  message: string;
}> {
  const cfg = await refreshOpenPlatformRuntimeConfig(true);
  if (!cfg.componentAppId || !cfg.componentSecret) {
    return {
      ok: false,
      message: '尚未配置第三方平台 Component AppID / AppSecret',
    };
  }
  const data = await fetchJson(`${WX_API}/cgi-bin/component/api_start_push_ticket`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      component_appid: cfg.componentAppId,
      component_secret: cfg.componentSecret,
    }),
  });
  const errcode = Number(data.errcode ?? -1);
  const errmsg = String(data.errmsg || '');
  const ipMatch = errmsg.match(/(\d{1,3}(?:\.\d{1,3}){3})/);
  const requestIp = ipMatch ? ipMatch[1] : '';

  if (errcode === 0) {
    return {
      ok: true,
      wx_errcode: 0,
      wx_errmsg: errmsg,
      message: '✅ 已通知微信服务器立即推送 component_verify_ticket！请等待 3~5 秒后点击「刷新状态」即可开始一键授权。',
    };
  }
  if (errcode === 61004 || errcode === 40164) {
    return {
      ok: false,
      wx_errcode: errcode,
      wx_errmsg: errmsg,
      request_ip: requestIp,
      message: requestIp
        ? `当前云托管出口 IP（${requestIp}）尚未加入微信开放平台「白名单 IP 地址列表」，请将其加入 open.weixin.qq.com 第三方平台开发资料后重试！`
        : `微信拦截 IP 白名单 (${errcode}): ${errmsg}`,
    };
  }
  return {
    ok: false,
    wx_errcode: errcode,
    wx_errmsg: errmsg,
    request_ip: requestIp,
    message: `微信 api_start_push_ticket 返回 (${errcode}): ${errmsg}`,
  };
}

export async function getComponentAccessToken(): Promise<string> {
  const cfg = await refreshOpenPlatformRuntimeConfig();
  if (!isOpenPlatformConfigured()) {
    throw new Error('尚未配置微信第三方平台环境变量（WECHAT_OPEN_COMPONENT_*）');
  }
  await ensureWechatOpenTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM wx_open_component_state WHERE component_appid = ? LIMIT 1`,
    [cfg.componentAppId],
  );
  const row = (rows as Array<Record<string, unknown>>)[0];
  const now = Date.now();
  const cachedToken = String(row?.component_access_token || '');
  const expiresAt = Number(row?.token_expires_at || 0);
  if (cachedToken && expiresAt - now > 180_000) {
    return cachedToken;
  }
  const ticket = String(row?.verify_ticket || '');
  if (!ticket) {
    throw new Error('尚未收到微信推送的 component_verify_ticket，请确认第三方平台回调地址已配置并等待最多 10 分钟');
  }
  const data = await fetchJson(`${WX_API}/cgi-bin/component/api_component_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      component_appid: cfg.componentAppId,
      component_appsecret: cfg.componentSecret,
      component_verify_ticket: ticket,
    }),
  });
  const token = String(data.component_access_token || '').trim();
  const expiresIn = Number(data.expires_in || 7200);
  if (!token) {
    throw new Error(`换取 component_access_token 失败: ${data.errcode} ${data.errmsg}`);
  }
  await pool.query(
    `UPDATE wx_open_component_state
        SET component_access_token = ?, token_expires_at = ?, updated_at = ?
      WHERE component_appid = ?`,
    [token, now + expiresIn * 1000, now, cfg.componentAppId],
  );
  return token;
}

const WECHAT_FUNCSCOPE_NAMES: Record<number, string> = {
  17: '账号管理权限',
  18: '开发管理与数据分析权限（提审/发布核心）',
  19: '客服消息管理权限',
  25: '开放平台账号管理权限',
  30: '小程序基本信息设置权限',
  31: '小程序认证权限',
  36: '微信卡路里权限',
  37: '附近地点权限',
  40: '小程序插件管理权限',
  41: '小程序搜索权限',
  45: '微信广告权限',
  48: '微信好物圈权限',
  49: '小程序成员/体验者管理权限',
  51: '小程序商品管理权限',
  52: '小程序直播权限',
  57: '小程序链接管理权限',
  65: '小程序数据分析权限',
  70: '标准版交易组件商品权限',
  71: '自定义版交易组件权限',
  85: '小程序推广员权限',
  88: '微信小游戏/虚拟支付权限',
  89: '小程序订阅消息权限',
  93: '小程序云开发权限',
  99: '小程序发货信息管理权限',
  102: '小程序隐私保护指引配置权限',
  104: '小程序备案权限',
  114: '小程序联盟权限',
  119: '小程序交易保障权限',
  121: '小游戏数据助手权限',
  122: '小游戏能力配置权限',
  135: '小程序体验版与代码保护权限',
};

function parseFuncInfoIds(raw: unknown): number[] {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    try {
      list = JSON.parse(raw);
    } catch {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  const ids = new Set<number>();
  for (const item of list) {
    if (typeof item === 'number' && Number.isFinite(item)) {
      ids.add(item);
      continue;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const cat = rec.funcscope_category as Record<string, unknown> | undefined;
      const id = Number(cat?.id ?? rec.id);
      if (Number.isInteger(id) && id > 0) ids.add(id);
    }
  }
  return Array.from(ids).sort((a, b) => a - b);
}

export function buildRawWechatAuthUrls(params: {
  componentAppId: string;
  preAuthCode: string;
  redirectUri?: string;
}): { raw_pc_auth_url: string; raw_mobile_auth_url: string } {
  const redirectUri = encodeURIComponent(params.redirectUri || `${PUBLIC_BASE}/api/wechat/open/auth-callback`);
  return {
    raw_pc_auth_url:
      `https://mp.weixin.qq.com/cgi-bin/componentloginpage?component_appid=${encodeURIComponent(params.componentAppId)}` +
      `&pre_auth_code=${encodeURIComponent(params.preAuthCode)}&redirect_uri=${redirectUri}&auth_type=2`,
    raw_mobile_auth_url:
      `https://open.weixin.qq.com/wxaopen/safe/bindcomponent?action=bindcomponent&no_scan=1` +
      `&component_appid=${encodeURIComponent(params.componentAppId)}&pre_auth_code=${encodeURIComponent(params.preAuthCode)}` +
      `&redirect_uri=${redirectUri}&auth_type=2#wechat_redirect`,
  };
}

export async function createOpenPlatformAuthUrl(customRedirectUri?: string): Promise<{
  pre_auth_code: string;
  pc_auth_url: string;
  mobile_auth_url: string;
  raw_pc_auth_url: string;
  raw_mobile_auth_url: string;
  expires_in: number;
}> {
  const cfg = await refreshOpenPlatformRuntimeConfig();
  const componentToken = await getComponentAccessToken();
  const data = await fetchJson(
    `${WX_API}/cgi-bin/component/api_create_preauthcode?component_access_token=${encodeURIComponent(componentToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ component_appid: cfg.componentAppId }),
    },
  );
  const preAuthCode = String(data.pre_auth_code || '').trim();
  if (!preAuthCode) {
    throw new Error(`生成预授权码失败: ${data.errcode} ${data.errmsg}`);
  }
  const { raw_pc_auth_url, raw_mobile_auth_url } = buildRawWechatAuthUrls({
    componentAppId: cfg.componentAppId,
    preAuthCode,
    redirectUri: customRedirectUri,
  });
  const redirectQuery = customRedirectUri ? `&redirect_uri=${encodeURIComponent(customRedirectUri)}` : '';
  // 微信要求授权发起页 Referer 必须属于「授权发起页域名（www.luckygua.cn）」，
  // 直接在地址栏粘贴 mp.weixin.qq.com/componentloginpage 会返回 ret=-14，因此统一经由本域名 go-auth 中转页跳转。
  const pc_auth_url = `${PUBLIC_BASE}/api/wechat/open/go-auth?mode=pc&code=${encodeURIComponent(preAuthCode)}${redirectQuery}`;
  const mobile_auth_url = `${PUBLIC_BASE}/api/wechat/open/go-auth?mode=mobile&code=${encodeURIComponent(preAuthCode)}${redirectQuery}`;
  return {
    pre_auth_code: preAuthCode,
    expires_in: Number(data.expires_in || 600),
    pc_auth_url,
    mobile_auth_url,
    raw_pc_auth_url,
    raw_mobile_auth_url,
  };
}

export async function completeOpenPlatformAuthCode(authCode: string): Promise<{
  authorizer_appid: string;
  game_key: string;
  nick_name: string;
}> {
  const cfg = getOpenPlatformConfig();
  const componentToken = await getComponentAccessToken();
  const data = await fetchJson(
    `${WX_API}/cgi-bin/component/api_query_auth?component_access_token=${encodeURIComponent(componentToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        component_appid: cfg.componentAppId,
        authorization_code: authCode,
      }),
    },
  );
  const info = data.authorization_info as Record<string, unknown> | undefined;
  const appId = String(info?.authorizer_appid || '').trim();
  const accessToken = String(info?.authorizer_access_token || '').trim();
  const refreshToken = String(info?.authorizer_refresh_token || '').trim();
  const expiresIn = Number(info?.expires_in || 7200);
  if (!appId || !accessToken || !refreshToken) {
    throw new Error(`换取授权方令牌失败: ${data.errcode} ${data.errmsg}`);
  }

  let nickName = '';
  let principalName = '';
  try {
    const detail = await fetchJson(
      `${WX_API}/cgi-bin/component/api_get_authorizer_info?component_access_token=${encodeURIComponent(componentToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component_appid: cfg.componentAppId,
          authorizer_appid: appId,
        }),
      },
    );
    const ai = detail.authorizer_info as Record<string, unknown> | undefined;
    nickName = String(ai?.nick_name || '');
    principalName = String(ai?.principal_name || '');
  } catch {
    // 非核心信息失败不影响授权落库
  }

  const gameKey = resolveGameKeyByWechatAppId(appId);
  const now = Date.now();
  await ensureWechatOpenTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO wx_open_authorizers (
       authorizer_appid, game_key, nick_name, principal_name,
       authorizer_access_token, token_expires_at, authorizer_refresh_token,
       func_info_json, authorized, authorized_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
     ON DUPLICATE KEY UPDATE
       game_key = VALUES(game_key),
       nick_name = IF(VALUES(nick_name) <> '', VALUES(nick_name), nick_name),
       principal_name = IF(VALUES(principal_name) <> '', VALUES(principal_name), principal_name),
       authorizer_access_token = VALUES(authorizer_access_token),
       token_expires_at = VALUES(token_expires_at),
       authorizer_refresh_token = VALUES(authorizer_refresh_token),
       func_info_json = VALUES(func_info_json),
       authorized = 1,
       updated_at = VALUES(updated_at)`,
    [
      appId,
      gameKey,
      nickName,
      principalName,
      accessToken,
      now + expiresIn * 1000,
      refreshToken,
      JSON.stringify(info?.func_info || []),
      now,
      now,
    ],
  );
  if (gameKey) liveSnapshotCache.delete(gameKey);
  return { authorizer_appid: appId, game_key: gameKey, nick_name: nickName };
}

export async function getAuthorizerAccessToken(appId: string): Promise<string | null> {
  await refreshOpenPlatformRuntimeConfig();
  if (!appId || !isOpenPlatformConfigured()) return null;
  await ensureWechatOpenTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM wx_open_authorizers WHERE authorizer_appid = ? AND authorized = 1 LIMIT 1`,
    [appId],
  );
  const row = (rows as Array<Record<string, unknown>>)[0];
  if (!row) return null;

  const now = Date.now();
  const cached = String(row.authorizer_access_token || '');
  const expiresAt = Number(row.token_expires_at || 0);
  if (cached && expiresAt - now > 180_000) {
    return cached;
  }

  const refreshToken = String(row.authorizer_refresh_token || '');
  if (!refreshToken) return null;
  const cfg = getOpenPlatformConfig();
  const componentToken = await getComponentAccessToken();
  const data = await fetchJson(
    `${WX_API}/cgi-bin/component/api_authorizer_token?component_access_token=${encodeURIComponent(componentToken)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        component_appid: cfg.componentAppId,
        authorizer_appid: appId,
        authorizer_refresh_token: refreshToken,
      }),
    },
  );
  const nextToken = String(data.authorizer_access_token || '').trim();
  const nextRefresh = String(data.authorizer_refresh_token || refreshToken).trim();
  const expiresIn = Number(data.expires_in || 7200);
  if (!nextToken) return null;
  await pool.query(
    `UPDATE wx_open_authorizers
        SET authorizer_access_token = ?, token_expires_at = ?, authorizer_refresh_token = ?, updated_at = ?
      WHERE authorizer_appid = ?`,
    [nextToken, now + expiresIn * 1000, nextRefresh, now, appId],
  );
  return nextToken;
}

export async function getOpenPlatformStatusSummary(): Promise<OpenPlatformStatusSummary> {
  const cfg = await refreshOpenPlatformRuntimeConfig();
  const configured = isOpenPlatformConfigured();
  let hasTicket = false;
  let ticketUpdatedAt: number | null = null;
  let lastCallbackAt: number | null = null;
  let lastCallbackInfoType = '';
  let lastCallbackError = '';
  let authorizedCount = 0;
  let authorizedGames: OpenPlatformAuthorizedGameItem[] = [];

  try {
    await ensureWechatOpenTables();
    const pool = await getMysqlPool();
    if (cfg.componentAppId) {
      const [cRows] = await pool.query(
        `SELECT verify_ticket, ticket_updated_at, last_callback_at, last_callback_info_type, last_callback_error
           FROM wx_open_component_state
          WHERE component_appid = ? LIMIT 1`,
        [cfg.componentAppId],
      );
      const first = (cRows as Array<Record<string, unknown>>)[0];
      if (first) {
        if (String(first.verify_ticket || '').trim()) {
          hasTicket = true;
          ticketUpdatedAt = first.ticket_updated_at != null ? Number(first.ticket_updated_at) : null;
        }
        lastCallbackAt = first.last_callback_at != null ? Number(first.last_callback_at) : null;
        lastCallbackInfoType = String(first.last_callback_info_type || '');
        lastCallbackError = String(first.last_callback_error || '');
      }
    }
    const [aRows] = await pool.query(
      `SELECT authorizer_appid, game_key, nick_name, func_info_json, authorized_at
         FROM wx_open_authorizers
        WHERE authorized = 1
        ORDER BY updated_at DESC`,
    );
    const list = aRows as Array<Record<string, unknown>>;
    authorizedCount = list.length;
    authorizedGames = list.map((row) => {
      const appId = String(row.authorizer_appid || '');
      const gk = String(row.game_key || '') || resolveGameKeyByWechatAppId(appId);
      const desc = gk ? getGameDescriptor(gk) : undefined;
      const funcIds = parseFuncInfoIds(row.func_info_json);
      return {
        authorizer_appid: appId,
        game_key: gk,
        display_name: desc?.displayName || String(row.nick_name || '') || appId,
        nick_name: String(row.nick_name || ''),
        authorized_at: Number(row.authorized_at || 0),
        func_ids: funcIds,
        has_release_scope_18: funcIds.includes(18),
      };
    });
  } catch {
    // 读状态失败时优雅降级
  }

  return {
    configured,
    component_app_id: cfg.componentAppId,
    has_secret: Boolean(cfg.componentSecret),
    token: cfg.token,
    encoding_aes_key: cfg.encodingAesKey,
    has_verify_ticket: hasTicket,
    ticket_updated_at: ticketUpdatedAt,
    last_callback_at: lastCallbackAt,
    last_callback_info_type: lastCallbackInfoType,
    last_callback_error: lastCallbackError,
    authorized_count: authorizedCount,
    total_wechat_games: ALL_GAMES.filter((g) => Boolean(g.wechatAppId)).length,
    authorized_games: authorizedGames,
    callback_url: `${PUBLIC_BASE}/api/wechat/open/callback`,
    event_url_template: `${PUBLIC_BASE}/api/wechat/open/events/$APPID$`,
    auth_redirect_url: `${PUBLIC_BASE}/api/wechat/open/auth-callback`,
  };
}

/**
 * 第三方平台全自动权限集与接口自测：
 * 1) 校验 component_access_token 与平台级开发管理能力（模板库 / 第三方服务器域名 / 授权页 Referer）；
 * 2) 调 api_get_authorizer_list 从微信拉取全部已授权小游戏并同步 func_info 权限集至本地库；
 * 3) 对每个已授权小游戏解析权限集（重点校验 ID 18 开发管理与数据分析权限）并实测 4 个只读发版接口（含 queryquota 月提审额度）。
 */
export async function runOpenPlatformPermissionSelfTest(): Promise<OpenPlatformSelfTestResult> {
  const cfg = await refreshOpenPlatformRuntimeConfig();
  const componentChecks: OpenPlatformProbeCheck[] = [];
  let componentName = '';
  let componentToken = '';

  try {
    componentToken = await getComponentAccessToken();
    componentChecks.push({
      key: 'component_access_token',
      label: '换取第三方平台令牌 (api_component_token)',
      ok: true,
      wx_errcode: 0,
      detail: 'Token 正常有效',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    componentChecks.push({
      key: 'component_access_token',
      label: '换取第三方平台令牌 (api_component_token)',
      ok: false,
      wx_errmsg: msg,
    });
    return {
      ok: false,
      tested_at: Date.now(),
      component_app_id: cfg.componentAppId,
      component_name: '',
      component_checks: componentChecks,
      synced_authorizer_count: 0,
      authorizers: [],
      summary: `无法换取第三方平台令牌：${msg}`,
    };
  }

  // 1. 探测平台级小程序代码模板库接口（验证第三方平台已具备小程序开发管理类能力）
  try {
    const tpl = await fetchJson(
      `${WX_API}/wxa/gettemplatelist?access_token=${encodeURIComponent(componentToken)}`,
    );
    const code = Number(tpl.errcode ?? 0);
    const list = Array.isArray(tpl.template_list) ? tpl.template_list : [];
    componentChecks.push({
      key: 'wxa_gettemplatelist',
      label: '小程序代码模板库 (/wxa/gettemplatelist)',
      ok: code === 0,
      wx_errcode: code,
      wx_errmsg: String(tpl.errmsg || ''),
      detail: code === 0 ? `接口放行，当前模板数 ${list.length}` : undefined,
    });
  } catch (err) {
    componentChecks.push({
      key: 'wxa_gettemplatelist',
      label: '小程序代码模板库 (/wxa/gettemplatelist)',
      ok: false,
      wx_errmsg: err instanceof Error ? err.message : String(err),
    });
  }

  // 2. 探测平台级草稿箱接口
  try {
    const draft = await fetchJson(
      `${WX_API}/wxa/gettemplatedraftlist?access_token=${encodeURIComponent(componentToken)}`,
    );
    const code = Number(draft.errcode ?? 0);
    const list = Array.isArray(draft.draft_list) ? draft.draft_list : [];
    componentChecks.push({
      key: 'wxa_gettemplatedraftlist',
      label: '小程序代码草稿箱 (/wxa/gettemplatedraftlist)',
      ok: code === 0,
      wx_errcode: code,
      wx_errmsg: String(draft.errmsg || ''),
      detail: code === 0 ? `接口放行，当前草稿数 ${list.length}` : undefined,
    });
  } catch (err) {
    componentChecks.push({
      key: 'wxa_gettemplatedraftlist',
      label: '小程序代码草稿箱 (/wxa/gettemplatedraftlist)',
      ok: false,
      wx_errmsg: err instanceof Error ? err.message : String(err),
    });
  }

  // 3. 探测第三方平台服务器域名配置接口（小程序开发类专属接口）
  try {
    const dom = await fetchJson(
      `${WX_API}/cgi-bin/component/modify_wxa_server_domain?access_token=${encodeURIComponent(componentToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'get' }),
      },
    );
    const code = Number(dom.errcode ?? 0);
    componentChecks.push({
      key: 'modify_wxa_server_domain',
      label: '第三方平台服务器域名查询 (modify_wxa_server_domain)',
      ok: code === 0,
      wx_errcode: code,
      wx_errmsg: String(dom.errmsg || ''),
      detail:
        code === 0
          ? `接口放行（已发布域名 ${Array.isArray(dom.published_wxa_server_domain) ? dom.published_wxa_server_domain.length : 0} 个）`
          : undefined,
    });
  } catch (err) {
    componentChecks.push({
      key: 'modify_wxa_server_domain',
      label: '第三方平台服务器域名查询 (modify_wxa_server_domain)',
      ok: false,
      wx_errmsg: err instanceof Error ? err.message : String(err),
    });
  }

  // 4. 探测预授权码与授权页 Referer 域名校验
  try {
    const authData = await createOpenPlatformAuthUrl();
    const pageRes = await fetch(authData.raw_pc_auth_url, {
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
        referer: `${PUBLIC_BASE}/api/wechat/open/go-auth`,
      },
    });
    const html = await pageRes.text();
    const retVal = html.match(/\bret\s*:\s*"([^"]*)"/)?.[1] ?? '';
    const nameVal = html.match(/\bname\s*:\s*"([^"]*)"/)?.[1] ?? '';
    componentName = nameVal;
    const ok = pageRes.status === 200 && retVal === '0';
    componentChecks.push({
      key: 'oauth_page_referer',
      label: '预授权码与授权页域名校验 (componentloginpage)',
      ok,
      wx_errcode: retVal ? Number(retVal) : undefined,
      detail: ok
        ? `ret=0 正常（平台名称：${nameVal || cfg.componentAppId}，已启用 go-auth Referer 护航）`
        : `HTTP ${pageRes.status}, ret=${retVal || 'unknown'}`,
    });
  } catch (err) {
    componentChecks.push({
      key: 'oauth_page_referer',
      label: '预授权码与授权页域名校验 (componentloginpage)',
      ok: false,
      wx_errmsg: err instanceof Error ? err.message : String(err),
    });
  }

  // 5. 从微信服务器拉取全部已授权账号列表并同步入库
  await ensureWechatOpenTables();
  const pool = await getMysqlPool();
  const discoveredAppIds = new Set<string>();
  let totalFromWechat = 0;

  try {
    const listRes = await fetchJson(
      `${WX_API}/cgi-bin/component/api_get_authorizer_list?component_access_token=${encodeURIComponent(componentToken)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          component_appid: cfg.componentAppId,
          offset: 0,
          count: 100,
        }),
      },
    );
    const code = Number(listRes.errcode ?? 0);
    const list = Array.isArray(listRes.list) ? (listRes.list as Array<Record<string, unknown>>) : [];
    totalFromWechat = Number(listRes.total_count ?? list.length);
    componentChecks.push({
      key: 'api_get_authorizer_list',
      label: '拉取微信已授权账号列表 (api_get_authorizer_list)',
      ok: code === 0,
      wx_errcode: code,
      wx_errmsg: String(listRes.errmsg || ''),
      detail: code === 0 ? `微信侧已授权账号数：${totalFromWechat}` : undefined,
    });

    const now = Date.now();
    for (const item of list) {
      const appId = String(item.authorizer_appid || '').trim();
      const refreshToken = String(item.refresh_token || '').trim();
      const authTimeSec = Number(item.auth_time || 0);
      if (!appId) continue;
      discoveredAppIds.add(appId);
      const gk = resolveGameKeyByWechatAppId(appId);

      let nickName = '';
      let principalName = '';
      let funcInfo: unknown[] = [];
      try {
        const detail = await fetchJson(
          `${WX_API}/cgi-bin/component/api_get_authorizer_info?component_access_token=${encodeURIComponent(componentToken)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              component_appid: cfg.componentAppId,
              authorizer_appid: appId,
            }),
          },
        );
        const ai = detail.authorizer_info as Record<string, unknown> | undefined;
        const authInfo = detail.authorization_info as Record<string, unknown> | undefined;
        nickName = String(ai?.nick_name || '');
        principalName = String(ai?.principal_name || '');
        if (Array.isArray(authInfo?.func_info)) funcInfo = authInfo.func_info;
      } catch {
        // 单个详情失败不阻断其它账号同步
      }

      await pool.query(
        `INSERT INTO wx_open_authorizers (
           authorizer_appid, game_key, nick_name, principal_name,
           authorizer_refresh_token, func_info_json, authorized, authorized_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
         ON DUPLICATE KEY UPDATE
           game_key = IF(VALUES(game_key) <> '', VALUES(game_key), game_key),
           nick_name = IF(VALUES(nick_name) <> '', VALUES(nick_name), nick_name),
           principal_name = IF(VALUES(principal_name) <> '', VALUES(principal_name), principal_name),
           authorizer_refresh_token = IF(VALUES(authorizer_refresh_token) <> '', VALUES(authorizer_refresh_token), authorizer_refresh_token),
           func_info_json = IF(VALUES(func_info_json) <> '[]', VALUES(func_info_json), func_info_json),
           authorized = 1,
           updated_at = VALUES(updated_at)`,
        [
          appId,
          gk,
          nickName,
          principalName,
          refreshToken,
          JSON.stringify(funcInfo),
          authTimeSec > 0 ? authTimeSec * 1000 : now,
          now,
        ],
      );
      if (gk) liveSnapshotCache.delete(gk);
    }
  } catch (err) {
    componentChecks.push({
      key: 'api_get_authorizer_list',
      label: '拉取微信已授权账号列表 (api_get_authorizer_list)',
      ok: false,
      wx_errmsg: err instanceof Error ? err.message : String(err),
    });
  }

  // 6. 逐个实测已授权账号的 func_info 权限集 + 4 个只读发版 API（重点验权限集 ID 18）
  const [aRows] = await pool.query(
    `SELECT authorizer_appid, game_key, nick_name, principal_name, func_info_json
       FROM wx_open_authorizers
      WHERE authorized = 1
      ORDER BY updated_at DESC`,
  );
  const authorizers: OpenPlatformAuthorizerSelfTest[] = [];

  for (const row of aRows as Array<Record<string, unknown>>) {
    const appId = String(row.authorizer_appid || '').trim();
    if (!appId) continue;
    const gk = String(row.game_key || '') || resolveGameKeyByWechatAppId(appId);
    const desc = gk ? getGameDescriptor(gk) : undefined;
    const funcIds = parseFuncInfoIds(row.func_info_json);
    const funcScopes = funcIds.map((id) => ({
      id,
      name: WECHAT_FUNCSCOPE_NAMES[id] || `权限集 #${id}`,
    }));
    const hasReleaseScope18 = funcIds.includes(18);
    const apiChecks: OpenPlatformProbeCheck[] = [];
    let quota: OpenPlatformAuthorizerSelfTest['quota'] = null;

    const authToken = await getAuthorizerAccessToken(appId).catch(() => null);
    if (!authToken) {
      apiChecks.push({
        key: 'authorizer_access_token',
        label: '刷新授权方令牌 (api_authorizer_token)',
        ok: false,
        wx_errmsg: '未能换取 authorizer_access_token',
      });
    } else {
      // 6a. /wxa/getversioninfo
      try {
        const v = await fetchJson(`${WX_API}/wxa/getversioninfo?access_token=${encodeURIComponent(authToken)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        const code = Number(v.errcode ?? 0);
        const rel = v.release_info as Record<string, unknown> | undefined;
        const exp = v.exp_info as Record<string, unknown> | undefined;
        apiChecks.push({
          key: 'wxa_getversioninfo',
          label: '查询线上/体验版本 (/wxa/getversioninfo)',
          ok: code === 0,
          wx_errcode: code,
          wx_errmsg: String(v.errmsg || ''),
          detail:
            code === 0
              ? `线上=${String(rel?.release_version || '无')} / 体验=${String(exp?.exp_version || '无')}`
              : undefined,
        });
      } catch (err) {
        apiChecks.push({
          key: 'wxa_getversioninfo',
          label: '查询线上/体验版本 (/wxa/getversioninfo)',
          ok: false,
          wx_errmsg: err instanceof Error ? err.message : String(err),
        });
      }

      // 6b. /wxa/get_latest_auditstatus
      try {
        const a = await fetchJson(
          `${WX_API}/wxa/get_latest_auditstatus?access_token=${encodeURIComponent(authToken)}`,
        );
        const code = Number(a.errcode ?? 0);
        // 85058 = 从未提审过，说明接口权限本身已放行！
        const permOk = code === 0 || code === 85058;
        apiChecks.push({
          key: 'wxa_get_latest_auditstatus',
          label: '查询最新审核状态 (/wxa/get_latest_auditstatus)',
          ok: permOk,
          wx_errcode: code,
          wx_errmsg: String(a.errmsg || ''),
          detail:
            code === 0
              ? `状态=${mapAuditStatusLabel(Number(a.status))} (auditid=${String(a.auditid || '')})`
              : code === 85058
                ? '权限正常（该游戏尚无提审记录）'
                : undefined,
        });
      } catch (err) {
        apiChecks.push({
          key: 'wxa_get_latest_auditstatus',
          label: '查询最新审核状态 (/wxa/get_latest_auditstatus)',
          ok: false,
          wx_errmsg: err instanceof Error ? err.message : String(err),
        });
      }

      // 6c. /wxa/queryquota (直接验证提审月度配额与权限集 ID 18)
      try {
        const q = await fetchJson(`${WX_API}/wxa/queryquota?access_token=${encodeURIComponent(authToken)}`);
        const code = Number(q.errcode ?? 0);
        if (code === 0) {
          quota = {
            rest: Number(q.rest ?? 0),
            limit: Number(q.limit ?? 0),
            speedup_rest: Number(q.speedup_rest ?? 0),
            speedup_limit: Number(q.speedup_limit ?? 0),
          };
        }
        apiChecks.push({
          key: 'wxa_queryquota',
          label: '查询提审配额 (/wxa/queryquota · 权限集 ID 18)',
          ok: code === 0,
          wx_errcode: code,
          wx_errmsg: String(q.errmsg || ''),
          detail:
            code === 0 && quota
              ? `本月提审剩余 ${quota.rest}/${quota.limit} 次，加急剩余 ${quota.speedup_rest}/${quota.speedup_limit} 次`
              : undefined,
        });
      } catch (err) {
        apiChecks.push({
          key: 'wxa_queryquota',
          label: '查询提审配额 (/wxa/queryquota · 权限集 ID 18)',
          ok: false,
          wx_errmsg: err instanceof Error ? err.message : String(err),
        });
      }

      // 6d. /wxa/getgrayreleaseplan
      try {
        const g = await fetchJson(`${WX_API}/wxa/getgrayreleaseplan?access_token=${encodeURIComponent(authToken)}`);
        const code = Number(g.errcode ?? 0);
        apiChecks.push({
          key: 'wxa_getgrayreleaseplan',
          label: '查询灰度发布计划 (/wxa/getgrayreleaseplan)',
          ok: code === 0,
          wx_errcode: code,
          wx_errmsg: String(g.errmsg || ''),
          detail: code === 0 ? '灰度发布查询权限正常' : undefined,
        });
      } catch (err) {
        apiChecks.push({
          key: 'wxa_getgrayreleaseplan',
          label: '查询灰度发布计划 (/wxa/getgrayreleaseplan)',
          ok: false,
          wx_errmsg: err instanceof Error ? err.message : String(err),
        });
      }
    }

    const allReleaseApisOk = hasReleaseScope18 && apiChecks.length > 0 && apiChecks.every((c) => c.ok);
    authorizers.push({
      authorizer_appid: appId,
      game_key: gk,
      display_name: desc?.displayName || String(row.nick_name || '') || appId,
      nick_name: String(row.nick_name || ''),
      principal_name: String(row.principal_name || ''),
      func_ids: funcIds,
      func_scopes: funcScopes,
      has_release_scope_18: hasReleaseScope18,
      quota,
      api_checks: apiChecks,
      all_release_apis_ok: allReleaseApisOk,
    });
  }

  const allComponentOk = componentChecks.every((c) => c.ok);
  let summary = '';
  if (authorizers.length === 0) {
    summary = allComponentOk
      ? '平台级小程序开发能力接口已全部放行（模板库/草稿箱/域名/预授权/授权页均正常），微信侧当前已授权小游戏为 0 款；任意扫码授权 1 款测试小游戏后，本接口会自动实测权限集 ID 18 及提审额度。'
      : '部分平台级接口校验未通过，请查看下方单项错误码。';
  } else {
    const readyCount = authorizers.filter((a) => a.all_release_apis_ok).length;
    summary = `已自动同步并实测 ${authorizers.length} 款已授权小游戏：${readyCount}/${authorizers.length} 款已拥有权限集 ID 18（开发管理与数据分析权限）且 4 项发版接口全部放行。`;
  }

  return {
    ok: allComponentOk && (authorizers.length === 0 || authorizers.every((a) => a.all_release_apis_ok)),
    tested_at: Date.now(),
    component_app_id: cfg.componentAppId,
    component_name: componentName,
    component_checks: componentChecks,
    synced_authorizer_count: Math.max(totalFromWechat, discoveredAppIds.size, authorizers.length),
    authorizers,
    summary,
  };
}

// ============================================================================
// 统一小游戏版本查询与操作（自动选择第三方授权令牌或稳定直连令牌）
// ============================================================================

async function resolveBestTokenForGame(gameKey: string): Promise<{
  token: string;
  mode: 'third_party' | 'direct_appsecret';
  appId: string;
} | null> {
  const cred = resolveWechatGameCredential(gameKey);
  if (!cred || !cred.appId) return null;
  const tpToken = await getAuthorizerAccessToken(cred.appId).catch(() => null);
  if (tpToken) {
    return { token: tpToken, mode: 'third_party', appId: cred.appId };
  }
  if (cred.appSecret) {
    const stable = await getWechatStableToken(cred.appId, cred.appSecret);
    return { token: stable, mode: 'direct_appsecret', appId: cred.appId };
  }
  return null;
}

function mapAuditStatusLabel(status: number): string {
  switch (status) {
    case 0:
      return '审核通过';
    case 1:
      return '审核被拒绝';
    case 2:
      return '审核中';
    case 3:
      return '已撤回';
    case 4:
      return '审核延后';
    default:
      return `状态 ${status}`;
  }
}

export function invalidateWechatLiveCache(gameKey?: string): void {
  if (gameKey) {
    liveSnapshotCache.delete(resolveCanonicalGameKey(gameKey));
  } else {
    liveSnapshotCache.clear();
  }
}

/**
 * 实时拉取单款小游戏的微信端版本快照（线上历史版本、当前灰度、体验人数、审核状态、主体名称）。
 * 默认缓存 3 分钟，传 forceRefresh=true 时立刻向微信服务器刷新。
 */
export async function fetchWechatLiveVersionSnapshot(
  gameKeyInput: string,
  opts?: { forceRefresh?: boolean },
): Promise<WechatLiveVersionSnapshot> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cached = liveSnapshotCache.get(gameKey);
  if (!opts?.forceRefresh && cached && cached.expiresAt > Date.now()) {
    return cached.snapshot;
  }

  const cred = resolveWechatGameCredential(gameKey);
  const now = Date.now();
  const base: WechatLiveVersionSnapshot = {
    configured: Boolean(cred && cred.appId && cred.appSecret),
    app_id: cred?.appId || '',
    third_party_authorized: false,
    auth_mode: cred?.appId && cred?.appSecret ? 'direct_appsecret' : 'unconfigured',
    online_version: '',
    online_desc: '',
    online_commit_time: null,
    last_rollback_version: '',
    last_rollback_desc: '',
    last_rollback_commit_time: null,
    exp_version: '',
    exp_desc: '',
    exp_commit_time: null,
    history_versions: [],
    gray_plan: null,
    experiencer_count: null,
    audit_status: null,
    account_name: '',
    principal_name: '',
    synced_at: now,
    sync_error: '',
  };

  let auth: { token: string; mode: 'third_party' | 'direct_appsecret'; appId: string } | null = null;
  try {
    auth = await resolveBestTokenForGame(gameKey);
  } catch (err) {
    base.sync_error = err instanceof Error ? err.message : String(err);
    liveSnapshotCache.set(gameKey, { snapshot: base, expiresAt: now + 60_000 });
    return base;
  }

  if (!auth) {
    base.sync_error = '未在 WECHAT_PUBLISHER_GAME_MAPPINGS_JSON 中配置该游戏 AppID/AppSecret';
    return base;
  }

  base.configured = true;
  base.app_id = auth.appId;
  base.third_party_authorized = auth.mode === 'third_party';
  base.auth_mode = auth.mode;
  const tok = encodeURIComponent(auth.token);

  const emptyObj = (): Record<string, unknown> => ({});
  const [histRes, grayRes, expRes, basicRes, verRes, auditRes] = await Promise.all([
    fetchJson(`${WX_API}/wxa/revertcoderelease?action=get_history_version&access_token=${tok}`).catch(emptyObj),
    fetchJson(`${WX_API}/wxa/getgrayreleaseplan?access_token=${tok}`).catch(emptyObj),
    fetchJson(`${WX_API}/wxa/memberauth?access_token=${tok}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get_experiencer' }),
    }).catch(emptyObj),
    fetchJson(`${WX_API}/cgi-bin/account/getaccountbasicinfo?access_token=${tok}`).catch(emptyObj),
    auth.mode === 'third_party'
      ? fetchJson(`${WX_API}/wxa/getversioninfo?access_token=${tok}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        }).catch(emptyObj)
      : Promise.resolve(emptyObj()),
    auth.mode === 'third_party'
      ? fetchJson(`${WX_API}/wxa/get_latest_auditstatus?access_token=${tok}`).catch(emptyObj)
      : Promise.resolve(emptyObj()),
  ]);

  if (Number(histRes.errcode ?? -1) === 0 && Array.isArray(histRes.version_list)) {
    const list: WechatHistoryVersionItem[] = (histRes.version_list as Array<Record<string, unknown>>)
      .map((item) => ({
        app_version: Number(item.app_version || 0),
        user_version: String(item.user_version || '').trim(),
        user_desc: String(item.user_desc || '').trim(),
        commit_time: Number(item.commit_time || 0) * 1000,
      }))
      .sort((a, b) => b.commit_time - a.commit_time);
    base.history_versions = list;
    // 注意：微信 get_history_version 只返回「可回滚的历史版本（上一版 N-1 及更早）」，不含当前线上最新版！
    // 绝不把 history_versions[0] 冒充为 online_version；真实当前线上版只由 getversioninfo.release_info 提供。
    if (list.length > 0) {
      base.last_rollback_version = list[0].user_version;
      base.last_rollback_desc = list[0].user_desc;
      base.last_rollback_commit_time = list[0].commit_time || null;
    }
  }

  if (Number(grayRes.errcode ?? -1) === 0 && grayRes.gray_release_plan && typeof grayRes.gray_release_plan === 'object') {
    const gp = grayRes.gray_release_plan as Record<string, unknown>;
    base.gray_plan = {
      status: Number(gp.status || 0),
      gray_percentage: Number(gp.gray_percentage || 0),
      support_debuger_first: Boolean(gp.support_debuger_first),
      support_experiencer_first: Boolean(gp.support_experiencer_first),
    };
  }

  if (Number(expRes.errcode ?? -1) === 0 && Array.isArray(expRes.members)) {
    base.experiencer_count = expRes.members.length;
  }

  if (Number(basicRes.errcode ?? -1) === 0) {
    base.account_name = String(basicRes.nickname || '');
    base.principal_name = String(basicRes.principal_name || '');
  }

  if (auth.mode === 'third_party') {
    if (Number(verRes.errcode ?? -1) === 0) {
      const exp = verRes.exp_info as Record<string, unknown> | undefined;
      const rel = verRes.release_info as Record<string, unknown> | undefined;
      if (exp && String(exp.exp_version || '').trim()) {
        base.exp_version = String(exp.exp_version || '').trim();
        base.exp_desc = String(exp.exp_desc || '').trim();
        base.exp_commit_time = Number(exp.exp_time || 0) * 1000 || null;
      }
      if (rel && String(rel.release_version || '').trim()) {
        base.online_version = String(rel.release_version || '').trim();
        base.online_desc = String(rel.release_desc || '').trim();
        base.online_commit_time = Number(rel.release_time || 0) * 1000 || base.online_commit_time;
      }
    }
    if (Number(auditRes.errcode ?? -1) === 0 && auditRes.auditid != null) {
      const st = Number(auditRes.status ?? -1);
      base.audit_status = {
        audit_id: String(auditRes.auditid),
        status: st,
        status_label: mapAuditStatusLabel(st),
        reason: String(auditRes.reason || ''),
        submit_audit_time: Number(auditRes.submit_audit_time || 0) * 1000 || undefined,
      };
    }
  }

  liveSnapshotCache.set(gameKey, { snapshot: base, expiresAt: now + 3 * 60_000 });
  return base;
}

/**
 * 实时拉取体验版 / 正式版微信太阳码（直接工作于全部 14 款已配置 AppSecret 的游戏）。
 */
export async function fetchMiniGameQrCodeBuffer(
  gameKeyInput: string,
  envVersion: 'trial' | 'release',
): Promise<{ buffer: Buffer; contentType: string }> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cacheKey = `${gameKey}:${envVersion}`;
  const cached = qrCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { buffer: cached.buffer, contentType: cached.contentType };
  }

  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    throw new Error(`游戏 ${gameKey} 尚未配置微信 AppID/AppSecret，无法生成体验码`);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetch(
      `${WX_API}/wxa/getwxacodeunlimit?access_token=${encodeURIComponent(auth.token)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scene: `v=${envVersion}`,
          env_version: envVersion,
          check_path: false,
          width: 430,
        }),
        signal: controller.signal,
      },
    );
    const contentType = res.headers.get('content-type') || 'image/jpeg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (contentType.includes('application/json') || contentType.includes('text/plain')) {
      let msg = buf.toString('utf8');
      try {
        const j = JSON.parse(msg) as { errcode?: number; errmsg?: string };
        msg = `${j.errcode}: ${j.errmsg}`;
      } catch {
        // keep text
      }
      throw new Error(`微信太阳码生成失败 (${envVersion}): ${msg}`);
    }
    qrCache.set(cacheKey, {
      buffer: buf,
      contentType,
      expiresAt: Date.now() + 15 * 60_000,
    });
    return { buffer: buf, contentType };
  } finally {
    clearTimeout(timeout);
  }
}

function describeWechatAuditError(errcode: number, fallback: string): string {
  switch (errcode) {
    case 85009:
      return '已有正在审核的版本，请先在下方点击「撤回审核」或等待当前审核完成';
    case 85008:
      return '小游戏服务类目尚未配置或审核未通过，请先在微信 MP 后台补齐类目';
    case 85012:
      return '无效的审核版本号，请确认已上传最新体验/开发版本';
    case 85085:
      return '当前微信提审排队限流，请 1 分钟后重试';
    case 86002:
      return '小游戏尚未设置昵称/头像/简介或未完成前置代码提交';
    case 48001:
      return '第三方平台缺少「开发管理与数据分析(权限集 18)」授权，请在 open.weixin.qq.com 勾选后重新扫码授权';
    case 61004:
      return `服务器出口 IP 未加入开放平台白名单：${fallback}`;
    case 61007:
      return '当前接口权限未授权给该第三方平台，请重新扫码勾选「开发管理」权限集';
    default:
      return fallback || `微信错误 ${errcode}`;
  }
}

/**
 * 提交微信代码审核（需第三方平台授权；未授权时如实返回 guided_only，不伪造成功）。
 */
export async function callWechatSubmitAudit(
  gameKeyInput: string,
  versionDesc: string,
  feedbackInfo?: string,
): Promise<WxApiCallOutcome<{ auditid?: string }>> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '未配置该游戏微信凭证' };
  }
  if (auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: '微信 /wxa/submit_audit 接口仅允许微信开放平台「第三方平台」授权令牌调用，当前为普通 AppSecret 直连模式',
    };
  }
  const payload: Record<string, unknown> = { version_desc: versionDesc.slice(0, 120) };
  if (feedbackInfo && feedbackInfo.trim()) {
    payload.feedback_info = feedbackInfo.trim().slice(0, 200);
  }
  const data = await fetchJson(`${WX_API}/wxa/submit_audit?access_token=${encodeURIComponent(auth.token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) {
    invalidateWechatLiveCache(gameKey);
    return {
      ok: true,
      executed_via: 'third_party',
      wx_errcode: 0,
      data: { auditid: data.auditid != null ? String(data.auditid) : undefined },
    };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: describeWechatAuditError(errcode, String(data.errmsg || '提审失败')),
  };
}

/**
 * 撤回微信审核中版本（需第三方平台授权）。
 */
export async function callWechatUndoAudit(gameKeyInput: string): Promise<WxApiCallOutcome> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth || auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: '撤回微信审核需先完成第三方平台授权',
    };
  }
  const data = await fetchJson(`${WX_API}/wxa/undocodeaudit?access_token=${encodeURIComponent(auth.token)}`);
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) invalidateWechatLiveCache(gameKey);
  return {
    ok: errcode === 0,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: String(data.errmsg || ''),
  };
}


/**
 * 全量发布已审核通过的小游戏版本到外网（/wxa/release）。
 */
export async function callWechatReleaseOnline(gameKeyInput: string): Promise<WxApiCallOutcome> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '未配置该游戏微信凭证' };
  }
  if (auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: '微信 /wxa/release 接口仅允许第三方平台授权令牌调用；完成第三方平台一键授权后即可零跳转直发外网',
    };
  }
  const data = await fetchJson(`${WX_API}/wxa/release?access_token=${encodeURIComponent(auth.token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) invalidateWechatLiveCache(gameKey);
  return {
    ok: errcode === 0,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: String(data.errmsg || ''),
  };
}


/**
 * 分阶段灰度发布到外网（/wxa/grayrelease）。
 */
export async function callWechatGrayRelease(
  gameKeyInput: string,
  grayPercentage: number,
  opts?: { supportDebugerFirst?: boolean; supportExperiencerFirst?: boolean },
): Promise<WxApiCallOutcome> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth || auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: '微信 /wxa/grayrelease 接口需第三方平台授权；已为您同步生效小游戏端自主灰度分桶控制',
    };
  }
  const pct = Math.max(1, Math.min(99, Math.round(grayPercentage)));
  const data = await fetchJson(`${WX_API}/wxa/grayrelease?access_token=${encodeURIComponent(auth.token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      gray_percentage: pct,
      support_debuger_first: opts?.supportDebugerFirst ?? true,
      support_experiencer_first: opts?.supportExperiencerFirst ?? true,
    }),
  });
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) invalidateWechatLiveCache(gameKey);
  return {
    ok: errcode === 0,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: String(data.errmsg || ''),
  };
}


/**
 * 回滚微信线上版本到上一版或指定历史 app_version（/wxa/revertcoderelease）。
 */
export async function callWechatRevertRelease(
  gameKeyInput: string,
  appVersion?: number | null,
): Promise<WxApiCallOutcome> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '未配置该游戏微信凭证' };
  }
  if (auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: '微信线上包自动回滚需第三方平台授权；您仍可立即通过下方「外网维护熔断 / 最低版本闸门」10 秒止损',
    };
  }
  const qs = appVersion ? `&app_version=${encodeURIComponent(String(appVersion))}` : '';
  const data = await fetchJson(`${WX_API}/wxa/revertcoderelease?access_token=${encodeURIComponent(auth.token)}${qs}`);
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) invalidateWechatLiveCache(gameKey);
  return {
    ok: errcode === 0,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: String(data.errmsg || ''),
  };
}

function describeTesterErrcode(errcode: number, fallback: string): string {
  switch (errcode) {
    case 0:
      return '绑定成功';
    case 85001:
      return '微信号不存在或对方关闭了「通过微信号搜索」';
    case 85002:
      return '该小游戏体验成员数量已达微信上限';
    case 85003:
      return '该微信号绑定的体验小程序数量已达上限';
    case 85004:
      return '该微信号已是该小游戏体验成员';
    case 48001:
    case 86000:
      return '需完成第三方平台授权后自动同步';
    default:
      return fallback || `微信错误 ${errcode}`;
  }
}

/**
 * 绑定微信小游戏体验成员（/wxa/bind_tester，需第三方平台权限集 18）。
 * 错误码 85004（已是体验者）视为幂等成功。
 */
export async function callWechatBindTester(
  gameKeyInput: string,
  wechatId: string,
): Promise<WxApiCallOutcome<{ userstr?: string; alreadyBound?: boolean }>> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cleanId = String(wechatId || '').trim();
  if (!cleanId) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '微信号不能为空' };
  }
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '未配置该游戏微信凭证' };
  }
  if (auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: describeTesterErrcode(86000, ''),
    };
  }
  const data = await fetchJson(`${WX_API}/wxa/bind_tester?access_token=${encodeURIComponent(auth.token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wechatid: cleanId }),
  });
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0 || errcode === 85004) {
    invalidateWechatLiveCache(gameKey);
    return {
      ok: true,
      executed_via: 'third_party',
      wx_errcode: errcode,
      wx_errmsg: describeTesterErrcode(errcode, String(data.errmsg || '')),
      data: {
        userstr: typeof data.userstr === 'string' ? data.userstr.trim() : '',
        alreadyBound: errcode === 85004,
      },
    };
  }
  return {
    ok: false,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: describeTesterErrcode(errcode, String(data.errmsg || '')),
  };
}

/**
 * 解除绑定微信小游戏体验成员（/wxa/unbind_tester，需第三方平台权限集 18）。
 * 优先使用微信返回的 userstr，缺省则回退 wechatid。
 */
export async function callWechatUnbindTester(
  gameKeyInput: string,
  params: { wechatId?: string; userstr?: string },
): Promise<WxApiCallOutcome> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const auth = await resolveBestTokenForGame(gameKey);
  if (!auth) {
    return { ok: false, executed_via: 'guided_only', wx_errmsg: '未配置该游戏微信凭证' };
  }
  if (auth.mode !== 'third_party') {
    return {
      ok: false,
      executed_via: 'guided_only',
      wx_errcode: 86000,
      wx_errmsg: describeTesterErrcode(86000, ''),
    };
  }
  const body = params.userstr
    ? { userstr: String(params.userstr).trim() }
    : { wechatid: String(params.wechatId || '').trim() };
  const data = await fetchJson(`${WX_API}/wxa/unbind_tester?access_token=${encodeURIComponent(auth.token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const errcode = Number(data.errcode ?? -1);
  if (errcode === 0) invalidateWechatLiveCache(gameKey);
  return {
    ok: errcode === 0,
    executed_via: 'third_party',
    wx_errcode: errcode,
    wx_errmsg: errcode === 0 ? '已移出体验成员' : describeTesterErrcode(errcode, String(data.errmsg || '')),
  };
}
