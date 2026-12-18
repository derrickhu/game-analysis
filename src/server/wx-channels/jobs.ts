import type mysql from 'mysql2/promise';

import { resolveCanonicalGameKey } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsJobAction,
  type WxChannelsJobStatus,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import { filterEligibleQueuedJobs, makeSocialLaneKey } from '../../shared/publishing-async-state';
import {
  hasXiaohongshuComplianceRisk,
  sanitizeXiaohongshuComplianceCopy,
} from '../../shared/publishing-copy-lint';
import { getMysqlPool } from '../db';
import { generateTier0PlatformCopy } from '../publishing-copywriter';
import { deletePromoCreative, ensureCreativeHubRecordForMedia } from '../publishing-db';
import { recordPublishedJobReceipt } from '../social-post-ledger';
import { checkServerPublishDuplicateGuard, recoverOfflinePublishingJobsForPlatform } from './recovery';
import {
  cleanAccountKey,
  cleanMediaType,
  cleanPlatform,
  cleanStr,
  defaultAccountKeyForPlatform,
  ensureWxChannelsTables,
  expireStaleJobs,
  mapJobRow,
  VALID_ACTIONS,
  VALID_MODES,
  VALID_STATUSES,
  WxChannelsError,
} from './schema';
import {
  formatCstDateTime,
  isActiveWxChannelsJobStatus,
  isAuthSessionFailureError,
  isQueuedJobReadyToClaim,
  normalizeDeletePieceTargets,
  normalizeMediaUrlKey,
  parseCstDateTimeMs,
  resolveEffectiveScheduledAt,
  type DeleteWxChannelsContentPieceInput,
  type DeleteWxChannelsContentPieceResult,
} from './scheduling';

export interface CreateWxChannelsJobInput {
  platform?: PublisherPlatform;
  media_type?: PublisherMediaType;
  image_urls?: string[];
  game_key?: string;
  account_key?: string;
  creative_id?: string;
  action?: WxChannelsJobAction;
  publish_mode?: WxChannelsPublishMode;
  scheduled_at?: string;
  video_url?: string;
  cover_url?: string;
  short_title?: string;
  description?: string;
  tags?: string[];
  gift_code?: string;
  pinned_comment?: string;
  mount_minigame_name?: string;
  mount_minigame_appid?: string;
  require_minigame_mount?: boolean;
  declare_original?: boolean;
  auto_queue?: boolean;
  allow_duplicate?: boolean;
  actor?: string;
}

export async function createWxChannelsJob(
  input: CreateWxChannelsJobInput,
): Promise<WxChannelsPublishJobRecord> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const platform = cleanPlatform(input.platform);
  const mediaType = cleanMediaType(input.media_type);
  const imageUrls = Array.isArray(input.image_urls)
    ? input.image_urls.map((u) => cleanStr(u, 512)).filter(Boolean).slice(0, 18)
    : [];
  const action: WxChannelsJobAction = VALID_ACTIONS.has(input.action as WxChannelsJobAction)
    ? (input.action as WxChannelsJobAction)
    : 'publish_video';
  const gameKey = resolveCanonicalGameKey(input.game_key || 'biehuang');
  const accountKey = cleanAccountKey(input.account_key || defaultAccountKeyForPlatform(platform));
  const publishMode: WxChannelsPublishMode = VALID_MODES.has(input.publish_mode as WxChannelsPublishMode)
    ? (input.publish_mode as WxChannelsPublishMode)
    : 'publish_now';

  const videoUrl = cleanStr(input.video_url, 512);
  if (action === 'publish_video') {
    if (mediaType === 'images' && imageUrls.length === 0) {
      throw new Error('发布图文任务必须提供至少 1 张 image_urls（COS 高清图直链）');
    }
    if (mediaType === 'video' && !videoUrl) {
      throw new Error('发布视频任务必须提供 video_url（COS 高清 MP4 直链）');
    }
  }

  // 对 bind_login / sync_account 防止重复堆积，若已有活跃任务直接返回
  if (action === 'bind_login' || action === 'sync_account') {
    const [active] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM wx_channels_publish_jobs
        WHERE platform = ? AND account_key = ? AND action = ? AND status IN ('queued', 'running', 'awaiting_scan')
        ORDER BY id DESC LIMIT 1`,
      [platform, accountKey, action],
    );
    if (active[0]) return mapJobRow(active[0]);
  }

  // 防重复排单兜底（无死角）：同一游戏 + 同一平台下，只要 creative_id 或 video_url 命中已有活跃/已发/待审单，
  // 除非显式传入 allow_duplicate: true，一律幂等复用原单，绝不新建重复发片任务！
  const creativeIdClean = cleanStr(input.creative_id, 128);
  const videoUrlClean = normalizeMediaUrlKey(videoUrl);
  if (action === 'publish_video' && !input.allow_duplicate && (creativeIdClean || videoUrlClean)) {
    const matchConds: string[] = [];
    const matchParams: unknown[] = [gameKey, platform];
    if (creativeIdClean) {
      matchConds.push('creative_id = ?');
      matchParams.push(creativeIdClean);
    }
    if (videoUrlClean) {
      matchConds.push('video_url = ?');
      matchParams.push(videoUrl);
    }
    const [existingSlot] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM wx_channels_publish_jobs
        WHERE game_key = ? AND platform = ? AND action = 'publish_video'
          AND (${matchConds.join(' OR ')})
          AND status IN ('running', 'awaiting_scan', 'queued', 'succeeded', 'pending_review')
        ORDER BY FIELD(status, 'running', 'awaiting_scan', 'queued', 'succeeded', 'pending_review') ASC,
                 (published_feed_id <> '') DESC,
                 id DESC
        LIMIT 1`,
      matchParams,
    );
    if (existingSlot[0]) {
      const existingJob = mapJobRow(existingSlot[0]);
      // 若原单已是运行中/待扫码/排队中/已正式发布，直接幂等返回原单（绝不重复发！）
      if (
        ['running', 'awaiting_scan', 'queued'].includes(existingJob.status) ||
        (existingJob.status === 'succeeded' && existingJob.publish_mode !== 'draft')
      ) {
        return existingJob;
      }
      // 若原单是待批准且本次带 auto_queue，直接复用原单入队而非新建第二条
      if (input.auto_queue && existingJob.status === 'pending_review') {
        const dispatched = await reviewAndDispatchWxChannelsJob({
          id: existingJob.id,
          decision: 'approve',
          publish_mode: publishMode,
          scheduled_at: cleanStr(input.scheduled_at, 32) || undefined,
          actor: cleanStr(input.actor || '管理员', 64),
        });
        return dispatched || existingJob;
      }
      if (!input.auto_queue) {
        return existingJob;
      }
    }
  }

  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 12)
    : [];
  let resolvedGiftCode = cleanStr(input.gift_code, 32);
  let resolvedPinnedComment = String(input.pinned_comment || '').trim();
  // 防漏单兜底：创建视频/图文发布任务时若未传 pinned_comment，自动用 S-Grade 文案引擎补齐该平台专属引导首评
  if (action === 'publish_video' && !resolvedPinnedComment) {
    try {
      const autoCopy = await generateTier0PlatformCopy({
        game_key: gameKey,
        platform,
        media_type: mediaType,
        creative_id: cleanStr(input.creative_id, 128) || undefined,
        current_title: cleanStr(input.short_title, 64) || undefined,
        current_description: String(input.description || '').trim() || undefined,
        gift_code: resolvedGiftCode || undefined,
        prefer_fast: true,
      });
      if (autoCopy?.pinned_comment) {
        resolvedPinnedComment = autoCopy.pinned_comment.trim();
      }
      if (!resolvedGiftCode && autoCopy?.gift_code) {
        resolvedGiftCode = cleanStr(autoCopy.gift_code, 32);
      }
    } catch {
      // non-fatal; keep empty if generator unavailable
    }
  }
  const pLabel = PUBLISHER_PLATFORM_META[platform]?.label || platform;
  const now = Date.now();
  const initialStatus: WxChannelsJobStatus =
    action === 'bind_login' || action === 'sync_account' || input.auto_queue
      ? 'queued'
      : 'pending_review';
  const stepText =
    action === 'bind_login'
      ? `已派发至本机 Runner，等待拉起${pLabel}登录二维码…`
      : action === 'sync_account'
        ? `已派发至本机 Runner，正在同步${pLabel}粉丝与作品数据…`
        : initialStatus === 'queued'
          ? `审核已通过，等待本机 Runner 认领并自动上传${pLabel}…`
          : `AI 成片已就绪（${pLabel}），等待负责人一键批准自动发布`;

  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO wx_channels_publish_jobs (
       platform, media_type, game_key, account_key, creative_id, action, publish_mode, scheduled_at,
       video_url, image_urls_json, cover_url, short_title, description, tags_json,
       gift_code, pinned_comment, mount_minigame_name, mount_minigame_appid,
       require_minigame_mount, declare_original,
       status, step_text, reviewed_by, reviewed_at, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      platform,
      mediaType,
      gameKey,
      accountKey,
      cleanStr(input.creative_id, 128),
      action,
      publishMode,
      cleanStr(input.scheduled_at, 32),
      videoUrl,
      imageUrls.length ? JSON.stringify(imageUrls) : null,
      cleanStr(input.cover_url, 512),
      cleanStr(input.short_title, 64),
      String(input.description || '').trim(),
      JSON.stringify(tags),
      resolvedGiftCode,
      resolvedPinnedComment,
      cleanStr(input.mount_minigame_name, 128),
      cleanStr(input.mount_minigame_appid, 64),
      input.require_minigame_mount ? 1 : 0,
      input.declare_original ? 1 : 0,
      initialStatus,
      stepText,
      initialStatus === 'queued' ? cleanStr(input.actor || '管理员', 64) : '',
      initialStatus === 'queued' ? now : null,
      now,
      now,
    ],
  );
  const created = await getWxChannelsJob(res.insertId);
  if (!created) throw new Error(`创建${pLabel}发布任务失败`);
  // SSOT 反向自登记：凡官号新建发片任务，自动确保素材母库中存在该 creative_id 资产底座
  if (action === 'publish_video' && created.creative_id) {
    await ensureCreativeHubRecordForMedia({
      game_key: created.game_key,
      creative_id: created.creative_id,
      title: created.short_title || created.creative_id,
      preview_url: created.video_url || created.image_urls?.[0] || '',
      cover_url: created.cover_url || '',
      format: created.media_type === 'images' ? 'image_card' : 'video_9x16',
      script_summary: created.description || '',
      channel_group: 'creator_content',
      distribute_official: true,
    }).catch(() => {});
  }
  return created;
}

export async function getWxChannelsJob(
  id: number,
  opts?: { omitLargeImages?: boolean },
): Promise<WxChannelsPublishJobRecord | null> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_publish_jobs WHERE id = ? LIMIT 1`,
    [id],
  );
  return rows[0] ? mapJobRow(rows[0], opts) : null;
}

export function buildListWxChannelsJobsQuery(opts?: {
  gameKey?: string;
  accountKey?: string;
  actions?: WxChannelsJobAction[];
  limit?: number;
}): { sql: string; params: unknown[] } {
  const where: string[] = [];
  const params: unknown[] = [];
  const validActions = Array.isArray(opts?.actions)
    ? Array.from(new Set(opts.actions.filter((a) => VALID_ACTIONS.has(a))))
    : [];

  if (validActions.length > 0) {
    where.push(`action IN (${validActions.map(() => '?').join(', ')})`);
    params.push(...validActions);
  }

  if (opts?.gameKey) {
    const includesAccountAction =
      validActions.length === 0 ||
      validActions.includes('bind_login') ||
      validActions.includes('sync_account');
    if (includesAccountAction) {
      where.push('(game_key = ? OR action IN ("bind_login", "sync_account"))');
    } else {
      where.push('game_key = ?');
    }
    params.push(resolveCanonicalGameKey(opts.gameKey));
  }
  if (opts?.accountKey) {
    where.push('account_key = ?');
    params.push(cleanAccountKey(opts.accountKey));
  }
  const limit = Math.max(1, Math.min(500, Number(opts?.limit || 100)));
  const sql = `SELECT * FROM wx_channels_publish_jobs ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`;
  return { sql, params: [...params, limit] };
}

export async function listWxChannelsJobs(opts?: {
  gameKey?: string;
  accountKey?: string;
  actions?: WxChannelsJobAction[];
  limit?: number;
  omitLargeImages?: boolean;
  skipExpire?: boolean;
}): Promise<WxChannelsPublishJobRecord[]> {
  await ensureWxChannelsTables();
  if (!opts?.skipExpire) {
    await expireStaleJobs().catch(() => {});
  }
  const pool = await getMysqlPool();
  const { sql, params } = buildListWxChannelsJobsQuery(opts);
  const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
  return rows.map((r) => mapJobRow(r, { omitLargeImages: opts?.omitLargeImages !== false }));
}

export interface ReviewWxChannelsJobInput {
  id: number;
  decision: 'approve' | 'reject' | 'cancel' | 'retry' | 'to_draft';
  publish_mode?: WxChannelsPublishMode;
  scheduled_at?: string;
  short_title?: string;
  description?: string;
  tags?: string[];
  pinned_comment?: string;
  mount_minigame_name?: string;
  mount_minigame_appid?: string;
  require_minigame_mount?: boolean;
  declare_original?: boolean;
  account_key?: string;
  actor?: string;
  note?: string;
  /** 仅当老板在单平台抽屉中显式二次确认「重新发一版 / 平台未查到强制重发」时传 true；默认 false 严格防重复发布 */
  force_republish?: boolean;
  /** 仅内部智能错峰批量排期器传 true，允许 publish_now 保留未来错峰时间窗；其余人工「立即发布/重试」一律清空残留 scheduled_at */
  allow_staggered_schedule?: boolean;
}

export interface UpdateWxChannelsJobDraftInput {
  id: number;
  publish_mode?: WxChannelsPublishMode;
  scheduled_at?: string;
  short_title?: string;
  description?: string;
  tags?: string[];
  gift_code?: string;
  pinned_comment?: string;
  mount_minigame_name?: string;
  mount_minigame_appid?: string;
  require_minigame_mount?: boolean;
  declare_original?: boolean;
}

/** 仅保存草稿文案/标题/标签/口令/首评修改，不改变任务审批状态（不触发自动派发） */
export async function updateWxChannelsJobDraft(
  input: UpdateWxChannelsJobDraftInput,
): Promise<WxChannelsPublishJobRecord | null> {
  await ensureWxChannelsTables();
  const existing = await getWxChannelsJob(input.id);
  if (!existing) return null;
  if (!['pending_review', 'failed', 'rejected', 'cancelled'].includes(existing.status)) {
    throw new Error(`当前状态为 ${existing.status}，不可修改草稿文案`);
  }

  const pool = await getMysqlPool();
  const now = Date.now();
  const publishMode: WxChannelsPublishMode = VALID_MODES.has(input.publish_mode as WxChannelsPublishMode)
    ? (input.publish_mode as WxChannelsPublishMode)
    : existing.publish_mode;
  const scheduledAt = resolveEffectiveScheduledAt(
    publishMode,
    input.scheduled_at,
    existing.scheduled_at,
    false,
  );
  const shortTitle =
    input.short_title !== undefined ? cleanStr(input.short_title, 64) : existing.short_title;
  const description =
    input.description !== undefined ? String(input.description).trim() : existing.description;
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 12)
    : existing.tags;
  const giftCode =
    input.gift_code !== undefined ? cleanStr(input.gift_code, 32) : existing.gift_code;
  const pinnedComment =
    input.pinned_comment !== undefined ? String(input.pinned_comment).trim() : existing.pinned_comment;
  const mountName =
    input.mount_minigame_name !== undefined
      ? cleanStr(input.mount_minigame_name, 128)
      : existing.mount_minigame_name;
  const mountAppId =
    input.mount_minigame_appid !== undefined
      ? cleanStr(input.mount_minigame_appid, 64)
      : existing.mount_minigame_appid;
  const reqMount =
    input.require_minigame_mount !== undefined
      ? input.require_minigame_mount
      : existing.require_minigame_mount;
  const declOrig =
    input.declare_original !== undefined ? input.declare_original : existing.declare_original;

  await pool.query(
    `UPDATE wx_channels_publish_jobs
        SET publish_mode = ?,
            scheduled_at = ?,
            short_title = ?,
            description = ?,
            tags_json = ?,
            gift_code = ?,
            pinned_comment = ?,
            mount_minigame_name = ?,
            mount_minigame_appid = ?,
            require_minigame_mount = ?,
            declare_original = ?,
            updated_at = ?
      WHERE id = ?`,
    [
      publishMode,
      scheduledAt,
      shortTitle,
      description,
      JSON.stringify(tags),
      giftCode,
      pinnedComment,
      mountName,
      mountAppId,
      reqMount ? 1 : 0,
      declOrig ? 1 : 0,
      now,
      input.id,
    ],
  );
  return getWxChannelsJob(input.id);
}

export async function reviewAndDispatchWxChannelsJob(
  input: ReviewWxChannelsJobInput,
): Promise<WxChannelsPublishJobRecord | null> {
  await ensureWxChannelsTables();
  const existing = await getWxChannelsJob(input.id);
  if (!existing) return null;

  const pool = await getMysqlPool();
  const now = Date.now();
  const actor = cleanStr(input.actor || '负责人', 64);
  const note = cleanStr(input.note, 512);

  if (input.decision === 'reject' || input.decision === 'cancel') {
    const nextStatus: WxChannelsJobStatus = input.decision === 'reject' ? 'rejected' : 'cancelled';
    await pool.query(
      `UPDATE wx_channels_publish_jobs
          SET status = ?,
              step_text = ?,
              qr_image_data_url = NULL,
              reviewed_by = ?,
              review_note = ?,
              reviewed_at = ?,
              finished_at = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        nextStatus,
        nextStatus === 'rejected' ? '负责人已退回，待 AI 按意见重做' : '已取消任务',
        actor,
        note,
        now,
        now,
        now,
        input.id,
      ],
    );
    return getWxChannelsJob(input.id);
  }

  if (input.decision === 'to_draft') {
    let nextTitle = input.short_title !== undefined ? cleanStr(input.short_title, 64) : existing.short_title;
    let nextDesc = input.description !== undefined ? String(input.description).trim() : existing.description;
    let nextTags = Array.isArray(input.tags)
      ? input.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 12)
      : existing.tags;
    let nextPin = input.pinned_comment !== undefined ? String(input.pinned_comment).trim() : existing.pinned_comment;
    if (existing.platform === 'xiaohongshu') {
      const cleaned = sanitizeXiaohongshuComplianceCopy({
        short_title: nextTitle,
        description: nextDesc,
        tags: nextTags,
        pinned_comment: nextPin,
      });
      nextTitle = cleaned.short_title;
      nextDesc = cleaned.description;
      nextTags = cleaned.tags;
      nextPin = cleaned.pinned_comment;
    }
    const nextSched = input.scheduled_at !== undefined ? cleanStr(input.scheduled_at, 32) : '';
    await pool.query(
      `UPDATE wx_channels_publish_jobs
          SET publish_mode = 'draft',
              scheduled_at = ?,
              short_title = ?,
              description = ?,
              tags_json = ?,
              pinned_comment = ?,
              status = 'queued',
              runner_id = '',
              step_text = ?,
              scan_hint = '',
              qr_image_data_url = NULL,
              error_message = '',
              reviewed_by = ?,
              review_note = ?,
              reviewed_at = ?,
              finished_at = NULL,
              updated_at = ?
        WHERE id = ?`,
      [
        nextSched,
        nextTitle,
        nextDesc,
        JSON.stringify(nextTags),
        nextPin,
        existing.platform === 'xiaohongshu'
          ? '📝 已去站外词并转为安全草稿箱模式，等待本机执行器上传草稿（上传后在手机 App 3 秒点发布）'
          : '📝 已转为草稿箱模式，等待本机执行器上传草稿…',
        actor,
        note || '转为草稿箱安全模式',
        now,
        now,
        input.id,
      ],
    );
    return getWxChannelsJob(input.id);
  }

  // 允许对「正在排期等待中的 queued 任务」点「立即发布」（清空 scheduled_at 提前触发）
  const isExpeditingQueuedJob =
    existing.status === 'queued' &&
    Boolean(String(existing.scheduled_at || '').trim()) &&
    !input.allow_staggered_schedule &&
    (input.publish_mode === 'publish_now' || existing.publish_mode === 'publish_now');

  // approve or retry -> 先过 4 层防重复发布硬闸门，再入队 'queued'
  const forceRepublish = Boolean(input.force_republish);
  const effectiveTitle =
    input.short_title !== undefined ? cleanStr(input.short_title, 64) : existing.short_title;
  if (existing.action === 'publish_video') {
    const guard = await checkServerPublishDuplicateGuard(
      {
        id: existing.id,
        game_key: existing.game_key,
        platform: existing.platform,
        creative_id: existing.creative_id,
        video_url: existing.video_url,
        short_title: effectiveTitle,
        status: isExpeditingQueuedJob ? undefined : existing.status,
        publish_mode: existing.publish_mode,
      },
      { forceRepublish, checkTitleDup: false },
    );
    if (guard.blocked) {
      throw new WxChannelsError(guard.reason, 409);
    }
  }

  const publishMode: WxChannelsPublishMode = VALID_MODES.has(input.publish_mode as WxChannelsPublishMode)
    ? (input.publish_mode as WxChannelsPublishMode)
    : existing.publish_mode;
  const scheduledAt = resolveEffectiveScheduledAt(
    publishMode,
    input.scheduled_at,
    existing.scheduled_at,
    Boolean(input.allow_staggered_schedule),
  );
  if (publishMode === 'schedule' && !scheduledAt) {
    throw new Error('选择「定时发表」时必须填写定时发布时间（YYYY-MM-DD HH:mm）');
  }
  const shortTitle = effectiveTitle;
  const effectiveNote = forceRepublish
    ? `[FORCE_REPUBLISH]${note ? ` ${note}` : ' 负责人人工确认重发'}`.slice(0, 512)
    : note;
  const description =
    input.description !== undefined ? String(input.description).trim() : existing.description;
  const tags =
    Array.isArray(input.tags)
      ? input.tags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean).slice(0, 12)
      : existing.tags;
  const pinnedComment =
    input.pinned_comment !== undefined ? String(input.pinned_comment).trim() : existing.pinned_comment;
  const mountName =
    input.mount_minigame_name !== undefined
      ? cleanStr(input.mount_minigame_name, 128)
      : existing.mount_minigame_name;
  const mountAppId =
    input.mount_minigame_appid !== undefined
      ? cleanStr(input.mount_minigame_appid, 64)
      : existing.mount_minigame_appid;
  const reqMount =
    input.require_minigame_mount !== undefined
      ? input.require_minigame_mount
      : existing.require_minigame_mount;
  const declOrig =
    input.declare_original !== undefined ? input.declare_original : existing.declare_original;
  const accountKey =
    input.account_key !== undefined ? cleanAccountKey(input.account_key) : existing.account_key;

  const modeLabel =
    publishMode === 'draft'
      ? '仅传草稿箱'
      : publishMode === 'schedule'
        ? `定时发表 (${scheduledAt})`
        : '立即自动发表';

  await pool.query(
    `UPDATE wx_channels_publish_jobs
        SET account_key = ?,
            publish_mode = ?,
            scheduled_at = ?,
            short_title = ?,
            description = ?,
            tags_json = ?,
            pinned_comment = ?,
            mount_minigame_name = ?,
            mount_minigame_appid = ?,
            require_minigame_mount = ?,
            declare_original = ?,
            status = 'queued',
            runner_id = '',
            step_text = ?,
            scan_hint = '',
            qr_image_data_url = NULL,
            error_message = '',
            reviewed_by = ?,
            review_note = ?,
            reviewed_at = ?,
            finished_at = NULL,
            updated_at = ?
      WHERE id = ?`,
    [
      accountKey,
      publishMode,
      scheduledAt,
      shortTitle,
      description,
      JSON.stringify(tags),
      pinnedComment,
      mountName,
      mountAppId,
      reqMount ? 1 : 0,
      declOrig ? 1 : 0,
      `✅ 审核通过（${modeLabel}），已入队等待本机 Runner 自动发布…`,
      actor,
      effectiveNote,
      now,
      now,
      input.id,
    ],
  );
  return getWxChannelsJob(input.id);
}

export async function claimNextWxChannelsJob(
  runnerId: string,
  opts?: { busyLanes?: string[] },
): Promise<WxChannelsPublishJobRecord | null> {
  await ensureWxChannelsTables();
  await expireStaleJobs().catch(() => {});
  const pool = await getMysqlPool();
  const cleanRunner = cleanStr(runnerId, 96);
  if (!cleanRunner) throw new Error('缺少 runner_id');

  // 汇总当前已占用车道（数据库活跃任务 ∪ Runner 上报的本地占用车道）：
  // 同平台同账号严格串行（防浏览器 Profile 锁冲突/风控），跨平台（视频号/抖音/小红书/B站）全速并行。
  const occupiedLanes = new Set<string>();
  for (const rawLane of opts?.busyLanes || []) {
    const s = String(rawLane || '').trim();
    if (!s) continue;
    const [p, acc] = s.split('::');
    occupiedLanes.add(makeSocialLaneKey(p, acc));
  }
  const [activeRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT DISTINCT platform, account_key FROM wx_channels_publish_jobs
      WHERE status IN ('running', 'awaiting_scan')`,
  );
  for (const row of activeRows) {
    occupiedLanes.add(makeSocialLaneKey(String(row.platform || ''), String(row.account_key || '')));
  }

  // 登录态失效车道冻结保护：账号已离线（session_alive = 0）时，自动冻结该平台定时/错峰排期单，
  // 防止无人值守期间把后续排期一条条认领出来打成扫码超时 failed；扫码续期单（bind_login）照常放行。
  const offlineLanes = new Set<string>();
  const [acctRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, account_key, session_alive FROM wx_channels_accounts`,
  );
  for (const acc of acctRows) {
    if (!Number(acc.session_alive)) {
      offlineLanes.add(makeSocialLaneKey(String(acc.platform || ''), String(acc.account_key || '')));
    }
  }

  const [candidates] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, platform, account_key, action, publish_mode, scheduled_at, step_text FROM wx_channels_publish_jobs
      WHERE status = 'queued'
      ORDER BY FIELD(action, 'bind_login', 'sync_account', 'publish_video'),
               CASE WHEN scheduled_at IS NULL OR scheduled_at = '' THEN 0 ELSE 1 END,
               scheduled_at ASC,
               created_at ASC
      LIMIT 300`,
  );

  const nowMs = Date.now();
  const frozenIds: number[] = [];
  const readyCandidates = candidates.filter((row) => {
    const ready = isQueuedJobReadyToClaim(
      {
        platform: String(row.platform || 'wx_channels'),
        action: String(row.action || 'publish_video'),
        publish_mode: String(row.publish_mode || 'publish_now'),
        scheduled_at: String(row.scheduled_at || ''),
      },
      nowMs,
    );
    if (!ready) return false;
    const isScheduledPublish =
      String(row.action || 'publish_video') === 'publish_video' &&
      String(row.scheduled_at || '').trim() !== '';
    const laneKey = makeSocialLaneKey(String(row.platform || ''), String(row.account_key || ''));
    if (isScheduledPublish && offlineLanes.has(laneKey)) {
      if (!String(row.step_text || '').includes('自动冻结')) {
        frozenIds.push(Number(row.id));
      }
      return false;
    }
    return true;
  });

  if (frozenIds.length > 0) {
    const ph = frozenIds.map(() => '?').join(', ');
    await pool
      .query(
        `UPDATE wx_channels_publish_jobs
            SET step_text = '⏸️ 登录态已失效，排期已自动冻结保护；扫码续期后将自动错峰补发',
                updated_at = ?
          WHERE id IN (${ph}) AND status = 'queued'`,
        [nowMs, ...frozenIds],
      )
      .catch(() => {});
  }

  const eligible = filterEligibleQueuedJobs(
    readyCandidates.map((row) => ({
      id: Number(row.id),
      platform: String(row.platform || 'wx_channels'),
      account_key: String(row.account_key || ''),
    })),
    occupiedLanes,
  );

  for (const row of eligible) {
    const id = row.id;
    const plat = cleanPlatform(row.platform);
    const pLabel = PUBLISHER_PLATFORM_META[plat]?.label || plat;
    const now = Date.now();

    // 终极服务端防重保险丝（Runner 认领前最后一道闸门）：
    // 若同平台 + 同母片（creative_id 或 video_url）已存在其他已正式发布或正在执行的任务，自动拦截取消冗余排队单，绝不下发重复发布！
    const fullRow = await getWxChannelsJob(id, { omitLargeImages: true });

    // 小红书零站外引流硬保险丝：非草稿模式下，若标题/正文/标签/首评仍含「微信/搜一搜/小程序/指路」，
    // 认领前自动熔断退回 pending_review 拦停，绝不让违规文案发出触发「推广其他平台」处罚！
    if (fullRow && fullRow.action === 'publish_video' && plat === 'xiaohongshu' && fullRow.publish_mode !== 'draft') {
      const xhsRisk = hasXiaohongshuComplianceRisk({
        short_title: fullRow.short_title,
        description: fullRow.description,
        tags: fullRow.tags,
        pinned_comment: fullRow.pinned_comment,
      });
      if (xhsRisk.risky) {
        const hitStr = xhsRisk.matches.slice(0, 3).join('、');
        await pool
          .query(
            `UPDATE wx_channels_publish_jobs
                SET status = 'pending_review',
                    step_text = ?,
                    updated_at = ?
              WHERE id = ? AND status = 'queued'`,
            [
              cleanStr(
                `🛡️ 小红书合规熔断：含站外引流词（${hitStr}），已自动拦停防违规；可在队列点「去词转草稿」安全上传`,
                255,
              ),
              now,
              id,
            ],
          )
          .catch(() => {});
        continue;
      }
    }
    if (
      fullRow &&
      fullRow.action === 'publish_video' &&
      !String(fullRow.review_note || '').includes('[FORCE_REPUBLISH]') &&
      (fullRow.creative_id || fullRow.video_url)
    ) {
      const conds: string[] = [];
      const qParams: unknown[] = [fullRow.game_key, plat, id];
      if (fullRow.creative_id) {
        conds.push('creative_id = ?');
        qParams.push(fullRow.creative_id);
      }
      if (fullRow.video_url) {
        conds.push('video_url = ?');
        qParams.push(fullRow.video_url);
      }
      const [conflictRows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id, status FROM wx_channels_publish_jobs
          WHERE game_key = ? AND platform = ? AND action = 'publish_video' AND id <> ?
            AND (${conds.join(' OR ')})
            AND (
              status IN ('running', 'awaiting_scan')
              OR (status = 'succeeded' AND publish_mode <> 'draft')
            )
          ORDER BY FIELD(status, 'succeeded', 'running', 'awaiting_scan') ASC, id DESC
          LIMIT 1`,
        qParams,
      );
      if (conflictRows[0]) {
        const conflictId = Number(conflictRows[0].id);
        const conflictStatus = String(conflictRows[0].status || '');
        const msg =
          conflictStatus === 'succeeded'
            ? `🛡️ 防重保险丝：本片已在${pLabel}正式发表 (#${conflictId})，已自动取消重复排队单`
            : `🛡️ 防重保险丝：本片正在${pLabel}执行中 (#${conflictId})，已自动取消重复排队单`;
        await pool.query(
          `UPDATE wx_channels_publish_jobs
              SET status = 'cancelled',
                  step_text = ?,
                  finished_at = ?,
                  updated_at = ?
            WHERE id = ? AND status = 'queued'`,
          [msg, now, now, id],
        );
        continue;
      }
    }

    const [upd] = await pool.query<mysql.ResultSetHeader>(
      `UPDATE wx_channels_publish_jobs
          SET status = 'running',
              runner_id = ?,
              step_text = ?,
              updated_at = ?
        WHERE id = ? AND status = 'queued'`,
      [cleanRunner, `本机 Runner 已认领，正在启动${pLabel}并行通道…`, now, id],
    );
    if (upd.affectedRows === 1) {
      return getWxChannelsJob(id);
    }
  }
  return null;
}

export interface UpdateWxChannelsJobProgressInput {
  id: number;
  runner_id?: string;
  status?: WxChannelsJobStatus;
  step_text?: string;
  scan_hint?: string;
  qr_image_data_url?: string | null;
  result_screenshot_data_url?: string | null;
  published_feed_id?: string;
  mount_status?: string;
  error_message?: string;
}

export async function submitWxChannelsVerifyCommand(input: {
  id: number;
  action: 'send_sms' | 'submit_code';
  code?: string;
}): Promise<{ ok: true; command: string }> {
  await ensureWxChannelsTables();
  const existing = await getWxChannelsJob(input.id);
  if (!existing) throw new Error('发布任务不存在');
  if (!['awaiting_scan', 'running'].includes(existing.status)) {
    throw new Error(`当前任务状态为 ${existing.status}，无需提交验证码`);
  }
  const pool = await getMysqlPool();
  const now = Date.now();
  let cmd = '';
  if (input.action === 'send_sms') {
    cmd = `send_sms:${now}`;
  } else {
    const cleanCode = String(input.code || '').replace(/\s+/g, '').trim();
    if (!/^[0-9A-Za-z]{4,8}$/.test(cleanCode)) {
      throw new Error('请输入 4–8 位有效短信验证码');
    }
    cmd = `code:${cleanCode}:${now}`;
  }
  await pool.query(
    `UPDATE wx_channels_publish_jobs SET verify_command = ?, updated_at = ? WHERE id = ?`,
    [cmd, now, input.id],
  );
  return { ok: true, command: input.action };
}

export async function consumeWxChannelsVerifyCommand(
  id: number,
): Promise<{ action: 'send_sms' } | { action: 'submit_code'; code: string } | null> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT verify_command FROM wx_channels_publish_jobs WHERE id = ? LIMIT 1`,
    [id],
  );
  const raw = String(rows[0]?.verify_command || '').trim();
  if (!raw) return null;
  // 立即擦除，绝不在数据库中长期滞留一次性短信验证码
  await pool.query(
    `UPDATE wx_channels_publish_jobs SET verify_command = '' WHERE id = ? AND verify_command = ?`,
    [id, raw],
  );
  if (raw.startsWith('send_sms:')) {
    return { action: 'send_sms' };
  }
  if (raw.startsWith('code:')) {
    const parts = raw.split(':');
    const code = (parts[1] || '').trim();
    if (code) return { action: 'submit_code', code };
  }
  return null;
}

export async function updateWxChannelsJobProgress(
  input: UpdateWxChannelsJobProgressInput,
): Promise<WxChannelsPublishJobRecord | null> {
  await ensureWxChannelsTables();
  const existing = await getWxChannelsJob(input.id);
  if (!existing) return null;

  // 若管理员已取消，不覆盖 cancelled 状态
  if (existing.status === 'cancelled') return existing;

  const pool = await getMysqlPool();
  const now = Date.now();
  const nextStatus: WxChannelsJobStatus =
    input.status && VALID_STATUSES.has(input.status) ? input.status : existing.status;

  const sets: string[] = ['status = ?', 'updated_at = ?'];
  const vals: unknown[] = [nextStatus, now];

  if (input.runner_id !== undefined) {
    sets.push('runner_id = ?');
    vals.push(cleanStr(input.runner_id, 96));
  }
  if (input.step_text !== undefined) {
    sets.push('step_text = ?');
    vals.push(cleanStr(input.step_text, 255));
  }
  if (input.scan_hint !== undefined) {
    sets.push('scan_hint = ?');
    vals.push(cleanStr(input.scan_hint, 255));
  }
  if (input.qr_image_data_url !== undefined) {
    sets.push('qr_image_data_url = ?');
    vals.push(input.qr_image_data_url || null);
  } else if (nextStatus === 'running' || nextStatus === 'succeeded' || nextStatus === 'failed') {
    sets.push('qr_image_data_url = NULL');
  }
  if (input.result_screenshot_data_url !== undefined) {
    sets.push('result_screenshot_data_url = ?');
    vals.push(input.result_screenshot_data_url || null);
  }
  if (input.published_feed_id !== undefined) {
    sets.push('published_feed_id = ?');
    vals.push(cleanStr(input.published_feed_id, 128));
  }
  if (input.mount_status !== undefined) {
    sets.push('mount_status = ?');
    vals.push(cleanStr(input.mount_status, 64));
  }
  if (input.error_message !== undefined) {
    sets.push('error_message = ?');
    vals.push(cleanStr(input.error_message, 1000));
  }
  if (nextStatus === 'succeeded' || nextStatus === 'failed') {
    sets.push('finished_at = ?');
    vals.push(now);
  }

  await pool.query(`UPDATE wx_channels_publish_jobs SET ${sets.join(', ')} WHERE id = ?`, [
    ...vals,
    input.id,
  ]);
  const updated = await getWxChannelsJob(input.id);
  if (updated && updated.action === 'publish_video' && updated.status === 'succeeded') {
    await recordPublishedJobReceipt(pool, updated, now).catch(() => {});
    return getWxChannelsJob(input.id);
  }
  // 扫码登录 / 主动续期成功后：立即自动捞回并按平台养号节奏重排全部受阻/掉线任务，真正做到「刷完身份后面全自动恢复」
  if (
    updated &&
    (updated.action === 'bind_login' || updated.action === 'sync_account') &&
    updated.status === 'succeeded'
  ) {
    try {
      const rec = await recoverOfflinePublishingJobsForPlatform(updated.platform, updated.account_key);
      const totalRecovered = rec.recovered_failed + rec.restaggered_overdue;
      if (totalRecovered > 0) {
        const suffix = ` · 已自动恢复 ${totalRecovered} 条后续任务按黄金时段续跑`;
        const nextStep = cleanStr(`${updated.step_text || '身份刷新成功'}${suffix}`, 255);
        await pool.query(
          `UPDATE wx_channels_publish_jobs SET step_text = ?, updated_at = ? WHERE id = ?`,
          [nextStep, Date.now(), updated.id],
        );
        return getWxChannelsJob(input.id);
      }
    } catch {
      // ignore recovery side-effect failure so login receipt always returns cleanly
    }
  }
  // 若发片单因登录态失效/扫码超时失败，自动将该平台账号标为离线（避免后续定时排期接连撞墙失败），
  // 仅当账号近期 30 秒内未刚完成新扫码登录时才降级，防止覆盖并发续期结果。
  if (
    updated &&
    updated.action === 'publish_video' &&
    updated.status === 'failed' &&
    isAuthSessionFailureError(updated.error_message)
  ) {
    await pool
      .query(
        `UPDATE wx_channels_accounts
            SET session_alive = 0,
                last_error = ?,
                updated_at = ?
          WHERE account_key = ?
            AND (last_alive_at IS NULL OR last_alive_at < ?)`,
        [cleanStr(updated.error_message, 255), now, updated.account_key, now - 30_000],
      )
      .catch(() => {});
  }
  return updated;
}

export async function deleteWxChannelsJob(
  id: number,
): Promise<{ deleted: boolean; job: WxChannelsPublishJobRecord | null }> {
  await ensureWxChannelsTables();
  const existing = await getWxChannelsJob(id, { omitLargeImages: true });
  if (!existing) {
    return { deleted: false, job: null };
  }
  if (isActiveWxChannelsJobStatus(existing.status)) {
    throw new WxChannelsError(
      `任务 #${id} 正在执行或等待扫码，请先点击「中止任务」后再删除`,
      409,
    );
  }
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM wx_channels_publish_jobs
      WHERE id = ? AND status NOT IN ('running', 'awaiting_scan')`,
    [id],
  );
  if ((res.affectedRows || 0) === 0) {
    const latest = await getWxChannelsJob(id, { omitLargeImages: true });
    if (latest && isActiveWxChannelsJobStatus(latest.status)) {
      throw new WxChannelsError(
        `任务 #${id} 刚刚进入执行/待扫码状态，请先中止任务后再删除`,
        409,
      );
    }
    return { deleted: false, job: null };
  }
  return { deleted: true, job: existing };
}

export async function deleteWxChannelsContentPiece(
  input: DeleteWxChannelsContentPieceInput,
): Promise<DeleteWxChannelsContentPieceResult> {
  const target = normalizeDeletePieceTargets(input);
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();

  const matchClauses: string[] = [];
  const matchParams: unknown[] = [];
  if (target.creativeId) {
    matchClauses.push('creative_id = ?');
    matchParams.push(target.creativeId);
  }
  if (target.jobIds.length > 0) {
    matchClauses.push(`id IN (${target.jobIds.map(() => '?').join(', ')})`);
    matchParams.push(...target.jobIds);
  }
  const matchSql = `(${matchClauses.join(' OR ')})`;

  const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, status FROM wx_channels_publish_jobs
      WHERE game_key = ? AND action = 'publish_video' AND ${matchSql}`,
    [target.gameKey, ...matchParams],
  );

  const activeIds = existingRows
    .filter((r) => isActiveWxChannelsJobStatus(String(r.status || '')))
    .map((r) => Number(r.id));
  if (activeIds.length > 0) {
    throw new WxChannelsError(
      `该内容仍有正在执行或等待扫码的平台任务（${activeIds.map((n) => `#${n}`).join('、')}），请先中止任务后再删除`,
      409,
    );
  }

  let deletedJobs = 0;
  if (existingRows.length > 0) {
    const [delRes] = await pool.query<mysql.ResultSetHeader>(
      `DELETE FROM wx_channels_publish_jobs
        WHERE game_key = ? AND action = 'publish_video'
          AND status NOT IN ('running', 'awaiting_scan')
          AND ${matchSql}`,
      [target.gameKey, ...matchParams],
    );
    deletedJobs = delRes.affectedRows || 0;

    const [leftActive] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id FROM wx_channels_publish_jobs
        WHERE game_key = ? AND action = 'publish_video'
          AND status IN ('running', 'awaiting_scan')
          AND ${matchSql}`,
      [target.gameKey, ...matchParams],
    );
    if (leftActive.length > 0) {
      throw new WxChannelsError(
        `任务 ${leftActive.map((r) => `#${Number(r.id)}`).join('、')} 刚刚开始执行，请先中止后再删除`,
        409,
      );
    }
  }

  let deletedCreative = false;
  if (target.deleteCreative && target.creativeId) {
    deletedCreative = await deletePromoCreative(target.gameKey, target.creativeId);
  }

  return {
    game_key: target.gameKey,
    creative_id: target.creativeId,
    deleted_jobs: deletedJobs,
    deleted_creative: deletedCreative,
  };
}
