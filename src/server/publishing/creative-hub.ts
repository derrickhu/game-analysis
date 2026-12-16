/**
 * GameOS 统一素材资产母库（Creative-First Foundational Asset Hub）服务端聚合与演化引擎。
 *
 * 单一事实来源（SSOT）：
 *   以 `promo_creatives` 为基础母库，并行聚合上层三轨真实表现：
 *     1) 官号矩阵（`wx_channels_publish_jobs` + `social_published_posts`）
 *     2) 达人 / CPS（公开领料站开关 + `cps_creator_outreach.linked_creative_ids_json` + `gift_code_attribution_map` + `user_attribution`）
 *     3) AI 付费投放（`ua_campaigns` + `ua_ad_daily_metrics`）
 *   并提供跨轨一键操作：三轨开关、母片派生 V+1 演化变体、历史孤片回补入库、达人素材绑定。
 *   设计为严格零循环依赖：直接通过 MySQL 连接池读取关联业务表（表不存在时优雅降级为空）。
 */
import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  buildNextEvolvedCreativeId,
  computeCreativeHubVerdict,
  inferCreativeAssetRole,
  inferCreativeVersionTag,
  type CreativeAssetRole,
  type CreativeHubAssetItem,
  type CreativeHubLinkedCreator,
  type CreativeHubOverviewResponse,
} from '../../shared/creative-hub';
import {
  PUBLISHER_PLATFORM_ORDER,
  type PromoCreativeRecord,
  type PublisherPlatform,
} from '../../shared/publishing';
import { getMysqlPool } from '../db';
import { toShanghaiDateKey } from '../time';
import {
  listPromoCreatives,
  markCreativesDistributedToTrack,
  upsertPromoCreatives,
} from './assets-and-costs';
import { addDays, cleanStr, dateStartTs, ensurePublishingTables, round2, round4 } from './schema';

const VALID_PLATFORMS = new Set<PublisherPlatform>(PUBLISHER_PLATFORM_ORDER);

function normalizePlatform(raw: unknown): PublisherPlatform {
  const s = cleanStr(raw, 32).toLowerCase() as PublisherPlatform;
  return VALID_PLATFORMS.has(s) ? s : 'wx_channels';
}

function parseJsonStringArray(raw: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((x) => cleanStr(x, 128)).filter(Boolean);
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? parsed.map((x) => cleanStr(x, 128)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

async function safeQueryRows(
  pool: mysql.Pool,
  sql: string,
  params: unknown[] = [],
): Promise<mysql.RowDataPacket[]> {
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
    return rows;
  } catch {
    return [];
  }
}

/**
 * 历史孤片自愈同步：
 *  1) 将 `wx_channels_publish_jobs` 里已有 `creative_id` 但尚未落入 `promo_creatives` 的片子自动补录为母库资产；
 *  2) 将 `ua_campaigns` 已绑定的 `creative_ids` 自动点亮母库 `distribute_paid_ua = 1`。
 */
export async function syncCreativeHubFromUpstreamTracks(): Promise<{
  backfilled_from_official: number;
  synced_ua_flags: number;
}> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();

  const [existingCreatives, jobRows, uaCampRows] = await Promise.all([
    listPromoCreatives({ limit: 500 }),
    safeQueryRows(
      pool,
      `SELECT game_key, creative_id, media_type, video_url, image_urls_json, cover_url, short_title, description,
              MAX(updated_at) AS last_ts
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND creative_id <> ''
        GROUP BY game_key, creative_id, media_type, video_url, image_urls_json, cover_url, short_title, description
        ORDER BY last_ts DESC
        LIMIT 300`,
    ),
    safeQueryRows(pool, `SELECT game_key, creative_ids_json FROM ua_campaigns`),
  ]);

  const existingKeys = new Set(existingCreatives.map((c) => `${c.game_key}::${c.creative_id}`));
  const seenNew = new Set<string>();
  let backfilled = 0;

  for (const r of jobRows) {
    const gameKey = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const creativeId = cleanStr(r.creative_id, 128);
    if (!gameKey || !creativeId) continue;
    const composite = `${gameKey}::${creativeId}`;
    if (existingKeys.has(composite) || seenNew.has(composite)) continue;
    seenNew.add(composite);
    const images = parseJsonStringArray(r.image_urls_json);
    const previewUrl = cleanStr(r.video_url, 512) || images[0] || '';
    const coverUrl = cleanStr(r.cover_url, 512);
    const title = cleanStr(r.short_title, 191) || creativeId;
    const role = inferCreativeAssetRole({ creative_id: creativeId, title });
    const ver = inferCreativeVersionTag({ creative_id: creativeId, asset_role: role });
    await pool.query(
      `INSERT IGNORE INTO promo_creatives (
         game_key, creative_id, channel_group, format, hook_type, visual_style,
         core_mechanic_tag, title, preview_url, asset_source_path, script_summary,
         status, asset_role, parent_creative_id, version_tag, cover_url, duration_sec,
         watermark_free, distribute_official, distribute_creator_kit, distribute_paid_ua,
         evolution_note, created_at, updated_at
       ) VALUES (?, ?, 'creator_content', ?, '', '', '', ?, ?, ?, ?, 'fresh', ?, '', ?, ?, 0, 0, 1, 0, 0, '', ?, ?)`,
      [
        gameKey,
        creativeId,
        cleanStr(r.media_type, 16) === 'images' ? 'image_card' : 'video_9x16',
        title,
        previewUrl,
        coverUrl,
        String(r.description || '').slice(0, 2000),
        role,
        ver,
        coverUrl,
        now,
        now,
      ],
    );
    backfilled += 1;
  }

  let syncedUaFlags = 0;
  for (const r of uaCampRows) {
    const gameKey = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cids = parseJsonStringArray(r.creative_ids_json);
    if (cids.length > 0) {
      syncedUaFlags += await markCreativesDistributedToTrack({
        game_key: gameKey,
        creative_ids: cids,
        distribute_paid_ua: true,
      }).catch(() => 0);
    }
  }

  return {
    backfilled_from_official: backfilled,
    synced_ua_flags: syncedUaFlags,
  };
}

/**
 * 获取素材母库 360° 全景视图：每支素材的血统谱系 + 官号 × 达人 × 投放三轨实时实绩 + 跨轨演化建议。
 */
export async function getCreativeAssetHubOverview(options?: {
  gameKey?: string;
  status?: string;
  assetRole?: string;
  track?: 'all' | 'official' | 'creator' | 'ua' | 'gap';
  search?: string;
  days?: number;
  autoSync?: boolean;
}): Promise<CreativeHubOverviewResponse> {
  await ensurePublishingTables();
  if (options?.autoSync) {
    await syncCreativeHubFromUpstreamTracks().catch(() => undefined);
  }

  const pool = await getMysqlPool();
  const windowDays = Math.max(1, Math.min(90, Number(options?.days) || 30));
  const now = Date.now();
  const toDate = toShanghaiDateKey(now);
  const fromDate = addDays(toDate, -(windowDays - 1));
  const fromTs = dateStartTs(fromDate);
  const filterGame =
    options?.gameKey && options.gameKey !== 'all'
      ? resolveCanonicalGameKey(options.gameKey)
      : '';

  const [
    creatives,
    jobRows,
    postRows,
    outreachRows,
    giftCodeRows,
    attrRows,
    uaCampRows,
    uaMetricRows,
  ] = await Promise.all([
    listPromoCreatives({ gameKey: filterGame || undefined, limit: 500 }),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT id, game_key, creative_id, platform, status, finished_at, updated_at
             FROM wx_channels_publish_jobs
            WHERE action = 'publish_video' AND creative_id <> '' AND game_key = ?`
        : `SELECT id, game_key, creative_id, platform, status, finished_at, updated_at
             FROM wx_channels_publish_jobs
            WHERE action = 'publish_video' AND creative_id <> ''`,
      filterGame ? [filterGame] : [],
    ),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT linked_game_key, linked_creative_id, platform, play_count, like_count, comment_count, forward_count, create_time
             FROM social_published_posts
            WHERE linked_creative_id <> '' AND linked_game_key = ?`
        : `SELECT linked_game_key, linked_creative_id, platform, play_count, like_count, comment_count, forward_count, create_time
             FROM social_published_posts
            WHERE linked_creative_id <> ''`,
      filterGame ? [filterGame] : [],
    ),
    safeQueryRows(
      pool,
      `SELECT id, creator_name, platform, status, follower_count, target_game_key, linked_creative_ids_json
         FROM cps_creator_outreach`,
    ),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT game_key, creative_id, gift_code FROM gift_code_attribution_map WHERE creative_id <> '' AND game_key = ?`
        : `SELECT game_key, creative_id, gift_code FROM gift_code_attribution_map WHERE creative_id <> ''`,
      filterGame ? [filterGame] : [],
    ),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT game_key, creative_id, COUNT(DISTINCT user_key) AS users_cnt
             FROM user_attribution
            WHERE creative_id <> '' AND first_seen_ts >= ? AND game_key = ?
            GROUP BY game_key, creative_id`
        : `SELECT game_key, creative_id, COUNT(DISTINCT user_key) AS users_cnt
             FROM user_attribution
            WHERE creative_id <> '' AND first_seen_ts >= ?
            GROUP BY game_key, creative_id`,
      filterGame ? [fromTs, filterGame] : [fromTs],
    ),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT id, game_key, campaign_name, status, creative_ids_json FROM ua_campaigns WHERE game_key = ?`
        : `SELECT id, game_key, campaign_name, status, creative_ids_json FROM ua_campaigns`,
      filterGame ? [filterGame] : [],
    ),
    safeQueryRows(
      pool,
      filterGame
        ? `SELECT campaign_id, game_key, creative_id, spend_cny, impressions, clicks,
                  platform_conversions, attributed_new_users, d1_revenue_cny, d7_revenue_cny
             FROM ua_ad_daily_metrics
            WHERE metric_date >= ? AND game_key = ?`
        : `SELECT campaign_id, game_key, creative_id, spend_cny, impressions, clicks,
                  platform_conversions, attributed_new_users, d1_revenue_cny, d7_revenue_cny
             FROM ua_ad_daily_metrics
            WHERE metric_date >= ?`,
      filterGame ? [fromDate, filterGame] : [fromDate],
    ),
  ]);

  // 1) 建立父子谱系 children 索引
  const childrenMap = new Map<string, string[]>();
  for (const cr of creatives) {
    const parent = cleanStr(cr.parent_creative_id, 128);
    if (!parent) continue;
    const key = `${cr.game_key}::${parent}`;
    const list = childrenMap.get(key) || [];
    list.push(cr.creative_id);
    childrenMap.set(key, list);
  }

  // 2) 聚合官号轨（jobs + social_published_posts）
  const officialJobsMap = new Map<
    string,
    {
      published: Set<PublisherPlatform>;
      queued: Set<PublisherPlatform>;
      failed: Set<PublisherPlatform>;
      jobsCount: number;
      lastPublishedAt: number | null;
    }
  >();
  for (const r of jobRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cid = cleanStr(r.creative_id, 128);
    if (!cid) continue;
    const key = `${gk}::${cid}`;
    const entry = officialJobsMap.get(key) || {
      published: new Set<PublisherPlatform>(),
      queued: new Set<PublisherPlatform>(),
      failed: new Set<PublisherPlatform>(),
      jobsCount: 0,
      lastPublishedAt: null,
    };
    const plat = normalizePlatform(r.platform);
    const st = cleanStr(r.status, 24);
    entry.jobsCount += 1;
    if (st === 'succeeded') {
      entry.published.add(plat);
      const fin = Number(r.finished_at || r.updated_at || 0);
      if (fin > 0 && (!entry.lastPublishedAt || fin > entry.lastPublishedAt)) {
        entry.lastPublishedAt = fin;
      }
    } else if (st === 'queued' || st === 'running' || st === 'awaiting_scan' || st === 'pending_review') {
      entry.queued.add(plat);
    } else if (st === 'failed') {
      entry.failed.add(plat);
    }
    officialJobsMap.set(key, entry);
  }

  const officialPostsMap = new Map<
    string,
    {
      platforms: Set<PublisherPlatform>;
      plays: number;
      likes: number;
      comments: number;
      shares: number;
      lastPostTime: number | null;
    }
  >();
  for (const r of postRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.linked_game_key, 32));
    const cid = cleanStr(r.linked_creative_id, 128);
    if (!cid) continue;
    const key = `${gk}::${cid}`;
    const entry = officialPostsMap.get(key) || {
      platforms: new Set<PublisherPlatform>(),
      plays: 0,
      likes: 0,
      comments: 0,
      shares: 0,
      lastPostTime: null,
    };
    entry.platforms.add(normalizePlatform(r.platform));
    entry.plays += Math.max(0, Number(r.play_count || 0));
    entry.likes += Math.max(0, Number(r.like_count || 0));
    entry.comments += Math.max(0, Number(r.comment_count || 0));
    entry.shares += Math.max(0, Number(r.forward_count || 0));
    const ct = Number(r.create_time || 0);
    if (ct > 0 && (!entry.lastPostTime || ct > entry.lastPostTime)) {
      entry.lastPostTime = ct;
    }
    officialPostsMap.set(key, entry);
  }

  // 3) 聚合达人/CPS 轨（达人建联绑定 + 口令码 + 归因新增）
  const creatorsByCreative = new Map<string, CreativeHubLinkedCreator[]>();
  for (const r of outreachRows) {
    const linkedIds = parseJsonStringArray(r.linked_creative_ids_json);
    if (linkedIds.length === 0) continue;
    const creatorItem: CreativeHubLinkedCreator = {
      id: Number(r.id),
      creator_name: cleanStr(r.creator_name, 128),
      platform: normalizePlatform(r.platform),
      status: cleanStr(r.status, 24),
      follower_count: Math.max(0, Number(r.follower_count || 0)),
    };
    const gk = resolveCanonicalGameKey(cleanStr(r.target_game_key, 32));
    for (const cid of linkedIds) {
      // 同时按 game+cid 与 cid 通配挂载，避免达人切目标游戏后脱钩
      for (const k of [`${gk}::${cid}`, `*::${cid}`]) {
        const arr = creatorsByCreative.get(k) || [];
        if (!arr.some((x) => x.id === creatorItem.id)) arr.push(creatorItem);
        creatorsByCreative.set(k, arr);
      }
    }
  }

  const giftCodesByCreative = new Map<string, string[]>();
  for (const r of giftCodeRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cid = cleanStr(r.creative_id, 128);
    const code = cleanStr(r.gift_code, 32);
    if (!cid || !code) continue;
    const key = `${gk}::${cid}`;
    const arr = giftCodesByCreative.get(key) || [];
    if (!arr.includes(code)) arr.push(code);
    giftCodesByCreative.set(key, arr);
  }

  const attrUsersByCreative = new Map<string, number>();
  for (const r of attrRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cid = cleanStr(r.creative_id, 128);
    if (!cid) continue;
    attrUsersByCreative.set(`${gk}::${cid}`, Math.max(0, Number(r.users_cnt || 0)));
  }

  // 4) 聚合 AI 投放轨（ua_campaigns + ua_ad_daily_metrics）
  const campMetricsByCampId = new Map<
    number,
    { spend: number; imp: number; clicks: number; conv: number; d1Rev: number; d7Rev: number }
  >();
  const directMetricsByCreative = new Map<
    string,
    { spend: number; imp: number; clicks: number; conv: number; d1Rev: number; d7Rev: number }
  >();
  for (const m of uaMetricRows) {
    const spend = Number(m.spend_cny || 0);
    const imp = Number(m.impressions || 0);
    const clicks = Number(m.clicks || 0);
    const conv = Number(m.attributed_new_users || m.platform_conversions || 0);
    const d1Rev = Number(m.d1_revenue_cny || 0);
    const d7Rev = Number(m.d7_revenue_cny || 0);
    const campId = Number(m.campaign_id || 0);
    if (campId > 0) {
      const prev = campMetricsByCampId.get(campId) || {
        spend: 0,
        imp: 0,
        clicks: 0,
        conv: 0,
        d1Rev: 0,
        d7Rev: 0,
      };
      prev.spend += spend;
      prev.imp += imp;
      prev.clicks += clicks;
      prev.conv += conv;
      prev.d1Rev += d1Rev;
      prev.d7Rev += d7Rev;
      campMetricsByCampId.set(campId, prev);
    }
    const cid = cleanStr(m.creative_id, 128);
    if (cid) {
      const gk = resolveCanonicalGameKey(cleanStr(m.game_key, 32));
      const key = `${gk}::${cid}`;
      const prev = directMetricsByCreative.get(key) || {
        spend: 0,
        imp: 0,
        clicks: 0,
        conv: 0,
        d1Rev: 0,
        d7Rev: 0,
      };
      prev.spend += spend;
      prev.imp += imp;
      prev.clicks += clicks;
      prev.conv += conv;
      prev.d1Rev += d1Rev;
      prev.d7Rev += d7Rev;
      directMetricsByCreative.set(key, prev);
    }
  }

  const uaByCreative = new Map<
    string,
    {
      campaignIds: number[];
      campaignNames: string[];
      activeCount: number;
      spend: number;
      imp: number;
      clicks: number;
      conv: number;
      d1Rev: number;
      d7Rev: number;
    }
  >();
  for (const camp of uaCampRows) {
    const campId = Number(camp.id);
    const gk = resolveCanonicalGameKey(cleanStr(camp.game_key, 32));
    const name = cleanStr(camp.campaign_name, 128);
    const status = cleanStr(camp.status, 24);
    const cids = parseJsonStringArray(camp.creative_ids_json);
    if (cids.length === 0) continue;
    const cm = campMetricsByCampId.get(campId);
    const share = 1 / cids.length;
    for (const cid of cids) {
      const key = `${gk}::${cid}`;
      const entry = uaByCreative.get(key) || {
        campaignIds: [],
        campaignNames: [],
        activeCount: 0,
        spend: 0,
        imp: 0,
        clicks: 0,
        conv: 0,
        d1Rev: 0,
        d7Rev: 0,
      };
      entry.campaignIds.push(campId);
      entry.campaignNames.push(name);
      if (status === 'active') entry.activeCount += 1;
      if (cm) {
        entry.spend += cm.spend * share;
        entry.imp += Math.round(cm.imp * share);
        entry.clicks += Math.round(cm.clicks * share);
        entry.conv += Math.round(cm.conv * share);
        entry.d1Rev += cm.d1Rev * share;
        entry.d7Rev += cm.d7Rev * share;
      }
      uaByCreative.set(key, entry);
    }
  }

  // 5) 组装完整 360° 素材资产视图
  const allAssets: CreativeHubAssetItem[] = creatives.map((cr) => {
    const key = `${cr.game_key}::${cr.creative_id}`;
    const desc = getGameDescriptor(cr.game_key);
    const jobStat = officialJobsMap.get(key);
    const postStat = officialPostsMap.get(key);

    const publishedSet = new Set<PublisherPlatform>([
      ...(jobStat ? Array.from(jobStat.published) : []),
      ...(postStat ? Array.from(postStat.platforms) : []),
    ]);
    const queuedPlatforms = jobStat
      ? Array.from(jobStat.queued).filter((p) => !publishedSet.has(p))
      : [];
    const failedPlatforms = jobStat
      ? Array.from(jobStat.failed).filter((p) => !publishedSet.has(p))
      : [];
    const totalPlays = postStat?.plays || 0;
    const totalLikes = postStat?.likes || 0;
    const totalComments = postStat?.comments || 0;
    const totalShares = postStat?.shares || 0;
    const totalEng = totalLikes + totalComments + totalShares;
    const official = {
      enabled: cr.distribute_official !== false,
      published_platforms: PUBLISHER_PLATFORM_ORDER.filter((p) => publishedSet.has(p)),
      queued_platforms: queuedPlatforms,
      failed_platforms: failedPlatforms,
      jobs_count: jobStat?.jobsCount || 0,
      total_plays: totalPlays,
      total_likes: totalLikes,
      total_comments: totalComments,
      total_shares: totalShares,
      engagement_rate: totalPlays > 0 ? round4(totalEng / totalPlays) : null,
      last_published_at: Math.max(jobStat?.lastPublishedAt || 0, postStat?.lastPostTime || 0) || null,
    };

    const linkedCreators =
      creatorsByCreative.get(key) || creatorsByCreative.get(`*::${cr.creative_id}`) || [];
    const creator = {
      in_creator_kit: Boolean(cr.distribute_creator_kit),
      linked_creators_count: linkedCreators.length,
      linked_creators: linkedCreators.slice(0, 12),
      gift_codes: giftCodesByCreative.get(key) || [],
      attributed_new_users: attrUsersByCreative.get(key) || 0,
    };

    const campUa = uaByCreative.get(key);
    const directUa = directMetricsByCreative.get(key);
    const spendCny = round2(Math.max(campUa?.spend || 0, directUa?.spend || 0));
    const impressions = Math.max(campUa?.imp || 0, directUa?.imp || 0);
    const clicks = Math.max(campUa?.clicks || 0, directUa?.clicks || 0);
    const conversions = Math.max(campUa?.conv || 0, directUa?.conv || 0);
    const d1Rev = round2(Math.max(campUa?.d1Rev || 0, directUa?.d1Rev || 0));
    const d7Rev = round2(Math.max(campUa?.d7Rev || 0, directUa?.d7Rev || 0));
    const ua = {
      enabled: Boolean(cr.distribute_paid_ua || (campUa && campUa.campaignIds.length > 0)),
      campaign_count: campUa?.campaignIds.length || 0,
      active_campaign_count: campUa?.activeCount || 0,
      campaign_ids: campUa?.campaignIds || [],
      campaign_names: campUa?.campaignNames || [],
      total_spend_cny: spendCny,
      total_impressions: impressions,
      total_clicks: clicks,
      total_conversions: conversions,
      d1_revenue_cny: d1Rev,
      d7_revenue_cny: d7Rev,
      roas_d1: spendCny > 0 ? round4(d1Rev / spendCny) : null,
      cpi_cny: conversions > 0 && spendCny > 0 ? round2(spendCny / conversions) : null,
    };

    const children = childrenMap.get(key) || [];
    const assetRole: CreativeAssetRole = cr.asset_role || inferCreativeAssetRole(cr);
    const versionTag = cr.version_tag || inferCreativeVersionTag(cr);
    const verdict = computeCreativeHubVerdict({
      status: cr.status,
      asset_role: assetRole,
      watermark_free: Boolean(cr.watermark_free),
      preview_url: cr.preview_url,
      official,
      creator,
      ua,
      children_count: children.length,
    });

    return {
      game_key: cr.game_key,
      display_name: desc?.displayName || cr.game_key,
      creative_id: cr.creative_id,
      title: cr.title || cr.creative_id,
      channel_group: cr.channel_group,
      format: cr.format,
      asset_role: assetRole,
      version_tag: versionTag,
      parent_creative_id: cr.parent_creative_id || '',
      children_creative_ids: children,
      evolution_note: cr.evolution_note || '',
      hook_type: cr.hook_type,
      visual_style: cr.visual_style,
      core_mechanic_tag: cr.core_mechanic_tag,
      preview_url: cr.preview_url,
      cover_url: cr.cover_url || '',
      asset_source_path: cr.asset_source_path,
      duration_sec: cr.duration_sec || 0,
      watermark_free: Boolean(cr.watermark_free),
      script_summary: cr.script_summary,
      status: cr.status,
      created_at: cr.created_at,
      updated_at: cr.updated_at,
      official,
      creator,
      ua,
      ...verdict,
    };
  });

  // 按全局汇总统计（先按全量算，再按前端过滤输出）
  const byGameMap = new Map<
    string,
    {
      game_key: string;
      display_name: string;
      total_assets: number;
      official_covered: number;
      creator_kit_count: number;
      ua_linked_count: number;
      total_plays: number;
      total_ua_spend_cny: number;
    }
  >();
  for (const a of allAssets) {
    const g = byGameMap.get(a.game_key) || {
      game_key: a.game_key,
      display_name: a.display_name,
      total_assets: 0,
      official_covered: 0,
      creator_kit_count: 0,
      ua_linked_count: 0,
      total_plays: 0,
      total_ua_spend_cny: 0,
    };
    g.total_assets += 1;
    if (a.official.published_platforms.length > 0) g.official_covered += 1;
    if (a.creator.in_creator_kit) g.creator_kit_count += 1;
    if (a.ua.campaign_count > 0 || a.ua.enabled) g.ua_linked_count += 1;
    g.total_plays += a.official.total_plays;
    g.total_ua_spend_cny = round2(g.total_ua_spend_cny + a.ua.total_spend_cny);
    byGameMap.set(a.game_key, g);
  }

  // 过滤条件
  const searchLower = cleanStr(options?.search, 128).toLowerCase();
  const filtered = allAssets
    .filter((a) => {
      if (options?.status && options.status !== 'all' && a.status !== options.status) return false;
      if (options?.assetRole && options.assetRole !== 'all' && a.asset_role !== options.assetRole) return false;
      if (options?.track === 'official' && a.official.published_platforms.length === 0) return false;
      if (options?.track === 'creator' && !a.creator.in_creator_kit && a.creator.linked_creators_count === 0)
        return false;
      if (options?.track === 'ua' && !a.ua.enabled && a.ua.campaign_count === 0) return false;
      if (options?.track === 'gap' && a.coverage_tracks >= 3) return false;
      if (searchLower) {
        const hay = `${a.creative_id} ${a.title} ${a.display_name} ${a.hook_type} ${a.version_tag} ${a.parent_creative_id} ${a.script_summary}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        b.asset_score - a.asset_score ||
        b.official.total_plays - a.official.total_plays ||
        b.updated_at - a.updated_at,
    );

  const summary = {
    total_assets: allAssets.length,
    previewable_assets: allAssets.filter((a) => Boolean(a.preview_url)).length,
    winning_assets: allAssets.filter((a) => a.status === 'winning').length,
    evolved_variants: allAssets.filter((a) => Boolean(a.parent_creative_id)).length,
    official_covered_assets: allAssets.filter((a) => a.official.published_platforms.length > 0).length,
    creator_kit_assets: allAssets.filter((a) => a.creator.in_creator_kit).length,
    ua_linked_assets: allAssets.filter((a) => a.ua.enabled || a.ua.campaign_count > 0).length,
    all_three_tracks_assets: allAssets.filter((a) => a.coverage_tracks === 3).length,
    total_official_plays: allAssets.reduce((s, a) => s + a.official.total_plays, 0),
    total_ua_spend_cny: round2(allAssets.reduce((s, a) => s + a.ua.total_spend_cny, 0)),
    total_creator_links: allAssets.reduce((s, a) => s + a.creator.linked_creators_count, 0),
  };

  // 确保有游戏名顺序稳定
  const gameOrder = new Map(ALL_GAMES.map((g, idx) => [g.gameKey, idx]));
  const byGame = Array.from(byGameMap.values()).sort(
    (a, b) =>
      b.total_assets - a.total_assets ||
      (gameOrder.get(a.game_key) ?? 999) - (gameOrder.get(b.game_key) ?? 999),
  );

  return {
    ok: true,
    generated_at: now,
    window_days: windowDays,
    summary,
    assets: filtered,
    by_game: byGame,
  };
}

/**
 * 一键派生下一代演化变体（Parent → Child V+1）：自动继承母片基因与视频直链并记录血统谱系。
 */
export async function evolveCreativeVariant(input: {
  game_key: string;
  parent_creative_id: string;
  new_creative_id?: string;
  title?: string;
  hook_type?: string;
  visual_style?: string;
  evolution_note?: string;
  preview_url?: string;
  cover_url?: string;
  script_summary?: string;
  asset_role?: CreativeAssetRole;
  distribute_official?: boolean;
  distribute_creator_kit?: boolean;
  distribute_paid_ua?: boolean;
}): Promise<PromoCreativeRecord> {
  await ensurePublishingTables();
  const gameKey = resolveCanonicalGameKey(cleanStr(input.game_key, 32));
  const parentId = cleanStr(input.parent_creative_id, 128);
  if (!gameKey || !parentId) {
    throw new Error('派生演化变体需要提供 game_key 与 parent_creative_id');
  }
  const allGameCreatives = await listPromoCreatives({ gameKey, limit: 500 });
  const parent = allGameCreatives.find((c) => c.creative_id === parentId);
  if (!parent) {
    throw new Error(`未在素材母库中找到父素材 ${parentId}`);
  }

  const nextSpec = buildNextEvolvedCreativeId({
    parentCreativeId: parent.creative_id,
    parentVersionTag: parent.version_tag,
    hookSlug: input.hook_type,
    existingIds: allGameCreatives.map((c) => c.creative_id),
  });
  const childId = cleanStr(input.new_creative_id, 128) || nextSpec.creativeId;
  const childVersion = nextSpec.versionTag;
  const childTitle =
    cleanStr(input.title, 191) ||
    `${parent.title || parent.creative_id}（${childVersion} 演化变体）`;

  const res = await upsertPromoCreatives(
    [
      {
        game_key: gameKey,
        creative_id: childId,
        channel_group: parent.channel_group,
        format: parent.format,
        hook_type: cleanStr(input.hook_type || parent.hook_type, 64),
        visual_style: cleanStr(input.visual_style || `${parent.visual_style || ''} ${childVersion}`.trim(), 64),
        core_mechanic_tag: parent.core_mechanic_tag,
        title: childTitle,
        preview_url: cleanStr(input.preview_url || parent.preview_url, 512),
        cover_url: cleanStr(input.cover_url || parent.cover_url, 512),
        asset_source_path: parent.asset_source_path,
        duration_sec: parent.duration_sec,
        watermark_free: parent.watermark_free,
        script_summary: String(input.script_summary ?? parent.script_summary ?? '').slice(0, 2000),
        status: 'fresh',
        asset_role: input.asset_role || 'hook_variant',
        parent_creative_id: parent.creative_id,
        version_tag: childVersion,
        distribute_official: input.distribute_official ?? true,
        distribute_creator_kit: input.distribute_creator_kit ?? false,
        distribute_paid_ua: input.distribute_paid_ua ?? false,
        evolution_note:
          cleanStr(input.evolution_note, 512) ||
          `基于 ${parent.creative_id} (${parent.version_tag || '母片'}) 派生，保留核心实机转化段并迭代前 3 秒钩子`,
      },
    ],
    gameKey,
  );
  return res.items[0];
}

/**
 * 将母库素材绑定到指定达人建联记录（支持一键同时上架达人公开领料站）。
 */
export async function bindCreativeToCreators(input: {
  game_key: string;
  creative_id: string;
  creator_ids: number[];
  also_open_creator_kit?: boolean;
}): Promise<{ bound_creators: number; opened_creator_kit: boolean }> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const gameKey = resolveCanonicalGameKey(cleanStr(input.game_key, 32));
  const creativeId = cleanStr(input.creative_id, 128);
  const creatorIds = Array.from(
    new Set((input.creator_ids || []).map((n) => Number(n)).filter((n) => Number.isInteger(n) && n > 0)),
  );
  if (!creativeId || creatorIds.length === 0) {
    throw new Error('请选择素材与至少 1 位达人');
  }

  let bound = 0;
  const now = Date.now();
  for (const cid of creatorIds) {
    const rows = await safeQueryRows(
      pool,
      `SELECT id, linked_creative_ids_json FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
      [cid],
    );
    if (!rows[0]) continue;
    const prev = parseJsonStringArray(rows[0].linked_creative_ids_json);
    const next = Array.from(new Set([...prev, creativeId]));
    await pool.query(
      `UPDATE cps_creator_outreach SET linked_creative_ids_json = ?, updated_at = ? WHERE id = ?`,
      [JSON.stringify(next), now, cid],
    );
    bound += 1;
  }

  let openedKit = false;
  if (input.also_open_creator_kit !== false) {
    const affected = await markCreativesDistributedToTrack({
      game_key: gameKey,
      creative_ids: [creativeId],
      distribute_creator_kit: true,
    });
    openedKit = affected > 0;
  }
  return { bound_creators: bound, opened_creator_kit: openedKit };
}

/**
 * 加载所有已开放给「公开达人领料站」的母库素材，按 game_key 分组（专供公开 `/creator-kit` 动态融合）。
 */
export async function listCreatorKitHubCreativesByGame(
  gameKey?: string,
): Promise<Map<string, PromoCreativeRecord[]>> {
  const all = await listPromoCreatives({ gameKey, limit: 500 }).catch(() => []);
  const map = new Map<string, PromoCreativeRecord[]>();
  for (const cr of all) {
    if (!cr.distribute_creator_kit || !cr.preview_url) continue;
    const list = map.get(cr.game_key) || [];
    list.push(cr);
    map.set(cr.game_key, list);
  }
  return map;
}
