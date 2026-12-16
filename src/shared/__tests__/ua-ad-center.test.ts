import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiCampaignDraftSpec,
  computeUaDualLedgerSummary,
  evaluateCampaignForDecisions,
  parseAdPlatformCsv,
  validateBudgetScaleGuardrail,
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
