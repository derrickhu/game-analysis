import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildUaMultiGameDailySeries,
  formatUaBidSummary,
  mapUaOptimizationGoalLabel,
  type UaCampaignRecord,
  type UaDailyMetricRecord,
  type UaLiveGamePlatformSlot,
  type UaLivePulseSnapshot,
} from '../../shared/ua-ad-center';
import { assembleUaLivePulseSnapshot } from '../ua-ad-center/live-pulse';

function makeMetric(overrides: Partial<UaDailyMetricRecord> = {}): UaDailyMetricRecord {
  return {
    id: 1,
    metric_date: '2026-12-17',
    platform: 'tencent_ads',
    account_id: 1,
    campaign_id: 1,
    campaign_name: 'test_campaign',
    game_key: 'lingchong',
    creative_id: '',
    spend_cny: 100,
    cash_spend_cny: 100,
    incentive_spend_cny: 0,
    impressions: 10000,
    clicks: 400,
    platform_conversions: 120,
    attributed_new_users: 100,
    d1_retained_users: 25,
    d1_revenue_cny: 40,
    d7_revenue_cny: 85,
    source: 'api_sync',
    updated_at: 0,
    ...overrides,
  };
}

function makeEmptyLiveSlot(overrides: Partial<UaLiveGamePlatformSlot> = {}): UaLiveGamePlatformSlot {
  return {
    platform: 'wechat',
    has_campaigns: false,
    active_count: 0,
    draft_count: 0,
    paused_count: 0,
    daily_budget_cny: 0,
    today_spend_cny: 0,
    window_spend_cny: 0,
    today_impressions: 0,
    today_clicks: 0,
    today_ctr: null,
    today_new_users: 0,
    window_new_users: 0,
    cpi_cny: null,
    d1_roas: null,
    d7_roas: null,
    est_d0_ad_rev_cny: 0,
    rewarded_ad_shows: 0,
    level1_clear_users: 0,
    level1_clear_rate: null,
    est_d0_roas: null,
    alert_badge: null,
    alert_label: '',
    hourly_series: [],
    ...overrides,
  };
}

const NAMES: Record<string, string> = {
  lingchong: '灵宠消消塔',
  huahua: '花花妙屋',
  songjiang: '营救宋江',
};

test('buildUaMultiGameDailySeries aggregates concurrent multi-game & dual-platform metrics accurately', () => {
  const dates = ['2026-12-16', '2026-12-17', '2026-12-18'];
  const metrics: UaDailyMetricRecord[] = [
    // 灵宠：微信 12/17 现金 80 + 12/18 广告金 40；抖音 12/17 现金 50
    makeMetric({
      metric_date: '2026-12-17',
      platform: 'tencent_ads',
      game_key: 'lingchong',
      spend_cny: 80,
      cash_spend_cny: 80,
      incentive_spend_cny: 0,
      impressions: 8000,
      clicks: 320,
      platform_conversions: 90,
      attributed_new_users: 80,
      d1_revenue_cny: 32,
      d7_revenue_cny: 72,
    }),
    makeMetric({
      metric_date: '2026-12-17',
      platform: 'ocean_engine',
      game_key: 'lingchong',
      spend_cny: 50,
      cash_spend_cny: 50,
      incentive_spend_cny: 0,
      impressions: 5000,
      clicks: 150,
      platform_conversions: 40,
      attributed_new_users: 50,
      d1_revenue_cny: 15,
      d7_revenue_cny: 35,
    }),
    makeMetric({
      metric_date: '2026-12-18',
      platform: 'tencent_ads',
      game_key: 'lingchong',
      spend_cny: 40,
      cash_spend_cny: 0,
      incentive_spend_cny: 40,
      impressions: 4000,
      clicks: 200,
      platform_conversions: 60,
      attributed_new_users: 40,
      d1_revenue_cny: 20,
      d7_revenue_cny: 20,
    }),
    // 花花妙屋：抖音 12/17 现金 200（总消耗最高，应排在 daily_by_game 第一位）
    makeMetric({
      metric_date: '2026-12-17',
      platform: 'ocean_engine',
      game_key: 'huahua',
      spend_cny: 200,
      cash_spend_cny: 200,
      incentive_spend_cny: 0,
      impressions: 20000,
      clicks: 1000,
      platform_conversions: 250,
      attributed_new_users: 200,
      d1_revenue_cny: 80,
      d7_revenue_cny: 160,
    }),
  ];

  const result = buildUaMultiGameDailySeries({
    dates,
    metrics,
    campaigns: [
      { game_key: 'songjiang', platform: 'tencent_ads', status: 'draft' },
      { game_key: 'killed_game', platform: 'tencent_ads', status: 'killed' },
    ],
    resolveGameName: (k) => NAMES[k] || k,
  });

  // 排序：花花(200) -> 灵宠(170) -> 宋江(0, draft 保留)；killed_game 过滤掉
  assert.deepEqual(
    result.daily_by_game.map((g) => g.game_key),
    ['huahua', 'lingchong', 'songjiang'],
  );

  // 总盘 12/17：80 + 50 + 200 = 330，新增 80 + 50 + 200 = 330，CPI = 1.00
  const d17Total = result.daily_series[1];
  assert.equal(d17Total.date, '2026-12-17');
  assert.equal(d17Total.spend_cny, 330);
  assert.equal(d17Total.cash_spend_cny, 330);
  assert.equal(d17Total.incentive_spend_cny, 0);
  assert.equal(d17Total.impressions, 33000);
  assert.equal(d17Total.clicks, 1470);
  assert.equal(d17Total.attributed_new_users, 330);
  assert.equal(d17Total.cpi_cny, 1);
  assert.equal(d17Total.d1_revenue_cny, 127);
  assert.equal(d17Total.d7_revenue_cny, 267);

  // 微信 vs 抖音 12/17 对账：微信 80，抖音 250
  assert.equal(result.daily_by_platform.wechat[1].spend_cny, 80);
  assert.equal(result.daily_by_platform.douyin[1].spend_cny, 250);
  assert.equal(result.daily_by_platform.wechat[2].incentive_spend_cny, 40);
  assert.equal(result.daily_by_platform.wechat[2].spend_cny, 40);

  // 灵宠单游双端拆分校验
  const lingchong = result.daily_by_game.find((g) => g.game_key === 'lingchong')!;
  assert.equal(lingchong.total_spend_cny, 170);
  assert.equal(lingchong.total_new_users, 170);
  assert.equal(lingchong.avg_cpi_cny, 1);
  assert.equal(lingchong.by_platform.wechat[1].spend_cny, 80);
  assert.equal(lingchong.by_platform.douyin[1].spend_cny, 50);

  // 草稿游戏 songjiang 无消耗时，CPI/ROAS/CTR 安全返回 null 且日期长度一致
  const songjiang = result.daily_by_game.find((g) => g.game_key === 'songjiang')!;
  assert.equal(songjiang.series.length, 3);
  assert.equal(songjiang.total_spend_cny, 0);
  assert.equal(songjiang.avg_cpi_cny, null);
  assert.equal(songjiang.d1_roas, null);
  assert.equal(songjiang.series[0].ctr, null);
});

test('buildUaMultiGameDailySeries live-reconciles today against live_pulse without double-counting', () => {
  const dates = ['2026-12-17', '2026-12-18'];
  const metrics: UaDailyMetricRecord[] = [
    // DB 今日刚同步到 ¥10（纯广告金），落后于实时 live_pulse ¥25.50
    makeMetric({
      metric_date: '2026-12-18',
      platform: 'tencent_ads',
      game_key: 'lingchong',
      spend_cny: 10,
      cash_spend_cny: 0,
      incentive_spend_cny: 10,
      impressions: 500,
      clicks: 20,
      platform_conversions: 10,
      attributed_new_users: 12,
    }),
    // 花花 DB 今日已同步到 ¥60，领先于 live_pulse ¥50，不应被覆盖降回 50 或重复叠加
    makeMetric({
      metric_date: '2026-12-18',
      platform: 'ocean_engine',
      game_key: 'huahua',
      spend_cny: 60,
      cash_spend_cny: 60,
      incentive_spend_cny: 0,
      impressions: 6000,
      clicks: 300,
      platform_conversions: 80,
      attributed_new_users: 70,
    }),
  ];

  const livePulse: UaLivePulseSnapshot = {
    date_key: '2026-12-18',
    current_hour_cst: 20,
    fetched_at: Date.now(),
    today_spend_cny: 75.5,
    today_daily_budget_cny: 300,
    today_budget_burn_pct: 0.25,
    today_impressions: 7000,
    today_clicks: 350,
    today_ctr: 0.05,
    today_platform_conversions: 105,
    today_attributed_new_users: 100,
    today_cpi_cny: 0.76,
    today_est_d0_ad_rev_cny: 30,
    today_rewarded_ad_shows: 120,
    today_est_d0_roas: 0.4,
    hourly_series: [],
    game_funnels: [],
    by_game: [
      {
        game_key: 'lingchong',
        display_name: '灵宠消消塔',
        active_count: 1,
        draft_count: 0,
        today_spend_cny: 25.5,
        window_spend_cny: 25.5,
        today_daily_budget_cny: 100,
        today_impressions: 2000,
        today_clicks: 100,
        today_new_users: 40,
        window_new_users: 40,
        today_est_d0_ad_rev_cny: 12,
        has_alert: false,
        alert_tone: 'green',
        alert_text: '投放正常',
        wechat: makeEmptyLiveSlot({
          platform: 'wechat',
          has_campaigns: true,
          active_count: 1,
          today_spend_cny: 25.5,
          today_impressions: 2000,
          today_clicks: 100,
          today_new_users: 40,
          hourly_series: [
            { hour: 10, label: '10时', spend_cny: 15.5, impressions: 1200, clicks: 60, ctr: 0.05, conversions: 20 },
            { hour: 11, label: '11时', spend_cny: 10, impressions: 800, clicks: 40, ctr: 0.05, conversions: 15 },
          ],
        }),
        douyin: makeEmptyLiveSlot({ platform: 'douyin' }),
        hourly_series: [],
      },
      {
        game_key: 'huahua',
        display_name: '花花妙屋',
        active_count: 1,
        draft_count: 0,
        today_spend_cny: 50,
        window_spend_cny: 50,
        today_daily_budget_cny: 200,
        today_impressions: 5000,
        today_clicks: 250,
        today_new_users: 60,
        window_new_users: 60,
        today_est_d0_ad_rev_cny: 18,
        has_alert: false,
        alert_tone: 'green',
        alert_text: '投放正常',
        wechat: makeEmptyLiveSlot({ platform: 'wechat' }),
        douyin: makeEmptyLiveSlot({
          platform: 'douyin',
          has_campaigns: true,
          active_count: 1,
          today_spend_cny: 50,
          today_impressions: 5000,
          today_clicks: 250,
          today_new_users: 60,
          hourly_series: [
            { hour: 14, label: '14时', spend_cny: 50, impressions: 5000, clicks: 250, ctr: 0.05, conversions: 60 },
          ],
        }),
        hourly_series: [],
      },
    ],
  };

  const result = buildUaMultiGameDailySeries({
    dates,
    metrics,
    livePulse,
    resolveGameName: (k) => NAMES[k] || k,
  });

  const lingToday = result.daily_by_game.find((g) => g.game_key === 'lingchong')!.series[1];
  // 灵宠应提升到实时 ¥25.50（且保留广告金属性），曝光 2000，点击 100，转化 35，新增 40
  assert.equal(lingToday.spend_cny, 25.5);
  assert.equal(lingToday.incentive_spend_cny, 25.5);
  assert.equal(lingToday.cash_spend_cny, 0);
  assert.equal(lingToday.impressions, 2000);
  assert.equal(lingToday.clicks, 100);
  assert.equal(lingToday.platform_conversions, 35);
  assert.equal(lingToday.attributed_new_users, 40);

  const huahuaToday = result.daily_by_game.find((g) => g.game_key === 'huahua')!.series[1];
  // 花花 DB 的 ¥60 应原样保持（不回退、不重复加）
  assert.equal(huahuaToday.spend_cny, 60);
  assert.equal(huahuaToday.impressions, 6000);
  assert.equal(huahuaToday.clicks, 300);
  assert.equal(huahuaToday.platform_conversions, 80);
  assert.equal(huahuaToday.attributed_new_users, 70);

  // 总盘今日合计 = 25.5 + 60 = 85.5
  assert.equal(result.daily_series[1].spend_cny, 85.5);
  assert.equal(result.daily_by_platform.wechat[1].spend_cny, 25.5);
  assert.equal(result.daily_by_platform.douyin[1].spend_cny, 60);
});

test('formatUaBidSummary formats single bid, dual ROI bid, and unpushed drafts accurately', () => {
  const adIncome = formatUaBidSummary({
    bidAmountFen: 15,
    optimizationGoal: 'OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME',
  });
  assert.equal(adIncome.bid_cny, 0.15);
  assert.equal(adIncome.goal_label, '广告变现');
  assert.equal(adIncome.is_dual_bid, false);
  assert.equal(adIncome.summary, '广告变现 ¥0.15/次');

  const dualRoi = formatUaBidSummary({
    bidAmountFen: 10,
    optimizationGoal: 'OPTIMIZATIONGOAL_APP_REGISTER',
    deepConversionGoal: 'GOAL_1DAY_MONETIZATION_ROAS',
    expectedRoi: 0.6,
  });
  assert.equal(dualRoi.bid_cny, 0.1);
  assert.equal(dualRoi.is_dual_bid, true);
  assert.equal(dualRoi.deep_goal_label, '首日ROI 60%');
  assert.equal(dualRoi.summary, '双出价：注册 ¥0.10 + 首日ROI 60%');

  const draft = formatUaBidSummary({
    bidAmountFen: null,
    fallbackBidStrategy: 'IAA_D1_ROI',
  });
  assert.equal(draft.bid_cny, null);
  assert.equal(draft.summary, '');
  assert.equal(mapUaOptimizationGoalLabel('IAA_D1_ROI').label, '首日ROI双出价');
});

test('assembleUaLivePulseSnapshot surfaces active game bid summary per platform in by_game matrix', () => {
  const now = Date.now();
  const baseCamp: UaCampaignRecord = {
    id: 1,
    account_id: 3,
    platform: 'tencent_ads',
    game_key: 'petTower',
    campaign_name: '灵宠消消塔_测款',
    remote_campaign_id: '178854290190',
    pool_type: 'test_pool',
    funding_source: 'cash',
    bid_strategy: 'KEY_ACTION_AD_VIEW',
    target_cpi_cny: 1.5,
    target_d1_roas: 0.35,
    daily_budget_cny: 50,
    creative_ids: [],
    targeting: {},
    status: 'active',
    ocpx_gate_snapshot: null,
    notes: '',
    last_scaled_at: null,
    launched_at: now - 3600_000,
    created_by: 'ai',
    approved_by: 'boss',
    approved_at: now - 3600_000,
    created_at: now - 7200_000,
    updated_at: now,
    remote_delivery: {
      platform: 'tencent_ads',
      remote_campaign_id: '178854290190',
      configured_status: 'AD_STATUS_NORMAL',
      system_status: 'ADGROUP_STATUS_PARTIAL_ACTIVE',
      delivery_badge: 'approved',
      delivery_label: '过审投放中（3/3过审）',
      daily_budget_cny: 50,
      begin_date: '2026-12-17',
      end_date: '2026-12-20',
      bid_amount_fen: 15,
      optimization_goal: 'OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME',
      optimization_goal_label: '广告变现',
      bid_summary: '广告变现 ¥0.15/次',
      creatives_total: 3,
      creatives_approved: 3,
      creatives_pending: 0,
      creatives_rejected: 0,
      creatives: [],
      fetched_at: now,
    },
  };

  const snap = assembleUaLivePulseSnapshot({
    today: '2026-12-19',
    currentHour: 0,
    nowMs: now,
    campaigns: [baseCamp],
    metrics: [],
    rawHourly: [],
    gameFunnels: [],
  });

  const pet = snap.by_game?.find((g) => g.game_key === 'petTower');
  assert.ok(pet);
  assert.equal(pet.wechat.active_bid_cny, 0.15);
  assert.equal(pet.wechat.active_bid_goal_label, '广告变现');
  assert.equal(pet.wechat.active_bid_summary, '广告变现 ¥0.15/次');
  assert.equal(pet.douyin.active_bid_cny, null);
});
