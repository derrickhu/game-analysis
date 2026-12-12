import assert from 'node:assert/strict';
import test from 'node:test';
import type { ReleaseAutomationJobRecord, ReleaseRunnerStatusSummary, WechatMpSessionSnapshot } from '../../shared/game-release';
import { existingIntent, verifiedReceipt, wechatCapabilities } from '../wechat-capabilities';
import { auditState, isWechatReportRetry } from '../wechat-release-policy';

const now = 1_800_000_000_000;
const game = { gameKey: 'example', wechatAppId: 'wx-example' };
const host = { runner_id: 'test', online: true, platforms: ['wechat'], version: '2.0.0' };
const runner = { wechat_online: true, runners: [host] } as ReleaseRunnerStatusSummary;
const snapshot = {
  game_key: game.gameKey, runner_id: 'test', session_alive: true, last_alive_at: now,
  audit_version: '1.1.0', audit_status_label: '审核通过', online_version: '1.0.0',
  helper_runner_id: 'test', helper_checked_at: now,
} as WechatMpSessionSnapshot;
const job = {
  id: 11, version: '1.1.0', release_id: 8, action: 'publish_full', status: 'awaiting_scan', options: { build_id: 'sample' },
} as ReleaseAutomationJobRecord;

test('心跳、开发版与审核三者分离；跨游戏与过期观测无效', () => {
  assert.equal(wechatCapabilities(game, runner, null, now).draft.state, 'verify');
  assert.equal(wechatCapabilities(game, runner, { ...snapshot, game_key: 'other' }, now).draft.state, 'verify');
  // 稳态 MP 轻保活 15 分钟周期内仍为有效核验，不误报待核实
  const withinIdlePoll = wechatCapabilities(game, runner, { ...snapshot, last_alive_at: now - 15 * 60_000 }, now);
  assert.equal(withinIdlePoll.audit.state, 'available');
  assert.equal(withinIdlePoll.publish.state, 'confirm');
  // 超过 20 分钟窗口后才判 MP 过期，而未过期的 helper 仍保持 draft 可查
  const helper = wechatCapabilities(game, runner, { ...snapshot, last_alive_at: now - 20 * 60_000 - 1000 }, now);
  assert.equal(helper.draft.state, 'available');
  assert.equal(helper.publish.state, 'verify');
  assert.equal(helper.audit.state, 'verify');
  assert.equal(helper.submit.state, 'verify');
  assert.equal(wechatCapabilities(game, runner, snapshot, now).publish.state, 'confirm');
  assert.equal(wechatCapabilities(game, runner, snapshot, now + 21 * 60000).draft.state, 'verify');
});

test('无 AppID、离线、旧执行器不得显示发布可用', () => {
  assert.equal(wechatCapabilities({ gameKey: 'other' }, runner, snapshot, now).publish.state, 'unsupported');
  assert.equal(wechatCapabilities(game, { ...runner, wechat_online: false }, snapshot, now).publish.state, 'offline');
  assert.equal(wechatCapabilities(game, { ...runner, runners: [] }, snapshot, now).publish.state, 'offline');
});

test('刷新不替换写任务；相同请求复用，冲突与待核实阻断', () => {
  const read = { ...job, action: 'sync_status' as const };
  assert.equal(existingIntent([job], read), undefined);
  assert.equal(existingIntent([read], job), undefined);
  assert.equal(existingIntent([read, job], { ...job })?.id, job.id);
  assert.throws(() => existingIntent([{ ...job, status: 'needs_review' }], { ...job, action: 'rollback' }));
  assert.throws(() => existingIntent([job], { ...job, options: { build_id: 'changed' } }));
  assert.equal(existingIntent([read], { ...read, options: { force_mp_login: true } }), undefined);
});

test('回执必须同时匹配来源、动作及精确版本；灰度与空响应不算全量', () => {
  const online = { session_alive: true, online_version: job.version };
  assert.equal(verifiedReceipt(job, online), true);
  for (const snap of [null, {}, { ...online, gray_percent: 50 }, { ...online, audit_version: '1.1.1' },
    { ...online, online_version: '1.1.01' }, { ...online, session_alive: undefined }]) {
    assert.equal(verifiedReceipt(job, snap), false);
  }
  const submit = { ...job, action: 'submit_audit' as const };
  assert.equal(verifiedReceipt(submit, { audit_version: job.version }), false);
  assert.equal(verifiedReceipt(submit, { sync_source: 'wx_helper', audit_version: job.version }), true);
  assert.equal(verifiedReceipt({ ...job, action: 'undo_audit' }, { session_alive: true }), false);
  assert.equal(auditState('审核未通过'), 'rejected');
  assert.equal(auditState('未确认通过'), null);
});

test('旧客户端重报必须同时匹配提交、带内容哈希的资源与包体', () => {
  const data = { git_commit: '123abcd', package_size_kb: 2123, cdn_data_url: `https://example.org/${'a'.repeat(32)}.bin` };
  const old = { ...data, id: 1, build_id: 'legacy:1' } as Parameters<typeof isWechatReportRetry>[0];
  assert.equal(isWechatReportRetry(old, data), true);
  assert.equal(isWechatReportRetry(old, { ...data, package_size_kb: 2124 }), false);
  assert.equal(isWechatReportRetry({ ...old, cdn_data_url: '' }, { ...data, cdn_data_url: '' }), false);
});
