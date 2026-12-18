import { resolveCanonicalGameKey } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsJobStatus,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import { cleanPlatform, cleanStr, VALID_MODES, WxChannelsError } from './schema';

export function resolveEffectiveScheduledAt(
  publishMode: WxChannelsPublishMode,
  inputScheduledAt: string | undefined,
  existingScheduledAt: string,
  allowStaggeredSchedule = false,
): string {
  if (publishMode === 'schedule') {
    return inputScheduledAt !== undefined ? cleanStr(inputScheduledAt, 32) : cleanStr(existingScheduledAt, 32);
  }
  if (allowStaggeredSchedule && publishMode === 'publish_now') {
    return inputScheduledAt !== undefined ? cleanStr(inputScheduledAt, 32) : cleanStr(existingScheduledAt, 32);
  }
  return '';
}

export const CST_OFFSET_MS = 8 * 3600_000;

export function formatCstDateTime(epochMs: number): string {
  const d = new Date(epochMs + CST_OFFSET_MS);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export function parseCstDateTimeMs(raw: string): number | null {
  const m = String(raw || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (!m) return null;
  const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
  if (!Number.isFinite(utcMs)) return null;
  return utcMs - CST_OFFSET_MS;
}

/**
 * 顶级发行黄金时段排期计算：
 * - slotIndex = 0 立即发出；
 * - slotIndex >= 1 按 staggerHours 递推，若落入凌晨低效窗口 [00:30, 08:30) CST 则自动顺延至当日 09:00 CST。
 */
export function computeGoldenHourSlotMs(baseMs: number, slotIndex: number, staggerHours: number): number {
  if (slotIndex <= 0) return baseMs;
  const stepMs = Math.max(1, Math.min(24, Number(staggerHours) || 4)) * 3600_000;
  let cur = baseMs;
  for (let i = 0; i < slotIndex; i += 1) {
    cur += stepMs;
    const cst = new Date(cur + CST_OFFSET_MS);
    const mins = cst.getUTCHours() * 60 + cst.getUTCMinutes();
    if (mins >= 30 && mins < 8 * 60 + 30) {
      const snappedUtc = Date.UTC(cst.getUTCFullYear(), cst.getUTCMonth(), cst.getUTCDate(), 9, 0, 0, 0);
      cur = snappedUtc - CST_OFFSET_MS;
    }
  }
  return cur;
}

export function isQueuedJobReadyToClaim(
  row: { platform: string; action: string; publish_mode: string; scheduled_at: string },
  nowMs: number = Date.now(),
): boolean {
  if (row.action !== 'publish_video') return true;
  const sched = String(row.scheduled_at || '').trim();
  if (!sched) return true;
  // 微信视频号原生支持定时发表，若为 schedule 模式可立即认领交由视频号后台定时；
  // 其余平台（或显式以 publish_now + scheduled_at 错峰排期的任务）在定时窗口到达前保持 queued 等待。
  if (row.platform === 'wx_channels' && row.publish_mode === 'schedule') return true;
  const targetMs = parseCstDateTimeMs(sched);
  if (targetMs === null) return true;
  return targetMs <= nowMs;
}

/**
 * 五平台养号最小错峰间隔（小时）：
 * - 抖音新号冷启抢救期：严格 1 条/天（≥22h）；
 * - 快手：≥6h 防连续投稿触发 10 分钟安全验证超时；
 * - 小红书：≥10h 防「AI托管笔记」限流；
 * - B 站：≥24h 保持低频高质机制实测；
 * - 微信视频号：≥4h 兼顾午休与晚间双高峰。
 */
export function defaultStaggerHoursForPlatform(platform: PublisherPlatform): number {
  switch (platform) {
    case 'douyin':
      return 22;
    case 'kuaishou':
      return 6;
    case 'xiaohongshu':
      return 10;
    case 'bilibili':
      return 24;
    case 'wx_channels':
    default:
      return 4;
  }
}

/**
 * 识别因平台登录态过期 / 扫码超时 / 安全验证超时导致的发片失败（区别于视频违规、缺素材等业务错误）。
 */
export function isAuthSessionFailureError(errorMessage: string): boolean {
  const err = String(errorMessage || '').trim();
  if (!err) return false;
  return /扫码超时|安全验证超时|短信验证超时|验证超时|登录态失效|登录态已失效|登录已失效|重新扫码|未登录|请先扫码|请扫码|in_flight_auth_recovery|会话过期|cookie.*过期|cookie.*失效|session.*expired|auth.*expired|请重新登录/i.test(
    err,
  );
}

/**
 * 判断时间戳是否处于北京时间黄金可发时段（避开凌晨 00:30–08:30）。
 */
export function isInCstGoldenHour(epochMs: number): boolean {
  const cst = new Date(epochMs + CST_OFFSET_MS);
  const mins = cst.getUTCHours() * 60 + cst.getUTCMinutes();
  return !(mins >= 30 && mins < 8 * 60 + 30);
}

export function snapToGoldenHourMs(epochMs: number): number {
  if (isInCstGoldenHour(epochMs)) return epochMs;
  const cst = new Date(epochMs + CST_OFFSET_MS);
  const snappedUtc = Date.UTC(cst.getUTCFullYear(), cst.getUTCMonth(), cst.getUTCDate(), 9, 0, 0, 0);
  return snappedUtc - CST_OFFSET_MS;
}

export interface OfflineRecoveryCandidate {
  id: number;
  platform: string;
  game_key: string;
  short_title: string;
  status: string;
  scheduled_at: string;
  error_message: string;
  publish_mode: WxChannelsPublishMode;
}

export interface OfflineRecoveryAssignment {
  id: number;
  prev_status: string;
  prev_scheduled_at: string;
  next_scheduled_at: string;
  immediate: boolean;
  reason: string;
}

/**
 * 纯函数：登录态恢复后，把因掉线失败或过期积压的发片任务重新错峰排期：
 * - 绝不把多条过期任务扎堆瞬间突发连发；
 * - 严格避开凌晨 00:30–08:30，且与同平台近期刚发/已有未来排期保持 ≥ minGapHours（默认 3.5h）间隔；
 * - 若当前处于黄金时段且同平台距离最近已发/未来排期均已满足间隔，第 1 条立刻补发，后续每条按 staggerHours 顺延至空闲黄金槽位。
 */
export function planOfflineRecoveryReschedule(
  candidates: OfflineRecoveryCandidate[],
  opts: {
    nowMs?: number;
    existingSlotTimestampsMs?: number[];
    staggerHours?: number;
    minGapHours?: number;
  } = {},
): OfflineRecoveryAssignment[] {
  if (!candidates.length) return [];
  const nowMs = opts.nowMs ?? Date.now();
  const staggerHours = Math.max(1, Math.min(24, Number(opts.staggerHours) || 4));
  const minGapMs = Math.max(1, Number(opts.minGapHours ?? 3.5)) * 3600_000;

  const occupiedSlots: number[] = (opts.existingSlotTimestampsMs || [])
    .filter((ms) => Number.isFinite(ms) && ms > 0)
    .slice()
    .sort((a, b) => a - b);

  // 按原排期升序（早过期先补发），同时间按 id 升序
  const ordered = candidates.slice().sort((a, b) => {
    const am = parseCstDateTimeMs(a.scheduled_at) ?? 0;
    const bm = parseCstDateTimeMs(b.scheduled_at) ?? 0;
    return am - bm || a.id - b.id;
  });

  const findConflict = (slotMs: number): number | null => {
    for (const occ of occupiedSlots) {
      if (Math.abs(slotMs - occ) < minGapMs) return occ;
    }
    return null;
  };

  const assignments: OfflineRecoveryAssignment[] = [];
  let cursorMs = snapToGoldenHourMs(nowMs);

  for (const job of ordered) {
    // 若当前在黄金时段，且此刻与所有已占用槽位无冲突，立即补发第 1 条
    if (isInCstGoldenHour(nowMs) && findConflict(nowMs) === null) {
      occupiedSlots.push(nowMs);
      occupiedSlots.sort((a, b) => a - b);
      cursorMs = computeGoldenHourSlotMs(nowMs, 1, staggerHours);
      assignments.push({
        id: job.id,
        prev_status: job.status,
        prev_scheduled_at: job.scheduled_at || '',
        next_scheduled_at: '',
        immediate: true,
        reason:
          job.status === 'failed'
            ? '登录态已恢复，立即补发掉线失败单'
            : '登录态已恢复，立即补发积压首条',
      });
      continue;
    }

    // 否则从 cursorMs 开始寻找下一个无冲突的黄金时段空闲槽位
    let probeMs = snapToGoldenHourMs(Math.max(cursorMs, nowMs));
    for (let guard = 0; guard < 120; guard += 1) {
      const conflict = findConflict(probeMs);
      if (conflict === null) break;
      probeMs = computeGoldenHourSlotMs(Math.max(probeMs, conflict), 1, staggerHours);
    }

    occupiedSlots.push(probeMs);
    occupiedSlots.sort((a, b) => a - b);
    cursorMs = computeGoldenHourSlotMs(probeMs, 1, staggerHours);
    const nextSched = formatCstDateTime(probeMs);
    assignments.push({
      id: job.id,
      prev_status: job.status,
      prev_scheduled_at: job.scheduled_at || '',
      next_scheduled_at: nextSched,
      immediate: false,
      reason:
        job.status === 'failed'
          ? `登录态恢复，自动顺延错峰补排至 ${nextSched}`
          : `过期积压自动错峰顺延至 ${nextSched}`,
    });
  }

  return assignments;
}

export interface StaggeredPlanInputJob {
  id: number;
  platform: string;
  game_key: string;
  short_title: string;
  publish_mode: WxChannelsPublishMode;
}

export interface StaggeredPlanAssignment {
  id: number;
  platform: string;
  game_key: string;
  slotIndex: number;
  publishMode: WxChannelsPublishMode;
  scheduledAt: string;
}

export interface StaggeredPlanResult {
  assignments: StaggeredPlanAssignment[];
  skippedDuplicates: Array<{ id: number; platform: string; short_title: string; reason: string }>;
}

export function normalizeTitleKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

export function normalizeMediaUrlKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/[?#].*$/, '').toLowerCase();
}

export function titleDiceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const bg = (str: string) => {
    const out = new Set<string>();
    for (let i = 0; i < str.length - 1; i += 1) out.add(str.slice(i, i + 2));
    return out;
  };
  const sa = bg(a);
  const sb = bg(b);
  let inter = 0;
  for (const g of sa) if (sb.has(g)) inter += 1;
  return (2 * inter) / (sa.size + sb.size);
}

export interface PublishDuplicateGuardCandidate {
  id?: number;
  game_key: string;
  platform: PublisherPlatform;
  creative_id?: string;
  video_url?: string;
  short_title?: string;
  status?: WxChannelsJobStatus;
  publish_mode?: WxChannelsPublishMode;
}

export interface PublishDuplicateGuardResult {
  blocked: boolean;
  category: 'none' | 'already_published' | 'already_active' | 'live_feed_exists' | 'duplicate_title';
  existing_job_id?: number;
  existing_feed_id?: string;
  existing_title?: string;
  reason: string;
}

/**
 * 纯函数：4 层零重复发布防线（单测全覆盖）。
 * 1) 本单或同片（同 creative_id / 同 video_url）在同平台已有执行中/排队中/待扫码单 -> 严禁并发重发；
 * 2) 本单或同片在同平台已正式发表（status=succeeded && publish_mode!==draft）-> 严禁重复发表；
 * 3) 该平台官方账号真实作品库（recent_posts）已存在匹配线上作品（同 feed_id 或标题高度一致）-> 严禁重复发表；
 * 4) 同平台近 14 天已存在完全同名已发/排队任务 -> 防判重跳过。
 */
export function evaluatePublishDuplicateGuard(
  candidate: PublishDuplicateGuardCandidate,
  platformJobs: Array<{
    id: number;
    game_key: string;
    platform: string;
    creative_id: string;
    video_url: string;
    short_title: string;
    status: string;
    publish_mode: string;
    published_feed_id?: string;
    updated_at?: number;
  }>,
  livePosts: WxChannelsPostSummary[] = [],
  opts: { forceRepublish?: boolean; checkTitleDup?: boolean; nowMs?: number } = {},
): PublishDuplicateGuardResult {
  const plat = cleanPlatform(candidate.platform);
  const pLabel = PUBLISHER_PLATFORM_META[plat]?.shortLabel || plat;
  const forceRepublish = Boolean(opts.forceRepublish);
  const checkTitleDup = opts.checkTitleDup !== false;
  const nowMs = opts.nowMs ?? Date.now();
  const gameKey = resolveCanonicalGameKey(candidate.game_key || '');
  const cid = cleanStr(candidate.creative_id, 128);
  const vUrl = normalizeMediaUrlKey(candidate.video_url || '');
  const candTitle = normalizeTitleKey(candidate.short_title || '');

  const isSamePiece = (j: { game_key: string; creative_id: string; video_url: string }) => {
    if (gameKey && resolveCanonicalGameKey(j.game_key || '') !== gameKey) return false;
    const jCid = cleanStr(j.creative_id, 128);
    const jUrl = normalizeMediaUrlKey(j.video_url || '');
    return Boolean((cid && jCid && cid === jCid) || (vUrl && jUrl && vUrl === jUrl));
  };

  // 门禁 1（任何模式不可绕过）：本单或同片兄弟单已在同平台活跃执行/排队/待扫码中
  if (candidate.status && ['running', 'awaiting_scan', 'queued'].includes(candidate.status)) {
    return {
      blocked: true,
      category: 'already_active',
      existing_job_id: candidate.id,
      reason: `${pLabel}已有进行中任务 (#${candidate.id})，已自动防重跳过`,
    };
  }
  const activeSibling = (platformJobs || []).find(
    (j) =>
      cleanPlatform(j.platform) === plat &&
      j.id !== candidate.id &&
      ['running', 'awaiting_scan', 'queued'].includes(j.status) &&
      isSamePiece(j),
  );
  if (activeSibling) {
    return {
      blocked: true,
      category: 'already_active',
      existing_job_id: activeSibling.id,
      reason: `${pLabel}已有同片执行中/排队中任务 (#${activeSibling.id})，已自动防重跳过`,
    };
  }

  // 显式人工二次确认「强制重发」时，允许越过已发拦截（仅保留上方并发活跃拦截）
  if (forceRepublish) {
    return { blocked: false, category: 'none', reason: '' };
  }

  // 门禁 2：本单或同片兄弟单已在同平台正式发布
  if (candidate.status === 'succeeded' && candidate.publish_mode !== 'draft') {
    return {
      blocked: true,
      category: 'already_published',
      existing_job_id: candidate.id,
      reason: `${pLabel}本单已正式发表 (#${candidate.id})，防重复发布拦截（如需人工重发请在单平台抽屉二次确认）`,
    };
  }
  const publishedSibling = (platformJobs || []).find(
    (j) =>
      cleanPlatform(j.platform) === plat &&
      j.id !== candidate.id &&
      j.status === 'succeeded' &&
      j.publish_mode !== 'draft' &&
      isSamePiece(j),
  );
  if (publishedSibling) {
    return {
      blocked: true,
      category: 'already_published',
      existing_job_id: publishedSibling.id,
      existing_feed_id: publishedSibling.published_feed_id || '',
      reason: `${pLabel}已正式发表过本片 (#${publishedSibling.id})，已自动防重跳过`,
    };
  }

  // 门禁 3：平台账号真实作品库（recent_posts）交叉核验——防止历史删记录/手工发布导致二次重发
  const knownFeedIds = new Set<string>(
    (platformJobs || [])
      .filter((j) => cleanPlatform(j.platform) === plat && isSamePiece(j) && j.published_feed_id)
      .map((j) => String(j.published_feed_id || '').trim())
      .filter(Boolean),
  );
  for (const post of livePosts || []) {
    const st = String(post?.status_label || '');
    if (/草稿|未通过|已删除|驳回/.test(st)) continue;
    const fid = String(post?.feed_id || '').trim();
    if (fid && knownFeedIds.has(fid)) {
      return {
        blocked: true,
        category: 'live_feed_exists',
        existing_feed_id: fid,
        existing_title: String(post.title || '').slice(0, 40),
        reason: `${pLabel}官方作品库已存在该线上作品 (${fid})，已自动防重跳过`,
      };
    }
    const postTitleNorm = normalizeTitleKey(post?.title || post?.description?.split(/\r?\n/)[0] || '');
    if (candTitle.length >= 6 && postTitleNorm.length >= 6) {
      const exact = candTitle === postTitleNorm || (candTitle.length >= 10 && postTitleNorm.includes(candTitle));
      const highSim = candTitle.length >= 8 && titleDiceSimilarity(candTitle, postTitleNorm) >= 0.78;
      if (exact || highSim) {
        return {
          blocked: true,
          category: 'live_feed_exists',
          existing_feed_id: fid,
          existing_title: String(post.title || '').slice(0, 40),
          reason: `${pLabel}官方账号已存在同名线上作品「${String(post.title || '').slice(0, 18)}」，已自动防重跳过`,
        };
      }
    }
  }

  // 门禁 4：同平台近 14 天完全同名标题防判重
  if (checkTitleDup && candTitle.length >= 6) {
    const cutoff = nowMs - 14 * 86_400_000;
    const dupTitleJob = (platformJobs || []).find((j) => {
      if (cleanPlatform(j.platform) !== plat || j.id === candidate.id) return false;
      if (!['succeeded', 'queued', 'running', 'awaiting_scan'].includes(j.status)) return false;
      if (j.status === 'succeeded' && j.publish_mode === 'draft') return false;
      if (j.updated_at && j.updated_at < cutoff) return false;
      return normalizeTitleKey(j.short_title) === candTitle;
    });
    if (dupTitleJob) {
      return {
        blocked: true,
        category: 'duplicate_title',
        existing_job_id: dupTitleJob.id,
        existing_title: dupTitleJob.short_title,
        reason: `${pLabel}近期已发过同名作品「${String(candidate.short_title || '').slice(0, 18)}」(#${dupTitleJob.id})，已自动防重跳过`,
      };
    }
  }

  return { blocked: false, category: 'none', reason: '' };
}

/**
 * 纯函数：按平台分组 + 跨游戏轮询穿插 + 黄金时段错峰排期 + 同平台近 14 天重复标题拦截，
 * 根治抖音/B 站同日连发重复标题导致的冷启压权问题。
 */
export function planStaggeredBatchSchedule(
  jobs: StaggeredPlanInputJob[],
  opts: {
    nowMs?: number;
    staggerHours: number;
    existingPlatformTitles?: Map<string, Set<string>>;
    /** 各平台已有最新排期/刚发表的时间戳（epoch ms），用于跨批次连续错峰不撞车、不紧贴刚发作品二次连发 */
    existingPlatformLatestSlotMs?: Map<string, number>;
    skipDuplicateTitles?: boolean;
    /** 按平台覆盖最小错峰间隔（例如小红书反 AI 托管至少 8h，单日最多 1–2 篇） */
    platformMinStaggerHours?: Partial<Record<PublisherPlatform, number>>;
    /** 是否对小红书等高风控平台叠加拟人化分钟随机抖动（+4~26 分钟，消除 09:00/13:00 机械整点指纹） */
    humanJitter?: boolean;
  },
): StaggeredPlanResult {
  const nowMs = opts.nowMs ?? Date.now();
  const baseStaggerHours = Math.max(0, Math.min(24, Number(opts.staggerHours) || 0));
  const skipDup = opts.skipDuplicateTitles ?? baseStaggerHours > 0;
  const byPlatform = new Map<string, StaggeredPlanInputJob[]>();
  for (const job of jobs) {
    const plat = cleanPlatform(job.platform);
    const list = byPlatform.get(plat) || [];
    list.push(job);
    byPlatform.set(plat, list);
  }

  const assignments: StaggeredPlanAssignment[] = [];
  const skippedDuplicates: Array<{ id: number; platform: string; short_title: string; reason: string }> = [];

  for (const [plat, platJobs] of byPlatform.entries()) {
    const minPlatHours = Number(opts.platformMinStaggerHours?.[plat as PublisherPlatform] || 0);
    const staggerHours = baseStaggerHours > 0 ? Math.max(baseStaggerHours, minPlatHours) : 0;
    const applyJitter = (slotMs: number, jobId: number, slotIdx: number): number => {
      if (!opts.humanJitter || plat !== 'xiaohongshu') return slotMs;
      // 确定性拟人抖动 +4 ~ +26 分钟，避免 09:00:00 / 13:00:00 机器卡点特征
      const jitterMin = 4 + ((Math.abs(jobId) * 17 + (slotIdx + 1) * 11) % 23);
      return slotMs + jitterMin * 60_000;
    };
    const seenTitles = new Set<string>(
      Array.from(opts.existingPlatformTitles?.get(plat) || [])
        .map((t) => normalizeTitleKey(t))
        .filter(Boolean),
    );
    const accepted: StaggeredPlanInputJob[] = [];
    for (const job of platJobs) {
      const tKey = normalizeTitleKey(job.short_title);
      if (skipDup && tKey.length >= 6 && seenTitles.has(tKey)) {
        skippedDuplicates.push({
          id: job.id,
          platform: plat,
          short_title: job.short_title,
          reason: `该平台近期已存在同名作品「${job.short_title.slice(0, 20)}」，已自动防判重跳过`,
        });
        continue;
      }
      if (tKey) seenTitles.add(tKey);
      accepted.push(job);
    }

    // 跨游戏轮询穿插（避免同平台连续发同一款游戏）
    const queuesByGame = new Map<string, StaggeredPlanInputJob[]>();
    for (const job of accepted) {
      const gk = job.game_key || 'default';
      const q = queuesByGame.get(gk) || [];
      q.push(job);
      queuesByGame.set(gk, q);
    }
    const interleaved: StaggeredPlanInputJob[] = [];
    const gameKeys = Array.from(queuesByGame.keys());
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const gk of gameKeys) {
        const q = queuesByGame.get(gk);
        if (q && q.length > 0) {
          interleaved.push(q.shift()!);
          progressed = true;
        }
      }
    }

    const existingLatestMs = opts.existingPlatformLatestSlotMs?.get(plat);
    const nextAfterExistingMs =
      staggerHours > 0 && typeof existingLatestMs === 'number' && Number.isFinite(existingLatestMs) && existingLatestMs > 0
        ? computeGoldenHourSlotMs(existingLatestMs, 1, staggerHours)
        : null;
    const deferFirstSlot = nextAfterExistingMs !== null && nextAfterExistingMs > nowMs;

    interleaved.forEach((job, slotIdx) => {
      if (staggerHours <= 0) {
        assignments.push({
          id: job.id,
          platform: plat,
          game_key: job.game_key,
          slotIndex: slotIdx,
          publishMode: 'publish_now',
          scheduledAt: '',
        });
      } else if (deferFirstSlot && existingLatestMs) {
        // 该平台近期刚发过片或已有未来错峰队列 -> 自动顺接在最新已有槽位之后，杜绝跨批次撞车与紧贴连发
        const slotMs = applyJitter(computeGoldenHourSlotMs(existingLatestMs, slotIdx + 1, staggerHours), job.id, slotIdx);
        assignments.push({
          id: job.id,
          platform: plat,
          game_key: job.game_key,
          slotIndex: slotIdx,
          publishMode: 'publish_now',
          scheduledAt: formatCstDateTime(slotMs),
        });
      } else if (slotIdx === 0) {
        assignments.push({
          id: job.id,
          platform: plat,
          game_key: job.game_key,
          slotIndex: slotIdx,
          publishMode: 'publish_now',
          scheduledAt: '',
        });
      } else {
        const slotMs = applyJitter(computeGoldenHourSlotMs(nowMs, slotIdx, staggerHours), job.id, slotIdx);
        assignments.push({
          id: job.id,
          platform: plat,
          game_key: job.game_key,
          slotIndex: slotIdx,
          publishMode: 'publish_now',
          scheduledAt: formatCstDateTime(slotMs),
        });
      }
    });
  }

  return { assignments, skippedDuplicates };
}

export interface StaggeredPreviewAssignment {
  id: number;
  platform: PublisherPlatform;
  game_key: string;
  short_title: string;
  media_type: PublisherMediaType;
  creative_id: string;
  slotIndex: number;
  scheduledAt: string;
}

export interface StaggeredPreviewPlatformSummary {
  platform: PublisherPlatform;
  count: number;
  immediate_count: number;
  staggered_count: number;
  first_at: string;
  last_at: string;
  game_keys: string[];
}

export interface StaggeredBatchPreviewResult {
  total_selected: number;
  approved_count: number;
  stagger_hours: number;
  now_cst: string;
  assignments: StaggeredPreviewAssignment[];
  skipped_duplicates: Array<{ id: number; platform: string; short_title: string; reason: string }>;
  per_platform_summary: StaggeredPreviewPlatformSummary[];
}

export function buildStaggeredPreviewSummary(input: {
  assignments: StaggeredPlanAssignment[];
  candidatesById: Map<number, Pick<WxChannelsPublishJobRecord, 'id' | 'platform' | 'game_key' | 'short_title' | 'media_type' | 'creative_id'>>;
  totalSelected: number;
  staggerHours: number;
  nowMs: number;
  skippedDuplicates: Array<{ id: number; platform: string; short_title: string; reason: string }>;
}): StaggeredBatchPreviewResult {
  const enriched: StaggeredPreviewAssignment[] = [];
  const byPlat = new Map<PublisherPlatform, StaggeredPreviewAssignment[]>();

  for (const a of input.assignments) {
    const job = input.candidatesById.get(a.id);
    const plat = cleanPlatform(a.platform);
    const item: StaggeredPreviewAssignment = {
      id: a.id,
      platform: plat,
      game_key: job?.game_key || a.game_key,
      short_title: job?.short_title || `#${a.id}`,
      media_type: job?.media_type || 'video',
      creative_id: job?.creative_id || '',
      slotIndex: a.slotIndex,
      scheduledAt: a.scheduledAt,
    };
    enriched.push(item);
    const arr = byPlat.get(plat) || [];
    arr.push(item);
    byPlat.set(plat, arr);
  }

  const perPlatformSummary: StaggeredPreviewPlatformSummary[] = [];
  for (const plat of PUBLISHER_PLATFORM_ORDER) {
    const list = byPlat.get(plat);
    if (!list || list.length === 0) continue;
    const immediateCount = list.filter((i) => !i.scheduledAt).length;
    const staggeredCount = list.length - immediateCount;
    const first = list[0];
    const last = list[list.length - 1];
    const gameKeys = Array.from(new Set(list.map((i) => i.game_key).filter(Boolean)));
    perPlatformSummary.push({
      platform: plat,
      count: list.length,
      immediate_count: immediateCount,
      staggered_count: staggeredCount,
      first_at: first.scheduledAt || '立即发送',
      last_at: last.scheduledAt || '立即发送',
      game_keys: gameKeys,
    });
  }

  // 按发射时间升序排列（立即发送优先，随后按 CST 时间先后），便于负责人直观审阅时间线
  enriched.sort((a, b) => {
    const ta = a.scheduledAt ? parseCstDateTimeMs(a.scheduledAt) ?? Number.MAX_SAFE_INTEGER : 0;
    const tb = b.scheduledAt ? parseCstDateTimeMs(b.scheduledAt) ?? Number.MAX_SAFE_INTEGER : 0;
    if (ta !== tb) return ta - tb;
    if (a.slotIndex !== b.slotIndex) return a.slotIndex - b.slotIndex;
    return PUBLISHER_PLATFORM_ORDER.indexOf(a.platform) - PUBLISHER_PLATFORM_ORDER.indexOf(b.platform);
  });

  return {
    total_selected: input.totalSelected,
    approved_count: enriched.length,
    stagger_hours: input.staggerHours,
    now_cst: formatCstDateTime(input.nowMs),
    assignments: enriched,
    skipped_duplicates: input.skippedDuplicates,
    per_platform_summary: perPlatformSummary,
  };
}

/**
 * 多平台协同分发模式独立适配规则（一份母片五端通吃，互不影响）：
 * - 微信视频号 / 抖音 / 快手 / B 站：保持 100% 全自动无人值守直发（publish_now / schedule）；
 * - 小红书：独立适配为安全草稿箱模式（draft），由 AI 完成去站外词、上传视频/图文与文案标签填单，
 *   负责人每天打开小红书 App 3 秒真机点发布，彻底规避「AI托管笔记」风控且完全不影响其他 4 平台自动化！
 *   （若负责人在小红书单平台抽屉中手动点「直发」，仍尊重单平台人工显式指令。）
 */
export function resolveMultiPlatformAutoMode(
  platform: PublisherPlatform,
  requestedMode: WxChannelsPublishMode = 'publish_now',
): WxChannelsPublishMode {
  if (platform === 'xiaohongshu') return 'draft';
  return requestedMode;
}

export function isActiveWxChannelsJobStatus(status: string): boolean {
  return status === 'running' || status === 'awaiting_scan';
}

export interface DeleteWxChannelsContentPieceInput {
  gameKey: string;
  creativeId?: string;
  jobIds?: number[];
  deleteCreative?: boolean;
}

export interface NormalizedDeletePieceTargets {
  gameKey: string;
  creativeId: string;
  jobIds: number[];
  deleteCreative: boolean;
}

export interface DeleteWxChannelsContentPieceResult {
  game_key: string;
  creative_id: string;
  deleted_jobs: number;
  deleted_creative: boolean;
}

export function normalizeDeletePieceTargets(
  input: DeleteWxChannelsContentPieceInput,
): NormalizedDeletePieceTargets {
  const rawGameKey = String(input.gameKey || '').trim();
  if (!rawGameKey) {
    throw new WxChannelsError('缺少 game_key 参数', 400);
  }
  const gameKey = resolveCanonicalGameKey(rawGameKey);
  const creativeId = cleanStr(input.creativeId, 128);
  const jobIds = Array.from(
    new Set(
      (input.jobIds || [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0),
    ),
  ).slice(0, 100);
  if (!creativeId && jobIds.length === 0) {
    throw new WxChannelsError('请提供 creative_id 或 job_ids 以定位待删除的内容', 400);
  }
  return {
    gameKey,
    creativeId,
    jobIds,
    deleteCreative: input.deleteCreative !== false,
  };
}
