import test from 'node:test';
import assert from 'node:assert/strict';

import { selectUserRegistrationDayTouch } from '../metrics/attribution';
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
