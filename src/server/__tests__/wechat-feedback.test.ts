import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import mysql from 'mysql2/promise';

import { ALL_GAMES } from '../../shared/games';
import { closeStorage } from '../db';
import { ingestPlayerFeedbackBatch, listPlayerFeedbackItems } from '../player-feedback';
import { registerPlayerFeedbackRoutes } from '../routes/player-feedback';
import { syncWechatFeedbackForStudio } from '../wechat-feedback';

type Batch = Parameters<typeof ingestPlayerFeedbackBatch>[0];
type Services = NonNullable<Parameters<typeof syncWechatFeedbackForStudio>[1]>;
type RouteServices = NonNullable<Parameters<typeof registerPlayerFeedbackRoutes>[1]>;
const source = 'wechat_mp_feedback';
const record = (id: number) => ({ record_id: id, create_time: 1700000000, content: '游戏黑屏', type: 4 });
const page = (start: number, total = 100) => Response.json({
  errcode: 0, total_num: total, list: Array.from({ length: 20 }, (_, i) => record(start + i)),
});

function mockServices() {
  const saved: Batch[] = [];
  const deps: Services = {
    token: async () => 'mock-only',
    fetch: async () => Response.json({ errcode: 0, total_num: 0, list: [] }),
    async ingest(batch) {
      saved.push(batch);
      const count = batch.items?.length ?? 0;
      return { ok: true, game_key: batch.game_key, inserted: count, updated: 0, total_processed: count };
    },
  };
  return { saved, deps };
}

test('按官方格式请求，保留 64 位 record_id，并跨页去重、脱敏', async () => {
  const { deps, saved } = mockServices();
  const requests: URL[] = [];
  deps.fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push(url);
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal);
    if (requests.length === 1) return page(1, 21);
    const entry = {
      ...record(999), nickname: '隐私昵称', phone: '隐私电话', openid: '隐私标识',
      head_url: '隐私头像', mediaIds: ['隐私附件'],
      systemInfo: JSON.stringify({ model: 'Mock-Phone', SDKVersion: '3.1', extra: '隐私' }),
      content: '白屏 13800000000 me@example.test 微信号:mock_user https://example.test/?key=隐私',
    };
    return new Response(JSON.stringify({ total_num: 21, list: [record(20), entry] })
      .replace('"record_id":999', '"record_id":9007199254740993'));
  };
  const result = await syncWechatFeedbackForStudio('xiaochu', deps);
  assert.equal(result.ok, true);
  assert.equal(result.total_fetched, 21);
  assert.deepEqual(requests.map(u => u.searchParams.get('page')), ['1', '2']);
  for (const u of requests) {
    assert.equal(u.origin + u.pathname, 'https://api.weixin.qq.com/wxaapi/feedback/list');
    assert.equal(u.searchParams.get('num'), '20');
    assert.equal(u.searchParams.get('type'), null);
    assert.equal(u.searchParams.get('access_token'), 'mock-only');
  }
  assert.equal(saved[0].game_key, 'petTower');
  const item = saved[0].items?.at(-1);
  assert.equal(item?.source, source);
  assert.equal(item?.external_id, 'mp_fb_9007199254740993');
  assert.equal(item?.published_at, 1700000000000);
  assert.deepEqual(item?.device_info, { model: 'Mock-Phone', sdkVersion: '3.1' });
  assert.doesNotMatch(JSON.stringify([saved, result]), /隐私|13800000000|example|mock_user|mock-only/);
});

test('后续页微信报错仍保留有效页，状态和数量如实返回', async () => {
  const { deps, saved } = mockServices();
  let calls = 0;
  deps.fetch = async () => ++calls === 1 ? page(1) : Response.json({ errcode: 48001, errmsg: '隐私' });
  const result = await syncWechatFeedbackForStudio('huahua', deps);
  assert.equal(result.ok, false);
  assert.equal(result.partial, true);
  assert.equal(result.total_inserted, 20);
  assert.equal(result.details[0].status, 'partial');
  assert.match(result.message, /48001/);
  assert.equal(saved[0].channels?.[0].status, 'error');
  assert.equal(saved[0].channels?.[0].total_remote, 100);
  assert.doesNotMatch(JSON.stringify([saved, result]), /隐私/);
});

test('每游戏最多三页，重复页提前停止，超限不冒充完整', async () => {
  for (const repeat of [false, true]) {
    const { deps } = mockServices();
    let n = 0;
    deps.fetch = async () => { n++; return page(repeat ? 1 : 20 * (n - 1) + 1); };
    const result = await syncWechatFeedbackForStudio('huahua', deps);
    assert.equal(n, repeat ? 2 : 3);
    assert.equal(result.partial, true);
    assert.equal(result.total_fetched, repeat ? 20 : 60);
  }
});

test('短页仍按总数翻页，第二页超时保护已拉取的记录', async t => {
  const { deps, saved } = mockServices();
  const limits: number[] = [];
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    limits.push(ms);
    return limits.length === 1 ? new AbortController().signal : AbortSignal.abort();
  });
  deps.fetch = async (_, init) => {
    init?.signal?.throwIfAborted();
    return Response.json({ total_num: 2, list: [record(1)] });
  };
  const result = await syncWechatFeedbackForStudio('huahua', deps);
  assert.deepEqual(limits, [5000, 5000]);
  assert.equal(result.partial, true);
  assert.match(result.message, /超时/);
  assert.equal(saved[0].items?.length, 1);
});

test('空列表不等于协议异常，坏数据与异常文本不可回传', async () => {
  for (const fetch of [
    async () => Response.json({}),
    async () => Response.json({ total_num: 1, list: [{ ...record(1), record_id: null }] }),
    async () => new Response('隐私', { status: 403 }),
    async () => { throw new Error('隐私'); },
  ]) {
    const { deps, saved } = mockServices();
    const result = await syncWechatFeedbackForStudio('huahua', { ...deps, fetch });
    assert.equal(result.details[0].status, 'error');
    assert.deepEqual(saved[0].items, []);
    assert.doesNotMatch(JSON.stringify([saved, result]), /隐私/);
  }
});

test('全游授权缺失、异常和单游戏写库失败互不影响', async () => {
  const { deps } = mockServices();
  let count = 0;
  const result = await syncWechatFeedbackForStudio('all', {
    ...deps,
    async token(key) {
      if (key === ALL_GAMES[0].gameKey) return null;
      if (key === ALL_GAMES[1].gameKey) throw new Error('隐私');
      return 'mock-only';
    },
    async fetch(...args) { count++; return deps.fetch(...args); },
    async ingest(batch) {
      if (batch.game_key === ALL_GAMES[2].gameKey) throw new Error('隐私');
      return deps.ingest(batch);
    },
  });
  assert.equal(count, ALL_GAMES.length - 2);
  assert.equal(result.partial, true);
  assert.equal(result.details.filter(d => d.status === 'error').length, 3);
  assert.equal(result.details.filter(d => d.status === 'ok').length, ALL_GAMES.length - 3);
  assert.doesNotMatch(JSON.stringify(result), /隐私/);
});

test('通过 Fastify 验证单源不访问执行器，全渠道离线仍返回官方结果，旧上报不覆盖官方状态', async t => {
  const { deps, saved } = mockServices();
  const calls: string[] = [];
  const app = Fastify();
  t.after(() => app.close());
  const routes: RouteServices = {
    wechat: async key => { calls.push('wechat'); return syncWechatFeedbackForStudio(key, deps); },
    taptap: async () => { calls.push('taptap'); throw new Error('隐私'); },
    online: async () => { calls.push('online'); return false; },
    enqueue: async () => { calls.push('enqueue'); throw new Error('隐私'); },
    ingest: deps.ingest,
  };
  await registerPlayerFeedbackRoutes(app, routes);
  const post = (payload: Record<string, unknown>) => app.inject({
    method: 'POST', url: '/api/manage/feedback/sync-now', payload,
  });
  assert.equal((await post({ game_key: 'unknown', source })).statusCode, 400);
  assert.equal((await post({ game_key: 'huahua', source })).json().ok, true);
  assert.deepEqual(calls, ['wechat']);
  const mixed = (await post({ game_key: 'huahua' })).json();
  assert.equal(mixed.runner, 'offline');
  assert.equal(mixed.wechat_feedback.ok, true);
  assert.equal(mixed.partial, true);
  assert.doesNotMatch(JSON.stringify(mixed), /隐私/);
  assert.deepEqual(calls, ['wechat', 'wechat', 'taptap', 'online']);
  const circle = { source: 'wechat_game_circle', status: 'ok' };
  await app.inject({
    method: 'POST', url: '/api/manage/feedback/ingest',
    payload: { game_key: 'huahua', channels: [circle, { source, status: 'cookie_expired' }] },
  });
  assert.deepEqual(saved.at(-1)?.channels, [circle]);
  deps.fetch = async () => page(1);
  const partial = await post({ game_key: 'huahua', source });
  assert.equal(partial.statusCode, 200);
  assert.equal(partial.json().partial, true);
  assert.equal(partial.json().wechat_feedback.ok, false);
  deps.token = async () => null;
  assert.equal((await post({ game_key: 'huahua' })).statusCode, 503);
  routes.online = async () => true;
  routes.enqueue = async () => ({ id: 123 } as Awaited<ReturnType<RouteServices['enqueue']>>);
  const queued = (await post({ game_key: 'huahua' })).json();
  assert.equal(queued.job.id, 123);
  assert.equal(queued.partial, true);
  assert.equal(queued.wechat_feedback.ok, false);
});

test('关闭开关后不读授权、不请求、不写入', async t => {
  const old = process.env.WECHAT_FEEDBACK_API_ENABLED;
  t.after(() => {
    if (old === undefined) delete process.env.WECHAT_FEEDBACK_API_ENABLED;
    else process.env.WECHAT_FEEDBACK_API_ENABLED = old;
  });
  process.env.WECHAT_FEEDBACK_API_ENABLED = '0';
  const { deps, saved } = mockServices();
  const token = t.mock.fn(deps.token);
  const result = await syncWechatFeedbackForStudio('all', { ...deps, token });
  assert.equal(result.enabled, false);
  assert.equal(token.mock.callCount(), 0);
  assert.equal(saved.length, 0);
});

test('模拟 MySQL：沿用旧 ID 更新、不动原有分诊、写入失败回滚、旧记录读出脱敏', async t => {
  const events: string[] = [];
  let failWrite = false;
  const connection = {
    beginTransaction: async () => { events.push('begin'); },
    commit: async () => { events.push('commit'); },
    rollback: async () => { events.push('rollback'); },
    release: () => { events.push('release'); },
    async query(sql: string, params: unknown[]) {
      assert.equal(sql.match(/\?/g)?.length, params.length);
      if (sql.startsWith('SELECT id')) return [params[2] === 'mp_fb_1' ? [{ id: 42 }] : []];
      if (sql.startsWith('UPDATE')) {
        assert.equal(params.at(-1), 42);
        assert.doesNotMatch(sql, /triage_status|owner_note|ai_summary/);
      }
      if (failWrite && sql.includes('player_feedback_sync_runs')) throw new Error('隐私');
      assert.doesNotMatch(sql, /DELETE|TRUNCATE/);
      return [[]];
    },
  };
  const pool = {
    end: async () => {},
    getConnection: async () => connection,
    query: async (sql: string) => [sql.startsWith('SELECT * FROM player_feedback_items') ? [{
      source, external_id: 'mp_fb_1', author_openid: '隐私', author_name: '隐私', author_avatar: '隐私',
      media_urls_json: '["隐私"]', content: '反馈 13800000000', ai_summary: 'a@example.test',
    }] : []],
  };
  t.mock.method(mysql, 'createPool', () => pool);
  t.after(closeStorage);
  Object.assign(process.env, {
    MYSQL_HOST: 'mock.invalid', MYSQL_USER: 'mock', MYSQL_PASSWORD: '', MYSQL_DATABASE: 'mock',
    MYSQL_PORT: '3306', MYSQL_SKIP_CREATE_DATABASE: 'true',
  });
  const { deps } = mockServices();
  deps.ingest = ingestPlayerFeedbackBatch;
  deps.fetch = async () => Response.json({ total_num: 2, list: [record(1), record(2)] });
  const result = await syncWechatFeedbackForStudio('huahua', deps);
  assert.equal(result.total_inserted, 1);
  assert.equal(result.details[0].updated, 1);
  const rows = await listPlayerFeedbackItems({ source });
  assert.equal(rows.items.length, 1);
  assert.doesNotMatch(JSON.stringify(rows), /隐私|13800000000|example/);
  failWrite = true;
  const failure = await syncWechatFeedbackForStudio('huahua', deps);
  assert.equal(failure.ok, false);
  assert.equal(failure.total_inserted, 0);
  assert.deepEqual(events, ['begin', 'commit', 'release', 'begin', 'rollback', 'release']);
});
