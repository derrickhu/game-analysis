/**
 * 五平台账号级持久化 Chrome Profile 互斥锁（进程内按 platform::accountKey 维度隔离）
 *
 * 解决的问题：
 *   - 后台 10 分钟保活巡检（pollSavedSocialSessions / pollSavedWxChannelsSessions）与
 *     定时/手动发片任务（runSocialPublishJob / runWxChannelsPublishJob）并发命中同一账号的
 *     `social-profiles/<platform>__<accountKey>` 时，Chrome 会报 `SingletonLock: File exists (17)`
 *     并被迫降级临时上下文，破坏单一设备指纹防踢策略；
 *   - 发片/绑定任务调用 `withSocialProfileLock`：若同账号保活刚好在收尾，仅需优雅等待数秒释放锁，
 *     绝不硬撞 SingletonLock，也绝不阻塞其他 4 个平台的并行执行；
 *   - 后台保活巡检调用 `tryWithSocialProfileLock`：若该账号锁已被发片/绑定任务占用，立即跳过不排队，
 *     同时在持锁期间阻止新任务抢占同一 Profile 目录。
 */

const laneChains = new Map();
const activeLockCount = new Map();

export function normalizeSocialProfileLockKey(platform = '', accountKey = '') {
  const plat = String(platform || 'wx_channels').trim().toLowerCase() || 'wx_channels';
  const acc = String(accountKey || '').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  return `${plat}::${acc}`;
}

export function isSocialProfileLocked(platform, accountKey) {
  const key = normalizeSocialProfileLockKey(platform, accountKey);
  return (activeLockCount.get(key) || 0) > 0;
}

/**
 * 阻塞等待并独占同一平台同账号的 Profile 锁（用于发片、扫码绑定、手动同步任务）。
 */
export async function withSocialProfileLock(platform, accountKey, fn) {
  const key = normalizeSocialProfileLockKey(platform, accountKey);
  const prev = laneChains.get(key) || Promise.resolve();
  let releaseGate;
  const gate = new Promise((resolve) => {
    releaseGate = resolve;
  });
  const tail = prev.then(() => gate);
  laneChains.set(key, tail);
  activeLockCount.set(key, (activeLockCount.get(key) || 0) + 1);

  try {
    await prev;
    return await fn();
  } finally {
    const nextCount = (activeLockCount.get(key) || 1) - 1;
    if (nextCount <= 0) {
      activeLockCount.delete(key);
    } else {
      activeLockCount.set(key, nextCount);
    }
    releaseGate();
    if (laneChains.get(key) === tail) {
      laneChains.delete(key);
    }
  }
}

/**
 * 非阻塞尝试获取同一平台同账号的 Profile 锁（用于后台 10 分钟保活巡检）：
 * - 若当前已有任务持锁或排队，立刻跳过返回 `{ acquired: false, skipped: true }`；
 * - 若当前空闲，则在本次巡检持锁期间保护 Profile 不被新到达的定时任务硬撞 SingletonLock。
 */
export async function tryWithSocialProfileLock(platform, accountKey, fn) {
  const key = normalizeSocialProfileLockKey(platform, accountKey);
  if ((activeLockCount.get(key) || 0) > 0) {
    return { acquired: false, skipped: true, value: undefined };
  }
  const value = await withSocialProfileLock(platform, accountKey, fn);
  return { acquired: true, skipped: false, value };
}
