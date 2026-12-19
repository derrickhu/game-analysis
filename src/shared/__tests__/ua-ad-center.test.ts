import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY,
  allocateCohortProportionally,
  buildAiCampaignDraftSpec,
  computeUaDualLedgerSummary,
  evaluateCampaignForDecisions,
  parseAdPlatformCsv,
  validateBudgetScaleGuardrail,
  validateCampaignFinancialGuardrails,
  type UaCampaignRecord,
  type UaCampaignMetricsSummary,
} from '../ua-ad-center';

function makeCampaign(overrides: Partial<UaCampaignRecord> = {}): UaCampaignRecord {
  const now = Date.now();
  return {
    id: 1,
    account_id: 1,
    platform: 'tencent_ads',
    game_key: 'songjiang',
    campaign_name: '营救宋江_腾讯广告_测款池30%_20261216',
    remote_campaign_id: '',
    pool_type: 'test_pool',
    funding_source: 'incentive_credit',
    bid_strategy: 'KEY_ACTION_AD_VIEW',
    target_cpi_cny: 1.0,
    target_d1_roas: 0.35,
    daily_budget_cny: 300,
    creative_ids: ['songjiang_v10_tenpai_gamble_03'],
    targeting: {},
    status: 'active',
    ocpx_gate_snapshot: null,
    notes: '',
    last_scaled_at: null,
    launched_at: now - 52 * 3600_000,
    created_by: 'ai',
    approved_by: 'boss',
    approved_at: now - 52 * 3600_000,
    created_at: now - 53 * 3600_000,
    updated_at: now,
    ...overrides,
  };
}

function makeMetrics(overrides: Partial<UaCampaignMetricsSummary> = {}): UaCampaignMetricsSummary {
  return {
    spend_cny: 260,
    cash_spend_cny: 0,
    incentive_spend_cny: 260,
    impressions: 50000,
    clicks: 1500,
    ctr: 0.03,
    platform_conversions: 260,
    attributed_new_users: 260,
    cpi_cny: 1.0,
    d1_retained_users: 52,
    d1_retention_rate: 0.2,
    d1_revenue_cny: 100,
    d7_revenue_cny: 240,
    naked_d1_roas: 0.3846,
    naked_d7_roas: 0.9231,
    blended_d7_roas_with_incentive: 1.3846,
    days_with_spend: 3,
    hours_live: 52,
    recent_ctr: 0.03,
    early_ctr: 0.03,
    health_tag: 'healthy',
    ...overrides,
  };
}

test('buildAiCampaignDraftSpec blocks >¥300 cash budget when oCPX gates are not ready and always outputs Draft-Only', () => {
  const draft = buildAiCampaignDraftSpec({
    game_key: 'songjiang',
    display_name: '营救宋江',
    platform: 'tencent_ads',
    pool_type: 'test_pool',
    funding_source: 'cash',
    daily_budget_cny: 1200,
    creative_ids: ['songjiang_v10_tenpai_gamble_03'],
    d1_retention_rate: 0.056,
    est_ecpm_cny: 90,
    est_d7_ltv_cash_cny: 0.32,
    breakeven_cpi_incentive_cny: 0.48,
    ocpx_ready: false,
    ocpx_blocking_reasons: ['click_id 覆盖率 0%'],
  });

  assert.equal(draft.status, 'draft');
  assert.equal(draft.gate_blocked, true);
  assert.equal(draft.daily_budget_cny, 300);
  assert.ok(draft.safety_warnings.some((w) => w.includes('硬风控拦截')));
});

test('buildAiCampaignDraftSpec enforces pure-IAA small-step defaults (¥50 budget, ¥0.30 CPI, exclude ad networks, daytime only)', () => {
  const draft = buildAiCampaignDraftSpec({
    game_key: 'petTower',
    display_name: '灵宠消消塔',
    platform: 'ocean_engine',
    pool_type: 'test_pool',
    funding_source: 'cash',
    daily_budget_cny: 0, // triggers small-step default
    creative_ids: ['pettower_pad_v12_pure_showcase'],
    d1_retention_rate: null,
    est_ecpm_cny: null,
    est_d7_ltv_cash_cny: null,
    breakeven_cpi_incentive_cny: null,
    ocpx_ready: true,
    ocpx_blocking_reasons: [],
  });

  assert.equal(draft.daily_budget_cny, 50);
  assert.equal(draft.target_cpi_cny, 0.3);
  assert.equal(draft.recommended_max_budget_cny, 100);
  assert.equal(draft.targeting.exclude_ad_network, true);
  assert.equal(draft.targeting.daytime_only, '07:00-24:00');
  const placements = draft.targeting.placements as string[];
  assert.equal(placements.some((p) => p.includes('穿山甲') || p.includes('优量汇')), false);
});

test('validateBudgetScaleGuardrail enforces <= +30% step and >= 24h cooldown', () => {
  const now = 1_800_000_000_000;
  const tooHigh = validateBudgetScaleGuardrail({
    currentBudgetCny: 300,
    nextBudgetCny: 500,
    lastScaledAtMs: null,
    nowMs: now,
  });
  assert.equal(tooHigh.ok, false);
  if (!tooHigh.ok) assert.equal(tooHigh.maxAllowedBudgetCny, 390);

  const okStep = validateBudgetScaleGuardrail({
    currentBudgetCny: 300,
    nextBudgetCny: 375,
    lastScaledAtMs: now - 25 * 3600_000,
    nowMs: now,
  });
  assert.equal(okStep.ok, true);

  const cooldownBlocked = validateBudgetScaleGuardrail({
    currentBudgetCny: 300,
    nextBudgetCny: 360,
    lastScaledAtMs: now - 6 * 3600_000,
    nowMs: now,
  });
  assert.equal(cooldownBlocked.ok, false);

  // Lowering budget (stop-loss) is always allowed even inside cooldown
  const lowerOk = validateBudgetScaleGuardrail({
    currentBudgetCny: 300,
    nextBudgetCny: 150,
    lastScaledAtMs: now - 2 * 3600_000,
    nowMs: now,
  });
  assert.equal(lowerOk.ok, true);
});

test('evaluateCampaignForDecisions respects 24h cold-start, triggers 48h KILL, +25% SCALE, 5d fatigue, and emergency fuse', () => {
  // 1) Cold-start (<24h) must NOT kill even with bad early CPI
  const coldDecisions = evaluateCampaignForDecisions({
    campaign: makeCampaign(),
    metrics: makeMetrics({ hours_live: 14, spend_cny: 120, cpi_cny: 3.0, naked_d1_roas: 0.08 }),
  });
  assert.equal(coldDecisions.length, 0);

  // 2) Emergency burn (>40% daily budget in 1h) overrides cold-start immediately
  const emergencyDecisions = evaluateCampaignForDecisions({
    campaign: makeCampaign(),
    metrics: makeMetrics({ hours_live: 4, spend_cny: 140 }),
    hourlyBurnRatio: 0.46,
  });
  assert.equal(emergencyDecisions.length, 1);
  assert.equal(emergencyDecisions[0].decision_type, 'emergency_pause');
  assert.equal(emergencyDecisions[0].severity, 'p0');

  // 3) 48h KILL rule when CPI > 1.35x target
  const killDecisions = evaluateCampaignForDecisions({
    campaign: makeCampaign({ target_cpi_cny: 1.0, target_d1_roas: 0.35 }),
    metrics: makeMetrics({ hours_live: 50, spend_cny: 200, cpi_cny: 1.65, naked_d1_roas: 0.19 }),
  });
  assert.equal(killDecisions.length, 1);
  assert.equal(killDecisions[0].decision_type, 'kill');

  // 4) 48h SCALE rule (+25%) + 5-day creative fatigue simultaneously
  const scaleAndFatigue = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 400, target_cpi_cny: 1.0, target_d1_roas: 0.35 }),
    metrics: makeMetrics({
      hours_live: 125,
      days_with_spend: 5,
      spend_cny: 500,
      cpi_cny: 0.85,
      naked_d1_roas: 0.44,
      early_ctr: 0.04,
      recent_ctr: 0.024, // -40% drop
    }),
  });
  const types = scaleAndFatigue.map((d) => d.decision_type).sort();
  assert.deepEqual(types, ['refresh_creative', 'scale_budget']);
  const scaleCard = scaleAndFatigue.find((d) => d.decision_type === 'scale_budget');
  assert.equal(scaleCard?.proposed_action.next_budget_cny, 500);
});

test('computeUaDualLedgerSummary separates total-spend ROAS from real cash-spend ROAS without fabricated multipliers', () => {
  const sum = computeUaDualLedgerSummary({
    windowDays: 14,
    metrics: [
      {
        platform: 'tencent_ads',
        spend_cny: 1000,
        cash_spend_cny: 400,
        incentive_spend_cny: 600,
        impressions: 100000,
        clicks: 3000,
        attributed_new_users: 1000,
        d1_revenue_cny: 400,
        d7_revenue_cny: 800,
      },
    ],
    accounts: [],
    campaigns: [],
    decisions: [],
  });
  assert.equal(sum.avg_cpi_cny, 1.0);
  assert.equal(sum.naked_cash_d7_roas, 0.8); // 800 / 1000 total spend
  assert.equal(sum.blended_d7_roas_with_incentive, 2.0); // 800 / 400 real cash spend (after ¥600 incentive subsidy)
});

test('parseAdPlatformCsv parses Chinese Tencent Ads and OceanEngine CSV exports with quoted numbers', () => {
  const csv = [
    '\uFEFF日期,广告计划名称,创意ID,总消耗,广告金消耗,曝光量,点击量,小游戏注册,首日变现金额,7日变现金额',
    '2026-12-15,灵宠消消塔_巨量_测款池,pettower_v11_boss_hook_01,"1,250.50",300,82000,2460,850,420.5,910.2',
    '2026/12/16,营救宋江_腾讯_测款池,songjiang_v10_tenpai_gamble_03,280,280,19000,610,320,115,240',
  ].join('\n');
  const parsed = parseAdPlatformCsv(csv);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].metric_date, '2026-12-15');
  assert.equal(parsed.rows[0].spend_cny, 1250.5);
  assert.equal(parsed.rows[0].cash_spend_cny, 950.5);
  assert.equal(parsed.rows[0].incentive_spend_cny, 300);
  assert.equal(parsed.rows[0].creative_id, 'pettower_v11_boss_hook_01');
  assert.equal(parsed.rows[1].metric_date, '2026-12-16');
  assert.equal(parsed.rows[1].cash_spend_cny, 0);
});

test('validateCampaignFinancialGuardrails enforces system budget ceiling, oCPX cash <= ¥300 gate, and live launch prerequisites', () => {
  const overCeiling = validateCampaignFinancialGuardrails({
    stage: 'create_draft',
    dailyBudgetCny: MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY + 100,
    fundingSource: 'incentive_credit',
    ocpxReady: true,
  });
  assert.equal(overCeiling.ok, false);

  const cashBlockedNoOcpx = validateCampaignFinancialGuardrails({
    stage: 'create_draft',
    dailyBudgetCny: 500,
    fundingSource: 'cash',
    ocpxReady: false,
    ocpxBlockingSummary: 'click_id 覆盖率不足',
  });
  assert.equal(cashBlockedNoOcpx.ok, false);

  const incentiveAllowedNoOcpx = validateCampaignFinancialGuardrails({
    stage: 'create_draft',
    dailyBudgetCny: 500,
    fundingSource: 'incentive_credit',
    ocpxReady: false,
  });
  assert.equal(incentiveAllowedNoOcpx.ok, true);

  const orphanLaunchBlocked = validateCampaignFinancialGuardrails({
    stage: 'approve_launch',
    dailyBudgetCny: 200,
    fundingSource: 'cash',
    ocpxReady: true,
    accountId: null,
  });
  assert.equal(orphanLaunchBlocked.ok, false);

  const lowBalanceLiveBlocked = validateCampaignFinancialGuardrails({
    stage: 'approve_launch',
    dailyBudgetCny: 200,
    fundingSource: 'cash',
    ocpxReady: true,
    accountId: 1,
    accountStatus: 'connected',
    accountTotalBalanceCny: 12,
    remoteWriteEnabled: true,
  });
  assert.equal(lowBalanceLiveBlocked.ok, false);
});

test('allocateCohortProportionally strictly conserves integer users and revenue cents without GREATEST inflation', () => {
  const parts = allocateCohortProportionally([100, 100, 100], {
    newUsers: 101,
    d1Retained: 31,
    d1Rev: 10,
    d7Rev: 25.01,
  });
  assert.equal(parts.length, 3);
  assert.equal(parts.reduce((s, p) => s + p.newUsers, 0), 101);
  assert.equal(parts.reduce((s, p) => s + p.d1Retained, 0), 31);
  assert.equal(Math.round(parts.reduce((s, p) => s + p.d1Rev, 0) * 100), 1000);
  assert.equal(Math.round(parts.reduce((s, p) => s + p.d7Rev, 0) * 100), 2501);
  for (const p of parts) {
    assert.ok(p.d1Retained <= p.newUsers);
  }
});

test('evaluateCampaignForDecisions blocks scale_budget on tiny sample (<20 users), null ROAS, or exhausted account cap', () => {
  const tinySample = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 300, target_cpi_cny: 1.0, target_d1_roas: 0.35 }),
    metrics: makeMetrics({ hours_live: 60, spend_cny: 100, attributed_new_users: 5, cpi_cny: 0.8, naked_d1_roas: 0.5 }),
  });
  assert.equal(tinySample.some((d) => d.decision_type === 'scale_budget'), false);

  const nullRoas = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 300, target_cpi_cny: 1.0, target_d1_roas: 0.35 }),
    metrics: makeMetrics({ hours_live: 60, spend_cny: 200, attributed_new_users: 100, cpi_cny: 0.8, naked_d1_roas: null }),
  });
  assert.equal(nullRoas.some((d) => d.decision_type === 'scale_budget'), false);

  const capExhausted = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 300, target_cpi_cny: 1.0, target_d1_roas: 0.35 }),
    metrics: makeMetrics({ hours_live: 60, spend_cny: 260, attributed_new_users: 260, cpi_cny: 0.8, naked_d1_roas: 0.5 }),
    accountDailyCapCny: 500,
    otherActiveBudgetsSumCny: 200,
  });
  assert.equal(capExhausted.some((d) => d.decision_type === 'scale_budget'), false);
});

test('evaluateCampaignForDecisions triggers P0 emergency_pause on zero-conversion bleed even during 0-24h cold start', () => {
  const zeroBleed = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 50 }),
    metrics: makeMetrics({ hours_live: 5, spend_cny: 32, platform_conversions: 0, attributed_new_users: 0 }),
  });
  assert.equal(zeroBleed.length, 1);
  assert.equal(zeroBleed[0].decision_type, 'emergency_pause');
  assert.equal(zeroBleed[0].severity, 'p0');

  const safeEarly = evaluateCampaignForDecisions({
    campaign: makeCampaign({ daily_budget_cny: 50 }),
    metrics: makeMetrics({ hours_live: 5, spend_cny: 20, platform_conversions: 0, attributed_new_users: 0 }),
  });
  assert.equal(safeEarly.length, 0);
});

test('evaluateCampaignForDecisions enforces P0 IAA hard fuses during 0-24h cold start (80% cap buffer, CPM>100, CTR>25%, CPA runaway, low-ROI bleed)', () => {
  // 1) 80% daily budget buffer fuse catches OceanEngine UBMax before ¥100 cap is breached (even when report lags at ¥0!)
  const preCapBuffer = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'ocean_engine', daily_budget_cny: 100, target_cpi_cny: 0.4 }),
    metrics: makeMetrics({ hours_live: 1.5, spend_cny: 0, impressions: 0, clicks: 0, ctr: null, platform_conversions: 0 }),
    realtimeAccountSpendCny: 82,
  });
  assert.equal(preCapBuffer.length, 1);
  assert.equal(preCapBuffer[0].decision_type, 'emergency_pause');
  assert.equal(preCapBuffer[0].severity, 'p0');
  assert.match(preCapBuffer[0].title, /日预算防超播熔断/);

  // 2) Runaway CPM > ¥100 kills ¥446 OceanEngine / ¥753 Tencent cold-start bleed at ¥16
  const runawayCpm = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'ocean_engine', daily_budget_cny: 100, target_cpi_cny: 0.5 }),
    metrics: makeMetrics({
      hours_live: 1,
      spend_cny: 18,
      impressions: 40, // CPM = ¥450
      clicks: 8,
      ctr: 0.2,
      platform_conversions: 15,
      naked_d1_roas: 0.02,
    }),
  });
  assert.equal(runawayCpm.length, 1);
  assert.equal(runawayCpm[0].decision_type, 'emergency_pause');
  assert.match(runawayCpm[0].title, /天价CPM熔断/);

  // 3) Ad-network misclick CTR > 25% kills 67.7% Pangle / 38.1% YLH traffic at ¥12
  const misclickCtr = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'tencent_ads', daily_budget_cny: 100, target_cpi_cny: 0.3 }),
    metrics: makeMetrics({
      hours_live: 1,
      spend_cny: 12,
      impressions: 200, // CPM = ¥60 (normal)
      clicks: 76,
      ctr: 0.38, // > 25% misclick!
      platform_conversions: 40,
      naked_d1_roas: 0.05,
    }),
  });
  assert.equal(misclickCtr.length, 1);
  assert.equal(misclickCtr[0].decision_type, 'emergency_pause');
  assert.match(misclickCtr[0].title, /联盟误触流熔断/);

  // 4) Runaway CPA > max(1.5, 2.5*target) kills ¥2.18/user bleed at ¥22
  const runawayCpa = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'tencent_ads', daily_budget_cny: 100, target_cpi_cny: 0.3 }),
    metrics: makeMetrics({
      hours_live: 2,
      spend_cny: 22,
      impressions: 400, // CPM = ¥55
      clicks: 16,
      ctr: 0.04,
      platform_conversions: 10, // CPA = ¥2.20 > ¥1.50
      naked_d1_roas: 0.01,
    }),
  });
  assert.equal(runawayCpa.length, 1);
  assert.equal(runawayCpa[0].decision_type, 'emergency_pause');
  assert.match(runawayCpa[0].title, /超成本CPA熔断/);

  // 5) Low-ROI bleed (<10% ROAS after ¥50 on ¥100 budget) stops without waiting 48h
  const lowRoasBleed = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'tencent_ads', daily_budget_cny: 100, target_cpi_cny: 0.5 }),
    metrics: makeMetrics({
      hours_live: 4,
      spend_cny: 52,
      impressions: 1200, // CPM = ¥43
      clicks: 120,
      ctr: 0.1,
      platform_conversions: 90, // CPA = ¥0.58
      naked_d1_roas: 0.04, // 4% < 10%
    }),
  });
  assert.equal(lowRoasBleed.length, 1);
  assert.equal(lowRoasBleed[0].decision_type, 'emergency_pause');
  assert.match(lowRoasBleed[0].title, /低ROI血亏急刹/);

  // 6) Healthy IAA feed traffic during cold start must NOT be false-killed
  const healthyFeed = evaluateCampaignForDecisions({
    campaign: makeCampaign({ platform: 'ocean_engine', daily_budget_cny: 100, target_cpi_cny: 0.4 }),
    metrics: makeMetrics({
      hours_live: 3,
      spend_cny: 35,
      impressions: 1400, // CPM = ¥25
      clicks: 42,
      ctr: 0.03,
      platform_conversions: 100, // CPA = ¥0.35
      naked_d1_roas: 0.28,
    }),
    todaySpendCny: 35,
    realtimeAccountSpendCny: 35,
  });
  assert.equal(healthyFeed.length, 0);
});
