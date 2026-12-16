import type mysql from 'mysql2/promise';

import {
  PUBLISHER_PLATFORM_META,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsJobAction,
  type WxChannelsJobStatus,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import { getMysqlPool, isMysqlMode } from '../db';
import {
  ensureSocialPostLedgerTables,
  loadDurableAccountPostsMap,
  parseJobCachedMetrics,
} from '../social-post-ledger';

export const VALID_PLATFORMS = new Set<PublisherPlatform>(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili']);
export const VALID_MEDIA_TYPES = new Set<PublisherMediaType>(['video', 'images']);
export const VALID_ACTIONS = new Set<WxChannelsJobAction>(['bind_login', 'sync_account', 'publish_video']);

export function cleanPlatform(v: unknown): PublisherPlatform {
  const s = String(v || 'wx_channels').trim().toLowerCase() as PublisherPlatform;
  return VALID_PLATFORMS.has(s) ? s : 'wx_channels';
}

export function cleanMediaType(v: unknown): PublisherMediaType {
  const s = String(v || 'video').trim().toLowerCase() as PublisherMediaType;
  return VALID_MEDIA_TYPES.has(s) ? s : 'video';
}

export function defaultAccountKeyForPlatform(platform: PublisherPlatform): string {
  return PUBLISHER_PLATFORM_META[platform]?.defaultAccountKey || 'luckygua_official';
}

export async function addColumnIfMissing(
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
export const VALID_MODES = new Set<WxChannelsPublishMode>(['draft', 'publish_now', 'schedule']);
export const VALID_STATUSES = new Set<WxChannelsJobStatus>([
  'pending_review',
  'queued',
  'running',
  'awaiting_scan',
  'succeeded',
  'failed',
  'rejected',
  'cancelled',
]);

export const JOB_STALE_TIMEOUT_MS = 18 * 60_000;

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

export function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('视频号自动发行管线仅支持 MySQL 模式');
  }
}

export function cleanStr(v: unknown, maxLen = 255): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function cleanAccountKey(v: unknown): string {
  const raw = String(v || 'luckygua_official')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return (raw || 'luckygua_official').slice(0, 64);
}

export function safeJsonParse<T>(raw: unknown, fallback: T): T {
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

export function mapAccountRow(row: Record<string, unknown>): WxChannelsAccountRecord {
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

export function mapJobRow(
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

export async function expireStaleJobs(): Promise<void> {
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

export class WxChannelsError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'WxChannelsError';
    this.statusCode = statusCode;
  }
}
