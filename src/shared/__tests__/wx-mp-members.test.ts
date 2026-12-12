import assert from 'node:assert/strict';
import test from 'node:test';

import {
  WX_MP_FULL_AUTHORITY_MASK,
  WX_MP_ROLE_DATA_ANALYST,
  WX_MP_ROLE_DEVELOPER,
  WX_MP_ROLE_OPERATOR,
  authorityMaskToBits,
  formatAuthorityLabels,
  normalizeAuthorityMask,
  normalizeMemberWechatId,
  parseWechatAddMemberResult,
  parseWechatAuthProfileSearchResult,
  summarizeMemberJobs,
  type WxMpMemberJobRecord,
} from '../wx-mp-members';

test('normalizeMemberWechatId trims valid IDs and rejects invalid ones', () => {
  assert.equal(normalizeMemberWechatId('  wxid_abc123  '), 'wxid_abc123');
  assert.throws(() => normalizeMemberWechatId(''), /微信号/);
  assert.throws(() => normalizeMemberWechatId('ab'), /4~64/);
  assert.throws(() => normalizeMemberWechatId('bad id with space'), /空格/);
});

test('normalizeAuthorityMask and formatAuthorityLabels handle full and partial bitmasks', () => {
  assert.equal(normalizeAuthorityMask(undefined), WX_MP_FULL_AUTHORITY_MASK);
  assert.equal(
    normalizeAuthorityMask([WX_MP_ROLE_OPERATOR, WX_MP_ROLE_DEVELOPER, WX_MP_ROLE_DATA_ANALYST]),
    7,
  );
  assert.equal(normalizeAuthorityMask([WX_MP_ROLE_DEVELOPER]), 2);
  assert.deepEqual(authorityMaskToBits(7), [1, 2, 4]);
  assert.deepEqual(formatAuthorityLabels(7), ['运营者', '开发者', '数据分析者']);
  assert.deepEqual(formatAuthorityLabels(3), ['运营者', '开发者']);
});

test('parseWechatAuthProfileSearchResult maps official MP ret codes accurately', () => {
  const found = parseWechatAuthProfileSearchResult({
    ret: 0,
    openid: 'oB0xx3abc',
    nickname: '胡总',
  });
  assert.equal(found.status, 'found');
  assert.equal(found.openid, 'oB0xx3abc');
  assert.equal(found.nickname, '胡总');

  assert.equal(parseWechatAuthProfileSearchResult({ ret: 500001 }).status, 'already_member');
  assert.equal(parseWechatAuthProfileSearchResult({ ret: 5000029 }).status, 'already_admin');

  const notFound = parseWechatAuthProfileSearchResult({ ret: 5000018 });
  assert.equal(notFound.status, 'error');
  assert.match(notFound.message, /通过微信号找到我/);

  const limit50 = parseWechatAuthProfileSearchResult({ ret: 500013 });
  assert.equal(limit50.status, 'error');
  assert.match(limit50.message, /50 个/);
});

test('parseWechatAddMemberResult handles ret=0 and official rejection codes', () => {
  assert.equal(parseWechatAddMemberResult({ ret: 0 }).ok, true);
  const expired = parseWechatAddMemberResult({ ret: 504001 });
  assert.equal(expired.ok, false);
  assert.match(expired.message, /失效/);

  const risk = parseWechatAddMemberResult({ ret: 200701 });
  assert.equal(risk.ok, false);
  assert.match(risk.message, /安全风控/);
});

test('summarizeMemberJobs picks latest job per game and counts statuses cleanly', () => {
  const mkJob = (id: number, game_key: string, status: WxMpMemberJobRecord['status']): WxMpMemberJobRecord => ({
    id,
    member_id: 1,
    wechat_id: 'wx_test01',
    label: 'Boss',
    game_key,
    display_name: game_key,
    app_id: 'wx123',
    target_authority: 7,
    granted_authority: status === 'succeeded' ? 7 : 0,
    status,
    scan_phase: status === 'awaiting_scan' ? 'confirm' : '',
    runner_id: 'r1',
    step_text: '',
    scan_hint: '',
    qr_image_data_url: '',
    result_screenshot_data_url: '',
    member_nickname: '',
    member_openid: '',
    already_bound_role: '',
    error_message: '',
    created_at: id * 1000,
    updated_at: id * 1000,
    finished_at: null,
  });

  const summary = summarizeMemberJobs(
    ['biehuang', 'hotpot', 'petTower', 'songjiang'],
    [
      mkJob(1, 'biehuang', 'failed'),
      mkJob(2, 'biehuang', 'succeeded'),
      mkJob(3, 'hotpot', 'awaiting_scan'),
      mkJob(4, 'petTower', 'failed'),
    ],
  );

  assert.equal(summary.succeeded_count, 1);
  assert.equal(summary.active_count, 1);
  assert.equal(summary.awaiting_scan_count, 1);
  assert.equal(summary.failed_count, 1);
  assert.equal(summary.pending_count, 1);
  assert.equal(summary.latestByGame.get('biehuang')?.id, 2);
});
