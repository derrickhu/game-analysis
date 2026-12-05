import assert from 'node:assert/strict';

import { clampEventTimestamp } from '../src/server/jobs/ingest-events';
import {
  buildCohortLtvRows,
  normalizeAdSlotCategory,
  resolveCalibratedEcpm,
  type SlotEcpmCalibration,
} from '../src/server/metrics/ltv';
import {
  inferEnvFromRaw,
  isGmUserKey,
  isNonProdEvent,
  resolveStitchedUserKey,
} from '../src/server/identity-stitching';

// 1. Bidirectional clock clamping
{
  const now = Date.UTC(2026, 11, 5, 8, 0, 0);
  const past2009 = Date.UTC(2009, 0, 2, 0, 0, 0);
  const future2h = now + 2 * 3600_000;
  const recent2d = now - 2 * 86_400_000;

  const rPast = clampEventTimestamp(past2009, now, now);
  assert.equal(rPast.clamped, true);
  assert.equal(rPast.ts, now);

  const rFut = clampEventTimestamp(future2h, now, now);
  assert.equal(rFut.clamped, true);
  assert.equal(rFut.ts, now);

  const rOk = clampEventTimestamp(recent2d, now, now);
  assert.equal(rOk.clamped, false);
  assert.equal(rOk.ts, recent2d);
}

// 2. Per-slot real eCPM calibration (prevents ¥0.31 template dragging down ¥41.99 reward video!)
{
  assert.equal(normalizeAdSlotCategory('SLOT_ID_WEAPP_REWARD_VIDEO'), 'reward');
  assert.equal(normalizeAdSlotCategory('SLOT_ID_WEAPP_TEMPLATE'), 'template');
  assert.equal(normalizeAdSlotCategory('SLOT_ID_WEAPP_INTERSTITIAL'), 'interstitial');
  assert.equal(normalizeAdSlotCategory('rewarded'), 'reward');
  assert.equal(normalizeAdSlotCategory('custom'), 'template');

  const cal: SlotEcpmCalibration = {
    wechatByDateSlot: new Map([
      [
        '2026-12-04',
        new Map([
          ['reward', 41.99],
          ['template', 0.31],
          ['interstitial', 4.23],
        ]),
      ],
    ]),
    wechatSingleSlotFallback: new Map([['2026-12-04', 10.5]]), // blended average that used to distort everything!
    douyinIncomeByDate: new Map([['2026-12-04', 25.0]]),
  };

  const rewardEcpm = resolveCalibratedEcpm({
    gameKey: 'huahua',
    platform: 'wechat',
    dateKey: '2026-12-04',
    adType: 'rewarded',
    scene: 'revive',
    calibration: cal,
  });
  assert.equal(rewardEcpm, 41.99);

  const tplEcpm = resolveCalibratedEcpm({
    gameKey: 'huahua',
    platform: 'wechat',
    dateKey: '2026-12-04',
    adType: 'template',
    scene: 'banner_slot',
    calibration: cal,
  });
  assert.equal(tplEcpm, 0.31);

  // Douyin uses real Douyin daily income / daily ad_shows * 1000
  const dyEcpm = resolveCalibratedEcpm({
    gameKey: 'petTower',
    platform: 'douyin',
    dateKey: '2026-12-04',
    adType: 'rewarded',
    scene: 'revive',
    calibration: cal,
    douyinShowsOnDate: 500,
  });
  assert.equal(dyEcpm, 50);
}

// 3. ID stitching + env/GM isolation
{
  const anonMap = new Map([['anon_abc', 'wx:openid_123']]);
  assert.equal(resolveStitchedUserKey('', 'anon_abc', anonMap), 'wx:openid_123');
  assert.equal(resolveStitchedUserKey('wx:openid_999', 'anon_abc', anonMap), 'wx:openid_999');
  assert.equal(resolveStitchedUserKey('', 'anon_unlinked', anonMap), 'anon_unlinked');

  assert.equal(inferEnvFromRaw('', 'devtools', {}), 'devtools');
  assert.equal(inferEnvFromRaw('release', 'wechat', {}), 'release');
  assert.equal(isNonProdEvent('devtools', ''), true);
  assert.equal(isNonProdEvent('wechat', 'develop'), true);
  assert.equal(isNonProdEvent('wechat', 'release'), false);

  const gmSet = new Set(['openid_gm_1']);
  assert.equal(isGmUserKey('wx:openid_gm_1', gmSet), true);
  assert.equal(isGmUserKey('wx:openid_normal', gmSet), false);
}

// 4. Cohort LTV includes both Ad + IAP revenue
{
  const rows = buildCohortLtvRows(
    'testGame',
    [
      {
        game_key: 'testGame',
        date_key: '2026-12-01',
        user_key: 'wx:u1',
        platform: 'wechat',
        first_seen_date: '2026-12-01',
        is_new_user: 1,
        is_active: 1,
        session_cnt: 1,
        session_duration_ms: 60000,
        ad_request_cnt: 2,
        ad_show_cnt: 2,
        ad_complete_cnt: 2,
        ad_error_cnt: 0,
        ad_revenue_estimated_cny: 0.08,
        iap_revenue_cny: 6.0,
        level_start_cnt: 1,
        level_clear_cnt: 1,
        level_fail_cnt: 0,
        share_cnt: 0,
        created_at: 0,
        updated_at: 0,
      },
      {
        game_key: 'testGame',
        date_key: '2026-12-01',
        user_key: 'wx:u2',
        platform: 'wechat',
        first_seen_date: '2026-12-01',
        is_new_user: 1,
        is_active: 1,
        session_cnt: 1,
        session_duration_ms: 30000,
        ad_request_cnt: 1,
        ad_show_cnt: 1,
        ad_complete_cnt: 1,
        ad_error_cnt: 0,
        ad_revenue_estimated_cny: 0.04,
        iap_revenue_cny: 0,
        level_start_cnt: 1,
        level_clear_cnt: 0,
        level_fail_cnt: 1,
        share_cnt: 0,
        created_at: 0,
        updated_at: 0,
      },
    ],
    '2026-12-01',
    '2026-12-01',
    'wechat',
  );
  const d0 = rows.find((r) => r.age_day === 0);
  assert.ok(d0);
  assert.equal(d0.ad_revenue_estimated_cny, 0.12);
  assert.equal(d0.iap_revenue_cny, 6);
  assert.equal(d0.total_revenue_cny, 6.12);
  assert.equal(d0.ltv_cny, 3.06);
}

console.log('ALL DATA INTEGRITY TESTS PASSED (4/4 suites)');
