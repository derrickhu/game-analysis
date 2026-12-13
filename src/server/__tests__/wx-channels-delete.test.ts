import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildListWxChannelsJobsQuery,
  isActiveWxChannelsJobStatus,
  normalizeDeletePieceTargets,
  WxChannelsError,
} from '../wx-channels-db';

test('isActiveWxChannelsJobStatus 仅拦截 running 与 awaiting_scan', () => {
  assert.equal(isActiveWxChannelsJobStatus('running'), true);
  assert.equal(isActiveWxChannelsJobStatus('awaiting_scan'), true);
  assert.equal(isActiveWxChannelsJobStatus('pending_review'), false);
  assert.equal(isActiveWxChannelsJobStatus('queued'), false);
  assert.equal(isActiveWxChannelsJobStatus('succeeded'), false);
  assert.equal(isActiveWxChannelsJobStatus('failed'), false);
  assert.equal(isActiveWxChannelsJobStatus('rejected'), false);
  assert.equal(isActiveWxChannelsJobStatus('cancelled'), false);
});

test('normalizeDeletePieceTargets 拒绝缺少 game_key 或同时缺少 creative_id 和 job_ids 的危险删除', () => {
  assert.throws(
    () => normalizeDeletePieceTargets({ gameKey: '', creativeId: 'cid_1' }),
    (err: unknown) => err instanceof WxChannelsError && err.statusCode === 400,
  );

  assert.throws(
    () => normalizeDeletePieceTargets({ gameKey: 'biehuang', creativeId: '   ', jobIds: [] }),
    (err: unknown) => err instanceof WxChannelsError && err.statusCode === 400,
  );

  assert.throws(
    () => normalizeDeletePieceTargets({ gameKey: 'biehuang', creativeId: '', jobIds: [0, -1, Number.NaN] }),
    (err: unknown) => err instanceof WxChannelsError && err.statusCode === 400,
  );
});

test('normalizeDeletePieceTargets 正确清洗、去重 jobIds 并保留 deleteCreative 默认值', () => {
  const byCreative = normalizeDeletePieceTargets({
    gameKey: 'biehuang',
    creativeId: '  bh_test_01  ',
    jobIds: [12, 12, 15, -3, 0, 1.5],
  });
  assert.equal(byCreative.gameKey, 'biehuang');
  assert.equal(byCreative.creativeId, 'bh_test_01');
  assert.deepEqual(byCreative.jobIds, [12, 15]);
  assert.equal(byCreative.deleteCreative, true);

  const byJobOnly = normalizeDeletePieceTargets({
    gameKey: 'biehuang',
    creativeId: '',
    jobIds: [99],
    deleteCreative: false,
  });
  assert.equal(byJobOnly.creativeId, '');
  assert.deepEqual(byJobOnly.jobIds, [99]);
  assert.equal(byJobOnly.deleteCreative, false);
});

test('buildListWxChannelsJobsQuery 将 publish_video 与 bind_login/sync_account 隔离查询并支持大配额', () => {
  const videoOnly = buildListWxChannelsJobsQuery({
    gameKey: 'biehuang',
    actions: ['publish_video'],
    limit: 300,
  });
  assert.match(videoOnly.sql, /action IN \(\?\)/);
  assert.match(videoOnly.sql, /\bgame_key = \?/);
  assert.doesNotMatch(videoOnly.sql, /OR action IN/);
  assert.deepEqual(videoOnly.params, ['publish_video', 'biehuang', 300]);

  const accountOnly = buildListWxChannelsJobsQuery({
    actions: ['bind_login', 'sync_account'],
    limit: 25,
  });
  assert.match(accountOnly.sql, /action IN \(\?, \?\)/);
  assert.doesNotMatch(accountOnly.sql, /game_key/);
  assert.deepEqual(accountOnly.params, ['bind_login', 'sync_account', 25]);

  const capped = buildListWxChannelsJobsQuery({ limit: 9999 });
  assert.equal(capped.params[capped.params.length - 1], 500);
});
