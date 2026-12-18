/**
 * AI 投放中心 — 今日实时分时消耗脉搏 & 游戏 4 层承接漏斗聚合（60s 内存缓存，供小程序与 Web 实时监盘）。
 */
import crypto from 'node:crypto';
import type {
  UaCampaignRecord,
  UaDailyMetricRecord,
  UaLiveGameFunnel,
  UaLiveHourlyPoint,
  UaLivePulseSnapshot,
} from '../../shared/ua-ad-center';
import { queryGameFactTable } from '../fact-tables';
import { getOcpxGateStatus } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { cleanNum, round2, round4 } from './schema';
import { resolveWorkingTencentAccessToken } from './tencent-launch';

const LIVE_PULSE_TTL_MS = 60_000;
let livePulseCache: { key: string; expiresAt: number; data: UaLivePulseSnapshot } | null = null;

function getShanghaiHour(nowMs = Date.now()): number {
  const h = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      hour: '2-digit',
      hour12: false,
    }).format(new Date(nowMs)),
  );
  if (!Number.isFinite(h)) return 0;
  return h === 24 ? 0 : Math.max(0, Math.min(23, h));
}

interface RawHourlyRow {
  hour: number;
  spend_cny: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

async function fetchTencentTodayHourly(
  campaigns: UaCampaignRecord[],
  today: string,
): Promise<RawHourlyRow[]> {
  const activeTx = campaigns.filter(
    (c) => c.platform === 'tencent_ads' && c.status === 'active' && c.account_id && c.remote_campaign_id,
  );
  if (!activeTx.length) return [];

  const byAcc = new Map<number, string[]>();
  for (const c of activeTx) {
    const arr = byAcc.get(c.account_id!) || [];
    arr.push(String(c.remote_campaign_id));
    byAcc.set(c.account_id!, arr);
  }

  const allRows: RawHourlyRow[] = [];
  await Promise.all(
    Array.from(byAcc.entries()).map(async ([accId, adgroupIds]) => {
      try {
        const { accessToken, advertiserId } = await resolveWorkingTencentAccessToken(accId);
        if (!advertiserId || !accessToken) return;
        const qs = new URLSearchParams({
          access_token: accessToken,
          timestamp: String(Math.floor(Date.now() / 1000)),
          nonce: crypto.randomBytes(8).toString('hex'),
          account_id: advertiserId,
          level: 'REPORT_LEVEL_ADGROUP',
          date_range: JSON.stringify({ start_date: today, end_date: today }),
          filtering: JSON.stringify([{ field: 'adgroup_id', operator: 'IN', values: adgroupIds }]),
          group_by: JSON.stringify(['hour', 'adgroup_id']),
          fields: JSON.stringify(['hour', 'adgroup_id', 'cost', 'view_count', 'valid_click_count', 'mini_game_register_users']),
          page_size: '100',
        });
        const res = await fetch(`https://api.e.qq.com/v3.0/hourly_reports/get?${qs.toString()}`, {
          signal: AbortSignal.timeout(10_000),
        });
        const json = (await res.json()) as {
          code?: number;
          data?: {
            list?: Array<{
              hour?: number;
              cost?: number;
              view_count?: number;
              valid_click_count?: number;
              mini_game_register_users?: number;
            }>;
          };
        };
        if (json.code !== 0) return;
        for (const row of json.data?.list || []) {
          const hour = Math.max(0, Math.min(23, Math.round(cleanNum(row.hour, -1))));
          if (hour < 0) continue;
          allRows.push({
            hour,
            spend_cny: round2(cleanNum(row.cost) / 100),
            impressions: Math.max(0, Math.round(cleanNum(row.view_count))),
            clicks: Math.max(0, Math.round(cleanNum(row.valid_click_count))),
            conversions: Math.max(0, Math.round(cleanNum(row.mini_game_register_users))),
          });
        }
      } catch {
        // 单个账户分时超时不影响整体概览
      }
    }),
  );
  return allRows;
}

async function fetchTodayGameFunnel(
  gameKey: string,
  hostPlatform: 'wechat' | 'douyin',
  today: string,
): Promise<UaLiveGameFunnel> {
  const [bootRows, tutRows, lvlRows, adRows, ocpx] = await Promise.all([
    queryGameFactTable('boot', { gameKey, fromDate: today, toDate: today, platform: hostPlatform, limit: 200 }).catch(() => []),
    queryGameFactTable('tutorial', { gameKey, fromDate: today, toDate: today, platform: hostPlatform, limit: 200 }).catch(() => []),
    queryGameFactTable('level', { gameKey, fromDate: today, toDate: today, platform: hostPlatform, limit: 200 }).catch(() => []),
    queryGameFactTable('ad', { gameKey, fromDate: today, toDate: today, platform: hostPlatform, limit: 200 }).catch(() => []),
    getOcpxGateStatus(gameKey, 7).catch(() => null),
  ]);

  let bootUsers = 0;
  let firstScreenUsers = 0;
  for (const r of bootRows) {
    const st = String(r.stage || '');
    const u = Math.max(0, Math.round(cleanNum(r.users_cnt)));
    if (st === 'unity_boot_start') bootUsers += u;
    else if (st === 'first_screen_ready') firstScreenUsers += u;
  }

  let battleEnterUsers = 0;
  let firstTouchUsers = 0;
  for (const r of tutRows) {
    const step = String(r.step_id || '');
    const u = Math.max(0, Math.round(cleanNum(r.users_cnt)));
    if (step === 'battle_enter_first' || step === 'direct_battle_boot') {
      if (step === 'battle_enter_first') battleEnterUsers += u;
    } else if (step === 'first_touch') {
      firstTouchUsers += u;
    }
  }

  let level1Start = 0;
  let level1Clear = 0;
  for (const r of lvlRows) {
    if (String(r.level_id || '') === '1') {
      level1Start += Math.max(0, Math.round(cleanNum(r.start_users)));
      level1Clear += Math.max(0, Math.round(cleanNum(r.clear_users)));
    }
  }
  const denomBattle = battleEnterUsers || level1Start || firstScreenUsers;

  let rewardedUsers = 0;
  let rewardedShows = 0;
  let estRev = 0;
  for (const r of adRows) {
    const shows = Math.max(0, Math.round(cleanNum(r.show_cnt)));
    const users = Math.max(0, Math.round(cleanNum(r.show_users)));
    const rev = Math.max(0, cleanNum(r.estimated_rev_cny));
    rewardedShows += shows;
    if (users > rewardedUsers) rewardedUsers = users;
    estRev += rev;
  }

  const adExpCheck = ocpx?.checks?.find((c) => c.key === 'ad_exposure_rate');
  const adExposureRate =
    adExpCheck && typeof adExpCheck.actual_value === 'number' ? round4(adExpCheck.actual_value) : null;

  return {
    game_key: gameKey,
    platform: hostPlatform,
    date_key: today,
    boot_users: bootUsers,
    first_screen_users: firstScreenUsers,
    first_screen_rate: bootUsers > 0 ? round4(Math.min(1, firstScreenUsers / bootUsers)) : null,
    battle_enter_users: denomBattle,
    first_touch_users: firstTouchUsers,
    first_touch_rate: denomBattle > 0 ? round4(Math.min(1, firstTouchUsers / denomBattle)) : null,
    level1_clear_users: level1Clear,
    level1_clear_rate: denomBattle > 0 ? round4(Math.min(1, level1Clear / denomBattle)) : null,
    rewarded_ad_users: rewardedUsers,
    rewarded_ad_shows: rewardedShows,
    estimated_d0_ad_rev_cny: round2(estRev),
    ad_exposure_rate: adExposureRate,
  };
}

/**
 * 构建今日实时投放脉搏快照（00h~当前时分时消耗/曝光/CTR + 在投游戏实时 4 层承接与激励变现）。
 */
export async function buildUaLivePulseSnapshot(params: {
  campaigns: UaCampaignRecord[];
  metrics: UaDailyMetricRecord[];
  force?: boolean;
}): Promise<UaLivePulseSnapshot> {
  const now = Date.now();
  const today = toShanghaiDateKey(now);
  const currentHour = getShanghaiHour(now);
  const cacheKey = `${today}:${params.campaigns.map((c) => `${c.id}:${c.status}:${c.daily_budget_cny}`).join(',')}`;

  if (!params.force && livePulseCache && livePulseCache.key === cacheKey && livePulseCache.expiresAt > now) {
    return livePulseCache.data;
  }

  // 收集需监测的游戏+宿主平台组合（在投优先，草稿对照一并拉取便于横评预热）
  const funnelTargets = new Map<string, { gameKey: string; platform: 'wechat' | 'douyin' }>();
  for (const c of params.campaigns) {
    if (c.status === 'killed') continue;
    const hostPlatform: 'wechat' | 'douyin' = c.platform === 'ocean_engine' ? 'douyin' : 'wechat';
    const k = `${c.game_key}:${hostPlatform}`;
    if (!funnelTargets.has(k)) funnelTargets.set(k, { gameKey: c.game_key, platform: hostPlatform });
  }

  const [rawHourly, gameFunnels] = await Promise.all([
    fetchTencentTodayHourly(params.campaigns, today),
    Promise.all(
      Array.from(funnelTargets.values()).map((t) => fetchTodayGameFunnel(t.gameKey, t.platform, today)),
    ),
  ]);

  // 按小时聚合 00..currentHour
  const bucketMap = new Map<number, { spend: number; imp: number; clk: number; conv: number }>();
  for (let h = 0; h <= currentHour; h += 1) {
    bucketMap.set(h, { spend: 0, imp: 0, clk: 0, conv: 0 });
  }
  for (const r of rawHourly) {
    const slot = bucketMap.get(r.hour) || { spend: 0, imp: 0, clk: 0, conv: 0 };
    slot.spend = round2(slot.spend + r.spend_cny);
    slot.imp += r.impressions;
    slot.clk += r.clicks;
    slot.conv += r.conversions;
    bucketMap.set(r.hour, slot);
  }

  const hourlySeries: UaLiveHourlyPoint[] = Array.from(bucketMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hour, v]) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}时`,
      spend_cny: round2(v.spend),
      impressions: v.imp,
      clicks: v.clk,
      ctr: v.imp > 0 ? round4(v.clk / v.imp) : null,
      conversions: v.conv,
    }));

  // 合并今日分时直采与 ua_ad_daily_metrics 今日行（取较大值，杜绝延迟或未刷时掉零）
  const todayMetricRows = params.metrics.filter((m) => m.metric_date === today);
  const metricSpend = round2(todayMetricRows.reduce((s, m) => s + cleanNum(m.spend_cny), 0));
  const metricImp = todayMetricRows.reduce((s, m) => s + Math.round(cleanNum(m.impressions)), 0);
  const metricClk = todayMetricRows.reduce((s, m) => s + Math.round(cleanNum(m.clicks)), 0);
  const metricConv = todayMetricRows.reduce((s, m) => s + Math.round(cleanNum(m.platform_conversions)), 0);
  const metricAttrNew = todayMetricRows.reduce((s, m) => s + Math.round(cleanNum(m.attributed_new_users)), 0);

  const hrSpend = round2(hourlySeries.reduce((s, p) => s + p.spend_cny, 0));
  const hrImp = hourlySeries.reduce((s, p) => s + p.impressions, 0);
  const hrClk = hourlySeries.reduce((s, p) => s + p.clicks, 0);
  const hrConv = hourlySeries.reduce((s, p) => s + p.conversions, 0);

  const todaySpend = Math.max(metricSpend, hrSpend);
  const todayImp = Math.max(metricImp, hrImp);
  const todayClk = Math.max(metricClk, hrClk);
  const todayConv = Math.max(metricConv, hrConv);
  const activeDailyBudget = round2(
    params.campaigns.filter((c) => c.status === 'active').reduce((s, c) => s + cleanNum(c.daily_budget_cny), 0),
  );

  // 仅统计当前在投游戏宿主平台的今日实时预估激励变现（避免把未投平台的自然收入混进买量 ROAS）
  const activeFunnelKeys = new Set(
    params.campaigns
      .filter((c) => c.status === 'active')
      .map((c) => `${c.game_key}:${c.platform === 'ocean_engine' ? 'douyin' : 'wechat'}`),
  );
  const activeFunnels = gameFunnels.filter((f) => activeFunnelKeys.has(`${f.game_key}:${f.platform}`));
  const todayEstAdRev = round2(activeFunnels.reduce((s, f) => s + f.estimated_d0_ad_rev_cny, 0));
  const todayRewardedShows = activeFunnels.reduce((s, f) => s + f.rewarded_ad_shows, 0);

  const rawTodayCpi = metricAttrNew > 0 && todaySpend > 0 ? todaySpend / metricAttrNew : null;
  const todayCpi = rawTodayCpi !== null ? (rawTodayCpi < 0.05 ? round4(rawTodayCpi) : round2(rawTodayCpi)) : null;

  const snap: UaLivePulseSnapshot = {
    date_key: today,
    current_hour_cst: currentHour,
    fetched_at: now,
    today_spend_cny: todaySpend,
    today_daily_budget_cny: activeDailyBudget,
    today_budget_burn_pct: activeDailyBudget > 0 ? round4(todaySpend / activeDailyBudget) : null,
    today_impressions: todayImp,
    today_clicks: todayClk,
    today_ctr: todayImp > 0 ? round4(todayClk / todayImp) : null,
    today_platform_conversions: todayConv,
    today_attributed_new_users: metricAttrNew,
    today_cpi_cny: todayCpi,
    today_est_d0_ad_rev_cny: todayEstAdRev,
    today_rewarded_ad_shows: todayRewardedShows,
    today_est_d0_roas: todaySpend > 0 ? round4(todayEstAdRev / todaySpend) : null,
    hourly_series: hourlySeries,
    game_funnels: gameFunnels,
  };

  livePulseCache = { key: cacheKey, expiresAt: now + LIVE_PULSE_TTL_MS, data: snap };
  return snap;
}
