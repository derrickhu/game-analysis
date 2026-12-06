import type { WechatPublisherGameMapping } from './config';
import { getExternalApiToken, upsertExternalApiToken } from '../../external-token-store';
import { resolveCanonicalGameKey } from '../../../shared/games';

interface WechatAccessTokenCacheEntry {
  accessToken: string;
  expiresAt: number;
}

interface WechatTokenResponse {
  access_token?: string;
  expires_in?: number;
  errcode?: number;
  errmsg?: string;
}

interface WechatPublisherBaseResponse {
  base_resp?: {
    ret?: number;
    err_msg?: string;
  };
  errcode?: number;
  errmsg?: string;
}

export interface WechatPublisherAdposRow {
  slot_id?: number;
  slot_str?: string;
  ad_slot?: string;
  date: string;
  req_succ_count?: number;
  exposure_count?: number;
  exposure_rate?: number;
  click_count?: number;
  click_rate?: number;
  income?: number;
  ecpm?: number;
}

export interface WechatPublisherAdunitRow {
  appid?: string;
  ad_unit_id?: string;
  ad_unit_name?: string;
  stat_item?: WechatPublisherAdposRow;
}

interface WechatPublisherAdposResponse extends WechatPublisherBaseResponse {
  list?: WechatPublisherAdposRow[];
  summary?: {
    req_succ_count?: number;
    exposure_count?: number;
    exposure_rate?: number;
    click_count?: number;
    click_rate?: number;
    income?: number;
    ecpm?: number;
  };
  total_num?: number;
}

interface WechatPublisherAdunitResponse extends WechatPublisherBaseResponse {
  list?: WechatPublisherAdunitRow[];
  total_num?: number;
}

const tokenCache = new Map<string, WechatAccessTokenCacheEntry>();
const tokenLocks = new Map<string, Promise<string>>();
const STABLE_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/stable_token';
const FETCH_TIMEOUT_MS = 15_000;
const MAX_PAGES = 50;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isWechatTokenError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(40001|40014|42001)\b|access[_ ]token|invalid credential|expired/i.test(message);
}

function isWechatRetryableError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /system error|errcode=-1|ret=-1|timeout|aborted|ECONNRESET|ETIMEDOUT|fetch failed/i.test(message);
}

async function invalidateWechatToken(mapping: WechatPublisherGameMapping): Promise<void> {
  tokenCache.delete(mapping.appId);
  const tokenGameKey = resolveCanonicalGameKey(mapping.gameKey);
  await upsertExternalApiToken({
    provider: 'wechat_publisher',
    gameKey: tokenGameKey,
    subjectId: mapping.appId,
    accessToken: '',
    expiresAt: 0,
    metadata: { appId: mapping.appId, invalidated: true },
  });
}

async function fetchStableAccessToken(
  mapping: WechatPublisherGameMapping,
  forceRefresh: boolean,
): Promise<{ accessToken: string; expiresAt: number }> {
  const response = await fetch(STABLE_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'GameAnalysisWechatPublisher/1.0',
    },
    body: JSON.stringify({
      grant_type: 'client_credential',
      appid: mapping.appId,
      secret: mapping.appSecret,
      force_refresh: forceRefresh,
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const json = (await response.json()) as WechatTokenResponse;
  if (!response.ok || !json.access_token) {
    throw new Error(`微信 stable_token 获取失败: ${json.errmsg || response.statusText} (errcode=${json.errcode ?? response.status})`);
  }

  const expiresIn = Math.max(60, Number(json.expires_in || 7200));
  const expiresAt = Date.now() + (expiresIn - 60) * 1000;
  return { accessToken: json.access_token, expiresAt };
}

async function getAccessToken(
  mapping: WechatPublisherGameMapping,
  opts: { skipCache?: boolean; forceRefresh?: boolean } = {},
): Promise<string> {
  if (!opts.skipCache && !opts.forceRefresh) {
    const pending = tokenLocks.get(mapping.appId);
    if (pending) return pending;
  }

  const load = async (): Promise<string> => {
    if (!opts.skipCache && !opts.forceRefresh) {
      const cached = tokenCache.get(mapping.appId);
      if (cached && cached.expiresAt > Date.now() + 60_000) {
        return cached.accessToken;
      }

      const tokenGameKey = resolveCanonicalGameKey(mapping.gameKey);
      const stored =
        (await getExternalApiToken({
          provider: 'wechat_publisher',
          gameKey: tokenGameKey,
          subjectId: mapping.appId,
        })) ??
        (tokenGameKey === mapping.gameKey
          ? null
          : await getExternalApiToken({
              provider: 'wechat_publisher',
              gameKey: mapping.gameKey,
              subjectId: mapping.appId,
            }));
      if (stored?.access_token && stored.expires_at > Date.now() + 60_000) {
        tokenCache.set(mapping.appId, {
          accessToken: stored.access_token,
          expiresAt: stored.expires_at,
        });
        return stored.access_token;
      }
    }

    const tokenGameKey = resolveCanonicalGameKey(mapping.gameKey);
    const { accessToken, expiresAt } = await fetchStableAccessToken(mapping, Boolean(opts.forceRefresh));
    tokenCache.set(mapping.appId, { accessToken, expiresAt });
    await upsertExternalApiToken({
      provider: 'wechat_publisher',
      gameKey: tokenGameKey,
      subjectId: mapping.appId,
      accessToken,
      expiresAt,
      metadata: { appId: mapping.appId, tokenMode: 'stable_token' },
    });
    return accessToken;
  };

  if (opts.skipCache || opts.forceRefresh) {
    return load();
  }
  const promise = load().finally(() => {
    tokenLocks.delete(mapping.appId);
  });
  tokenLocks.set(mapping.appId, promise);
  return promise;
}

async function withWechatRetry<T>(
  mapping: WechatPublisherGameMapping,
  action: string,
  fn: (accessToken: string) => Promise<T>,
): Promise<T> {
  let lastError: unknown;
  let lastToken = '';
  let skipCache = false;
  let forceRefresh = false;

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      if (attempt > 0 && !skipCache) {
        await sleep(600 * 2 ** (attempt - 1));
      }
      const token = await getAccessToken(mapping, { skipCache, forceRefresh });
      lastToken = token;
      skipCache = false;
      forceRefresh = false;
      return await fn(token);
    } catch (error) {
      lastError = error;
      if (isWechatTokenError(error) && attempt < 2) {
        console.warn(
          `[wechat_publisher] ${mapping.gameKey} ${action} token 失效，刷新重试 attempt=${attempt + 1}:`,
          error instanceof Error ? error.message : error,
        );
        await invalidateWechatToken(mapping);
        // 第一次先用 stable_token(force_refresh=false) 获取当前有效共享 token；若第二次仍失效才 force_refresh=true
        skipCache = true;
        forceRefresh = attempt >= 1 && Boolean(lastToken);
        continue;
      }
      if (isWechatRetryableError(error) && attempt < 2) {
        console.warn(
          `[wechat_publisher] ${mapping.gameKey} ${action} 可重试失败 attempt=${attempt + 1}:`,
          error instanceof Error ? error.message : error,
        );
        continue;
      }
      throw error;
    }
  }
  throw lastError;
}

function assertPublisherResponseOk(action: string, json: WechatPublisherBaseResponse): void {
  const ret = json.base_resp?.ret;
  if (ret !== undefined && ret !== 0) {
    throw new Error(`微信流量主 ${action} 调用失败: ${json.base_resp?.err_msg || ret} (ret=${ret})`);
  }
  if (json.errcode !== undefined && json.errcode !== 0) {
    throw new Error(`微信流量主 ${action} 调用失败: ${json.errmsg || json.errcode} (errcode=${json.errcode})`);
  }
}

export async function getWechatPublisherAdposGeneral(input: {
  mapping: WechatPublisherGameMapping;
  fromDate: string;
  toDate: string;
}): Promise<{ rows: WechatPublisherAdposRow[]; total: number }> {
  return withWechatRetry(input.mapping, 'publisher_adpos_general', async (accessToken) => {
    const rows: WechatPublisherAdposRow[] = [];
    let page = 1;
    let total = 0;

    do {
      const url = new URL('https://api.weixin.qq.com/publisher/stat');
      url.searchParams.set('action', 'publisher_adpos_general');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('page', String(page));
      url.searchParams.set('page_size', '200');
      url.searchParams.set('start_date', input.fromDate);
      url.searchParams.set('end_date', input.toDate);

      const response = await fetch(url, {
        headers: { 'User-Agent': 'GameAnalysisWechatPublisher/1.0' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`微信流量主 publisher_adpos_general HTTP ${response.status}`);
      }
      const json = (await response.json()) as WechatPublisherAdposResponse;
      assertPublisherResponseOk('publisher_adpos_general', json);

      const list = json.list || [];
      rows.push(...list);
      total = Number(json.total_num || rows.length);
      if (list.length === 0) break;
      page += 1;
    } while (rows.length < total && page <= MAX_PAGES);

    return { rows, total: rows.length };
  });
}

export async function getWechatPublisherAdunitGeneral(input: {
  mapping: WechatPublisherGameMapping;
  fromDate: string;
  toDate: string;
}): Promise<{ rows: WechatPublisherAdunitRow[]; total: number }> {
  return withWechatRetry(input.mapping, 'publisher_adunit_general', async (accessToken) => {
    const rows: WechatPublisherAdunitRow[] = [];
    let page = 1;
    let total = 0;

    do {
      const url = new URL('https://api.weixin.qq.com/publisher/stat');
      url.searchParams.set('action', 'publisher_adunit_general');
      url.searchParams.set('access_token', accessToken);
      url.searchParams.set('page', String(page));
      url.searchParams.set('page_size', '200');
      url.searchParams.set('start_date', input.fromDate);
      url.searchParams.set('end_date', input.toDate);

      const response = await fetch(url, {
        headers: { 'User-Agent': 'GameAnalysisWechatPublisher/1.0' },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`微信流量主 publisher_adunit_general HTTP ${response.status}`);
      }
      const json = (await response.json()) as WechatPublisherAdunitResponse;
      assertPublisherResponseOk('publisher_adunit_general', json);

      const list = json.list || [];
      rows.push(...list);
      total = Number(json.total_num || rows.length);
      if (list.length === 0) break;
      page += 1;
    } while (rows.length < total && page <= MAX_PAGES);

    return { rows, total: rows.length };
  });
}

interface WechatAccountBasicInfoResponse extends WechatPublisherBaseResponse {
  appid?: string;
  nickname?: string;
  head_image_info?: {
    head_image_url?: string;
  };
}

export interface WechatMinigameBasicInfo {
  appId: string;
  nickname: string;
  /** 微信公众平台官方正方形高清头像 URL（已规范化为 https + /0 原图尺寸） */
  headImageUrl: string;
}

function normalizeWechatHeadImageUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  const httpsUrl = trimmed.replace(/^http:\/\//i, 'https://');
  // 微信 qlogo 头像末尾 /132、/96、/64、/46 为缩略图尺寸，/0 为最高清原图
  return httpsUrl.replace(/\/(46|64|96|132)(\?.*)?$/, '/0$2');
}

/**
 * 通过微信公众平台 getaccountbasicinfo 拉取小游戏官方名称与高清正方形头像 URL。
 * 复用现有流量主 access_token 缓存（内存 + external_api_tokens 表），不会额外挤占 token 配额。
 */
export async function getWechatAccountBasicInfo(
  mapping: WechatPublisherGameMapping,
): Promise<WechatMinigameBasicInfo> {
  return withWechatRetry(mapping, 'getaccountbasicinfo', async (accessToken) => {
    const url = new URL('https://api.weixin.qq.com/cgi-bin/account/getaccountbasicinfo');
    url.searchParams.set('access_token', accessToken);

    const response = await fetch(url, {
      headers: { 'User-Agent': 'GameAnalysisWechatPublisher/1.0' },
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await response.json()) as WechatAccountBasicInfoResponse;
    assertPublisherResponseOk('getaccountbasicinfo', json);

    const headImageUrl = normalizeWechatHeadImageUrl(json.head_image_info?.head_image_url || '');
    if (!headImageUrl) {
      throw new Error(`微信小游戏 ${mapping.appId} 未返回 head_image_url`);
    }
    return {
      appId: json.appid || mapping.appId,
      nickname: json.nickname || mapping.gameKey,
      headImageUrl,
    };
  });
}
