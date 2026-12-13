/**
 * 发行工作台「内容制作管线 × 四平台表现与题材方向罗盘」纯计算引擎
 *
 * 原则：
 *   1. 100% 基于真实回流的平台作品数据（recent_posts）与真实游戏侧口令码归因（code_backfills / creative_rankings），绝不臆造指标；
 *   2. 同一平台内采用「1 对 1 最优匹配」把已发作品精准挂回对应母片槽位（feed_id 精确匹配 > 标题匹配 > 口令码匹配 > 正文重叠 > 发布时间邻近），
 *      严格设定置信阈值，绝不把账号历史无关视频误挂到新游戏母片上；
 *   3. 自动按「题材钩子方向（反转整活 / 满屏解压 / 午休摸鱼 / 开发日志）」×「平台偏好」给出可执行的下一批内容制作方向建议，
 *      并自动拦截「仅自己可见 / 审核受限」等发布异常。
 */

import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PromoCreativeRecord,
  type PublisherMediaType,
  type PublisherPlatform,
  type PublishingCodeBackfillRow,
  type PublishingCreativeRankRow,
  type WxChannelsAccountRecord,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
} from './publishing';

const PLATFORM_JOB_STATUS_PRIORITY: Record<string, number> = {
  running: 6,
  awaiting_scan: 6,
  queued: 5,
  succeeded: 4,
  pending_review: 3,
  failed: 2,
  rejected: 1,
  cancelled: 0,
};

/**
 * 同一母片在同一平台存在多条历史任务时，按权威状态优先级选出展示代表任务：
 *   执行/排队中 (running/awaiting_scan/queued) > 已发布 (succeeded) > 待批准 (pending_review) > 失败/拒绝/取消。
 * 同为已发布时优先保留带有真实平台 published_feed_id 的记录，其次按最新 id 优先，
 * 避免误建的待批准草稿或失败单把真实已发作品覆盖显示为「未发/待批准」。
 */
export function pickPreferredPlatformJob(
  existing: WxChannelsPublishJobRecord | undefined,
  candidate: WxChannelsPublishJobRecord,
): WxChannelsPublishJobRecord {
  if (!existing) return candidate;
  const existingRank = PLATFORM_JOB_STATUS_PRIORITY[existing.status] ?? 0;
  const candidateRank = PLATFORM_JOB_STATUS_PRIORITY[candidate.status] ?? 0;
  if (candidateRank !== existingRank) {
    return candidateRank > existingRank ? candidate : existing;
  }
  if (existing.status === 'succeeded' && candidate.status === 'succeeded') {
    const existingHasFeed = Boolean(String(existing.published_feed_id || '').trim());
    const candidateHasFeed = Boolean(String(candidate.published_feed_id || '').trim());
    if (candidateHasFeed !== existingHasFeed) {
      return candidateHasFeed ? candidate : existing;
    }
  }
  return candidate.id > existing.id ? candidate : existing;
}

export interface ContentPieceLike {
  piece_key: string;
  creative_id: string;
  title: string;
  summary: string;
  hook_type: string;
  media_type: PublisherMediaType;
  creative_status: string;
  applicable_platforms: PublisherPlatform[];
  jobs_by_platform: Partial<Record<PublisherPlatform, WxChannelsPublishJobRecord>>;
}

export type ContentPerfTier = 'S' | 'A' | 'B' | 'C' | 'NEW';

export interface PiecePlatformPerf {
  platform: PublisherPlatform;
  job_id: number | null;
  job_status: string;
  matched_post: WxChannelsPostSummary | null;
  match_confidence: 'exact_id' | 'title' | 'gift_code' | 'fuzzy' | 'none';
  plays: number;
  likes: number;
  comments: number;
  shares: number;
  favs: number;
  engagements: number;
  engagement_rate: number | null;
  viral_rate: number | null;
  attributed_users: number;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
  composite_score: number;
  has_metrics: boolean;
  missing_on_platform: boolean;
  visibility_warning: string;
}

export interface PiecePerfSummary {
  piece_key: string;
  creative_id: string;
  direction_key: string;
  direction_label: string;
  direction_color: string;
  platforms: Partial<Record<PublisherPlatform, PiecePlatformPerf>>;
  published_count: number;
  tracked_count: number;
  total_plays: number;
  total_likes: number;
  total_comments: number;
  total_shares: number;
  total_favs: number;
  total_engagements: number;
  total_attributed_users: number;
  engagement_rate: number | null;
  viral_rate: number | null;
  best_platform: PublisherPlatform | null;
  best_platform_plays: number;
  composite_score: number;
  tier: ContentPerfTier;
  platform_play_shares: Array<{
    platform: PublisherPlatform;
    plays: number;
    pct: number;
  }>;
  warnings: Array<{ platform: PublisherPlatform; message: string }>;
}

export interface HookDirectionInsightRow {
  direction_key: string;
  label: string;
  color: string;
  piece_count: number;
  published_slots: number;
  tracked_slots: number;
  total_plays: number;
  avg_plays_per_slot: number;
  total_engagements: number;
  engagement_rate: number | null;
  viral_rate: number | null;
  attributed_users: number;
  best_platform: PublisherPlatform | null;
  verdict: 'scale' | 'iterate' | 'warming' | 'caution';
  verdict_label: string;
  recommendation: string;
}

export interface PlatformAffinityRow {
  platform: PublisherPlatform;
  label: string;
  short_label: string;
  published_slots: number;
  tracked_slots: number;
  total_plays: number;
  avg_plays: number;
  engagement_rate: number | null;
  viral_rate: number | null;
  attributed_users: number;
  top_direction_label: string;
  warning_count: number;
  advice: string;
}

export interface NextContentDirective {
  id: string;
  kind: 'alert' | 'scale' | 'platform_fit' | 'gap' | 'cold_start';
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  detail: string;
}

export interface ContentPipelineAnalytics {
  piecePerfByKey: Record<string, PiecePerfSummary>;
  directionInsights: HookDirectionInsightRow[];
  platformAffinities: PlatformAffinityRow[];
  directives: NextContentDirective[];
  totals: {
    total_plays: number;
    total_engagements: number;
    total_attributed_users: number;
    tracked_slots: number;
    published_slots: number;
    warning_slots: number;
  };
  unmatchedPostsCount: number;
}

export const DIRECTION_CATALOG: Record<string, { label: string; color: string; nextTip: string }> = {
  H1_COMEDY: {
    label: '反转整活',
    color: '#f59e0b',
    nextTip: '继续强化前 2 秒「高俅/反派压境 → 满星好汉反杀」强烈戏剧反差与喜剧节奏',
  },
  H2_SATISFY: {
    label: '满屏解压',
    color: '#22c55e',
    nextTip: '放大满屏连击/技能齐射清屏瞬间，搭配清脆打击音效与低门槛单手二合演示',
  },
  H3_DESK: {
    label: '午休摸鱼',
    color: '#ec4899',
    nextTip: '贴近通勤地铁/午休工位真实第一视角，小红书配 3:4 清爽图文清单提升收藏率',
  },
  H4_DEVLOG: {
    label: '开发日志/手办',
    color: '#38bdf8',
    nextTip: '突出「独立小团队+国风手办/美术死磕过程」幕后反差，B 站/小红书易引发评论讨论',
  },
  IMAGE_EDITORIAL: {
    label: '精排图文',
    color: '#fb7185',
    nextTip: '持续优化首图视觉吸睛度与 4 图故事递进，引导评论区互动拿暗号',
  },
  GENERAL: {
    label: '实机玩法',
    color: '#94a3b8',
    nextTip: '建议为新母片明确标注核心钩子类型（反转整活 / 满屏解压 / 午休摸鱼 / 开发日志）以便持续归因复盘',
  },
};

export function resolveContentDirection(piece: Pick<ContentPieceLike, 'hook_type' | 'creative_id' | 'title' | 'summary' | 'media_type'>): {
  key: string;
  label: string;
  color: string;
} {
  const hookAndId = `${piece.hook_type || ''} ${piece.creative_id || ''}`.toUpperCase().trim();
  const titleHay = `${piece.title || ''}`.toLowerCase();
  const fullHay = `${hookAndId} ${piece.title || ''} ${piece.summary || ''}`.toLowerCase();

  // 1) 优先依据显式 hook_type 与 creative_id 编码（如 h1_ / h2_ / h3_desk / h4_devlog）精确判定，避免正文泛词串类
  if (/(?:^|[\s_-])H1(?:$|[\s_-])|COMEDY/.test(hookAndId)) {
    return { key: 'H1_COMEDY', ...DIRECTION_CATALOG.H1_COMEDY };
  }
  if (/(?:^|[\s_-])H3(?:$|[\s_-])|DESK/.test(hookAndId)) {
    return { key: 'H3_DESK', ...DIRECTION_CATALOG.H3_DESK };
  }
  if (/(?:^|[\s_-])H4(?:$|[\s_-])|DEVLOG/.test(hookAndId)) {
    return { key: 'H4_DEVLOG', ...DIRECTION_CATALOG.H4_DEVLOG };
  }
  if (/(?:^|[\s_-])H2(?:$|[\s_-])|SATISFY/.test(hookAndId)) {
    return { key: 'H2_SATISFY', ...DIRECTION_CATALOG.H2_SATISFY };
  }

  // 2) 其次匹配标题核心卖点词，再兜底全文摘要
  for (const hay of [titleHay, fullHay]) {
    if (/高俅|反杀|整活|反转|搞笑/.test(hay)) {
      return { key: 'H1_COMEDY', ...DIRECTION_CATALOG.H1_COMEDY };
    }
    if (/午休|打工人|工位|地铁|摸鱼/.test(hay)) {
      return { key: 'H3_DESK', ...DIRECTION_CATALOG.H3_DESK };
    }
    if (/开发|手办|盲盒|死磕|独立团队|幕后/.test(hay)) {
      return { key: 'H4_DEVLOG', ...DIRECTION_CATALOG.H4_DEVLOG };
    }
    if (/强迫症|满屏|清屏|清场|解压|割草/.test(hay)) {
      return { key: 'H2_SATISFY', ...DIRECTION_CATALOG.H2_SATISFY };
    }
  }
  if (piece.media_type === 'images') {
    return { key: 'IMAGE_EDITORIAL', ...DIRECTION_CATALOG.IMAGE_EDITORIAL };
  }
  return { key: 'GENERAL', ...DIRECTION_CATALOG.GENERAL };
}

export function normalizePostMatchText(raw: string): string {
  return String(raw || '')
    .toLowerCase()
    .replace(/#[^\s#]+/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .trim();
}

function normalizeMatchText(raw: string): string {
  return normalizePostMatchText(raw);
}

/**
 * 为各平台已发作品生成跨同步、跨翻页、跨微信加密 token 轮换稳定不变的台账主键：
 * - 小红书 / 抖音 / B 站 / 快手拥有永久不变的原生 ID -> `id:<feed_id>`；
 * - 微信视频号的 `export/UzFf...` 属于会话级动态密文 ID -> 改用 `wx:<规范化标题>:<发布分钟戳>` 稳定指纹。
 */
export function buildStablePostKey(
  platform: PublisherPlatform | string,
  post: Pick<WxChannelsPostSummary, 'feed_id' | 'title' | 'description' | 'create_time' | 'post_key'>,
): string {
  const existing = String(post.post_key || '').trim();
  if (existing) return existing.slice(0, 160);
  const plat = String(platform || 'wx_channels').trim().toLowerCase();
  const feedId = String(post.feed_id || '').trim();
  const isVolatileWxToken = plat === 'wx_channels' && feedId.startsWith('export/');
  if (feedId && !isVolatileWxToken) {
    return `id:${feedId}`.slice(0, 160);
  }
  const norm = normalizePostMatchText(post.title || post.description || '').slice(0, 48);
  const tsMs = Number(post.create_time || 0);
  const minBucket = tsMs > 0 ? Math.floor(tsMs / 60_000) : 0;
  if (norm) {
    return `${plat === 'wx_channels' ? 'wx' : plat}:${norm}:${minBucket}`.slice(0, 160);
  }
  if (feedId) {
    return `id:${feedId}`.slice(0, 160);
  }
  return `${plat}:anon:${minBucket}`.slice(0, 160);
}

export function isStablePlatformFeedId(platform: PublisherPlatform | string, feedId: string): boolean {
  const clean = String(feedId || '').trim();
  if (!clean) return false;
  if (String(platform || '').trim().toLowerCase() === 'wx_channels' && clean.startsWith('export/')) {
    return false;
  }
  return true;
}

/**
 * 纯函数：将单次平台抓取的作品快照非破坏性合并进既有持久台账。
 * 核心不变量（从架构层杜绝数据丢失与假阳性）：
 *   1. 永不因为翻页只拉第 1 页（如小红书 10 条/页）或单次抓取异常返回 [] 而抹除既有历史作品；
 *   2. 播放量（play_count）采用单调高水位保护，单次平台接口抖动返回 0 绝不覆盖历史真实播放；
 *   3. 仅当 runner 明确声明 `syncIsComplete=true`（已翻到最后一页）且旧作品时间在扫描范围内仍未出现时，
 *      才将 `missed_full_sync_count` 加 1，仍保留记录不物理删除。
 */
export function mergeAccountPostSnapshots(
  existingPosts: WxChannelsPostSummary[],
  incomingPosts: WxChannelsPostSummary[],
  opts: {
    platform: PublisherPlatform | string;
    now: number;
    syncIsComplete?: boolean;
    maxRetained?: number;
  },
): { merged: WxChannelsPostSummary[]; seenKeys: Set<string>; missedKeys: Set<string> } {
  const { platform, now, syncIsComplete = false, maxRetained = 300 } = opts;
  const map = new Map<string, WxChannelsPostSummary>();

  for (const prev of existingPosts || []) {
    if (!prev) continue;
    const key = buildStablePostKey(platform, prev);
    map.set(key, {
      ...prev,
      post_key: key,
      first_seen_at: Number(prev.first_seen_at || prev.last_seen_at || prev.create_time || now),
      last_seen_at: Number(prev.last_seen_at || prev.create_time || now),
      missed_full_sync_count: Math.max(0, Number(prev.missed_full_sync_count || 0)),
    });
  }

  const seenKeys = new Set<string>();
  for (const inc of incomingPosts || []) {
    if (!inc) continue;
    const key = buildStablePostKey(platform, inc);
    seenKeys.add(key);
    const prev = map.get(key);
    const incPlay = Math.max(0, Math.round(Number(inc.play_count || 0)));
    const incLike = Math.max(0, Math.round(Number(inc.like_count || 0)));
    const incComment = Math.max(0, Math.round(Number(inc.comment_count || 0)));
    const incForward = Math.max(0, Math.round(Number(inc.forward_count || 0)));
    const incFav = Math.max(0, Math.round(Number(inc.fav_count || 0)));
    const incHasSignal = incPlay > 0 || incLike > 0 || incComment > 0 || incForward > 0 || incFav > 0;

    if (!prev) {
      map.set(key, {
        feed_id: String(inc.feed_id || '').trim(),
        title: String(inc.title || '').trim(),
        description: String(inc.description || '').trim(),
        create_time: Math.max(0, Number(inc.create_time || 0)),
        status_label: String(inc.status_label || '').trim(),
        play_count: incPlay,
        like_count: incLike,
        comment_count: incComment,
        forward_count: incForward,
        fav_count: incFav,
        cover_url: String(inc.cover_url || '').trim(),
        post_key: key,
        linked_job_id: inc.linked_job_id ?? null,
        linked_game_key: inc.linked_game_key || '',
        linked_creative_id: inc.linked_creative_id || '',
        first_seen_at: now,
        last_seen_at: now,
        missed_full_sync_count: 0,
      });
    } else {
      const prevPlay = Math.max(0, Number(prev.play_count || 0));
      const keepPrevEngagement = !incHasSignal && prevPlay > 0;
      map.set(key, {
        ...prev,
        post_key: key,
        feed_id: String(inc.feed_id || '').trim() || prev.feed_id,
        title: String(inc.title || '').trim() || prev.title,
        description: String(inc.description || '').trim() || prev.description,
        create_time: Number(inc.create_time || 0) > 0 ? Number(inc.create_time) : prev.create_time,
        status_label: String(inc.status_label || '').trim() || prev.status_label,
        cover_url: String(inc.cover_url || '').trim() || prev.cover_url,
        play_count: Math.max(prevPlay, incPlay),
        like_count: keepPrevEngagement ? prev.like_count : incLike,
        comment_count: keepPrevEngagement ? prev.comment_count : incComment,
        forward_count: keepPrevEngagement ? prev.forward_count : incForward,
        fav_count: keepPrevEngagement ? prev.fav_count : incFav,
        first_seen_at: Number(prev.first_seen_at || now),
        last_seen_at: now,
        missed_full_sync_count: 0,
      });
    }
  }

  const missedKeys = new Set<string>();
  if (syncIsComplete) {
    for (const [key, item] of map.entries()) {
      if (seenKeys.has(key)) continue;
      // 刚发布 5 分钟内的作品允许平台索引延迟，不计为失踪
      const ageRef = Math.max(Number(item.first_seen_at || 0), Number(item.create_time || 0));
      if (ageRef > 0 && now - ageRef < 5 * 60_000) continue;
      const nextMissed = Math.max(0, Number(item.missed_full_sync_count || 0)) + 1;
      map.set(key, { ...item, missed_full_sync_count: nextMissed });
      missedKeys.add(key);
    }
  }

  const merged = Array.from(map.values())
    .sort((a, b) => {
      const ctDiff = Number(b.create_time || 0) - Number(a.create_time || 0);
      if (ctDiff !== 0) return ctDiff;
      return Number(b.last_seen_at || 0) - Number(a.last_seen_at || 0);
    })
    .slice(0, Math.max(30, maxRetained));

  return { merged, seenKeys, missedKeys };
}

export interface ReconciledJobPostBinding {
  job_id: number;
  game_key: string;
  creative_id: string;
  post_key: string;
  feed_id: string;
  confidence: PiecePlatformPerf['match_confidence'];
  post: WxChannelsPostSummary;
}

/**
 * 纯函数：服务端将持久作品台账与已发布任务单做确定性 1 对 1 持久化绑定。
 * 1) 先锁定已存在持久化关联（linked_job_id / verified_post_key）的配对，绝不被跨游戏/同标题新单劫持；
 * 2) 再对未绑定的 succeeded 任务单按 scoreJobPostMatch 贪心最优 1 对 1 绑定；
 * 3) 输出所有应写回 MySQL 的持久化关联与指标缓存。
 */
export function reconcileAccountPostsWithJobsPure(
  posts: WxChannelsPostSummary[],
  jobs: WxChannelsPublishJobRecord[],
  platform: PublisherPlatform | string,
): ReconciledJobPostBinding[] {
  const succeededJobs = (jobs || [])
    .filter((j) => j.action === 'publish_video' && (j.status === 'succeeded' || Boolean(j.published_feed_id)))
    .sort((a, b) => b.id - a.id);
  if (!succeededJobs.length || !posts.length) return [];

  const postByKey = new Map<string, WxChannelsPostSummary>();
  for (const p of posts) {
    const k = buildStablePostKey(platform, p);
    postByKey.set(k, { ...p, post_key: k });
  }

  const bindings: ReconciledJobPostBinding[] = [];
  const usedJobIds = new Set<number>();
  const usedPostKeys = new Set<string>();

  // Pass 1: Honor existing durable bindings (linked_job_id or job.verified_post_key)
  for (const job of succeededJobs) {
    let lockedPost: WxChannelsPostSummary | undefined;
    if (job.verified_post_key && postByKey.has(job.verified_post_key) && !usedPostKeys.has(job.verified_post_key)) {
      lockedPost = postByKey.get(job.verified_post_key);
    }
    if (!lockedPost) {
      for (const [k, p] of postByKey.entries()) {
        if (!usedPostKeys.has(k) && p.linked_job_id && Number(p.linked_job_id) === job.id) {
          lockedPost = p;
          break;
        }
      }
    }
    if (lockedPost && lockedPost.post_key) {
      usedJobIds.add(job.id);
      usedPostKeys.add(lockedPost.post_key);
      bindings.push({
        job_id: job.id,
        game_key: job.game_key,
        creative_id: job.creative_id,
        post_key: lockedPost.post_key,
        feed_id: lockedPost.feed_id || job.published_feed_id || '',
        confidence: 'exact_id',
        post: lockedPost,
      });
    }
  }

  // Pass 2: Optimal 1-to-1 match for remaining unbound jobs and unbound posts
  const candidates: Array<{
    job: WxChannelsPublishJobRecord;
    post: WxChannelsPostSummary;
    postKey: string;
    score: number;
    confidence: PiecePlatformPerf['match_confidence'];
  }> = [];

  for (const job of succeededJobs) {
    if (usedJobIds.has(job.id)) continue;
    const pseudoPiece: ContentPieceLike = {
      piece_key: job.creative_id || `job_${job.id}`,
      creative_id: job.creative_id || '',
      title: job.short_title || '',
      summary: job.description || '',
      hook_type: '',
      media_type: job.media_type || 'video',
      creative_status: 'fresh',
      applicable_platforms: [job.platform],
      jobs_by_platform: { [job.platform]: job },
    };
    for (const [postKey, post] of postByKey.entries()) {
      if (usedPostKeys.has(postKey)) continue;
      // Do not steal a post explicitly bound to another job
      if (post.linked_job_id && Number(post.linked_job_id) !== job.id) continue;
      const m = scoreJobPostMatch(job, pseudoPiece, post);
      if (m.score >= 120 || m.confidence === 'exact_id' || m.confidence === 'title' || m.confidence === 'gift_code') {
        candidates.push({ job, post, postKey, score: m.score, confidence: m.confidence });
      }
    }
  }

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.job.id - a.job.id;
  });

  for (const c of candidates) {
    if (usedJobIds.has(c.job.id) || usedPostKeys.has(c.postKey)) continue;
    usedJobIds.add(c.job.id);
    usedPostKeys.add(c.postKey);
    bindings.push({
      job_id: c.job.id,
      game_key: c.job.game_key,
      creative_id: c.job.creative_id,
      post_key: c.postKey,
      feed_id: c.post.feed_id || c.job.published_feed_id || '',
      confidence: c.confidence,
      post: c.post,
    });
  }

  return bindings;
}

function buildBigrams(norm: string): Set<string> {
  const out = new Set<string>();
  if (norm.length < 2) {
    if (norm) out.add(norm);
    return out;
  }
  for (let i = 0; i < norm.length - 1; i += 1) {
    out.add(norm.slice(i, i + 2));
  }
  return out;
}

function diceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const setA = buildBigrams(a);
  const setB = buildBigrams(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let inter = 0;
  for (const bg of setA) {
    if (setB.has(bg)) inter += 1;
  }
  return (2 * inter) / (setA.size + setB.size);
}

export function scoreJobPostMatch(
  job: WxChannelsPublishJobRecord,
  piece: ContentPieceLike,
  post: WxChannelsPostSummary,
): { score: number; confidence: PiecePlatformPerf['match_confidence'] } {
  // 0) Durable explicit binding in MySQL ledger (highest authority, immune to pagination & token rotation)
  if (post.linked_job_id && Number(post.linked_job_id) === job.id) {
    return { score: 1200, confidence: 'exact_id' };
  }
  if (job.verified_post_key && post.post_key && job.verified_post_key === post.post_key) {
    return { score: 1200, confidence: 'exact_id' };
  }
  // Never steal a post explicitly bound to another job (unless same game + same creative_id duplicate)
  if (
    post.linked_job_id &&
    Number(post.linked_job_id) !== job.id &&
    (!post.linked_creative_id || post.linked_creative_id !== job.creative_id)
  ) {
    return { score: 0, confidence: 'none' };
  }

  // 1) Exact feed_id match
  if (job.published_feed_id && post.feed_id && job.published_feed_id === post.feed_id) {
    return { score: 1000, confidence: 'exact_id' };
  }

  const jobTitle = normalizeMatchText(job.short_title);
  const pieceTitle = normalizeMatchText(piece.title);
  const jobDesc = normalizeMatchText(job.description);
  const postTitle = normalizeMatchText(post.title);
  const postDesc = normalizeMatchText(post.description);
  const postCombined = `${postTitle}${postDesc}`;
  const rawPostCombined = `${post.title || ''} ${post.description || ''}`.toUpperCase();

  let score = 0;
  let confidence: PiecePlatformPerf['match_confidence'] = 'none';

  // 2) Exact title match
  if (jobTitle && postTitle && jobTitle === postTitle) {
    score += 360;
    confidence = 'title';
  } else if (jobTitle && jobTitle.length >= 6 && postCombined.includes(jobTitle)) {
    score += 290;
    confidence = 'title';
  } else if (postTitle && postTitle.length >= 6 && (jobTitle.includes(postTitle) || jobDesc.includes(postTitle))) {
    score += 250;
    confidence = 'title';
  } else {
    const titleSim = Math.max(
      diceSimilarity(jobTitle, postTitle),
      diceSimilarity(pieceTitle, postTitle),
      diceSimilarity(jobTitle, postDesc.slice(0, Math.max(jobTitle.length + 12, 36))),
    );
    if (titleSim >= 0.52) {
      score += Math.round(titleSim * 280);
      confidence = 'title';
    } else if (titleSim >= 0.34) {
      score += Math.round(titleSim * 190);
      confidence = 'fuzzy';
    }
  }

  // 3) Gift code match in post text
  const code = String(job.gift_code || '').trim().toUpperCase();
  if (code && code.length >= 4 && rawPostCombined.includes(code)) {
    score += 240;
    if (confidence === 'none' || confidence === 'fuzzy') confidence = 'gift_code';
  }

  // 4) Description overlap
  if (jobDesc.length >= 12 && postCombined.length >= 12) {
    const descSim = diceSimilarity(jobDesc.slice(0, 60), postCombined.slice(0, 80));
    if (descSim >= 0.32) {
      score += Math.round(descSim * 180);
      if (confidence === 'none') confidence = 'fuzzy';
    }
  }

  // 5) Publish timestamp proximity bonus:
  //    - 仅当标题/文案已有真实相似度（score >= 60）时才用时间窗做加权；
  //    - 文本 0 重合时绝不凭 30 分钟宽窗口强行误挂无关作品（仅允许 ±3 分钟同秒发布兜底）。
  const jobTs = job.finished_at || job.updated_at || job.created_at || 0;
  const postTs = post.create_time || 0;
  if (jobTs > 0 && postTs > 0) {
    const diffMs = Math.abs(postTs - jobTs);
    if (diffMs <= 3 * 60 * 1000 && job.status === 'succeeded') {
      score += score >= 60 ? 90 : 75;
      if (confidence === 'none') confidence = 'fuzzy';
    } else if (diffMs <= 30 * 60 * 1000 && score >= 60 && job.status === 'succeeded') {
      score += 70;
    } else if (diffMs <= 3 * 3600 * 1000 && score >= 60) {
      score += 40;
    } else if (diffMs > 14 * 86400 * 1000 && score < 240) {
      // Guard against stale historical posts from months ago matching weakly
      score = Math.max(0, score - 120);
    }
  }

  return score >= 75 ? { score, confidence } : { score: 0, confidence: 'none' };
}

function detectVisibilityWarning(post: WxChannelsPostSummary | null): string {
  if (!post) return '';
  const st = String(post.status_label || '').trim();
  if (!st) return '';
  if (/仅自己可见|私密/.test(st)) return '仅自己可见（0自然流，请去后台切公开）';
  if (/未通过|违规|下架|限流|驳回/.test(st)) return `状态异常：${st}`;
  if (/审核中/.test(st)) return '平台审核中';
  return '';
}

function calcCompositeScore(m: {
  plays: number;
  likes: number;
  comments: number;
  shares: number;
  favs: number;
  attributed_users: number;
}): number {
  return (
    m.plays +
    m.likes * 6 +
    m.comments * 15 +
    m.favs * 18 +
    m.shares * 25 +
    m.attributed_users * 120
  );
}

export function computeContentPipelineAnalytics(params: {
  pieces: ContentPieceLike[];
  accounts: WxChannelsAccountRecord[];
  codeBackfills?: PublishingCodeBackfillRow[];
  creativeRankings?: PublishingCreativeRankRow[];
  creatives?: PromoCreativeRecord[];
}): ContentPipelineAnalytics {
  const { pieces, accounts, codeBackfills = [], creativeRankings = [] } = params;

  const codeMap = new Map<string, PublishingCodeBackfillRow>();
  for (const row of codeBackfills) {
    const k = String(row.gift_code || row.code || '').trim().toUpperCase();
    if (k) codeMap.set(k, row);
  }

  const rankByCreativeId = new Map<string, PublishingCreativeRankRow>();
  for (const r of creativeRankings) {
    if (r.creative_id) rankByCreativeId.set(r.creative_id, r);
  }

  // Gather posts per platform
  const postsByPlatform = new Map<PublisherPlatform, WxChannelsPostSummary[]>();
  for (const acc of accounts) {
    const plat = (acc.platform || 'wx_channels') as PublisherPlatform;
    const list = postsByPlatform.get(plat) || [];
    for (const p of acc.recent_posts || []) list.push(p);
    postsByPlatform.set(plat, list);
  }

  // Greedy 1-to-1 optimal match per platform (piece_key + platform -> post)
  const matchedBySlot = new Map<string, { post: WxChannelsPostSummary; confidence: PiecePlatformPerf['match_confidence'] }>();
  const usedPostKeys = new Set<string>();

  for (const plat of PUBLISHER_PLATFORM_ORDER) {
    const posts = postsByPlatform.get(plat) || [];
    if (!posts.length) continue;

    const candidates: Array<{
      slotKey: string;
      postKey: string;
      post: WxChannelsPostSummary;
      score: number;
      confidence: PiecePlatformPerf['match_confidence'];
    }> = [];

    for (const piece of pieces) {
      const job = piece.jobs_by_platform[plat];
      if (!job) continue;
      // Only match published/succeeded jobs (or jobs that already have a feed_id)
      if (job.status !== 'succeeded' && !job.published_feed_id) continue;
      const slotKey = `${piece.piece_key}::${plat}`;
      posts.forEach((post, idx) => {
        const postKey = `${plat}::${post.feed_id || idx}::${post.create_time}`;
        const m = scoreJobPostMatch(job, piece, post);
        if (m.score > 0) {
          candidates.push({ slotKey, postKey, post, score: m.score, confidence: m.confidence });
        }
      });
    }

    candidates.sort((a, b) => b.score - a.score);
    const usedSlots = new Set<string>();
    for (const c of candidates) {
      if (usedSlots.has(c.slotKey) || usedPostKeys.has(c.postKey)) continue;
      usedSlots.add(c.slotKey);
      usedPostKeys.add(c.postKey);
      matchedBySlot.set(c.slotKey, { post: c.post, confidence: c.confidence });
    }
  }

  const totalAccountPosts = Array.from(postsByPlatform.values()).reduce((s, arr) => s + arr.length, 0);
  const unmatchedPostsCount = Math.max(0, totalAccountPosts - usedPostKeys.size);

  // Build per-piece performance summaries
  const accountByPlatform = new Map<PublisherPlatform, WxChannelsAccountRecord>();
  for (const acc of accounts || []) {
    const plat = (acc.platform || 'wx_channels') as PublisherPlatform;
    if (!accountByPlatform.has(plat)) accountByPlatform.set(plat, acc);
  }

  const piecePerfByKey: Record<string, PiecePerfSummary> = {};
  const activeScores: number[] = [];

  let globalPlays = 0;
  let globalEngagements = 0;
  let globalAttributedUsers = 0;
  let globalTrackedSlots = 0;
  let globalPublishedSlots = 0;
  let globalWarningSlots = 0;

  for (const piece of pieces) {
    const dir = resolveContentDirection(piece);
    const platforms: Partial<Record<PublisherPlatform, PiecePlatformPerf>> = {};
    const warnings: Array<{ platform: PublisherPlatform; message: string }> = [];

    let publishedCount = 0;
    let trackedCount = 0;
    let totalPlays = 0;
    let totalLikes = 0;
    let totalComments = 0;
    let totalShares = 0;
    let totalFavs = 0;
    let totalAttributed = 0;

    let bestPlatform: PublisherPlatform | null = null;
    let bestPlatformScore = -1;
    let bestPlatformPlays = 0;

    for (const plat of piece.applicable_platforms) {
      const job = piece.jobs_by_platform[plat];
      const slotKey = `${piece.piece_key}::${plat}`;
      const matched = matchedBySlot.get(slotKey) || null;
      const livePost = matched?.post || null;
      // 持久化兜底：即使远端单页同步未返回超老历史作品，只要任务单持有持久化 cached_metrics 快照，绝不把已证实的播放/互动清零或误报「没发」
      const fallbackCachedPost: WxChannelsPostSummary | null =
        !livePost && job?.cached_metrics
          ? {
              feed_id: job.cached_metrics.feed_id || job.published_feed_id || '',
              post_key: job.cached_metrics.post_key || job.verified_post_key || '',
              title: job.short_title || piece.title,
              description: job.description || '',
              create_time: Number(job.finished_at || job.updated_at || 0),
              status_label: job.cached_metrics.status_label || '已发布',
              play_count: Number(job.cached_metrics.play_count || 0),
              like_count: Number(job.cached_metrics.like_count || 0),
              comment_count: Number(job.cached_metrics.comment_count || 0),
              forward_count: Number(job.cached_metrics.forward_count || 0),
              fav_count: Number(job.cached_metrics.fav_count || 0),
              last_seen_at: Number(job.cached_metrics.synced_at || job.last_verified_on_platform_at || 0),
            }
          : null;
      const post = livePost || fallbackCachedPost;

      if (job?.status === 'succeeded') {
        publishedCount += 1;
        globalPublishedSlots += 1;
      }

      const codeKey = String(job?.gift_code || '').trim().toUpperCase();
      const backfill = codeKey ? codeMap.get(codeKey) : undefined;
      const attrUsers = Number(backfill?.users || backfill?.backfilled_users || 0);

      const plays = Number(post?.play_count || 0);
      const likes = Number(post?.like_count || 0);
      const comments = Number(post?.comment_count || 0);
      const shares = Number(post?.forward_count || 0);
      const favs = Number(post?.fav_count || 0);
      const engagements = likes + comments + shares + favs;
      const hasMetrics = Boolean(post) || attrUsers > 0;
      const platAccount = accountByPlatform.get(plat);
      const platPosts = postsByPlatform.get(plat) || [];
      const jobFinishedAt = Number(job?.finished_at || job?.updated_at || 0);
      const oldestSyncedPostTime = platPosts.reduce((minTs, p) => {
        const ct = Number(p.create_time || 0);
        if (ct <= 0) return minTs;
        return minTs === 0 ? ct : Math.min(minTs, ct);
      }, 0);
      const reportedFeedsCount = Math.max(0, Number(platAccount?.feeds_count || 0));
      // 严禁使用「platPosts.length < 20」伪启发式（小红书第1页仅10条，会导致所有第2页老视频全部误报未入库！）：
      // 仅当账号确实 0 作品、或本次同步时间线确实覆盖到 jobFinishedAt 之前、或已同步条数达到账号总作品数时，才认为覆盖了该任务。
      const syncCoversJob =
        Boolean(platAccount?.session_alive) &&
        Number(platAccount?.last_synced_at || 0) > jobFinishedAt + 3 * 60_000 &&
        ((platPosts.length === 0 && reportedFeedsCount === 0) ||
          (oldestSyncedPostTime > 0 && oldestSyncedPostTime <= jobFinishedAt) ||
          (reportedFeedsCount > 0 && platPosts.length >= reportedFeedsCount && oldestSyncedPostTime === 0));

      const confirmedRemovedByFullSync = Number(livePost?.missed_full_sync_count || 0) >= 2;
      const previouslyVerified = Boolean(job?.last_verified_on_platform_at) || Boolean(job?.cached_metrics);

      const missingOnPlatform = Boolean(
        job?.status === 'succeeded' &&
          job.publish_mode !== 'draft' &&
          (confirmedRemovedByFullSync || (!post && !previouslyVerified && jobFinishedAt > 0 && syncCoversJob)),
      );

      const warning =
        detectVisibilityWarning(post) ||
        (confirmedRemovedByFullSync
          ? '连续多次全量同步未在平台作品库查到此片（可能已被平台下架或手动删除）'
          : missingOnPlatform
            ? '平台作品库未查到此片（疑似未发布成功或已被删除，建议重发）'
            : '');

      if (hasMetrics) {
        trackedCount += 1;
        globalTrackedSlots += 1;
      }
      if (warning) {
        warnings.push({ platform: plat, message: warning });
        globalWarningSlots += 1;
      }

      const comp = calcCompositeScore({
        plays,
        likes,
        comments,
        shares,
        favs,
        attributed_users: attrUsers,
      });

      const slotPerf: PiecePlatformPerf = {
        platform: plat,
        job_id: job?.id ?? null,
        job_status: job?.status ?? 'unscheduled',
        matched_post: post,
        match_confidence: matched?.confidence || 'none',
        plays,
        likes,
        comments,
        shares,
        favs,
        engagements,
        engagement_rate: plays > 0 ? engagements / plays : null,
        viral_rate: plays > 0 ? (shares + favs) / plays : null,
        attributed_users: attrUsers,
        d1_retention_rate: backfill?.d1_retention_rate ?? null,
        avg_ltv_estimated_cny: backfill?.avg_ltv_estimated_cny ?? null,
        composite_score: comp,
        has_metrics: hasMetrics,
        missing_on_platform: missingOnPlatform,
        visibility_warning: warning,
      };
      platforms[plat] = slotPerf;

      totalPlays += plays;
      totalLikes += likes;
      totalComments += comments;
      totalShares += shares;
      totalFavs += favs;
      totalAttributed += attrUsers;

      if ((plays > 0 || attrUsers > 0) && comp > bestPlatformScore) {
        bestPlatformScore = comp;
        bestPlatform = plat;
        bestPlatformPlays = plays;
      }
    }

    // Add creative-level direct attribution if not already counted via gift_codes
    const creativeRank = rankByCreativeId.get(piece.creative_id);
    if (creativeRank && creativeRank.new_users > totalAttributed) {
      totalAttributed = creativeRank.new_users;
    }

    const totalEngagements = totalLikes + totalComments + totalShares + totalFavs;
    const pieceScore = calcCompositeScore({
      plays: totalPlays,
      likes: totalLikes,
      comments: totalComments,
      shares: totalShares,
      favs: totalFavs,
      attributed_users: totalAttributed,
    });

    if (totalPlays > 0 || totalAttributed > 0) {
      activeScores.push(pieceScore);
    }

    const platformPlayShares = piece.applicable_platforms
      .map((p) => {
        const pl = platforms[p]?.plays || 0;
        return {
          platform: p,
          plays: pl,
          pct: totalPlays > 0 ? Math.round((pl / totalPlays) * 100) : 0,
        };
      })
      .filter((x) => x.plays > 0);

    piecePerfByKey[piece.piece_key] = {
      piece_key: piece.piece_key,
      creative_id: piece.creative_id,
      direction_key: dir.key,
      direction_label: dir.label,
      direction_color: dir.color,
      platforms,
      published_count: publishedCount,
      tracked_count: trackedCount,
      total_plays: totalPlays,
      total_likes: totalLikes,
      total_comments: totalComments,
      total_shares: totalShares,
      total_favs: totalFavs,
      total_engagements: totalEngagements,
      total_attributed_users: totalAttributed,
      engagement_rate: totalPlays > 0 ? totalEngagements / totalPlays : null,
      viral_rate: totalPlays > 0 ? (totalShares + totalFavs) / totalPlays : null,
      best_platform: bestPlatform,
      best_platform_plays: bestPlatformPlays,
      composite_score: pieceScore,
      tier: 'NEW',
      platform_play_shares: platformPlayShares,
      warnings,
    };

    globalPlays += totalPlays;
    globalEngagements += totalEngagements;
    globalAttributedUsers += totalAttributed;
  }

  // Assign transparent relative tiers (S / A / B / C / NEW)
  const sortedScores = [...activeScores].sort((a, b) => b - a);
  const medianScore =
    sortedScores.length > 0 ? sortedScores[Math.floor(sortedScores.length / 2)] : 0;

  for (const summary of Object.values(piecePerfByKey)) {
    if (summary.tracked_count === 0 || (summary.total_plays < 20 && summary.total_attributed_users === 0)) {
      summary.tier = 'NEW';
    } else if (
      summary.total_plays >= 1000 ||
      summary.total_attributed_users >= 10 ||
      (sortedScores.length >= 2 && summary.composite_score >= Math.max(medianScore * 1.6, 500))
    ) {
      summary.tier = 'S';
    } else if (
      summary.total_plays >= 200 ||
      (summary.engagement_rate !== null && summary.engagement_rate >= 0.05) ||
      summary.composite_score >= Math.max(medianScore, 180)
    ) {
      summary.tier = 'A';
    } else if (summary.total_plays >= 50) {
      summary.tier = 'B';
    } else {
      summary.tier = 'C';
    }
  }

  // Aggregate Direction Insights (按题材/钩子方向)
  const dirAgg = new Map<
    string,
    {
      key: string;
      label: string;
      color: string;
      piece_count: number;
      published_slots: number;
      tracked_slots: number;
      total_plays: number;
      total_engagements: number;
      total_shares_favs: number;
      attributed_users: number;
      playsByPlat: Partial<Record<PublisherPlatform, number>>;
    }
  >();

  for (const p of Object.values(piecePerfByKey)) {
    const cur = dirAgg.get(p.direction_key) || {
      key: p.direction_key,
      label: p.direction_label,
      color: p.direction_color,
      piece_count: 0,
      published_slots: 0,
      tracked_slots: 0,
      total_plays: 0,
      total_engagements: 0,
      total_shares_favs: 0,
      attributed_users: 0,
      playsByPlat: {},
    };
    cur.piece_count += 1;
    cur.published_slots += p.published_count;
    cur.tracked_slots += p.tracked_count;
    cur.total_plays += p.total_plays;
    cur.total_engagements += p.total_engagements;
    cur.total_shares_favs += p.total_shares + p.total_favs;
    cur.attributed_users += p.total_attributed_users;
    for (const plat of PUBLISHER_PLATFORM_ORDER) {
      const pl = p.platforms[plat]?.plays || 0;
      if (pl > 0) cur.playsByPlat[plat] = (cur.playsByPlat[plat] || 0) + pl;
    }
    dirAgg.set(p.direction_key, cur);
  }

  const directionInsights: HookDirectionInsightRow[] = Array.from(dirAgg.values())
    .map((d) => {
      const avgPlays = d.tracked_slots > 0 ? Math.round(d.total_plays / d.tracked_slots) : 0;
      const engRate = d.total_plays > 0 ? d.total_engagements / d.total_plays : null;
      const viralRate = d.total_plays > 0 ? d.total_shares_favs / d.total_plays : null;
      let bestPlat: PublisherPlatform | null = null;
      let bestPlatPlays = 0;
      for (const plat of PUBLISHER_PLATFORM_ORDER) {
        const pl = d.playsByPlat[plat] || 0;
        if (pl > bestPlatPlays) {
          bestPlatPlays = pl;
          bestPlat = plat;
        }
      }

      let verdict: HookDirectionInsightRow['verdict'] = 'warming';
      let verdictLabel = '冷启动积累中';
      if (d.total_plays >= 300 || d.attributed_users >= 5) {
        if ((engRate !== null && engRate >= 0.03) || avgPlays >= 500 || d.attributed_users >= 5) {
          verdict = 'scale';
          verdictLabel = '🔥 优先加码';
        } else {
          verdict = 'iterate';
          verdictLabel = '🎯 留量待提互动';
        }
      } else if (d.tracked_slots >= 2 && d.total_plays < 30) {
        verdict = 'caution';
        verdictLabel = '⚠️ 破播偏弱';
      } else if (d.published_slots === 0) {
        verdict = 'warming';
        verdictLabel = '⏳ 待分发验证';
      }

      const catalogTip = DIRECTION_CATALOG[d.key]?.nextTip || DIRECTION_CATALOG.GENERAL.nextTip;
      return {
        direction_key: d.key,
        label: d.label,
        color: d.color,
        piece_count: d.piece_count,
        published_slots: d.published_slots,
        tracked_slots: d.tracked_slots,
        total_plays: d.total_plays,
        avg_plays_per_slot: avgPlays,
        total_engagements: d.total_engagements,
        engagement_rate: engRate,
        viral_rate: viralRate,
        attributed_users: d.attributed_users,
        best_platform: bestPlat,
        verdict,
        verdict_label: verdictLabel,
        recommendation: catalogTip,
      };
    })
    .sort((a, b) => b.total_plays - a.total_plays || b.published_slots - a.published_slots || b.piece_count - a.piece_count);

  // Platform Affinity Breakdown (四平台各自最吃哪种题材)
  const platformAffinities: PlatformAffinityRow[] = PUBLISHER_PLATFORM_ORDER.map((plat) => {
    const meta = PUBLISHER_PLATFORM_META[plat];
    let published = 0;
    let tracked = 0;
    let plays = 0;
    let engagements = 0;
    let sharesFavs = 0;
    let attrUsers = 0;
    let warnings = 0;
    const dirPlays = new Map<string, number>();

    for (const p of Object.values(piecePerfByKey)) {
      const slot = p.platforms[plat];
      if (!slot) continue;
      if (slot.job_status === 'succeeded') published += 1;
      if (slot.has_metrics) tracked += 1;
      if (slot.visibility_warning) warnings += 1;
      plays += slot.plays;
      engagements += slot.engagements;
      sharesFavs += slot.shares + slot.favs;
      attrUsers += slot.attributed_users;
      if (slot.plays > 0) {
        dirPlays.set(p.direction_label, (dirPlays.get(p.direction_label) || 0) + slot.plays);
      }
    }

    let topDir = '';
    let topDirPlays = 0;
    for (const [label, val] of dirPlays.entries()) {
      if (val > topDirPlays) {
        topDirPlays = val;
        topDir = label;
      }
    }

    const avgPlays = tracked > 0 ? Math.round(plays / tracked) : 0;
    const engRate = plays > 0 ? engagements / plays : null;
    const viralRate = plays > 0 ? sharesFavs / plays : null;

    let advice = `尚未在${meta.shortLabel}完成分发，建议先发 2 支不同题材母片做冷启动对比`;
    if (warnings > 0) {
      advice = `有 ${warnings} 篇作品处于异常可见态（如仅自己可见），请先去后台切公开恢复自然流`;
    } else if (published > 0 && plays < 20) {
      advice = `已发 ${published} 篇处于冷启动初期，建议 24h 后看首轮完播/互动再决定放量题材`;
    } else if (topDir) {
      advice = `当前「${topDir}」在${meta.shortLabel}表现最佳（篇均 ${avgPlays.toLocaleString()} 播放），下一批优先沿此方向迭代`;
    }

    return {
      platform: plat,
      label: meta.label,
      short_label: meta.shortLabel,
      published_slots: published,
      tracked_slots: tracked,
      total_plays: plays,
      avg_plays: avgPlays,
      engagement_rate: engRate,
      viral_rate: viralRate,
      attributed_users: attrUsers,
      top_direction_label: topDir || '待样本',
      warning_count: warnings,
      advice,
    };
  });

  // Actionable Next-Batch Content Directives (零编造，全基于真实状态与数据)
  const directives: NextContentDirective[] = [];

  // 1) Visibility traps (P0!)
  const allWarnings = Object.values(piecePerfByKey).flatMap((p) =>
    p.warnings.map((w) => ({ pieceKey: p.piece_key, dir: p.direction_label, ...w })),
  );
  if (allWarnings.length > 0) {
    const first = allWarnings[0];
    directives.push({
      id: 'visibility_alert',
      kind: 'alert',
      priority: 'P0',
      title: `发现 ${allWarnings.length} 篇已发内容可见性受限`,
      detail: `${PUBLISHER_PLATFORM_META[first.platform].shortLabel}有作品处于「${first.message}」，会直接阻断自然推荐流，请优先排查处理。`,
    });
  }

  // 2) Top winning direction to double down on (only when real plays exist)
  const topDir = directionInsights.find((d) => d.total_plays >= 50 || d.attributed_users > 0);
  if (topDir) {
    const platNote = topDir.best_platform
      ? `在${PUBLISHER_PLATFORM_META[topDir.best_platform].shortLabel}跑得最好`
      : '多平台均已起量';
    const engStr = topDir.engagement_rate !== null ? `，互动率 ${(topDir.engagement_rate * 100).toFixed(1)}%` : '';
    directives.push({
      id: 'scale_top_direction',
      kind: 'scale',
      priority: 'P1',
      title: `下一批优先加码「${topDir.label}」方向`,
      detail: `该方向累计 ${topDir.total_plays.toLocaleString()} 播放${engStr}（${platNote}）。建议按「${topDir.recommendation}」再裂变 2~3 支变体。`,
    });
  }

  // 3) Under-distributed winning piece gap
  const winningGapPiece = pieces.find((p) => {
    const perf = piecePerfByKey[p.piece_key];
    const missing = p.applicable_platforms.filter((pl) => !p.jobs_by_platform[pl] || p.jobs_by_platform[pl]?.status !== 'succeeded');
    return missing.length > 0 && (p.creative_status === 'winning' || (perf && perf.total_plays >= 100));
  });
  if (winningGapPiece) {
    const missingNames = winningGapPiece.applicable_platforms
      .filter((pl) => winningGapPiece.jobs_by_platform[pl]?.status !== 'succeeded')
      .map((pl) => PUBLISHER_PLATFORM_META[pl].shortLabel)
      .join('、');
    directives.push({
      id: 'fill_winning_gap',
      kind: 'gap',
      priority: 'P1',
      title: `高潜母片尚有未铺满平台（${missingNames}）`,
      detail: `「${winningGapPiece.title.slice(0, 22)}」尚未在 ${missingNames} 完成分发，建议直接点该行「补齐渠道」跨渠道复用，横向对比各渠道起量效率。`,
    });
  }

  // 4) Cold-start guidance when metrics are still accumulating
  if (directives.length < 2) {
    if (globalPublishedSlots > 0 && globalPlays < 50) {
      directives.push({
        id: 'cold_start_watch',
        kind: 'cold_start',
        priority: 'P2',
        title: `已发 ${globalPublishedSlots} 个平台槽位，正处于 24h 冷启动观测期`,
        detail: `本机执行器每 10 分钟自动从视频号/抖音/小红书/B站回流播放、点赞、收藏与转发，满 24 小时后将自动按题材排出 S/A/B/C 级优胜方向。`,
      });
    } else if (globalPublishedSlots === 0) {
      directives.push({
        id: 'cold_start_launch',
        kind: 'cold_start',
        priority: 'P1',
        title: '建议先用 2 种差异题材（反转整活 + 满屏解压）多渠道同步测水',
        detail: '同一母片同步铺满视频号、抖音、小红书、B站后，最快 24 小时即可看出哪个平台最吃哪类钩子，从而锁定下周批量产片方向。',
      });
    }
  }

  return {
    piecePerfByKey,
    directionInsights,
    platformAffinities,
    directives: directives.slice(0, 3),
    totals: {
      total_plays: globalPlays,
      total_engagements: globalEngagements,
      total_attributed_users: globalAttributedUsers,
      tracked_slots: globalTrackedSlots,
      published_slots: globalPublishedSlots,
      warning_slots: globalWarningSlots,
    },
    unmatchedPostsCount,
  };
}
