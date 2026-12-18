import type mysql from 'mysql2/promise';

import { resolveCanonicalGameKey } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import {
  hasXiaohongshuComplianceRisk,
  sanitizeXiaohongshuComplianceCopy,
} from '../../shared/publishing-copy-lint';
import { getMysqlPool } from '../db';
import {
  cleanAccountKey,
  cleanPlatform,
  cleanStr,
  defaultAccountKeyForPlatform,
  ensureWxChannelsTables,
  listWxChannelsAccounts,
  mapJobRow,
} from './schema';
import {
  computeGoldenHourSlotMs,
  defaultStaggerHoursForPlatform,
  evaluatePublishDuplicateGuard,
  formatCstDateTime,
  isAuthSessionFailureError,
  normalizeMediaUrlKey,
  parseCstDateTimeMs,
  planOfflineRecoveryReschedule,
  snapToGoldenHourMs,
  type PublishDuplicateGuardCandidate,
  type PublishDuplicateGuardResult,
} from './scheduling';

export async function checkServerPublishDuplicateGuard(
  candidate: PublishDuplicateGuardCandidate,
  opts: { forceRepublish?: boolean; checkTitleDup?: boolean } = {},
): Promise<PublishDuplicateGuardResult> {
  const pool = await getMysqlPool();
  const plat = cleanPlatform(candidate.platform);
  const cutoff = Date.now() - 30 * 86_400_000;
  const [jobRows, accounts] = await Promise.all([
    pool.query<mysql.RowDataPacket[]>(
      `SELECT id, game_key, platform, creative_id, video_url, short_title, status, publish_mode, published_feed_id, updated_at
         FROM wx_channels_publish_jobs
        WHERE platform = ? AND action = 'publish_video'
          AND (
            status IN ('running', 'awaiting_scan', 'queued')
            OR (status = 'succeeded' AND publish_mode <> 'draft' AND (game_key = ? OR updated_at >= ?))
          )
        ORDER BY id DESC LIMIT 400`,
      [plat, resolveCanonicalGameKey(candidate.game_key), cutoff],
    ),
    listWxChannelsAccounts(),
  ]);
  const platformJobs = (jobRows[0] || []).map((r) => ({
    id: Number(r.id),
    game_key: String(r.game_key || ''),
    platform: String(r.platform || plat),
    creative_id: String(r.creative_id || ''),
    video_url: String(r.video_url || ''),
    short_title: String(r.short_title || ''),
    status: String(r.status || ''),
    publish_mode: String(r.publish_mode || 'publish_now'),
    published_feed_id: String(r.published_feed_id || ''),
    updated_at: Number(r.updated_at || 0),
  }));
  const livePosts: WxChannelsPostSummary[] = [];
  for (const acc of accounts) {
    if (cleanPlatform(acc.platform) === plat && Array.isArray(acc.recent_posts)) {
      livePosts.push(...acc.recent_posts);
    }
  }
  return evaluatePublishDuplicateGuard(candidate, platformJobs, livePosts, opts);
}

export interface RecoverOfflineJobsResult {
  platform: PublisherPlatform;
  account_key: string;
  recovered_failed: number;
  restaggered_overdue: number;
  skipped_duplicates: number;
  items: Array<{
    id: number;
    game_key: string;
    short_title: string;
    prev_status: string;
    prev_scheduled_at: string;
    next_scheduled_at: string;
    immediate: boolean;
  }>;
}

/**
 * 账号扫码恢复在线后，自动捞回该平台因登录失效/扫码超时失败的片子 + 积压已过期排队片，
 * 经防重校验后按黄金时段 4h 错峰安全补排，彻底避免漏发与扎堆突发连发。
 */
export async function recoverOfflinePublishingJobsForPlatform(
  platform: PublisherPlatform,
  accountKey?: string,
  opts?: { staggerHours?: number; lookbackDays?: number },
): Promise<RecoverOfflineJobsResult> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const plat = cleanPlatform(platform);
  const accKey = cleanAccountKey(accountKey || defaultAccountKeyForPlatform(plat));
  const now = Date.now();
  const baseStaggerHours = Math.max(1, Math.min(24, Number(opts?.staggerHours) || 4));
  // 按五平台官号养号节奏设置最小安全间隔（抖音≥22h、快手≥6h、小红书≥10h、B站≥24h、视频号≥4h）
  const staggerHours = Math.max(baseStaggerHours, defaultStaggerHoursForPlatform(plat));
  const lookbackMs = Math.max(1, Math.min(14, Number(opts?.lookbackDays) || 7)) * 86_400_000;
  const failedCutoff = now - lookbackMs;

  const [rawRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_publish_jobs
      WHERE platform = ?
        AND account_key = ?
        AND action = 'publish_video'
        AND (
          status = 'queued'
          OR (status = 'failed' AND updated_at >= ?)
        )
      ORDER BY id ASC`,
    [plat, accKey, failedCutoff],
  );

  const authFailedJobs: WxChannelsPublishJobRecord[] = [];
  const overdueQueuedJobs: WxChannelsPublishJobRecord[] = [];
  const healthyFutureSlotsMs: number[] = [];

  for (const r of rawRows) {
    const job = mapJobRow(r, { omitLargeImages: true });
    if (job.status === 'failed') {
      if (isAuthSessionFailureError(job.error_message)) {
        authFailedJobs.push(job);
      }
      continue;
    }
    if (job.status === 'queued') {
      const schedMs = parseCstDateTimeMs(job.scheduled_at);
      if (schedMs === null) {
        // 无定时说明本就是立即发布单，视为当下占用槽位
        healthyFutureSlotsMs.push(now);
      } else if (schedMs > now) {
        healthyFutureSlotsMs.push(schedMs);
      } else if (schedMs <= now - 10 * 60_000 || String(job.step_text || '').includes('自动冻结')) {
        overdueQueuedJobs.push(job);
      } else {
        // 刚刚到点（10 分钟内）的正常单，不干扰
        healthyFutureSlotsMs.push(schedMs);
      }
    }
  }

  // 若无登录失败单，且过期积压队列 <= 1 条且未被冻结，无需重排（保持正常秒级认领）
  const hasFrozenOverdue = overdueQueuedJobs.some((j) => String(j.step_text || '').includes('自动冻结'));
  const toRecoverRaw: WxChannelsPublishJobRecord[] = [
    ...authFailedJobs,
    ...(overdueQueuedJobs.length >= 2 || hasFrozenOverdue || authFailedJobs.length > 0 ? overdueQueuedJobs : []),
  ];

  if (toRecoverRaw.length === 0) {
    return {
      platform: plat,
      account_key: accKey,
      recovered_failed: 0,
      restaggered_overdue: 0,
      skipped_duplicates: 0,
      items: [],
    };
  }

  // 查询该平台最近一次已正式发表时间，防止刚发完又紧贴补发
  const [recentSuccessRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT MAX(COALESCE(finished_at, updated_at)) AS latest_ms
       FROM wx_channels_publish_jobs
      WHERE platform = ?
        AND account_key = ?
        AND action = 'publish_video'
        AND status = 'succeeded'
        AND publish_mode <> 'draft'`,
    [plat, accKey],
  );
  const latestSuccessMs = Number(recentSuccessRows[0]?.latest_ms || 0);
  if (latestSuccessMs > 0) {
    healthyFutureSlotsMs.push(latestSuccessMs);
  }

  // 防重闸门：确认待补发片子期间未被手动或其它任务发出，且同批内不重复排期
  const verifiedCandidates: WxChannelsPublishJobRecord[] = [];
  const seenPieceKeys = new Set<string>();
  let skippedDuplicates = 0;
  for (const job of toRecoverRaw) {
    const pieceKey = `${resolveCanonicalGameKey(job.game_key)}::${cleanStr(job.creative_id, 128) || normalizeMediaUrlKey(job.video_url || '') || `job_${job.id}`}`;
    if (seenPieceKeys.has(pieceKey)) {
      skippedDuplicates += 1;
      await pool.query(
        `UPDATE wx_channels_publish_jobs
            SET status = 'cancelled',
                step_text = ?,
                finished_at = ?,
                updated_at = ?
          WHERE id = ?`,
        [cleanStr('🛡️ 补发前防重拦截：同批已有相同片子待补发，自动合并去重', 255), now, now, job.id],
      );
      continue;
    }
    const guard = await checkServerPublishDuplicateGuard({
      id: job.id,
      game_key: job.game_key,
      platform: plat,
      creative_id: job.creative_id,
      video_url: job.video_url,
      short_title: job.short_title,
      publish_mode: job.publish_mode,
    }).catch(() => ({ blocked: false, category: 'none' as const, reason: '' }));
    if (
      guard.blocked &&
      (guard.category === 'already_published' ||
        guard.category === 'live_feed_exists' ||
        (guard.category === 'already_active' && guard.existing_job_id !== job.id))
    ) {
      skippedDuplicates += 1;
      await pool.query(
        `UPDATE wx_channels_publish_jobs
            SET status = 'cancelled',
                step_text = ?,
                finished_at = ?,
                updated_at = ?
          WHERE id = ?`,
        [cleanStr(`🛡️ 补发前防重拦截：${guard.reason}`, 255), now, now, job.id],
      );
      continue;
    }
    seenPieceKeys.add(pieceKey);
    verifiedCandidates.push(job);
  }

  const plan = planOfflineRecoveryReschedule(
    verifiedCandidates.map((j) => ({
      id: j.id,
      platform: j.platform,
      game_key: j.game_key,
      short_title: j.short_title,
      status: j.status,
      scheduled_at: j.scheduled_at,
      error_message: j.error_message,
      publish_mode: j.publish_mode,
    })),
    {
      nowMs: now,
      existingSlotTimestampsMs: healthyFutureSlotsMs,
      staggerHours,
    },
  );

  const byId = new Map(verifiedCandidates.map((j) => [j.id, j]));
  let recoveredFailed = 0;
  let restaggeredOverdue = 0;
  const items: RecoverOfflineJobsResult['items'] = [];

  for (const a of plan) {
    const src = byId.get(a.id);
    if (!src) continue;
    const stepText = a.immediate
      ? '🔄 账号续期成功，已自动捞回并立即补发'
      : `🔄 账号续期成功，已自动错峰补排至 ${a.next_scheduled_at}`;
    await pool.query(
      `UPDATE wx_channels_publish_jobs
          SET status = 'queued',
              publish_mode = 'publish_now',
              scheduled_at = ?,
              error_message = '',
              scan_hint = '',
              qr_image_data_url = NULL,
              finished_at = NULL,
              step_text = ?,
              updated_at = ?
        WHERE id = ?`,
      [a.next_scheduled_at, stepText, now, a.id],
    );
    if (src.status === 'failed') recoveredFailed += 1;
    else restaggeredOverdue += 1;
    items.push({
      id: a.id,
      game_key: src.game_key,
      short_title: src.short_title,
      prev_status: a.prev_status,
      prev_scheduled_at: a.prev_scheduled_at,
      next_scheduled_at: a.next_scheduled_at,
      immediate: a.immediate,
    });
  }

  return {
    platform: plat,
    account_key: accKey,
    recovered_failed: recoveredFailed,
    restaggered_overdue: restaggeredOverdue,
    skipped_duplicates: skippedDuplicates,
    items,
  };
}

export async function recoverAllOnlinePlatformsOverdueJobs(): Promise<{
  total_recovered_failed: number;
  total_restaggered_overdue: number;
  total_skipped_duplicates: number;
  platforms: RecoverOfflineJobsResult[];
}> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const [acctRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, account_key FROM wx_channels_accounts WHERE session_alive = 1`,
  );
  const results: RecoverOfflineJobsResult[] = [];
  for (const r of acctRows) {
    const plat = cleanPlatform(String(r.platform || 'wx_channels'));
    const accKey = cleanAccountKey(String(r.account_key || ''));
    const res = await recoverOfflinePublishingJobsForPlatform(plat, accKey);
    results.push(res);
  }
  return {
    total_recovered_failed: results.reduce((s, x) => s + x.recovered_failed, 0),
    total_restaggered_overdue: results.reduce((s, x) => s + x.restaggered_overdue, 0),
    total_skipped_duplicates: results.reduce((s, x) => s + x.skipped_duplicates, 0),
    platforms: results,
  };
}

/**
 * 一键合规净化小红书排队/待审队列：
 * 1) 全量清除标题/正文/标签/首评中的「微信/搜一搜/小程序/指路」站外引流词；
 * 2) mode='draft'：切换为「安全草稿箱模式」（AI 自动上传素材并填好文案，负责人打开小红书 App 3 秒真机点发布，彻底规避「AI托管笔记」风控）；
 * 3) mode='stagger_safe'：保持自动直发，但自动拉宽至 ≥8h 间隔（每日最多 1–2 篇）+ 拟人随机分钟抖动（消除 :00 整点指纹）。
 */
export async function sanitizeXiaohongshuQueueJobs(opts: {
  mode?: 'draft' | 'stagger_safe';
} = {}): Promise<{
  mode: 'draft' | 'stagger_safe';
  scanned: number;
  sanitized_copy_count: number;
  updated_count: number;
  items: Array<{
    id: number;
    game_key: string;
    short_title: string;
    publish_mode: WxChannelsPublishMode;
    scheduled_at: string;
    copy_cleaned: boolean;
  }>;
}> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const mode = opts.mode === 'stagger_safe' ? 'stagger_safe' : 'draft';
  const now = Date.now();

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_publish_jobs
      WHERE platform = 'xiaohongshu'
        AND action = 'publish_video'
        AND status IN ('queued', 'pending_review')
      ORDER BY CASE WHEN scheduled_at IS NULL OR scheduled_at = '' THEN 0 ELSE 1 END, scheduled_at ASC, id ASC`,
  );

  const jobs = rows.map((r) => mapJobRow(r, { omitLargeImages: true }));
  let sanitizedCopyCount = 0;
  let updatedCount = 0;
  const items: Array<{
    id: number;
    game_key: string;
    short_title: string;
    publish_mode: WxChannelsPublishMode;
    scheduled_at: string;
    copy_cleaned: boolean;
  }> = [];

  // 计算 stagger_safe 时的 8h + 拟人分钟抖动槽位
  const staggerMap = new Map<number, string>();
  if (mode === 'stagger_safe' && jobs.length > 0) {
    const startBase = snapToGoldenHourMs(now + 60 * 60_000);
    jobs.forEach((job, idx) => {
      const baseSlot = computeGoldenHourSlotMs(startBase, idx, 8);
      const jitterMin = 4 + ((Math.abs(job.id) * 17 + (idx + 1) * 11) % 23);
      staggerMap.set(job.id, formatCstDateTime(baseSlot + jitterMin * 60_000));
    });
  }

  for (let idx = 0; idx < jobs.length; idx += 1) {
    const job = jobs[idx];
    const cleaned = sanitizeXiaohongshuComplianceCopy({
      short_title: job.short_title,
      description: job.description,
      tags: job.tags,
      pinned_comment: job.pinned_comment,
    });
    if (cleaned.changed) sanitizedCopyCount += 1;

    const nextMode: WxChannelsPublishMode = mode === 'draft' ? 'draft' : 'publish_now';
    const nextSched =
      mode === 'draft'
        ? idx === 0
          ? ''
          : formatCstDateTime(now + idx * 4 * 60_000)
        : staggerMap.get(job.id) || job.scheduled_at;
    const nextStep =
      mode === 'draft'
        ? '🛡️ 已去除站外词并转为安全草稿箱模式：AI 自动上传至小红书草稿箱，手机 App 3 秒点发布'
        : `🛡️ 已去除站外词并按低频拟人节奏排期至 ${nextSched}（≥8h 间隔·关闭机器首评）`;

    await pool.query(
      `UPDATE wx_channels_publish_jobs
          SET short_title = ?,
              description = ?,
              tags_json = ?,
              pinned_comment = ?,
              publish_mode = ?,
              scheduled_at = ?,
              status = CASE WHEN status = 'pending_review' THEN 'pending_review' ELSE 'queued' END,
              step_text = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        cleaned.short_title,
        cleaned.description,
        JSON.stringify(cleaned.tags),
        cleaned.pinned_comment,
        nextMode,
        nextSched,
        cleanStr(nextStep, 255),
        now,
        job.id,
      ],
    );
    updatedCount += 1;
    items.push({
      id: job.id,
      game_key: job.game_key,
      short_title: cleaned.short_title,
      publish_mode: nextMode,
      scheduled_at: nextSched,
      copy_cleaned: cleaned.changed,
    });
  }

  return {
    mode,
    scanned: jobs.length,
    sanitized_copy_count: sanitizedCopyCount,
    updated_count: updatedCount,
    items,
  };
}
