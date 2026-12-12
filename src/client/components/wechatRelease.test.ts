import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeWxJob, cancelJobBody, canCheckWx, canPublishTarget, canRequest, canSubmitTarget, isPolling,
  isWxApproved, showJob, wxJobText, wxManualRegistration,
  type ReleaseJob, type WxCapability,
} from './wechatRelease';

const cap = (state: WxCapability['state']): WxCapability => ({
  state, label: state, checked_at: null, reason: '',
});
const approved = { id: 1, platform: 'wechat', stage: 'audit_approved', version: '1.2.3' } as const;
const audit = { audit_id: 'audit', status: 0, status_label: '已过审', audit_version: approved.version, reason: '' };
const live = { online_version: '1.2.2', audit_status: audit };

test('未返回能力时不能查询或写入，开发版可查不代表可提审或发布', () => {
  assert.equal(canRequest(undefined), false);
  assert.equal(canCheckWx(undefined), false);
  const caps = { draft: cap('available'), audit: cap('unsupported'), submit: cap('offline'), publish: cap('offline') };
  assert.equal(canCheckWx(caps), true);
  assert.equal(canRequest(caps.audit), false);
  assert.equal(canRequest(caps.submit), false);
  assert.equal(canPublishTarget(approved, approved, live, caps.publish), false);
  assert.equal(canCheckWx({ ...caps, draft: cap('offline') }), false);
});

test('验收并提审须明确确认；已验收必须有通过记录；旧版本不可提审', () => {
  const trial = { ...approved, stage: 'trial_uploaded', qa_status: 'pending' } as const;
  const verified = { ...trial, stage: 'trial_verified' } as const;
  assert.equal(canSubmitTarget(trial, 1, cap('available'), false), false);
  assert.equal(canSubmitTarget(trial, 1, cap('verify'), true), true);
  assert.equal(canSubmitTarget(trial, 2, cap('available'), true), false);
  assert.equal(canSubmitTarget(verified, 1, cap('available'), true), false);
  assert.equal(canSubmitTarget({ ...verified, qa_status: 'approved' }, 1, cap('available'), false), true);
  assert.equal(canSubmitTarget({ ...trial, stage: 'audit_submitted' }, 1, cap('available'), true), false);
});

test('发布校验目标版本、当前最新记录、过审信息与独立的发布能力', () => {
  assert.equal(canPublishTarget(approved, approved, live, cap('confirm')), true);
  assert.equal(canPublishTarget(approved, approved, live, undefined), false);
  assert.equal(canPublishTarget(approved, { ...approved, id: 2 }, live, cap('available')), false);
  assert.equal(canPublishTarget(approved, { ...approved, version: '1.2.30' }, live, cap('available')), false);
  for (const stage of ['trial_verified', 'audit_submitted', 'released', 'rejected'] as const) {
    assert.equal(isWxApproved({ ...approved, stage }, live), false);
  }
  for (const audit_version of [undefined, '1.2.30', '1.2.2']) {
    assert.equal(isWxApproved(approved, { ...live, audit_status: { ...audit, audit_version } }), false);
  }
  assert.equal(isWxApproved(approved, { ...live, audit_status: { ...audit, status: 2 } }), false);
  assert.equal(isWxApproved(approved, { ...live, online_version: approved.version }), false);
  assert.equal(isWxApproved({ ...approved, platform: 'douyin' }, live), false);
});

test('人工登记独立于实际发布，绝不携带强更或公告设置', () => {
  assert.deepEqual(wxManualRegistration(), {
    mode: 'full', confirm_wx_released: true, sync_runtime_control: false, actor: '胡毅', source: 'web',
  });
});

function job(id: number, action: ReleaseJob['action'], status: ReleaseJob['status']) {
  return { id, action, status, game_key: 'a', platform: 'wechat' } as ReleaseJob;
}

test('详情恢复同游戏微信写任务，待核实优先于执行中，忽略终态与其他平台', () => {
  const sync = job(4, 'sync_status', 'running');
  const write = job(3, 'submit_audit', 'awaiting_scan');
  const review = job(2, 'publish_full', 'needs_review');
  assert.equal(activeWxJob([sync, write, review], 'a'), review);
  assert.equal(activeWxJob([sync, write], 'a'), write);
  assert.equal(activeWxJob([sync, { ...review, platform: 'douyin' }, job(1, 'rollback', 'succeeded')], 'a'), sync);
  assert.equal(activeWxJob([review], 'b'), undefined);
  assert.equal(activeWxJob([], 'a'), undefined);
});

test('刷新回包不抢占写任务，待核实停止轮询且不能被旧响应复活', () => {
  const write = job(1, 'publish_gray', 'running');
  const review = job(1, 'publish_gray', 'needs_review');
  const sync = job(2, 'sync_feedback', 'pending');
  assert.equal(showJob(write, sync), write);
  assert.equal(showJob(review, sync), review);
  assert.equal(showJob(sync, review), review);
  assert.equal(showJob(review, write), review);
  assert.equal(isPolling(review), false);
  assert.equal(isPolling(write), true);
});

test('待核实任务必须二次确认未执行才能解除，普通取消不携带该声明', () => {
  const review = job(2, 'submit_audit', 'needs_review');
  assert.throws(() => cancelJobBody(review, false), /确实未执行/);
  assert.equal(cancelJobBody(review, true).confirm_not_executed, true);
  assert.equal(cancelJobBody(job(3, 'submit_audit', 'pending'), false).confirm_not_executed, undefined);
  assert.throws(() => cancelJobBody(job(4, 'submit_audit', 'succeeded'), true), /已结束/);
});

test('保留具体核验原因，不展示旧通道维护指引', () => {
  assert.equal(wxJobText('审核版本不匹配', '请核对'), '审核版本不匹配');
  assert.equal(wxJobText('请重新登录', '请核对'), '请核对');
  assert.equal(wxJobText('请授权第三方平台', '请核对'), '请核对');
});
