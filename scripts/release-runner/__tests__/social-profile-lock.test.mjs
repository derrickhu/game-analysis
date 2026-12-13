import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSocialProfileLocked,
  normalizeSocialProfileLockKey,
  tryWithSocialProfileLock,
  withSocialProfileLock,
} from '../social-profile-lock.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

test('normalizeSocialProfileLockKey normalizes platform and strips unsafe chars', () => {
  assert.equal(normalizeSocialProfileLockKey('XiaoHongShu', 'luckygua_xhs'), 'xiaohongshu::luckygua_xhs');
  assert.equal(normalizeSocialProfileLockKey('wx_channels', '../bad key!'), 'wx_channels::badkey');
  assert.equal(normalizeSocialProfileLockKey('', ''), 'wx_channels::default');
});

test('withSocialProfileLock serializes same-lane operations to prevent Chrome SingletonLock collisions', async () => {
  const events = [];
  let inCriticalSection = 0;
  let maxOverlap = 0;

  const p1 = withSocialProfileLock('xiaohongshu', 'luckygua_xhs', async () => {
    inCriticalSection += 1;
    maxOverlap = Math.max(maxOverlap, inCriticalSection);
    events.push('poll:start');
    assert.equal(isSocialProfileLocked('xiaohongshu', 'luckygua_xhs'), true);
    await sleep(45);
    events.push('poll:end');
    inCriticalSection -= 1;
    return 'poll-done';
  });

  await sleep(10);
  const p2 = withSocialProfileLock('xiaohongshu', 'luckygua_xhs', async () => {
    inCriticalSection += 1;
    maxOverlap = Math.max(maxOverlap, inCriticalSection);
    events.push('job160:start');
    await sleep(20);
    events.push('job160:end');
    inCriticalSection -= 1;
    return 'job-done';
  });

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1, 'poll-done');
  assert.equal(r2, 'job-done');
  assert.equal(maxOverlap, 1, 'same-lane poll and scheduled publish must never overlap');
  assert.deepEqual(events, ['poll:start', 'poll:end', 'job160:start', 'job160:end']);
  assert.equal(isSocialProfileLocked('xiaohongshu', 'luckygua_xhs'), false);
});

test('withSocialProfileLock allows different platforms to run in parallel', async () => {
  let concurrent = 0;
  let peakConcurrent = 0;

  await Promise.all([
    withSocialProfileLock('douyin', 'luckygua_douyin', async () => {
      concurrent += 1;
      peakConcurrent = Math.max(peakConcurrent, concurrent);
      await sleep(40);
      concurrent -= 1;
    }),
    withSocialProfileLock('bilibili', 'luckygua_bilibili', async () => {
      concurrent += 1;
      peakConcurrent = Math.max(peakConcurrent, concurrent);
      await sleep(40);
      concurrent -= 1;
    }),
  ]);

  assert.equal(peakConcurrent, 2, 'distinct platform lanes should run concurrently');
});

test('tryWithSocialProfileLock skips immediately when busy and protects lane while idle poll runs', async () => {
  const order = [];
  let releaseJob;
  const jobDone = withSocialProfileLock('kuaishou', 'luckygua_kuaishou', async () => {
    order.push('job:start');
    await new Promise((r) => {
      releaseJob = r;
    });
    order.push('job:end');
  });

  await sleep(5);
  const skipped = await tryWithSocialProfileLock('kuaishou', 'luckygua_kuaishou', async () => {
    order.push('poll:should-not-run');
  });
  assert.equal(skipped.acquired, false);
  assert.equal(skipped.skipped, true);

  releaseJob();
  await jobDone;

  // Now lane is idle: tryWithSocialProfileLock acquires and forces an incoming scheduled job to wait cleanly
  const pollPromise = tryWithSocialProfileLock('kuaishou', 'luckygua_kuaishou', async () => {
    order.push('poll:start');
    await sleep(35);
    order.push('poll:end');
    return 42;
  });
  await sleep(10);
  const scheduledJob = withSocialProfileLock('kuaishou', 'luckygua_kuaishou', async () => {
    order.push('sched:start');
    order.push('sched:end');
  });

  const pollRes = await pollPromise;
  await scheduledJob;
  assert.equal(pollRes.acquired, true);
  assert.equal(pollRes.value, 42);
  assert.deepEqual(order, ['job:start', 'job:end', 'poll:start', 'poll:end', 'sched:start', 'sched:end']);
});

test('withSocialProfileLock releases lock when callback throws', async () => {
  await assert.rejects(
    withSocialProfileLock('wx_channels', 'luckygua_official', async () => {
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.equal(isSocialProfileLocked('wx_channels', 'luckygua_official'), false);
  const res = await withSocialProfileLock('wx_channels', 'luckygua_official', async () => 'recovered');
  assert.equal(res, 'recovered');
});
