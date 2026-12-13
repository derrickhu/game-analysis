import type mysql from 'mysql2/promise';

import { resolveCanonicalGameKey } from '../shared/games';
import {
  PUBLISHER_PLATFORM_META,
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

  // 防重复排单兜底：同一游戏 + 同一母片 + 同一平台若已存在执行中/已发布/待批准单，默认幂等返回原单，
  // 避免旧标签页或重复点击为已发布视频误建重复 pending_review 草稿（显式「一键重发」可传 allow_duplicate/auto_queue）
  const creativeIdClean = cleanStr(input.creative_id, 128);
  if (action === 'publish_video' && creativeIdClean && !input.allow_duplicate && !input.auto_queue) {
    const [existingSlot] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM wx_channels_publish_jobs
        WHERE game_key = ? AND creative_id = ? AND platform = ? AND action = 'publish_video'
          AND status IN ('running', 'awaiting_scan', 'queued', 'succeeded', 'pending_review')
        ORDER BY FIELD(status, 'running', 'awaiting_scan', 'queued', 'succeeded', 'pending_review') ASC,
                 (published_feed_id <> '') DESC,
                 id DESC
        LIMIT 1`,
      [gameKey, creativeIdClean, platform],
    );
    if (existingSlot[0]) return mapJobRow(existingSlot[0]);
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
  decision: 'approve' | 'reject' | 'cancel' | 'retry';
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
  const scheduledAt =
    input.scheduled_at !== undefined ? cleanStr(input.scheduled_at, 32) : existing.scheduled_at;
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

  // approve or retry -> move into 'queued' for local Runner execution
  const publishMode: WxChannelsPublishMode = VALID_MODES.has(input.publish_mode as WxChannelsPublishMode)
    ? (input.publish_mode as WxChannelsPublishMode)
    : existing.publish_mode;
  const scheduledAt =
    input.scheduled_at !== undefined ? cleanStr(input.scheduled_at, 32) : existing.scheduled_at;
  if (publishMode === 'schedule' && !scheduledAt) {
    throw new Error('选择「定时发表」时必须填写定时发布时间（YYYY-MM-DD HH:mm）');
  }
  const shortTitle =
    input.short_title !== undefined ? cleanStr(input.short_title, 64) : existing.short_title;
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
      note,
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

  const [candidates] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, platform, account_key, action, publish_mode, scheduled_at FROM wx_channels_publish_jobs
      WHERE status = 'queued'
      ORDER BY FIELD(action, 'bind_login', 'sync_account', 'publish_video'), created_at ASC
      LIMIT 100`,
  );

  const nowMs = Date.now();
  const readyCandidates = candidates.filter((row) =>
    isQueuedJobReadyToClaim(
      {
        platform: String(row.platform || 'wx_channels'),
        action: String(row.action || 'publish_video'),
        publish_mode: String(row.publish_mode || 'publish_now'),
        scheduled_at: String(row.scheduled_at || ''),
      },
      nowMs,
    ),
  );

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
    .replace(/\s+/g, ' ');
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
    skipDuplicateTitles?: boolean;
  },
): StaggeredPlanResult {
  const nowMs = opts.nowMs ?? Date.now();
  const staggerHours = Math.max(0, Math.min(24, Number(opts.staggerHours) || 0));
  const skipDup = opts.skipDuplicateTitles ?? staggerHours > 0;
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
    const seenTitles = new Set<string>(opts.existingPlatformTitles?.get(plat) || []);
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

    interleaved.forEach((job, slotIdx) => {
      if (staggerHours <= 0 || slotIdx === 0) {
        assignments.push({
          id: job.id,
          platform: plat,
          game_key: job.game_key,
          slotIndex: slotIdx,
          publishMode: 'publish_now',
          scheduledAt: '',
        });
      } else {
        const slotMs = computeGoldenHourSlotMs(nowMs, slotIdx, staggerHours);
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

export async function batchApproveWxChannelsJobs(input: {
  jobIds: number[];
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
  await ensureWxChannelsTables();
  const ids = Array.from(
    new Set((input.jobIds || []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)),
  ).slice(0, 60);
  if (ids.length === 0) return { approved: 0, skipped_duplicates: [], stagger_hours: 0, jobs: [] };

  const candidates: WxChannelsPublishJobRecord[] = [];
  for (const id of ids) {
    const existing = await getWxChannelsJob(id);
    if (!existing || existing.action !== 'publish_video') continue;
    if (existing.status !== 'pending_review' && existing.status !== 'failed') continue;
    candidates.push(existing);
  }

  const staggerHours = Math.max(0, Math.min(24, Number(input.staggerHours || 0)));
  const skipDup = input.skipDuplicateTitles ?? staggerHours > 0;

  const existingPlatformTitles = new Map<string, Set<string>>();
  if (skipDup && candidates.length > 0) {
    const pool = await getMysqlPool();
    const cutoff = Date.now() - 14 * 86_400_000;
    const [recentRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT platform, short_title FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND status IN ('succeeded', 'queued', 'running', 'awaiting_scan')
          AND updated_at >= ?`,
      [cutoff],
    );
    for (const r of recentRows) {
      const p = cleanPlatform(String(r.platform || 'wx_channels'));
      const t = normalizeTitleKey(String(r.short_title || ''));
      if (!t) continue;
      const set = existingPlatformTitles.get(p) || new Set<string>();
      set.add(t);
      existingPlatformTitles.set(p, set);
    }
  }

  const plan = planStaggeredBatchSchedule(
    candidates.map((c) => ({
      id: c.id,
      platform: c.platform,
      game_key: c.game_key,
      short_title: c.short_title,
      publish_mode: c.publish_mode,
    })),
    {
      staggerHours,
      existingPlatformTitles,
      skipDuplicateTitles: skipDup,
    },
  );

  const byId = new Map(candidates.map((c) => [c.id, c]));
  const jobs: WxChannelsPublishJobRecord[] = [];
  const pool = await getMysqlPool();

  for (const item of plan.assignments) {
    const existing = byId.get(item.id);
    if (!existing) continue;
    const targetMode: WxChannelsPublishMode =
      staggerHours > 0
        ? item.publishMode
        : input.publishMode || (existing.publish_mode === 'schedule' ? 'schedule' : 'publish_now');
    const updated = await reviewAndDispatchWxChannelsJob({
      id: item.id,
      decision: existing.status === 'failed' ? 'retry' : 'approve',
      publish_mode: targetMode,
      scheduled_at: staggerHours > 0 ? item.scheduledAt : undefined,
      actor: input.actor || (staggerHours > 0 ? `负责人智能错峰批准(${staggerHours}h)` : '负责人批量批准'),
    });
    if (updated) {
      if (staggerHours > 0 && item.scheduledAt) {
        await pool.query(
          `UPDATE wx_channels_publish_jobs SET step_text = ? WHERE id = ? AND status = 'queued'`,
          [`⏰ 智能错峰排期：将于 ${item.scheduledAt} 自动发片（跨游穿插·防判重）`, item.id],
        );
        updated.step_text = `⏰ 智能错峰排期：将于 ${item.scheduledAt} 自动发片（跨游穿插·防判重）`;
      }
      jobs.push(updated);
    }
  }
  return {
    approved: jobs.length,
    skipped_duplicates: plan.skippedDuplicates,
    stagger_hours: staggerHours,
    jobs,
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
    accounts,
    jobs,
  };
}
