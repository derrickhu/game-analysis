/**
 * 多平台已发作品持久化台账与任务单强绑定引擎（Data Consistency Architecture）
 *
 * 解决原有「单页 recent_posts_json 覆盖写入」导致的数据丢失与翻页误报未发问题：
 *   1. `social_published_posts` 独立持久台账表（MySQL）：只做非破坏性 UPSERT 增量合并，
 *      永不因单页抓取（如小红书 10 条/页）或单次网络异常返回 [] 而擦除早期历史作品；
 *   2. 显式双向绑定（`social_published_posts.linked_job_id` <-> `wx_channels_publish_jobs.verified_post_key`）：
 *      首次匹配即永久锁定关联、自动回填历史缺失的 `published_feed_id`，并在任务单上沉淀 `cached_metrics_json`；
 *   3. 播放量单调高水位保护（`GREATEST`）+ 完整翻页扫描才计缺席次数（`missed_full_sync_count`），
 *      彻底杜绝「本来已发、发了几篇其他游戏后被挤到第 2 页就变成没发/未入库」的系统级故障。
 */

import type mysql from 'mysql2/promise';
import type {
  PublisherPlatform,
  WxChannelsJobCachedMetrics,
  WxChannelsPostSummary,
  WxChannelsPublishJobRecord,
} from '../shared/publishing';
import {
  buildStablePostKey,
  isStablePlatformFeedId,
  mergeAccountPostSnapshots,
  reconcileAccountPostsWithJobsPure,
} from '../shared/publishing-content-analytics';

function cleanStr(v: unknown, maxLen = 255): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

async function addColIfMissing(
  pool: mysql.Pool,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ? LIMIT 1`,
    [table, column],
  );
  if (rows.length > 0) return;
  try {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code !== 'ER_DUP_FIELDNAME') throw err;
  }
}

export async function ensureSocialPostLedgerTables(pool: mysql.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS social_published_posts (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      account_key VARCHAR(64) NOT NULL,
      platform VARCHAR(32) NOT NULL DEFAULT 'wx_channels',
      post_key VARCHAR(160) NOT NULL,
      feed_id VARCHAR(191) NOT NULL DEFAULT '',
      title VARCHAR(255) NOT NULL DEFAULT '',
      description TEXT NOT NULL,
      cover_url VARCHAR(512) NOT NULL DEFAULT '',
      status_label VARCHAR(64) NOT NULL DEFAULT '',
      create_time BIGINT NOT NULL DEFAULT 0,
      play_count INT NOT NULL DEFAULT 0,
      like_count INT NOT NULL DEFAULT 0,
      comment_count INT NOT NULL DEFAULT 0,
      forward_count INT NOT NULL DEFAULT 0,
      fav_count INT NOT NULL DEFAULT 0,
      linked_job_id BIGINT UNSIGNED NULL,
      linked_game_key VARCHAR(32) NOT NULL DEFAULT '',
      linked_creative_id VARCHAR(128) NOT NULL DEFAULT '',
      match_confidence VARCHAR(24) NOT NULL DEFAULT '',
      first_seen_at BIGINT NOT NULL,
      last_seen_at BIGINT NOT NULL,
      missed_full_sync_count INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_social_acct_post (account_key, post_key),
      KEY idx_social_acct_time (account_key, create_time),
      KEY idx_social_platform_feed (platform, feed_id),
      KEY idx_social_linked_job (linked_job_id),
      KEY idx_social_linked_game (linked_game_key, linked_creative_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await addColIfMissing(
    pool,
    'wx_channels_publish_jobs',
    'verified_post_key',
    "VARCHAR(160) NOT NULL DEFAULT '' AFTER published_feed_id",
  );
  await addColIfMissing(
    pool,
    'wx_channels_publish_jobs',
    'last_verified_on_platform_at',
    'BIGINT NULL AFTER verified_post_key',
  );
  await addColIfMissing(
    pool,
    'wx_channels_publish_jobs',
    'cached_metrics_json',
    "VARCHAR(1024) NOT NULL DEFAULT '' AFTER last_verified_on_platform_at",
  );
}

export function parseJobCachedMetrics(raw: unknown): WxChannelsJobCachedMetrics | null {
  if (!raw) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === 'object') {
    obj = raw as Record<string, unknown>;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  if (!obj) return null;
  return {
    feed_id: String(obj.feed_id || ''),
    post_key: String(obj.post_key || ''),
    status_label: String(obj.status_label || ''),
    play_count: Math.max(0, Number(obj.play_count || 0)),
    like_count: Math.max(0, Number(obj.like_count || 0)),
    comment_count: Math.max(0, Number(obj.comment_count || 0)),
    forward_count: Math.max(0, Number(obj.forward_count || 0)),
    fav_count: Math.max(0, Number(obj.fav_count || 0)),
    synced_at: Math.max(0, Number(obj.synced_at || 0)),
  };
}

function mapLedgerRowToPostSummary(row: Record<string, unknown>): WxChannelsPostSummary {
  return {
    post_key: String(row.post_key || ''),
    feed_id: String(row.feed_id || ''),
    title: String(row.title || ''),
    description: String(row.description || ''),
    create_time: Number(row.create_time || 0),
    status_label: String(row.status_label || ''),
    play_count: Math.max(0, Number(row.play_count || 0)),
    like_count: Math.max(0, Number(row.like_count || 0)),
    comment_count: Math.max(0, Number(row.comment_count || 0)),
    forward_count: Math.max(0, Number(row.forward_count || 0)),
    fav_count: Math.max(0, Number(row.fav_count || 0)),
    cover_url: String(row.cover_url || ''),
    linked_job_id: row.linked_job_id != null ? Number(row.linked_job_id) : null,
    linked_game_key: String(row.linked_game_key || ''),
    linked_creative_id: String(row.linked_creative_id || ''),
    first_seen_at: Number(row.first_seen_at || 0),
    last_seen_at: Number(row.last_seen_at || 0),
    missed_full_sync_count: Math.max(0, Number(row.missed_full_sync_count || 0)),
  };
}

export async function loadDurableAccountPosts(
  pool: mysql.Pool,
  accountKey: string,
  limit = 300,
): Promise<WxChannelsPostSummary[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.round(limit)));
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM social_published_posts
      WHERE account_key = ?
      ORDER BY create_time DESC, last_seen_at DESC, id DESC
      LIMIT ?`,
    [accountKey, safeLimit],
  );
  return rows.map((r) => mapLedgerRowToPostSummary(r));
}

export async function loadDurableAccountPostsMap(
  pool: mysql.Pool,
  accountKeys: string[],
  limitPerAccount = 300,
): Promise<Map<string, WxChannelsPostSummary[]>> {
  const out = new Map<string, WxChannelsPostSummary[]>();
  const uniq = Array.from(new Set(accountKeys.filter(Boolean)));
  if (uniq.length === 0) return out;
  const maxRows = Math.min(2500, uniq.length * Math.max(50, limitPerAccount));
  const placeholders = uniq.map(() => '?').join(', ');
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM social_published_posts
      WHERE account_key IN (${placeholders})
      ORDER BY create_time DESC, last_seen_at DESC, id DESC
      LIMIT ?`,
    [...uniq, maxRows],
  );
  for (const r of rows) {
    const k = String(r.account_key || '');
    if (!k) continue;
    const list = out.get(k) || [];
    if (list.length < limitPerAccount) {
      list.push(mapLedgerRowToPostSummary(r));
      out.set(k, list);
    }
  }
  return out;
}

async function upsertSinglePostRow(
  pool: mysql.Pool,
  accountKey: string,
  platform: PublisherPlatform,
  post: WxChannelsPostSummary,
  now: number,
  extra?: {
    linkedJobId?: number | null;
    linkedGameKey?: string;
    linkedCreativeId?: string;
    matchConfidence?: string;
  },
): Promise<void> {
  const postKey = buildStablePostKey(platform, post);
  const playCount = Math.max(0, Math.round(Number(post.play_count || 0)));
  const likeCount = Math.max(0, Math.round(Number(post.like_count || 0)));
  const commentCount = Math.max(0, Math.round(Number(post.comment_count || 0)));
  const forwardCount = Math.max(0, Math.round(Number(post.forward_count || 0)));
  const favCount = Math.max(0, Math.round(Number(post.fav_count || 0)));
  const firstSeen = Number(post.first_seen_at || now);
  const lastSeen = Number(post.last_seen_at || now);
  const missed = Math.max(0, Math.round(Number(post.missed_full_sync_count || 0)));
  const linkedJobId = extra?.linkedJobId ?? post.linked_job_id ?? null;
  const linkedGameKey = cleanStr(extra?.linkedGameKey ?? post.linked_game_key ?? '', 32);
  const linkedCreativeId = cleanStr(extra?.linkedCreativeId ?? post.linked_creative_id ?? '', 128);
  const matchConfidence = cleanStr(extra?.matchConfidence ?? '', 24);

  await pool.query(
    `INSERT INTO social_published_posts (
       account_key, platform, post_key, feed_id, title, description, cover_url, status_label,
       create_time, play_count, like_count, comment_count, forward_count, fav_count,
       linked_job_id, linked_game_key, linked_creative_id, match_confidence,
       first_seen_at, last_seen_at, missed_full_sync_count, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       feed_id = IF(VALUES(feed_id) <> '', VALUES(feed_id), feed_id),
       title = IF(VALUES(title) <> '', VALUES(title), title),
       description = IF(VALUES(description) <> '', VALUES(description), description),
       cover_url = IF(VALUES(cover_url) <> '', VALUES(cover_url), cover_url),
       status_label = IF(VALUES(status_label) <> '', VALUES(status_label), status_label),
       create_time = IF(VALUES(create_time) > 0, VALUES(create_time), create_time),
       play_count = GREATEST(play_count, VALUES(play_count)),
       like_count = IF(
         VALUES(play_count) > 0 OR VALUES(like_count) > 0 OR VALUES(comment_count) > 0 OR VALUES(forward_count) > 0 OR VALUES(fav_count) > 0 OR play_count = 0,
         VALUES(like_count),
         like_count
       ),
       comment_count = IF(
         VALUES(play_count) > 0 OR VALUES(like_count) > 0 OR VALUES(comment_count) > 0 OR VALUES(forward_count) > 0 OR VALUES(fav_count) > 0 OR play_count = 0,
         VALUES(comment_count),
         comment_count
       ),
       forward_count = IF(
         VALUES(play_count) > 0 OR VALUES(like_count) > 0 OR VALUES(comment_count) > 0 OR VALUES(forward_count) > 0 OR VALUES(fav_count) > 0 OR play_count = 0,
         VALUES(forward_count),
         forward_count
       ),
       fav_count = IF(
         VALUES(play_count) > 0 OR VALUES(like_count) > 0 OR VALUES(comment_count) > 0 OR VALUES(forward_count) > 0 OR VALUES(fav_count) > 0 OR play_count = 0,
         VALUES(fav_count),
         fav_count
       ),
       linked_job_id = COALESCE(linked_job_id, VALUES(linked_job_id)),
       linked_game_key = IF(linked_game_key <> '', linked_game_key, VALUES(linked_game_key)),
       linked_creative_id = IF(linked_creative_id <> '', linked_creative_id, VALUES(linked_creative_id)),
       match_confidence = IF(match_confidence <> '', match_confidence, VALUES(match_confidence)),
       last_seen_at = GREATEST(last_seen_at, VALUES(last_seen_at)),
       missed_full_sync_count = VALUES(missed_full_sync_count),
       updated_at = VALUES(updated_at)`,
    [
      accountKey,
      platform,
      postKey,
      cleanStr(post.feed_id, 191),
      cleanStr(post.title, 255),
      String(post.description || ''),
      cleanStr(post.cover_url, 512),
      cleanStr(post.status_label, 64),
      Math.max(0, Number(post.create_time || 0)),
      playCount,
      likeCount,
      commentCount,
      forwardCount,
      favCount,
      linkedJobId,
      linkedGameKey,
      linkedCreativeId,
      matchConfidence,
      firstSeen,
      lastSeen,
      missed,
      now,
    ],
  );
}

/**
 * 非破坏性同步账号作品到持久台账：
 * - 首次同步自动把历史 `recent_posts_json` 迁移进 `social_published_posts`；
 * - 忽略空数组 [] 故障覆写；
 * - 仅在 `syncIsComplete=true` 时才对未出现旧作累记 `missed_full_sync_count`。
 */
export async function upsertSocialPostsLedger(
  pool: mysql.Pool,
  params: {
    accountKey: string;
    platform: PublisherPlatform;
    incomingPosts?: WxChannelsPostSummary[];
    legacyPosts?: WxChannelsPostSummary[];
    syncIsComplete?: boolean;
    now: number;
  },
): Promise<{
  totalDurablePosts: number;
  durablePosts: WxChannelsPostSummary[];
}> {
  const { accountKey, platform, legacyPosts = [], now } = params;
  const incomingRaw = Array.isArray(params.incomingPosts) ? params.incomingPosts : [];
  const existing = await loadDurableAccountPosts(pool, accountKey, 500);

  // 1) 无损迁移：若历史 recent_posts_json 里有尚未进入台账的作品，先回填进台账
  const existingKeys = new Set(existing.map((p) => buildStablePostKey(platform, p)));
  const seededBase: WxChannelsPostSummary[] = [...existing];
  for (const lp of legacyPosts) {
    if (!lp) continue;
    const k = buildStablePostKey(platform, lp);
    if (existingKeys.has(k)) continue;
    existingKeys.add(k);
    const normalized: WxChannelsPostSummary = {
      ...lp,
      post_key: k,
      first_seen_at: Number(lp.create_time || now),
      last_seen_at: Number(lp.last_seen_at || lp.create_time || now),
      missed_full_sync_count: 0,
    };
    seededBase.push(normalized);
    await upsertSinglePostRow(pool, accountKey, platform, normalized, now);
  }

  // 2) 空抓取保护：单次接口闪断/未加载出作品返回 [] 时，绝不覆盖既有台账、也不计缺席
  const effectiveSyncComplete = Boolean(params.syncIsComplete) && incomingRaw.length > 0;
  const { merged, seenKeys, missedKeys } = mergeAccountPostSnapshots(seededBase, incomingRaw, {
    platform,
    now,
    syncIsComplete: effectiveSyncComplete,
    maxRetained: 500,
  });

  // 3) 仅写回本轮新增/刷新或状态变化的条目，最小化 MySQL 写开销
  const mergedByKey = new Map(merged.map((p) => [buildStablePostKey(platform, p), p]));
  for (const key of seenKeys) {
    const item = mergedByKey.get(key);
    if (item) {
      await upsertSinglePostRow(pool, accountKey, platform, item, now);
    }
  }
  if (effectiveSyncComplete && missedKeys.size > 0) {
    const keys = Array.from(missedKeys);
    const placeholders = keys.map(() => '?').join(', ');
    await pool.query(
      `UPDATE social_published_posts
          SET missed_full_sync_count = missed_full_sync_count + 1,
              updated_at = ?
        WHERE account_key = ? AND post_key IN (${placeholders})`,
      [now, accountKey, ...keys],
    );
  }

  const durablePosts = await loadDurableAccountPosts(pool, accountKey, 300);
  const [cntRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt FROM social_published_posts WHERE account_key = ?`,
    [accountKey],
  );
  const totalDurablePosts = Math.max(durablePosts.length, Number(cntRows[0]?.cnt || 0));
  return { totalDurablePosts, durablePosts };
}

/**
 * 发布成功回执实时落盘：
 * 当 Runner 刚发完一条视频/图文并拿到官方 feed_id，立刻在台账与任务单建立永久绑定，
 * 无需等待下一次 10 分钟保活巡检即可锁死「已发归属关系」。
 */
export async function recordPublishedJobReceipt(
  pool: mysql.Pool,
  job: WxChannelsPublishJobRecord,
  now: number,
): Promise<void> {
  if (!job || job.action !== 'publish_video' || job.status !== 'succeeded') return;
  const feedId = cleanStr(job.published_feed_id, 191);
  if (!feedId) return;

  // 只要平台明确返回了官方 feed_id，立刻打上已实证戳（即使微信 export/ 会话密文会轮换，也证明该条确实发成功）
  let postKey = '';
  if (isStablePlatformFeedId(job.platform, feedId)) {
    const receiptPost: WxChannelsPostSummary = {
      feed_id: feedId,
      title: cleanStr(job.short_title, 255),
      description: String(job.description || ''),
      cover_url: cleanStr(job.cover_url || job.image_urls?.[0] || '', 512),
      status_label: '已发布',
      create_time: Number(job.finished_at || job.updated_at || now),
      play_count: 0,
      like_count: 0,
      comment_count: 0,
      forward_count: 0,
      fav_count: 0,
      first_seen_at: now,
      last_seen_at: now,
      missed_full_sync_count: 0,
    };
    postKey = buildStablePostKey(job.platform, receiptPost);
    await upsertSinglePostRow(pool, job.account_key, job.platform, receiptPost, now, {
      linkedJobId: job.id,
      linkedGameKey: job.game_key,
      linkedCreativeId: job.creative_id,
      matchConfidence: 'publish_receipt',
    });
  }

  await pool.query(
    `UPDATE wx_channels_publish_jobs
        SET verified_post_key = IF(? <> '', ?, verified_post_key),
            last_verified_on_platform_at = GREATEST(COALESCE(last_verified_on_platform_at, 0), ?),
            updated_at = GREATEST(updated_at, ?)
      WHERE id = ?`,
    [postKey, postKey, now, now, job.id],
  );
}

/**
 * 服务端持久化对账器：
 * 将持久台账 `social_published_posts` 与该平台所有已发布任务单做确定性 1 对 1 绑定，
 * 回填早期任务缺失的 `published_feed_id`、`verified_post_key`、`last_verified_on_platform_at` 与 `cached_metrics_json`。
 */
export async function reconcileSocialPostLedgerWithJobs(
  pool: mysql.Pool,
  params: {
    accountKey: string;
    platform: PublisherPlatform;
    now: number;
    mapJobRow: (row: Record<string, unknown>, opts?: { omitLargeImages?: boolean }) => WxChannelsPublishJobRecord;
  },
): Promise<{ boundCount: number; durablePosts: WxChannelsPostSummary[] }> {
  const { accountKey, platform, now, mapJobRow } = params;
  const durablePosts = await loadDurableAccountPosts(pool, accountKey, 500);
  if (durablePosts.length === 0) {
    return { boundCount: 0, durablePosts: [] };
  }

  const [jobRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_channels_publish_jobs
      WHERE platform = ? AND action = 'publish_video'
        AND (status = 'succeeded' OR published_feed_id <> '')
        AND (account_key = ? OR account_key = '')
      ORDER BY id DESC
      LIMIT 500`,
    [platform, accountKey],
  );
  const jobs = jobRows.map((r) => mapJobRow(r, { omitLargeImages: true }));
  const bindings = reconcileAccountPostsWithJobsPure(durablePosts, jobs, platform);

  for (const b of bindings) {
    const metricsPayload: WxChannelsJobCachedMetrics = {
      feed_id: b.feed_id || b.post.feed_id || '',
      post_key: b.post_key,
      status_label: b.post.status_label || '已发布',
      play_count: Math.max(0, Number(b.post.play_count || 0)),
      like_count: Math.max(0, Number(b.post.like_count || 0)),
      comment_count: Math.max(0, Number(b.post.comment_count || 0)),
      forward_count: Math.max(0, Number(b.post.forward_count || 0)),
      fav_count: Math.max(0, Number(b.post.fav_count || 0)),
      synced_at: Number(b.post.last_seen_at || now),
    };
    const verifiedAt = Math.max(Number(b.post.last_seen_at || 0), now);

    await pool.query(
      `UPDATE social_published_posts
          SET linked_job_id = COALESCE(linked_job_id, ?),
              linked_game_key = IF(linked_game_key <> '', linked_game_key, ?),
              linked_creative_id = IF(linked_creative_id <> '', linked_creative_id, ?),
              match_confidence = IF(match_confidence <> '', match_confidence, ?),
              updated_at = GREATEST(updated_at, ?)
        WHERE account_key = ? AND post_key = ?`,
      [b.job_id, cleanStr(b.game_key, 32), cleanStr(b.creative_id, 128), b.confidence, now, accountKey, b.post_key],
    );

    // 仅当任务原 published_feed_id 为空、且找到稳定 feed_id 时才回填（不覆盖已有微信/抖音原生回执 ID）
    const backfillFeed = isStablePlatformFeedId(platform, b.feed_id) ? cleanStr(b.feed_id, 128) : '';
    await pool.query(
      `UPDATE wx_channels_publish_jobs
          SET verified_post_key = ?,
              published_feed_id = IF(published_feed_id = '' AND ? <> '', ?, published_feed_id),
              last_verified_on_platform_at = GREATEST(COALESCE(last_verified_on_platform_at, 0), ?),
              cached_metrics_json = ?
        WHERE id = ?`,
      [b.post_key, backfillFeed, backfillFeed, verifiedAt, JSON.stringify(metricsPayload), b.job_id],
    );
  }

  const refreshedPosts = await loadDurableAccountPosts(pool, accountKey, 300);
  return { boundCount: bindings.length, durablePosts: refreshedPosts };
}
