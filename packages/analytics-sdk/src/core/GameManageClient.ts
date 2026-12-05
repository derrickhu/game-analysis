import type { PlatformName, TransportAdapter } from '../adapters/types';

/** 工作室标准微信 request 合法域名（全游戏统一白名单，主路径优先） */
export const DEFAULT_GAME_MANAGE_BASE_URL =
  'https://rosa-env-d7grf78r5dbd37323.service.tcloudbase.com/game-analysis';

/** CloudBase 默认 HTTP 域名兜底：仅当主域名被域名校验拦截或底层不可达（statusCode === 0）时回退 */
export const FALLBACK_GAME_MANAGE_BASE_URL =
  'https://rosa-env-d7grf78r5dbd37323-1414200063.ap-shanghai.app.tcloudbase.com/game-analysis';

export interface ManageDeviceSummary {
  brand?: string;
  model?: string;
  system?: string;
}

export interface ManageIdentitySummary {
  user_id: string;
  open_id: string;
  union_id: string;
  player_code: string;
  union_ready: boolean;
}

export interface ManageGmState {
  enabled: boolean;
  scope: 'game' | 'global' | 'none';
  matched_by: 'unionid' | 'openid' | 'none';
  role: 'admin' | 'tester' | 'none';
  permissions: string[];
  label: string;
  expires_at: number | null;
}

export interface ManageConfigReply {
  ok: boolean;
  schema_version?: number;
  game_key?: string;
  platform?: string;
  server_time?: number;
  ttl_sec?: number;
  identity?: ManageIdentitySummary;
  gm?: ManageGmState;
  features?: Record<string, boolean | number | string>;
  error?: string;
}

export interface ManageClaimCodeReply {
  ok: boolean;
  claim_code?: string;
  expires_at?: number;
  expires_in_sec?: number;
  identity?: ManageIdentitySummary;
  error?: string;
}

export interface ManageFetchConfigOptions {
  baseUrl?: string;
  gameKey: string;
  platform: PlatformName;
  userId?: string;
  openId?: string;
  unionId?: string;
  playerCode?: string;
  appVersion?: string;
  device?: ManageDeviceSummary;
  timeoutMs?: number;
  transport: TransportAdapter;
}

export interface ManageClaimCodeOptions {
  baseUrl?: string;
  gameKey: string;
  platform: PlatformName;
  userId?: string;
  openId?: string;
  unionId?: string;
  playerCode?: string;
  appVersion?: string;
  device?: ManageDeviceSummary;
  timeoutMs?: number;
  transport: TransportAdapter;
}

function trimTrailingSlash(url?: string): string {
  return (url || DEFAULT_GAME_MANAGE_BASE_URL).replace(/\/+$/, '');
}

function getFallbackBaseUrl(primaryBase: string): string | null {
  if (primaryBase === DEFAULT_GAME_MANAGE_BASE_URL) return FALLBACK_GAME_MANAGE_BASE_URL;
  if (primaryBase === FALLBACK_GAME_MANAGE_BASE_URL) return DEFAULT_GAME_MANAGE_BASE_URL;
  return null;
}

async function postWithFallback(
  transport: TransportAdapter,
  baseUrl: string | undefined,
  path: string,
  data: Record<string, unknown>,
  timeoutMs: number,
): Promise<{ statusCode: number; data: unknown }> {
  const primary = trimTrailingSlash(baseUrl);
  const reqBase = {
    method: 'POST' as const,
    headers: { 'Content-Type': 'application/json' },
    timeoutMs,
    data,
  };
  let primaryErr: unknown = null;
  try {
    const res = await transport.request({ ...reqBase, url: `${primary}${path}` });
    if (res.statusCode > 0) return res;
  } catch (err) {
    primaryErr = err;
  }
  const fallback = getFallbackBaseUrl(primary);
  if (fallback) {
    try {
      return await transport.request({ ...reqBase, url: `${fallback}${path}` });
    } catch {
      // fall through to statusCode 0
    }
  }
  if (primaryErr) throw primaryErr;
  return { statusCode: 0, data: null };
}

function parseReplyObject<T>(raw: unknown): T | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object') {
    return raw as T;
  }
  return null;
}

/**
 * 经分「通用游戏管理」纯旁路客户端（零依赖，PixiJS / H5 / 小游戏通用）。
 *
 * 架构红线：
 * - 登录主路径（换取 OpenID / UnionID）请使用独立发行 SDK `@gp/publish-sdk`（publish-auth 云函数）
 *   或游戏自有独立 `*-api`，绝不依赖旁路 `game-analysis`。
 * - 本模块仅在主路径登录完成后，异步非阻塞向 `game-analysis` 拉取 GM 权限、8 位短码与 6 位认领码（fail-closed）。
 */
export const GameManageClient = {
  async fetchGameConfig(opts: ManageFetchConfigOptions): Promise<ManageConfigReply> {
    const res = await postWithFallback(
      opts.transport,
      opts.baseUrl,
      '/api/client/v1/game-config',
      {
        game_key: opts.gameKey,
        platform: opts.platform,
        user_id: opts.userId || '',
        open_id: opts.openId || '',
        union_id: opts.unionId || '',
        player_code: opts.playerCode || '',
        app_version: opts.appVersion || '',
        device_brand: opts.device?.brand || '',
        device_model: opts.device?.model || '',
        device_system: opts.device?.system || '',
      },
      opts.timeoutMs ?? 6000,
    );
    const parsed = parseReplyObject<ManageConfigReply>(res.data);
    if (res.statusCode !== 200 || !parsed || !parsed.ok) {
      return {
        ok: false,
        error: parsed?.error || `HTTP ${res.statusCode}`,
      };
    }
    return parsed;
  },

  async requestClaimCode(opts: ManageClaimCodeOptions): Promise<ManageClaimCodeReply> {
    const res = await postWithFallback(
      opts.transport,
      opts.baseUrl,
      '/api/client/v1/identity/claim-code',
      {
        game_key: opts.gameKey,
        platform: opts.platform,
        user_id: opts.userId || '',
        open_id: opts.openId || '',
        union_id: opts.unionId || '',
        player_code: opts.playerCode || '',
        app_version: opts.appVersion || '',
        device_brand: opts.device?.brand || '',
        device_model: opts.device?.model || '',
        device_system: opts.device?.system || '',
      },
      opts.timeoutMs ?? 8000,
    );
    const parsed = parseReplyObject<ManageClaimCodeReply>(res.data);
    if (res.statusCode !== 200 || !parsed || !parsed.ok) {
      return {
        ok: false,
        error: parsed?.error || `HTTP ${res.statusCode}`,
      };
    }
    return parsed;
  },

  hasGmPermission(gm: ManageGmState | undefined | null, permKey?: string): boolean {
    if (!gm || !gm.enabled) return false;
    if (!permKey) return true;
    const perms = Array.isArray(gm.permissions) ? gm.permissions : [];
    return perms.includes('*') || perms.includes(permKey);
  },
};
