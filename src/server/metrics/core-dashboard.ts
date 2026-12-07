import type {
  CoreDashboardDailyRow,
  CoreDashboardMonetization,
  CoreDashboardOnlinePoint,
  CoreDashboardPublishing,
  CoreDashboardResponse,
  CoreDashboardRetention,
  CoreDashboardScale,
  CoreDashboardTrafficMixItem,
} from '../../shared/core-dashboard';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  classifyChannelGroup,
  type ChannelGroup,
} from '../../shared/publishing';
import { listAdMinute } from '../analytics-db';
import { getConfig } from '../config';
import { getEstimatedEcpm } from '../config/ecpm';
import { getMysqlPool, isMysqlMode } from '../db';
import { listBusinessDailyInputs, type BusinessDailyInputRow } from '../ltv-db';
import { getTencentAdsDailyReport } from '../tencent-ads';
import { bucketToTs, tsToBucket } from './bucket';
import { getLivePaybackToday } from './live-payback';
import { getLtvOverview, toLocalDateKey } from './ltv';
import { getOnlineCurve } from './online-curve';
import { normalizePlatformFilter, PLATFORM_SQL, platformSqlParams } from './platform-filter';
import { aggregateAdMinuteFromEvents, getAdUserMetrics } from './realtime-ad';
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

interface WindowEventStats {
  session_start_cnt: number;
  share_cnt: number;
  share_users: number;
  iap_rev: number;
  paying_users: number;
}

interface WindowAdStats {
  total_request: number;
  total_show: number;
  total_complete: number;
  ad_uau: number;
  dau: number;
  ad_penetration_rate: number;
  imps_per_ad_user: number;
  estimated_rev_cny: number;
  ecpm_used: number;
  ecpm_source: 'publisher_settled' | 'recent_real_ecpm' | 'config_ecpm';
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

async function queryWindowEventStats(
  gameKey: string,
  fromTs: number,
  toTs: number,
  platform: string,
): Promise<WindowEventStats> {
  const empty: WindowEventStats = {
    session_start_cnt: 0,
    share_cnt: 0,
    share_users: 0,
    iap_rev: 0,
    paying_users: 0,
  };
  if (!isMysqlMode() || toTs < fromTs) return empty;
  const pool = await getMysqlPool();
  const platformParams = platformSqlParams(platform);
  const [rows] = await pool.query(
    `SELECT SUM(CASE WHEN event_name = 'session_start' THEN 1 ELSE 0 END) AS session_start_cnt,
            SUM(CASE WHEN event_name = 'share_app_message' THEN 1 ELSE 0 END) AS share_cnt,
            COUNT(DISTINCT CASE WHEN event_name = 'share_app_message' THEN ${USER_KEY_SQL} END) AS share_users,
            SUM(CASE WHEN event_name = 'purchase_complete'
                THEN CAST(COALESCE(
                  JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.amount_cny')),
                  JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.revenue_cny')),
                  JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.amount')),
                  '0'
                ) AS DECIMAL(12, 4))
                ELSE 0 END) AS iap_rev,
            COUNT(DISTINCT CASE WHEN event_name = 'purchase_complete' THEN ${USER_KEY_SQL} END) AS paying_users
       FROM analytics_events
      WHERE game_key = ?
        AND event_name IN ('session_start', 'share_app_message', 'purchase_complete')
        AND event_ts BETWEEN ? AND ?${PLATFORM_SQL}`,
    [gameKey, fromTs, toTs, ...platformParams],
  );
  const r = (rows as Array<Record<string, unknown>>)[0];
  if (!r) return empty;
  return {
    session_start_cnt: Number(r.session_start_cnt || 0),
    share_cnt: Number(r.share_cnt || 0),
    share_users: Number(r.share_users || 0),
    iap_rev: round2(Number(r.iap_rev || 0)),
    paying_users: Number(r.paying_users || 0),
  };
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

async function computeWindowAdStats(
  gameKey: string,
  fromTs: number,
  toTs: number,
  platform: string,
  recentRealEcpm: number | null,
  settledEcpmByDate: Map<string, number>,
): Promise<WindowAdStats> {
  const fromMinute = tsToBucket(fromTs);
  const toMinute = tsToBucket(toTs);
  let rows = await listAdMinute(gameKey, fromMinute, toMinute, platform);
  if (rows.length === 0 && platform) {
    rows = await aggregateAdMinuteFromEvents(gameKey, fromMinute, toMinute, platform);
  }
  let totalReq = 0;
  let totalShow = 0;
  let totalComplete = 0;
  let estRev = 0;
  let usedSettled = false;
  let usedRecent = false;
  for (const row of rows) {
    const dk = toLocalDateKey(bucketToTs(row.minute_bucket));
    const settled = settledEcpmByDate.get(dk);
    let ecpm = row.ecpm_used;
    if (settled !== undefined && settled > 0) {
      ecpm = settled;
      usedSettled = true;
    } else if (recentRealEcpm !== null && recentRealEcpm > 0) {
      ecpm = recentRealEcpm;
      usedRecent = true;
    } else if (!ecpm || ecpm <= 0) {
      ecpm = getEstimatedEcpm(gameKey, row.ad_type, row.scene);
    }
    totalReq += Number(row.ad_request_cnt || 0);
    totalShow += Number(row.ad_show_cnt || 0);
    totalComplete += Number(row.ad_complete_cnt || 0);
    estRev += (Number(row.ad_show_cnt || 0) / 1000) * ecpm;
  }
  const roundedRev = round2(estRev);
  const userMetrics = await getAdUserMetrics(gameKey, fromTs, toTs, totalShow, roundedRev, platform);
  const avgEcpm = totalShow > 0
    ? round2((roundedRev / totalShow) * 1000)
    : (recentRealEcpm ?? getEstimatedEcpm(gameKey, 'reward', ''));
  return {
    total_request: totalReq,
    total_show: totalShow,
    total_complete: totalComplete,
    ad_uau: userMetrics.ad_uau,
    dau: userMetrics.dau,
    ad_penetration_rate: userMetrics.ad_penetration_rate,
    imps_per_ad_user: userMetrics.ad_show_per_uu,
    estimated_rev_cny: roundedRev,
    ecpm_used: avgEcpm,
    ecpm_source: usedSettled ? 'publisher_settled' : usedRecent ? 'recent_real_ecpm' : 'config_ecpm',
  };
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
  const useUserDailyForWindow = !isSingleDayOrSubDay && fromDate < rawRetentionCutoff;
  const useUserDailyForPrev = !isSingleDayOrSubDay && prevFromDate < rawRetentionCutoff;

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

  // Phase 1: 并行拉取基础数据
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
    eventStatsNow,
    eventStatsPrev,
    windowDailySummary,
    prevDailySummary,
    liveTencentToday,
    settledThroughDate,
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
    useUserDailyForWindow
      ? Promise.resolve(null)
      : queryWindowEventStats(gameKey, fromTs, toTs, platformKey),
    useUserDailyForPrev
      ? Promise.resolve(null)
      : queryWindowEventStats(gameKey, prevFromTs, prevToTs, platformKey),
    queryWindowSummaryFromUserDaily(gameKey, fromDate, toDate, platformKey),
    queryWindowSummaryFromUserDaily(gameKey, prevFromDate, prevToDate, platformKey),
    includesTodayInWindow || includesTodayInLedger
      ? fetchLiveTencentSpendSafe(gameKey, today, today)
      : Promise.resolve({ ok: false, spend_cny: 0 }),
    querySettledThroughDate(platformKey, today),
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

  // Phase 2: 窗口广告明细（实时窗口走 analytics_ad_minute，长区间走 analytics_user_daily）
  const [adStatsNow, adStatsPrev] = await Promise.all([
    useUserDailyForWindow
      ? Promise.resolve(null)
      : computeWindowAdStats(gameKey, fromTs, toTs, platformKey, recentRealEcpm, settledEcpmByDate),
    useUserDailyForPrev
      ? Promise.resolve(null)
      : computeWindowAdStats(gameKey, prevFromTs, prevToTs, platformKey, recentRealEcpm, settledEcpmByDate),
  ]);

  // 若选多日且含今天，补充今天实时事件统计，避免 user_daily 定时滞后
  const todayOverviewLive =
    includesTodayInLedger && !(isSingleDayOrSubDay && fromDate === today)
      ? await getOverview(gameKey, todayStartTs, now, platformKey).catch(() => null)
      : overviewNow;
  const todayAdLive =
    includesTodayInLedger && !(isSingleDayOrSubDay && fromDate === today)
      ? await computeWindowAdStats(gameKey, todayStartTs, now, platformKey, recentRealEcpm, settledEcpmByDate).catch(
          () => null,
        )
      : adStatsNow;

  // =========================================================================
  // 1. Scale & Stickiness（规模与粘性）
  // =========================================================================
  const dau = useUserDailyForWindow
    ? windowDailySummary.unique_active_users
    : (overviewNow?.kpi.dau ?? windowDailySummary.unique_active_users);
  const prevDau = useUserDailyForPrev
    ? prevDailySummary.unique_active_users
    : (overviewPrev?.kpi.dau ?? null);

  const newUsers = useUserDailyForWindow
    ? windowDailySummary.new_users
    : (overviewNow?.kpi.new_users_today ?? windowDailySummary.new_users);
  const prevNewUsers = useUserDailyForPrev
    ? prevDailySummary.new_users
    : (overviewPrev?.kpi.new_users_today ?? null);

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

  const sessionStartsNow = useUserDailyForWindow
    ? windowDailySummary.session_cnt
    : (eventStatsNow?.session_start_cnt ?? windowDailySummary.session_cnt);
  const sessionStartsPrev = useUserDailyForPrev
    ? prevDailySummary.session_cnt
    : (eventStatsPrev?.session_start_cnt ?? null);
  const activeUserDaysNow = isSingleDayOrSubDay
    ? dau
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
        ? (todayOverviewLive?.kpi.dau ?? dailyAggMap.get(dk)?.dau ?? 0)
        : (dailyAggMap.get(dk)?.dau ?? 0);
    }
    const avgActiveDays = Math.max(1, rawUserDays / overviewNow.kpi.dau);
    dailyMinutesPerUser = Math.round((dailyMinutesPerUser / avgActiveDays) * 10) / 10;
  }

  let prevDailyMinutesPerUser: number | null =
    useUserDailyForPrev ? null : (overviewPrev?.kpi.minutes_per_user ?? null);
  if (!isSingleDayOrSubDay && !useUserDailyForPrev && overviewPrev && overviewPrev.kpi.dau > 0 && prevDailyMinutesPerUser) {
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
    prev_active_users_1h: useUserDailyForPrev ? null : (overviewPrev?.kpi.active_users_1h ?? null),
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
    eventStats: WindowEventStats | null,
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
    const iapRev = isSubOrSingle && eventStats ? eventStats.iap_rev : round2(dailySummary.iap_rev);
    const payingUsers = isSubOrSingle && eventStats ? eventStats.paying_users : dailySummary.paying_users;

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
    eventStatsNow,
  );
  const revPrev = resolveWindowRevenue(
    prevFromDate,
    prevToDate,
    isSingleDayOrSubDay,
    prevDau ?? 0,
    activeUserDaysPrev,
    prevDailySummary,
    eventStatsPrev,
  );

  const adShowNow = useUserDailyForWindow
    ? windowDailySummary.ad_show_cnt
    : (adStatsNow?.total_show ?? windowDailySummary.ad_show_cnt);
  const adReqNow = useUserDailyForWindow
    ? windowDailySummary.ad_request_cnt
    : (adStatsNow?.total_request ?? windowDailySummary.ad_request_cnt);
  const adCompleteNow = useUserDailyForWindow
    ? windowDailySummary.ad_complete_cnt
    : (adStatsNow?.total_complete ?? windowDailySummary.ad_complete_cnt);
  const adUauNow = useUserDailyForWindow
    ? windowDailySummary.ad_uau
    : (adStatsNow?.ad_uau ?? windowDailySummary.ad_uau);
  const adPenNow = useUserDailyForWindow
    ? (windowDailySummary.active_user_days > 0
      ? round2((windowDailySummary.ad_user_days / windowDailySummary.active_user_days) * 100)
      : 0)
    : (adStatsNow?.ad_penetration_rate ?? 0);

  const adShowPrev = useUserDailyForPrev
    ? prevDailySummary.ad_show_cnt
    : (adStatsPrev?.total_show ?? prevDailySummary.ad_show_cnt);
  const adReqPrev = useUserDailyForPrev
    ? prevDailySummary.ad_request_cnt
    : (adStatsPrev?.total_request ?? prevDailySummary.ad_request_cnt);
  const adCompletePrev = useUserDailyForPrev
    ? prevDailySummary.ad_complete_cnt
    : (adStatsPrev?.total_complete ?? prevDailySummary.ad_complete_cnt);
  const adPenPrev = useUserDailyForPrev
    ? (prevDailySummary.active_user_days > 0
      ? round2((prevDailySummary.ad_user_days / prevDailySummary.active_user_days) * 100)
      : null)
    : (adStatsPrev ? adStatsPrev.ad_penetration_rate : null);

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
  const impsPerAdUserNow = useUserDailyForWindow
    ? (windowDailySummary.ad_user_days > 0 ? round2(adShowNow / windowDailySummary.ad_user_days) : 0)
    : (adStatsNow?.imps_per_ad_user ?? (adUauNow > 0 ? round2(adShowNow / adUauNow) : 0));

  const clientFillNow = adReqNow > 0 ? round2((adShowNow / adReqNow) * 100) : 0;
  const clientFillPrev = adReqPrev > 0 ? round2((adShowPrev / adReqPrev) * 100) : null;
  const compRateNow = adShowNow > 0 ? round2((adCompleteNow / adShowNow) * 100) : 0;
  const compRatePrev = adShowPrev > 0 ? round2((adCompletePrev / adShowPrev) * 100) : null;
  // 当选「今天」时流量主尚未结算，回退到近 7 日已结算流量主曝光率，便于第一时间暴露 SDK 双加载浪费 (<65%)
  let effectivePubReq = revNow.pubReq;
  let effectivePubExp = revNow.pubExp;
  if (effectivePubReq === 0 && (!platformKey || platformKey === 'wechat')) {
    for (let i = 1; i <= 7; i += 1) {
      const pub = pubExposureMap.get(addDays(today, -i));
      if (pub) {
        effectivePubReq += pub.req_succ_count;
        effectivePubExp += pub.exposure_count;
      }
    }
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
    ad_penetration_rate: adPenNow,
    prev_ad_penetration_rate: adPenPrev,
    ad_show_cnt: adShowNow,
    ad_request_cnt: adReqNow,
    ad_complete_cnt: adCompleteNow,
    imps_per_dau: impsPerDauNow,
    prev_imps_per_dau: impsPerDauPrev,
    imps_per_ad_user: impsPerAdUserNow,
    client_fill_rate: clientFillNow,
    prev_client_fill_rate: clientFillPrev,
    publisher_exposure_rate: pubExposureRate,
    publisher_req_succ_cnt: effectivePubReq,
    publisher_exposure_cnt: effectivePubExp,
    completion_rate: compRateNow,
    prev_completion_rate: compRatePrev,
  };

  // =========================================================================
  // 3. Daily Cohort Ledger（每日经营 + 留存 + LTV + ROAS）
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
    const otherCost = channelCostMap.get(dk) || 0;
    const retCohort = retByDate.get(dk);
    const ltvCohort = ltvByDate.get(dk);

    const rowDau = isTodayRow
      ? (todayOverviewLive?.kpi.dau ?? agg?.dau ?? 0)
      : (agg?.dau ?? 0);
    const rowNew = isTodayRow
      ? (todayOverviewLive?.kpi.new_users_today ?? liveToday?.new_users ?? agg?.new_users ?? 0)
      : (agg?.new_users || retCohort?.overall.cohort_size || ltvCohort?.cohort_size || 0);

    const paidSpend = isTodayRow
      ? (liveTencentToday.ok ? liveTencentToday.spend_cny : Number(biz?.spend_cny || liveToday?.spend_cny || 0))
      : Number(biz?.spend_cny || 0);
    const rowSpend = round2(paidSpend + otherCost);

    const daySettled = isDaySettled(dk);
    const settledRev = daySettled ? settledRevenueForPlatform(biz, platformKey) : 0;
    const iapRev =
      isTodayRow && isSingleDayOrSubDay && eventStatsNow
        ? eventStatsNow.iap_rev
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
      ? Math.max(todayAdLive?.total_show ?? 0, agg?.ad_show_cnt ?? 0)
      : (agg?.ad_show_cnt ?? 0);
    const rowAdPen = isTodayRow
      ? (todayAdLive ? todayAdLive.ad_penetration_rate : safeDiv((agg?.ad_users || 0) * 100, rowDau, 2))
      : safeDiv((agg?.ad_users || 0) * 100, rowDau, 2);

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
      ad_penetration_rate: rowAdPen,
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

  const shareCount = useUserDailyForWindow
    ? windowDailySummary.share_cnt
    : (eventStatsNow?.share_cnt ?? windowDailySummary.share_cnt);
  const shareUsers = useUserDailyForWindow
    ? windowDailySummary.share_users
    : (eventStatsNow?.share_users ?? windowDailySummary.share_users);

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
  };
}
