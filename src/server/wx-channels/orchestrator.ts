import type mysql from 'mysql2/promise';

import { evaluateChannelSessionHealth } from '../../shared/channel-session-health';
import { ALL_GAMES, resolveCanonicalGameKey } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsOverviewResponse,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import { sanitizeXiaohongshuComplianceCopy } from '../../shared/publishing-copy-lint';
import { getMysqlPool } from '../db';
import { generateTier0PlatformCopy } from '../publishing-copywriter';
import { getRunnerStatusSummary } from '../release-runner';
import {
  createWxChannelsJob,
  getWxChannelsJob,
  listWxChannelsJobs,
  reviewAndDispatchWxChannelsJob,
} from './jobs';
import {
  cleanMediaType,
  cleanPlatform,
  cleanStr,
  defaultAccountKeyForPlatform,
  ensureWxChannelsTables,
  expireStaleJobs,
  listWxChannelsAccounts,
  mapJobRow,
  VALID_MODES,
  VALID_PLATFORMS,
  WxChannelsError,
} from './schema';
import {
  buildStaggeredPreviewSummary,
  evaluatePublishDuplicateGuard,
  formatCstDateTime,
  normalizeMediaUrlKey,
  parseCstDateTimeMs,
  planStaggeredBatchSchedule,
  resolveMultiPlatformAutoMode,
  type StaggeredBatchPreviewResult,
  type StaggeredPlanAssignment,
  type StaggeredPlanInputJob,
} from './scheduling';

async function prepareStaggeredBatchPlan(input: {
  jobIds?: number[];
  scope?: 'selected' | 'all_pending';
  gameKey?: string;
  staggerHours?: number;
  skipDuplicateTitles?: boolean;
}) {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const scope = input.scope === 'all_pending' ? 'all_pending' : 'selected';
  const staggerHours = Math.max(0, Math.min(24, Number(input.staggerHours || 0)));
  // 任何批量批准/预演默认开启 4 层防重复发布检查，绝不重复发表同片或同名视频
  const skipDup = input.skipDuplicateTitles !== false;
  const nowMs = Date.now();

  const candidates: WxChannelsPublishJobRecord[] = [];
  if (scope === 'all_pending') {
    const whereParts = [`action = 'publish_video'`, `status = 'pending_review'`];
    const params: unknown[] = [];
    if (input.gameKey && input.gameKey.trim()) {
      whereParts.push(`game_key = ?`);
      params.push(resolveCanonicalGameKey(input.gameKey));
    }
    const [pendingRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM wx_channels_publish_jobs WHERE ${whereParts.join(' AND ')} ORDER BY id ASC LIMIT 120`,
      params,
    );
    for (const row of pendingRows || []) {
      const existing = await getWxChannelsJob(Number(row.id));
      if (existing && existing.action === 'publish_video' && existing.status === 'pending_review') {
        candidates.push(existing);
      }
    }
  } else {
    const ids = Array.from(
      new Set((input.jobIds || []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)),
    ).slice(0, 120);
    for (const id of ids) {
      const existing = await getWxChannelsJob(id);
      if (!existing || existing.action !== 'publish_video') continue;
      if (existing.status !== 'pending_review' && existing.status !== 'failed') continue;
      candidates.push(existing);
    }
  }

  if (candidates.length === 0) {
    return {
      candidates,
      byId: new Map<number, WxChannelsPublishJobRecord>(),
      guardSkipped: [] as Array<{ id: number; platform: string; short_title: string; reason: string }>,
      plan: { assignments: [] as StaggeredPlanAssignment[], skippedDuplicates: [] as Array<{ id: number; platform: string; short_title: string; reason: string }> },
      staggerHours,
      nowMs,
      pool,
    };
  }

  const cutoff = nowMs - 30 * 86_400_000;
  const [recentJobRows, allAccounts] = await Promise.all([
    pool.query<mysql.RowDataPacket[]>(
      `SELECT id, game_key, platform, creative_id, video_url, short_title, status, publish_mode, scheduled_at, published_feed_id, finished_at, updated_at
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND (
            status IN ('running', 'awaiting_scan', 'queued')
            OR (status = 'succeeded' AND publish_mode <> 'draft' AND updated_at >= ?)
          )
        ORDER BY id DESC LIMIT 600`,
      [cutoff],
    ),
    listWxChannelsAccounts(),
  ]);
  const existingPlatformLatestSlotMs = new Map<string, number>();
  for (const r of recentJobRows[0] || []) {
    const plat = cleanPlatform(String(r.platform || 'wx_channels'));
    const status = String(r.status || '');
    const pMode = String(r.publish_mode || 'publish_now');
    let slotMs = 0;
    if (status === 'running' || status === 'awaiting_scan') {
      slotMs = nowMs;
    } else if (status === 'queued') {
      slotMs = parseCstDateTimeMs(String(r.scheduled_at || '')) ?? nowMs;
    } else if (status === 'succeeded' && pMode !== 'draft') {
      slotMs = Number(r.finished_at || r.updated_at || 0);
    }
    if (slotMs > 0) {
      const prev = existingPlatformLatestSlotMs.get(plat) || 0;
      if (slotMs > prev) existingPlatformLatestSlotMs.set(plat, slotMs);
    }
  }
  const platformJobsPool = (recentJobRows[0] || []).map((r) => ({
    id: Number(r.id),
    game_key: String(r.game_key || ''),
    platform: String(r.platform || 'wx_channels'),
    creative_id: String(r.creative_id || ''),
    video_url: String(r.video_url || ''),
    short_title: String(r.short_title || ''),
    status: String(r.status || ''),
    publish_mode: String(r.publish_mode || 'publish_now'),
    published_feed_id: String(r.published_feed_id || ''),
    updated_at: Number(r.updated_at || 0),
  }));
  const livePostsByPlat = new Map<PublisherPlatform, WxChannelsPostSummary[]>();
  for (const acc of allAccounts) {
    const p = cleanPlatform(acc.platform);
    const list = livePostsByPlat.get(p) || [];
    if (Array.isArray(acc.recent_posts)) list.push(...acc.recent_posts);
    livePostsByPlat.set(p, list);
  }

  const guardedCandidates: WxChannelsPublishJobRecord[] = [];
  const guardSkipped: Array<{ id: number; platform: string; short_title: string; reason: string }> = [];
  for (const cand of candidates) {
    const guard = evaluatePublishDuplicateGuard(
      {
        id: cand.id,
        game_key: cand.game_key,
        platform: cand.platform,
        creative_id: cand.creative_id,
        video_url: cand.video_url,
        short_title: cand.short_title,
        status: cand.status,
        publish_mode: cand.publish_mode,
      },
      platformJobsPool,
      livePostsByPlat.get(cand.platform) || [],
      { forceRepublish: false, checkTitleDup: skipDup },
    );
    if (guard.blocked) {
      guardSkipped.push({
        id: cand.id,
        platform: cand.platform,
        short_title: cand.short_title,
        reason: guard.reason,
      });
      continue;
    }
    guardedCandidates.push(cand);
    // 立即把已放行项加入内存池，杜绝同一批内有两条指向同一母片+同平台的重复单同时通过！
    platformJobsPool.push({
      id: cand.id,
      game_key: cand.game_key,
      platform: cand.platform,
      creative_id: cand.creative_id,
      video_url: cand.video_url,
      short_title: cand.short_title,
      status: 'queued',
      publish_mode: 'publish_now',
      published_feed_id: '',
      updated_at: nowMs,
    });
  }

  const plan = planStaggeredBatchSchedule(
    guardedCandidates.map((c) => ({
      id: c.id,
      platform: c.platform,
      game_key: c.game_key,
      short_title: c.short_title,
      publish_mode: c.publish_mode,
    })),
    {
      nowMs,
      staggerHours,
      existingPlatformLatestSlotMs,
      skipDuplicateTitles: false, // 已由上方更严格的 4 层防重器统一把关
      platformMinStaggerHours: { xiaohongshu: 8 },
      humanJitter: true,
    },
  );

  const byId = new Map(guardedCandidates.map((c) => [c.id, c]));
  return { candidates, byId, guardSkipped, plan, staggerHours, nowMs, pool };
}

/**
 * 纯只读「一键智能错峰放量」排期预演（零数据库写操作）：
 * - 复用与真实批量审批完全一致的 4 层防重闸门 + 跨游戏轮询穿插 + 黄金时段错峰算法；
 * - 供 Web 端「智能错峰排期预演与发射台」弹窗在老板点击确认前透明展示每一条的精确发射时间与防重拦截原因。
 */
export async function previewStaggeredBatchSchedule(input: {
  jobIds?: number[];
  scope?: 'selected' | 'all_pending';
  gameKey?: string;
  staggerHours?: number;
  skipDuplicateTitles?: boolean;
}): Promise<StaggeredBatchPreviewResult> {
  const { candidates, byId, guardSkipped, plan, staggerHours, nowMs } = await prepareStaggeredBatchPlan({
    ...input,
    staggerHours: input.staggerHours ?? 4,
  });
  return buildStaggeredPreviewSummary({
    assignments: plan.assignments,
    candidatesById: byId,
    totalSelected: candidates.length,
    staggerHours,
    nowMs,
    skippedDuplicates: [...guardSkipped, ...plan.skippedDuplicates],
  });
}

export async function batchApproveWxChannelsJobs(input: {
  jobIds?: number[];
  scope?: 'selected' | 'all_pending';
  gameKey?: string;
  publishMode?: WxChannelsPublishMode;
  staggerHours?: number;
  skipDuplicateTitles?: boolean;
  actor?: string;
}): Promise<{
  approved: number;
  skipped_duplicates: Array<{ id: number; platform: string; short_title: string; reason: string }>;
  stagger_hours: number;
  jobs: WxChannelsPublishJobRecord[];
}> {
  const { byId, guardSkipped, plan, staggerHours, pool } = await prepareStaggeredBatchPlan(input);
  if (plan.assignments.length === 0) {
    return {
      approved: 0,
      skipped_duplicates: [...guardSkipped, ...plan.skippedDuplicates],
      stagger_hours: staggerHours,
      jobs: [],
    };
  }

  const jobs: WxChannelsPublishJobRecord[] = [];

  for (const item of plan.assignments) {
    const existing = byId.get(item.id);
    if (!existing) continue;
    const baseMode: WxChannelsPublishMode =
      staggerHours > 0
        ? item.publishMode
        : input.publishMode || (existing.publish_mode === 'schedule' ? 'schedule' : 'publish_now');
    const targetMode = resolveMultiPlatformAutoMode(existing.platform, baseMode);
    const xhsCleaned =
      existing.platform === 'xiaohongshu'
        ? sanitizeXiaohongshuComplianceCopy({
            short_title: existing.short_title,
            description: existing.description,
            tags: existing.tags,
            pinned_comment: existing.pinned_comment,
          })
        : null;
    try {
      const updated = await reviewAndDispatchWxChannelsJob({
        id: item.id,
        decision: existing.platform === 'xiaohongshu' ? 'to_draft' : existing.status === 'failed' ? 'retry' : 'approve',
        publish_mode: targetMode,
        scheduled_at: existing.platform === 'xiaohongshu' ? '' : staggerHours > 0 ? item.scheduledAt : '',
        allow_staggered_schedule: existing.platform !== 'xiaohongshu' && staggerHours > 0,
        ...(xhsCleaned
          ? {
              short_title: xhsCleaned.short_title,
              description: xhsCleaned.description,
              tags: xhsCleaned.tags,
              pinned_comment: xhsCleaned.pinned_comment,
            }
          : {}),
        actor: input.actor || (staggerHours > 0 ? `负责人智能错峰批准(${staggerHours}h)` : '负责人批量批准'),
      });
      if (updated) {
        if (existing.platform !== 'xiaohongshu' && staggerHours > 0 && item.scheduledAt) {
          await pool.query(
            `UPDATE wx_channels_publish_jobs SET step_text = ? WHERE id = ? AND status = 'queued'`,
            [`⏰ 智能错峰排期：将于 ${item.scheduledAt} 自动发片（跨游穿插·防判重）`, item.id],
          );
          updated.step_text = `⏰ 智能错峰排期：将于 ${item.scheduledAt} 自动发片（跨游穿插·防判重）`;
        }
        jobs.push(updated);
      }
    } catch (err) {
      if (err instanceof WxChannelsError && err.statusCode === 409) {
        guardSkipped.push({
          id: existing.id,
          platform: existing.platform,
          short_title: existing.short_title,
          reason: err.message,
        });
      } else {
        throw err;
      }
    }
  }
  return {
    approved: jobs.length,
    skipped_duplicates: [...guardSkipped, ...plan.skippedDuplicates],
    stagger_hours: staggerHours,
    jobs,
  };
}

export interface PublishPieceAllPlatformsInput {
  game_key: string;
  creative_id?: string;
  media_type?: PublisherMediaType;
  video_url?: string;
  cover_url?: string;
  image_urls?: string[];
  title?: string;
  summary?: string;
  platforms?: PublisherPlatform[];
  actor?: string;
}

export interface PublishPieceAllPlatformsResult {
  ok: true;
  game_key: string;
  creative_id: string;
  launched_count: number;
  skipped_published_count: number;
  skipped_active_count: number;
  launched: Array<{
    platform: PublisherPlatform;
    platform_label: string;
    job_id: number;
    short_title: string;
    created_new: boolean;
  }>;
  skipped_published: Array<{
    platform: PublisherPlatform;
    platform_label: string;
    job_id?: number;
    reason: string;
  }>;
  skipped_active: Array<{
    platform: PublisherPlatform;
    platform_label: string;
    job_id?: number;
    reason: string;
  }>;
  failed_platforms: Array<{
    platform: PublisherPlatform;
    platform_label: string;
    error: string;
  }>;
  summary_text: string;
}

/**
 * 老板看片后真正的「一键全平台发」原子编排器：
 * - 自动覆盖该母片全部适用平台（视频：微信视频号 / 抖音 / 快手 / 小红书 / B 站；图文：小红书）；
 * - 逐平台执行 4 层零重复防线：已发表 / 官方账号已有线上作品 / 正在执行中或排队中 -> 一律精准跳过绝不重复发；
 * - 仅对真正未发平台（含缺失平台、待批准、上次失败）：缺失平台自动生成 S 级原生文案并建单入队，已有草稿/失败单直接复用原单入队！
 */
export async function publishPieceAcrossAllPlatforms(
  input: PublishPieceAllPlatformsInput,
): Promise<PublishPieceAllPlatformsResult> {
  await ensureWxChannelsTables();
  const gameKey = resolveCanonicalGameKey(input.game_key || 'biehuang');
  const mediaType = cleanMediaType(input.media_type);
  const creativeId = cleanStr(input.creative_id, 128);
  const videoUrl = cleanStr(input.video_url, 512);
  const coverUrl = cleanStr(input.cover_url, 512);
  const imageUrls = Array.isArray(input.image_urls)
    ? input.image_urls.map((u) => cleanStr(u, 512)).filter(Boolean).slice(0, 18)
    : [];
  if (mediaType === 'video' && !videoUrl) {
    throw new WxChannelsError('缺少 video_url，无法执行一键全平台发布', 400);
  }
  if (mediaType === 'images' && imageUrls.length === 0) {
    throw new WxChannelsError('缺少 image_urls，无法执行图文发布', 400);
  }

  const defaultPlatforms: PublisherPlatform[] =
    mediaType === 'images' ? ['xiaohongshu'] : [...PUBLISHER_PLATFORM_ORDER];
  const requestedPlats =
    Array.isArray(input.platforms) && input.platforms.length > 0
      ? Array.from(new Set(input.platforms.filter((p) => VALID_PLATFORMS.has(p))))
      : defaultPlatforms;
  const targetPlatforms = requestedPlats.filter((p) => defaultPlatforms.includes(p));

  const gameMeta = ALL_GAMES.find((g) => g.gameKey === gameKey);
  const displayName = gameMeta?.displayName || gameKey;
  const wechatAppId = gameMeta?.wechatAppId || '';
  const actor = cleanStr(input.actor || '负责人一键全平台发', 64);

  const pool = await getMysqlPool();
  const cutoff = Date.now() - 30 * 86_400_000;
  const [jobRows, accounts] = await Promise.all([
    pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND (
            game_key = ?
            OR status IN ('running', 'awaiting_scan', 'queued')
            OR (status = 'succeeded' AND publish_mode <> 'draft' AND updated_at >= ?)
          )
        ORDER BY id DESC LIMIT 600`,
      [gameKey, cutoff],
    ),
    listWxChannelsAccounts(),
  ]);

  const allJobs = (jobRows[0] || []).map((r) => mapJobRow(r, { omitLargeImages: true }));
  const accountByPlat = new Map<PublisherPlatform, WxChannelsAccountRecord>();
  const livePostsByPlat = new Map<PublisherPlatform, WxChannelsPostSummary[]>();
  for (const acc of accounts) {
    const p = cleanPlatform(acc.platform);
    if (!accountByPlat.has(p)) accountByPlat.set(p, acc);
    const list = livePostsByPlat.get(p) || [];
    if (Array.isArray(acc.recent_posts)) list.push(...acc.recent_posts);
    livePostsByPlat.set(p, list);
  }

  const vUrlKey = normalizeMediaUrlKey(videoUrl);
  const isSamePieceJob = (j: WxChannelsPublishJobRecord) => {
    if (resolveCanonicalGameKey(j.game_key) !== gameKey) return false;
    const jUrlKey = normalizeMediaUrlKey(j.video_url);
    return Boolean((creativeId && j.creative_id && creativeId === j.creative_id) || (vUrlKey && jUrlKey && vUrlKey === jUrlKey));
  };

  const launched: PublishPieceAllPlatformsResult['launched'] = [];
  const skippedPublished: PublishPieceAllPlatformsResult['skipped_published'] = [];
  const skippedActive: PublishPieceAllPlatformsResult['skipped_active'] = [];
  const failedPlatforms: PublishPieceAllPlatformsResult['failed_platforms'] = [];

  for (const plat of targetPlatforms) {
    const pLabel = PUBLISHER_PLATFORM_META[plat]?.shortLabel || plat;
    const platJobs = allJobs.filter((j) => j.platform === plat);
    const pieceJobsOnPlat = platJobs.filter(isSamePieceJob);

    // 小红书安全草稿箱防重：若本片已成功上传至小红书草稿箱，一键全平台发时不再重复上传草稿
    if (plat === 'xiaohongshu') {
      const existingDraft = pieceJobsOnPlat.find((j) => j.status === 'succeeded' && j.publish_mode === 'draft');
      if (existingDraft) {
        skippedPublished.push({
          platform: plat,
          platform_label: pLabel,
          job_id: existingDraft.id,
          reason: `小红书已存入安全草稿箱 (#${existingDraft.id})，打开小红书 App 即可一键发布`,
        });
        continue;
      }
    }

    // 优先找一条已有的同片任务（按状态优先级；含已存草稿未正式发布的单子）
    const reusable =
      pieceJobsOnPlat.find((j) => j.status === 'pending_review') ||
      pieceJobsOnPlat.find((j) => j.status === 'failed') ||
      (plat !== 'xiaohongshu'
        ? pieceJobsOnPlat.find((j) => j.status === 'succeeded' && j.publish_mode === 'draft')
        : undefined) ||
      pieceJobsOnPlat.find((j) => j.status === 'rejected' || j.status === 'cancelled') ||
      null;

    // 预检（0ms，不浪费文案生成调用）：先以片源标识 creative_id / video_url + 已有标题过 4 层防重闸门
    const initialTitle = reusable?.short_title || cleanStr(input.title, 64);
    const preGuard = evaluatePublishDuplicateGuard(
      {
        id: reusable?.id,
        game_key: gameKey,
        platform: plat,
        creative_id: creativeId,
        video_url: videoUrl,
        short_title: initialTitle,
        status: reusable?.status,
        publish_mode: reusable?.publish_mode,
      },
      platJobs,
      livePostsByPlat.get(plat) || [],
      { forceRepublish: false, checkTitleDup: true },
    );
    if (preGuard.blocked) {
      if (preGuard.category === 'already_active') {
        skippedActive.push({
          platform: plat,
          platform_label: pLabel,
          job_id: preGuard.existing_job_id,
          reason: preGuard.reason,
        });
      } else {
        skippedPublished.push({
          platform: plat,
          platform_label: pLabel,
          job_id: preGuard.existing_job_id,
          reason: preGuard.reason,
        });
      }
      continue;
    }

    // 仅对确认需要新建单子的平台生成 S 级原生文案，并再以生成标题复核一次 Layer 3/4 标题防重
    let generatedCopy: Awaited<ReturnType<typeof generateTier0PlatformCopy>> | null = null;
    if (!reusable) {
      generatedCopy = await generateTier0PlatformCopy({
        game_key: gameKey,
        platform: plat,
        media_type: mediaType,
        creative_id: creativeId || undefined,
        piece_title: input.title,
        piece_summary: input.summary,
        prefer_fast: true,
      });
      const postCopyGuard = evaluatePublishDuplicateGuard(
        {
          game_key: gameKey,
          platform: plat,
          creative_id: creativeId,
          video_url: videoUrl,
          short_title: generatedCopy.short_title,
        },
        platJobs,
        livePostsByPlat.get(plat) || [],
        { forceRepublish: false, checkTitleDup: true },
      );
      if (postCopyGuard.blocked) {
        if (postCopyGuard.category === 'already_active') {
          skippedActive.push({
            platform: plat,
            platform_label: pLabel,
            job_id: postCopyGuard.existing_job_id,
            reason: postCopyGuard.reason,
          });
        } else {
          skippedPublished.push({
            platform: plat,
            platform_label: pLabel,
            job_id: postCopyGuard.existing_job_id,
            reason: postCopyGuard.reason,
          });
        }
        continue;
      }
    }

    try {
      const accountKey =
        accountByPlat.get(plat)?.account_key ||
        reusable?.account_key ||
        defaultAccountKeyForPlatform(plat);

      const targetMode = resolveMultiPlatformAutoMode(plat, 'publish_now');

      if (reusable) {
        const updated = await reviewAndDispatchWxChannelsJob({
          id: reusable.id,
          decision:
            plat === 'xiaohongshu'
              ? 'to_draft'
              : reusable.status === 'failed' || reusable.status === 'succeeded'
                ? 'retry'
                : 'approve',
          publish_mode: targetMode,
          account_key: accountKey,
          actor,
        });
        if (updated) {
          launched.push({
            platform: plat,
            platform_label: pLabel,
            job_id: updated.id,
            short_title: updated.short_title,
            created_new: false,
          });
        }
      } else {
        const copy =
          generatedCopy ||
          (await generateTier0PlatformCopy({
            game_key: gameKey,
            platform: plat,
            media_type: mediaType,
            creative_id: creativeId || undefined,
            piece_title: input.title,
            piece_summary: input.summary,
            prefer_fast: true,
          }));
        const created = await createWxChannelsJob({
          platform: plat,
          media_type: mediaType,
          game_key: gameKey,
          account_key: accountKey,
          creative_id: creativeId,
          action: 'publish_video',
          publish_mode: targetMode,
          video_url: videoUrl,
          cover_url: coverUrl,
          image_urls: imageUrls,
          short_title: copy.short_title,
          description: copy.description,
          tags: copy.tags,
          gift_code: copy.gift_code,
          pinned_comment: plat === 'xiaohongshu' ? '' : copy.pinned_comment,
          mount_minigame_name: plat === 'wx_channels' ? displayName : '',
          mount_minigame_appid: plat === 'wx_channels' ? wechatAppId : '',
          require_minigame_mount: false,
          declare_original: false,
          auto_queue: true,
          actor,
        });
        // 并发双击兜底：若 createWxChannelsJob 命中已存在已发/执行中记录而幂等返回，按跳过计入而非误报新建
        if (created.status === 'succeeded' && created.publish_mode !== 'draft') {
          skippedPublished.push({
            platform: plat,
            platform_label: pLabel,
            job_id: created.id,
            reason: `该片已在${pLabel}正式发表 (#${created.id})，防重自动跳过`,
          });
        } else if (created.status === 'running' || created.status === 'awaiting_scan') {
          skippedActive.push({
            platform: plat,
            platform_label: pLabel,
            job_id: created.id,
            reason: `该片正在${pLabel}执行中 (#${created.id})，防重自动跳过`,
          });
        } else {
          launched.push({
            platform: plat,
            platform_label: pLabel,
            job_id: created.id,
            short_title: created.short_title,
            created_new: true,
          });
        }
      }
    } catch (err) {
      if (err instanceof WxChannelsError && err.statusCode === 409) {
        skippedPublished.push({
          platform: plat,
          platform_label: pLabel,
          reason: err.message,
        });
      } else {
        failedPlatforms.push({
          platform: plat,
          platform_label: pLabel,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const parts: string[] = [];
  if (launched.length > 0) {
    parts.push(`🚀 已派发 ${launched.length} 平台（${launched.map((x) => x.platform_label).join('、')}）`);
  }
  if (skippedPublished.length > 0) {
    parts.push(
      `🛡️ 防重跳过 ${skippedPublished.length} 个已发平台（${skippedPublished.map((x) => x.platform_label).join('、')}）`,
    );
  }
  if (skippedActive.length > 0) {
    parts.push(
      `⏳ 跳过 ${skippedActive.length} 个执行中平台（${skippedActive.map((x) => x.platform_label).join('、')}）`,
    );
  }
  if (failedPlatforms.length > 0) {
    parts.push(`⚠️ ${failedPlatforms.length} 平台派发异常`);
  }

  return {
    ok: true,
    game_key: gameKey,
    creative_id: creativeId,
    launched_count: launched.length,
    skipped_published_count: skippedPublished.length,
    skipped_active_count: skippedActive.length,
    launched,
    skipped_published: skippedPublished,
    skipped_active: skippedActive,
    failed_platforms: failedPlatforms,
    summary_text: parts.join(' · ') || '全平台均已覆盖，无需重复发送',
  };
}

export async function getWxChannelsOverview(gameKey?: string): Promise<WxChannelsOverviewResponse> {
  await ensureWxChannelsTables();
  await expireStaleJobs().catch(() => {});
  // 严格拆分「视频/图文发布任务」与「扫码绑定/数据同步日志」两条查询配额，
  // 杜绝全局跨游戏 bind_login/sync_account 挤占 LIMIT 导致早期已发视频被截断而显示为「未排期/没发」。
  const [runnerSummary, accounts, videoJobs, accountJobs] = await Promise.all([
    getRunnerStatusSummary(),
    listWxChannelsAccounts(),
    listWxChannelsJobs({
      gameKey,
      actions: ['publish_video'],
      limit: 300,
      omitLargeImages: true,
      skipExpire: true,
    }),
    listWxChannelsJobs({
      actions: ['bind_login', 'sync_account'],
      limit: 25,
      omitLargeImages: true,
      skipExpire: true,
    }),
  ]);

  const seenIds = new Set<number>();
  const jobs = [...videoJobs, ...accountJobs]
    .filter((j) => {
      if (seenIds.has(j.id)) return false;
      seenIds.add(j.id);
      return true;
    })
    .sort((a, b) => b.id - a.id);

  const pool = await getMysqlPool();
  const [loginRows, queuedRows] = await Promise.all([
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT platform, MAX(COALESCE(finished_at, updated_at)) AS last_login_at
           FROM wx_channels_publish_jobs
          WHERE action = 'bind_login' AND status = 'succeeded'
          GROUP BY platform`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT platform,
                COUNT(1) AS queued_cnt,
                MIN(CASE WHEN scheduled_at <> '' THEN scheduled_at ELSE NULL END) AS next_scheduled_at
           FROM wx_channels_publish_jobs
          WHERE action = 'publish_video' AND status IN ('queued', 'running', 'awaiting_scan')
          GROUP BY platform`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
  ]);

  const lastLoginByPlatform = new Map<string, number>();
  for (const r of loginRows) {
    const plat = String(r.platform || '').trim();
    const ts = Number(r.last_login_at || 0);
    if (plat && ts > 0) lastLoginByPlatform.set(plat, ts);
  }
  const queuedByPlatform = new Map<string, { count: number; nextAt: string }>();
  for (const r of queuedRows) {
    const plat = String(r.platform || '').trim();
    if (!plat) continue;
    queuedByPlatform.set(plat, {
      count: Number(r.queued_cnt || 0),
      nextAt: String(r.next_scheduled_at || '').trim(),
    });
  }

  const nowMs = Date.now();
  const enrichedAccounts = accounts.map((acc) => {
    const lastLoginAt = lastLoginByPlatform.get(acc.platform) ?? null;
    const qInfo = queuedByPlatform.get(acc.platform) || { count: 0, nextAt: '' };
    const health = evaluateChannelSessionHealth({
      platform: acc.platform,
      session_alive: acc.session_alive,
      cookie_ttl_summary: acc.cookie_ttl_summary,
      last_login_at: lastLoginAt,
      last_synced_at: acc.last_synced_at,
      last_error: acc.last_error,
      next_scheduled_job_at: qInfo.nextAt,
      queued_jobs_count: qInfo.count,
      nowMs,
    });
    return {
      ...acc,
      last_login_at: lastLoginAt,
      next_scheduled_job_at: qInfo.nextAt,
      queued_jobs_count: qInfo.count,
      session_health: health,
    };
  });

  return {
    ok: true,
    runner_online: runnerSummary.online,
    online_runners: runnerSummary.runners
      .filter((r) => r.online)
      .map((r) => ({
        runner_id: r.runner_id,
        hostname: r.hostname,
        platforms: r.platforms,
        busy_job_id: r.busy_job_id,
        last_heartbeat_at: r.last_heartbeat_at,
      })),
    accounts: enrichedAccounts,
    jobs,
  };
}
