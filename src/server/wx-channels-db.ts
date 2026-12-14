import type mysql from 'mysql2/promise';

import { evaluateChannelSessionHealth } from '../shared/channel-session-health';
import { ALL_GAMES, resolveCanonicalGameKey } from '../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsJobAction,
  type WxChannelsJobStatus,
  type WxChannelsOverviewResponse,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../shared/publishing';
import {
  filterEligibleQueuedJobs,
  makeSocialLaneKey,
} from '../shared/publishing-async-state';
import {
  hasXiaohongshuComplianceRisk,
  sanitizeXiaohongshuComplianceCopy,
} from '../shared/publishing-copy-lint';
import { getMysqlPool, isMysqlMode } from './db';
import { generateTier0PlatformCopy } from './publishing-copywriter';
import { deletePromoCreative } from './publishing-db';
import { getRunnerStatusSummary } from './release-runner';
import {
  ensureSocialPostLedgerTables,
  loadDurableAccountPostsMap,
  parseJobCachedMetrics,
  reconcileSocialPostLedgerWithJobs,
  recordPublishedJobReceipt,
  upsertSocialPostsLedger,
} from './social-post-ledger';

const VALID_PLATFORMS = new Set<PublisherPlatform>(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili']);
const VALID_MEDIA_TYPES = new Set<PublisherMediaType>(['video', 'images']);
const VALID_ACTIONS = new Set<WxChannelsJobAction>(['bind_login', 'sync_account', 'publish_video']);

function cleanPlatform(v: unknown): PublisherPlatform {
  const s = String(v || 'wx_channels').trim().toLowerCase() as PublisherPlatform;
  return VALID_PLATFORMS.has(s) ? s : 'wx_channels';
}

function cleanMediaType(v: unknown): PublisherMediaType {
  const s = String(v || 'video').trim().toLowerCase() as PublisherMediaType;
  return VALID_MEDIA_TYPES.has(s) ? s : 'video';
}

function defaultAccountKeyForPlatform(platform: PublisherPlatform): string {
  return PUBLISHER_PLATFORM_META[platform]?.defaultAccountKey || 'luckygua_official';
}

async function addColumnIfMissing(
  pool: mysql.Pool,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT 1 FROM information_schema.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
      [table, column],
    );
    if (rows.length === 0) {
      await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  } catch {
    // 兼容并发迁移或低权限环境
  }
}
const VALID_MODES = new Set<WxChannelsPublishMode>(['draft', 'publish_now', 'schedule']);
const VALID_STATUSES = new Set<WxChannelsJobStatus>([
  'pending_review',
  'queued',
  'running',
  'awaiting_scan',
  'succeeded',
  'failed',
  'rejected',
  'cancelled',
]);

const JOB_STALE_TIMEOUT_MS = 18 * 60_000;

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('视频号自动发行管线仅支持 MySQL 模式');
  }
}

function cleanStr(v: unknown, maxLen = 255): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanAccountKey(v: unknown): string {
  const raw = String(v || 'luckygua_official')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return (raw || 'luckygua_official').slice(0, 64);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function ensureWxChannelsTables(): Promise<void> {
  assertMysql();
  if (tablesReady) return;
  if (tablesPromise) return tablesPromise;
  tablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_channels_accounts (
        account_key VARCHAR(64) NOT NULL PRIMARY KEY,
        nickname VARCHAR(128) NOT NULL DEFAULT '',
        finder_username VARCHAR(128) NOT NULL DEFAULT '',
        avatar_url VARCHAR(512) NOT NULL DEFAULT '',
        fans_count INT NOT NULL DEFAULT 0,
        feeds_count INT NOT NULL DEFAULT 0,
        session_alive TINYINT(1) NOT NULL DEFAULT 0,
        runner_id VARCHAR(96) NOT NULL DEFAULT '',
        cookie_ttl_summary VARCHAR(255) NOT NULL DEFAULT '',
        recent_posts_json MEDIUMTEXT NULL,
        last_synced_at BIGINT NOT NULL DEFAULT 0,
        last_alive_at BIGINT NULL,
        last_error VARCHAR(512) NOT NULL DEFAULT '',
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_channels_publish_jobs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        game_key VARCHAR(32) NOT NULL DEFAULT 'biehuang',
        account_key VARCHAR(64) NOT NULL DEFAULT 'luckygua_official',
        creative_id VARCHAR(128) NOT NULL DEFAULT '',
        action VARCHAR(24) NOT NULL DEFAULT 'publish_video',
        publish_mode VARCHAR(24) NOT NULL DEFAULT 'draft',
        scheduled_at VARCHAR(32) NOT NULL DEFAULT '',
        video_url VARCHAR(512) NOT NULL DEFAULT '',
        cover_url VARCHAR(512) NOT NULL DEFAULT '',
        short_title VARCHAR(64) NOT NULL DEFAULT '',
        description TEXT NOT NULL,
        tags_json VARCHAR(1024) NOT NULL DEFAULT '[]',
        gift_code VARCHAR(32) NOT NULL DEFAULT '',
        pinned_comment TEXT NOT NULL,
        mount_minigame_name VARCHAR(128) NOT NULL DEFAULT '',
        mount_minigame_appid VARCHAR(64) NOT NULL DEFAULT '',
        require_minigame_mount TINYINT(1) NOT NULL DEFAULT 0,
        declare_original TINYINT(1) NOT NULL DEFAULT 0,
        status VARCHAR(24) NOT NULL DEFAULT 'pending_review',
        runner_id VARCHAR(96) NOT NULL DEFAULT '',
        step_text VARCHAR(255) NOT NULL DEFAULT '',
        scan_hint VARCHAR(255) NOT NULL DEFAULT '',
        qr_image_data_url MEDIUMTEXT NULL,
        result_screenshot_data_url MEDIUMTEXT NULL,
        published_feed_id VARCHAR(128) NOT NULL DEFAULT '',
        mount_status VARCHAR(64) NOT NULL DEFAULT '',
        error_message VARCHAR(1000) NOT NULL DEFAULT '',
        reviewed_by VARCHAR(64) NOT NULL DEFAULT '',
        review_note VARCHAR(512) NOT NULL DEFAULT '',
        reviewed_at BIGINT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        finished_at BIGINT NULL,
        INDEX idx_wxch_status_created (status, created_at),
        INDEX idx_wxch_game_updated (game_key, updated_at),
        INDEX idx_wxch_creative (game_key, creative_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // 向后兼容多平台扩展列（视频号 / 抖音 / 小红书 / B站 + 图文模式）
    await addColumnIfMissing(
      pool,
      'wx_channels_accounts',
      'platform',
      "VARCHAR(32) NOT NULL DEFAULT 'wx_channels' AFTER account_key",
    );
    await addColumnIfMissing(
      pool,
      'wx_channels_publish_jobs',
      'platform',
      "VARCHAR(32) NOT NULL DEFAULT 'wx_channels' AFTER id",
    );
    await addColumnIfMissing(
      pool,
      'wx_channels_publish_jobs',
      'media_type',
      "VARCHAR(16) NOT NULL DEFAULT 'video' AFTER platform",
    );
    await addColumnIfMissing(
      pool,
      'wx_channels_publish_jobs',
      'verify_command',
      "VARCHAR(128) NOT NULL DEFAULT '' AFTER scan_hint",
    );
    await addColumnIfMissing(
      pool,
      'wx_channels_publish_jobs',
      'image_urls_json',
      'TEXT NULL AFTER video_url',
    );
    await ensureSocialPostLedgerTables(pool);
    tablesReady = true;
  })().finally(() => {
    tablesPromise = null;
  });
  return tablesPromise;
}

function mapAccountRow(row: Record<string, unknown>): WxChannelsAccountRecord {
  const posts = safeJsonParse<WxChannelsPostSummary[]>(row.recent_posts_json, []);
  return {
    platform: cleanPlatform(row.platform),
    account_key: String(row.account_key || 'luckygua_official'),
    nickname: String(row.nickname || ''),
    finder_username: String(row.finder_username || ''),
    avatar_url: String(row.avatar_url || ''),
    fans_count: Number(row.fans_count || 0),
    feeds_count: Number(row.feeds_count || 0),
    session_alive: Boolean(Number(row.session_alive || 0)),
    runner_id: String(row.runner_id || ''),
    cookie_ttl_summary: String(row.cookie_ttl_summary || ''),
    recent_posts: Array.isArray(posts) ? posts : [],
    last_synced_at: Number(row.last_synced_at || 0),
    last_alive_at: row.last_alive_at != null ? Number(row.last_alive_at) : null,
    last_error: String(row.last_error || ''),
    updated_at: Number(row.updated_at || 0),
  };
}

function mapJobRow(
  row: Record<string, unknown>,
  opts?: { omitLargeImages?: boolean },
): WxChannelsPublishJobRecord {
  const omit = Boolean(opts?.omitLargeImages);
  const rawTags = safeJsonParse<string[]>(row.tags_json, []);
  const rawImages = safeJsonParse<string[]>(row.image_urls_json, []);
  const platform = cleanPlatform(row.platform);
  return {
    id: Number(row.id),
    platform,
    media_type: cleanMediaType(row.media_type),
    image_urls: Array.isArray(rawImages)
      ? rawImages.map((u) => String(u || '').trim()).filter(Boolean)
      : [],
    game_key: String(row.game_key || 'biehuang'),
    account_key: String(row.account_key || defaultAccountKeyForPlatform(platform)),
    creative_id: String(row.creative_id || ''),
    action: (VALID_ACTIONS.has(row.action as WxChannelsJobAction)
      ? row.action
      : 'publish_video') as WxChannelsJobAction,
    publish_mode: (VALID_MODES.has(row.publish_mode as WxChannelsPublishMode)
      ? row.publish_mode
      : 'draft') as WxChannelsPublishMode,
    scheduled_at: String(row.scheduled_at || ''),
    video_url: String(row.video_url || ''),
    cover_url: String(row.cover_url || ''),
    short_title: String(row.short_title || ''),
    description: String(row.description || ''),
    tags: Array.isArray(rawTags) ? rawTags.map((t) => String(t).replace(/^#+/, '').trim()).filter(Boolean) : [],
    gift_code: String(row.gift_code || ''),
    pinned_comment: String(row.pinned_comment || ''),
    mount_minigame_name: String(row.mount_minigame_name || ''),
    mount_minigame_appid: String(row.mount_minigame_appid || ''),
    require_minigame_mount: Boolean(Number(row.require_minigame_mount || 0)),
    declare_original: Boolean(Number(row.declare_original || 0)),
    status: (VALID_STATUSES.has(row.status as WxChannelsJobStatus)
      ? row.status
      : 'pending_review') as WxChannelsJobStatus,
    runner_id: String(row.runner_id || ''),
    step_text: String(row.step_text || ''),
    scan_hint: String(row.scan_hint || ''),
    qr_image_data_url: omit ? '' : String(row.qr_image_data_url || ''),
    result_screenshot_data_url: omit ? '' : String(row.result_screenshot_data_url || ''),
    published_feed_id: String(row.published_feed_id || ''),
    verified_post_key: String(row.verified_post_key || ''),
    last_verified_on_platform_at:
      row.last_verified_on_platform_at != null ? Number(row.last_verified_on_platform_at) : null,
    cached_metrics: parseJobCachedMetrics(row.cached_metrics_json),
    mount_status: String(row.mount_status || ''),
    error_message: String(row.error_message || ''),
    reviewed_by: String(row.reviewed_by || ''),
    review_note: String(row.review_note || ''),
    reviewed_at: row.reviewed_at != null ? Number(row.reviewed_at) : null,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    finished_at: row.finished_at != null ? Number(row.finished_at) : null,
  };
}

async function expireStaleJobs(): Promise<void> {
  const pool = await getMysqlPool();
  const now = Date.now();
  const cutoff = now - JOB_STALE_TIMEOUT_MS;
  await pool.query(
    `UPDATE wx_channels_publish_jobs
        SET status = 'failed',
            error_message = IF(error_message = '', '执行器超过 18 分钟未回报进度，请确认本机 Runner 在线后重试', error_message),
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE status IN ('running', 'awaiting_scan')
        AND updated_at < ?`,
    [now, now, cutoff],
  );
}

export async function listWxChannelsAccounts(): Promise<WxChannelsAccountRecord[]> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_accounts ORDER BY updated_at DESC`,
  );
  const accounts = rows.map((r) => mapAccountRow(r));
  if (accounts.length === 0) return accounts;

  const ledgerByAcct = await loadDurableAccountPostsMap(
    pool,
    accounts.map((a) => a.account_key),
    300,
  );
  return accounts.map((acc) => {
    const durable = ledgerByAcct.get(acc.account_key);
    if (!durable || durable.length === 0) return acc;
    return {
      ...acc,
      feeds_count: Math.max(acc.feeds_count, durable.length),
      recent_posts: durable,
    };
  });
}

export interface UpsertWxChannelsAccountInput {
  platform?: PublisherPlatform;
  account_key?: string;
  nickname?: string;
  finder_username?: string;
  avatar_url?: string;
  fans_count?: number;
  feeds_count?: number;
  session_alive: boolean;
  runner_id?: string;
  cookie_ttl_summary?: string;
  recent_posts?: WxChannelsPostSummary[];
  /** Runner 明确标记本次是否已完成全量翻页抓取（true 时才对缺席旧作计 missed_full_sync_count） */
  sync_is_complete?: boolean;
  last_error?: string;
}

export async function upsertWxChannelsAccountSync(
  input: UpsertWxChannelsAccountInput,
): Promise<WxChannelsAccountRecord> {
  await ensureWxChannelsTables();
  const pool = await getMysqlPool();
  const platform = cleanPlatform(input.platform);
  const accountKey = cleanAccountKey(input.account_key || defaultAccountKeyForPlatform(platform));
  const now = Date.now();
  const alive = input.session_alive ? 1 : 0;

  const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_accounts WHERE account_key = ? LIMIT 1`,
    [accountKey],
  );
  const prev = existingRows[0] ? mapAccountRow(existingRows[0]) : null;
  const resolvedPlatform = input.platform ? platform : (prev?.platform || platform);

  // 非破坏性合并写入独立持久化作品台账（social_published_posts）并自动与发布任务单双向强绑定：
  // 杜绝翻页截断（如小红书第 1 页仅 10 条）或偶发空同步 [] 抹掉历史已发作品！
  const ledgerRes = await upsertSocialPostsLedger(pool, {
    accountKey,
    platform: resolvedPlatform,
    incomingPosts: Array.isArray(input.recent_posts) ? input.recent_posts : [],
    legacyPosts: prev?.recent_posts || [],
    syncIsComplete: Boolean(input.sync_is_complete),
    now,
  });
  const reconciled = await reconcileSocialPostLedgerWithJobs(pool, {
    accountKey,
    platform: resolvedPlatform,
    now,
    mapJobRow,
  });
  const hydratedPosts = reconciled.durablePosts.length > 0 ? reconciled.durablePosts : ledgerRes.durablePosts;

  const nickname = cleanStr(input.nickname, 128) || prev?.nickname || '';
  const finderUsername = cleanStr(input.finder_username, 128) || prev?.finder_username || '';
  const avatarUrl = cleanStr(input.avatar_url, 512) || prev?.avatar_url || '';
  const fansCount =
    input.fans_count !== undefined && Number.isFinite(Number(input.fans_count))
      ? Math.max(0, Math.round(Number(input.fans_count)))
      : (prev?.fans_count ?? 0);
  const incomingFeedsCount =
    input.feeds_count !== undefined && Number.isFinite(Number(input.feeds_count))
      ? Math.max(0, Math.round(Number(input.feeds_count)))
      : (prev?.feeds_count ?? 0);
  const feedsCount = Math.max(incomingFeedsCount, ledgerRes.totalDurablePosts);
  const runnerId = cleanStr(input.runner_id, 96) || prev?.runner_id || '';
  const cookieTtl = cleanStr(input.cookie_ttl_summary, 255) || prev?.cookie_ttl_summary || '';
  const finalPostsJson = JSON.stringify(
    (hydratedPosts.length > 0 ? hydratedPosts : prev?.recent_posts || []).slice(0, 100),
  );
  const lastAliveAt = alive ? now : (prev?.last_alive_at ?? null);
  const lastError = alive ? '' : cleanStr(input.last_error, 512);

  await pool.query(
    `INSERT INTO wx_channels_accounts (
       account_key, platform, nickname, finder_username, avatar_url,
       fans_count, feeds_count, session_alive, runner_id,
       cookie_ttl_summary, recent_posts_json, last_synced_at,
       last_alive_at, last_error, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       platform = VALUES(platform),
       nickname = VALUES(nickname),
       finder_username = VALUES(finder_username),
       avatar_url = VALUES(avatar_url),
       fans_count = VALUES(fans_count),
       feeds_count = VALUES(feeds_count),
       session_alive = VALUES(session_alive),
       runner_id = VALUES(runner_id),
       cookie_ttl_summary = VALUES(cookie_ttl_summary),
       recent_posts_json = VALUES(recent_posts_json),
       last_synced_at = VALUES(last_synced_at),
       last_alive_at = VALUES(last_alive_at),
       last_error = VALUES(last_error),
       updated_at = VALUES(updated_at)`,
    [
      accountKey,
      resolvedPlatform,
      nickname,
      finderUsername,
      avatarUrl,
      fansCount,
      feedsCount,
      alive,
      runnerId,
      cookieTtl,
      finalPostsJson,
      now,
      lastAliveAt,
      lastError,
      now,
    ],
  );

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_accounts WHERE account_key = ? LIMIT 1`,
    [accountKey],
  );
  const mapped = mapAccountRow(rows[0]);

  // 登录态在线时自动巡检并捞回：该平台因掉线/扫码超时失败的发片单 + 积压过期排期，按黄金时段 4h 错峰自动补发
  if (alive === 1) {
    await recoverOfflinePublishingJobsForPlatform(resolvedPlatform, accountKey).catch(() => {});
  }

  return hydratedPosts.length > 0
    ? { ...mapped, feeds_count: Math.max(mapped.feeds_count, hydratedPosts.length), recent_posts: hydratedPosts }
    : mapped;
}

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

const CST_OFFSET_MS = 8 * 3600_000;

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
 * 识别因平台登录态过期 / 扫码超时导致的发片失败（区别于视频违规、缺素材等业务错误）。
 */
export function isAuthSessionFailureError(errorMessage: string): boolean {
  const err = String(errorMessage || '').trim();
  if (!err) return false;
  return /扫码超时|登录态失效|登录态已失效|登录已失效|重新扫码|未登录|请先扫码|请扫码|in_flight_auth_recovery|会话过期|cookie.*过期|cookie.*失效|session.*expired|auth.*expired|请重新登录/i.test(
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

function snapToGoldenHourMs(epochMs: number): number {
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
  // 小红书反 AI 托管风控保护：补发间隔至少 8 小时（每日最多 1–2 篇）
  const staggerHours = plat === 'xiaohongshu' ? Math.max(baseStaggerHours, 8) : baseStaggerHours;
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

function normalizeTitleKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

function normalizeMediaUrlKey(raw: string): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/[?#].*$/, '').toLowerCase();
}

function titleDiceSimilarity(a: string, b: string): number {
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

async function checkServerPublishDuplicateGuard(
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

export class WxChannelsError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WxChannelsError';
    this.statusCode = statusCode;
  }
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
