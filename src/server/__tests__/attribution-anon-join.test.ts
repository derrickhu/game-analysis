import test from 'node:test';
import assert from 'node:assert/strict';

import { selectUserRegistrationDayTouch, touchpointFromEvent } from '../metrics/attribution';
import type { AttributionTouchpointRow } from '../attribution-db';

function makeTouch(overrides: Partial<AttributionTouchpointRow>): AttributionTouchpointRow {
  return {
    game_key: 'hotpot',
    touch_id: 'tp_default',
    event_id: 'ev_default',
    user_key: 'anon_1',
    user_id: '',
    anonymous_id: 'anon_1',
    session_id: 'sess_1',
    event_ts: new Date('2026-12-12T10:00:00+08:00').getTime(),
    provider: 'official_pool',
    channel_group: 'official_pool',
    channel: 'wx_search',
    campaign_id: '',
    adgroup_id: '',
    creative_id: '',
    click_id: '',
    gdt_vid: '',
    launch_scene: '1106',
    match_source: 'wechat_scene',
    is_first_touch: 1,
    raw_json: '{}',
    created_at: 0,
    updated_at: 0,
    ...overrides,
  };
}

test('selectUserRegistrationDayTouch links pre-login anonymous_id touchpoint to logged-in user_id', () => {
  const preLoginTouch = makeTouch({
    touch_id: 'tp_pre_login',
    user_key: 'anon_abc',
    user_id: '',
    anonymous_id: 'anon_abc',
    launch_scene: '1106',
    channel: 'wx_search',
    event_ts: new Date('2026-12-12T10:00:01+08:00').getTime(),
  });
  const postLoginBareSession = makeTouch({
    touch_id: 'tp_post_login_bare',
    user_key: 'wx:openid_123',
    user_id: 'wx:openid_123',
    anonymous_id: 'anon_abc',
    launch_scene: '',
    match_source: 'none',
    is_first_touch: 0,
    event_ts: new Date('2026-12-12T10:00:03+08:00').getTime(),
  });

  const byUserKey = new Map<string, AttributionTouchpointRow[]>([
    ['anon_abc', [preLoginTouch]],
    ['wx:openid_123', [postLoginBareSession]],
  ]);
  const byAnonId = new Map<string, AttributionTouchpointRow[]>([
    ['anon_abc', [preLoginTouch, postLoginBareSession]],
  ]);

  const picked = selectUserRegistrationDayTouch(
    {
      user_key: 'wx:openid_123',
      anonymous_id: 'anon_abc',
      first_seen_ts: new Date('2026-12-12T10:00:03+08:00').getTime(),
    },
    byUserKey,
    byAnonId,
  );

  assert.ok(picked, 'should resolve pre-login touchpoint');
  assert.equal(picked.touch_id, 'tp_pre_login');
  assert.equal(picked.launch_scene, '1106');
  assert.equal(picked.channel, 'wx_search');
});

test('selectUserRegistrationDayTouch ignores touchpoints from other days to prevent cohort pollution', () => {
  const nextDayTouch = makeTouch({
    touch_id: 'tp_next_day',
    user_key: 'anon_xyz',
    anonymous_id: 'anon_xyz',
    launch_scene: '1047',
    event_ts: new Date('2026-12-13T09:00:00+08:00').getTime(),
  });
  const picked = selectUserRegistrationDayTouch(
    {
      user_key: 'wx:openid_xyz',
      anonymous_id: 'anon_xyz',
      first_seen_ts: new Date('2026-12-12T18:00:00+08:00').getTime(),
    },
    new Map(),
    new Map([['anon_xyz', [nextDayTouch]]]),
  );
  assert.equal(picked, undefined);
});

test('touchpointFromEvent strips my_miniprogram system noise and prioritizes official_pool scenes over system referrer', () => {
  const myMini = touchpointFromEvent({
    event_id: 'ev_mymini',
    event_name: 'attribution_touchpoint',
    event_ts: Date.now(),
    user_key: 'wx:u1',
    user_id: 'wx:u1',
    anonymous_id: 'anon_1',
    session_id: 'sess_1',
    params_json: JSON.stringify({
      provider: 'my_miniprogram',
      channel: 'my_miniprogram',
      channel_group: 'creator_content',
      launch_scene: '1089',
      match_source: 'campaign_params',
    }),
  });
  assert.ok(myMini);
  assert.equal(myMini.channel_group, 'organic_other');
  assert.equal(myMini.channel, 'wx_revisit_bar');
  assert.equal(myMini.provider, 'organic');

  const pcGameCenter = touchpointFromEvent({
    event_id: 'ev_1400',
    event_name: 'attribution_touchpoint',
    event_ts: Date.now(),
    user_key: 'wx:u2',
    user_id: 'wx:u2',
    anonymous_id: 'anon_2',
    session_id: 'sess_2',
    params_json: JSON.stringify({
      provider: 'referrer_app',
      channel: 'wx62d9035fd4fd2059',
      channel_group: 'cps_partner',
      launch_scene: '1400',
      referrer_app_id: 'wx62d9035fd4fd2059',
      match_source: 'referrer_app',
    }),
  });
  assert.ok(pcGameCenter);
  assert.equal(pcGameCenter.channel_group, 'official_pool');
  assert.equal(pcGameCenter.channel, 'wx_game_center');
  assert.equal(pcGameCenter.provider, 'official_pool');

  const searchWithRef = touchpointFromEvent({
    event_id: 'ev_1106',
    event_name: 'attribution_touchpoint',
    event_ts: Date.now(),
    user_key: 'wx:u3',
    user_id: 'wx:u3',
    anonymous_id: 'anon_3',
    session_id: 'sess_3',
    params_json: JSON.stringify({
      provider: 'referrer_app',
      channel: 'wx_internal',
      channel_group: 'cps_partner',
      launch_scene: '1106',
    }),
  });
  assert.ok(searchWithRef);
  assert.equal(searchWithRef.channel_group, 'official_pool');
  assert.equal(searchWithRef.channel, 'wx_search');

  const dySidebar = touchpointFromEvent({
    event_id: 'ev_dy_021036',
    event_name: 'attribution_touchpoint',
    event_ts: Date.now(),
    user_key: 'dy:u4',
    user_id: 'dy:u4',
    anonymous_id: 'anon_4',
    session_id: 'sess_4',
    params_json: JSON.stringify({
      provider: 'unknown',
      channel: 'unknown',
      launch_scene: '021036',
    }),
  });
  assert.ok(dySidebar);
  assert.equal(dySidebar.channel_group, 'organic_other');
  assert.equal(dySidebar.channel, 'dy_sidebar_revisit');
});
