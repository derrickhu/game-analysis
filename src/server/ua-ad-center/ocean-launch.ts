/**
 * AI 投放中心 — 巨量引擎升级版 OpenAPI v3.0 闭环投放执行器与实时状态监控。
 *
 * 核心能力：
 *   1. `inspectOceanEngineAccountReadiness`：只读体检巨量广告主主体状态（识别法人刷脸冻结 vs 可投）、余额、抖音小游戏资产与既有项目/广告；
 *   2. `pushCampaignToOceanEngine`：PIN + 二次确认 + `UA_ENABLE_REMOTE_API_WRITE=1` 三重安全锁，自动 MD5 去重上传视频至巨量素材库 → 建 v3.0 项目与广告（**严格默认 DISABLE 暂停态、¥0 消耗**）→ 回写 GameOS 审计流水；
 *   3. `fetchOceanCampaignRemoteDeliveries`：60s 缓存实时拉取巨量 v3.0 广告审核与投放状态，与腾讯广告同口径展现在 GameOS Web 与小程序「发行」Tab。
 */
import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';
import { getGameDescriptor } from '../../shared/games';
import {
  classifyOceanPromotionStatus,
  formatUaBidSummary,
  type UaCampaignRecord,
  type UaRemoteDeliverySnapshot,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import { listPromoCreatives } from '../publishing-db';
import { ensureUaAdCenterTables, loadAccountCredentials } from './accounts';
import { refreshPlatformAccessToken } from './adapters';
import { encryptCredentialsPayload, verifyApprovalPin } from './crypto';
import { parseOceanJson, stringifyOceanJson } from './ocean-json';
import { cleanNum, cleanStr, mapCampaignRow, recordUaAuditLog, round2 } from './schema';

interface OceanApiResponse<T = Record<string, unknown>> {
  code?: number;
  message?: string;
  request_id?: string;
  data?: T;
}

const OCEAN_STATUS_TTL_MS = 60_000;
const oceanDeliveryCache = new Map<string, { expiresAt: number; data: UaRemoteDeliverySnapshot }>();

export function clearOceanRemoteStatusCache(remoteCampaignId?: string): void {
  if (!remoteCampaignId) {
    oceanDeliveryCache.clear();
    return;
  }
  const needle = String(remoteCampaignId).trim();
  for (const key of Array.from(oceanDeliveryCache.keys())) {
    if (key.endsWith(`:${needle}`)) oceanDeliveryCache.delete(key);
  }
}

export function sanitizeOceanAdName(raw: string, maxLen = 40): string {
  const cleaned = String(raw || '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_\-\s]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return (cleaned || '小游戏_巨量测款').slice(0, maxLen);
}

export async function resolveWorkingOceanAccessToken(accountId: number): Promise<{
  accessToken: string;
  advertiserId: string;
}> {
  const accInfo = await loadAccountCredentials(accountId);
  const advId = cleanStr(accInfo.advertiser_id, 64);
  const creds = accInfo.credentials;
  if (!advId || !creds || !creds.access_token) {
    throw new Error('该巨量广告账户尚未配置有效的 OAuth Access Token');
  }
  const currentToken = creds.access_token;
  const expiresAt = Number(creds.token_expires_at || 0);
  const shouldRefresh = expiresAt > 0 && expiresAt < Date.now() + 5 * 60_000 && Boolean(creds.refresh_token);

  if (!shouldRefresh) {
    return { accessToken: currentToken, advertiserId: advId };
  }

  const refreshed = await refreshPlatformAccessToken({ platform: 'ocean_engine', credentials: creds });
  if (refreshed.ok && refreshed.access_token) {
    const merged = {
      ...creds,
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || creds.refresh_token,
      token_expires_at: refreshed.expires_at,
    };
    const pool = await getMysqlPool();
    await pool
      .query(`UPDATE ua_ad_accounts SET credentials_json = ?, updated_at = ? WHERE id = ?`, [
        encryptCredentialsPayload(merged),
        Date.now(),
        accountId,
      ])
      .catch(() => undefined);
    return { accessToken: refreshed.access_token, advertiserId: advId };
  }
  return { accessToken: currentToken, advertiserId: advId };
}

async function oceanRequest<T = Record<string, unknown>>(params: {
  method: 'GET' | 'POST';
  url: string;
  accessToken: string;
  query?: Record<string, string>;
  jsonBody?: Record<string, unknown>;
  formData?: FormData;
  timeoutMs?: number;
}): Promise<OceanApiResponse<T>> {
  const u = new URL(params.url);
  if (params.query) {
    for (const [k, v] of Object.entries(params.query)) {
      if (v !== undefined && v !== '') u.searchParams.set(k, v);
    }
  }
  const headers: Record<string, string> = { 'Access-Token': params.accessToken };
  let body: BodyInit | undefined;
  if (params.formData) {
    body = params.formData;
  } else if (params.jsonBody) {
    headers['Content-Type'] = 'application/json';
    body = stringifyOceanJson(params.jsonBody);
  }
  const res = await fetch(u.toString(), {
    method: params.method,
    headers,
    body,
    signal: AbortSignal.timeout(params.timeoutMs || 15_000),
  });
  const text = await res.text();
  try {
    return parseOceanJson<OceanApiResponse<T>>(text);
  } catch {
    return { code: res.status || -1, message: text.slice(0, 240) };
  }
}

export interface OceanAccountReadinessReport {
  ok: boolean;
  account_id: number;
  advertiser_id: string;
  advertiser_name: string;
  advertiser_status: string;
  account_enabled: boolean;
  cash_balance_cny: number;
  micro_games: Array<{
    instance_id: string;
    app_id: string;
    name: string;
    audit_status: string;
  }>;
  event_assets: Array<{
    asset_id: string;
    asset_name: string;
    asset_type: string;
  }>;
  recent_projects_count: number;
  recent_promotions_count: number;
  ready_to_push: boolean;
  blockers: string[];
  checked_at: number;
}

/**
 * 只读体检巨量引擎广告主账户的真实投放就绪度（主体状态、现金余额、抖音小游戏资产、项目/广告列表）。
 * 严格零写操作、零消耗。
 */
export async function inspectOceanEngineAccountReadiness(
  accountId: number,
  gameKey?: string,
): Promise<OceanAccountReadinessReport> {
  await ensureUaAdCenterTables();
  const { accessToken, advertiserId } = await resolveWorkingOceanAccessToken(accountId);
  const targetAppId = gameKey ? getGameDescriptor(gameKey)?.douyinAppId || '' : '';

  type OceanAdvInfoItem = { id?: number | string; name?: string; status?: string };
  const [infoRes, fundRes, microRes, assetRes, projRes, promoRes] = await Promise.all([
    oceanRequest<OceanAdvInfoItem[] | { list?: OceanAdvInfoItem[] }>({
      method: 'GET',
      url: 'https://ad.oceanengine.com/open_api/2/advertiser/info/',
      accessToken,
      query: {
        advertiser_ids: JSON.stringify([Number(advertiserId) || advertiserId]),
        fields: JSON.stringify(['id', 'name', 'status']),
      },
    }),
    oceanRequest<{ cash?: number; valid_cash?: number; balance?: number }>({
      method: 'GET',
      url: 'https://ad.oceanengine.com/open_api/2/advertiser/fund/get/',
      accessToken,
      query: { advertiser_id: advertiserId },
    }),
    oceanRequest<{
      list?: Array<{
        instance_id?: number | string;
        app_id?: string;
        name?: string;
        audit_status?: string;
      }>;
    }>({
      method: 'GET',
      url: 'https://api.oceanengine.com/open_api/v3.0/tools/micro_game/list/',
      accessToken,
      query: { advertiser_id: advertiserId, page: '1', page_size: '20' },
    }).catch(() => ({ code: -1, data: { list: [] } }) as OceanApiResponse<{ list?: [] }>),
    oceanRequest<{
      list?: Array<{ asset_id?: number | string; asset_name?: string; asset_type?: string }>;
    }>({
      method: 'GET',
      url: 'https://ad.oceanengine.com/open_api/2/tools/event/assets/get/',
      accessToken,
      query: { advertiser_id: advertiserId, asset_type: 'MINI_PROGRAME', page: '1', page_size: '20' },
    }).catch(() => ({ code: -1, data: { list: [] } }) as OceanApiResponse<{ list?: [] }>),
    oceanRequest<{ list?: Array<{ project_id?: number | string }> }>({
      method: 'GET',
      url: 'https://api.oceanengine.com/open_api/v3.0/project/list/',
      accessToken,
      query: { advertiser_id: advertiserId, page: '1', page_size: '10' },
    }).catch(() => ({ code: -1, data: { list: [] } }) as OceanApiResponse<{ list?: [] }>),
    oceanRequest<{ list?: Array<{ promotion_id?: number | string }> }>({
      method: 'GET',
      url: 'https://api.oceanengine.com/open_api/v3.0/promotion/list/',
      accessToken,
      query: { advertiser_id: advertiserId, page: '1', page_size: '20' },
    }).catch(() => ({ code: -1, data: { list: [] } }) as OceanApiResponse<{ list?: [] }>),
  ]);

  // 巨量 /open_api/2/advertiser/info/ 返回的 data 通常是直接数组 [{ id, name, status }]，同时兼容 { list: [...] }
  const infoList = Array.isArray(infoRes.data) ? infoRes.data : infoRes.data?.list;
  const advInfo = Array.isArray(infoList) ? infoList[0] : undefined;
  const advStatus = cleanStr(advInfo?.status || (infoRes.code === 0 ? 'UNKNOWN' : `API_ERR_${infoRes.code}`), 64);
  const accountEnabled = advStatus === 'STATUS_ENABLE';
  const cashBalance = round2(
    cleanNum(fundRes.data?.valid_cash ?? fundRes.data?.cash ?? fundRes.data?.balance, 0),
  );

  const microGames = (microRes.data?.list || []).map((g) => ({
    instance_id: String(g.instance_id || ''),
    app_id: cleanStr(g.app_id, 64),
    name: cleanStr(g.name, 128),
    audit_status: cleanStr(g.audit_status, 64),
  }));
  const eventAssets = (assetRes.data?.list || []).map((a) => ({
    asset_id: String(a.asset_id || ''),
    asset_name: cleanStr(a.asset_name, 128),
    asset_type: cleanStr(a.asset_type, 64),
  }));

  const blockers: string[] = [];
  if (!accountEnabled) {
    blockers.push(
      `巨量广告主主体状态为 ${advStatus}（非 STATUS_ENABLE，需先完成法定代表人 30 秒扫码刷脸解封后方可真金开投）`,
    );
  }
  if (cashBalance < 50) {
    blockers.push(`巨量账户可用现金余额 ¥${cashBalance.toFixed(2)} 不足 ¥50 测款底线`);
  }
  if (targetAppId && microGames.length > 0 && !microGames.some((g) => g.app_id === targetAppId)) {
    blockers.push(`巨量小游戏资产列表中暂未发现目标抖音小游戏 ${targetAppId}，需在巨量资产中心关联该小游戏`);
  }

  return {
    ok: true,
    account_id: accountId,
    advertiser_id: advertiserId,
    advertiser_name: cleanStr(advInfo?.name, 128),
    advertiser_status: advStatus,
    account_enabled: accountEnabled,
    cash_balance_cny: cashBalance,
    micro_games: microGames,
    event_assets: eventAssets,
    recent_projects_count: (projRes.data?.list || []).length,
    recent_promotions_count: (promoRes.data?.list || []).length,
    ready_to_push: blockers.length === 0,
    blockers,
    checked_at: Date.now(),
  };
}

/**
 * 实时只读拉取巨量引擎 v3.0 广告（promotion）审核与投放状态，与腾讯广告同口径汇入 GameOS 驾驶舱与小程序「发行」Tab。
 */
export async function fetchOceanCampaignRemoteDeliveries(
  campaigns: UaCampaignRecord[],
  options?: { force?: boolean },
): Promise<Map<number, UaRemoteDeliverySnapshot>> {
  const out = new Map<number, UaRemoteDeliverySnapshot>();
  const targets = campaigns.filter(
    (c) => c.platform === 'ocean_engine' && c.remote_campaign_id && c.account_id && c.status !== 'killed',
  );
  if (!targets.length) return out;

  const now = Date.now();
  const force = Boolean(options?.force);

  const byAcc = new Map<number, UaCampaignRecord[]>();
  for (const camp of targets) {
    const cacheKey = `${camp.account_id}:${camp.remote_campaign_id}`;
    const cached = !force ? oceanDeliveryCache.get(cacheKey) : undefined;
    if (cached && cached.expiresAt > now) {
      out.set(camp.id, cached.data);
      continue;
    }
    const list = byAcc.get(camp.account_id!) || [];
    list.push(camp);
    byAcc.set(camp.account_id!, list);
  }
  if (byAcc.size === 0) return out;

  await Promise.all(
    Array.from(byAcc.entries()).map(async ([accId, camps]) => {
      let tokenInfo: { accessToken: string; advertiserId: string };
      try {
        tokenInfo = await resolveWorkingOceanAccessToken(accId);
      } catch {
        return;
      }

      const promoIds = camps
        .map((c) => String(c.remote_campaign_id || '').trim())
        .filter((s) => /^\d+$/.test(s));
      if (!promoIds.length) return;

      try {
        type OceanPromoRow = {
          id?: number | string;
          promotion_id?: number | string;
          promotion_name?: string;
          opt_status?: string;
          status?: string;
          status_first?: string;
          status_second?: string[] | string;
          budget?: number;
          bid?: number;
          deep_cpabid?: number;
          roi_goal?: number;
        };
        // 巨量 v3.0 promotion/list 的 page_size 上限为 10~20（传 50 会被 40002 拒收），先按无过滤拉 20 条精确匹配
        let res = await oceanRequest<{ list?: OceanPromoRow[] }>({
          method: 'GET',
          url: 'https://api.oceanengine.com/open_api/v3.0/promotion/list/',
          accessToken: tokenInfo.accessToken,
          query: {
            advertiser_id: tokenInfo.advertiserId,
            page: '1',
            page_size: '20',
          },
        });
        if (res.code !== 0 || !(res.data?.list && res.data.list.length > 0)) {
          res = await oceanRequest<{ list?: OceanPromoRow[] }>({
            method: 'GET',
            url: 'https://api.oceanengine.com/open_api/v3.0/promotion/list/',
            accessToken: tokenInfo.accessToken,
            query: {
              advertiser_id: tokenInfo.advertiserId,
              filtering: stringifyOceanJson({ ids: promoIds }),
              page: '1',
              page_size: '10',
            },
          });
        }
        if (res.code !== 0) {
          console.warn(`[ocean-launch] promotion/list failed acc=${accId}: code=${res.code} msg=${res.message || ''}`);
        }
        const byPromoId = new Map<string, OceanPromoRow>();
        for (const item of res.data?.list || []) {
          const rid = item.promotion_id ?? item.id;
          if (rid) byPromoId.set(String(rid), item);
        }

        for (const camp of camps) {
          const pid = String(camp.remote_campaign_id || '').trim();
          const row = byPromoId.get(pid);
          if (!row) continue;
          const cls = classifyOceanPromotionStatus({
            optStatus: row.opt_status,
            statusFirst: row.status_first,
            statusSecond: row.status_second,
            status: row.status,
          });
          const bidAmountFen = row.bid !== undefined && row.bid !== null ? Math.round(Number(row.bid) * 100) : null;
          const deepBidFen =
            row.deep_cpabid !== undefined && row.deep_cpabid !== null && Number(row.deep_cpabid) > 0
              ? Math.round(Number(row.deep_cpabid) * 100)
              : null;
          const expectedRoi =
            row.roi_goal !== undefined && row.roi_goal !== null && Number(row.roi_goal) > 0
              ? Number(row.roi_goal)
              : null;
          const bidMeta = formatUaBidSummary({
            bidAmountFen,
            expectedRoi,
            deepBidAmountFen: deepBidFen,
            fallbackBidStrategy: camp.bid_strategy,
          });
          const snap: UaRemoteDeliverySnapshot = {
            platform: 'ocean_engine',
            remote_campaign_id: pid,
            configured_status: cleanStr(row.opt_status, 32),
            system_status: cleanStr(row.status_first || row.status, 64),
            delivery_badge: cls.badge,
            delivery_label: cls.label,
            daily_budget_cny: row.budget !== undefined ? round2(Number(row.budget)) : camp.daily_budget_cny,
            begin_date: '',
            end_date: '',
            bid_amount_fen: bidAmountFen,
            optimization_goal_label: bidMeta.goal_label || undefined,
            expected_roi: expectedRoi,
            deep_bid_amount_fen: deepBidFen,
            bid_summary: bidMeta.summary || undefined,
            creatives_total: camp.creative_ids.length,
            creatives_approved: cls.badge === 'approved' ? camp.creative_ids.length : 0,
            creatives_pending: cls.badge === 'pending' ? camp.creative_ids.length : 0,
            creatives_rejected: cls.badge === 'rejected' ? camp.creative_ids.length : 0,
            creatives: [],
            fetched_at: Date.now(),
          };
          oceanDeliveryCache.set(`${accId}:${pid}`, { expiresAt: Date.now() + OCEAN_STATUS_TTL_MS, data: snap });
          out.set(camp.id, snap);
        }
      } catch {
        // 远端状态拉取超时不影响主概览
      }
    }),
  );

  return out;
}

async function uploadCreativeVideoToOcean(params: {
  advertiserId: string;
  accessToken: string;
  creativeId: string;
  videoUrl: string;
}): Promise<{ video_id: string; signature: string; reused: boolean }> {
  const dlRes = await fetch(params.videoUrl, { signal: AbortSignal.timeout(45_000) });
  if (!dlRes.ok) {
    throw new Error(`下载素材视频失败 (${params.creativeId} · HTTP ${dlRes.status})`);
  }
  const buf = Buffer.from(await dlRes.arrayBuffer());
  const signature = crypto.createHash('md5').update(buf).digest('hex');

  // 1) 按 MD5 签名优先复用巨量素材库已有视频，避免重复上传
  const existing = await oceanRequest<{ list?: Array<{ id?: string; signature?: string }> }>({
    method: 'GET',
    url: 'https://ad.oceanengine.com/open_api/2/file/video/get/',
    accessToken: params.accessToken,
    query: {
      advertiser_id: params.advertiserId,
      filtering: JSON.stringify({ signatures: [signature] }),
      page: '1',
      page_size: '5',
    },
  });
  const hit = existing.data?.list?.[0];
  if (existing.code === 0 && hit?.id) {
    return { video_id: String(hit.id), signature, reused: true };
  }

  // 2) 未命中则上传至巨量广告视频库
  const form = new FormData();
  form.append('advertiser_id', params.advertiserId);
  form.append('upload_type', 'UPLOAD_BY_FILE');
  form.append('video_signature', signature);
  form.append('filename', `${sanitizeOceanAdName(params.creativeId, 32)}.mp4`);
  form.append('video_file', new Blob([buf], { type: 'video/mp4' }), `${sanitizeOceanAdName(params.creativeId, 32)}.mp4`);

  const upRes = await oceanRequest<{ video_id?: string }>({
    method: 'POST',
    url: 'https://ad.oceanengine.com/open_api/2/file/video/ad/',
    accessToken: params.accessToken,
    formData: form,
    timeoutMs: 90_000,
  });
  if (upRes.code !== 0 || !upRes.data?.video_id) {
    throw new Error(`巨量视频上传失败 (${params.creativeId}): ${upRes.message || `code=${upRes.code}`}`);
  }
  return { video_id: String(upRes.data.video_id), signature, reused: false };
}

/**
 * 一键闭环推送 GameOS 巨量草案至巨量引擎 v3.0（自动传片/MD5复用 + 建项目与广告；**严格默认 DISABLE 暂停态 ¥0 消耗**）。
 * 强校验：confirmed=true + UA_APPROVAL_PIN + UA_ENABLE_REMOTE_API_WRITE=1 + 主体 STATUS_ENABLE + 预算不超户硬顶。
 */
export async function pushCampaignToOceanEngine(input: {
  campaignId: number;
  confirmed?: boolean;
  approvalPin?: string;
  launchActive?: boolean;
  bidAmountCny?: number;
  roiGoal?: number;
  adTitles?: string[];
  actor?: string;
}): Promise<{
  ok: true;
  campaign: UaCampaignRecord;
  project_id: string;
  promotion_id: string;
  operation: 'ENABLE' | 'DISABLE';
  uploaded_videos: Array<{ creative_id: string; video_id: string; reused: boolean }>;
  note: string;
}> {
  if (!isMysqlMode()) throw new Error('当前非 MySQL 模式，不支持远端闭环建单');
  if (!input.confirmed) {
    throw new Error('财务安全拦截：推巨量建单须经显式人工二次确认（confirmed=true）');
  }
  if (!verifyApprovalPin(input.approvalPin)) {
    throw new Error('审批二次口令（UA_APPROVAL_PIN）校验失败，拒绝推巨量建单');
  }
  if (process.env.UA_ENABLE_REMOTE_API_WRITE !== '1') {
    throw new Error('服务端尚未开启 UA_ENABLE_REMOTE_API_WRITE=1（当前处于安全观察态），禁止实盘推巨量建单');
  }

  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`,
    [input.campaignId],
  );
  if (!campRows[0]) throw new Error(`投放计划 #${input.campaignId} 不存在`);
  const camp = mapCampaignRow(campRows[0]);
  if (camp.platform !== 'ocean_engine') {
    throw new Error(`计划 #${camp.id} 渠道为 ${camp.platform}，不能走巨量建单通道`);
  }
  if (!camp.account_id) throw new Error('该计划尚未绑定巨量广告主账户');
  if (camp.remote_campaign_id) {
    throw new Error(`计划 #${camp.id} 已关联巨量广告 ID ${camp.remote_campaign_id}，避免重复建单`);
  }

  // 严格复核账户硬顶与巨量主体解封状态（Fail-Closed，多游戏共享巨量户时校验累计在投预算总硬顶）
  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT daily_budget_cap_cny FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
    [camp.account_id],
  );
  const accountCap = Number(accRows[0]?.daily_budget_cap_cny || 100);
  if (camp.daily_budget_cny > accountCap) {
    throw new Error(`计划日预算 ¥${camp.daily_budget_cny} 超过该巨量户日硬顶 ¥${accountCap}，已拦截`);
  }
  if (input.launchActive) {
    const [activeRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COALESCE(SUM(daily_budget_cny), 0) AS total_budget
         FROM ua_campaigns
        WHERE account_id = ? AND status = 'active' AND id <> ?`,
      [camp.account_id, camp.id],
    );
    const otherActiveSum = Number(activeRows[0]?.total_budget || 0);
    if (otherActiveSum + camp.daily_budget_cny > accountCap + 0.001) {
      throw new Error(
        `多游戏共享巨量户累计日预算将达 ¥${(otherActiveSum + camp.daily_budget_cny).toFixed(0)}（其他在投 ¥${otherActiveSum.toFixed(0)} + 本计划 ¥${camp.daily_budget_cny.toFixed(0)}），超过账户日硬顶 ¥${accountCap}，已拦截`,
      );
    }
  }

  const readiness = await inspectOceanEngineAccountReadiness(camp.account_id, camp.game_key);
  if (!readiness.account_enabled) {
    throw new Error(
      `巨量主体尚未解封（当前 ${readiness.advertiser_status}）：请先完成法定代表人 30 秒扫码刷脸认证后再推远端建单`,
    );
  }

  const desc = getGameDescriptor(camp.game_key);
  const douyinAppId = desc?.douyinAppId || '';
  if (!douyinAppId) {
    throw new Error(`游戏 ${camp.game_key} 尚未配置抖音小游戏 AppID，无法推巨量小游戏投放`);
  }
  const matchedMicroGame = readiness.micro_games.find((g) => g.app_id === douyinAppId);
  if (!matchedMicroGame?.instance_id) {
    throw new Error(
      `巨量小游戏资产列表中未找到 ${desc?.displayName || camp.game_key} (${douyinAppId})，请先在巨量资产中心关联该抖音小游戏实例`,
    );
  }

  const { accessToken, advertiserId } = await resolveWorkingOceanAccessToken(camp.account_id);

  // 1) 从 GameOS 素材库解析视频并 MD5 去重上传至巨量
  const allCreatives = await listPromoCreatives({ gameKey: camp.game_key, limit: 80 });
  const chosenCreatives = camp.creative_ids
    .map((cid) => allCreatives.find((c) => c.creative_id === cid))
    .filter((c): c is NonNullable<typeof c> => Boolean(c && c.preview_url));
  if (!chosenCreatives.length) {
    throw new Error('该巨量计划尚未挂载具备可下载视频 URL 的素材，请先选择赢家视频素材');
  }

  const uploadedVideos: Array<{ creative_id: string; video_id: string; reused: boolean; title: string }> = [];
  for (const cr of chosenCreatives.slice(0, 3)) {
    const up = await uploadCreativeVideoToOcean({
      advertiserId,
      accessToken,
      creativeId: cr.creative_id,
      videoUrl: cr.preview_url,
    });
    uploadedVideos.push({
      creative_id: cr.creative_id,
      video_id: up.video_id,
      reused: up.reused,
      title: cleanStr(cr.title || `${desc?.displayName || camp.game_key} 免下载即玩`, 40),
    });
  }

  // 2) 创建巨量 v3.0 项目（默认严格 DISABLE 暂停态，零消耗！纯 IAA 小步慢跑：默认 ¥0.30、排除穿山甲、仅白天 07:00-24:00）
  const operation: 'ENABLE' | 'DISABLE' = input.launchActive ? 'ENABLE' : 'DISABLE';
  const todayKey = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const endDate = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
  const maxSafeBidCny = camp.pool_type === 'test_pool' ? 0.5 : 1.5;
  const bidCny = round2(Math.max(0.1, Math.min(maxSafeBidCny, cleanNum(input.bidAmountCny, camp.target_cpi_cny || 0.3))));
  const daytimeScheduleMask = `${'0'.repeat(14)}${'1'.repeat(34)}`.repeat(7);

  const projectPayload: Record<string, unknown> = {
    advertiser_id: String(advertiserId).trim(),
    operation,
    landing_type: 'MICRO_GAME',
    marketing_goal: 'VIDEO_AND_IMAGE',
    ad_type: 'ALL',
    delivery_mode: 'MANUAL',
    name: `${sanitizeOceanAdName(camp.campaign_name, 34)}_${todayKey.slice(5).replace('-', '')}`,
    micro_promotion_type: 'BYTE_GAME',
    related_product: { product_setting: 'NO_MAP' },
    optimize_goal: {
      external_action: 'AD_CONVERT_TYPE_ACTIVE_REGISTER',
      ...(input.roiGoal && input.roiGoal > 0
        ? { deep_external_action: 'AD_CONVERT_TYPE_LT_ROI' }
        : {}),
    },
    // 纯 IAA 防穿山甲高价误触红线：默认仅投抖音主站信息流（MANUAL + INVENTORY_AWEME_FEED），严禁新户裸跑通投智选
    delivery_range: {
      inventory_catalog: 'MANUAL',
      inventory_type: ['INVENTORY_AWEME_FEED'],
    },
    delivery_setting: {
      schedule_type: 'SCHEDULE_START_END',
      start_time: todayKey,
      end_time: endDate,
      schedule_time: daytimeScheduleMask,
      budget_mode: 'BUDGET_MODE_DAY',
      budget: camp.daily_budget_cny,
      pricing: 'PRICING_OCPM',
      bid_type: 'CUSTOM',
      cpa_bid: bidCny,
      ...(input.roiGoal && input.roiGoal > 0 ? { roi_goal: round2(input.roiGoal) } : {}),
    },
  };

  const projRes = await oceanRequest<{ project_id?: number | string }>({
    method: 'POST',
    url: 'https://api.oceanengine.com/open_api/v3.0/project/create/',
    accessToken,
    jsonBody: projectPayload,
  });
  if (projRes.code !== 0 || !projRes.data?.project_id) {
    throw new Error(`巨量 v3.0 建项目失败：${projRes.message || `code=${projRes.code}`}`);
  }
  const projectId = String(projRes.data.project_id);

  // 3) 创建巨量 v3.0 广告（挂载抖音小游戏实例 + 已传视频；同样严格 DISABLE 暂停态！）
  const titles = (input.adTitles && input.adTitles.length ? input.adTitles : uploadedVideos.map((v) => v.title))
    .map((t) => cleanStr(t, 45))
    .filter(Boolean)
    .slice(0, 5);

  const promoPayload: Record<string, unknown> = {
    advertiser_id: String(advertiserId).trim(),
    project_id: String(projectId).trim(),
    operation,
    name: `${sanitizeOceanAdName(camp.campaign_name, 30)}_AD`,
    budget_mode: 'BUDGET_MODE_DAY',
    budget: camp.daily_budget_cny,
    cpa_bid: bidCny,
    ...(input.roiGoal && input.roiGoal > 0 ? { roi_goal: round2(input.roiGoal) } : {}),
    promotion_materials: {
      video_material_list: uploadedVideos.map((v) => ({
        image_mode: 'CREATIVE_IMAGE_MODE_VIDEO_VERTICAL',
        video_id: v.video_id,
      })),
      title_material_list: titles.map((title) => ({ title })),
      mini_program_info: {
        app_id: douyinAppId,
        instance_id: String(matchedMicroGame.instance_id).trim(),
      },
      call_to_action_buttons: ['立即玩'],
    },
  };

  const promoRes = await oceanRequest<{ promotion_id?: number | string }>({
    method: 'POST',
    url: 'https://api.oceanengine.com/open_api/v3.0/promotion/create/',
    accessToken,
    jsonBody: promoPayload,
  });
  if (promoRes.code !== 0 || !promoRes.data?.promotion_id) {
    throw new Error(`巨量 v3.0 建广告失败（项目 #${projectId} 已建为暂停态）：${promoRes.message || `code=${promoRes.code}`}`);
  }
  const promotionId = String(promoRes.data.promotion_id);

  // 4) 回写 GameOS 计划与审计流水（同步把 project_id 与 micro_game instance_id 写入 targeting_json，确保多游戏分账与启停闭环）
  const now = Date.now();
  const nextStatus = operation === 'ENABLE' ? 'active' : 'approved_paused';
  const mergedTargeting = {
    ...(camp.targeting || {}),
    ocean_project_id: projectId,
    ocean_promotion_id: promotionId,
    ocean_micro_game_instance_id: String(matchedMicroGame.instance_id),
    ocean_micro_game_app_id: douyinAppId,
  };
  const noteText = `闭环推巨量 v3.0 建单成功：project_id=${projectId}, promotion_id=${promotionId}，挂载 ${uploadedVideos.length} 条视频，远端态=${operation}（日预算 ¥${camp.daily_budget_cny}）`;
  await pool.query(
    `UPDATE ua_campaigns
        SET remote_campaign_id = ?,
            status = ?,
            targeting_json = ?,
            approved_by = ?,
            approved_at = COALESCE(approved_at, ?),
            launched_at = CASE WHEN ? = 'active' THEN COALESCE(launched_at, ?) ELSE launched_at END,
            notes = CONCAT(IF(notes = '', '', CONCAT(notes, ' | ')), ?),
            updated_at = ?
      WHERE id = ?`,
    [
      promotionId,
      nextStatus,
      JSON.stringify(mergedTargeting),
      cleanStr(input.actor || '负责人', 64),
      now,
      nextStatus,
      now,
      cleanStr(noteText, 480),
      now,
      camp.id,
    ],
  );

  await recordUaAuditLog({
    entity_type: 'campaign',
    entity_id: camp.id,
    action: 'push_remote_ocean_promotion',
    actor: cleanStr(input.actor || '负责人', 64),
    after: {
      project_id: projectId,
      promotion_id: promotionId,
      operation,
      daily_budget_cny: camp.daily_budget_cny,
      bid_cny: bidCny,
      uploaded_videos: uploadedVideos.map((v) => ({ creative_id: v.creative_id, video_id: v.video_id, reused: v.reused })),
    },
    note: noteText,
  });

  clearOceanRemoteStatusCache(promotionId);
  const [freshRows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`, [
    camp.id,
  ]);
  return {
    ok: true,
    campaign: mapCampaignRow(freshRows[0]),
    project_id: projectId,
    promotion_id: promotionId,
    operation,
    uploaded_videos: uploadedVideos.map((v) => ({ creative_id: v.creative_id, video_id: v.video_id, reused: v.reused })),
    note: noteText,
  };
}
