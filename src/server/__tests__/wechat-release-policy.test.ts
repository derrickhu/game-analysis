import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compileFunction } from 'node:vm';
import ts from 'typescript';
import * as shared from '../../shared/game-release';
import * as policy from '../wechat-release-policy';
import * as capabilities from '../wechat-capabilities';

const game = { gameKey: 'fixture', wechatAppId: 'wx-fixture', displayName: '测试' };
const now = Date.now();
const approved = {
  id: 7, game_key: game.gameKey, platform: 'wechat', version: '1.3.10', build_id: 'sha256:abcd',
  stage: 'audit_approved', wx_audit_status: 'approved', qa_status: 'approved', qa_reviewer: 'QA',
  qa_checked_at: now - 2000, qa_notes: '', created_at: now - 3000, updated_at: now - 1000,
  git_commit: 'abc123', package_size_kb: 42, cdn_data_url: '',
};
const session: shared.WechatMpSessionSnapshot = {
  game_key: game.gameKey, session_alive: true, last_alive_at: now, last_synced_at: now,
  runner_id: 'runner', account_name: '', last_error: '', audit_reject_reason: '',
  online_version: '1.3.9', audit_version: approved.version, audit_status_label: '过审待发外网',
  exp_version: approved.version, draft_versions: [{ version: approved.version }],
};
const trial = {
  ...approved, stage: 'trial_uploaded', qa_status: 'pending', qa_reviewer: '', qa_checked_at: null, wx_audit_status: '',
};

// 将服务入口编译为内存模块，注入白名单依赖。禁止加载真实 DB、平台配置和网络客户端。
const { outputText } = ts.transpileModule(readFileSync(new URL('../game-release.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
});
const loadService = compileFunction(outputText, ['exports', 'require']);

function fixture(initial: Record<string, unknown> = approved, online = true, concurrentUpload = false) {
  const record = { ...initial };
  const snapshot = { ...session };
  const writes: string[] = [];
  const logs: unknown[][] = [];
  const jobs: shared.ReleaseAutomationJobRecord[] = [];
  const base = { online_version: approved.version, history_versions: [{ app_version: 999 }], audit_status: null };
  const query = async (sql: string, args: unknown[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();
    if (q.startsWith('CREATE TABLE') || q.includes('INFORMATION_SCHEMA')) return [[{}]];
    if (concurrentUpload && q.startsWith('SELECT * FROM game_releases')) return [[]];
    if (concurrentUpload && q.startsWith('INSERT INTO game_releases')) {
      concurrentUpload = false;
      throw Object.assign(new Error('Duplicate entry'), { code: 'ER_DUP_ENTRY' });
    }
    if (q.startsWith('SELECT * FROM game_releases') || q.startsWith('SELECT version FROM game_releases')) return [[record]];
    if (q.startsWith('SELECT * FROM game_release_')) return [[]];
    if (q.startsWith('INSERT INTO game_release_logs')) logs.push(args);
    else if (q.startsWith('UPDATE game_releases SET stage = ?, qa_status = ?')) {
      [record.stage, record.qa_status, record.qa_reviewer, record.qa_notes, record.qa_checked_at, record.updated_at] = args;
    } else if (q.startsWith("UPDATE game_releases SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '', qa_status = 'approved'")) {
      record.stage = 'audit_approved';
      record.wx_audit_status = 'approved';
      record.wx_audit_reason = '';
      record.qa_status = 'approved';
      [record.qa_reviewer, record.qa_notes, record.qa_checked_at, record.updated_at] = args;
    } else if (q.startsWith("UPDATE game_releases SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '', updated_at = ?")) {
      record.stage = 'audit_approved';
      record.wx_audit_status = 'approved';
      record.wx_audit_reason = '';
      [record.updated_at] = args;
    } else if (q.startsWith('UPDATE game_releases SET wx_build_conflict')) record.wx_build_conflict = 1;
    else if (!q.startsWith('INSERT INTO game_release_controls')) assert.fail(`意外 SQL：${q}`);
    writes.push(q);
    return [{ affectedRows: 1 }];
  };
  const noop = async () => ({});
  const modules: Record<string, unknown> = {
    'node:crypto': {},
    '../shared/game-release': shared,
    '../shared/games': { ALL_GAMES: [game], getGameDescriptor: () => game, resolveCanonicalGameKey: (key: string) => key },
    './wechat-release-policy': policy,
    './wechat-capabilities': capabilities,
    './db': { getMysqlPool: async () => ({ query }) },
    './wechat-open-platform': {
      ensureWechatOpenTables: noop, invalidateWechatLiveCache: noop, getOpenPlatformStatusSummary: noop,
      fetchWechatLiveVersionSnapshot: async () => base,
    },
    './douyin-open-platform': {
      ensureDouyinOpenTables: noop, getDouyinOpenPlatformStatusSummary: noop, fetchDouyinLiveVersionSnapshot: noop,
    },
    './release-runner': {
      ensureReleaseRunnerTables: noop, getRunnerStatusSummary: noop, listAutomationJobsForGame: async () => [],
      getWechatMpSessionSnapshot: async () => snapshot, listWechatMpSessionSnapshots: async () => new Map([[game.gameKey, snapshot]]),
      isRunnerOnlineForPlatform: async () => online,
      enqueueReleaseAutomationJob: async (job: shared.ReleaseAutomationJobRecord) => { jobs.push(job); return job; },
    },
  };
  const service = {} as typeof import('../game-release');
  loadService(service, (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `未允许加载 ${name}`);
    return modules[name];
  });
  return { service, record, snapshot, writes, logs, jobs, base };
}

test('详情、概览刷新不借线上、历史或埋点信号改台账，也不污染共享缓存', async () => {
  const { service, writes, base, snapshot } = fixture(trial);
  snapshot.audit_status_label = '审核未通过';
  const detail = await service.getGameReleaseDetail(game.gameKey, { refreshWechat: true });
  const overview = await service.getReleaseOverview({ refreshWechat: true });
  assert.equal(detail.wechat_live.audit_status?.status, 1);
  assert.equal(detail.wechat_live.online_version, session.online_version);
  assert.equal(base.online_version, approved.version);
  assert.equal(detail.releases[0].qa_status, 'pending');
  assert.equal(overview.games[0].latest_release?.stage, 'trial_uploaded');
  assert.equal(overview.games[0].ready_to_release_count, 0);
  assert.deepEqual(writes, []);
});

test('人工确认外网、过审、撤回及无版本回调仅记待复核，不触发运行时或排队', async () => {
  const { service, logs, writes, jobs } = fixture(trial);
  await service.publishReleaseToExternal(7, { mode: 'full', confirm_wx_released: true, force_update: true });
  for (const stage of ['released', 'audit_approved', 'trial_verified', 'audit_submitted'] as const) {
    const result = await service.syncReleaseStageManually(7, { stage });
    assert.equal(result.executed_via, 'guided_only');
    assert.equal(result.release?.stage, 'trial_uploaded');
    assert.match(result.message, /待复核/);
  }
  await service.undoReleaseAudit(7, { confirm_wx_recalled: true });
  await service.applyWechatAuditCallbackEvent({ gameKey: game.gameKey, event: 'weapp_audit_success' });
  assert.equal(logs.length, 7);
  assert.equal(writes.length, logs.length);
  assert.ok(logs.every(args => args[6] === 'guided'));
  assert.equal(jobs.length, 0);
});

test('微信不接受隐式 QA、skip_qa_check、字符串 true；明确勾选只排提审', async () => {
  const { service, snapshot, writes, jobs, record } = fixture(trial);
  snapshot.audit_status_label = snapshot.audit_version = '';
  for (const auto_approve_qa of [undefined, false, 'true' as unknown as true]) {
    await assert.rejects(service.submitReleaseForAudit(7, { skip_qa_check: true, auto_approve_qa }), /验收/);
  }
  assert.equal(writes.length, 0);
  const result = await service.submitReleaseForAudit(7, { auto_approve_qa: true, auto_publish: true });
  assert.equal(result.executed_via, 'runner_queued');
  assert.equal(record.stage, 'trial_verified');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].action, 'submit_audit');
  assert.equal(jobs[0].options.auto_publish, false);
  assert.equal(Reflect.get(jobs[0].options, 'build_id'), approved.build_id);
});

test('同号重试仅接受相同明确构建；冲突不覆盖已验收或在审的元数据，且不可沿用验收', async () => {
  for (const stage of ['trial_verified', 'audit_submitted', 'audit_approved', 'released']) {
    const { service, record, writes, jobs } = fixture({ ...approved, stage });
    const retry = await service.reportTrialRelease(approved);
    assert.equal(retry.created, false);
    assert.equal(writes.length, 0);
    await assert.rejects(service.reportTrialRelease({ ...approved, build_id: 'other', git_commit: 'new' }), /递增版本号/);
    assert.equal(record.stage, stage);
    assert.equal(record.git_commit, approved.git_commit);
    assert.equal(record.wx_build_conflict, 1);
    await assert.rejects(service.publishReleaseToExternal(7, { mode: 'full' }), /不唯一/);
    assert.equal(jobs.length, 0);
  }
});

test('旧验收、未过审、过期快照、错误版本、驳回或同号线上版均阻止发布', async () => {
  for (const changes of [{ stage: 'trial_verified' }, { qa_checked_at: null }, { qa_notes: '提审时自动确认验收' },
    { wx_audit_status: 'manual_approved' }, { qa_status: 'pending' }]) {
    const { service } = fixture({ ...approved, ...changes });
    await assert.rejects(service.publishReleaseToExternal(7, { mode: 'full', confirm_publish: true }), /复核/);
  }
  for (const changes of [{ last_alive_at: now - 21 * 60_000 }, { session_alive: false }, { audit_version: '1.3.1' },
    { audit_status_label: '审核未通过' }, { online_version: approved.version }, { game_key: 'other' }]) {
    const { service, snapshot } = fixture();
    Object.assign(snapshot, changes);
    await assert.rejects(service.publishReleaseToExternal(7, { mode: 'gray', confirm_publish: true }), /复核/);
  }
  const { service, jobs, writes } = fixture();
  await assert.rejects(service.publishReleaseToExternal(7, { mode: 'full', build_id: 'other' }), /不匹配/);
  await assert.rejects(service.publishReleaseToExternal(7, { mode: 'full' }), /本人确认/);
  await service.publishReleaseToExternal(7, { mode: 'full', confirm_publish: true, build_id: approved.build_id });
  assert.deepEqual(jobs.map(job => job.action), ['publish_full']);
  assert.equal(writes.length, 0);
});

test('并发插入同号的第二份构建也必须隔离，禁止绕过同号检查', async () => {
  const { service, record } = fixture(approved, true, true);
  await assert.rejects(service.reportTrialRelease({ ...approved, build_id: 'different' }), /递增版本号/);
  assert.equal(record.wx_build_conflict, 1);
  assert.equal(record.build_id, approved.build_id);
});

test('待验收状态即使遗留上次通过标记，也不能沿用旧验收', async () => {
  const { service, snapshot } = fixture({ ...approved, stage: 'trial_uploaded' });
  snapshot.audit_version = snapshot.audit_status_label = '';
  await assert.rejects(service.submitReleaseForAudit(7, {}), /体验验收/);
});

test('提审拒绝更高版本、同号多稿、版本号前缀匹配及未处理审核', async () => {
  const { snapshot, service, jobs } = fixture(trial);
  await assert.rejects(service.submitReleaseForAudit(7, { auto_approve_qa: true }), /原审核单/);
  snapshot.audit_version = snapshot.audit_status_label = '';
  for (const versions of [[approved.version, '1.4.0'], [approved.version, approved.version], ['1.3.1']]) {
    snapshot.draft_versions = versions.map(version => ({ version }));
    await assert.rejects(service.submitReleaseForAudit(7, { auto_approve_qa: true }), /唯一最新/);
  }
  // 快照早于新版本上传时间且尚未包含新版本时，明确提示点「刷新状态」同步后再提审
  snapshot.last_alive_at = trial.created_at - 60_000;
  snapshot.draft_versions = [{ version: '1.3.9' }];
  await assert.rejects(service.submitReleaseForAudit(7, { auto_approve_qa: true }), /刷新状态/);
  assert.equal(jobs.length, 0);
});

test('离线操作给微信人工入口，无状态推进、QA、运行时或任务', async () => {
  const { service, record, writes, logs, jobs } = fixture(trial, false);
  const submit = await service.submitReleaseForAudit(7, { auto_approve_qa: true });
  Object.assign(record, approved);
  const publish = await service.publishReleaseToExternal(7, { mode: 'full', confirm_publish: true });
  record.stage = 'audit_submitted';
  const undo = await service.undoReleaseAudit(7, {});
  const rollback = await service.rollbackGameRelease(game.gameKey, { target_version: '1.3.8', enable_maintenance: true });
  for (const result of [submit, publish, undo, rollback]) {
    assert.equal(result.ok, false);
    assert.equal(result.executed_via, 'guided_only');
    assert.equal(result.mp_url, 'https://mp.weixin.qq.com/');
    assert.match(result.message, /未执行/);
  }
  assert.equal(writes.length, logs.length);
  assert.equal(jobs.length, 0);
});

test('微信后台直接提审过审（本地仍为待验收）在概览可见，仅在本人明确确认验收+发布时补录并排队', async () => {
  const { service, record, writes, jobs } = fixture(trial);
  // 1) 概览只读识别外部过审目标，不写 DB
  const overview = await service.getReleaseOverview({ refreshWechat: false });
  assert.equal(overview.games[0].active_audit_release?.id, trial.id);
  assert.equal(overview.games[0].active_audit_release?.version, trial.version);
  assert.equal(overview.games[0].ready_to_release_count, 1);
  assert.equal(writes.length, 0);

  // 2) 未传 auto_approve_qa=true 时仍拒绝（守住既有验收闸门）
  await assert.rejects(
    service.publishReleaseToExternal(7, { mode: 'full', confirm_publish: true, build_id: trial.build_id }),
    /复核/,
  );
  assert.equal(jobs.length, 0);

  // 3) 传入 confirm_publish=true && auto_approve_qa=true 时补录验收+过审态并排队发布
  const res = await service.publishReleaseToExternal(7, {
    mode: 'full',
    confirm_publish: true,
    auto_approve_qa: true,
    build_id: trial.build_id,
  });
  assert.equal(res.executed_via, 'runner_queued');
  assert.equal(record.stage, 'audit_approved');
  assert.equal(record.qa_status, 'approved');
  assert.equal(record.wx_audit_status, 'approved');
  assert.deepEqual(jobs.map(j => j.action), ['publish_full']);

  // 4) QA 被明确打回、构建冲突或非当前过审版本即使传 auto_approve_qa=true 仍一律拦截
  for (const bad of [{ qa_status: 'rejected' }, { wx_build_conflict: 1 }, { version: '1.3.1' }]) {
    const f = fixture({ ...trial, ...bad });
    await assert.rejects(
      f.service.publishReleaseToExternal(7, {
        mode: 'full',
        confirm_publish: true,
        auto_approve_qa: true,
        build_id: trial.build_id,
      }),
      /复核|不唯一/,
    );
    assert.equal(f.jobs.length, 0);
  }
});
