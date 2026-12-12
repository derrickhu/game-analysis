import {
  PUBLISHER_PLATFORM_META,
  type PublisherPlatform,
  type WxChannelsJobStatus,
  type WxChannelsPublishJobRecord,
} from './publishing';

const ACTIVE_STATUSES = new Set<WxChannelsJobStatus>(['queued', 'running', 'awaiting_scan']);

/**
 * 统一构造平台账号并发车道 Key（同平台同账号串行防 Profile/Cookie 互踩，跨平台最大 4 车道并行）。
 */
export function makeSocialLaneKey(platform?: string | null, accountKey?: string | null): string {
  const rawPlat = String(platform || 'wx_channels').trim().toLowerCase() as PublisherPlatform;
  const plat: PublisherPlatform =
    rawPlat in PUBLISHER_PLATFORM_META ? rawPlat : 'wx_channels';
  const cleanAcc = String(accountKey || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  const acc = cleanAcc || PUBLISHER_PLATFORM_META[plat].defaultAccountKey;
  return `${plat}::${acc}`;
}

export interface QueuedLaneCandidate {
  id: number;
  platform?: string | null;
  account_key?: string | null;
}

/**
 * 从按优先级排好序的排队任务列表中，选出首个不与当前占用车道冲突的任务。
 */
export function filterEligibleQueuedJobs<T extends QueuedLaneCandidate>(
  candidates: readonly T[],
  occupiedLanes: ReadonlySet<string>,
): T[] {
  const seenLanes = new Set<string>(occupiedLanes);
  const eligible: T[] = [];
  for (const job of candidates) {
    const lane = makeSocialLaneKey(job.platform, job.account_key);
    if (seenLanes.has(lane)) continue;
    seenLanes.add(lane);
    eligible.push(job);
  }
  return eligible;
}

export function isActivePublishStatus(status?: string | null): boolean {
  return Boolean(status && ACTIVE_STATUSES.has(status as WxChannelsJobStatus));
}

export interface JobTransitionDiff {
  newlyAwaitingScan: WxChannelsPublishJobRecord[];
  newlySucceeded: WxChannelsPublishJobRecord[];
  newlyFailed: WxChannelsPublishJobRecord[];
}

/**
 * 对比上一轮轮询快照与本轮任务列表，精确提取刚进入「待人工确认」/「已发表」/「执行失败」的事件，
 * 供前端异步通知与非侵入式确认队列消费（绝不对页面刷新前的历史已完成任务重复弹窗）。
 */
export function diffJobTransitions(
  prevStatuses: ReadonlyMap<number, WxChannelsJobStatus>,
  currentJobs: readonly WxChannelsPublishJobRecord[],
): JobTransitionDiff {
  const newlyAwaitingScan: WxChannelsPublishJobRecord[] = [];
  const newlySucceeded: WxChannelsPublishJobRecord[] = [];
  const newlyFailed: WxChannelsPublishJobRecord[] = [];

  for (const job of currentJobs) {
    const prev = prevStatuses.get(job.id);
    if (job.status === 'awaiting_scan' && prev !== 'awaiting_scan') {
      newlyAwaitingScan.push(job);
    } else if (job.status === 'succeeded' && prev && isActivePublishStatus(prev)) {
      newlySucceeded.push(job);
    } else if (job.status === 'failed' && prev && isActivePublishStatus(prev)) {
      newlyFailed.push(job);
    }
  }

  return { newlyAwaitingScan, newlySucceeded, newlyFailed };
}
