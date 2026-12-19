/**
 * 腾讯广告 15 天投手实名认证托管（user_token）、闭环传片建组挂创意，以及单素材级真实效果赛马回写。
 *
 * 严格遵循资金与隐私安全红线：
 * 1. `user_token` 统一走 `UA_CREDENTIALS_SECRET` AES-256-GCM 静态加密入库，绝不明文落盘或透传前端；
 * 2. 一键推送腾讯建组默认创建 `AD_STATUS_SUSPEND`（暂停草稿态，¥0 消耗），且必须经显式 `confirmed: true` 与资金硬顶校验；
 * 3. 单素材级赛马严禁伪造播放/点击，全部来自腾讯广告 `v3.0/daily_reports/get`（`REPORT_LEVEL_DYNAMIC_CREATIVE`）真实数据。
 */
import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';
import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY,
  MIN_DAILY_BUDGET_CNY,
  classifyTencentAdgroupStatus,
  classifyTencentCreativeStatus,
  evaluateCreativeRaceVerdict,
  formatUaBidSummary,
  validateAccountTotalBudgetCap,
  type UaCampaignRecord,
  type UaCreativeRaceItem,
  type UaOperatorSessionRecord,
  type UaRemoteCreativeReviewItem,
  type UaRemoteDeliverySnapshot,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import { replaceTencentAdsDailyReportRawRows, type TencentAdsDailyReportRawRow } from '../ltv-db';
import { getOcpxGateStatus, listPromoCreatives } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { ensureUaAdCenterTables, loadAccountCredentials } from './accounts';
import { refreshPlatformAccessToken } from './adapters';
import {
  decryptCredentialsPayload,
  encryptCredentialsPayload,
  maskCredentialsForClient,
  verifyApprovalPin,
} from './crypto';
import {
  addDays,
  cleanNum,
  cleanStr,
  mapCampaignRow,
  parseJsonSafe,
  recordUaAuditLog,
  round2,
  round4,
} from './schema';

const TENCENT_USER_AUTH_BASE = 'https://ad.qq.com/account-center/single/user-authorize';
const OCPX_UNREADY_MAX_CASH_BUDGET_CNY = 300;
const FIFTEEN_DAYS_MS = 15 * 24 * 3600 * 1000;

/**
 * 安全 URL 解码腾讯回调返回的 `user_token`：
 * 腾讯文档特别提醒若发现末尾残留 `%3D` / `%2B` / `%2F` 说明未完成二次解码，必须解码干净再传 OpenAPI。
 */
export function normalizeTencentUserToken(raw: string): string {
  let s = String(raw || '').trim();
  if (!s) return '';
  for (let i = 0; i < 2; i += 1) {
    if (!/%[0-9A-Fa-f]{2}/.test(s)) break;
    try {
      const decoded = decodeURIComponent(s);
      if (decoded === s) break;
      s = decoded;
    } catch {
      break;
    }
  }
  return s.trim();
}

/**
 * 构造腾讯广告官方投手实名认证组件链接（一次微信扫码有效期 15 天）。
 */
export function buildTencentUserAuthorizeUrl(params: {
  redirectUri: string;
  state: string;
}): { ok: true; authorize_url: string } | { ok: false; error: string } {
  const redirect = cleanStr(params.redirectUri, 512);
  const state = cleanStr(params.state, 512);
  if (!redirect || !/^https?:\/\//.test(redirect)) {
    return { ok: false, error: '回调地址 redirect_uri 无效' };
  }
  const u = new URL(TENCENT_USER_AUTH_BASE);
  u.searchParams.set('redirect_uri', redirect);
  if (state) u.searchParams.set('state', state);
  return { ok: true, authorize_url: u.toString() };
}

/**
 * 清洗腾讯广告 v3.0 广告组 / 动态创意名称：剔除 `/`、引号、括号等易触发 18006 报错的字符，仅保留中英文、数字、下划线与连字符。
 */
export function sanitizeTencentAdName(raw: string, maxLen = 50): string {
  return String(raw || '')
    .replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen) || 'GameOS_Ad';
}

function mapOperatorRow(row: mysql.RowDataPacket): UaOperatorSessionRecord {
  const now = Date.now();
  const expireMs = row.expire_time_ms ? Number(row.expire_time_ms) : null;
  const userStatus = Number(row.user_status || 0);
  const hasToken = Boolean(cleanStr(row.user_token_enc, 2048));
  const isValid = userStatus === 2 && hasToken && (!expireMs || expireMs > now + 60_000);
  const daysRemaining =
    expireMs && expireMs > now ? round2((expireMs - now) / (24 * 3600 * 1000)) : expireMs ? 0 : null;
  return {
    id: Number(row.id),
    platform: 'tencent_ads',
    operator_name: cleanStr(row.operator_name, 64),
    operator_wechat: cleanStr(row.operator_wechat, 64),
    operator_phone: cleanStr(row.operator_phone, 32),
    operator_role: cleanStr(row.operator_role, 32) || 'media_buyer',
    bound_advertiser_ids: parseJsonSafe<string[]>(row.bound_advertiser_ids_json, []).filter(Boolean),
    user_status: userStatus,
    user_token_masked: cleanStr(row.user_token_masked, 64),
    token_configured: hasToken,
    is_valid: isValid,
    days_remaining: daysRemaining,
    expire_time_ms: expireMs,
    last_verified_at: row.last_verified_at ? Number(row.last_verified_at) : null,
    notes: cleanStr(row.notes, 512),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

export async function listTencentOperatorSessions(): Promise<UaOperatorSessionRecord[]> {
  if (!isMysqlMode()) return [];
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_operator_sessions WHERE platform = 'tencent_ads' ORDER BY user_status DESC, expire_time_ms DESC, id DESC`,
  );
  return rows.map(mapOperatorRow);
}

export async function upsertTencentOperatorSession(input: {
  operator_name: string;
  operator_wechat?: string;
  operator_phone?: string;
  operator_role?: string;
  bound_advertiser_ids?: string[];
  user_status: number;
  user_token?: string;
  expire_time_sec?: number | null;
  notes?: string;
  actor?: string;
}): Promise<UaOperatorSessionRecord> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const name = cleanStr(input.operator_name, 64);
  if (!name) throw new Error('请填写投手姓名或花名');
  const wechat = cleanStr(input.operator_wechat, 64);
  const phone = cleanStr(input.operator_phone, 32);
  const role = cleanStr(input.operator_role, 32) || 'media_buyer';
  const advIds = Array.from(
    new Set((input.bound_advertiser_ids || []).map((x) => cleanStr(x, 64)).filter(Boolean)),
  );
  const now = Date.now();
  const decodedToken = normalizeTencentUserToken(input.user_token || '');
  const userStatus = Math.trunc(Number(input.user_status || 0));
  const expireMs =
    input.expire_time_sec && Number(input.expire_time_sec) > 0
      ? Number(input.expire_time_sec) > 1e12
        ? Math.trunc(Number(input.expire_time_sec))
        : Math.trunc(Number(input.expire_time_sec) * 1000)
      : decodedToken
        ? now + FIFTEEN_DAYS_MS
        : null;

  const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_operator_sessions WHERE platform = 'tencent_ads' AND operator_name = ? LIMIT 1`,
    [name],
  );
  const existing = existingRows[0];

  const tokenEnc = decodedToken
    ? encryptCredentialsPayload({ access_token: decodedToken })
    : existing?.user_token_enc || '';
  const tokenMasked = decodedToken
    ? maskCredentialsForClient({ access_token: decodedToken }).access_token || '***'
    : cleanStr(existing?.user_token_masked, 64);
  const finalStatus = decodedToken && userStatus === 0 ? 2 : userStatus || Number(existing?.user_status || 0);
  const finalExpire = expireMs || (existing?.expire_time_ms ? Number(existing.expire_time_ms) : null);
  const notes = cleanStr(input.notes, 512) || cleanStr(existing?.notes, 512);

  let rowId: number;
  if (existing) {
    rowId = Number(existing.id);
    await pool.query(
      `UPDATE ua_operator_sessions
          SET operator_wechat = COALESCE(NULLIF(?, ''), operator_wechat),
              operator_phone = COALESCE(NULLIF(?, ''), operator_phone),
              operator_role = ?,
              bound_advertiser_ids_json = ?,
              user_status = ?,
              user_token_enc = ?,
              user_token_masked = ?,
              expire_time_ms = ?,
              last_verified_at = ?,
              notes = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        wechat,
        phone,
        role,
        JSON.stringify(advIds.length ? advIds : parseJsonSafe<string[]>(existing.bound_advertiser_ids_json, [])),
        finalStatus,
        tokenEnc,
        tokenMasked,
        finalExpire,
        decodedToken ? now : existing.last_verified_at || now,
        notes,
        now,
        rowId,
      ],
    );
  } else {
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `INSERT INTO ua_operator_sessions (
         platform, operator_name, operator_wechat, operator_phone, operator_role,
         bound_advertiser_ids_json, user_status, user_token_enc, user_token_masked,
         expire_time_ms, last_verified_at, notes, created_at, updated_at
       ) VALUES ('tencent_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        name,
        wechat,
        phone,
        role,
        JSON.stringify(advIds),
        finalStatus,
        tokenEnc,
        tokenMasked,
        finalExpire,
        decodedToken ? now : null,
        notes,
        now,
        now,
      ],
    );
    rowId = Number(res.insertId);
  }

  await recordUaAuditLog({
    entity_type: 'operator',
    entity_id: rowId,
    action: decodedToken ? 'tencent_user_token_verified' : 'tencent_operator_profile_saved',
    actor: input.actor || name,
    after: {
      operator_name: name,
      operator_role: role,
      user_status: finalStatus,
      expire_time_ms: finalExpire,
      bound_advertiser_ids: advIds,
    },
    note: decodedToken
      ? `腾讯广告投手「${name}」已完成实名认证（user_status=${finalStatus}），令牌有效期 15 天`
      : `登记腾讯广告投手资料「${name}」（待微信扫码完成 15 天实名令牌绑定）`,
  });

  const [fresh] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_operator_sessions WHERE id = ? LIMIT 1`,
    [rowId],
  );
  return mapOperatorRow(fresh[0]);
}

export async function deleteTencentOperatorSession(id: number, actor = 'owner'): Promise<boolean> {
  if (!isMysqlMode()) return false;
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM ua_operator_sessions WHERE id = ? AND platform = 'tencent_ads'`,
    [id],
  );
  if (res.affectedRows > 0) {
    await recordUaAuditLog({
      entity_type: 'operator',
      entity_id: id,
      action: 'delete_operator',
      actor,
      note: `移除腾讯广告投手实名会话 #${id}`,
    });
  }
  return res.affectedRows > 0;
}

/**
 * 解析当前针对指定腾讯广告主 ID 有效的实名 `user_token`（优先精确匹配绑定广告主，其次通配所有户的最新有效投手）。
 */
export async function resolveActiveTencentUserToken(advertiserId?: string): Promise<{
  operatorId: number;
  operatorName: string;
  userToken: string;
  expireTimeMs: number | null;
} | null> {
  if (!isMysqlMode()) return null;
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_operator_sessions
      WHERE platform = 'tencent_ads'
        AND user_status = 2
        AND user_token_enc IS NOT NULL
        AND user_token_enc <> ''
        AND (expire_time_ms IS NULL OR expire_time_ms > ?)
      ORDER BY expire_time_ms DESC, updated_at DESC`,
    [now + 60_000],
  );
  const targetAdv = cleanStr(advertiserId, 64);
  const candidates: Array<{ score: number; row: mysql.RowDataPacket }> = [];
  for (const r of rows) {
    const bound = parseJsonSafe<string[]>(r.bound_advertiser_ids_json, []).filter(Boolean);
    if (targetAdv && bound.includes(targetAdv)) {
      candidates.push({ score: 2, row: r });
    } else if (bound.length === 0 || !targetAdv) {
      candidates.push({ score: 1, row: r });
    }
  }
  // 若全部投手都填了具体户列表且未包含当前户，也允许同一主体下的最新有效投手兜底尝试
  if (candidates.length === 0 && rows.length > 0) {
    candidates.push({ score: 0, row: rows[0] });
  }
  candidates.sort((a, b) => b.score - a.score);
  for (const c of candidates) {
    const dec = decryptCredentialsPayload(c.row.user_token_enc);
    const tok = normalizeTencentUserToken(dec.access_token || '');
    if (tok) {
      return {
        operatorId: Number(c.row.id),
        operatorName: cleanStr(c.row.operator_name, 64),
        userToken: tok,
        expireTimeMs: c.row.expire_time_ms ? Number(c.row.expire_time_ms) : null,
      };
    }
  }
  return null;
}

async function tadsRequest<T = Record<string, unknown>>(params: {
  method: 'GET' | 'POST';
  endpoint: string;
  accessToken: string;
  userToken?: string;
  query?: Record<string, string>;
  jsonBody?: Record<string, unknown>;
  formBody?: FormData;
  timeoutMs?: number;
}): Promise<{ code?: number; message?: string; message_cn?: string; data?: T }> {
  const qs = new URLSearchParams({
    access_token: params.accessToken,
    timestamp: String(Math.floor(Date.now() / 1000)),
    nonce: crypto.randomBytes(8).toString('hex'),
    ...(params.userToken ? { user_token: params.userToken } : {}),
    ...(params.query || {}),
  });
  const url = `https://api.e.qq.com/${params.endpoint.replace(/^\//, '')}?${qs.toString()}`;
  const init: RequestInit = {
    method: params.method,
    signal: AbortSignal.timeout(params.timeoutMs || 25_000),
  };
  if (params.method === 'POST') {
    if (params.formBody) {
      init.body = params.formBody;
    } else if (params.jsonBody) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(params.jsonBody);
    }
  }
  const res = await fetch(url, init);
  return (await res.json()) as { code?: number; message?: string; message_cn?: string; data?: T };
}

export async function resolveWorkingTencentAccessToken(accountId: number): Promise<{
  advertiserId: string;
  accessToken: string;
  userActionSetId: string;
  dailyBudgetCapCny: number;
  accountName: string;
  status: string;
  totalBalanceCny: number;
}> {
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
    [accountId],
  );
  const accRow = rows[0];
  if (!accRow || cleanStr(accRow.platform, 32) !== 'tencent_ads') {
    throw new Error('所选计划未关联有效的腾讯广告账户');
  }
  const accInfo = await loadAccountCredentials(accountId);
  let accessToken = cleanStr(accInfo.credentials?.access_token, 512);
  if (!accessToken) {
    throw new Error('腾讯广告账户缺少有效 access_token，请先完成 OAuth 授权');
  }
  const exp = Number(accInfo.credentials?.token_expires_at || 0);
  if (exp > 0 && exp < Date.now() + 5 * 60_000 && accInfo.credentials?.refresh_token) {
    const refreshed = await refreshPlatformAccessToken({
      platform: 'tencent_ads',
      credentials: accInfo.credentials,
    });
    if (refreshed.ok && refreshed.access_token) {
      accessToken = refreshed.access_token;
      const updatedCreds = {
        ...accInfo.credentials,
        access_token: refreshed.access_token,
        ...(refreshed.refresh_token ? { refresh_token: refreshed.refresh_token } : {}),
        ...(refreshed.expires_at ? { token_expires_at: Number(refreshed.expires_at) } : {}),
      };
      await pool.query(`UPDATE ua_ad_accounts SET credentials_json = ?, updated_at = ? WHERE id = ?`, [
        encryptCredentialsPayload(updatedCreds),
        Date.now(),
        accountId,
      ]);
    }
  }
  return {
    advertiserId: cleanStr(accInfo.advertiser_id || accRow.advertiser_id, 64),
    accessToken,
    userActionSetId: cleanStr(accInfo.credentials?.user_action_set_id, 64),
    dailyBudgetCapCny: cleanNum(accRow.daily_budget_cap_cny, 300),
    accountName: cleanStr(accRow.account_name, 128),
    status: cleanStr(accRow.status, 32),
    totalBalanceCny: round2(
      Math.max(0, cleanNum(accRow.cash_balance_cny)) + Math.max(0, cleanNum(accRow.incentive_credit_cny)),
    ),
  };
}

/**
 * 幂等确保某个 GameOS 素材已上传至指定腾讯广告主素材库，自动复用已传视频与封面（零重复上传）。
 */
async function ensureCreativeUploadedToTencent(params: {
  advertiserId: string;
  accessToken: string;
  gameKey: string;
  creativeId: string;
  title: string;
  previewUrl: string;
  coverUrl: string;
}): Promise<{ video_id: string; cover_image_id: string; reused: boolean }> {
  const pool = await getMysqlPool();
  const [bindRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_remote_media_bindings
      WHERE platform = 'tencent_ads' AND advertiser_id = ? AND creative_id = ?
      LIMIT 1`,
    [params.advertiserId, params.creativeId],
  );
  if (bindRows[0] && cleanStr(bindRows[0].remote_video_id, 64)) {
    return {
      video_id: cleanStr(bindRows[0].remote_video_id, 64),
      cover_image_id: cleanStr(bindRows[0].remote_cover_image_id, 64),
      reused: true,
    };
  }

  // 下载视频并计算 MD5，同时检查腾讯素材库是否已存在同签名视频
  const vidResp = await fetch(params.previewUrl, { signal: AbortSignal.timeout(45_000) });
  if (!vidResp.ok) throw new Error(`拉取素材视频失败 (${params.creativeId}): HTTP ${vidResp.status}`);
  const vidBuf = Buffer.from(await vidResp.arrayBuffer());
  const vidMd5 = crypto.createHash('md5').update(vidBuf).digest('hex');

  const existingVids = await tadsRequest<{
    list?: Array<{ video_id?: number | string; signature?: string; cover_id?: string }>;
  }>({
    method: 'GET',
    endpoint: 'v3.0/videos/get',
    accessToken: params.accessToken,
    query: {
      account_id: params.advertiserId,
      page_size: '50',
      fields: JSON.stringify(['video_id', 'signature', 'cover_id', 'description']),
    },
  });
  let videoId = '';
  let coverId = '';
  let reused = false;
  const matched = (existingVids.data?.list || []).find((v) => v.signature === vidMd5);
  if (matched?.video_id) {
    videoId = String(matched.video_id);
    coverId = String(matched.cover_id || '');
    reused = true;
  } else {
    const form = new FormData();
    form.append('account_id', params.advertiserId);
    form.append('signature', vidMd5);
    form.append('description', cleanStr(params.title || params.creativeId, 60));
    form.append('video_file', new Blob([vidBuf], { type: 'video/mp4' }), `${params.creativeId}.mp4`);
    const upVid = await tadsRequest<{ video_id?: number | string; cover_image_id?: number | string }>({
      method: 'POST',
      endpoint: 'v3.0/videos/add',
      accessToken: params.accessToken,
      formBody: form,
      timeoutMs: 60_000,
    });
    if (upVid.code !== 0 || !upVid.data?.video_id) {
      throw new Error(`上传视频至腾讯广告失败 (${params.creativeId}): ${upVid.message_cn || upVid.message || upVid.code}`);
    }
    videoId = String(upVid.data.video_id);
    coverId = upVid.data.cover_image_id ? String(upVid.data.cover_image_id) : '';
  }

  // 若有独立封面 URL 则上传封面（同签名自动复用）
  if (params.coverUrl && /^https?:\/\//.test(params.coverUrl)) {
    try {
      const imgResp = await fetch(params.coverUrl, { signal: AbortSignal.timeout(20_000) });
      if (imgResp.ok) {
        const imgBuf = Buffer.from(await imgResp.arrayBuffer());
        const imgMd5 = crypto.createHash('md5').update(imgBuf).digest('hex');
        const imgForm = new FormData();
        imgForm.append('account_id', params.advertiserId);
        imgForm.append('upload_type', 'UPLOAD_TYPE_FILE');
        imgForm.append('signature', imgMd5);
        imgForm.append('description', cleanStr(`${params.creativeId}_cover`, 60));
        imgForm.append('file', new Blob([imgBuf], { type: 'image/jpeg' }), `${params.creativeId}_cover.jpg`);
        const upImg = await tadsRequest<{ image_id?: string | number }>({
          method: 'POST',
          endpoint: 'v3.0/images/add',
          accessToken: params.accessToken,
          formBody: imgForm,
          timeoutMs: 30_000,
        });
        if (upImg.code === 0 && upImg.data?.image_id) {
          coverId = String(upImg.data.image_id);
        }
      }
    } catch {
      // 封面上传非致命，回退使用腾讯自动抽取的视频关键帧封面
    }
  }

  const now = Date.now();
  await pool.query(
    `INSERT INTO ua_remote_media_bindings (
       platform, advertiser_id, game_key, creative_id, remote_video_id,
       remote_cover_image_id, file_md5, uploaded_at, updated_at
     ) VALUES ('tencent_ads', ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       remote_video_id = VALUES(remote_video_id),
       remote_cover_image_id = COALESCE(NULLIF(VALUES(remote_cover_image_id), ''), remote_cover_image_id),
       file_md5 = VALUES(file_md5),
       updated_at = VALUES(updated_at)`,
    [params.advertiserId, params.gameKey, params.creativeId, videoId, coverId, vidMd5, now, now],
  );

  return { video_id: videoId, cover_image_id: coverId, reused };
}

interface AdvertiserCreativeTemplate {
  brandComponentId: number | null;
  channelsComponentId: number | null;
  floatingZoneComponentId: number | null;
  channelsUsername: string | null;
  floatingZone: Record<string, unknown> | null;
}

/**
 * 从已有动态创意中自动探测该腾讯广告户已审核通过的微信视频号品牌身份与浮层卡片组件 ID（优先复用 component_id，新户降级内联 value）。
 */
async function discoverAdvertiserCreativeTemplate(
  advertiserId: string,
  accessToken: string,
): Promise<AdvertiserCreativeTemplate> {
  let brandComponentId: number | null = null;
  let channelsComponentId: number | null = null;
  let floatingZoneComponentId: number | null = null;
  let channelsUsername: string | null = null;
  let floatingZone: Record<string, unknown> | null = null;
  try {
    const res = await tadsRequest<{
      list?: Array<{
        creative_components?: {
          wechat_channels?: Array<{
            component_id?: number | string;
            is_deleted?: boolean;
            value?: { username?: string; wechat_channels_account_id?: string };
          }>;
          brand?: Array<{
            component_id?: number | string;
            is_deleted?: boolean;
            value?: {
              jump_info?: {
                page_spec?: {
                  wechat_channels_profile_spec?: { username?: string; wechat_channels_account_id?: string };
                };
              };
            };
          }>;
          floating_zone?: Array<{
            component_id?: number | string;
            is_deleted?: boolean;
            value?: Record<string, unknown>;
          }>;
        };
      }>;
    }>({
      method: 'GET',
      endpoint: 'v3.0/dynamic_creatives/get',
      accessToken,
      query: {
        account_id: advertiserId,
        page_size: '5',
        fields: JSON.stringify(['dynamic_creative_id', 'creative_components']),
      },
    });
    for (const item of res.data?.list || []) {
      const chItem = item.creative_components?.wechat_channels?.find((x) => !x.is_deleted);
      const brItem = item.creative_components?.brand?.find((x) => !x.is_deleted);
      const fzItem = item.creative_components?.floating_zone?.find((x) => !x.is_deleted);
      if (!brandComponentId && Number(brItem?.component_id || 0) > 0) {
        brandComponentId = Number(brItem!.component_id);
      }
      if (!channelsComponentId && Number(chItem?.component_id || 0) > 0) {
        channelsComponentId = Number(chItem!.component_id);
      }
      if (!floatingZoneComponentId && Number(fzItem?.component_id || 0) > 0) {
        floatingZoneComponentId = Number(fzItem!.component_id);
      }
      if (!channelsUsername) {
        const ch = chItem?.value;
        const br = brItem?.value?.jump_info?.page_spec?.wechat_channels_profile_spec;
        channelsUsername = ch?.username || br?.username || null;
      }
      if (!floatingZone && fzItem?.value?.floating_zone_image_id && fzItem?.value?.floating_zone_name) {
        floatingZone = {
          floating_zone_switch: true,
          floating_zone_image_id: String(fzItem.value.floating_zone_image_id),
          floating_zone_name: String(fzItem.value.floating_zone_name),
          floating_zone_desc: String(fzItem.value.floating_zone_desc || '不用下载，点击试玩'),
          floating_zone_button_text: String(fzItem.value.floating_zone_button_text || '进入小游戏'),
          floating_zone_type: String(fzItem.value.floating_zone_type || 'FLOATING_ZONE_TYPE_IMAGE_TEXT'),
        };
      }
      if (brandComponentId && channelsComponentId && floatingZoneComponentId) break;
    }
  } catch {
    // ignore
  }
  return {
    brandComponentId,
    channelsComponentId,
    floatingZoneComponentId,
    channelsUsername,
    floatingZone,
  };
}

export interface PushCampaignToTencentResult {
  ok: true;
  campaign: UaCampaignRecord;
  adgroup_id: string;
  dynamic_creative_id: string | null;
  dynamic_creative_ids: string[];
  configured_status: 'AD_STATUS_SUSPEND' | 'AD_STATUS_NORMAL';
  operator_name: string;
  uploaded_videos: Array<{ creative_id: string; video_id: string; cover_image_id: string; reused: boolean }>;
  note: string;
}

/**
 * GameOS 一键闭环推送至腾讯广告：
 * 校验资金硬顶 + 实名 user_token → 自动传片/复用 → `adgroups/add` → 为每条视频创建独立 `dynamic_creatives/add` → 回写 `remote_campaign_id`。
 * 安全铁律：
 *  1. 默认严格建为 `AD_STATUS_SUSPEND`（暂停草稿态，¥0 消耗）；
 *  2. 仅当服务端显式开启 `UA_ENABLE_REMOTE_API_WRITE=1`、通过二次确认且账户余额充足时才允许 `launchActive=true` 立即开启。
 */
export async function pushCampaignToTencentAds(input: {
  campaignId: number;
  confirmed: boolean;
  approvalPin?: string;
  launchActive?: boolean;
  bidAmountFen?: number;
  roiGoal?: number;
  adDescriptions?: string[];
  actor?: string;
}): Promise<PushCampaignToTencentResult> {
  if (!input.confirmed) {
    throw new Error('推送建组涉及广告账户写操作，必须经人工显式二次确认（confirmed=true）');
  }
  if (!verifyApprovalPin(input.approvalPin)) {
    throw new Error('审批二次口令（UA_APPROVAL_PIN）校验失败');
  }
  const remoteWriteEnabled = process.env.UA_ENABLE_REMOTE_API_WRITE === '1';
  if (input.launchActive && !remoteWriteEnabled) {
    throw new Error(
      '安全总闸拦截：服务端尚未开启实盘写总闸（UA_ENABLE_REMOTE_API_WRITE=1），只允许推送创建【暂停态 PAUSED】广告组（¥0 消耗），禁止勾选「立即开跑」直接产生扣费',
    );
  }
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();

  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`,
    [input.campaignId],
  );
  if (!campRows[0]) throw new Error('投放计划不存在');
  const camp = mapCampaignRow(campRows[0]);
  if (camp.platform !== 'tencent_ads') {
    throw new Error(`当前一键推送闭环仅支持腾讯广告（该计划渠道为 ${camp.platform}）`);
  }
  if (camp.remote_campaign_id) {
    throw new Error(`该计划已关联远端腾讯广告组 ${camp.remote_campaign_id}，请勿重复建组`);
  }
  if (!camp.account_id) {
    throw new Error('该计划尚未关联腾讯广告账户，请先选择投放账户');
  }

  const gameDesc = getGameDescriptor(camp.game_key);
  const wxAppId = cleanStr(gameDesc?.wechatAppId, 64);
  if (!wxAppId) {
    throw new Error(`游戏 ${camp.game_key} 尚未配置微信小游戏 AppID，无法创建微信小游戏广告组`);
  }

  // 严格资金硬顶与 oCPX 现金闸门校验
  if (camp.daily_budget_cny < MIN_DAILY_BUDGET_CNY || camp.daily_budget_cny > MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY) {
    throw new Error(`单计划日预算必须在 ¥${MIN_DAILY_BUDGET_CNY} ~ ¥${MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY} 之间`);
  }
  const acc = await resolveWorkingTencentAccessToken(camp.account_id);
  if (input.launchActive) {
    if (acc.status !== 'connected') {
      throw new Error(`实盘立即开跑拦截：投放账户「${acc.accountName}」状态为 ${acc.status}（非已连通），请先验活`);
    }
    if (acc.totalBalanceCny < MIN_DAILY_BUDGET_CNY) {
      throw new Error(`实盘立即开跑拦截：账户「${acc.accountName}」可用余额 ¥${acc.totalBalanceCny.toFixed(2)} 低于最低门槛 ¥${MIN_DAILY_BUDGET_CNY}`);
    }
  }
  const [otherActiveRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COALESCE(SUM(daily_budget_cny), 0) AS s FROM ua_campaigns WHERE account_id = ? AND status = 'active' AND id <> ?`,
    [camp.account_id, camp.id],
  );
  const otherSum = cleanNum(otherActiveRows[0]?.s);
  const capCheck = validateAccountTotalBudgetCap({
    accountName: acc.accountName,
    accountDailyCapCny: acc.dailyBudgetCapCny,
    otherActiveBudgetsSumCny: otherSum,
    candidateBudgetCny: camp.daily_budget_cny,
  });
  if (!capCheck.ok) {
    throw new Error(capCheck.error);
  }
  if (camp.funding_source !== 'incentive_credit' && camp.daily_budget_cny > OCPX_UNREADY_MAX_CASH_BUDGET_CNY) {
    const gate = await getOcpxGateStatus(camp.game_key, 14).catch(() => null);
    if (gate && !gate.ready_for_live) {
      throw new Error(
        `oCPX 核心回传闸门未全绿，现金测款单计划日预算硬顶 ≤ ¥${OCPX_UNREADY_MAX_CASH_BUDGET_CNY}/天`,
      );
    }
  }

  // 校验 15 天实名 user_token
  const op = await resolveActiveTencentUserToken(acc.advertiserId);
  if (!op) {
    throw new Error(
      '尚未绑定有效的腾讯广告投手 15 天实名令牌（user_token）。请先在「账户与授权」点「生成投手扫码链接」，让投手用微信扫一次码完成实名授权！',
    );
  }

  // 1) 上传或复用创意素材
  const allCreatives = await listPromoCreatives({ gameKey: camp.game_key, limit: 120 });
  const crMap = new Map(allCreatives.map((c) => [c.creative_id, c]));
  const targetCreativeIds = camp.creative_ids.length ? camp.creative_ids : [];
  if (targetCreativeIds.length === 0) {
    throw new Error('该计划未绑定任何视频素材，请至少关联 1 条已过检成片再推送');
  }
  const uploadedVideos: Array<{ creative_id: string; video_id: string; cover_image_id: string; reused: boolean }> = [];
  for (const cid of targetCreativeIds.slice(0, 6)) {
    const cr = crMap.get(cid);
    if (!cr || !cr.preview_url || !/^https?:\/\//.test(cr.preview_url)) {
      throw new Error(`素材 ${cid} 缺少公网视频地址（preview_url），请先上传至 COS`);
    }
    const up = await ensureCreativeUploadedToTencent({
      advertiserId: acc.advertiserId,
      accessToken: acc.accessToken,
      gameKey: camp.game_key,
      creativeId: cid,
      title: cr.title || cid,
      previewUrl: cr.preview_url,
      coverUrl: cr.cover_url || (/^https?:\/\//.test(cr.asset_source_path || '') ? cr.asset_source_path : ''),
    });
    uploadedVideos.push({ creative_id: cid, ...up });
  }

  // 2) 创建腾讯广告组（默认 PAUSED，仅显式 launchActive 才 AD_STATUS_NORMAL）
  const configuredStatus: 'AD_STATUS_SUSPEND' | 'AD_STATUS_NORMAL' = input.launchActive
    ? 'AD_STATUS_NORMAL'
    : 'AD_STATUS_SUSPEND';
  const today = toShanghaiDateKey(Date.now());
  // 测款池物理排期硬锁 3 天（防遗忘烧超），放量池 7 天
  const endDate = addDays(today, camp.pool_type === 'test_pool' ? 3 : 7);
  const useRoiDoubleBid =
    camp.bid_strategy === 'IAA_D1_ROI' || (typeof input.roiGoal === 'number' && input.roiGoal > 0);
  const expectedRoi = useRoiDoubleBid
    ? Math.round(Math.max(0.25, Math.min(2.0, Number(input.roiGoal || camp.target_d1_roas || 0.6))) * 1000) / 1000
    : null;
  const optGoal = useRoiDoubleBid
    ? 'OPTIMIZATIONGOAL_APP_REGISTER'
    : camp.bid_strategy === 'DIRECT_PLAY_REGISTER'
      ? 'OPTIMIZATIONGOAL_MOBILE_APP_REGISTER'
      : 'OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME';
  // 纯 IAA 小步慢跑出价红线：彻底移除旧的 Math.max(100, ...) 1元底价陷阱；测款池默认锁定 ¥0.10–¥0.50
  const maxSafeBidFen = camp.pool_type === 'test_pool' ? 50 : 120;
  const bidAmount = Math.max(
    1,
    Math.round(
      input.bidAmountFen ||
        (useRoiDoubleBid
          ? Math.min(30, Math.max(10, Math.round((camp.target_cpi_cny || 0.2) * 100)))
          : optGoal === 'OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME'
            ? 4
            : Math.max(10, Math.min(maxSafeBidFen, Math.round((camp.target_cpi_cny || 0.25) * 100)))),
    ),
  );
  // 仅白天 07:00-24:00 投放（00:00-07:00 = 14 个半小时全 0，07:00-24:00 = 34 个半小时全 1，共 336 位）
  const daytimeTimeSeries = `${'0'.repeat(14)}${'1'.repeat(34)}`.repeat(7);

  // 腾讯广告 v3.0 微信小游戏建组强制使用 marketing_asset_outer_spec（与 marketing_asset_id 互斥）
  const agBody: Record<string, unknown> = {
    account_id: Number(acc.advertiserId) || acc.advertiserId,
    adgroup_name: `${sanitizeTencentAdName(camp.campaign_name, 45)}_${today.slice(5).replace('-', '')}`,
    marketing_goal: 'MARKETING_GOAL_USER_GROWTH',
    marketing_sub_goal: 'MARKETING_SUB_GOAL_MINI_GAME_NEW_CUSTOMER_GROWTH',
    marketing_asset_outer_spec: {
      marketing_target_type: 'MARKETING_TARGET_TYPE_WECHAT_MINI_GAME',
      marketing_asset_outer_id: wxAppId,
    },
    marketing_carrier_type: 'MARKETING_CARRIER_TYPE_WECHAT_MINI_GAME',
    marketing_carrier_detail: {
      marketing_carrier_id: wxAppId,
    },
    marketing_scene: 'DEFAULT',
    automatic_site_enabled: true,
    begin_date: today,
    end_date: endDate,
    time_series: daytimeTimeSeries,
    daily_budget: Math.round(camp.daily_budget_cny * 100),
    bid_mode: 'BID_MODE_OCPM',
    bid_scene: 'BID_SCENE_NORMAL_AVERAGE',
    bid_amount: bidAmount,
    optimization_goal: optGoal,
    ...(useRoiDoubleBid && expectedRoi
      ? {
          deep_conversion_spec: {
            deep_conversion_type: 'DEEP_CONVERSION_WORTH',
            deep_conversion_worth_spec: {
              goal: 'GOAL_1DAY_MONETIZATION_ROAS',
              expected_roi: expectedRoi,
            },
          },
        }
      : {}),
    configured_status: configuredStatus,
    targeting: {
      age: [
        { min: 20, max: 29 },
        { min: 30, max: 39 },
        { min: 40, max: 49 },
      ],
      excluded_converted_audience: {
        excluded_dimension: 'EXCLUDED_DIMENSION_UID',
        excluded_day: 'EXCLUDED_DAY_ONE_MONTH',
      },
    },
  };

  let agRes = await tadsRequest<{ adgroup_id?: number | string }>({
    method: 'POST',
    endpoint: 'v3.0/adgroups/add',
    accessToken: acc.accessToken,
    userToken: op.userToken,
    jsonBody: agBody,
  });
  let effectiveBidModeLabel = useRoiDoubleBid && expectedRoi
    ? `双出价=注册${(bidAmount / 100).toFixed(2)}元+首日ROI ${(expectedRoi * 100).toFixed(1)}%`
    : `出价=${(bidAmount / 100).toFixed(2)}元`;
  if (agRes.code === 1800409 && useRoiDoubleBid) {
    // 腾讯广告 v3.0 OpenAPI 部分直客户暂未开放 GOAL_1DAY_MONETIZATION_ROAS（仅新场景化 Web 端支持），
    // 自动降级为极低保本价 OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME + 30天老客排除，先建暂停态并把 3 条素材送审过夜。
    const fallbackBidFen = Math.max(1, Math.min(15, input.bidAmountFen || 12));
    const fallbackBody: Record<string, unknown> = {
      ...agBody,
      optimization_goal: 'OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME',
      bid_amount: fallbackBidFen,
    };
    delete fallbackBody.deep_conversion_spec;
    agRes = await tadsRequest<{ adgroup_id?: number | string }>({
      method: 'POST',
      endpoint: 'v3.0/adgroups/add',
      accessToken: acc.accessToken,
      userToken: op.userToken,
      jsonBody: fallbackBody,
    });
    effectiveBidModeLabel = `保本低价广告变现出价=${(fallbackBidFen / 100).toFixed(2)}元（v3.0 API 1800409 自动降级，可在 Web 端新场景化叠加首日ROI ${(expectedRoi ? (expectedRoi * 100).toFixed(0) : '60')}%）`;
  }
  if (agRes.code !== 0 || !agRes.data?.adgroup_id) {
    const err = agRes.message_cn || agRes.message || `code=${agRes.code}`;
    if (agRes.code === 11101 || agRes.code === 11102 || agRes.code === 11103) {
      throw new Error(`腾讯实名令牌校验未通过（${agRes.code}: ${err}），请让投手重新扫码刷新 15 天 user_token`);
    }
    throw new Error(`腾讯广告建组失败（${agRes.code}）: ${err}`);
  }
  const adgroupId = String(agRes.data.adgroup_id);

  // 3) 为每条视频独立创建组件化动态创意（1 视频 = 1 独立动态创意，精准支撑单素材级 CTR/CPA 赛马与单条止损）
  const template = await discoverAdvertiserCreativeTemplate(acc.advertiserId, acc.accessToken);
  const displayName = gameDesc?.displayName || camp.game_key;
  const descriptions = (input.adDescriptions || [])
    .map((s) => cleanStr(s, 30))
    .filter(Boolean);
  const fallbackDescs =
    camp.game_key === 'petTower'
      ? [
          '玩过智龙迷城必看！微信免下载直接搓正宗自由转珠',
          '零氪紫蛋天雷出UR锋芒剑姬！一笔十连破天清场',
          '国风7×6大盘28.4倍爽搓，单手3分钟免下载即玩',
        ]
      : camp.game_key === 'hotpot'
        ? [
            '工位摸鱼必玩！单手神勺连捞水果，微信免下载3分钟超解压',
            '晚高峰果茶店爆单救场！同色飞杯震碎木箱，强迫症看了直呼过瘾',
            '夜宵摊打赌破防的果切挑战！免下载点开直接切，看你能撑几关',
          ]
        : [
            `微信免下载直接玩《${displayName}》，单手3分钟爽一把`,
            `零氪也能爽玩《${displayName}》，高燃实机即刻体验`,
          ];
  const finalDescs = (descriptions.length ? descriptions : fallbackDescs).slice(0, 3);
  const miniGameJump = {
    page_type: 'PAGE_TYPE_WECHAT_MINI_GAME',
    page_spec: { wechat_mini_game_spec: { mini_game_id: wxAppId } },
  };

  const dynamicCreativeIds: string[] = [];
  const dcErrors: string[] = [];

  for (let idx = 0; idx < uploadedVideos.length; idx += 1) {
    const v = uploadedVideos[idx];
    const perVideoDesc = finalDescs[idx] ? [finalDescs[idx], ...finalDescs.filter((_, j) => j !== idx)] : finalDescs;
    const creativeComponents: Record<string, unknown> = {
      video: [
        {
          value: {
            video_id: v.video_id,
            ...(v.cover_image_id ? { cover_id: v.cover_image_id } : {}),
          },
        },
      ],
      description: perVideoDesc.slice(0, 3).map((content) => ({ value: { content } })),
      action_button: [
        {
          value: {
            button_text: '立即体验',
            jump_info: miniGameJump,
          },
        },
      ],
      main_jump_info: [{ value: miniGameJump }],
    };
    if (template.brandComponentId) {
      creativeComponents.brand = [{ component_id: template.brandComponentId }];
    } else if (template.channelsUsername) {
      creativeComponents.brand = [
        {
          value: {
            jump_info: {
              page_type: 'PAGE_TYPE_WECHAT_CHANNELS_PROFILE',
              page_spec: {
                wechat_channels_profile_spec: {
                  username: template.channelsUsername,
                  wechat_channels_account_id: template.channelsUsername,
                },
              },
            },
          },
        },
      ];
    }
    if (template.channelsComponentId) {
      creativeComponents.wechat_channels = [{ component_id: template.channelsComponentId }];
    } else if (template.channelsUsername) {
      creativeComponents.wechat_channels = [
        {
          value: {
            username: template.channelsUsername,
            finder_object_visibility: false,
            wechat_channels_account_id: template.channelsUsername,
          },
        },
      ];
    }
    if (template.floatingZoneComponentId) {
      creativeComponents.floating_zone = [{ component_id: template.floatingZoneComponentId }];
    } else if (template.floatingZone) {
      creativeComponents.floating_zone = [{ value: template.floatingZone }];
    }

    const dcSuffix = uploadedVideos.length > 1 ? `_${String.fromCharCode(65 + idx)}` : '';
    const dcRes = await tadsRequest<{ dynamic_creative_id?: number | string }>({
      method: 'POST',
      endpoint: 'v3.0/dynamic_creatives/add',
      accessToken: acc.accessToken,
      userToken: op.userToken,
      jsonBody: {
        account_id: Number(acc.advertiserId) || acc.advertiserId,
        adgroup_id: Number(adgroupId) || adgroupId,
        dynamic_creative_name: `${sanitizeTencentAdName(camp.campaign_name, 34)}${dcSuffix}_${today.slice(5).replace('-', '')}`,
        delivery_mode: 'DELIVERY_MODE_COMPONENT',
        dynamic_creative_type: 'DYNAMIC_CREATIVE_TYPE_PROGRAM',
        configured_status: configuredStatus,
        creative_components: creativeComponents,
      },
    });
    if (dcRes.code === 0 && dcRes.data?.dynamic_creative_id) {
      dynamicCreativeIds.push(String(dcRes.data.dynamic_creative_id));
    } else {
      dcErrors.push(`${v.creative_id}: ${dcRes.message_cn || dcRes.message || dcRes.code}`);
    }
  }

  const dynamicCreativeId = dynamicCreativeIds[0] || null;
  const dcWarn = dcErrors.length
    ? `（注：广告组 ${adgroupId} 已建成功，${dynamicCreativeIds.length}/${uploadedVideos.length} 条动态创意已挂接，部分提示：${dcErrors.join('；')}）`
    : '';

  // 4) 回写 GameOS 计划与审计日志
  const now = Date.now();
  const nextStatus = configuredStatus === 'AD_STATUS_NORMAL' ? 'active' : 'approved_paused';
  const noteText = `经投手「${op.operatorName}」闭环推腾讯建组成功：adgroup_id=${adgroupId}${dynamicCreativeIds.length ? `, dynamic_creative_ids=[${dynamicCreativeIds.join(',')}]` : ''}，独立挂载 ${dynamicCreativeIds.length}/${uploadedVideos.length} 条动态创意，${effectiveBidModeLabel}，远端状态=${configuredStatus}${dcWarn}`;
  await pool.query(
    `UPDATE ua_campaigns
        SET remote_campaign_id = ?,
            status = ?,
            approved_by = ?,
            approved_at = COALESCE(approved_at, ?),
            launched_at = CASE WHEN ? = 'active' THEN COALESCE(launched_at, ?) ELSE launched_at END,
            notes = CONCAT(IF(notes = '', '', CONCAT(notes, ' | ')), ?),
            updated_at = ?
      WHERE id = ?`,
    [adgroupId, nextStatus, input.actor || op.operatorName, now, nextStatus, now, cleanStr(noteText, 480), now, camp.id],
  );

  await recordUaAuditLog({
    entity_type: 'campaign',
    entity_id: camp.id,
    action: 'push_remote_tencent_adgroup',
    actor: input.actor || op.operatorName,
    after: {
      adgroup_id: adgroupId,
      dynamic_creative_id: dynamicCreativeId,
      dynamic_creative_ids: dynamicCreativeIds,
      configured_status: configuredStatus,
      daily_budget_cny: camp.daily_budget_cny,
      uploaded_videos: uploadedVideos,
    },
    note: noteText,
  });

  clearTencentRemoteStatusCache(adgroupId);

  const [freshRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`,
    [camp.id],
  );
  return {
    ok: true,
    campaign: mapCampaignRow(freshRows[0]),
    adgroup_id: adgroupId,
    dynamic_creative_id: dynamicCreativeId,
    dynamic_creative_ids: dynamicCreativeIds,
    configured_status: configuredStatus,
    operator_name: op.operatorName,
    uploaded_videos: uploadedVideos,
    note: noteText,
  };
}

/**
 * 单素材级 AI 止损远端执行器：暂停单条亏损动态创意（不影响同组内其他赢家视频）。
 * 严格遵循 `UA_ENABLE_REMOTE_API_WRITE=1` 双锁 + Fail-Closed。
 */
export async function pauseTencentDynamicCreative(params: {
  advertiserId: string;
  dynamicCreativeId: string;
  actor?: string;
}): Promise<{
  synced_remote: boolean;
  mode: 'observe_only' | 'live_write';
  remote_error?: string;
  note: string;
}> {
  const advId = cleanStr(params.advertiserId, 64);
  const dcId = cleanStr(params.dynamicCreativeId, 64);
  if (!advId || !dcId) {
    return {
      synced_remote: false,
      mode: 'observe_only',
      note: '缺少广告主 ID 或动态创意 ID，仅记录审批结果',
    };
  }
  if (process.env.UA_ENABLE_REMOTE_API_WRITE !== '1') {
    return {
      synced_remote: false,
      mode: 'observe_only',
      note: `已确认单创意止损建议（广告主 ${advId} · 动态创意 #${dcId}；当前处于安全观察态，开启 UA_ENABLE_REMOTE_API_WRITE=1 后将自动调用腾讯 API 暂停该单条创意）`,
    };
  }
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id FROM ua_ad_accounts WHERE platform = 'tencent_ads' AND advertiser_id = ? LIMIT 1`,
    [advId],
  );
  if (!accRows[0]) {
    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: `未找到腾讯广告账户 ${advId}`,
      note: `实盘停创意被拒：未找到腾讯广告账户 ${advId}`,
    };
  }
  const acc = await resolveWorkingTencentAccessToken(Number(accRows[0].id));
  const op = await resolveActiveTencentUserToken(advId);
  if (!op) {
    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: '缺少有效的 15 天投手实名令牌（user_token）',
      note: '实盘停创意被拒：请先在「账号与密钥中心 → 投放投手」完成微信扫码',
    };
  }
  const res = await tadsRequest<Record<string, unknown>>({
    method: 'POST',
    endpoint: 'v3.0/dynamic_creatives/update',
    accessToken: acc.accessToken,
    userToken: op.userToken,
    jsonBody: {
      account_id: Number(advId) || advId,
      dynamic_creative_id: Number(dcId) || dcId,
      configured_status: 'AD_STATUS_SUSPEND',
    },
  });
  if (res.code !== 0) {
    const err = res.message_cn || res.message || `code=${res.code}`;
    return {
      synced_remote: false,
      mode: 'live_write',
      remote_error: err,
      note: `腾讯单创意止损下发失败（#${dcId}）：${err}`,
    };
  }
  clearTencentRemoteStatusCache();
  return {
    synced_remote: true,
    mode: 'live_write',
    note: `已经投手「${op.operatorName}」实时暂停腾讯亏损动态创意 #${dcId}（同组赢家视频继续正常跑量）`,
  };
}

/**
 * 拉取所有已关联远端 `adgroup_id` 的腾讯投放户「广告组级（REPORT_LEVEL_ADGROUP）」分日真实消耗，
 * 写入 `tencent_ads_daily_reports_raw` 供 `syncTencentAdsRawToUaMetrics` 精准回写至对应 `ua_campaigns` 计划。
 */
export async function syncTencentAdgroupDailyMetrics(days = 14): Promise<{
  accounts_scanned: number;
  rows_saved: number;
}> {
  if (!isMysqlMode()) return { accounts_scanned: 0, rows_saved: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [linkedRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT c.account_id, c.game_key, a.advertiser_id
       FROM ua_campaigns c
       INNER JOIN ua_ad_accounts a ON a.id = c.account_id
      WHERE c.platform = 'tencent_ads'
        AND c.remote_campaign_id <> ''
        AND a.status = 'connected'
        AND a.advertiser_id <> ''`,
  );
  if (!linkedRows.length) return { accounts_scanned: 0, rows_saved: 0 };

  const endDate = toShanghaiDateKey(Date.now());
  const startDate = addDays(endDate, -(Math.max(1, Math.min(30, days)) - 1));
  const now = Date.now();
  let scanned = 0;
  let savedTotal = 0;

  for (const link of linkedRows) {
    const accId = Number(link.account_id);
    const advId = cleanStr(link.advertiser_id, 64);
    const gameKey = resolveCanonicalGameKey(cleanStr(link.game_key, 64));
    if (!accId || !advId || !gameKey) continue;

    let tok: string;
    try {
      tok = (await resolveWorkingTencentAccessToken(accId)).accessToken;
    } catch {
      continue;
    }
    scanned += 1;

    try {
      const rep = await tadsRequest<{
        list?: Array<{
          date?: string;
          adgroup_id?: number | string;
          adgroup_name?: string;
          view_count?: number;
          valid_click_count?: number;
          cost?: number;
          mini_game_register_users?: number;
          conversions_count?: number;
        }>;
      }>({
        method: 'GET',
        endpoint: 'v3.0/daily_reports/get',
        accessToken: tok,
        query: {
          account_id: advId,
          level: 'REPORT_LEVEL_ADGROUP',
          date_range: JSON.stringify({ start_date: startDate, end_date: endDate }),
          group_by: JSON.stringify(['date', 'adgroup_id']),
          fields: JSON.stringify([
            'date',
            'adgroup_id',
            'view_count',
            'valid_click_count',
            'cost',
            'mini_game_register_users',
            'conversions_count',
          ]),
          page_size: '200',
        },
      });
      if (rep.code !== 0) continue;
      const list = rep.data?.list || [];
      if (!list.length) continue;

      const rawRows: TencentAdsDailyReportRawRow[] = list
        .filter((r) => Boolean(r.date && r.adgroup_id))
        .map((r) => ({
          game_key: gameKey,
          account_id: advId,
          report_level: 'REPORT_LEVEL_ADGROUP',
          date_key: cleanStr(r.date, 16),
          adgroup_id: String(r.adgroup_id),
          adgroup_name: cleanStr(r.adgroup_name, 191),
          cost_cny: round2(cleanNum(r.cost) / 100),
          impression: Math.max(0, Math.round(cleanNum(r.view_count))),
          click: Math.max(0, Math.round(cleanNum(r.valid_click_count))),
          activation: Math.max(
            0,
            Math.round(cleanNum(r.mini_game_register_users) || cleanNum(r.conversions_count)),
          ),
          missing_fields_json: '[]',
          raw_json: JSON.stringify(r),
          updated_at: now,
        }));
      if (rawRows.length > 0) {
        await replaceTencentAdsDailyReportRawRows(
          gameKey,
          advId,
          'REPORT_LEVEL_ADGROUP',
          startDate,
          endDate,
          rawRows,
        );
        savedTotal += rawRows.length;
      }
    } catch {
      // ignore per-account adgroup report error
    }
  }
  return { accounts_scanned: scanned, rows_saved: savedTotal };
}

/**
 * 拉取所有已连通腾讯广告户近 N 天「动态创意级」真实消耗/曝光/点击/转化，回写 `ua_creative_daily_metrics`。
 */
export async function syncTencentCreativeDailyMetrics(days = 7): Promise<{
  accounts_scanned: number;
  rows_upserted: number;
}> {
  if (!isMysqlMode()) return { accounts_scanned: 0, rows_upserted: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_ad_accounts WHERE platform = 'tencent_ads' AND status = 'connected'`,
  );
  if (!accRows.length) return { accounts_scanned: 0, rows_upserted: 0 };

  const [bindRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT advertiser_id, creative_id, remote_video_id, game_key FROM ua_remote_media_bindings WHERE platform = 'tencent_ads'`,
  );
  const videoToCreative = new Map<string, { creative_id: string; game_key: string }>();
  for (const b of bindRows) {
    if (b.remote_video_id) {
      videoToCreative.set(`${cleanStr(b.advertiser_id, 64)}|${cleanStr(b.remote_video_id, 64)}`, {
        creative_id: cleanStr(b.creative_id, 128),
        game_key: cleanStr(b.game_key, 64),
      });
    }
  }

  // 解析 TENCENT_ADS_GAME_MAPPINGS_JSON 获取 account_id -> gameKey
  const advToGame = new Map<string, string>();
  try {
    const parsed = JSON.parse(String(process.env.TENCENT_ADS_GAME_MAPPINGS_JSON || '[]'));
    if (Array.isArray(parsed)) {
      for (const m of parsed as Array<{ gameKey?: string; accountId?: string }>) {
        if (m.accountId && m.gameKey) {
          advToGame.set(String(m.accountId).trim(), resolveCanonicalGameKey(String(m.gameKey).trim()));
        }
      }
    }
  } catch {
    // ignore
  }

  const endDate = toShanghaiDateKey(Date.now());
  const startDate = addDays(endDate, -(Math.max(1, Math.min(30, days)) - 1));
  const now = Date.now();
  let scanned = 0;
  let upserted = 0;

  for (const accRow of accRows) {
    const accId = Number(accRow.id);
    const advId = cleanStr(accRow.advertiser_id, 64);
    if (!advId) continue;
    let tok: string;
    try {
      tok = (await resolveWorkingTencentAccessToken(accId)).accessToken;
    } catch {
      continue;
    }
    scanned += 1;

    // 先查该户动态创意列表，映射 dynamic_creative_id -> video_id + creative_name
    const dcMeta = new Map<string, { name: string; video_id: string; creative_id: string; game_key: string }>();
    try {
      const dcs = await tadsRequest<{
        list?: Array<{
          dynamic_creative_id?: number | string;
          dynamic_creative_name?: string;
          creative_components?: { video?: Array<{ value?: { video_id?: string | number } }> };
        }>;
      }>({
        method: 'GET',
        endpoint: 'v3.0/dynamic_creatives/get',
        accessToken: tok,
        query: {
          account_id: advId,
          page_size: '50',
          fields: JSON.stringify(['dynamic_creative_id', 'dynamic_creative_name', 'creative_components']),
        },
      });
      for (const dc of dcs.data?.list || []) {
        const dcId = String(dc.dynamic_creative_id || '');
        const vid = String(dc.creative_components?.video?.[0]?.value?.video_id || '');
        const mapped = vid ? videoToCreative.get(`${advId}|${vid}`) : undefined;
        dcMeta.set(dcId, {
          name: cleanStr(dc.dynamic_creative_name, 191),
          video_id: vid,
          creative_id: mapped?.creative_id || '',
          game_key: mapped?.game_key || advToGame.get(advId) || '',
        });
      }
    } catch {
      // ignore creative meta failure
    }

    // 拉取动态创意维度分日真实报表
    try {
      const rep = await tadsRequest<{
        list?: Array<{
          date?: string;
          dynamic_creative_id?: number | string;
          view_count?: number;
          valid_click_count?: number;
          cost?: number;
          conversions_count?: number;
          mini_game_register_users?: number;
          mini_game_ad_monetization_amount?: number;
        }>;
      }>({
        method: 'GET',
        endpoint: 'v3.0/daily_reports/get',
        accessToken: tok,
        query: {
          account_id: advId,
          level: 'REPORT_LEVEL_DYNAMIC_CREATIVE',
          date_range: JSON.stringify({ start_date: startDate, end_date: endDate }),
          group_by: JSON.stringify(['date', 'dynamic_creative_id']),
          fields: JSON.stringify([
            'date',
            'dynamic_creative_id',
            'view_count',
            'valid_click_count',
            'cost',
            'conversions_count',
            'mini_game_register_users',
            'mini_game_ad_monetization_amount',
          ]),
          page_size: '200',
        },
      });
      if (rep.code !== 0) continue;
      for (const row of rep.data?.list || []) {
        const d = cleanStr(row.date, 16);
        const dcId = String(row.dynamic_creative_id || '');
        if (!d || !dcId) continue;
        const meta = dcMeta.get(dcId);
        const gameKey = meta?.game_key || advToGame.get(advId) || '';
        const imp = Math.max(0, Math.round(cleanNum(row.view_count)));
        const clk = Math.max(0, Math.round(cleanNum(row.valid_click_count)));
        const spend = round2(cleanNum(row.cost) / 100);
        const conv = Math.max(
          0,
          Math.round(cleanNum(row.mini_game_register_users) || cleanNum(row.conversions_count)),
        );
        const rev = round2(cleanNum(row.mini_game_ad_monetization_amount) / 100);
        await pool.query(
          `INSERT INTO ua_creative_daily_metrics (
             metric_date, platform, advertiser_id, game_key, creative_id,
             remote_dynamic_creative_id, remote_video_id, creative_name,
             impressions, clicks, spend_cny, conversions, revenue_cny, updated_at
           ) VALUES (?, 'tencent_ads', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             game_key = COALESCE(NULLIF(VALUES(game_key), ''), game_key),
             creative_id = COALESCE(NULLIF(VALUES(creative_id), ''), creative_id),
             remote_video_id = COALESCE(NULLIF(VALUES(remote_video_id), ''), remote_video_id),
             creative_name = COALESCE(NULLIF(VALUES(creative_name), ''), creative_name),
             impressions = VALUES(impressions),
             clicks = VALUES(clicks),
             spend_cny = VALUES(spend_cny),
             conversions = VALUES(conversions),
             revenue_cny = VALUES(revenue_cny),
             updated_at = VALUES(updated_at)`,
          [
            d,
            advId,
            gameKey,
            meta?.creative_id || '',
            dcId,
            meta?.video_id || '',
            meta?.name || `创意 #${dcId}`,
            imp,
            clk,
            spend,
            conv,
            rev,
            now,
          ],
        );
        upserted += 1;
      }
    } catch {
      // ignore per-account report error
    }
  }
  return { accounts_scanned: scanned, rows_upserted: upserted };
}

/**
 * 汇总近 N 天单素材赛马榜单 + 确定性 AI 判定（winner / loser / fatigue / learning）。
 */
export async function getCreativeRaceItems(options?: {
  days?: number;
  gameKey?: string;
}): Promise<UaCreativeRaceItem[]> {
  if (!isMysqlMode()) return [];
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Number(options?.days) || 14));
  const fromDate = addDays(toShanghaiDateKey(Date.now()), -(windowDays - 1));
  const filterGame = options?.gameKey ? resolveCanonicalGameKey(options.gameKey) : '';

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    filterGame
      ? `SELECT * FROM ua_creative_daily_metrics WHERE metric_date >= ? AND game_key = ? ORDER BY metric_date ASC`
      : `SELECT * FROM ua_creative_daily_metrics WHERE metric_date >= ? ORDER BY metric_date ASC`,
    filterGame ? [fromDate, filterGame] : [fromDate],
  );
  if (!rows.length) return [];

  const promoCreatives = await listPromoCreatives({ limit: 150 }).catch(() => []);
  const promoMap = new Map(promoCreatives.map((c) => [c.creative_id, c]));

  interface Acc {
    game_key: string;
    platform: 'tencent_ads' | 'ocean_engine';
    advertiser_id: string;
    creative_id: string;
    remote_dynamic_creative_id: string;
    remote_video_id: string;
    creative_name: string;
    impressions: number;
    clicks: number;
    spend_cny: number;
    conversions: number;
    revenue_cny: number;
    last_metric_date: string;
    dailyCtrs: Array<{ date: string; ctr: number }>;
  }

  const byKey = new Map<string, Acc>();
  for (const r of rows) {
    const advId = cleanStr(r.advertiser_id, 64);
    const dcId = cleanStr(r.remote_dynamic_creative_id, 64);
    const cid = cleanStr(r.creative_id, 128);
    const key = cid ? `${advId}|cid:${cid}` : `${advId}|dc:${dcId}`;
    let slot = byKey.get(key);
    if (!slot) {
      slot = {
        game_key: resolveCanonicalGameKey(cleanStr(r.game_key, 64)),
        platform: cleanStr(r.platform, 32) === 'ocean_engine' ? 'ocean_engine' : 'tencent_ads',
        advertiser_id: advId,
        creative_id: cid,
        remote_dynamic_creative_id: dcId,
        remote_video_id: cleanStr(r.remote_video_id, 64),
        creative_name: cleanStr(r.creative_name, 191),
        impressions: 0,
        clicks: 0,
        spend_cny: 0,
        conversions: 0,
        revenue_cny: 0,
        last_metric_date: cleanStr(r.metric_date, 16),
        dailyCtrs: [],
      };
      byKey.set(key, slot);
    }
    const imp = Math.max(0, Math.round(cleanNum(r.impressions)));
    const clk = Math.max(0, Math.round(cleanNum(r.clicks)));
    slot.impressions += imp;
    slot.clicks += clk;
    slot.spend_cny = round2(slot.spend_cny + cleanNum(r.spend_cny));
    slot.conversions += Math.max(0, Math.round(cleanNum(r.conversions)));
    slot.revenue_cny = round2(slot.revenue_cny + cleanNum(r.revenue_cny));
    const md = cleanStr(r.metric_date, 16);
    if (md > slot.last_metric_date) slot.last_metric_date = md;
    if (imp >= 100) slot.dailyCtrs.push({ date: md, ctr: clk / imp });
  }

  const items: UaCreativeRaceItem[] = [];
  for (const s of byKey.values()) {
    const promo = s.creative_id ? promoMap.get(s.creative_id) : undefined;
    const desc = getGameDescriptor(s.game_key);
    const ctr = s.impressions > 0 ? round4(s.clicks / s.impressions) : null;
    const cpa = s.conversions > 0 ? round2(s.spend_cny / s.conversions) : null;
    const roas = s.spend_cny > 0 ? round4(s.revenue_cny / s.spend_cny) : null;
    const peakCtr = s.dailyCtrs.length ? Math.max(...s.dailyCtrs.map((d) => d.ctr)) : null;
    const recentSlice = s.dailyCtrs.slice(-2);
    const recentCtr = recentSlice.length
      ? recentSlice.reduce((sum, x) => sum + x.ctr, 0) / recentSlice.length
      : null;

    const evalRes = evaluateCreativeRaceVerdict({
      impressions: s.impressions,
      clicks: s.clicks,
      spend_cny: s.spend_cny,
      conversions: s.conversions,
      revenue_cny: s.revenue_cny,
      peak_ctr: peakCtr,
      recent_ctr: recentCtr,
    });

    items.push({
      game_key: s.game_key,
      display_name: desc?.displayName || s.game_key || '未归属',
      platform: s.platform,
      advertiser_id: s.advertiser_id,
      creative_id: s.creative_id || `dc_${s.remote_dynamic_creative_id}`,
      remote_dynamic_creative_id: s.remote_dynamic_creative_id,
      remote_video_id: s.remote_video_id,
      title: promo?.title || s.creative_name || s.creative_id,
      preview_url: promo?.preview_url || '',
      impressions: s.impressions,
      clicks: s.clicks,
      ctr,
      spend_cny: s.spend_cny,
      conversions: s.conversions,
      cpa_cny: cpa,
      revenue_cny: s.revenue_cny,
      roas,
      ai_verdict: evalRes.verdict,
      ai_suggestion: evalRes.suggestion,
      last_metric_date: s.last_metric_date,
    });
  }

  return items.sort((a, b) => b.spend_cny - a.spend_cny || b.impressions - a.impressions).slice(0, 40);
}

const REMOTE_STATUS_TTL_MS = 60_000;
const remoteDeliveryCache = new Map<string, { expiresAt: number; data: UaRemoteDeliverySnapshot }>();

export function clearTencentRemoteStatusCache(remoteCampaignId?: string): void {
  if (!remoteCampaignId) {
    remoteDeliveryCache.clear();
    return;
  }
  const needle = String(remoteCampaignId).trim();
  for (const key of Array.from(remoteDeliveryCache.keys())) {
    if (key.endsWith(`:${needle}`)) remoteDeliveryCache.delete(key);
  }
}

function mapTencentElementTypeLabel(elementType: string): string {
  const s = String(elementType || '').toUpperCase();
  if (s.includes('VIDEO')) return '视频';
  if (s.includes('IMAGE')) return '封面/图片';
  if (s.includes('TEXT')) return '文案';
  if (s.includes('URL')) return '落地链接';
  return s || '素材元素';
}

/**
 * 实时只读拉取已推腾讯广告组与旗下动态创意的官方审核/投放状态（含 60s 内存缓存与元素级拒审/待审明细），
 * 让负责人在 GameOS 界面直接感知“审核中 / 过审在投 / 拒审原因”，无需再切回 ad.qq.com。
 */
export async function fetchTencentCampaignRemoteDeliveries(
  campaigns: UaCampaignRecord[],
  options?: { force?: boolean },
): Promise<Map<number, UaRemoteDeliverySnapshot>> {
  const out = new Map<number, UaRemoteDeliverySnapshot>();
  const targets = campaigns.filter(
    (c) => c.platform === 'tencent_ads' && c.remote_campaign_id && c.account_id && c.status !== 'killed',
  );
  if (!targets.length) return out;

  const now = Date.now();
  const force = Boolean(options?.force);

  // 按 account_id 分组减少令牌查询次数
  const byAcc = new Map<number, UaCampaignRecord[]>();
  for (const camp of targets) {
    const cacheKey = `${camp.account_id}:${camp.remote_campaign_id}`;
    const cached = !force ? remoteDeliveryCache.get(cacheKey) : undefined;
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
        const resolved = await resolveWorkingTencentAccessToken(accId);
        tokenInfo = { accessToken: resolved.accessToken, advertiserId: resolved.advertiserId };
      } catch {
        return;
      }

      const advId = tokenInfo.advertiserId;
      if (!advId) return;

      await Promise.all(
        camps.map(async (camp) => {
          const adgroupId = String(camp.remote_campaign_id || '').trim();
          const cacheKey = `${accId}:${adgroupId}`;
          try {
            type TencentAdgroupRow = {
              adgroup_id?: number | string;
              configured_status?: string;
              system_status?: string;
              daily_budget?: number;
              begin_date?: string;
              end_date?: string;
              bid_amount?: number;
              bid_mode?: string;
              optimization_goal?: string;
              deep_conversion_spec?: {
                deep_conversion_type?: string;
                deep_conversion_worth_spec?: { goal?: string; expected_roi?: number };
                deep_conversion_behavior_spec?: { goal?: string; bid_amount?: number };
              };
            };
            const fetchAdgroupWithFields = (fields: string[]) =>
              tadsRequest<{ list?: TencentAdgroupRow[] }>({
                method: 'GET',
                endpoint: 'v3.0/adgroups/get',
                accessToken: tokenInfo.accessToken,
                query: {
                  account_id: advId,
                  filtering: JSON.stringify([{ field: 'adgroup_id', operator: 'EQUALS', values: [adgroupId] }]),
                  fields: JSON.stringify(fields),
                },
              });

            const [agResPrimary, dcRes] = await Promise.all([
              fetchAdgroupWithFields([
                'adgroup_id',
                'configured_status',
                'system_status',
                'daily_budget',
                'begin_date',
                'end_date',
                'bid_amount',
                'bid_mode',
                'optimization_goal',
                'deep_conversion_spec',
              ]),
              tadsRequest<{
                list?: Array<{
                  dynamic_creative_id?: number | string;
                  dynamic_creative_name?: string;
                  configured_status?: string;
                  system_status?: string;
                  is_deleted?: boolean;
                  creative_components?: { video?: Array<{ value?: { video_id?: string | number } }> };
                }>;
              }>({
                method: 'GET',
                endpoint: 'v3.0/dynamic_creatives/get',
                accessToken: tokenInfo.accessToken,
                query: {
                  account_id: advId,
                  filtering: JSON.stringify([{ field: 'adgroup_id', operator: 'EQUALS', values: [adgroupId] }]),
                  fields: JSON.stringify([
                    'dynamic_creative_id',
                    'dynamic_creative_name',
                    'configured_status',
                    'system_status',
                    'is_deleted',
                    'creative_components',
                  ]),
                  page_size: '30',
                },
              }),
            ]);

            const agRes =
              agResPrimary.code === 0 && agResPrimary.data?.list?.length
                ? agResPrimary
                : await fetchAdgroupWithFields([
                    'adgroup_id',
                    'configured_status',
                    'system_status',
                    'daily_budget',
                    'begin_date',
                    'end_date',
                    'bid_amount',
                  ]);

            const ag = agRes.data?.list?.[0];
            if (!ag) return;

            const rawDcs = (dcRes.data?.list || []).filter((d) => !d.is_deleted && d.dynamic_creative_id);
            const dcIdsToInspect = rawDcs
              .filter((d) => {
                const sys = String(d.system_status || '').toUpperCase();
                return sys.includes('PENDING') || sys.includes('DENIED') || sys.includes('REJECT') || !sys;
              })
              .map((d) => Number(d.dynamic_creative_id) || d.dynamic_creative_id);

            const reviewByDc = new Map<
              string,
              { pending: string[]; rejected: Array<{ element_type: string; reason: string }> }
            >();
            if (dcIdsToInspect.length > 0) {
              try {
                const revRes = await tadsRequest<{
                  list?: Array<{
                    dynamic_creative_id?: number | string;
                    element_result_list?: Array<{
                      element_type?: string;
                      review_status?: string;
                      element_reject_detail_info?: Array<{
                        reject_reason?: string;
                        reject_info_location?: string;
                      }>;
                    }>;
                  }>;
                }>({
                  method: 'GET',
                  endpoint: 'v3.0/dynamic_creative_review_results/get',
                  accessToken: tokenInfo.accessToken,
                  query: {
                    account_id: advId,
                    dynamic_creative_id_list: JSON.stringify(dcIdsToInspect),
                  },
                });
                for (const item of revRes.data?.list || []) {
                  const idKey = String(item.dynamic_creative_id || '');
                  const pendingSet = new Set<string>();
                  const rejectedList: Array<{ element_type: string; reason: string }> = [];
                  for (const el of item.element_result_list || []) {
                    const st = String(el.review_status || '').toUpperCase();
                    const typeLabel = mapTencentElementTypeLabel(String(el.element_type || ''));
                    if (st.includes('PENDING')) {
                      pendingSet.add(typeLabel);
                    } else if (st.includes('DENIED') || st.includes('REJECT')) {
                      const reasons = (el.element_reject_detail_info || [])
                        .map((x) => cleanStr(x.reject_reason || x.reject_info_location || '', 120))
                        .filter(Boolean);
                      rejectedList.push({
                        element_type: typeLabel,
                        reason: reasons.join('；') || '审核未通过（请核对视频/文案规范）',
                      });
                    }
                  }
                  reviewByDc.set(idKey, { pending: Array.from(pendingSet), rejected: rejectedList });
                }
              } catch {
                // 元素级审核明细失败不影响主状态展示
              }
            }

            const creatives: UaRemoteCreativeReviewItem[] = rawDcs
              .map((dc) => {
                const dcId = String(dc.dynamic_creative_id || '');
                const rev = reviewByDc.get(dcId);
                const cls = classifyTencentCreativeStatus({
                  configuredStatus: String(dc.configured_status || ''),
                  systemStatus: String(dc.system_status || ''),
                  pendingElements: rev?.pending,
                  rejectedElements: rev?.rejected,
                });
                return {
                  dynamic_creative_id: dcId,
                  name: cleanStr(dc.dynamic_creative_name, 160),
                  video_id: String(dc.creative_components?.video?.[0]?.value?.video_id || ''),
                  configured_status: String(dc.configured_status || ''),
                  system_status: String(dc.system_status || ''),
                  review_badge: cls.badge,
                  review_label: cls.label,
                  pending_elements: rev?.pending || [],
                  rejected_elements: rev?.rejected || [],
                };
              })
              .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

            const creativesApproved = creatives.filter((c) => c.review_badge === 'approved').length;
            const creativesPending = creatives.filter((c) => c.review_badge === 'pending').length;
            const creativesRejected = creatives.filter((c) => c.review_badge === 'rejected').length;

            const agCls = classifyTencentAdgroupStatus({
              configuredStatus: String(ag.configured_status || ''),
              systemStatus: String(ag.system_status || ''),
              creativesTotal: creatives.length,
              creativesApproved,
              creativesPending,
              creativesRejected,
            });

            const bidAmountFen =
              ag.bid_amount !== undefined && ag.bid_amount !== null ? Number(ag.bid_amount) : null;
            const optGoal = cleanStr(ag.optimization_goal, 64);
            const worthSpec = ag.deep_conversion_spec?.deep_conversion_worth_spec;
            const behaviorSpec = ag.deep_conversion_spec?.deep_conversion_behavior_spec;
            const deepGoal = cleanStr(worthSpec?.goal || behaviorSpec?.goal || '', 64);
            const expectedRoi =
              worthSpec?.expected_roi !== undefined &&
              worthSpec?.expected_roi !== null &&
              Number.isFinite(Number(worthSpec.expected_roi)) &&
              Number(worthSpec.expected_roi) > 0
                ? Number(worthSpec.expected_roi)
                : null;
            const deepBidFen =
              behaviorSpec?.bid_amount !== undefined &&
              behaviorSpec?.bid_amount !== null &&
              Number.isFinite(Number(behaviorSpec.bid_amount)) &&
              Number(behaviorSpec.bid_amount) > 0
                ? Number(behaviorSpec.bid_amount)
                : null;
            const bidMeta = formatUaBidSummary({
              bidAmountFen,
              optimizationGoal: optGoal || undefined,
              deepConversionGoal: deepGoal || undefined,
              expectedRoi,
              deepBidAmountFen: deepBidFen,
              fallbackBidStrategy: camp.bid_strategy,
            });

            const snap: UaRemoteDeliverySnapshot = {
              platform: 'tencent_ads',
              remote_campaign_id: adgroupId,
              configured_status: String(ag.configured_status || ''),
              system_status: String(ag.system_status || ''),
              delivery_badge: agCls.badge,
              delivery_label: agCls.label,
              daily_budget_cny: ag.daily_budget ? round2(Number(ag.daily_budget) / 100) : null,
              begin_date: cleanStr(ag.begin_date, 16),
              end_date: cleanStr(ag.end_date, 16),
              bid_amount_fen: bidAmountFen,
              bid_mode: cleanStr(ag.bid_mode, 32) || undefined,
              optimization_goal: optGoal || undefined,
              optimization_goal_label: bidMeta.goal_label || undefined,
              deep_conversion_goal: deepGoal || undefined,
              expected_roi: expectedRoi,
              deep_bid_amount_fen: deepBidFen,
              bid_summary: bidMeta.summary || undefined,
              creatives_total: creatives.length,
              creatives_approved: creativesApproved,
              creatives_pending: creativesPending,
              creatives_rejected: creativesRejected,
              creatives,
              fetched_at: Date.now(),
            };
            remoteDeliveryCache.set(cacheKey, { expiresAt: Date.now() + REMOTE_STATUS_TTL_MS, data: snap });
            out.set(camp.id, snap);
          } catch (err) {
            out.set(camp.id, {
              platform: 'tencent_ads',
              remote_campaign_id: adgroupId,
              configured_status: '',
              system_status: '',
              delivery_badge: 'unknown',
              delivery_label: '远端状态拉取超时',
              daily_budget_cny: null,
              begin_date: '',
              end_date: '',
              bid_amount_fen: null,
              creatives_total: 0,
              creatives_approved: 0,
              creatives_pending: 0,
              creatives_rejected: 0,
              creatives: [],
              fetched_at: Date.now(),
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }),
      );
    }),
  );

  return out;
}
