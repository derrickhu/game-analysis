import assert from 'node:assert/strict';
import test from 'node:test';

import type { PublishingPortfolioResponse, StudioAutopilotBriefResponse } from '../publishing';
import type { PiecePerfSummary } from '../publishing-content-analytics';
import {
  buildPublishingNextSteps,
  evaluateContentUaSuitability,
  evaluatePaidUaReadiness,
  pickDefaultTrendView,
} from '../publishing-executive-summary';

function makePortfolio(overrides: Partial<PublishingPortfolioResponse['summary']> = {}): PublishingPortfolioResponse {
  return {
    ok: true,
    from_date: '2026-12-07',
    to_date: '2026-12-13',
    window_days: 7,
    generated_at: Date.now(),
    summary: {
      total_games: 15,
      active_games: 6,
      total_new_users: 420,
      prev_total_new_users: 350,
      new_users_delta_pct: 0.2,
      avg_daily_new: 60,
      total_active_users: 1200,
      weighted_d1_retention: 0.28,
      total_share_cnt: 80,
      wechat_revenue_cny: 180,
      douyin_revenue_cny: 20,
      real_revenue_cny: 200,
      estimated_revenue_cny: 210,
      total_revenue_cny: 200,
      avg_rev_per_100_new_cny: 47.6,
      total_cost_cny: 0,
      paid_ad_spend_cny: 0,
      ledger_cost_cny: 0,
      blended_roas: null,
      blended_roas_with_incentive: null,
      cps_enabled_games: 10,
      cps_active_games: 4,
      cps_new_users: 65,
      cps_revenue_cny: 45,
      cps_sv_plays: 0,
      official_account_alive: true,
      official_fans_count: 30,
      official_feeds_count: 15,
      official_video_plays: 1800,
      pending_video_reviews: 12,
      active_matrix_rules: 8,
      scale_now_count: 2,
      fix_monetization_count: 2,
      cold_start_count: 11,
      ...overrides,
    },
    headline: { type: 'info', title: '当前免费起量期', detail: '内容待审核' },
    executive_actions: [
      {
        level: 'success',
        tag: '主力放大',
        title: '集中曝光打爆《宋江别慌张》',
        detail: '每百新客赚 ¥47.6，值得重点推广',
        target_game_key: 'biehuang',
        target_tab: 'cps_hub',
      },
    ],
    daily_series: [],
    channel_breakdown: [],
    granular_sources: [],
    realtime_pulse: {
      last_event_ts: Date.now(),
      last_attr_ts: Date.now(),
      today_date: '2026-12-13',
      yesterday_date: '2026-12-12',
      current_hour_cst: 12,
      today_new_users: 35,
      yesterday_same_hour_new_users: 28,
      yesterday_full_new_users: 65,
      today_active_users: 210,
      yesterday_active_users: 420,
      today_wx_search_users: 14,
      yesterday_wx_search_users: 19,
      today_creator_or_code_users: 4,
      yesterday_creator_or_code_users: 6,
      today_estimated_rev_cny: 22.5,
      yesterday_real_rev_cny: 34.2,
      missing_scene_users_48h: 5,
      total_users_48h: 100,
      scene_coverage_48h: 0.95,
      hourly_series: [],
      game_pulse_48h: [],
      recent_posts_48h: [],
    },
    games: [],
  };
}

function makeBrief(ready: boolean): StudioAutopilotBriefResponse {
  return {
    ok: true,
    date_key: '2026-12-13',
    generated_at: Date.now(),
    trigger: 'cached',
    cron_expression: '0 9 * * *',
    webhook_configured: false,
    webhook_sent: false,
    webhook_error: '',
    card: null,
    gene_evolution: { evaluated: 5, promoted_winning: 1, flagged_fatiguing: 0, actions: [] },
    ocpx_drafts: [
      {
        game_key: 'biehuang',
        display_name: '宋江别慌张',
        ready_for_live: ready,
        passed_gate_count: ready ? 3 : 2,
        total_gate_count: 3,
        blocking_reasons: ready ? [] : ['click_id 覆盖率不足 90%'],
        checks: [],
        sample_new_users_7d: 120,
        d1_retention_rate: 0.31,
        avg_ad_per_user_7d: 4.5,
        est_ecpm_cny: 42,
        est_d1_ltv_cny: 0.25,
        est_d7_ltv_cash_cny: 0.85,
        est_d7_ltv_with_incentive_cny: 1.15,
        daily_test_budget_cny: 300,
        recommended_test_days: 2,
        breakeven_cpi_cash_cny: 0.85,
        breakeven_cpi_incentive_cny: 1.15,
        stop_loss_48h_rule: '48h ROAS < 50% 立即止损',
        draft_mode: 'draft_only',
        verdict: ready ? 'ready_draft_only' : 'blocked_by_gates',
      },
    ],
    cannibalization_alerts: [],
    recent_cards: [],
  };
}

test('pickDefaultTrendView selects hourly for <=2d windows and daily for >=7d windows', () => {
  assert.equal(pickDefaultTrendView(1), 'hourly');
  assert.equal(pickDefaultTrendView(2), 'hourly');
  assert.equal(pickDefaultTrendView(7), 'daily');
  assert.equal(pickDefaultTrendView(30), 'daily');
});

test('evaluatePaidUaReadiness gives clear traffic-light verdicts across free, ready-to-test, scaling, and stop-loss states', () => {
  const blocked = evaluatePaidUaReadiness(makePortfolio(), makeBrief(false));
  assert.equal(blocked.status, 'free_cold_start');
  assert.match(blocked.detail, /click_id 覆盖率不足 90%/);

  const ready = evaluatePaidUaReadiness(makePortfolio(), makeBrief(true));
  assert.equal(ready.status, 'ready_to_test');
  assert.equal(ready.readyGamesCount, 1);
  assert.equal(ready.bestBreakevenCpi, 1.15);

  const scaling = evaluatePaidUaReadiness(
    makePortfolio({ total_cost_cny: 600, paid_ad_spend_cny: 600, blended_roas: 0.9, blended_roas_with_incentive: 1.22 }),
    makeBrief(true),
  );
  assert.equal(scaling.status, 'scaling');

  const stopLoss = evaluatePaidUaReadiness(
    makePortfolio({ total_cost_cny: 600, paid_ad_spend_cny: 600, blended_roas: 0.35, blended_roas_with_incentive: 0.47 }),
    makeBrief(true),
  );
  assert.equal(stopLoss.status, 'stop_loss');
});

test('buildPublishingNextSteps returns at most 3 non-duplicated actionable cards pointing to exact pillars', () => {
  const steps = buildPublishingNextSteps(makePortfolio(), makeBrief(true));
  assert.equal(steps.length, 3);
  assert.equal(steps[0].targetPillar, 'content');
  assert.equal(steps[1].targetPillar, 'acquisition');
  assert.ok(steps[0].ctaLabel.length > 0 && steps[1].ctaLabel.length > 0);
});

test('evaluateContentUaSuitability flags winning/S-tier organic content as UA-ready', () => {
  const winning = evaluateContentUaSuitability(undefined, 'winning');
  assert.equal(winning.level, 'ua_ready');
  assert.equal(winning.recommended, true);

  const sTier = evaluateContentUaSuitability(
    {
      tracked_count: 2,
      tier: 'S',
      total_plays: 1200,
      engagement_rate: 0.05,
      total_attributed_users: 4,
    } as PiecePerfSummary,
    'fresh',
  );
  assert.equal(sTier.level, 'ua_ready');

  const testing = evaluateContentUaSuitability(undefined, 'fresh');
  assert.equal(testing.level, 'testing');
  assert.equal(testing.recommended, false);
});
