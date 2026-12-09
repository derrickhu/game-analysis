import type {
  CoreDashboardAdDepthBin,
  CoreDashboardAnomalyItem,
  CoreDashboardDailyRow,
  CoreDashboardDataHealth,
  CoreDashboardMonetization,
  CoreDashboardOnlinePoint,
  CoreDashboardPublishing,
  CoreDashboardResponse,
  CoreDashboardRetention,
  CoreDashboardScale,
  CoreDashboardTechHealth,
  CoreDashboardTrafficMixItem,
} from '../../shared/core-dashboard';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  classifyChannelGroup,
  type ChannelGroup,
} from '../../shared/publishing';
import { getConfig } from '../config';
import { listOpenAnomalies } from '../data-governance';
import { getMysqlPool, isMysqlMode } from '../db';
import {
  PROD_ENV_FILTER_SQL,
  isGmUserKey,
  loadActiveGmAccountNorms,
  loadAnonToUserMap,
  resolveStitchedUserKey,
} from '../identity-stitching';
import { listBusinessDailyInputs, type BusinessDailyInputRow } from '../ltv-db';
import { getTencentAdsDailyReport } from '../tencent-ads';
import { tsToBucket } from './bucket';
import { getLivePaybackToday } from './live-payback';
import { getLtvOverview, toLocalDateKey } from './ltv';
import { getOnlineCurve } from './online-curve';
import { normalizePlatformFilter, PLATFORM_SQL, platformSqlParams } from './platform-filter';
import { getOverview } from './realtime-overview';
import { getRetentionCohortRangeOverview } from './retention';

const USER_KEY_SQL = "COALESCE(NULLIF(user_id, ''), anonymous_id)";
const WECHAT_INCENTIVE_MULTIPLIER = 1.35;
const TENCENT_ADS_LIVE_TIMEOUT_MS = 3500;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function safeDiv(num: number, den: number, digits: 2 | 4 = 4): number | null {
  if (!Number.isFinite(num) || !Number.isFinite(den) || den <= 0) return null;
  const v = num / den;
  return digits === 2 ? round2(v) : round4(v);
}

function dateKeyToStartTs(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00`).getTime();
}

function dateKeyToEndTs(dateKey: string): number {
  return new Date(`${dateKey}T23:59:59.999`).getTime();
}

function addDays(dateKey: string, delta: number): string {
  const d = new Date(`${dateKey}T00:00:00`);
  d.setDate(d.getDate() + delta);
  return toLocalDateKey(d.getTime());
}

function diffDays(fromDate: string, toDate: string): number {
  return Math.floor((dateKeyToStartTs(toDate) - dateKeyToStartTs(fromDate)) / 86_400_000);
}

function weightedAvg(pairs: Array<{ value: number; weight: number }>): { value: number | null; totalWeight: number } {
  let num = 0;
  let den = 0;
  for (const item of pairs) {
    if (!Number.isFinite(item.value) || !Number.isFinite(item.weight) || item.weight <= 0) continue;
    num += item.value * item.weight;
    den += item.weight;
  }
  return { value: den > 0 ? round4(num / den) : null, totalWeight: den };
}

function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

function cleanStr(value: unknown, maxLen = 191): string {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clockOf(label: string): string {
  return label.includes(' ') ? label.split(' ').pop() || label : label;
}

function settledRevenueForPlatform(input: BusinessDailyInputRow | undefined, platform: string): number {
  if (!input) return 0;
  if (platform === 'wechat') return Number(input.wechat_ad_revenue_cny || 0);
  if (platform === 'douyin') return Number(input.douyin_ad_revenue_cny || 0);
  if (!platform) {
    return Number(input.wechat_ad_revenue_cny || 0) + Number(input.douyin_ad_revenue_cny || 0);
  }
  return 0;
}

interface UserDailyAggRow {
  date_key: string;
  dau: number;
  new_users: number;
  session_cnt: number;
  ad_request_cnt: number;
  ad_show_cnt: number;
  ad_complete_cnt: number;
  ad_users: number;
  est_ad_rev: number;
  iap_rev: number;
  paying_users: number;
  share_cnt: number;
  share_users: number;
}

interface PublisherExposureRow {
  date_key: string;
  req_succ_count: number;
  exposure_count: number;
  income_cny: number;
}

interface LiveStitchedWindow {
  dauUsers: Set<string>;
  adShowUsers: Set<string>;
  adShowsByUser: Map<string, number>;
  dau: number;
  ad_uau: number;
  ad_users_in_dau: number;
  zero_ad_users: number;
  ad_penetration_rate: number;
  ad_depth_bins: CoreDashboardAdDepthBin[];
  session_start_cnt: number;
  ad_request_cnt: number;
  ad_show_cnt: number;
  ad_complete_cnt: number;
  share_cnt: number;
  share_users: number;
  iap_rev: number;
  paying_users: number;
}

function isAdCompletedParams(params: Record<string, unknown>): boolean {
  const value = params.completed ?? params.is_ended ?? params.isEnded;
  return value === true || value === 1 || value === 'true' || value === '1';
}

function buildAdDepthBins(
  dauUsers: ReadonlySet<string>,
  adShowsByUser: ReadonlyMap<string, number>,
): CoreDashboardAdDepthBin[] {
  const total = dauUsers.size;
  let b0 = 0;
  let b1 = 0;
  let b23 = 0;
  let b49 = 0;
  let b10 = 0;
  for (const uk of dauUsers) {
    const cnt = adShowsByUser.get(uk) || 0;
    if (cnt <= 0) b0 += 1;
    else if (cnt === 1) b1 += 1;
    else if (cnt <= 3) b23 += 1;
    else if (cnt <= 9) b49 += 1;
    else b10 += 1;
  }
  const share = (u: number) => (total > 0 ? round4(u / total) : 0);
  return [
    { key: 'zero', label: '0次(零广)', users: b0, share: share(b0), tone: 'muted' },
    { key: '1', label: '1次', users: b1, share: share(b1), tone: 'blue' },
    { key: '2_3', label: '2–3次', users: b23, share: share(b23), tone: 'teal' },
    { key: '4_9', label: '4–9次', users: b49, share: share(b49), tone: 'amber' },
    { key: '10_plus', label: '10+次', users: b10, share: share(b10), tone: 'purple' },
  ];
}

function emptyLiveStitchedWindow(): LiveStitchedWindow {
  const emptySet = new Set<string>();
  const emptyMap = new Map<string, number>();
  return {
    dauUsers: emptySet,
    adShowUsers: emptySet,
    adShowsByUser: emptyMap,
    dau: 0,
    ad_uau: 0,
    ad_users_in_dau: 0,
    zero_ad_users: 0,
    ad_penetration_rate: 0,
    ad_depth_bins: buildAdDepthBins(emptySet, emptyMap),
    session_start_cnt: 0,
    ad_request_cnt: 0,
    ad_show_cnt: 0,
    ad_complete_cnt: 0,
    share_cnt: 0,
    share_users: 0,
    iap_rev: 0,
    paying_users: 0,
  };
}

/**
 * 实时事件窗口的「身份归并 + 剔除 GM/测试环境」精准扫描：
 * 保证实时口径与 analytics_user_daily 100% 对齐，且 ad_users_in_dau ÷ dau 严格等于 ad_penetration_rate。
 */
async function queryLiveStitchedWindow(
  gameKey: string,
  fromTs: number,
  toTs: number,
  platform: string,
  anonMap: ReadonlyMap<string, string>,
  gmNorms: ReadonlySet<string>,
): Promise<LiveStitchedWindow> {
  if (!isMysqlMode() || toTs < fromTs) return emptyLiveStitchedWindow();
  const pool = await getMysqlPool();
  const platformParams = platformSqlParams(platform);
  const [rows] = await pool.query(
    `SELECT event_name, user_id, anonymous_id, params_json
       FROM analytics_events
      WHERE game_key = ?
        AND event_name IN ('session_start', 'ad_request', 'ad_show', 'ad_close', 'share_app_message', 'purchase_complete')
        AND event_ts BETWEEN ? AND ?${PLATFORM_SQL}${PROD_ENV_FILTER_SQL}`,
    [gameKey, fromTs, toTs, ...platformParams],
  );
  const dauUsers = new Set<string>();
  const adShowUsers = new Set<string>();
  const adShowsByUser = new Map<string, number>();
  const shareUsers = new Set<string>();
  const payingUsers = new Set<string>();
  let sessionStartCnt = 0;
  let adReqCnt = 0;
  let adShowCnt = 0;
  let adCompCnt = 0;
  let shareCnt = 0;
  let iapRev = 0;

  for (const r of rows as Array<Record<string, unknown>>) {
    const uk = resolveStitchedUserKey(
      r.user_id as string | null,
      r.anonymous_id as string | null,
      anonMap,
    );
    if (!uk || isGmUserKey(uk, gmNorms)) continue;
    const ev = String(r.event_name || '');
    if (ev === 'session_start') {
      dauUsers.add(uk);
      sessionStartCnt += 1;
    } else if (ev === 'ad_request') {
      adReqCnt += 1;
    } else if (ev === 'ad_show') {
      adShowUsers.add(uk);
      adShowsByUser.set(uk, (adShowsByUser.get(uk) || 0) + 1);
      adShowCnt += 1;
    } else if (ev === 'ad_close') {
      if (isAdCompletedParams(parseJsonObject(r.params_json))) {
        adCompCnt += 1;
      }
    } else if (ev === 'share_app_message') {
      shareCnt += 1;
      shareUsers.add(uk);
    } else if (ev === 'purchase_complete') {
      const p = parseJsonObject(r.params_json);
      const rawAmt = p.amount_cny ?? p.revenue_cny ?? p.amount ?? 0;
      const amt = Number(rawAmt);
      if (Number.isFinite(amt) && amt > 0) {
        iapRev += amt;
        payingUsers.add(uk);
      }
    }
  }

  let adUsersInDau = 0;
  for (const uk of dauUsers) {
    if ((adShowsByUser.get(uk) || 0) > 0) adUsersInDau += 1;
  }
  const dau = dauUsers.size;
  const zeroAdUsers = Math.max(0, dau - adUsersInDau);
  const adPenetrationRate = dau > 0 ? round2((adUsersInDau / dau) * 100) : 0;

  return {
    dauUsers,
    adShowUsers,
    adShowsByUser,
    dau,
    ad_uau: adShowUsers.size,
    ad_users_in_dau: adUsersInDau,
    zero_ad_users: zeroAdUsers,
    ad_penetration_rate: adPenetrationRate,
    ad_depth_bins: buildAdDepthBins(dauUsers, adShowsByUser),
    session_start_cnt: sessionStartCnt,
    ad_request_cnt: adReqCnt,
    ad_show_cnt: adShowCnt,
    ad_complete_cnt: adCompCnt,
    share_cnt: shareCnt,
    share_users: shareUsers.size,
    iap_rev: round2(iapRev),
    paying_users: payingUsers.size,
  };
}

/**
 * 基于 analytics_user_daily 的窗口去重广告观看深度分布；
 * 若窗口包含今天，无缝叠加今日实时 liveMerge，消除多日窗口的今日滞后。
 */
async function queryUserDailyDepthSummary(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
  liveMerge?: LiveStitchedWindow | null,
): Promise<{
  dauUsers: Set<string>;
  adShowUsers: Set<string>;
  adShowsByUser: Map<string, number>;
  dau: number;
  ad_uau: number;
  ad_users_in_dau: number;
  zero_ad_users: number;
  ad_penetration_rate: number;
  ad_depth_bins: CoreDashboardAdDepthBin[];
}> {
  const dauUsers = new Set<string>();
  const adShowUsers = new Set<string>();
  const adShowsByUser = new Map<string, number>();

  if (isMysqlMode() && fromDate <= toDate) {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(
      `SELECT user_key,
              MAX(is_active) AS was_active,
              SUM(ad_show_cnt) AS shows
         FROM analytics_user_daily
        WHERE game_key = ?
          AND (? = '' OR platform = ?)
          AND date_key BETWEEN ? AND ?
        GROUP BY user_key`,
      [gameKey, platform, platform, fromDate, toDate],
    );
    for (const r of rows as Array<Record<string, unknown>>) {
      const uk = String(r.user_key || '');
      if (!uk) continue;
      const shows = Number(r.shows || 0);
      if (Number(r.was_active || 0) > 0) dauUsers.add(uk);
      if (shows > 0) {
        adShowUsers.add(uk);
        adShowsByUser.set(uk, (adShowsByUser.get(uk) || 0) + shows);
      }
    }
  }

  if (liveMerge) {
    for (const uk of liveMerge.dauUsers) dauUsers.add(uk);
    for (const [uk, cnt] of liveMerge.adShowsByUser.entries()) {
      if (cnt > 0) {
        adShowUsers.add(uk);
        adShowsByUser.set(uk, (adShowsByUser.get(uk) || 0) + cnt);
      }
    }
  }

  let adUsersInDau = 0;
  for (const uk of dauUsers) {
    if ((adShowsByUser.get(uk) || 0) > 0) adUsersInDau += 1;
  }
  const dau = dauUsers.size;
  const zeroAdUsers = Math.max(0, dau - adUsersInDau);
  return {
    dauUsers,
    adShowUsers,
    adShowsByUser,
    dau,
    ad_uau: adShowUsers.size,
    ad_users_in_dau: adUsersInDau,
    zero_ad_users: zeroAdUsers,
    ad_penetration_rate: dau > 0 ? round2((adUsersInDau / dau) * 100) : 0,
    ad_depth_bins: buildAdDepthBins(dauUsers, adShowsByUser),
  };
}

async function queryTechHealthSummary(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
): Promise<CoreDashboardTechHealth> {
  const empty: CoreDashboardTechHealth = {
    boot_p50_ms: null,
    boot_p90_ms: null,
    boot_stage: '',
    error_users: 0,
    error_cnt: 0,
    error_rate: null,
    sdk_dropped_cnt: 0,
    openid_coverage_rate: null,
    latest_app_version: '',
    sample_days: 0,
  };
  if (!isMysqlMode()) return empty;
  const pool = await getMysqlPool();
  const out: CoreDashboardTechHealth = { ...empty };

  try {
    const [bootRows] = await pool.query(
      `SELECT stage,
              SUM(users_cnt) AS users_sum,
              ROUND(SUM(p50_ms * GREATEST(users_cnt, 1)) / GREATEST(SUM(GREATEST(users_cnt, 1)), 1)) AS avg_p50,
              ROUND(SUM(p90_ms * GREATEST(users_cnt, 1)) / GREATEST(SUM(GREATEST(users_cnt, 1)), 1)) AS avg_p90
         FROM fact_boot_funnel_daily
        WHERE game_key = ?
          AND (? = '' OR platform = ?)
          AND date_key BETWEEN ? AND ?
          AND p50_ms > 0
        GROUP BY stage`,
      [gameKey, platform, platform, fromDate, toDate],
    );
    const list = bootRows as Array<Record<string, unknown>>;
    const preferredOrder = ['home_ready', 'first_frame', 'scene_ready', 'main_loaded', 'sdk_ready'];
    let picked: Record<string, unknown> | undefined;
    for (const st of preferredOrder) {
      picked = list.find((r) => String(r.stage || '') === st);
      if (picked) break;
    }
    if (!picked && list.length > 0) {
      picked = [...list].sort((a, b) => Number(b.avg_p50 || 0) - Number(a.avg_p50 || 0))[0];
    }
    if (picked) {
      out.boot_stage = String(picked.stage || '');
      out.boot_p50_ms = Number(picked.avg_p50 || 0) || null;
      out.boot_p90_ms = Number(picked.avg_p90 || 0) || null;
    }
  } catch {
    // optional fact table
  }

  try {
    const [techRows] = await pool.query(
      `SELECT COUNT(DISTINCT date_key) AS sample_days,
              SUM(active_users) AS active_sum,
              SUM(error_users) AS err_users_sum,
              SUM(error_cnt) AS err_cnt_sum,
              SUM(sdk_dropped_cnt) AS drop_sum
         FROM fact_tech_health_daily
        WHERE game_key = ?
          AND (? = '' OR platform = ?)
          AND date_key BETWEEN ? AND ?`,
      [gameKey, platform, platform, fromDate, toDate],
    );
    const r = (techRows as Array<Record<string, unknown>>)[0];
    if (r) {
      const actSum = Number(r.active_sum || 0);
      const errUsers = Number(r.err_users_sum || 0);
      out.sample_days = Number(r.sample_days || 0);
      out.error_users = errUsers;
      out.error_cnt = Number(r.err_cnt_sum || 0);
      out.sdk_dropped_cnt = Number(r.drop_sum || 0);
      out.error_rate = actSum > 0 ? round4(Math.min(1, errUsers / actSum)) : null;
    }
  } catch {
    // optional fact table
  }

  try {
    const platformParams = platformSqlParams(platform);
    const [uidRows] = await pool.query(
      `SELECT COUNT(DISTINCT ${USER_KEY_SQL}) AS all_u,
              COUNT(DISTINCT NULLIF(user_id, '')) AS uid_u,
              MAX(CASE WHEN app_version NOT IN ('', '0.0.0', '0.1.0', '1.0.0') THEN app_version ELSE NULL END) AS latest_ver
         FROM analytics_events
        WHERE game_key = ?
          AND event_ts >= ?${PLATFORM_SQL}${PROD_ENV_FILTER_SQL}`,
      [gameKey, dateKeyToStartTs(fromDate), ...platformParams],
    );
    const r = (uidRows as Array<Record<string, unknown>>)[0];
    if (r) {
      const allU = Number(r.all_u || 0);
      const uidU = Number(r.uid_u || 0);
      if (allU > 0) out.openid_coverage_rate = round2((uidU / allU) * 100);
      if (r.latest_ver) out.latest_app_version = String(r.latest_ver);
    }
  } catch {
    // ignore
  }

  return out;
}

interface WindowUserDailySummary {
  unique_active_users: number;
  active_user_days: number;
  new_users: number;
  session_cnt: number;
  ad_request_cnt: number;
  ad_show_cnt: number;
  ad_complete_cnt: number;
  ad_uau: number;
  ad_user_days: number;
  est_ad_rev: number;
  iap_rev: number;
  paying_users: number;
  share_cnt: number;
  share_users: number;
}

async function queryDailyAggFromUserDaily(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
): Promise<Map<string, UserDailyAggRow>> {
  const map = new Map<string, UserDailyAggRow>();
  if (!isMysqlMode()) return map;
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT date_key,
            COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS dau,
            COUNT(DISTINCT CASE WHEN is_new_user = 1 THEN user_key END) AS new_users,
            SUM(session_cnt) AS session_cnt,
            SUM(ad_request_cnt) AS ad_request_cnt,
            SUM(ad_show_cnt) AS ad_show_cnt,
            SUM(ad_complete_cnt) AS ad_complete_cnt,
            COUNT(DISTINCT CASE WHEN is_active = 1 AND ad_show_cnt > 0 THEN user_key END) AS ad_users,
            ROUND(SUM(ad_revenue_estimated_cny), 4) AS est_ad_rev,
            ROUND(SUM(IFNULL(iap_revenue_cny, 0)), 4) AS iap_rev,
            COUNT(DISTINCT CASE WHEN IFNULL(iap_revenue_cny, 0) > 0 THEN user_key END) AS paying_users,
            SUM(share_cnt) AS share_cnt,
            COUNT(DISTINCT CASE WHEN share_cnt > 0 THEN user_key END) AS share_users
       FROM analytics_user_daily
      WHERE game_key = ?
        AND (? = '' OR platform = ?)
        AND date_key BETWEEN ? AND ?
      GROUP BY date_key`,
    [gameKey, platform, platform, fromDate, toDate],
  );
  for (const r of rows as Array<Record<string, unknown>>) {
    const dk = String(r.date_key || '');
    if (!dk) continue;
    map.set(dk, {
      date_key: dk,
      dau: Number(r.dau || 0),
      new_users: Number(r.new_users || 0),
      session_cnt: Number(r.session_cnt || 0),
      ad_request_cnt: Number(r.ad_request_cnt || 0),
      ad_show_cnt: Number(r.ad_show_cnt || 0),
      ad_complete_cnt: Number(r.ad_complete_cnt || 0),
      ad_users: Number(r.ad_users || 0),
      est_ad_rev: Number(r.est_ad_rev || 0),
      iap_rev: Number(r.iap_rev || 0),
      paying_users: Number(r.paying_users || 0),
      share_cnt: Number(r.share_cnt || 0),
      share_users: Number(r.share_users || 0),
    });
  }
  return map;
}

async function queryWindowSummaryFromUserDaily(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
): Promise<WindowUserDailySummary> {
  const empty: WindowUserDailySummary = {
    unique_active_users: 0,
    active_user_days: 0,
    new_users: 0,
    session_cnt: 0,
    ad_request_cnt: 0,
    ad_show_cnt: 0,
    ad_complete_cnt: 0,
    ad_uau: 0,
    ad_user_days: 0,
    est_ad_rev: 0,
    iap_rev: 0,
    paying_users: 0,
    share_cnt: 0,
    share_users: 0,
  };
  if (!isMysqlMode() || fromDate > toDate) return empty;
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS unique_active_users,
            COUNT(DISTINCT CASE WHEN is_active = 1 THEN CONCAT(date_key, '|', user_key) END) AS active_user_days,
            COUNT(DISTINCT CASE WHEN is_new_user = 1 THEN user_key END) AS new_users,
            SUM(session_cnt) AS session_cnt,
            SUM(ad_request_cnt) AS ad_request_cnt,
            SUM(ad_show_cnt) AS ad_show_cnt,
            SUM(ad_complete_cnt) AS ad_complete_cnt,
            COUNT(DISTINCT CASE WHEN ad_show_cnt > 0 THEN user_key END) AS ad_uau,
            COUNT(DISTINCT CASE WHEN is_active = 1 AND ad_show_cnt > 0 THEN CONCAT(date_key, '|', user_key) END) AS ad_user_days,
            ROUND(SUM(ad_revenue_estimated_cny), 4) AS est_ad_rev,
            ROUND(SUM(IFNULL(iap_revenue_cny, 0)), 4) AS iap_rev,
            COUNT(DISTINCT CASE WHEN IFNULL(iap_revenue_cny, 0) > 0 THEN user_key END) AS paying_users,
            SUM(share_cnt) AS share_cnt,
            COUNT(DISTINCT CASE WHEN share_cnt > 0 THEN user_key END) AS share_users
       FROM analytics_user_daily
      WHERE game_key = ?
        AND (? = '' OR platform = ?)
        AND date_key BETWEEN ? AND ?`,
    [gameKey, platform, platform, fromDate, toDate],
  );
  const r = (rows as Array<Record<string, unknown>>)[0];
  if (!r) return empty;
  return {
    unique_active_users: Number(r.unique_active_users || 0),
    active_user_days: Number(r.active_user_days || 0),
    new_users: Number(r.new_users || 0),
    session_cnt: Number(r.session_cnt || 0),
    ad_request_cnt: Number(r.ad_request_cnt || 0),
    ad_show_cnt: Number(r.ad_show_cnt || 0),
    ad_complete_cnt: Number(r.ad_complete_cnt || 0),
    ad_uau: Number(r.ad_uau || 0),
    ad_user_days: Number(r.ad_user_days || 0),
    est_ad_rev: Number(r.est_ad_rev || 0),
    iap_rev: Number(r.iap_rev || 0),
    paying_users: Number(r.paying_users || 0),
    share_cnt: Number(r.share_cnt || 0),
    share_users: Number(r.share_users || 0),
  };
}

async function queryWauMau(
  gameKey: string,
  anchorDate: string,
  today: string,
  platform: string,
): Promise<{ wau: number; mau: number }> {
  if (!isMysqlMode()) return { wau: 0, mau: 0 };
  const pool = await getMysqlPool();
  const mauStart = addDays(anchorDate, -29);
  const wauStart = addDays(anchorDate, -6);
  const includeLiveToday = anchorDate >= today;

  if (includeLiveToday) {
    const todayStart = dateKeyToStartTs(today);
    const now = Date.now();
    const platformParams = platformSqlParams(platform);
    const [rows] = await pool.query(
      `SELECT COUNT(DISTINCT uk) AS mau,
              COUNT(DISTINCT CASE WHEN dk >= ? THEN uk END) AS wau
         FROM (
           SELECT user_key AS uk, date_key AS dk
             FROM analytics_user_daily
            WHERE game_key = ?
              AND (? = '' OR platform = ?)
              AND is_active = 1
              AND date_key BETWEEN ? AND ?
           UNION ALL
           SELECT ${USER_KEY_SQL} AS uk, ? AS dk
             FROM analytics_events
            WHERE game_key = ?
              AND event_name = 'session_start'
              AND event_ts BETWEEN ? AND ?${PLATFORM_SQL}
         ) t`,
      [
        wauStart,
        gameKey,
        platform,
        platform,
        mauStart,
        anchorDate,
        today,
        gameKey,
        todayStart,
        now,
        ...platformParams,
      ],
    );
    const r = (rows as Array<Record<string, unknown>>)[0];
    return { wau: Number(r?.wau || 0), mau: Number(r?.mau || 0) };
  }

  const [rows] = await pool.query(
    `SELECT COUNT(DISTINCT user_key) AS mau,
            COUNT(DISTINCT CASE WHEN date_key >= ? THEN user_key END) AS wau
       FROM analytics_user_daily
      WHERE game_key = ?
        AND (? = '' OR platform = ?)
        AND is_active = 1
        AND date_key BETWEEN ? AND ?`,
    [wauStart, gameKey, platform, platform, mauStart, anchorDate],
  );
  const r = (rows as Array<Record<string, unknown>>)[0];
  return { wau: Number(r?.wau || 0), mau: Number(r?.mau || 0) };
}

async function querySettledThroughDate(
  platform: string,
  today: string,
): Promise<string | null> {
  if (!isMysqlMode()) return null;
  // 只有微信与抖音已接入官方流量主 T+1 账单接口；TapTap/华为/快手无官方接口
  if (platform && platform !== 'wechat' && platform !== 'douyin') return null;

  const pool = await getMysqlPool();
  const candidates: string[] = [];

  if (!platform || platform === 'wechat') {
    try {
      const [rows] = await pool.query(
        `SELECT MAX(date_key) AS max_date
           FROM wechat_publisher_ad_daily
          WHERE date_key < ?
            AND (income_cny > 0 OR exposure_count > 0)`,
        [today],
      );
      const d = String((rows as Array<Record<string, unknown>>)[0]?.max_date || '');
      if (d) candidates.push(d);
    } catch {
      // ignore optional table
    }
    if (candidates.length === 0) {
      try {
        const [rows] = await pool.query(
          `SELECT MAX(date_key) AS max_date
             FROM business_daily_inputs
            WHERE date_key < ?
              AND (wechat_ad_revenue_cny > 0 OR wechat_ad_impressions > 0)`,
          [today],
        );
        const d = String((rows as Array<Record<string, unknown>>)[0]?.max_date || '');
        if (d) candidates.push(d);
      } catch {
        // ignore
      }
    }
  }

  if (!platform || platform === 'douyin') {
    try {
      const [rows] = await pool.query(
        `SELECT MAX(date_key) AS max_date
           FROM douyin_publisher_ad_daily
          WHERE date_key < ?
            AND income_cny > 0`,
        [today],
      );
      const d = String((rows as Array<Record<string, unknown>>)[0]?.max_date || '');
      if (d) candidates.push(d);
    } catch {
      // ignore optional table
    }
    if (platform === 'douyin' && candidates.length === 0) {
      try {
        const [rows] = await pool.query(
          `SELECT MAX(date_key) AS max_date
             FROM business_daily_inputs
            WHERE date_key < ?
              AND douyin_ad_revenue_cny > 0`,
          [today],
        );
        const d = String((rows as Array<Record<string, unknown>>)[0]?.max_date || '');
        if (d) candidates.push(d);
      } catch {
        // ignore
      }
    }
  }

  const valid = candidates.filter((d) => d && d < today).sort();
  return valid.length > 0 ? valid[valid.length - 1] : null;
}

async function queryPublisherExposure(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
): Promise<Map<string, PublisherExposureRow>> {
  const map = new Map<string, PublisherExposureRow>();
  if (!isMysqlMode() || (platform && platform !== 'wechat')) return map;
  try {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(
      `SELECT date_key,
              SUM(req_succ_count) AS req_succ_count,
              SUM(exposure_count) AS exposure_count,
              ROUND(SUM(income_cny), 4) AS income_cny
         FROM wechat_publisher_ad_daily
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
        GROUP BY date_key`,
      [gameKey, fromDate, toDate],
    );
    for (const r of rows as Array<Record<string, unknown>>) {
      const dk = String(r.date_key || '');
      if (!dk) continue;
      map.set(dk, {
        date_key: dk,
        req_succ_count: Number(r.req_succ_count || 0),
        exposure_count: Number(r.exposure_count || 0),
        income_cny: Number(r.income_cny || 0),
      });
    }
  } catch {
    // optional table
  }
  return map;
}

async function queryChannelCostsByDate(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!isMysqlMode()) return map;
  try {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(
      `SELECT date_key, ROUND(SUM(cost_cny), 2) AS total_cost
         FROM channel_cost_ledger
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
        GROUP BY date_key`,
      [gameKey, fromDate, toDate],
    );
    for (const r of rows as Array<Record<string, unknown>>) {
      const dk = String(r.date_key || '');
      if (dk) map.set(dk, Number(r.total_cost || 0));
    }
  } catch {
    // optional table
  }
  return map;
}

async function queryTrafficMix(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
): Promise<{
  source: 'user_attribution' | 'unattributed';
  total_users: number;
  paid_users: number;
  items: CoreDashboardTrafficMixItem[];
}> {
  if (!isMysqlMode()) {
    return { source: 'unattributed', total_users: 0, paid_users: 0, items: [] };
  }
  try {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(
      `SELECT attribution_type, provider, channel_group, channel, click_id, gdt_vid, launch_scene, raw_json
         FROM user_attribution
        WHERE game_key = ?
          AND (? = '' OR analytics_platform = '' OR analytics_platform = ?)
          AND first_seen_ts BETWEEN ? AND ?`,
      [gameKey, platform, platform, dateKeyToStartTs(fromDate), dateKeyToEndTs(toDate)],
    );
    const list = rows as Array<Record<string, unknown>>;
    if (list.length === 0) {
      return { source: 'unattributed', total_users: 0, paid_users: 0, items: [] };
    }
    const counts = new Map<ChannelGroup, number>();
    for (const g of CHANNEL_GROUP_ORDER) counts.set(g, 0);
    for (const r of list) {
      const raw = parseJsonObject(r.raw_json);
      const grp = classifyChannelGroup({
        channelGroup: cleanStr(r.channel_group, 32) || cleanStr(raw.channel_group, 32),
        provider: cleanStr(r.provider, 64),
        channel: cleanStr(r.channel, 64),
        launchScene: cleanStr(r.launch_scene, 64),
        clickId: cleanStr(r.click_id, 191),
        gdtVid: cleanStr(r.gdt_vid, 191),
        fromGame: cleanStr(raw.from_game, 64),
        cpsId: cleanStr(raw.cps_id, 64),
        creatorId: cleanStr(raw.creator_id || raw.backfill_creator_id, 64),
        inviterId: cleanStr(raw.inviter_id, 128),
        attributionType: cleanStr(r.attribution_type, 32),
      });
      counts.set(grp, (counts.get(grp) || 0) + 1);
    }
    const total = list.length;
    const items: CoreDashboardTrafficMixItem[] = CHANNEL_GROUP_ORDER
      .map((grp) => {
        const users = counts.get(grp) || 0;
        const meta = CHANNEL_GROUP_META[grp];
        return {
          channel_group: grp,
          label: meta.shortLabel,
          color: meta.color,
          users,
          share: total > 0 ? round4(users / total) : 0,
        };
      })
      .filter((item) => item.users > 0)
      .sort((a, b) => b.users - a.users);

    return {
      source: 'user_attribution',
      total_users: total,
      paid_users: counts.get('paid_ua') || 0,
      items,
    };
  } catch {
    return { source: 'unattributed', total_users: 0, paid_users: 0, items: [] };
  }
}

async function fetchLiveTencentSpendSafe(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<{ ok: boolean; spend_cny: number }> {
  const mapping = getConfig().tencentAds.gameMappings.find((item) => item.gameKey === gameKey);
  if (!mapping) return { ok: false, spend_cny: 0 };
  try {
    const report = await Promise.race([
      getTencentAdsDailyReport({ mapping, fromDate, toDate }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('tencent_ads_timeout')), TENCENT_ADS_LIVE_TIMEOUT_MS),
      ),
    ]);
    const total = round2(report.rows.reduce((sum, row) => sum + Number(row.cost || 0) / 100, 0));
    return { ok: true, spend_cny: total };
  } catch {
    return { ok: false, spend_cny: 0 };
  }
}

function buildRecentRealEcpm(
  inputs: BusinessDailyInputRow[],
  platform: string,
  today: string,
): number | null {
  if (platform && platform !== 'wechat') return null;
  const lookbackStart = addDays(today, -14);
  let rev = 0;
  let imps = 0;
  for (const input of inputs) {
    if (input.date_key < lookbackStart || input.date_key >= today) continue;
    const r = Number(input.wechat_ad_revenue_cny || 0);
    const i = Number(input.wechat_ad_impressions || 0);
    if (r > 0 && i > 0) {
      rev += r;
      imps += i;
    }
  }
  return imps > 0 ? round2((rev / imps) * 1000) : null;
}

export async function getCoreDashboard(options: {
  gameKey: string;
  fromTs: number;
  toTs: number;
  platform?: string;
  trendDays?: number;
}): Promise<CoreDashboardResponse> {
  const { gameKey, fromTs, toTs } = options;
  const platformKey = normalizePlatformFilter(options.platform);
  const now = Date.now();
  const today = toLocalDateKey(now);
  const yesterday = addDays(today, -1);
  const fromDate = toLocalDateKey(fromTs);
  const toDate = toLocalDateKey(toTs);
  const windowDays = Math.max(1, diffDays(fromDate, toDate) + 1);
  const isSingleDayOrSubDay = windowDays <= 1;
  const shiftMs = isSingleDayOrSubDay ? -86_400_000 : -windowDays * 86_400_000;
  const compareLabel = isSingleDayOrSubDay ? '较昨日同期' : `较前 ${windowDays} 日`;
  const prevFromTs = fromTs + shiftMs;
  const prevToTs = toTs + shiftMs;
  const prevFromDate = toLocalDateKey(prevFromTs);
  const prevToDate = toLocalDateKey(prevToTs);

  const rawRetentionCutoff = addDays(today, -6);

  // 日级经营表范围：默认 14 天或 30 天（若用户选择了更长的历史区间，则对齐该区间终点）
  const requestedTrendDays = options.trendDays === 30 ? 30 : 14;
  const ledgerToDate = toDate <= today ? toDate : today;
  const ledgerSpan = Math.max(requestedTrendDays, Math.min(30, windowDays));
  const ledgerFromDate = addDays(ledgerToDate, -(ledgerSpan - 1));
  const cohortToDate = ledgerToDate >= today ? yesterday : ledgerToDate;
  const cohortFromDate = addDays(cohortToDate, -(Math.max(requestedTrendDays, 14) - 1));
  // 为 D14 / D30 成熟队列留足回溯窗（近 45 天），否则 14 天窗口永远看不到已成熟的 D14/D30
  const cohortLookbackFromDate = addDays(cohortToDate, -44);
  const earliestNeededDate = [
    ledgerFromDate,
    cohortFromDate,
    prevFromDate,
    addDays(today, -30),
  ].sort()[0];

  const todayStartTs = dateKeyToStartTs(today);
  const includesTodayInWindow = toDate >= today && fromDate <= today;
  const includesTodayInLedger = ledgerToDate >= today;
  const isFullCalendarToday =
    isSingleDayOrSubDay && fromDate === today && toDate === today && fromTs <= todayStartTs + 60_000;
  const histEndNow = includesTodayInWindow ? yesterday : toDate;
  const histEndPrev = prevToDate >= today ? yesterday : prevToDate;

  // Phase 1: 并行拉取基础数据 + 身份归并表 + GM 剔除集 + 异常与技术健康
  const [
    overviewNow,
    overviewPrev,
    onlineNow,
    onlinePrev,
    dailyAggMap,
    wauMau,
    bizInputs,
    pubExposureMap,
    channelCostMap,
    retentionRange,
    ltvData,
    liveToday,
    trafficMix,
    windowDailySummary,
    prevDailySummary,
    liveTencentToday,
    settledThroughDate,
    anonMap,
    gmNorms,
    openAnomalies,
    techHealth,
  ] = await Promise.all([
    getOverview(gameKey, fromTs, toTs, platformKey).catch(() => null),
    getOverview(gameKey, prevFromTs, prevToTs, platformKey).catch(() => null),
    getOnlineCurve(gameKey, fromTs, toTs, platformKey).catch(() => null),
    getOnlineCurve(gameKey, fromTs - 86_400_000, toTs - 86_400_000, platformKey).catch(() => null),
    queryDailyAggFromUserDaily(gameKey, earliestNeededDate, ledgerToDate, platformKey),
    queryWauMau(gameKey, ledgerToDate, today, platformKey),
    listBusinessDailyInputs(gameKey, earliestNeededDate, today),
    queryPublisherExposure(gameKey, earliestNeededDate, today, platformKey),
    queryChannelCostsByDate(gameKey, earliestNeededDate, today),
    getRetentionCohortRangeOverview(gameKey, cohortLookbackFromDate, cohortToDate, {
      maxAge: 30,
      platform: platformKey,
    }).catch(() => null),
    getLtvOverview(gameKey, cohortLookbackFromDate, cohortToDate, platformKey).catch(() => null),
    includesTodayInLedger
      ? getLivePaybackToday(gameKey, platformKey, now).catch(() => null)
      : Promise.resolve(null),
    queryTrafficMix(
      gameKey,
      isSingleDayOrSubDay ? ledgerFromDate : fromDate,
      ledgerToDate,
      platformKey,
    ),
    queryWindowSummaryFromUserDaily(gameKey, fromDate, histEndNow, platformKey),
    queryWindowSummaryFromUserDaily(gameKey, prevFromDate, histEndPrev, platformKey),
    includesTodayInWindow || includesTodayInLedger
      ? fetchLiveTencentSpendSafe(gameKey, today, today)
      : Promise.resolve({ ok: false, spend_cny: 0 }),
    querySettledThroughDate(platformKey, today),
    loadAnonToUserMap(gameKey, platformKey).catch(() => new Map<string, string>()),
    loadActiveGmAccountNorms(gameKey).catch(() => new Set<string>()),
    listOpenAnomalies(gameKey).catch(() => []),
    queryTechHealthSummary(gameKey, addDays(ledgerToDate, -6), ledgerToDate, platformKey),
  ]);

  // 构造按天索引
  const hasPublisherSettlementApi = !platformKey || platformKey === 'wechat' || platformKey === 'douyin';
  const bizByDate = new Map<string, BusinessDailyInputRow>();
  const settledEcpmByDate = new Map<string, number>();
  for (const row of bizInputs) {
    bizByDate.set(row.date_key, row);
    if ((!platformKey || platformKey === 'wechat') && row.wechat_ad_revenue_cny > 0 && row.wechat_ad_impressions > 0) {
      settledEcpmByDate.set(row.date_key, (row.wechat_ad_revenue_cny / row.wechat_ad_impressions) * 1000);
    }
  }
  const recentRealEcpm = buildRecentRealEcpm(bizInputs, platformKey, today);

  function isDaySettled(dk: string): boolean {
    if (dk >= today) return false;
    if (settledRevenueForPlatform(bizByDate.get(dk), platformKey) > 0) return true;
    return hasPublisherSettlementApi && settledThroughDate !== null && dk <= settledThroughDate;
  }

  // 本游戏最近一个有真实结算收入的自然日（供今日未出账时参考）
  let latestSettledDate: string | null = null;
  let latestSettledRevenue: number | null = null;
  const sortedBizDesc = [...bizInputs].sort((a, b) => b.date_key.localeCompare(a.date_key));
  for (const row of sortedBizDesc) {
    if (row.date_key >= today) continue;
    const rev = settledRevenueForPlatform(row, platformKey);
    if (rev > 0) {
      latestSettledDate = row.date_key;
      latestSettledRevenue = round2(rev);
      break;
    }
  }
  if (!latestSettledDate && hasPublisherSettlementApi && settledThroughDate) {
    latestSettledDate = settledThroughDate;
    latestSettledRevenue = 0;
  }

  // Phase 2: 统一口径（历史已完成日一律走已归并+剔GM 的 user_daily；今日/亚日走实时归并+剔GM；含今日多日窗口做无滞后合并）
  const isPureHistoricalNow = toDate < today && windowDailySummary.unique_active_users > 0;
  const isHybridNow = !isSingleDayOrSubDay && includesTodayInWindow;
  const isPureHistoricalPrev = prevToDate < today && prevDailySummary.unique_active_users > 0;

  const [liveWindowNow, todayLiveStitched, liveWindowPrev, todayOverviewLive] = await Promise.all([
    !isPureHistoricalNow && !isHybridNow
      ? queryLiveStitchedWindow(gameKey, fromTs, toTs, platformKey, anonMap, gmNorms)
      : Promise.resolve(null),
    includesTodayInLedger || isHybridNow
      ? isFullCalendarToday
        ? Promise.resolve(null) // 复用 liveWindowNow
        : queryLiveStitchedWindow(gameKey, todayStartTs, now, platformKey, anonMap, gmNorms)
      : Promise.resolve(null),
    !isPureHistoricalPrev && prevToDate >= rawRetentionCutoff
      ? queryLiveStitchedWindow(gameKey, prevFromTs, prevToTs, platformKey, anonMap, gmNorms)
      : Promise.resolve(null),
    includesTodayInLedger && !isFullCalendarToday
      ? getOverview(gameKey, todayStartTs, now, platformKey).catch(() => null)
      : Promise.resolve(overviewNow),
  ]);

  const effectiveTodayLive: LiveStitchedWindow | null = isFullCalendarToday
    ? liveWindowNow
    : todayLiveStitched;

  const [depthNow, depthPrev] = await Promise.all([
    isPureHistoricalNow || isHybridNow
      ? queryUserDailyDepthSummary(
          gameKey,
          fromDate,
          histEndNow,
          platformKey,
          isHybridNow ? effectiveTodayLive : null,
        )
      : Promise.resolve(null),
    isPureHistoricalPrev
      ? queryUserDailyDepthSummary(gameKey, prevFromDate, histEndPrev, platformKey, null)
      : Promise.resolve(null),
  ]);

  const dauSource: CoreDashboardDataHealth['dau_source'] = isPureHistoricalNow
    ? 'user_daily_stitched'
    : isHybridNow
      ? 'hybrid_stitched'
      : 'realtime_stitched';

  // =========================================================================
  // 1. Scale & Stickiness（规模与粘性 — 顶部 KPI 与下方日表严格同源 0 偏差）
  // =========================================================================
  const dau = depthNow
    ? depthNow.dau
    : (liveWindowNow?.dau ?? windowDailySummary.unique_active_users);
  const prevDau = depthPrev
    ? depthPrev.dau
    : (liveWindowPrev ? liveWindowPrev.dau : (prevDailySummary.unique_active_users > 0 ? prevDailySummary.unique_active_users : null));

  const todayNewCap = Math.min(
    effectiveTodayLive?.dau ?? dau,
    todayOverviewLive?.kpi.new_users_today ?? liveToday?.new_users ?? 0,
  );
  const newUsers = isPureHistoricalNow
    ? windowDailySummary.new_users
    : isHybridNow
      ? Math.min(dau, windowDailySummary.new_users + todayNewCap)
      : Math.min(dau, overviewNow?.kpi.new_users_today ?? windowDailySummary.new_users);
  const prevNewUsers = isPureHistoricalPrev
    ? prevDailySummary.new_users
    : (overviewPrev ? Math.min(prevDau ?? overviewPrev.kpi.dau, overviewPrev.kpi.new_users_today) : null);

  const returningUsers = Math.max(0, dau - newUsers);
  const newUserRatio = safeDiv(newUsers, dau, 4);

  // 近 7 个完整日的平均 DAU（避免凌晨 0 点 DAU/MAU 虚低）
  const trailing7End = ledgerToDate >= today ? yesterday : ledgerToDate;
  const trailing7Start = addDays(trailing7End, -6);
  let sumDau7 = 0;
  let daysWithDau7 = 0;
  for (let i = 0; i < 7; i += 1) {
    const dk = addDays(trailing7Start, i);
    const agg = dailyAggMap.get(dk);
    if (agg && agg.dau > 0) {
      sumDau7 += agg.dau;
      daysWithDau7 += 1;
    }
  }
  const avgDau7d = daysWithDau7 > 0 ? round2(sumDau7 / daysWithDau7) : dau;
  const stickinessDauMau = safeDiv(avgDau7d, wauMau.mau, 4);
  const stickinessDauWau = safeDiv(avgDau7d, wauMau.wau, 4);

  const sessionStartsNow = isPureHistoricalNow
    ? windowDailySummary.session_cnt
    : isHybridNow
      ? windowDailySummary.session_cnt + (effectiveTodayLive?.session_start_cnt ?? 0)
      : (liveWindowNow?.session_start_cnt ?? windowDailySummary.session_cnt);
  const sessionStartsPrev = isPureHistoricalPrev
    ? prevDailySummary.session_cnt
    : (liveWindowPrev ? liveWindowPrev.session_start_cnt : null);
  const activeUserDaysNow = isSingleDayOrSubDay
    ? dau
    : isHybridNow
      ? Math.max(dau, windowDailySummary.active_user_days + (effectiveTodayLive?.dau ?? 0))
      : Math.max(dau, windowDailySummary.active_user_days);
  const activeUserDaysPrev = isSingleDayOrSubDay
    ? (prevDau ?? 0)
    : Math.max(prevDau ?? 0, prevDailySummary.active_user_days);
  const sessionsPerDau = safeDiv(sessionStartsNow, activeUserDaysNow, 2);
  const prevSessionsPerDau =
    sessionStartsPrev !== null ? safeDiv(sessionStartsPrev, activeUserDaysPrev, 2) : null;

  // 多日窗口时将「窗口累计人均时长」折算为行业标准的「日均在线时长（分钟/活跃人日）」，避免 7/30 天窗口显示 80+ 分钟累计值
  let dailyMinutesPerUser = overviewNow?.kpi.minutes_per_user ?? 0;
  if (!isSingleDayOrSubDay && overviewNow && overviewNow.kpi.dau > 0 && dailyMinutesPerUser > 0) {
    const rawStart = fromDate < rawRetentionCutoff ? rawRetentionCutoff : fromDate;
    const rawSpan = Math.max(1, diffDays(rawStart, toDate) + 1);
    let rawUserDays = 0;
    for (let i = 0; i < rawSpan; i += 1) {
      const dk = addDays(rawStart, i);
      rawUserDays += dk === today
        ? (effectiveTodayLive?.dau ?? dailyAggMap.get(dk)?.dau ?? 0)
        : (dailyAggMap.get(dk)?.dau ?? 0);
    }
    const avgActiveDays = Math.max(1, rawUserDays / overviewNow.kpi.dau);
    dailyMinutesPerUser = Math.round((dailyMinutesPerUser / avgActiveDays) * 10) / 10;
  }

  let prevDailyMinutesPerUser: number | null =
    prevFromDate < rawRetentionCutoff ? null : (overviewPrev?.kpi.minutes_per_user ?? null);
  if (!isSingleDayOrSubDay && prevFromDate >= rawRetentionCutoff && overviewPrev && overviewPrev.kpi.dau > 0 && prevDailyMinutesPerUser) {
    const prevSpan = Math.max(1, diffDays(prevFromDate, prevToDate) + 1);
    let prevUserDays = 0;
    for (let i = 0; i < prevSpan; i += 1) {
      prevUserDays += dailyAggMap.get(addDays(prevFromDate, i))?.dau ?? 0;
    }
    const avgPrevDays = Math.max(1, prevUserDays / overviewPrev.kpi.dau);
    prevDailyMinutesPerUser = Math.round((prevDailyMinutesPerUser / avgPrevDays) * 10) / 10;
  }

  const scale: CoreDashboardScale = {
    dau,
    prev_dau: prevDau,
    new_users: newUsers,
    prev_new_users: prevNewUsers,
    returning_users: returningUsers,
    new_user_ratio: newUserRatio,
    wau: wauMau.wau,
    mau: wauMau.mau,
    avg_dau_7d: avgDau7d,
    stickiness_dau_mau: stickinessDauMau,
    stickiness_dau_wau: stickinessDauWau,
    active_users_1h: overviewNow?.kpi.active_users_1h ?? 0,
    prev_active_users_1h: prevFromDate < rawRetentionCutoff ? null : (overviewPrev?.kpi.active_users_1h ?? null),
    online_current: onlineNow?.current ?? 0,
    online_peak: onlineNow?.peak ?? 0,
    online_peak_label: onlineNow?.peak_label ?? '',
    minutes_per_user: dailyMinutesPerUser,
    prev_minutes_per_user: prevDailyMinutesPerUser,
    median_session_minutes:
      overviewNow?.kpi.median_session_ms && overviewNow.kpi.median_session_ms > 0
        ? round2(overviewNow.kpi.median_session_ms / 60_000)
        : 0,
    sessions_per_dau: sessionsPerDau,
    prev_sessions_per_dau: prevSessionsPerDau,
  };

  // =========================================================================
  // 2. Monetization（商业化变现 — 严格区分官方 T+1 结算真值与未出账日，绝不造假钱）
  // =========================================================================
  function resolveWindowRevenue(
    winFrom: string,
    winTo: string,
    isSubOrSingle: boolean,
    windowDau: number,
    windowActiveUserDays: number,
    dailySummary: WindowUserDailySummary,
    liveStats: LiveStitchedWindow | null,
    isHybrid: boolean,
  ): {
    revenue: number | null;
    source: CoreDashboardMonetization['revenue_source'];
    settledDays: number;
    unsettledDays: number;
    settledActiveUserDays: number;
    settledSpend: number;
    iapRev: number;
    payingUsers: number;
    ecpm: number | null;
    ecpmSource: CoreDashboardMonetization['ecpm_source'];
    pubReq: number;
    pubExp: number;
  } {
    const iapRev = isHybrid
      ? round2(dailySummary.iap_rev + (liveStats?.iap_rev ?? 0))
      : liveStats
        ? liveStats.iap_rev
        : round2(dailySummary.iap_rev);
    const payingUsers = isHybrid
      ? dailySummary.paying_users + (liveStats?.paying_users ?? 0)
      : liveStats
        ? liveStats.paying_users
        : dailySummary.paying_users;

    // 严格只汇总官方已结算自然日（dk <= settledThroughDate 且 < today）
    let settledAdRev = 0;
    let settledDays = 0;
    let unsettledDays = 0;
    let settledImps = 0;
    let settledClientShows = 0;
    let settledActiveUserDays = 0;
    let settledSpend = 0;
    let pubReq = 0;
    let pubExp = 0;
    const span = Math.max(1, diffDays(winFrom, winTo) + 1);
    for (let i = 0; i < span; i += 1) {
      const dk = addDays(winFrom, i);
      const biz = bizByDate.get(dk);
      const pub = pubExposureMap.get(dk);
      const agg = dailyAggMap.get(dk);
      if (pub) {
        pubReq += pub.req_succ_count;
        pubExp += pub.exposure_count;
      }
      if (isDaySettled(dk)) {
        settledDays += 1;
        const daySettled = settledRevenueForPlatform(biz, platformKey);
        settledAdRev += daySettled;
        if (platformKey === 'wechat' || !platformKey) {
          settledImps += Number(biz?.wechat_ad_impressions || 0);
        }
        settledClientShows += Number(agg?.ad_show_cnt || 0);
        settledActiveUserDays += Number(agg?.dau || 0);
        settledSpend += Number(biz?.spend_cny || 0) + (channelCostMap.get(dk) || 0);
      } else {
        unsettledDays += 1;
      }
    }

    if (isSubOrSingle && settledDays === 1) {
      settledActiveUserDays = Math.max(settledActiveUserDays, windowDau);
    }

    // 1) 无官方流量主账单接口的渠道（TapTap / 华为 / 快手）
    if (!hasPublisherSettlementApi) {
      return {
        revenue: iapRev > 0 ? round2(iapRev) : null,
        source: iapRev > 0 ? 'iap_only' : 'unsupported',
        settledDays: 0,
        unsettledDays: span,
        settledActiveUserDays: iapRev > 0 ? windowActiveUserDays : 0,
        settledSpend: 0,
        iapRev,
        payingUsers,
        ecpm: null,
        ecpmSource: 'unsupported',
        pubReq,
        pubExp,
      };
    }

    // 2) 微信 / 抖音窗口内全部尚未出账（如今天，或凌晨尚未出账的昨天）
    if (settledDays === 0) {
      return {
        revenue: iapRev > 0 ? round2(iapRev) : null,
        source: iapRev > 0 ? 'iap_only' : 'pending',
        settledDays: 0,
        unsettledDays,
        settledActiveUserDays: iapRev > 0 ? windowActiveUserDays : 0,
        settledSpend: 0,
        iapRev,
        payingUsers,
        ecpm: null,
        ecpmSource: 'pending',
        pubReq,
        pubExp,
      };
    }

    // 3) 存在已结算自然日（单日已结算或多年/多日窗口）
    const total = round2(settledAdRev + iapRev);
    let ecpm: number | null = null;
    let ecpmSource: CoreDashboardMonetization['ecpm_source'] = 'no_impressions';
    if (settledImps > 0) {
      ecpm = round2((settledAdRev / settledImps) * 1000);
      ecpmSource = 'publisher_settled';
    } else if (settledAdRev > 0 && settledClientShows > 0) {
      ecpm = round2((settledAdRev / settledClientShows) * 1000);
      ecpmSource = 'publisher_settled';
    }

    return {
      revenue: total,
      source: unsettledDays === 0 ? 'settled' : 'partial_settled',
      settledDays,
      unsettledDays,
      settledActiveUserDays,
      settledSpend: round2(settledSpend),
      iapRev,
      payingUsers,
      ecpm,
      ecpmSource,
      pubReq,
      pubExp,
    };
  }

  const revNow = resolveWindowRevenue(
    fromDate,
    toDate,
    isSingleDayOrSubDay,
    dau,
    activeUserDaysNow,
    windowDailySummary,
    isHybridNow ? effectiveTodayLive : liveWindowNow,
    isHybridNow,
  );
  const revPrev = resolveWindowRevenue(
    prevFromDate,
    prevToDate,
    isSingleDayOrSubDay,
    prevDau ?? 0,
    activeUserDaysPrev,
    prevDailySummary,
    liveWindowPrev,
    false,
  );

  const adShowNow = isPureHistoricalNow
    ? windowDailySummary.ad_show_cnt
    : isHybridNow
      ? windowDailySummary.ad_show_cnt + (effectiveTodayLive?.ad_show_cnt ?? 0)
      : (liveWindowNow?.ad_show_cnt ?? windowDailySummary.ad_show_cnt);
  const adReqNow = isPureHistoricalNow
    ? windowDailySummary.ad_request_cnt
    : isHybridNow
      ? windowDailySummary.ad_request_cnt + (effectiveTodayLive?.ad_request_cnt ?? 0)
      : (liveWindowNow?.ad_request_cnt ?? windowDailySummary.ad_request_cnt);
  const adCompleteNow = isPureHistoricalNow
    ? windowDailySummary.ad_complete_cnt
    : isHybridNow
      ? windowDailySummary.ad_complete_cnt + (effectiveTodayLive?.ad_complete_cnt ?? 0)
      : (liveWindowNow?.ad_complete_cnt ?? windowDailySummary.ad_complete_cnt);

  const adUauNow = depthNow ? depthNow.ad_uau : (liveWindowNow?.ad_uau ?? windowDailySummary.ad_uau);
  const adUsersInDauNow = depthNow
    ? depthNow.ad_users_in_dau
    : (liveWindowNow?.ad_users_in_dau ?? 0);
  const zeroAdUsersNow = Math.max(0, dau - adUsersInDauNow);
  const adPenNow = dau > 0 ? round2((adUsersInDauNow / dau) * 100) : 0;
  const adDepthBinsNow = depthNow
    ? depthNow.ad_depth_bins
    : (liveWindowNow?.ad_depth_bins ?? buildAdDepthBins(new Set(), new Map()));

  const adShowPrev = isPureHistoricalPrev
    ? prevDailySummary.ad_show_cnt
    : (liveWindowPrev ? liveWindowPrev.ad_show_cnt : prevDailySummary.ad_show_cnt);
  const adReqPrev = isPureHistoricalPrev
    ? prevDailySummary.ad_request_cnt
    : (liveWindowPrev ? liveWindowPrev.ad_request_cnt : prevDailySummary.ad_request_cnt);
  const adCompletePrev = isPureHistoricalPrev
    ? prevDailySummary.ad_complete_cnt
    : (liveWindowPrev ? liveWindowPrev.ad_complete_cnt : prevDailySummary.ad_complete_cnt);
  const adUsersInDauPrev = depthPrev
    ? depthPrev.ad_users_in_dau
    : (liveWindowPrev ? liveWindowPrev.ad_users_in_dau : null);
  const adPenPrev = depthPrev
    ? depthPrev.ad_penetration_rate
    : (liveWindowPrev ? liveWindowPrev.ad_penetration_rate : null);

  const arpdauNow =
    revNow.revenue !== null && revNow.settledActiveUserDays > 0
      ? round4(revNow.revenue / revNow.settledActiveUserDays)
      : null;
  const arpdauPrev =
    revPrev.revenue !== null && revPrev.settledActiveUserDays > 0
      ? round4(revPrev.revenue / revPrev.settledActiveUserDays)
      : null;
  const arpuNow =
    revNow.revenue === null
      ? null
      : revNow.source === 'settled' || revNow.source === 'iap_only'
        ? (dau > 0 ? round4(revNow.revenue / dau) : null)
        : (revNow.settledActiveUserDays > 0
          ? round4(revNow.revenue / Math.min(Math.max(1, dau), revNow.settledActiveUserDays))
          : null);
  const impsPerDauNow = activeUserDaysNow > 0 ? round2(adShowNow / activeUserDaysNow) : 0;
  const impsPerDauPrev = activeUserDaysPrev > 0 ? round2(adShowPrev / activeUserDaysPrev) : null;
  const adUserDaysNow = isSingleDayOrSubDay
    ? Math.max(adUsersInDauNow, adUauNow)
    : isHybridNow
      ? Math.max(adUsersInDauNow, windowDailySummary.ad_user_days + (effectiveTodayLive?.ad_users_in_dau ?? 0))
      : Math.max(adUsersInDauNow, windowDailySummary.ad_user_days);
  const impsPerAdUserNow = adUserDaysNow > 0 ? round2(adShowNow / adUserDaysNow) : 0;

  // 若客户端未上报 ad_request（如 petTower），返回 null，绝不误显 0.0%
  const clientFillNow = adReqNow > 0 ? round2((adShowNow / adReqNow) * 100) : null;
  const clientFillPrev = adReqPrev > 0 ? round2((adShowPrev / adReqPrev) * 100) : null;
  const compRateNow = adShowNow > 0 ? round2((adCompleteNow / adShowNow) * 100) : null;
  const compRatePrev = adShowPrev > 0 ? round2((adCompletePrev / adShowPrev) * 100) : null;

  // 当选「今天」时流量主尚未结算，回退到近 7 日已结算流量主曝光率，并显式标明 scope
  let effectivePubReq = revNow.pubReq;
  let effectivePubExp = revNow.pubExp;
  let pubExposureScope: CoreDashboardMonetization['publisher_exposure_scope'] =
    effectivePubReq > 0 ? 'window' : 'none';
  if (effectivePubReq === 0 && (!platformKey || platformKey === 'wechat')) {
    for (let i = 1; i <= 7; i += 1) {
      const pub = pubExposureMap.get(addDays(today, -i));
      if (pub) {
        effectivePubReq += pub.req_succ_count;
        effectivePubExp += pub.exposure_count;
      }
    }
    if (effectivePubReq > 0) pubExposureScope = 'trailing_7d';
  }
  const pubExposureRate =
    effectivePubReq > 0 ? round2((effectivePubExp / effectivePubReq) * 100) : null;

  const monetization: CoreDashboardMonetization = {
    revenue_cny: revNow.revenue,
    prev_revenue_cny: revPrev.revenue,
    revenue_source: revNow.source,
    settled_through_date: settledThroughDate,
    settled_days: revNow.settledDays,
    unsettled_days: revNow.unsettledDays,
    latest_settled_date: latestSettledDate,
    latest_settled_revenue_cny: latestSettledRevenue,
    recent_real_ecpm_cny: recentRealEcpm,
    iap_revenue_cny: revNow.iapRev,
    paying_users: revNow.payingUsers,
    pay_rate: revNow.payingUsers > 0 ? safeDiv(revNow.payingUsers, dau, 4) : null,
    arppu_cny: revNow.payingUsers > 0 ? safeDiv(revNow.iapRev, revNow.payingUsers, 2) : null,
    arpdau_cny: arpdauNow,
    prev_arpdau_cny: arpdauPrev,
    arpu_cny: arpuNow,
    ecpm_cny: revNow.ecpm,
    prev_ecpm_cny: revPrev.ecpm,
    ecpm_source: revNow.ecpmSource,
    ad_uau: adUauNow,
    ad_users_in_dau: adUsersInDauNow,
    zero_ad_users: zeroAdUsersNow,
    prev_ad_users_in_dau: adUsersInDauPrev,
    ad_penetration_rate: adPenNow,
    prev_ad_penetration_rate: adPenPrev,
    ad_depth_bins: adDepthBinsNow,
    ad_show_cnt: adShowNow,
    ad_request_cnt: adReqNow,
    ad_complete_cnt: adCompleteNow,
    imps_per_dau: impsPerDauNow,
    prev_imps_per_dau: impsPerDauPrev,
    imps_per_ad_user: impsPerAdUserNow,
    client_fill_rate: clientFillNow,
    prev_client_fill_rate: clientFillPrev,
    publisher_exposure_rate: pubExposureRate,
    publisher_exposure_scope: pubExposureScope,
    publisher_req_succ_cnt: effectivePubReq,
    publisher_exposure_cnt: effectivePubExp,
    completion_rate: compRateNow,
    prev_completion_rate: compRatePrev,
  };

  // =========================================================================
  // 3. Daily Cohort Ledger（每日经营 + 广告渗透 + 留存 + LTV + ROAS）
  // =========================================================================
  const retByDate = new Map((retentionRange?.cohorts || []).map((c) => [c.cohort_date, c]));
  const ltvByDate = new Map((ltvData?.cohorts || []).map((c) => [c.cohort_date, c]));
  const livePartialByCohortAge = new Map<string, number>();
  for (const p of liveToday?.partials || []) {
    if (p.retention_rate !== null) {
      livePartialByCohortAge.set(`${p.cohort_date}|${p.age_day}`, p.retention_rate);
    }
  }

  const dailyRows: CoreDashboardDailyRow[] = [];
  for (let i = 0; i < ledgerSpan; i += 1) {
    const dk = addDays(ledgerToDate, -i);
    const isTodayRow = dk === today;
    const agg = dailyAggMap.get(dk);
    const biz = bizByDate.get(dk);
    const pub = pubExposureMap.get(dk);
    const otherCost = channelCostMap.get(dk) || 0;
    const retCohort = retByDate.get(dk);
    const ltvCohort = ltvByDate.get(dk);

    const rowDau = isTodayRow
      ? (effectiveTodayLive?.dau ?? agg?.dau ?? 0)
      : (agg?.dau ?? 0);
    const rowNew = isTodayRow
      ? Math.min(rowDau, todayOverviewLive?.kpi.new_users_today ?? liveToday?.new_users ?? agg?.new_users ?? 0)
      : (agg?.new_users || retCohort?.overall.cohort_size || ltvCohort?.cohort_size || 0);

    const paidSpend = isTodayRow
      ? (liveTencentToday.ok ? liveTencentToday.spend_cny : Number(biz?.spend_cny || liveToday?.spend_cny || 0))
      : Number(biz?.spend_cny || 0);
    const rowSpend = round2(paidSpend + otherCost);

    const daySettled = isDaySettled(dk);
    const settledRev = daySettled ? settledRevenueForPlatform(biz, platformKey) : 0;
    const iapRev = isTodayRow
      ? (effectiveTodayLive?.iap_rev ?? Number(agg?.iap_rev || 0))
      : Number(agg?.iap_rev || 0);
    let rowRev: number | null = null;
    let rowRevSource: CoreDashboardDailyRow['revenue_source'] = hasPublisherSettlementApi
      ? 'pending'
      : 'unsupported';
    if (daySettled) {
      rowRev = round2(settledRev + iapRev);
      rowRevSource = 'settled';
    } else if (iapRev > 0) {
      rowRev = round2(iapRev);
      rowRevSource = 'iap_only';
    }

    const rowAdShows = isTodayRow
      ? (effectiveTodayLive?.ad_show_cnt ?? agg?.ad_show_cnt ?? 0)
      : (agg?.ad_show_cnt ?? 0);
    const rowAdUsers = isTodayRow
      ? (effectiveTodayLive?.ad_users_in_dau ?? agg?.ad_users ?? 0)
      : (agg?.ad_users ?? 0);
    const rowZeroAdUsers = Math.max(0, rowDau - rowAdUsers);
    const rowAdPen = rowDau > 0 ? round2((rowAdUsers / rowDau) * 100) : null;
    const rowImpsPerDau = rowDau > 0 ? round2(rowAdShows / rowDau) : 0;
    const rowImpsPerAdUser = rowAdUsers > 0 ? round2(rowAdShows / rowAdUsers) : 0;
    const rowPubExpRate =
      pub && pub.req_succ_count > 0 ? round2((pub.exposure_count / pub.req_succ_count) * 100) : null;

    const rowEcpm = daySettled
      ? (settledEcpmByDate.get(dk) !== undefined
        ? round2(settledEcpmByDate.get(dk)!)
        : settledRev > 0 && rowAdShows > 0
          ? round2((settledRev / rowAdShows) * 1000)
          : null)
      : null;

    const rowArpdau = rowRev !== null ? safeDiv(rowRev, rowDau, 4) : null;
    const rowCpi = rowSpend > 0 ? safeDiv(rowSpend, rowNew, 4) : null;

    const pt = (age: number) => retCohort?.overall.points.find((p) => p.age_day === age);
    const d1Pt = pt(1);
    const d3Pt = pt(3);
    const d7Pt = pt(7);
    const d14Pt = pt(14);

    const d1LiveVal = !d1Pt?.is_complete_day ? livePartialByCohortAge.get(`${dk}|1`) : undefined;
    const d3LiveVal = !d3Pt?.is_complete_day ? livePartialByCohortAge.get(`${dk}|3`) : undefined;
    const d7LiveVal = !d7Pt?.is_complete_day ? livePartialByCohortAge.get(`${dk}|7`) : undefined;

    const d1Val = d1Pt?.is_complete_day ? d1Pt.retention_rate : (d1LiveVal ?? null);
    const d3Val = d3Pt?.is_complete_day ? d3Pt.retention_rate : (d3LiveVal ?? null);
    const d7Val = d7Pt?.is_complete_day ? d7Pt.retention_rate : (d7LiveVal ?? null);
    const d14Val = d14Pt?.is_complete_day ? d14Pt.retention_rate : null;

    // D0 LTV 严格取该队列新客自身首日人均收入，绝不拿「当日全量老客+新客收入 ÷ 新增人数」虚增
    const d0Ltv = daySettled ? (ltvCohort?.ltv.d0 ?? null) : null;
    const d3Ltv = ltvCohort?.ltv.d3 ?? null;
    const d7Ltv = ltvCohort?.ltv.d7 ?? null;
    const d30ProjLtv = ltvCohort?.ltv.d30_projected ?? null;

    const d0Roas = rowRev !== null && rowSpend > 0 ? safeDiv(rowRev, rowSpend, 4) : null;
    const d3Roas = rowCpi && d3Ltv !== null ? safeDiv(d3Ltv, rowCpi, 4) : null;
    const d7Roas = rowCpi && d7Ltv !== null ? safeDiv(d7Ltv, rowCpi, 4) : null;
    const d30ProjRoas = rowCpi && d30ProjLtv !== null ? safeDiv(d30ProjLtv, rowCpi, 4) : null;

    dailyRows.push({
      date_key: dk,
      is_today: isTodayRow,
      dau: rowDau,
      new_users: rowNew,
      returning_users: Math.max(0, rowDau - rowNew),
      spend_cny: rowSpend,
      revenue_cny: rowRev,
      revenue_source: rowRevSource,
      arpdau_cny: rowArpdau,
      ecpm_cny: rowEcpm,
      cpi_cny: rowCpi,
      ad_show_cnt: rowAdShows,
      ad_users: rowAdUsers,
      zero_ad_users: rowZeroAdUsers,
      ad_penetration_rate: rowAdPen,
      imps_per_dau: rowImpsPerDau,
      imps_per_ad_user: rowImpsPerAdUser,
      publisher_exposure_rate: rowPubExpRate,
      d1_retention: d1Val,
      d1_ready: Boolean(d1Pt?.is_complete_day),
      d1_live: !d1Pt?.is_complete_day && d1LiveVal !== undefined,
      d3_retention: d3Val,
      d3_ready: Boolean(d3Pt?.is_complete_day),
      d3_live: !d3Pt?.is_complete_day && d3LiveVal !== undefined,
      d7_retention: d7Val,
      d7_ready: Boolean(d7Pt?.is_complete_day),
      d7_live: !d7Pt?.is_complete_day && d7LiveVal !== undefined,
      d14_retention: d14Val,
      d14_ready: Boolean(d14Pt?.is_complete_day),
      d0_ltv_cny: d0Ltv,
      d3_ltv_cny: d3Ltv,
      d7_ltv_cny: d7Ltv,
      d30_projected_ltv_cny: d30ProjLtv,
      d0_roas: d0Roas,
      d3_roas: d3Roas,
      d7_roas: d7Roas,
      d30_projected_roas: d30ProjRoas,
    });
  }

  // =========================================================================
  // 4. Retention & Viral（留存与分享传播）
  // =========================================================================
  function weightedRetentionAt(age: number, minCohortDate: string): { value: number | null; totalWeight: number } {
    const pairs: Array<{ value: number; weight: number }> = [];
    for (const c of retentionRange?.cohorts || []) {
      if (c.cohort_date < minCohortDate) continue;
      const pt = c.overall.points.find((p) => p.age_day === age);
      if (pt?.is_complete_day && pt.retention_rate !== null && c.overall.cohort_size > 0) {
        pairs.push({ value: pt.retention_rate, weight: c.overall.cohort_size });
      }
    }
    return weightedAvg(pairs);
  }

  const d1W = weightedRetentionAt(1, cohortFromDate);
  const d3W = weightedRetentionAt(3, cohortFromDate);
  const d7W = weightedRetentionAt(7, addDays(cohortToDate, -(Math.max(requestedTrendDays, 21) - 1)));
  const d14W = weightedRetentionAt(14, addDays(cohortToDate, -(Math.max(requestedTrendDays, 30) - 1)));
  const d30W = weightedRetentionAt(30, cohortLookbackFromDate);

  const shareCount = isPureHistoricalNow
    ? windowDailySummary.share_cnt
    : isHybridNow
      ? windowDailySummary.share_cnt + (effectiveTodayLive?.share_cnt ?? 0)
      : (liveWindowNow?.share_cnt ?? windowDailySummary.share_cnt);
  const shareUsers = isPureHistoricalNow
    ? windowDailySummary.share_users
    : isHybridNow
      ? Math.min(dau, windowDailySummary.share_users + (effectiveTodayLive?.share_users ?? 0))
      : (liveWindowNow?.share_users ?? windowDailySummary.share_users);

  // 锚点次留优先取最近两个「完整自然日」队列对比，避免凌晨 00:xx 把当日未结束回访误判成 0% (-100% 暴跌)
  const completeD1Cohorts = (retentionRange?.cohorts || [])
    .map((c) => {
      const pt1 = c.overall.points.find((p) => p.age_day === 1);
      if (!pt1?.is_complete_day || pt1.retention_rate === null || c.overall.cohort_size <= 0) return null;
      return {
        cohort_date: c.cohort_date,
        anchor_date: addDays(c.cohort_date, 1),
        cohort_size: c.overall.cohort_size,
        returned: pt1.retained_users ?? 0,
        rate: pt1.retention_rate,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => b.cohort_date.localeCompare(a.cohort_date));
  const latestCompleteD1 = completeD1Cohorts[0] ?? null;
  const prevCompleteD1 = completeD1Cohorts[1] ?? null;

  const retention: CoreDashboardRetention = {
    cohort_from_date: cohortFromDate,
    cohort_to_date: cohortToDate,
    d1_weighted: d1W.value,
    d1_cohort_size: d1W.totalWeight,
    d1_latest: latestCompleteD1 ? latestCompleteD1.rate : (overviewNow?.kpi.retention_d1_rate ?? null),
    prev_d1_latest: latestCompleteD1
      ? (prevCompleteD1?.rate ?? null)
      : (overviewPrev?.kpi.retention_d1_rate ?? null),
    d1_latest_cohort_date: latestCompleteD1
      ? latestCompleteD1.cohort_date
      : (overviewNow?.kpi.retention_d1_cohort_date ?? ''),
    d1_latest_anchor_date: latestCompleteD1
      ? latestCompleteD1.anchor_date
      : (overviewNow?.kpi.retention_anchor_date ?? toDate),
    d1_latest_cohort: latestCompleteD1
      ? latestCompleteD1.cohort_size
      : (overviewNow?.kpi.retention_d1_cohort ?? 0),
    d1_latest_returned: latestCompleteD1
      ? latestCompleteD1.returned
      : (overviewNow?.kpi.retention_d1_returned ?? 0),
    d3_weighted: d3W.value,
    d3_cohort_size: d3W.totalWeight,
    d7_weighted: d7W.value,
    d7_cohort_size: d7W.totalWeight,
    d14_weighted: d14W.value,
    d14_cohort_size: d14W.totalWeight,
    d30_weighted: d30W.value,
    d30_cohort_size: d30W.totalWeight,
    share_count: shareCount,
    share_users: shareUsers,
    share_penetration_rate: dau > 0 ? round2((shareUsers / dau) * 100) : 0,
    share_per_user: shareUsers > 0 ? round2(shareCount / shareUsers) : 0,
  };

  // =========================================================================
  // 5. Publishing & Unit Economics（发行买量与回本经济）
  // =========================================================================
  function sumSpendForRange(winFrom: string, winTo: string, useLiveToday: boolean): {
    paid: number;
    other: number;
    total: number;
    source: CoreDashboardPublishing['spend_source'];
    impressions: number;
    clicks: number;
  } {
    let paid = 0;
    let other = 0;
    let impressions = 0;
    let clicks = 0;
    let hasRecorded = false;
    let usedLive = false;
    const span = Math.max(1, diffDays(winFrom, winTo) + 1);
    for (let i = 0; i < span; i += 1) {
      const dk = addDays(winFrom, i);
      const biz = bizByDate.get(dk);
      const chCost = channelCostMap.get(dk) || 0;
      other += chCost;
      if (dk === today && useLiveToday && liveTencentToday.ok) {
        paid += liveTencentToday.spend_cny;
        usedLive = true;
      } else if (biz) {
        paid += Number(biz.spend_cny || 0);
        hasRecorded = true;
      }
      if (biz) {
        impressions += Number(biz.acquisition_impressions || 0);
        clicks += Number(biz.wechat_clicks || 0);
      }
    }
    return {
      paid: round2(paid),
      other: round2(other),
      total: round2(paid + other),
      source: usedLive ? 'tencent_ads_live' : hasRecorded || other > 0 ? 'recorded' : 'unavailable',
      impressions,
      clicks,
    };
  }

  const spendNow = sumSpendForRange(fromDate, toDate, includesTodayInWindow);
  const spendPrev = sumSpendForRange(prevFromDate, prevToDate, false);

  const blendedCpi = spendNow.total > 0 ? safeDiv(spendNow.total, newUsers, 4) : null;
  const prevBlendedCpi =
    spendPrev.total > 0 && prevNewUsers !== null ? safeDiv(spendPrev.total, prevNewUsers, 4) : null;
  const paidCpi =
    spendNow.paid > 0 && trafficMix.paid_users > 0 && !isSingleDayOrSubDay
      ? safeDiv(spendNow.paid, trafficMix.paid_users, 4)
      : null;

  const alignedSpendNow = revNow.source === 'partial_settled' ? revNow.settledSpend : spendNow.total;
  const alignedSpendPrev = revPrev.source === 'partial_settled' ? revPrev.settledSpend : spendPrev.total;
  const d0Roas = revNow.revenue !== null && alignedSpendNow > 0 ? safeDiv(revNow.revenue, alignedSpendNow, 4) : null;
  const prevD0Roas =
    revPrev.revenue !== null && alignedSpendPrev > 0 ? safeDiv(revPrev.revenue, alignedSpendPrev, 4) : null;
  const d3RoasW = weightedAvg(
    dailyRows
      .filter((r) => r.d3_roas !== null && r.spend_cny > 0)
      .map((r) => ({ value: r.d3_roas as number, weight: r.spend_cny })),
  );
  const d7RoasW = weightedAvg(
    dailyRows
      .filter((r) => r.d7_roas !== null && r.spend_cny > 0)
      .map((r) => ({ value: r.d7_roas as number, weight: r.spend_cny })),
  );
  const d30ProjRoasW = weightedAvg(
    dailyRows
      .filter((r) => r.d30_projected_roas !== null && r.spend_cny > 0)
      .map((r) => ({ value: r.d30_projected_roas as number, weight: r.spend_cny })),
  );

  const ltvSummary = ltvData?.summary;
  const publishing: CoreDashboardPublishing = {
    spend_cny: spendNow.total,
    paid_spend_cny: spendNow.paid,
    other_channel_cost_cny: spendNow.other,
    prev_spend_cny: spendPrev.source !== 'unavailable' ? spendPrev.total : null,
    spend_source: spendNow.source,
    blended_cpi_cny: blendedCpi,
    prev_blended_cpi_cny: prevBlendedCpi,
    paid_cpi_cny: paidCpi,
    paid_attributed_new_users: trafficMix.paid_users,
    break_even_cpi_cny: ltvSummary?.projected_ltv_d30 ?? null,
    net_margin_cny: revNow.revenue !== null ? round2(revNow.revenue - alignedSpendNow) : null,
    prev_net_margin_cny: revPrev.revenue !== null ? round2(revPrev.revenue - alignedSpendPrev) : null,
    d0_roas: d0Roas,
    prev_d0_roas: prevD0Roas,
    d3_roas: d3RoasW.value,
    d7_roas: d7RoasW.value,
    d30_projected_roas: d30ProjRoasW.value,
    wechat_incentive_multiplier: !platformKey || platformKey === 'wechat' ? WECHAT_INCENTIVE_MULTIPLIER : 1,
    ltv_d0: ltvSummary?.blended_ltv_d0 ?? null,
    ltv_d1: ltvSummary?.blended_ltv_d1 ?? null,
    ltv_d3: ltvSummary?.blended_ltv_d3 ?? null,
    ltv_d7: ltvSummary?.blended_ltv_d7 ?? null,
    ltv_d14: ltvSummary?.blended_ltv_d14 ?? null,
    ltv_d30: ltvSummary?.blended_ltv_d30 ?? null,
    ltv_d30_projected: ltvSummary?.projected_ltv_d30 ?? null,
    ltv_projection_method: ltvSummary?.projection_method ?? 'insufficient_data',
    ad_impressions: spendNow.impressions,
    ad_clicks: spendNow.clicks,
    ua_ctr: spendNow.impressions > 0 ? safeDiv(spendNow.clicks, spendNow.impressions, 4) : null,
    ua_cpc_cny: spendNow.clicks > 0 ? safeDiv(spendNow.paid, spendNow.clicks, 4) : null,
    ua_cpm_cny: spendNow.impressions > 0 ? round2((spendNow.paid / spendNow.impressions) * 1000) : null,
    click_to_new_rate: spendNow.clicks > 0 ? safeDiv(newUsers, spendNow.clicks, 4) : null,
  };

  // =========================================================================
  // 6. 实时在线曲线合并昨日同期
  // =========================================================================
  const curPoints = onlineNow?.points || [];
  const clocks = curPoints.map((p) => clockOf(p.label));
  const fineUnique = onlineNow?.bucket_minutes === 5 && new Set(clocks).size === clocks.length;
  const prevOnlineByClock = new Map<string, number>();
  if (fineUnique && onlinePrev?.points) {
    for (const p of onlinePrev.points) {
      prevOnlineByClock.set(clockOf(p.label), p.online);
    }
  }
  const mergedOnlinePoints: CoreDashboardOnlinePoint[] = curPoints.map((p) => ({
    ts: p.ts,
    label: p.label,
    online: p.online,
    prev_online: fineUnique ? (prevOnlineByClock.get(clockOf(p.label)) ?? null) : null,
  }));

  // =========================================================================
  // 7. 数据可信度与技术健康快照（实时口径声明 + 异常体检 + 首屏/报错/OpenID）
  // =========================================================================
  const anomalyItems: CoreDashboardAnomalyItem[] = openAnomalies.map((a) => ({
    anomaly_key: a.anomaly_key,
    severity: a.severity,
    category: a.category,
    title: a.title,
    detail: a.detail,
  }));
  if (pubExposureRate !== null && pubExposureRate < 65) {
    anomalyItems.unshift({
      anomaly_key: `sdk_double_load:${gameKey}`,
      severity: pubExposureRate < 35 ? 'P0' : 'P1',
      category: 'ad_efficiency',
      title: `流量主曝光率偏低（${pubExposureRate.toFixed(1)}%），存在广告预加载/双加载浪费`,
      detail: `成功拉取 ${effectivePubReq} 次仅曝光 ${effectivePubExp} 次，低曝光率会显著拉低流量主竞价 eCPM，建议排查预加载时机与重复 createRewardedVideoAd。`,
    });
  }
  if (adShowNow > 0 && adReqNow === 0) {
    anomalyItems.push({
      anomaly_key: `missing_ad_request:${gameKey}`,
      severity: 'P2',
      category: 'ad_telemetry',
      title: '客户端未上报 ad_request 事件（端填充率暂不可算）',
      detail: `窗口内已有 ${adShowNow} 次 ad_show，但 ad_request 为 0，建议补齐 ad_request 打点以便排查端侧填充损耗。`,
    });
  }
  const p0Count = anomalyItems.filter((a) => a.severity === 'P0').length;
  const p1Count = anomalyItems.filter((a) => a.severity === 'P1').length;
  const p2Count = anomalyItems.filter((a) => a.severity === 'P2').length;
  const revenueTruth: CoreDashboardDataHealth['revenue_truth'] =
    revNow.source === 'pending' ? 'pending_t1' : revNow.source;
  const dataHealth: CoreDashboardDataHealth = {
    status: p0Count > 0 ? 'critical' : p1Count > 0 ? 'warning' : 'healthy',
    dau_source: dauSource,
    revenue_truth: revenueTruth,
    gm_excluded: true,
    identity_stitched: true,
    p0_count: p0Count,
    p1_count: p1Count,
    p2_count: p2Count,
    anomalies: anomalyItems,
    tech: techHealth,
  };

  return {
    ok: true,
    query: {
      game_key: gameKey,
      platform: platformKey || 'all',
      from: tsToBucket(fromTs),
      to: tsToBucket(toTs),
      from_date: fromDate,
      to_date: toDate,
      window_days: windowDays,
      compare_label: compareLabel,
      trend_days: ledgerSpan,
    },
    computed_at: now,
    scale,
    retention,
    monetization,
    publishing,
    daily_rows: dailyRows,
    traffic_mix: {
      source: trafficMix.source,
      total_users: trafficMix.total_users,
      from_date: isSingleDayOrSubDay ? ledgerFromDate : fromDate,
      to_date: ledgerToDate,
      items: trafficMix.items,
    },
    online_curve: {
      bucket_minutes: onlineNow?.bucket_minutes ?? 5,
      live: Boolean(onlineNow?.live),
      current: onlineNow?.current ?? 0,
      peak: onlineNow?.peak ?? 0,
      peak_label: onlineNow?.peak_label ?? '',
      points: mergedOnlinePoints,
    },
    data_health: dataHealth,
  };
}
