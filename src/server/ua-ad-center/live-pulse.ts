/**
 * AI 投放中心 — 多游戏 × 双平台（微信腾讯 / 抖音巨量）今日实时分时脉搏 & 游戏 4 层承接漏斗聚合
 * （60s 内存缓存，供幸运呱管理小程序与 GameOS Web 实时监盘）。
 */
import crypto from 'node:crypto';
import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  formatUaBidSummary,
  type UaCampaignRecord,
  type UaDailyMetricRecord,
  type UaLiveGameFunnel,
  type UaLiveGamePlatformSlot,
  type UaLiveGamePulseItem,
  type UaLiveHourlyPoint,
  type UaLivePulseSlice,
  type UaLivePulseSnapshot,
  type UaRemoteReviewBadge,
} from '../../shared/ua-ad-center';
import { queryGameFactTable } from '../fact-tables';
import { getOcpxGateStatus } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { fetchOceanEngineTodayHourlyReport } from './adapters';
import { resolveWorkingOceanAccessToken } from './ocean-launch';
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

export interface TaggedHourlyRow {
  hour: number;
  hostPlatform: 'wechat' | 'douyin';
  gameKey: string;
  spend_cny: number;
  impressions: number;
  clicks: number;
  conversions: number;
}

function hostPlatformOf(platform: string): 'wechat' | 'douyin' {
  return platform === 'ocean_engine' ? 'douyin' : 'wechat';
}

function formatCpi(spend: number, users: number): number | null {
  if (users <= 0 || spend <= 0) return null;
  const raw = spend / users;
  return raw < 0.05 ? round4(raw) : round2(raw);
}

function extractOceanProjectId(camp: UaCampaignRecord): string {
  const fromTarget = camp.targeting && typeof camp.targeting === 'object'
    ? String((camp.targeting as Record<string, unknown>).ocean_project_id || '').trim()
    : '';
  if (fromTarget) return fromTarget;
  const m = String(camp.notes || '').match(/project_id=(\d+)/);
  return m ? m[1] : '';
}

async function fetchTencentTodayHourly(
  campaigns: UaCampaignRecord[],
  today: string,
): Promise<TaggedHourlyRow[]> {
  const activeTx = campaigns.filter(
    (c) => c.platform === 'tencent_ads' && c.status === 'active' && c.account_id && c.remote_campaign_id,
  );
  if (!activeTx.length) return [];

  const byAcc = new Map<number, { ids: string[]; gameByAdgroup: Map<string, string>; singleGameKey: string }>();
  for (const c of activeTx) {
    const accId = c.account_id!;
    const gKey = resolveCanonicalGameKey(c.game_key);
    let slot = byAcc.get(accId);
    if (!slot) {
      slot = { ids: [], gameByAdgroup: new Map(), singleGameKey: gKey };
      byAcc.set(accId, slot);
    }
    const rid = String(c.remote_campaign_id).trim();
    slot.ids.push(rid);
    slot.gameByAdgroup.set(rid, gKey);
    if (slot.singleGameKey !== gKey) slot.singleGameKey = '';
  }

  const allRows: TaggedHourlyRow[] = [];
  await Promise.all(
    Array.from(byAcc.entries()).map(async ([accId, meta]) => {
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
          filtering: JSON.stringify([{ field: 'adgroup_id', operator: 'IN', values: meta.ids }]),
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
              adgroup_id?: number | string;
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
          const agId = row.adgroup_id !== undefined ? String(row.adgroup_id).trim() : '';
          const gameKey = meta.gameByAdgroup.get(agId) || meta.singleGameKey || 'unmapped';
          allRows.push({
            hour,
            hostPlatform: 'wechat',
            gameKey,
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

async function fetchOceanEngineTodayHourly(
  campaigns: UaCampaignRecord[],
  today: string,
): Promise<TaggedHourlyRow[]> {
  const activeOe = campaigns.filter(
    (c) => c.platform === 'ocean_engine' && c.status === 'active' && c.account_id,
  );
  if (!activeOe.length) return [];

  const byAcc = new Map<
    number,
    { gameByPromo: Map<string, string>; gameByProj: Map<string, string>; singleGameKey: string }
  >();
  for (const c of activeOe) {
    const accId = c.account_id!;
    const gKey = resolveCanonicalGameKey(c.game_key);
    let slot = byAcc.get(accId);
    if (!slot) {
      slot = { gameByPromo: new Map(), gameByProj: new Map(), singleGameKey: gKey };
      byAcc.set(accId, slot);
    }
    const rid = String(c.remote_campaign_id || '').trim();
    if (rid) slot.gameByPromo.set(rid, gKey);
    const pid = extractOceanProjectId(c);
    if (pid) slot.gameByProj.set(pid, gKey);
    if (slot.singleGameKey !== gKey) slot.singleGameKey = '';
  }

  const allRows: TaggedHourlyRow[] = [];
  await Promise.all(
    Array.from(byAcc.entries()).map(async ([accId, meta]) => {
      try {
        const { accessToken, advertiserId } = await resolveWorkingOceanAccessToken(accId);
        if (!advertiserId || !accessToken) return;
        const rep = await fetchOceanEngineTodayHourlyReport({
          accessToken,
          advertiserId,
          today,
        });
        if (!rep.ok) return;
        for (const r of rep.rows) {
          const gKey =
            (r.promotion_id ? meta.gameByPromo.get(r.promotion_id) : undefined) ||
            (r.project_id ? meta.gameByProj.get(r.project_id) : undefined) ||
            (rep.granularity === 'advertiser' ? meta.singleGameKey : '') ||
            'unmapped';
          allRows.push({
            hour: r.hour,
            hostPlatform: 'douyin',
            gameKey: gKey,
            spend_cny: r.spend_cny,
            impressions: r.impressions,
            clicks: r.clicks,
            conversions: r.conversions,
          });
        }
      } catch {
        // 单个巨量户分时超时不影响整体概览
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

function buildHourlySeries(rows: TaggedHourlyRow[], currentHour: number): UaLiveHourlyPoint[] {
  const bucketMap = new Map<number, { spend: number; imp: number; clk: number; conv: number }>();
  for (let h = 0; h <= currentHour; h += 1) {
    bucketMap.set(h, { spend: 0, imp: 0, clk: 0, conv: 0 });
  }
  for (const r of rows) {
    const slot = bucketMap.get(r.hour) || { spend: 0, imp: 0, clk: 0, conv: 0 };
    slot.spend = round2(slot.spend + r.spend_cny);
    slot.imp += r.impressions;
    slot.clk += r.clicks;
    slot.conv += r.conversions;
    bucketMap.set(r.hour, slot);
  }
  return Array.from(bucketMap.entries())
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
}

function buildSliceMetrics(params: {
  today: string;
  currentHour: number;
  campaigns: UaCampaignRecord[];
  metrics: UaDailyMetricRecord[];
  hourlyRows: TaggedHourlyRow[];
  funnels: UaLiveGameFunnel[];
}): UaLivePulseSlice {
  const hourlySeries = buildHourlySeries(params.hourlyRows, params.currentHour);
  const todayMetricRows = params.metrics.filter((m) => m.metric_date === params.today);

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

  const activeCamps = params.campaigns.filter((c) => c.status === 'active');
  const draftCamps = params.campaigns.filter((c) => c.status === 'draft' || c.status === 'approved_paused');
  const activeDailyBudget = round2(activeCamps.reduce((s, c) => s + cleanNum(c.daily_budget_cny), 0));

  const activeFunnelKeys = new Set(
    activeCamps.map((c) => `${resolveCanonicalGameKey(c.game_key)}:${hostPlatformOf(c.platform)}`),
  );
  const activeFunnels = params.funnels.filter((f) =>
    activeFunnelKeys.has(`${resolveCanonicalGameKey(f.game_key)}:${f.platform}`),
  );
  const todayEstAdRev = round2(activeFunnels.reduce((s, f) => s + f.estimated_d0_ad_rev_cny, 0));
  const todayRewardedShows = activeFunnels.reduce((s, f) => s + f.rewarded_ad_shows, 0);

  return {
    today_spend_cny: todaySpend,
    today_daily_budget_cny: activeDailyBudget,
    today_budget_burn_pct: activeDailyBudget > 0 ? round4(todaySpend / activeDailyBudget) : null,
    today_impressions: todayImp,
    today_clicks: todayClk,
    today_ctr: todayImp > 0 ? round4(todayClk / todayImp) : null,
    today_platform_conversions: todayConv,
    today_attributed_new_users: metricAttrNew,
    today_cpi_cny: formatCpi(todaySpend, metricAttrNew),
    today_est_d0_ad_rev_cny: todayEstAdRev,
    today_rewarded_ad_shows: todayRewardedShows,
    today_est_d0_roas: todaySpend > 0 ? round4(todayEstAdRev / todaySpend) : null,
    active_campaigns_count: activeCamps.length,
    draft_campaigns_count: draftCamps.length,
    hourly_series: hourlySeries,
  };
}

function pickSlotAlert(camps: UaCampaignRecord[]): { badge: UaRemoteReviewBadge | null; label: string } {
  const active = camps.filter((c) => c.status === 'active');
  const rejected = active.find((c) => c.remote_delivery?.delivery_badge === 'rejected');
  if (rejected) return { badge: 'rejected', label: rejected.remote_delivery?.delivery_label || '审核拒审' };
  const pending = active.find((c) => c.remote_delivery?.delivery_badge === 'pending');
  if (pending) return { badge: 'pending', label: pending.remote_delivery?.delivery_label || '审核中' };
  const killAlert = active.find((c) => c.metrics?.health_tag === 'kill_alert');
  if (killAlert) return { badge: 'rejected', label: '触达止损线' };
  const approved = active.find((c) => c.remote_delivery?.delivery_badge === 'approved');
  if (approved) return { badge: 'approved', label: approved.remote_delivery?.delivery_label || '在投中' };
  if (active.length > 0) return { badge: 'approved', label: `在投 ${active.length} 组` };
  const drafts = camps.filter((c) => c.status === 'draft' || c.status === 'approved_paused');
  if (drafts.length > 0) return { badge: 'paused', label: `草稿 ${drafts.length} 组` };
  const paused = camps.filter((c) => c.status === 'paused');
  if (paused.length > 0) return { badge: 'paused', label: '已暂停' };
  return { badge: null, label: '未开投' };
}

/**
 * 纯函数聚合：将原始分时行、日指标、计划、4层游戏漏斗组装成支持「全局 / 双平台 / 多游戏矩阵」的脉搏快照。
 */
export function assembleUaLivePulseSnapshot(params: {
  today: string;
  currentHour: number;
  nowMs: number;
  campaigns: UaCampaignRecord[];
  metrics: UaDailyMetricRecord[];
  rawHourly: TaggedHourlyRow[];
  gameFunnels: UaLiveGameFunnel[];
}): UaLivePulseSnapshot {
  const { today, currentHour, nowMs, campaigns, metrics, rawHourly, gameFunnels } = params;

  const overall = buildSliceMetrics({
    today,
    currentHour,
    campaigns,
    metrics,
    hourlyRows: rawHourly,
    funnels: gameFunnels,
  });

  const wechatSlice = buildSliceMetrics({
    today,
    currentHour,
    campaigns: campaigns.filter((c) => hostPlatformOf(c.platform) === 'wechat'),
    metrics: metrics.filter((m) => hostPlatformOf(m.platform) === 'wechat'),
    hourlyRows: rawHourly.filter((r) => r.hostPlatform === 'wechat'),
    funnels: gameFunnels.filter((f) => f.platform === 'wechat'),
  });

  const douyinSlice = buildSliceMetrics({
    today,
    currentHour,
    campaigns: campaigns.filter((c) => hostPlatformOf(c.platform) === 'douyin'),
    metrics: metrics.filter((m) => hostPlatformOf(m.platform) === 'douyin'),
    hourlyRows: rawHourly.filter((r) => r.hostPlatform === 'douyin'),
    funnels: gameFunnels.filter((f) => f.platform === 'douyin'),
  });

  // 构建多游戏 × 双平台实时矩阵（收集所有有非 killed 计划或近期有花费的游戏）
  const gameKeys = new Set<string>();
  for (const c of campaigns) {
    if (c.status !== 'killed' || (c.metrics && c.metrics.spend_cny > 0)) {
      gameKeys.add(resolveCanonicalGameKey(c.game_key));
    }
  }
  for (const m of metrics) {
    if (m.spend_cny > 0 && m.game_key && m.game_key !== 'unmapped') {
      gameKeys.add(resolveCanonicalGameKey(m.game_key));
    }
  }

  const funnelIndex = new Map<string, UaLiveGameFunnel>();
  for (const f of gameFunnels) {
    funnelIndex.set(`${resolveCanonicalGameKey(f.game_key)}:${f.platform}`, f);
  }

  const buildGamePlatformSlot = (gameKey: string, hp: 'wechat' | 'douyin'): UaLiveGamePlatformSlot => {
    const gCamps = campaigns.filter(
      (c) => resolveCanonicalGameKey(c.game_key) === gameKey && hostPlatformOf(c.platform) === hp && c.status !== 'killed',
    );
    const gMetrics = metrics.filter(
      (m) => resolveCanonicalGameKey(m.game_key) === gameKey && hostPlatformOf(m.platform) === hp,
    );
    const gTodayMetrics = gMetrics.filter((m) => m.metric_date === today);
    const gHourlyRows = rawHourly.filter(
      (r) => resolveCanonicalGameKey(r.gameKey) === gameKey && r.hostPlatform === hp,
    );
    const hourlySeries = buildHourlySeries(gHourlyRows, currentHour);

    const activeCamps = gCamps.filter((c) => c.status === 'active');
    const draftCamps = gCamps.filter((c) => c.status === 'draft' || c.status === 'approved_paused');
    const pausedCamps = gCamps.filter((c) => c.status === 'paused');

    const dailyBudget = round2(
      (activeCamps.length ? activeCamps : draftCamps).reduce((s, c) => s + cleanNum(c.daily_budget_cny), 0),
    );
    const hrSpend = round2(hourlySeries.reduce((s, p) => s + p.spend_cny, 0));
    const hrImp = hourlySeries.reduce((s, p) => s + p.impressions, 0);
    const hrClk = hourlySeries.reduce((s, p) => s + p.clicks, 0);

    const todayMetricSpend = round2(gTodayMetrics.reduce((s, m) => s + cleanNum(m.spend_cny), 0));
    const todayMetricImp = gTodayMetrics.reduce((s, m) => s + Math.round(cleanNum(m.impressions)), 0);
    const todayMetricClk = gTodayMetrics.reduce((s, m) => s + Math.round(cleanNum(m.clicks)), 0);
    const todayNew = gTodayMetrics.reduce((s, m) => s + Math.round(cleanNum(m.attributed_new_users)), 0);

    const todaySpend = Math.max(todayMetricSpend, hrSpend);
    const todayImp = Math.max(todayMetricImp, hrImp);
    const todayClk = Math.max(todayMetricClk, hrClk);

    const winSpend = Math.max(todaySpend, round2(gMetrics.reduce((s, m) => s + cleanNum(m.spend_cny), 0)));
    const winNew = Math.max(todayNew, gMetrics.reduce((s, m) => s + Math.round(cleanNum(m.attributed_new_users)), 0));
    const winD1Rev = round2(gMetrics.reduce((s, m) => s + cleanNum(m.d1_revenue_cny), 0));
    const winD7Rev = round2(gMetrics.reduce((s, m) => s + cleanNum(m.d7_revenue_cny), 0));

    const funnel = funnelIndex.get(`${gameKey}:${hp}`) || null;
    const estD0Rev = funnel ? funnel.estimated_d0_ad_rev_cny : 0;
    const rewardedShows = funnel ? funnel.rewarded_ad_shows : 0;
    const alert = pickSlotAlert(gCamps);

    // 汇总该游戏在此平台的实盘出价（优先在投计划，其次已推远端待启/暂停计划）
    const bidSourceCamps = (activeCamps.length ? activeCamps : gCamps).filter(
      (c) => c.remote_delivery && c.remote_delivery.bid_amount_fen !== null && c.remote_delivery.bid_amount_fen > 0,
    );
    let activeBidCny: number | null = null;
    let activeBidSummary = '';
    let activeBidGoalLabel = '';
    let activeExpectedRoi: number | null = null;
    if (bidSourceCamps.length > 0) {
      const primary = bidSourceCamps[0];
      const rd = primary.remote_delivery!;
      const meta = formatUaBidSummary({
        bidAmountFen: rd.bid_amount_fen,
        optimizationGoal: rd.optimization_goal,
        deepConversionGoal: rd.deep_conversion_goal,
        expectedRoi: rd.expected_roi,
        deepBidAmountFen: rd.deep_bid_amount_fen,
        fallbackBidStrategy: primary.bid_strategy,
      });
      activeBidCny = meta.bid_cny;
      activeBidGoalLabel = rd.optimization_goal_label || meta.goal_label;
      activeExpectedRoi = rd.expected_roi ?? null;
      if (bidSourceCamps.length === 1) {
        activeBidSummary = rd.bid_summary || meta.summary;
      } else {
        const bids = bidSourceCamps.map((c) => round2(Number(c.remote_delivery!.bid_amount_fen) / 100));
        const minB = Math.min(...bids);
        const maxB = Math.max(...bids);
        activeBidSummary =
          minB === maxB
            ? rd.bid_summary || meta.summary
            : `${activeBidGoalLabel ? `${activeBidGoalLabel} ` : ''}¥${minB.toFixed(2)}~¥${maxB.toFixed(2)}`;
      }
    }

    return {
      platform: hp,
      has_campaigns: gCamps.length > 0 || winSpend > 0,
      active_count: activeCamps.length,
      draft_count: draftCamps.length,
      paused_count: pausedCamps.length,
      daily_budget_cny: dailyBudget,
      today_spend_cny: todaySpend,
      window_spend_cny: winSpend,
      today_impressions: todayImp,
      today_clicks: todayClk,
      today_ctr: todayImp > 0 ? round4(todayClk / todayImp) : null,
      today_new_users: todayNew,
      window_new_users: winNew,
      cpi_cny: formatCpi(winSpend, winNew),
      d1_roas: winSpend > 0 && winD1Rev > 0 ? round4(winD1Rev / winSpend) : null,
      d7_roas: winSpend > 0 && winD7Rev > 0 ? round4(winD7Rev / winSpend) : null,
      est_d0_ad_rev_cny: estD0Rev,
      rewarded_ad_shows: rewardedShows,
      level1_clear_users: funnel ? funnel.level1_clear_users : 0,
      level1_clear_rate: funnel ? funnel.level1_clear_rate : null,
      est_d0_roas: todaySpend > 0 && estD0Rev > 0 ? round4(estD0Rev / todaySpend) : null,
      alert_badge: alert.badge,
      alert_label: alert.label,
      active_bid_cny: activeBidCny,
      active_bid_summary: activeBidSummary || undefined,
      active_bid_goal_label: activeBidGoalLabel || undefined,
      active_expected_roi: activeExpectedRoi,
      hourly_series: hourlySeries,
    };
  };

  const byGame: UaLiveGamePulseItem[] = Array.from(gameKeys)
    .map((gameKey) => {
      const desc = getGameDescriptor(gameKey);
      const wechat = buildGamePlatformSlot(gameKey, 'wechat');
      const douyin = buildGamePlatformSlot(gameKey, 'douyin');
      const gHourly = buildHourlySeries(
        rawHourly.filter((r) => resolveCanonicalGameKey(r.gameKey) === gameKey),
        currentHour,
      );
      const activeCount = wechat.active_count + douyin.active_count;
      const draftCount = wechat.draft_count + douyin.draft_count;
      const todaySpend = round2(wechat.today_spend_cny + douyin.today_spend_cny);
      const winSpend = round2(wechat.window_spend_cny + douyin.window_spend_cny);
      const todayDailyBudget = round2(
        (wechat.active_count > 0 ? wechat.daily_budget_cny : 0) +
          (douyin.active_count > 0 ? douyin.daily_budget_cny : 0),
      );
      const todayEstRev = round2(
        (wechat.active_count > 0 ? wechat.est_d0_ad_rev_cny : 0) +
          (douyin.active_count > 0 ? douyin.est_d0_ad_rev_cny : 0),
      );

      let alertTone: 'red' | 'amber' | 'green' | 'muted' = 'muted';
      let alertText = '待启动';
      let hasAlert = false;
      if (wechat.alert_badge === 'rejected' || douyin.alert_badge === 'rejected') {
        alertTone = 'red';
        alertText = wechat.alert_badge === 'rejected' ? `微:${wechat.alert_label}` : `抖:${douyin.alert_label}`;
        hasAlert = true;
      } else if (wechat.alert_badge === 'pending' || douyin.alert_badge === 'pending') {
        alertTone = 'amber';
        alertText = wechat.alert_badge === 'pending' ? '微审核中' : '抖审核中';
        hasAlert = true;
      } else if (activeCount > 0) {
        alertTone = 'green';
        alertText = wechat.active_count > 0 && douyin.active_count > 0
          ? '双端在投'
          : wechat.active_count > 0
            ? '微信在投'
            : '抖音在投';
      } else if (draftCount > 0) {
        alertTone = 'amber';
        alertText = `待启 ${draftCount} 组`;
      }

      return {
        game_key: gameKey,
        display_name: desc?.displayName || gameKey,
        active_count: activeCount,
        draft_count: draftCount,
        today_spend_cny: todaySpend,
        window_spend_cny: winSpend,
        today_daily_budget_cny: todayDailyBudget,
        today_impressions: wechat.today_impressions + douyin.today_impressions,
        today_clicks: wechat.today_clicks + douyin.today_clicks,
        today_new_users: wechat.today_new_users + douyin.today_new_users,
        window_new_users: wechat.window_new_users + douyin.window_new_users,
        today_est_d0_ad_rev_cny: todayEstRev,
        has_alert: hasAlert,
        alert_tone: alertTone,
        alert_text: alertText,
        wechat,
        douyin,
        hourly_series: gHourly,
      };
    })
    .sort(
      (a, b) =>
        Number(b.has_alert) - Number(a.has_alert) ||
        b.active_count - a.active_count ||
        b.today_spend_cny - a.today_spend_cny ||
        b.window_spend_cny - a.window_spend_cny ||
        b.draft_count - a.draft_count,
    );

  return {
    date_key: today,
    current_hour_cst: currentHour,
    fetched_at: nowMs,
    today_spend_cny: overall.today_spend_cny,
    today_daily_budget_cny: overall.today_daily_budget_cny,
    today_budget_burn_pct: overall.today_budget_burn_pct,
    today_impressions: overall.today_impressions,
    today_clicks: overall.today_clicks,
    today_ctr: overall.today_ctr,
    today_platform_conversions: overall.today_platform_conversions,
    today_attributed_new_users: overall.today_attributed_new_users,
    today_cpi_cny: overall.today_cpi_cny,
    today_est_d0_ad_rev_cny: overall.today_est_d0_ad_rev_cny,
    today_rewarded_ad_shows: overall.today_rewarded_ad_shows,
    today_est_d0_roas: overall.today_est_d0_roas,
    hourly_series: overall.hourly_series,
    game_funnels: gameFunnels,
    by_platform: {
      wechat: wechatSlice,
      douyin: douyinSlice,
    },
    by_game: byGame,
  };
}

/**
 * 构建今日实时投放脉搏快照（腾讯 + 巨量双端 00h~当前时分时消耗/曝光/CTR + 多游戏×双平台实时战况矩阵）。
 */
export async function buildUaLivePulseSnapshot(params: {
  campaigns: UaCampaignRecord[];
  metrics: UaDailyMetricRecord[];
  force?: boolean;
}): Promise<UaLivePulseSnapshot> {
  const now = Date.now();
  const today = toShanghaiDateKey(now);
  const currentHour = getShanghaiHour(now);
  const cacheKey = `${today}:${params.campaigns
    .map((c) => `${c.id}:${c.status}:${c.daily_budget_cny}:${c.remote_delivery?.delivery_badge || ''}:${c.remote_delivery?.bid_amount_fen ?? ''}`)
    .join(',')}`;

  if (!params.force && livePulseCache && livePulseCache.key === cacheKey && livePulseCache.expiresAt > now) {
    return livePulseCache.data;
  }

  // 收集需监测的游戏+宿主平台组合（在投优先，草稿对照一并拉取便于双端横评）
  const funnelTargets = new Map<string, { gameKey: string; platform: 'wechat' | 'douyin' }>();
  for (const c of params.campaigns) {
    if (c.status === 'killed') continue;
    const hostPlatform = hostPlatformOf(c.platform);
    const gKey = resolveCanonicalGameKey(c.game_key);
    const k = `${gKey}:${hostPlatform}`;
    if (!funnelTargets.has(k)) funnelTargets.set(k, { gameKey: gKey, platform: hostPlatform });
  }

  const [txHourly, oeHourly, gameFunnels] = await Promise.all([
    fetchTencentTodayHourly(params.campaigns, today),
    fetchOceanEngineTodayHourly(params.campaigns, today),
    Promise.all(
      Array.from(funnelTargets.values()).map((t) => fetchTodayGameFunnel(t.gameKey, t.platform, today)),
    ),
  ]);

  const snap = assembleUaLivePulseSnapshot({
    today,
    currentHour,
    nowMs: now,
    campaigns: params.campaigns,
    metrics: params.metrics,
    rawHourly: [...txHourly, ...oeHourly],
    gameFunnels,
  });

  livePulseCache = { key: cacheKey, expiresAt: now + LIVE_PULSE_TTL_MS, data: snap };
  return snap;
}
