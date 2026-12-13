import assert from 'node:assert/strict';
import test from 'node:test';
import {
  exactWxVersion,
  selectWxAuditDraft,
  syncAllStudioGamesViaHelper,
  wxAuditReceipt,
  wxHelperAuditFailureMessage,
  wxHelperFailureSnapshot,
  wxHelperVersionResult,
  wxWriteProgress,
} from '../wx-helper-registry.mjs';

// 不导入 runner，不启动 CLI。不调用会话/登录/提审函数，批处理只用内存桩。
const game = { gameKey: 'biehuang', displayName: '测试游戏' };
const draft = (user_version, version_key = user_version) => ({ user_version, version_key });
const response = (data) => ({ ok: true, data: { success: true, ...data } });
const dev = (...list) => response({ list });
const src = { sync_source: 'wx_helper', session_alive: false };
const target = '1.2.3';
const before = { session_alive: true, audit_version: target, online_version: '1.2.2' };
const online = { session_alive: true, online_version: target };
const progress = (action, after, options = {}, prev = before) =>
  wxWriteProgress({ action, version: `v${target}`, options }, prev, after);

test('助手查询：进程成功不等于业务成功，空列表、错误码和无效行均不得覆盖快照', () => {
  const list = [draft(target)];
  for (const res of [
    null, {}, { ok: false, data: { success: true, list } }, { ok: true, data: { list } },
    response({ success: false, list }), response({ success: 'false', list }), response({ errcode: 1, list }),
    response({ skipped: true, list }), response({ ret: -1, list }), response({ list: {} }),
    dev(), dev(null), dev({}), dev(draft(' ')), dev(draft('v')), dev(draft(target), draft('1.2.3 / 1.2.4')),
  ]) {
    const result = wxHelperVersionResult(res, game);
    assert.equal(result.ok, false);
    assert.equal(result.live_snapshot, undefined);
    assert.equal(selectWxAuditDraft(res, target).matched, undefined);
    assert.deepEqual(wxHelperFailureSnapshot(result), { ...src, error: result.error });
  }
});

test('官方仅 list 格式限开发版查询，须含有效时间和标识，写回执仍要求明确成功', () => {
  const data = { list: [{ ...draft(target), submit_time: 1700000000 }] };
  const res = { ok: true, data };
  assert.equal(wxHelperVersionResult(res, game).live_snapshot.exp_version, target);
  assert.equal(selectWxAuditDraft(res, target).target, target);
  assert.equal(wxAuditReceipt(res, target).needs_review, true);
  for (const bad of [{ ...data, success: false }, { ...data, errcode: 1 }, { ...data, error: 'invalid' },
    { list: [{ ...draft(target), submit_time: 0 }] }, { list: [{ ...draft(target, ' '), submit_time: 1 }] }]) {
    assert.equal(wxHelperVersionResult({ ok: true, data: bad }, game).ok, false);
  }
});

test('自动巡检不向经分上报训练项目', async () => {
  const games = [];
  await syncAllStudioGamesViaHelper({ syncGame(key) { games.push(key); return null; }, onGameFailed: () => ({ ok: true }) });
  assert.ok(games.includes('hotpot'));
  assert.equal(games.includes('train'), false);
});

test('助手快照标明来源，不点亮 MP；版本按数值、正式版、上传时间排序', () => {
  const res = wxHelperVersionResult(dev(
    draft('1.9.9'), draft('1.10.0-rc.1'), { ...draft('1.10.0'), upload_time: 1 },
    { ...draft('v1.10.0'), upload_time: 2, desc: '最新' },
  ), game);
  assert.equal(res.ok, true);
  assert.equal(res.live_snapshot.exp_version, '1.10.0');
  assert.equal(res.live_snapshot.draft_versions[0].desc, '最新');
  assert.equal(res.live_snapshot.sync_source, 'wx_helper');
  assert.equal(res.live_snapshot.session_alive, false);
  assert.equal(res.live_snapshot.online_version, undefined);
  assert.equal(res.live_snapshot.audit_version, undefined);
});

test('助手批处理：单游戏失败不阻塞后续，按游戏回传安全摘要，不传命令输出', async () => {
  const attempts = [];
  const failures = [];
  const result = await syncAllStudioGamesViaHelper({
    shouldAbort: () => attempts.length >= 3,
    syncGame(gameKey) {
      attempts.push(gameKey);
      if (attempts.length === 1) throw new Error('private stdout');
      if (attempts.length === 2) return { available: false, reason: 'private stderr' };
      return wxHelperVersionResult(dev(draft(target)), { ...game, gameKey });
    },
    onGameFailed(item) {
      failures.push(item);
      return { ok: true };
    },
    onGameSynced: () => ({ ok: true }),
  });
  assert.equal(result.synced, 1);
  assert.equal(result.failed, 2);
  assert.equal(result.reportFailed, 0);
  assert.deepEqual(failures.map((f) => f.gameKey), attempts.slice(0, 2));
  assert.doesNotMatch(JSON.stringify(failures), /private/);
  for (const f of failures) {
    assert.deepEqual(f.live_snapshot, { ...src, error: '微信官方助手不可用，未获取开发版本' });
  }
  assert.equal(result.results[0].gameKey, attempts[2]);
});

test('单游戏批处理只查目标；无回调、HTTP 空回执、业务拒绝与抛错都不计入库成功', async () => {
  for (const onGameSynced of [
    undefined, () => null, () => ({}), () => ({ ok: false }), () => { throw new Error('write failed'); },
    () => ({ ok: true, snapshot: { game_key: 'other' } }),
  ]) {
    const attempts = [];
    const result = await syncAllStudioGamesViaHelper({
      targetGameKey: game.gameKey,
      syncGame(key) {
        attempts.push(key);
        return wxHelperVersionResult(dev(draft(target)), game);
      },
      onGameSynced,
    });
    assert.deepEqual(attempts, [game.gameKey]);
    assert.deepEqual(result, { fetched: 1, synced: 0, failed: 1, reportFailed: 1, results: [] });
  }
});

test('精确匹配唯一目标及唯一草稿标识，缺目标不自动选择，不能前缀匹配或降级', () => {
  const chosen = draft(`v${target}`, 'one');
  const list = dev(draft('1.2.30'), chosen);
  assert.equal(selectWxAuditDraft(list, target).matched, chosen);
  assert.equal(exactWxVersion(' V1.2.3 '), target);
  for (const v of [undefined, '', '1.2', '1.2.3 release', '1.2.3-rc', ['1.2.3']]) {
    assert.ok(selectWxAuditDraft(list, v).error);
  }
  for (const res of [
    dev(draft('1.2.30')), dev(draft(target), chosen), dev(draft(target, ' ')),
    dev({ user_version: target }), dev(chosen, draft('1.2.4', 'one')),
  ]) assert.ok(selectWxAuditDraft(res, target).error);
});

test('提审回执必须有平台返回的 actual_user_version，不能回填任务目标', () => {
  const job = { action: 'submit_audit', version: target };
  for (const res of [
    null, { ok: false, error: 'timeout' }, response({}), response({ success: false }),
    response({ actual_user_version: '1.2.30' }), response({ actual_user_version: `${target}-rc` }),
    response({ actual_user_version: target, skipped: true }), response({ actual_user_version: target, errcode: -1 }),
  ]) {
    const receipt = wxAuditReceipt(res, target);
    assert.equal(receipt.needs_review, true);
    const patch = wxWriteProgress(job, null, receipt.live_snapshot, receipt);
    assert.equal(patch.status, 'needs_review');
    assert.equal(patch.live_snapshot, undefined);
    assert.equal(patch.qr_image_data_url, null);
  }
  assert.equal(wxWriteProgress(job, null, null, null).status, 'needs_review');
  const skipped = wxAuditReceipt(response({ skipped: true, success: false }), target);
  assert.equal(skipped.ok, false);
  assert.equal(skipped.needs_review, undefined);
  const ok = wxAuditReceipt(response({ actual_user_version: `v${target}` }), target);
  assert.deepEqual(ok.live_snapshot, { ...src, exp_version: target, audit_version: target });
  assert.equal(wxWriteProgress(job, null, ok.live_snapshot, ok).status, 'succeeded');
});

test('结构化失败原因精确提示登录过期/服务异常/应用不匹配，绝不透传原始 CLI stderr', () => {
  const loginExpired = { available: false, failureCode: 'login_expired', reason: 'raw stderr secret' };
  const syncSnap = wxHelperFailureSnapshot(loginExpired);
  assert.match(syncSnap.error, /登录态已过期.*18081\/onboarding/);
  assert.doesNotMatch(syncSnap.error, /secret/);

  const auditMsg = wxHelperAuditFailureMessage(loginExpired);
  assert.match(auditMsg, /登录态已过期.*18081\/onboarding.*未提审/);
  assert.doesNotMatch(auditMsg, /secret/);

  assert.match(wxHelperAuditFailureMessage({ available: false, failureCode: 'service_unavailable' }), /服务未启动或启动失败.*未提审/);
  assert.match(wxHelperAuditFailureMessage({ available: false, failureCode: 'mismatch' }), /应用与目标游戏不一致.*未提审/);
  assert.match(wxHelperAuditFailureMessage({ available: false, failureCode: 'not_found' }), /未在工作室微信游戏配置中找到.*未提审/);
  assert.equal(wxHelperAuditFailureMessage({ available: true, ok: false, error: '微信开发版 v2.40.6 不存在或匹配多条记录' }), '微信开发版 v2.40.6 不存在或匹配多条记录');
  assert.equal(wxHelperAuditFailureMessage({ available: false, reason: 'private cli trace' }), '微信官方助手不可用，未提审');
});

test('全量发布只能用目标线上版本验真，审核消失、旧版、冲突状态或超时均待核实', () => {
  for (const after of [
    null, {}, { session_alive: true }, { ...online, online_version: '1.2.30' },
    { ...online, session_alive: false }, { ...online, audit_version: target },
    { ...online, audit_status_label: '过审待发外网' }, { ...online, gray_percent: 10 },
    { ...online, error: 'timeout' }, { ...online, sync_source: 'wx_helper' },
  ]) assert.equal(progress('publish_full', after).status, 'needs_review');
  assert.equal(progress('publish_full', online, {}, { audit_version: '1.2.30' }).status, 'needs_review');
  assert.equal(progress('publish_full', online).status, 'succeeded');
});

test('灰度比例须来自同一版本的回读证据，不能从任务值推断', () => {
  const gray = { session_alive: true, gray_version: target, gray_percent: 15 };
  for (const after of [null, online, { ...gray, gray_version: '1.2.30' }, { ...gray, gray_percent: 10 }]) {
    assert.equal(progress('publish_gray', after, { gray_percent: 15 }).status, 'needs_review');
  }
  assert.equal(progress('publish_gray', gray).status, 'needs_review');
  assert.equal(progress('publish_gray', gray, { gray_percent: 15 }).status, 'succeeded');
});

test('不能将审核区缺失视为已撤审；回退必须从不同版本切到目标版本', () => {
  const cleared = { session_alive: true, audit_empty: true };
  for (const after of [null, online, { session_alive: true }, { ...cleared, audit_version: '1.2.4' }]) {
    assert.equal(progress('undo_audit', after).status, 'needs_review');
  }
  assert.equal(progress('undo_audit', cleared).status, 'succeeded');
  for (const after of [null, {}, before, { ...online, online_version: '1.2.30' }]) {
    assert.equal(progress('rollback', after).status, 'needs_review');
  }
  assert.equal(progress('rollback', online, {}, online).status, 'needs_review');
  assert.equal(progress('rollback', online, { target_version: '1.2.30' }).status, 'needs_review');
  assert.equal(progress('rollback', online, {}, { online_version: '1.2.4' }).status, 'succeeded');
});
