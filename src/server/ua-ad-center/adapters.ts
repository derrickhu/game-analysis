/**
 * 多渠道广告平台统一适配器层（腾讯广告 Marketing API v3.0 / 巨量引擎 OpenAPI / 微信 MP / 快手磁力）。
 *
 * 能力覆盖：
 *  1) OAuth2 授权跳转链接生成 + 回调换取 Access/Refresh Token；
 *  2) Token 自动续期（遇到过期自动触发 refresh_token 重试，并回写主库与 external_api_tokens）；
 *  3) 账户余额实时验活（现金余额 + 微信 180 天激励广告金）；
 *  4) oCPX 转化事件回传（腾讯 v3.0 user_actions/add & 巨量 analytics v2/conversion）；
 *  5) 人工审批后远端计划启停/调预算下发（默认双锁安全护栏：必须已人工审批 + 显式开启 UA_ENABLE_REMOTE_API_WRITE=1）。
 */
import crypto from 'node:crypto';
import type { UaPlatform, UaPostbackEventType } from '../../shared/ua-ad-center';
import {
  hasLiveApiCredentials,
  maskCredentialsForClient,
  maskSecretValue,
  type UaCredentialsPayload,
} from './crypto';
import { parseOceanJson, stringifyOceanJson } from './ocean-json';

export {
  hasLiveApiCredentials,
  maskCredentialsForClient,
  maskSecretValue,
  type UaCredentialsPayload,
};

export interface OcpxPostbackDispatchInput {
  platform: UaPlatform;
  advertiser_id: string;
  game_key: string;
  openid: string;
  click_id: string;
  gdt_vid: string;
  event_type: UaPostbackEventType;
  event_value_cny: number;
  credentials: UaCredentialsPayload | null;
  forceDryRun?: boolean;
}

export interface OcpxPostbackDispatchResult {
  status: 'dry_run' | 'sent' | 'failed';
  http_status: number | null;
  response_snippet: string;
  payload_preview: Record<string, unknown>;
}

export interface UaTokenRefreshResult {
  ok: boolean;
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  message: string;
}

const TENCENT_EVENT_MAP: Record<UaPostbackEventType, string> = {
  register: 'REGISTER',
  level1_clear: 'CREATE_ROLE',
  ad_view_3: 'VIEW_CONTENT',
  ad_revenue: 'AD_REVENUE',
};

// 巨量引擎小游戏 IAA 转化事件映射：严禁将 0 元看广告（ad_view_3）误映射为付费事件 active_pay 污染模型
export const OCEAN_EVENT_MAP: Record<UaPostbackEventType, string> = {
  register: 'active_register',
  level1_clear: 'game_addiction',
  ad_view_3: 'in_app_ad_impr',
  ad_revenue: 'in_app_ad_impr',
};

/**
 * 生成腾讯广告 / 巨量引擎一键 OAuth2 授权跳转链接。
 */
export function buildUaOauthAuthorizeUrl(params: {
  platform: UaPlatform;
  clientId: string;
  redirectUri: string;
  state: string;
}): { ok: true; authorize_url: string; platform: UaPlatform } | { ok: false; error: string } {
  const clientId = String(params.clientId || '').trim();
  const redirectUri = String(params.redirectUri || '').trim();
  const state = String(params.state || '').trim();
  if (!clientId || !redirectUri) {
    return { ok: false, error: '请先配置平台应用 Client ID / App ID 与回调地址' };
  }
  if (params.platform === 'tencent_ads') {
    const u = new URL('https://developers.e.qq.com/oauth/authorize');
    u.searchParams.set('client_id', clientId);
    u.searchParams.set('redirect_uri', redirectUri);
    u.searchParams.set('state', state);
    u.searchParams.set('scope', 'ads_management,ads_insights,user_actions,account_management');
    return { ok: true, authorize_url: u.toString(), platform: 'tencent_ads' };
  }
  if (params.platform === 'ocean_engine') {
    const u = new URL('https://open.oceanengine.com/audit/oauth.html');
    u.searchParams.set('app_id', clientId);
    u.searchParams.set('redirect_uri', redirectUri);
    u.searchParams.set('state', state);
    u.searchParams.set('material_auth', '1');
    return { ok: true, authorize_url: u.toString(), platform: 'ocean_engine' };
  }
  return { ok: false, error: `平台 ${params.platform} 当前无需独立 OAuth2 跳转` };
}

/**
 * 用 OAuth 回调授权码换取正式 Access Token + Refresh Token。
 */
export async function exchangeUaOauthCode(params: {
  platform: UaPlatform;
  authCode: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<UaTokenRefreshResult & { advertiser_ids?: string[] }> {
  if (params.platform === 'tencent_ads') {
    try {
      const url = new URL('https://api.e.qq.com/oauth/token');
      url.searchParams.set('client_id', params.clientId);
      url.searchParams.set('client_secret', params.clientSecret);
      url.searchParams.set('grant_type', 'authorization_code');
      url.searchParams.set('authorization_code', params.authCode);
      url.searchParams.set('redirect_uri', params.redirectUri);
      const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
      const json = (await res.json()) as {
        code?: number;
        message?: string;
        message_cn?: string;
        data?: {
          access_token?: string;
          refresh_token?: string;
          access_token_expires_in?: number;
          authorizer_info?: { account_id?: number | string };
        };
      };
      const token = json.data?.access_token;
      if (!res.ok || !token) {
        return { ok: false, message: json.message_cn || json.message || `HTTP ${res.status}` };
      }
      const expiresIn = Number(json.data?.access_token_expires_in || 86_400);
      const advId = json.data?.authorizer_info?.account_id ? String(json.data.authorizer_info.account_id) : '';
      return {
        ok: true,
        access_token: token,
        refresh_token: json.data?.refresh_token || '',
        expires_at: Date.now() + expiresIn * 1000,
        advertiser_ids: advId ? [advId] : [],
        message: '腾讯广告 OAuth 授权换取 Token 成功',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  if (params.platform === 'ocean_engine') {
    try {
      const res = await fetch('https://ad.oceanengine.com/open_api/oauth2/access_token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: Number(params.clientId) || params.clientId,
          secret: params.clientSecret,
          grant_type: 'auth_code',
          auth_code: params.authCode,
        }),
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await res.json()) as {
        code?: number;
        message?: string;
        data?: {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
          advertiser_ids?: Array<number | string>;
        };
      };
      const token = json.data?.access_token;
      if (json.code !== 0 || !token) {
        return { ok: false, message: json.message || `code=${json.code}` };
      }
      const expiresIn = Number(json.data?.expires_in || 86_400);
      return {
        ok: true,
        access_token: token,
        refresh_token: json.data?.refresh_token || '',
        expires_at: Date.now() + expiresIn * 1000,
        advertiser_ids: (json.data?.advertiser_ids || []).map(String),
        message: '巨量引擎 OAuth 授权换取 Token 成功',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  return { ok: false, message: `不支持的 OAuth 平台: ${params.platform}` };
}

/**
 * 统一自动续期 Access Token（腾讯广告 & 巨量引擎）。
 */
export async function refreshPlatformAccessToken(params: {
  platform: UaPlatform;
  credentials: UaCredentialsPayload;
}): Promise<UaTokenRefreshResult> {
  const c = params.credentials || {};
  const refreshToken = String(c.refresh_token || '').trim();
  if (!refreshToken) {
    return { ok: false, message: '缺少 refresh_token，无法自动续期' };
  }

  if (params.platform === 'tencent_ads') {
    const clientId = String(c.client_id || process.env.TENCENT_ADS_CLIENT_ID || '').trim();
    const clientSecret = String(c.client_secret || process.env.TENCENT_ADS_CLIENT_SECRET || '').trim();
    if (!clientId || !clientSecret) {
      return { ok: false, message: '腾讯广告自动续期缺少 client_id / client_secret' };
    }
    try {
      const url = new URL('https://api.e.qq.com/oauth/token');
      url.searchParams.set('client_id', clientId);
      url.searchParams.set('client_secret', clientSecret);
      url.searchParams.set('grant_type', 'refresh_token');
      url.searchParams.set('refresh_token', refreshToken);
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      const json = (await res.json()) as {
        code?: number;
        message?: string;
        message_cn?: string;
        data?: { access_token?: string; refresh_token?: string; access_token_expires_in?: number };
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      const data = json.data || json;
      const accessToken = data.access_token;
      if (!res.ok || !accessToken) {
        return { ok: false, message: json.message_cn || json.message || `HTTP ${res.status}` };
      }
      const expiresIn = Number(json.data?.access_token_expires_in || json.expires_in || 86_400);
      return {
        ok: true,
        access_token: accessToken,
        refresh_token: data.refresh_token || refreshToken,
        expires_at: Date.now() + expiresIn * 1000,
        message: '腾讯广告 Access Token 自动续期成功',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  if (params.platform === 'ocean_engine') {
    const appId = String(c.app_id || process.env.OCEAN_ENGINE_APP_ID || '').trim();
    const appSecret = String(c.app_secret || process.env.OCEAN_ENGINE_APP_SECRET || '').trim();
    if (!appId || !appSecret) {
      return { ok: false, message: '巨量引擎自动续期缺少 app_id / app_secret' };
    }
    try {
      const res = await fetch('https://ad.oceanengine.com/open_api/oauth2/refresh_token/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          app_id: Number(appId) || appId,
          secret: appSecret,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json()) as {
        code?: number;
        message?: string;
        data?: { access_token?: string; refresh_token?: string; expires_in?: number };
      };
      if (json.code !== 0 || !json.data?.access_token) {
        return { ok: false, message: json.message || `code=${json.code}` };
      }
      return {
        ok: true,
        access_token: json.data.access_token,
        refresh_token: json.data.refresh_token || refreshToken,
        expires_at: Date.now() + Number(json.data.expires_in || 86_400) * 1000,
        message: '巨量引擎 Access Token 自动续期成功',
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }

  return { ok: false, message: `平台 ${params.platform} 不需要自动续期` };
}

/**
 * 统一 oCPX 转化回传分发器（支持 Dry-Run 验签与真实上报）。
 */
export async function dispatchOcpxPostback(
  input: OcpxPostbackDispatchInput,
): Promise<OcpxPostbackDispatchResult> {
  const tsSec = Math.floor(Date.now() / 1000);
  const valueFen = Math.max(0, Math.round((Number(input.event_value_cny) || 0) * 100));

  if (input.platform === 'tencent_ads' || input.platform === 'wx_mp_boost') {
    const actionSetId = String(input.credentials?.user_action_set_id || '').trim();
    const payload = {
      account_id: Number(input.advertiser_id) || 0,
      user_action_set_id: Number(actionSetId) || 0,
      actions: [
        {
          action_time: tsSec,
          action_type: TENCENT_EVENT_MAP[input.event_type] || 'REGISTER',
          trace: { click_id: input.gdt_vid || input.click_id },
          user_id: { wechat_openid: input.openid },
          action_param: {
            value: valueFen,
            game_key: input.game_key,
          },
        },
      ],
    };

    const canSendLive =
      !input.forceDryRun &&
      Boolean(input.credentials?.access_token) &&
      Boolean(input.advertiser_id) &&
      Boolean(actionSetId) &&
      Boolean(input.gdt_vid || input.click_id);

    if (!canSendLive) {
      return {
        status: 'dry_run',
        http_status: null,
        response_snippet:
          'Dry-Run 校验通过（待绑定腾讯广告 access_token + user_action_set_id 后自动切为真实回传）',
        payload_preview: payload,
      };
    }

    try {
      const nonce = crypto.randomBytes(8).toString('hex');
      const url = `https://api.e.qq.com/v3.0/user_actions/add?access_token=${encodeURIComponent(
        input.credentials!.access_token!,
      )}&timestamp=${tsSec}&nonce=${nonce}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10_000),
      });
      const text = await res.text();
      let ok = res.ok;
      try {
        const j = JSON.parse(text) as { code?: number };
        if (typeof j.code === 'number') ok = j.code === 0;
      } catch {
        // keep HTTP status
      }
      return {
        status: ok ? 'sent' : 'failed',
        http_status: res.status,
        response_snippet: text.slice(0, 320),
        payload_preview: payload,
      };
    } catch (err) {
      return {
        status: 'failed',
        http_status: 0,
        response_snippet: err instanceof Error ? err.message.slice(0, 320) : String(err).slice(0, 320),
        payload_preview: payload,
      };
    }
  }

  // 巨量引擎 / 抖音小游戏 oCPX 回传协议
  const payload = {
    event_type: OCEAN_EVENT_MAP[input.event_type] || 'active_register',
    context: {
      ad: { callback: input.click_id || input.gdt_vid },
      device: { open_id: input.openid },
    },
    properties: {
      pay_amount: valueFen,
      game_key: input.game_key,
    },
    timestamp: Date.now(),
  };

  const canSendLive =
    !input.forceDryRun &&
    input.platform === 'ocean_engine' &&
    Boolean(input.credentials?.access_token) &&
    Boolean(input.click_id);

  if (!canSendLive) {
    return {
      status: 'dry_run',
      http_status: null,
      response_snippet:
        'Dry-Run 校验通过（待绑定巨量引擎 access_token 与小游戏事件资产后自动切为真实回传）',
      payload_preview: payload,
    };
  }

  try {
    const res = await fetch('https://analytics.oceanengine.com/api/v2/conversion', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Access-Token': input.credentials!.access_token!,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    let ok = res.ok;
    try {
      const j = JSON.parse(text) as { code?: number };
      if (typeof j.code === 'number') ok = j.code === 0;
    } catch {
      // keep HTTP status
    }
    return {
      status: ok ? 'sent' : 'failed',
      http_status: res.status,
      response_snippet: text.slice(0, 320),
      payload_preview: payload,
    };
  } catch (err) {
    return {
      status: 'failed',
      http_status: 0,
      response_snippet: err instanceof Error ? err.message.slice(0, 320) : String(err).slice(0, 320),
      payload_preview: payload,
    };
  }
}

async function probeBalanceOnce(
  platform: UaPlatform,
  advId: string,
  token: string,
): Promise<{
  ok: boolean;
  status: 'connected' | 'token_expired' | 'pending_auth';
  cash_balance_cny: number | null;
  incentive_credit_cny: number | null;
  message: string;
}> {
  if (platform === 'tencent_ads') {
    try {
      const fetchFunds = async (endpoint: string) => {
        const ts = Math.floor(Date.now() / 1000);
        const nonce = crypto.randomBytes(8).toString('hex');
        const url = `https://api.e.qq.com/v3.0/${endpoint}?account_id=${encodeURIComponent(
          advId,
        )}&access_token=${encodeURIComponent(token)}&timestamp=${ts}&nonce=${nonce}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
        return (await res.json()) as {
          code?: number;
          message?: string;
          message_cn?: string;
          data?: { list?: Array<{ fund_type?: string; balance?: number }> };
        };
      };

      // 新版投放（v3.0）优先调用 merge_fund_type_funds/get，可同时拿到现金（FUND_TYPE_AD_RECHARGE）与流量主/激励广告金（FUND_TYPE_FLOW_SOURCE_AD_FUND）
      let data = await fetchFunds('merge_fund_type_funds/get');
      if (data.code !== 0) {
        data = await fetchFunds('funds/get');
      }
      if (data.code !== 0) {
        const msg = data.message_cn || data.message || `code=${data.code}`;
        const expired = /token|auth|expire|失效|过期|11000|11017/i.test(String(msg) + String(data.code));
        return {
          ok: false,
          status: expired ? 'token_expired' : 'pending_auth',
          cash_balance_cny: null,
          incentive_credit_cny: null,
          message: `腾讯广告接口返回异常：${msg}`,
        };
      }
      const list = data.data?.list || [];
      let cashFen = 0;
      let giftFen = 0;
      for (const item of list) {
        const ft = String(item.fund_type || '').toUpperCase();
        const bal = Number(item.balance || 0);
        if (
          ft.includes('FLOW_SOURCE') ||
          ft.includes('GIFT') ||
          ft.includes('CREDIT') ||
          ft.includes('SPECIAL') ||
          ft.includes('SHARE') ||
          ft.includes('MINIGAME') ||
          ft.includes('INCENTIVE')
        ) {
          giftFen += bal;
        } else if (
          ft.includes('AD_RECHARGE') ||
          ft.includes('CASH') ||
          ft.includes('BANK') ||
          ft.includes('GENERAL')
        ) {
          cashFen += bal;
        }
      }
      return {
        ok: true,
        status: 'connected',
        cash_balance_cny: Math.round(cashFen) / 100,
        incentive_credit_cny: Math.round(giftFen) / 100,
        message: `腾讯广告实时同步成功（现金 ¥${(cashFen / 100).toFixed(2)}，赠款/流量主广告金 ¥${(giftFen / 100).toFixed(2)}）`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'pending_auth',
        cash_balance_cny: null,
        incentive_credit_cny: null,
        message: `请求腾讯广告接口失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (platform === 'ocean_engine') {
    try {
      const url = `https://ad.oceanengine.com/open_api/2/advertiser/fund/get/?advertiser_id=${encodeURIComponent(advId)}`;
      const res = await fetch(url, {
        headers: { 'Access-Token': token },
        signal: AbortSignal.timeout(10_000),
      });
      const data = (await res.json()) as {
        code?: number;
        message?: string;
        data?: { cash?: number; grant?: number; valid_cash?: number; valid_grant?: number };
      };
      if (data.code !== 0) {
        const msg = data.message || `code=${data.code}`;
        const expired = /token|auth|expire|40105|40102/i.test(String(msg) + String(data.code));
        return {
          ok: false,
          status: expired ? 'token_expired' : 'pending_auth',
          cash_balance_cny: null,
          incentive_credit_cny: null,
          message: `巨量引擎接口返回异常：${msg}`,
        };
      }
      const cash = Number(data.data?.valid_cash ?? data.data?.cash ?? 0);
      const grant = Number(data.data?.valid_grant ?? data.data?.grant ?? 0);
      return {
        ok: true,
        status: 'connected',
        cash_balance_cny: Math.round(cash * 100) / 100,
        incentive_credit_cny: Math.round(grant * 100) / 100,
        message: `巨量引擎实时同步成功（现金 ¥${cash.toFixed(2)}，赠款 ¥${grant.toFixed(2)}）`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 'pending_auth',
        cash_balance_cny: null,
        incentive_credit_cny: null,
        message: `请求巨量引擎接口失败：${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return {
    ok: false,
    status: 'pending_auth',
    cash_balance_cny: null,
    incentive_credit_cny: null,
    message: `渠道 ${platform} 暂未接入开放平台实时余额 API（仅支持手工/CSV 台账核对）`,
  };
}

/**
 * 巨量引擎工作台组织自动发现子广告主列表：
 * 解决 OAuth 授权工作台时返回的 advertiser_ids 为组织 ID 而非真实 AD 广告主 ID 的经典坑点。
 */
export async function discoverOceanEngineChildAdvertisers(params: {
  accessToken: string;
  appId: string;
  appSecret: string;
  organizationId?: string;
}): Promise<{
  organization_ids: string[];
  advertisers: Array<{ advertiser_id: string; advertiser_name: string; account_role: string }>;
}> {
  const organizationIds = new Set<string>();
  const advertisers: Array<{ advertiser_id: string; advertiser_name: string; account_role: string }> = [];
  const seenAdv = new Set<string>();
  if (params.organizationId) organizationIds.add(params.organizationId);

  try {
    const u = new URL('https://ad.oceanengine.com/open_api/oauth2/advertiser/get/');
    u.searchParams.set('app_id', params.appId);
    u.searchParams.set('secret', params.appSecret);
    u.searchParams.set('access_token', params.accessToken);
    const res = await fetch(u, { signal: AbortSignal.timeout(10_000) });
    const json = (await res.json()) as {
      code?: number;
      data?: {
        list?: Array<{
          advertiser_id?: number | string;
          advertiser_name?: string;
          account_role?: string;
        }>;
      };
    };
    if (json.code === 0 && Array.isArray(json.data?.list)) {
      for (const item of json.data.list) {
        const id = String(item.advertiser_id || '').trim();
        const role = String(item.account_role || '').trim();
        if (!id) continue;
        if (/CUSTOMER_ADMIN|AGENT|PLATFORM_ROLE|EBP|ORGANIZATION/i.test(role)) {
          organizationIds.add(id);
        } else if (!seenAdv.has(id)) {
          seenAdv.add(id);
          advertisers.push({
            advertiser_id: id,
            advertiser_name: String(item.advertiser_name || `AD-${id}`),
            account_role: role || 'ADVERTISER',
          });
        }
      }
    }
  } catch {
    // non-fatal
  }

  // 对工作台组织 ID 拉取名下投放子广告主列表
  for (const ccId of Array.from(organizationIds).slice(0, 3)) {
    try {
      const u = new URL('https://ad.oceanengine.com/open_api/2/customer_center/advertiser/list/');
      u.searchParams.set('cc_account_id', ccId);
      u.searchParams.set('page', '1');
      u.searchParams.set('page_size', '50');
      const res = await fetch(u, {
        headers: { 'Access-Token': params.accessToken },
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json()) as {
        code?: number;
        data?: { list?: Array<{ advertiser_id?: number | string; advertiser_name?: string; account_role?: string }> };
      };
      if (json.code === 0 && Array.isArray(json.data?.list)) {
        for (const item of json.data.list) {
          const id = String(item.advertiser_id || '').trim();
          if (!id || seenAdv.has(id)) continue;
          seenAdv.add(id);
          advertisers.push({
            advertiser_id: id,
            advertiser_name: String(item.advertiser_name || `AD-${id}`),
            account_role: String(item.account_role || 'ADVERTISER'),
          });
        }
      }
    } catch {
      // non-fatal
    }
  }

  return {
    organization_ids: Array.from(organizationIds),
    advertisers,
  };
}

export interface OceanEngineDailyReportItem {
  metric_date: string;
  promotion_id?: string;
  project_id?: string;
  spend_cny: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

export interface OceanEngineHourlyReportItem {
  hour: number;
  promotion_id?: string;
  project_id?: string;
  spend_cny: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

/**
 * 拉取巨量引擎广告主分日消耗/曝光/点击/转化报表：
 * 优先按巨量广告升级版 OpenAPI v3.0 自定义报表（`GET /open_api/v3.0/report/custom/get/`）尝试按广告+项目维度
 * (`stat_time_day`, `cdp_promotion_id`, `cdp_project_id`) 拉取以防多款抖音小游戏共用公司主户时串账；
 * 若组合维度不受支持再依次降级 `cdp_promotion_id` → `cdp_project_id` → 账户日维度，
 * 若遇历史老账户仅开通 v2 报表权限再降级 `/open_api/2/report/advertiser/get/`。
 */
export async function fetchOceanEngineDailyAdvertiserReport(params: {
  accessToken: string;
  advertiserId: string;
  startDate: string;
  endDate: string;
}): Promise<{
  ok: boolean;
  granularity: 'promotion' | 'project' | 'advertiser';
  rows: OceanEngineDailyReportItem[];
  token_expired?: boolean;
  message: string;
}> {
  const callV3 = async (useDatetimeSuffix: boolean, dimensions: string[]) => {
    const u = new URL('https://api.oceanengine.com/open_api/v3.0/report/custom/get/');
    u.searchParams.set('advertiser_id', params.advertiserId);
    u.searchParams.set('data_topic', 'BASIC_DATA');
    u.searchParams.set('dimensions', JSON.stringify(dimensions));
    u.searchParams.set('metrics', JSON.stringify(['stat_cost', 'show_cnt', 'click_cnt', 'convert_cnt']));
    u.searchParams.set('filters', '[]');
    u.searchParams.set(
      'start_time',
      useDatetimeSuffix ? `${params.startDate} 00:00:00` : params.startDate,
    );
    u.searchParams.set(
      'end_time',
      useDatetimeSuffix ? `${params.endDate} 23:59:59` : params.endDate,
    );
    u.searchParams.set('order_by', JSON.stringify([{ field: 'stat_cost', type: 'DESC' }]));
    u.searchParams.set('page', '1');
    u.searchParams.set('page_size', '100');
    const res = await fetch(u, {
      headers: { 'Access-Token': params.accessToken },
      signal: AbortSignal.timeout(12_000),
    });
    return parseOceanJson<{
      code?: number;
      message?: string;
      data?: {
        rows?: Array<{
          dimensions?: Record<string, unknown>;
          metrics?: Record<string, unknown>;
        }>;
        list?: Array<{
          dimensions?: Record<string, unknown>;
          metrics?: Record<string, unknown>;
          stat_time_day?: string;
          stat_datetime?: string;
          cdp_promotion_id?: string | number;
          cdp_project_id?: string | number;
          stat_cost?: number | string;
          show_cnt?: number | string;
          click_cnt?: number | string;
          convert_cnt?: number | string;
        }>;
      };
    }>(await res.text());
  };

  try {
    const attempts: Array<{ granularity: 'promotion' | 'project' | 'advertiser'; dims: string[] }> = [
      { granularity: 'promotion', dims: ['stat_time_day', 'cdp_promotion_id', 'cdp_project_id'] },
      { granularity: 'promotion', dims: ['stat_time_day', 'cdp_promotion_id'] },
      { granularity: 'project', dims: ['stat_time_day', 'cdp_project_id'] },
      { granularity: 'advertiser', dims: ['stat_time_day'] },
    ];
    let granularity: 'promotion' | 'project' | 'advertiser' = 'promotion';
    let v3: Awaited<ReturnType<typeof callV3>> = { code: -1, message: 'not_called' };

    for (const plan of attempts) {
      granularity = plan.granularity;
      v3 = await callV3(false, plan.dims);
      if (v3.code !== 0 && /time|format|date|40002/i.test(`${v3.message || ''} ${v3.code ?? ''}`)) {
        v3 = await callV3(true, plan.dims);
      }
      if (v3.code === 0) break;
      if (/token|auth|expire|40105|40102/i.test(`${v3.message || ''} ${v3.code ?? ''}`)) break;
    }

    if (v3.code === 0) {
      const rawItems = v3.data?.rows || v3.data?.list || [];
      const rows = rawItems
        .map((item) => {
          const dims = item.dimensions || {};
          const mets = item.metrics || {};
          const rawDate = String(
            dims.stat_time_day ||
              (item as { stat_time_day?: string }).stat_time_day ||
              (item as { stat_datetime?: string }).stat_datetime ||
              '',
          ).trim();
          // 兼容 "2026-12-16"、"2026-12-16 00:00:00" 与 "20261216"
          const normalized = /^\d{8}$/.test(rawDate)
            ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}`
            : rawDate.slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
          const promoRaw = String(
            dims.cdp_promotion_id ?? (item as { cdp_promotion_id?: string | number }).cdp_promotion_id ?? '',
          ).trim();
          const projRaw = String(
            dims.cdp_project_id ?? (item as { cdp_project_id?: string | number }).cdp_project_id ?? '',
          ).trim();
          const cost = Number(mets.stat_cost ?? (item as { stat_cost?: number | string }).stat_cost ?? 0);
          const show = Number(mets.show_cnt ?? (item as { show_cnt?: number | string }).show_cnt ?? 0);
          const click = Number(mets.click_cnt ?? (item as { click_cnt?: number | string }).click_cnt ?? 0);
          const convert = Number(
            mets.convert_cnt ?? (item as { convert_cnt?: number | string }).convert_cnt ?? 0,
          );
          return {
            metric_date: normalized,
            ...(promoRaw ? { promotion_id: promoRaw } : {}),
            ...(projRaw ? { project_id: projRaw } : {}),
            spend_cny: Math.round((Number.isFinite(cost) ? cost : 0) * 100) / 100,
            impressions: Math.max(0, Math.round(Number.isFinite(show) ? show : 0)),
            clicks: Math.max(0, Math.round(Number.isFinite(click) ? click : 0)),
            conversions: Math.max(0, Math.round(Number.isFinite(convert) ? convert : 0)),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      return {
        ok: true,
        granularity,
        rows,
        message: `成功拉取 ${rows.length} 条巨量 v3.0 分日消耗数据（粒度：${granularity}）`,
      };
    }

    const v3Msg = v3.message || `code=${v3.code}`;
    if (/token|auth|expire|40105|40102/i.test(`${v3Msg} ${v3.code ?? ''}`)) {
      return {
        ok: false,
        granularity: 'advertiser',
        rows: [],
        token_expired: true,
        message: `巨量 v3.0 日报接口鉴权失效：${v3Msg}`,
      };
    }

    // 仅当 v3.0 返回权限/白名单差异时降级尝试历史 v2 报表接口
    const u2 = new URL('https://ad.oceanengine.com/open_api/2/report/advertiser/get/');
    u2.searchParams.set('advertiser_id', params.advertiserId);
    u2.searchParams.set('start_date', params.startDate);
    u2.searchParams.set('end_date', params.endDate);
    u2.searchParams.set('time_granularity', 'STAT_TIME_GRANULARITY_DAILY');
    u2.searchParams.set('page', '1');
    u2.searchParams.set('page_size', '100');
    const res2 = await fetch(u2, {
      headers: { 'Access-Token': params.accessToken },
      signal: AbortSignal.timeout(12_000),
    });
    const json2 = (await res2.json()) as {
      code?: number;
      message?: string;
      data?: {
        list?: Array<{
          stat_datetime?: string;
          cost?: number;
          show?: number;
          click?: number;
          convert?: number;
        }>;
      };
    };
    if (json2.code !== 0) {
      const msg2 = json2.message || `code=${json2.code}`;
      const expired = /token|auth|expire|40105|40102/i.test(`${msg2} ${json2.code}`);
      return {
        ok: false,
        granularity: 'advertiser',
        rows: [],
        token_expired: expired,
        message: `巨量日报接口异常（v3: ${v3Msg}；v2: ${msg2}）`,
      };
    }
    const rows = (json2.data?.list || [])
      .map((item) => {
        const dt = String(item.stat_datetime || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dt)) return null;
        return {
          metric_date: dt,
          spend_cny: Math.round(Number(item.cost || 0) * 100) / 100,
          impressions: Math.max(0, Math.round(Number(item.show || 0))),
          clicks: Math.max(0, Math.round(Number(item.click || 0))),
          conversions: Math.max(0, Math.round(Number(item.convert || 0))),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return { ok: true, granularity: 'advertiser', rows, message: `成功拉取 ${rows.length} 天巨量 v2 分日消耗数据` };
  } catch (err) {
    return {
      ok: false,
      granularity: 'advertiser',
      rows: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 拉取巨量引擎今日分时实时报表（OpenAPI v3.0 `stat_time_hour` + `cdp_promotion_id` / `cdp_project_id`），
 * 与腾讯广告 `v3.0/hourly_reports/get` 同口径支撑多游戏 × 双平台实时脉搏图。
 */
export async function fetchOceanEngineTodayHourlyReport(params: {
  accessToken: string;
  advertiserId: string;
  today: string;
}): Promise<{
  ok: boolean;
  granularity: 'promotion' | 'project' | 'advertiser';
  rows: OceanEngineHourlyReportItem[];
  message: string;
}> {
  const callHourly = async (dimensions: string[], useDatetimeSuffix: boolean) => {
    const u = new URL('https://api.oceanengine.com/open_api/v3.0/report/custom/get/');
    u.searchParams.set('advertiser_id', params.advertiserId);
    u.searchParams.set('data_topic', 'BASIC_DATA');
    u.searchParams.set('dimensions', JSON.stringify(dimensions));
    u.searchParams.set('metrics', JSON.stringify(['stat_cost', 'show_cnt', 'click_cnt', 'convert_cnt']));
    u.searchParams.set('filters', '[]');
    u.searchParams.set('start_time', useDatetimeSuffix ? `${params.today} 00:00:00` : params.today);
    u.searchParams.set('end_time', useDatetimeSuffix ? `${params.today} 23:59:59` : params.today);
    u.searchParams.set('order_by', JSON.stringify([{ field: 'stat_time_hour', type: 'ASC' }]));
    u.searchParams.set('page', '1');
    u.searchParams.set('page_size', '200');
    const res = await fetch(u, {
      headers: { 'Access-Token': params.accessToken },
      signal: AbortSignal.timeout(10_000),
    });
    return parseOceanJson<{
      code?: number;
      message?: string;
      data?: {
        rows?: Array<{ dimensions?: Record<string, unknown>; metrics?: Record<string, unknown> }>;
        list?: Array<Record<string, unknown>>;
      };
    }>(await res.text());
  };

  try {
    const attempts: Array<{ granularity: 'promotion' | 'project' | 'advertiser'; dims: string[] }> = [
      { granularity: 'promotion', dims: ['stat_time_hour', 'cdp_promotion_id'] },
      { granularity: 'project', dims: ['stat_time_hour', 'cdp_project_id'] },
      { granularity: 'advertiser', dims: ['stat_time_hour'] },
    ];
    let granularity: 'promotion' | 'project' | 'advertiser' = 'promotion';
    let json: Awaited<ReturnType<typeof callHourly>> = { code: -1, message: 'not_called' };

    for (const plan of attempts) {
      granularity = plan.granularity;
      json = await callHourly(plan.dims, true);
      if (json.code !== 0 && /time|format|date|40002/i.test(`${json.message || ''} ${json.code ?? ''}`)) {
        json = await callHourly(plan.dims, false);
      }
      if (json.code === 0) break;
      if (/token|auth|expire|40105|40102/i.test(`${json.message || ''} ${json.code ?? ''}`)) break;
    }

    if (json.code !== 0) {
      return {
        ok: false,
        granularity: 'advertiser',
        rows: [],
        message: json.message || `code=${json.code}`,
      };
    }

    const rawItems = json.data?.rows || json.data?.list || [];
    const rows: OceanEngineHourlyReportItem[] = [];
    for (const raw of rawItems) {
      const dims = ((raw as { dimensions?: Record<string, unknown> }).dimensions || raw) as Record<string, unknown>;
      const mets = ((raw as { metrics?: Record<string, unknown> }).metrics || raw) as Record<string, unknown>;
      const hourStr = String(dims.stat_time_hour || dims.stat_datetime || '').trim();
      // 兼容 "2026-12-18 14:00:00"、"2026-12-18 14"、"14"
      let hour = -1;
      const m = hourStr.match(/\b(\d{1,2})(?::\d{2}(?::\d{2})?)?$/);
      if (m) hour = Number(m[1]);
      if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
      const promoRaw = String(dims.cdp_promotion_id ?? '').trim();
      const projRaw = String(dims.cdp_project_id ?? '').trim();
      const cost = Number(mets.stat_cost ?? 0);
      const show = Number(mets.show_cnt ?? 0);
      const click = Number(mets.click_cnt ?? 0);
      const conv = Number(mets.convert_cnt ?? 0);
      rows.push({
        hour,
        ...(promoRaw ? { promotion_id: promoRaw } : {}),
        ...(projRaw ? { project_id: projRaw } : {}),
        spend_cny: Math.round((Number.isFinite(cost) ? cost : 0) * 100) / 100,
        impressions: Math.max(0, Math.round(Number.isFinite(show) ? show : 0)),
        clicks: Math.max(0, Math.round(Number.isFinite(click) ? click : 0)),
        conversions: Math.max(0, Math.round(Number.isFinite(conv) ? conv : 0)),
      });
    }
    return {
      ok: true,
      granularity,
      rows,
      message: `成功拉取 ${rows.length} 条巨量今日分时脉搏（粒度：${granularity}）`,
    };
  } catch (err) {
    return {
      ok: false,
      granularity: 'advertiser',
      rows: [],
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * 实时验活并同步广告账户余额（遇到 Token 过期自动尝试 refresh_token 续期并重试一次）。
 */
export async function probeAdAccountLiveBalance(params: {
  platform: UaPlatform;
  advertiserId: string;
  credentials: UaCredentialsPayload | null;
}): Promise<{
  ok: boolean;
  status: 'connected' | 'token_expired' | 'pending_auth';
  cash_balance_cny: number | null;
  incentive_credit_cny: number | null;
  message: string;
  refreshed_credentials?: UaCredentialsPayload;
}> {
  const creds = params.credentials || {};
  const token = String(creds.access_token || '').trim();
  const advId = String(params.advertiserId || '').trim();
  if (!token || !advId) {
    return {
      ok: false,
      status: 'pending_auth',
      cash_balance_cny: null,
      incentive_credit_cny: null,
      message: '尚未配置广告主 ID 或 Access Token，当前保持 CSV/过渡态',
    };
  }

  const first = await probeBalanceOnce(params.platform, advId, token);
  if (first.ok || first.status !== 'token_expired' || !creds.refresh_token) {
    return first;
  }

  // 自动尝试 OAuth refresh_token 续期并二次探测
  const refreshed = await refreshPlatformAccessToken({
    platform: params.platform,
    credentials: creds,
  });
  if (!refreshed.ok || !refreshed.access_token) {
    return {
      ...first,
      message: `${first.message}（自动续期失败：${refreshed.message}）`,
    };
  }

  const nextCreds: UaCredentialsPayload = {
    ...creds,
    access_token: refreshed.access_token,
    refresh_token: refreshed.refresh_token || creds.refresh_token,
    token_expires_at: refreshed.expires_at,
  };
  const second = await probeBalanceOnce(params.platform, advId, refreshed.access_token);
  return {
    ...second,
    message: second.ok ? `[已自动续期 Token] ${second.message}` : second.message,
    refreshed_credentials: nextCreds,
  };
}

export interface RemoteCampaignSyncResult {
  synced_remote: boolean;
  mode: 'observe_only' | 'unlinked' | 'live_write';
  remote_error?: string;
  refreshed_credentials?: UaCredentialsPayload;
  note: string;
}

/**
 * 人工审批通过后的远端执行钩子（双锁 + Fail-Closed + Token 自动续期重试）：
 * - 锁 1：必须先经人工审批流转（由 campaigns.ts / autopilot.ts 调用）；
 * - 锁 2：仅当账户拥有有效 API 凭证 + 已绑定 remoteCampaignId + 环境变量 `UA_ENABLE_REMOTE_API_WRITE=1` 开启时才发远端写请求；
 * - Fail-Closed：实盘写模式（`mode='live_write'`）一旦远端拒单或网络异常，必须返回 `synced_remote: false` + `remote_error`，
 *   由上层阻断本地假状态更新，绝不把仍在远端烧钱的计划假标为“已关停”。
 */
export async function syncApprovedCampaignToRemote(params: {
  platform: UaPlatform;
  advertiserId?: string;
  action: 'activate' | 'pause' | 'kill' | 'scale_budget' | 'update_bid';
  remoteCampaignId: string;
  dailyBudgetCny: number;
  bidAmountFen?: number;
  credentials: UaCredentialsPayload | null;
  /** 腾讯广告 15 天实名认证令牌（存在时自动附带，防止 11101 拦截） */
  userToken?: string | null;
}): Promise<RemoteCampaignSyncResult> {
  if (!hasLiveApiCredentials(params.platform, params.credentials) || !params.remoteCampaignId) {
    return {
      synced_remote: false,
      mode: 'unlinked',
      note: '已更新 GameOS 投放台账状态（当前账户处于 CSV/过渡态或未关联远端计划 ID，绑定官方 API 后将自动同步远端启停与预算）。',
    };
  }

  if (process.env.UA_ENABLE_REMOTE_API_WRITE !== '1') {
    return {
      synced_remote: false,
      mode: 'observe_only',
      note: `已验证 ${params.platform} 凭证有效且记录审批指令（计划 ${params.remoteCampaignId} · 动作 ${params.action} · 日预算 ¥${params.dailyBudgetCny}；当前处于安全观察模式，在服务端开启 UA_ENABLE_REMOTE_API_WRITE=1 后将自动透传至广告平台）。`,
    };
  }

  const creds = params.credentials!;
  const advId = String(params.advertiserId || '').trim();
  if (!advId) {
    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: '缺少广告主 advertiser_id，无法执行远端写操作',
      note: '实盘下发被拒：缺少广告主 ID',
    };
  }

  const executeOnce = async (
    accessToken: string,
  ): Promise<{ ok: boolean; tokenExpired?: boolean; message: string }> => {
    if (params.platform === 'tencent_ads') {
      const ts = Math.floor(Date.now() / 1000);
      const nonce = crypto.randomBytes(8).toString('hex');
      const userTokenQs = params.userToken ? `&user_token=${encodeURIComponent(params.userToken)}` : '';
      const url = `https://api.e.qq.com/v3.0/adgroups/update?access_token=${encodeURIComponent(accessToken)}&timestamp=${ts}&nonce=${nonce}${userTokenQs}`;
      const body: Record<string, unknown> = {
        account_id: Number(advId) || advId,
        adgroup_id: Number(params.remoteCampaignId) || params.remoteCampaignId,
      };
      if (params.action === 'activate') body.configured_status = 'AD_STATUS_NORMAL';
      else if (params.action === 'pause' || params.action === 'kill') body.configured_status = 'AD_STATUS_SUSPEND';
      if (params.action === 'scale_budget') body.daily_budget = Math.round(params.dailyBudgetCny * 100);
      if (params.action === 'update_bid') {
        const bidFen = Math.round(Number(params.bidAmountFen || 0));
        if (!Number.isFinite(bidFen) || bidFen < 1 || bidFen > 500) {
          return { ok: false, message: '出价超出安全护栏范围（需在 1~500 分即 ¥0.01~¥5.00 内）' };
        }
        body.bid_amount = bidFen;
      }

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json()) as { code?: number; message_cn?: string; message?: string };
      if (json.code === 0) {
        // 腾讯广告 v3.0 关键闭环：首次从暂停态激活广告组时，若其下所有动态创意仍处于 AD_STATUS_SUSPEND，
        // 必须同步开启这些动态创意（已单素材剪枝过的部分暂停创意不误恢复），否则会出现“组在投、创意全停、0曝光”！
        let creativeSummary = '';
        if (params.action === 'activate') {
          try {
            const dcTs = Math.floor(Date.now() / 1000);
            const dcNonce = crypto.randomBytes(8).toString('hex');
            const dcQs = new URLSearchParams({
              access_token: accessToken,
              timestamp: String(dcTs),
              nonce: dcNonce,
              account_id: advId,
              filtering: JSON.stringify([
                { field: 'adgroup_id', operator: 'EQUALS', values: [String(params.remoteCampaignId)] },
              ]),
              fields: JSON.stringify(['dynamic_creative_id', 'configured_status', 'is_deleted']),
              page_size: '50',
            });
            const dcGetRes = await fetch(`https://api.e.qq.com/v3.0/dynamic_creatives/get?${dcQs.toString()}`, {
              signal: AbortSignal.timeout(10_000),
            });
            const dcGetJson = (await dcGetRes.json()) as {
              code?: number;
              data?: {
                list?: Array<{
                  dynamic_creative_id?: number | string;
                  configured_status?: string;
                  is_deleted?: boolean;
                }>;
              };
            };
            const liveCreatives = (dcGetJson.data?.list || []).filter((dc) => !dc.is_deleted && dc.dynamic_creative_id);
            const activeCount = liveCreatives.filter((dc) => dc.configured_status === 'AD_STATUS_NORMAL').length;
            const suspendedCreatives = liveCreatives.filter((dc) => dc.configured_status === 'AD_STATUS_SUSPEND');

            if (activeCount === 0 && suspendedCreatives.length > 0) {
              let activated = 0;
              const errs: string[] = [];
              for (const dc of suspendedCreatives) {
                const uTs = Math.floor(Date.now() / 1000);
                const uNonce = crypto.randomBytes(8).toString('hex');
                const uUrl = `https://api.e.qq.com/v3.0/dynamic_creatives/update?access_token=${encodeURIComponent(accessToken)}&timestamp=${uTs}&nonce=${uNonce}${userTokenQs}`;
                const uRes = await fetch(uUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    account_id: Number(advId) || advId,
                    dynamic_creative_id: Number(dc.dynamic_creative_id) || dc.dynamic_creative_id,
                    configured_status: 'AD_STATUS_NORMAL',
                  }),
                  signal: AbortSignal.timeout(10_000),
                });
                const uJson = (await uRes.json()) as { code?: number; message_cn?: string; message?: string };
                if (uJson.code === 0) {
                  activated += 1;
                } else {
                  errs.push(`#${dc.dynamic_creative_id}:${uJson.message_cn || uJson.message || `code=${uJson.code}`}`);
                }
              }
              if (activated === 0) {
                return {
                  ok: false,
                  message: `广告组 ${params.remoteCampaignId} 已开启，但同步激活动态创意全部失败（${errs.join('；')}），为防 0 曝光空挂已拦截`,
                };
              }
              creativeSummary = `；同步开启 ${activated}/${suspendedCreatives.length} 条动态创意${errs.length ? `（部分异常：${errs.join('；')}）` : ''}`;
            } else if (activeCount > 0) {
              creativeSummary = `；保留当前 ${activeCount} 条在投动态创意（不误恢复已剪枝素材）`;
            }
          } catch (dcErr) {
            creativeSummary = `；动态创意联动检查异常(${dcErr instanceof Error ? dcErr.message : String(dcErr)})`;
          }
        }
        const msg =
          params.action === 'update_bid'
            ? `已实时下发腾讯广告计划 ${params.remoteCampaignId} 出价调整（出价 ¥${(Math.round(Number(params.bidAmountFen || 0)) / 100).toFixed(2)}/次 · 日预算 ¥${params.dailyBudgetCny} 保持不变）`
            : `已实时下发腾讯广告计划 ${params.remoteCampaignId}（${params.action} · 日预算 ¥${params.dailyBudgetCny}${creativeSummary}）`;
        return {
          ok: true,
          message: msg,
        };
      }
      const errMsg = json.message_cn || json.message || `code=${json.code}`;
      return {
        ok: false,
        tokenExpired: /token|auth|expire|失效|过期|11000|11017/i.test(`${errMsg} ${json.code ?? ''}`),
        message: errMsg,
      };
    }

    if (params.platform === 'ocean_engine') {
      if (params.action === 'update_bid') {
        return { ok: false, message: '巨量引擎单组出价调整接口暂未接入，请先在巨量后台操作' };
      }
      // 巨量广告升级版 OpenAPI v3.0 广告（promotion）状态 / 预算更新接口（替代已下线的 v2 ad/update）
      // 严禁对 19 位 promotion_id / project_id 调用 Number(...)，统一走无损 int64 编解码防截断！
      const isStatus = params.action !== 'scale_budget';
      const promoIdStr = String(params.remoteCampaignId || '').trim();

      // 关键防坑闭环：
      // 1) activate 时自动探测并开启父项目（防止广告 ENABLE 但父项目仍 DISABLE 导致 0 曝光空挂）；
      // 2) pause / kill 时必须**先停广告再联动停父项目**（防止 UBMax 项目级预算在单元暂停后继续在途延迟扣费）！
      const resolveOceanParentProjectId = async (): Promise<string> => {
        try {
          const listQs = new URLSearchParams({
            advertiser_id: advId,
            filtering: stringifyOceanJson({ ids: [promoIdStr] }),
            page: '1',
            page_size: '5',
          });
          const listRes = await fetch(`https://api.oceanengine.com/open_api/v3.0/promotion/list/?${listQs.toString()}`, {
            headers: { 'Access-Token': accessToken },
            signal: AbortSignal.timeout(10_000),
          });
          const listJson = parseOceanJson<{
            code?: number;
            data?: { list?: Array<{ promotion_id?: number | string; project_id?: number | string }> };
          }>(await listRes.text());
          const directPid = listJson.data?.list?.[0]?.project_id;
          if (directPid) return String(directPid).trim();
          // 兼容兜底：部分 UBMax 广告 filtering.ids 无返回时无过滤拉近 20 条（巨量 v3.0 上限）精确比对 promotion_id
          const fbQs = new URLSearchParams({ advertiser_id: advId, page: '1', page_size: '20' });
          const fbRes = await fetch(`https://api.oceanengine.com/open_api/v3.0/promotion/list/?${fbQs.toString()}`, {
            headers: { 'Access-Token': accessToken },
            signal: AbortSignal.timeout(10_000),
          });
          const fbJson = parseOceanJson<{
            code?: number;
            data?: { list?: Array<{ promotion_id?: number | string; project_id?: number | string }> };
          }>(await fbRes.text());
          const matched = (fbJson.data?.list || []).find((x) => String(x.promotion_id || '').trim() === promoIdStr);
          return matched?.project_id ? String(matched.project_id).trim() : '';
        } catch {
          return '';
        }
      };

      const syncOceanParentProjectStatus = async (optStatus: 'ENABLE' | 'DISABLE'): Promise<string> => {
        try {
          const parentProjectId = await resolveOceanParentProjectId();
          if (!parentProjectId) return '';
          const pRes = await fetch('https://api.oceanengine.com/open_api/v3.0/project/status/update/', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Access-Token': accessToken },
            body: stringifyOceanJson({
              advertiser_id: advId,
              data: [{ project_id: parentProjectId, opt_status: optStatus }],
            }),
            signal: AbortSignal.timeout(10_000),
          });
          const pJson = parseOceanJson<{
            code?: number;
            message?: string;
            data?: { errors?: Array<{ error_message?: string }> };
          }>(await pRes.text());
          const pSubErr = pJson.data?.errors?.[0]?.error_message;
          const verb = optStatus === 'ENABLE' ? '开启' : '双锁暂停';
          if (pJson.code === 0 && !pSubErr) {
            return `；已同步${verb}父项目 #${parentProjectId}`;
          }
          return `；父项目 #${parentProjectId} ${verb}提示：${pSubErr || pJson.message || `code=${pJson.code}`}`;
        } catch {
          return '';
        }
      };

      let projectSyncNote = '';
      if (params.action === 'activate') {
        projectSyncNote = await syncOceanParentProjectStatus('ENABLE');
      }

      const url = isStatus
        ? 'https://api.oceanengine.com/open_api/v3.0/promotion/status/update/'
        : 'https://api.oceanengine.com/open_api/v3.0/promotion/budget/update/';
      const body = isStatus
        ? {
            advertiser_id: advId,
            data: [
              {
                promotion_id: promoIdStr,
                opt_status: params.action === 'activate' ? 'ENABLE' : 'DISABLE',
              },
            ],
          }
        : {
            advertiser_id: advId,
            data: [{ promotion_id: promoIdStr, budget: params.dailyBudgetCny }],
          };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Access-Token': accessToken },
        body: stringifyOceanJson(body),
        signal: AbortSignal.timeout(10_000),
      });
      const json = parseOceanJson<{
        code?: number;
        message?: string;
        data?: { errors?: Array<{ error_message?: string }> };
      }>(await res.text());
      const subErr = json.data?.errors?.[0]?.error_message;
      if (params.action === 'pause' || params.action === 'kill') {
        projectSyncNote = await syncOceanParentProjectStatus('DISABLE');
      }
      if (json.code === 0 && !subErr) {
        return {
          ok: true,
          message: `已实时下发巨量引擎 v3.0 广告 ${params.remoteCampaignId}（${params.action} · 日预算 ¥${params.dailyBudgetCny}${projectSyncNote}）`,
        };
      }
      const errMsg = subErr || json.message || `code=${json.code}`;
      return {
        ok: false,
        tokenExpired: /token|auth|expire|40105|40102/i.test(`${errMsg} ${json.code ?? ''}`),
        message: errMsg,
      };
    }

    return {
      ok: false,
      message: `平台 ${params.platform} 尚未接入远端写 API`,
    };
  };

  try {
    let token = creds.access_token!;
    let refreshedCreds: UaCredentialsPayload | undefined;
    let attempt = await executeOnce(token);

    if (!attempt.ok && attempt.tokenExpired && creds.refresh_token) {
      const refreshed = await refreshPlatformAccessToken({ platform: params.platform, credentials: creds });
      if (refreshed.ok && refreshed.access_token) {
        token = refreshed.access_token;
        refreshedCreds = {
          ...creds,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || creds.refresh_token,
          token_expires_at: refreshed.expires_at,
        };
        attempt = await executeOnce(token);
      }
    }

    if (attempt.ok) {
      return {
        synced_remote: true,
        mode: 'live_write',
        refreshed_credentials: refreshedCreds,
        note: refreshedCreds ? `[已自动续期 Token] ${attempt.message}` : attempt.message,
      };
    }

    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: attempt.message,
      refreshed_credentials: refreshedCreds,
      note: `${params.platform} 远端下发被拒：${attempt.message}`,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: errMsg,
      note: `${params.platform} 远端下发网络异常：${errMsg}`,
    };
  }
}
