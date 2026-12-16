import type mysql from 'mysql2/promise';

import {
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsPostSummary,
} from '../../shared/publishing';
import { getMysqlPool } from '../db';
import {
  reconcileSocialPostLedgerWithJobs,
  upsertSocialPostsLedger,
} from '../social-post-ledger';
import { recoverOfflinePublishingJobsForPlatform } from './recovery';
import {
  cleanAccountKey,
  cleanPlatform,
  cleanStr,
  defaultAccountKeyForPlatform,
  ensureWxChannelsTables,
  listWxChannelsAccounts,
  mapAccountRow,
  mapJobRow,
} from './schema';

export { listWxChannelsAccounts };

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
