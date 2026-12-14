import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PortfolioExposureVerdict,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsPostSummary,
} from './publishing';

export type HookGeneKey =
  | 'H6_COMPARATIVE_SUBSTITUTE'
  | 'H2_ODDLY_SATISFYING'
  | 'H3_COMMUTE_SLICE'
  | 'H1_SKIT_MEME'
  | 'H4_CRAFT_DEVLOG'
  | 'H5_CHALLENGE_DEBATE';

export interface HookGeneMeta {
  key: HookGeneKey;
  label: string;
  shortLabel: string;
  color: string;
  formula: string;
}

export const HOOK_GENE_META: Record<HookGeneKey, HookGeneMeta> = {
  H6_COMPARATIVE_SUBSTITUTE: {
    key: 'H6_COMPARATIVE_SUBSTITUTE',
    label: '经典玩法平替',
    shortLabel: '玩法平替',
    color: 'magenta',
    formula: '借助熟悉玩法降低理解门槛，突出微信免下载即点即玩',
  },
  H2_ODDLY_SATISFYING: {
    key: 'H2_ODDLY_SATISFYING',
    label: '解压清屏',
    shortLabel: '解压清屏',
    color: 'green',
    formula: '前 3 秒直接展示满屏消除、连击或收纳的直觉爽感',
  },
  H3_COMMUTE_SLICE: {
    key: 'H3_COMMUTE_SLICE',
    label: '睡前/通勤场景',
    shortLabel: '生活切片',
    color: 'cyan',
    formula: '贴合睡前、午休、地铁等碎片时间试玩体验',
  },
  H1_SKIT_MEME: {
    key: 'H1_SKIT_MEME',
    label: '职场/日常反差',
    shortLabel: '日常反差',
    color: 'gold',
    formula: '职场、情侣或朋友打赌的轻剧情切入，再过渡到实机画面',
  },
  H4_CRAFT_DEVLOG: {
    key: 'H4_CRAFT_DEVLOG',
    label: '机制拆解/开发日志',
    shortLabel: '实录拆解',
    color: 'geekblue',
    formula: '45–60 秒玩法拆解或制作幕后，搭配评论区互动投票',
  },
  H5_CHALLENGE_DEBATE: {
    key: 'H5_CHALLENGE_DEBATE',
    label: '卡关挑战/流派对比',
    shortLabel: '挑战对比',
    color: 'volcano',
    formula: '残血过关、高分挑战或流派选择对比，引导评论讨论',
  },
};

export const HOOK_GENE_ORDER: HookGeneKey[] = [
  'H6_COMPARATIVE_SUBSTITUTE',
  'H2_ODDLY_SATISFYING',
  'H3_COMMUTE_SLICE',
  'H1_SKIT_MEME',
  'H4_CRAFT_DEVLOG',
  'H5_CHALLENGE_DEBATE',
];

export function classifyPostHookGene(input: {
  title?: string;
  creative_id?: string;
  description?: string;
}): HookGeneKey {
  const blob = `${input.creative_id || ''} ${input.title || ''} ${input.description || ''}`.toLowerCase();
  if (/comparative|智龙|洛克|抓大鹅|平替|看过来|麻将听牌|玩腻|同款|收纳强迫症/.test(blob)) {
    return 'H6_COMPARATIVE_SUBSTITUTE';
  }
  if (/devlog|开发日志|实录|拆解|投票|手办|盲盒|h4|画风|32位|108/.test(blob)) {
    return 'H4_CRAFT_DEVLOG';
  }
  if (/workplace|skit|老板|查岗|kpi|掀桌|抓包|情侣|抢手机|闺蜜|打赌|吹牛|同事|h3_workplace/.test(blob)) {
    return 'H1_SKIT_MEME';
  }
  if (/翻盘|反杀|第8波|卡关|能过|敢不敢|挑战|boss|关底|赌|h1_wxc/.test(blob)) {
    return 'H5_CHALLENGE_DEBATE';
  }
  if (/睡前|午休|地铁|通勤|下班|玻璃花房|治愈|放空|desk|h3_desk/.test(blob)) {
    return 'H3_COMMUTE_SLICE';
  }
  return 'H2_ODDLY_SATISFYING';
}

export interface ExposureFunnelHookRow {
  gene_key: HookGeneKey;
  label: string;
  short_label: string;
  color: string;
  formula: string;
  posts: number;
  total_plays: number;
  avg_plays: number;
  engagements: number;
  engagement_rate: number | null;
  verdict: 'winning' | 'rising' | 'testing' | 'needs_refresh';
  top_post: {
    platform: PublisherPlatform;
    title: string;
    plays: number;
    game_key: string;
  } | null;
  action_hint: string;
}

export interface ExposureFunnelPlatformRow {
  platform: PublisherPlatform;
  label: string;
  short_label: string;
  tag_color: string;
  nickname: string;
  posts: number;
  plays: number;
  avg_plays: number;
  engagements: number;
  engagement_rate: number | null;
  online: boolean;
  status_warning: string;
}

export interface ExposureFunnelGameRow {
  game_key: string;
  display_name: string;
  rev_per_100_new_cny: number;
  new_14d: number;
  real_revenue_14d_cny: number;
  new_48h: number;
  wx_search_48h: number;
  official_posts: number;
  official_plays: number;
  official_engagements: number;
  kit_videos: number;
  kit_scripts: number;
  exposure_verdict: PortfolioExposureVerdict;
  leverage_tag: 'ignite_cashcow' | 'scale_winner' | 'fix_conversion' | 'steady';
  leverage_label: string;
  action_note: string;
}

export interface ExposureFunnelVideoRow {
  row_key: string;
  platform: PublisherPlatform;
  platform_label: string;
  platform_color: string;
  feed_id: string;
  job_id: number | null;
  creative_id: string;
  game_key: string;
  game_name: string;
  is_studio_game: boolean;
  title: string;
  cover_url: string;
  create_time: number;
  status_label: string;
  gene_key: HookGeneKey;
  gene_label: string;
  gene_color: string;
  plays: number;
  likes: number;
  comments: number;
  shares: number;
  favs: number;
  engagements: number;
  engagement_rate: number | null;
  gift_code: string;
  attributed_users: number;
  game_new_48h: number;
  game_wx_search_48h: number;
  game_rev_per_100_new_cny: number;
  game_avg_plays: number;
  lift_vs_game_avg: number | null;
  effect_score: number;
}

export interface ExposureFunnelPieceRow {
  piece_key: string;
  creative_id: string;
  game_key: string;
  game_name: string;
  is_studio_game: boolean;
  title: string;
  cover_url: string;
  gene_key: HookGeneKey;
  gene_label: string;
  gene_color: string;
  published_platforms: PublisherPlatform[];
  missing_platforms: PublisherPlatform[];
  total_plays: number;
  total_likes: number;
  total_comments: number;
  total_shares: number;
  total_favs: number;
  total_engagements: number;
  engagement_rate: number | null;
  attributed_users: number;
  game_new_48h: number;
  game_wx_search_48h: number;
  game_rev_per_100_new_cny: number;
  best_platform: PublisherPlatform | null;
  best_platform_plays: number;
  latest_create_time: number;
  platform_breakdown: Array<{
    platform: PublisherPlatform;
    short_label: string;
    tag_color: string;
    plays: number;
    engagements: number;
    feed_id: string;
  }>;
  effect_score: number;
}

export interface ExposureFunnelReport {
  ok: true;
  generated_at: number;
  window_days: number;
  totals: {
    total_posts: number;
    total_plays: number;
    total_engagements: number;
    avg_engagement_rate: number | null;
    studio_posts: number;
    studio_plays: number;
    studio_engagements: number;
    unmapped_posts: number;
    unmapped_plays: number;
    direct_attributed_users: number;
    online_platforms: number;
    total_platforms: number;
    offline_platforms: Array<{ platform: PublisherPlatform; label: string; reason: string }>;
    today_new_users: number;
    yesterday_same_hour_new_users: number;
    yod_growth_pct: number | null;
    wx_search_48h: number;
    search_per_1k_plays: number | null;
  };
  video_leaderboard: ExposureFunnelVideoRow[];
  piece_leaderboard: ExposureFunnelPieceRow[];
  hook_leaderboard: ExposureFunnelHookRow[];
  platform_funnel: ExposureFunnelPlatformRow[];
  game_opportunity_matrix: ExposureFunnelGameRow[];
  executive_insights: string[];
}

export interface ExposureFunnelBuildInput {
  windowDays: number;
  accounts: Array<
    Pick<WxChannelsAccountRecord, 'platform' | 'nickname' | 'last_error' | 'recent_posts'> & {
      login_status?: string;
    }
  >;
  publishedJobs: Array<{
    id: number;
    game_key: string;
    platform: PublisherPlatform;
    creative_id: string;
    short_title: string;
    published_feed_id: string;
    gift_code?: string;
    cover_url?: string;
    finished_at?: number | null;
  }>;
  portfolioGames: Array<{
    game_key: string;
    display_name: string;
    new_users: number;
    real_revenue_cny: number;
    rev_per_100_new_cny: number;
    exposure_verdict: PortfolioExposureVerdict;
  }>;
  pulseSummary: {
    today_new_users: number;
    yesterday_same_hour_new_users: number;
    today_wx_search_users: number;
    yesterday_wx_search_users: number;
  };
  gamePulse48h: Array<{
    game_key: string;
    today_new: number;
    yesterday_new: number;
    today_wx_search: number;
    yesterday_wx_search: number;
  }>;
  creatorKitCatalog: Array<{
    game_key: string;
    video_count: number;
    script_count: number;
  }>;
  /** 可选：来自 user_attribution 的真实直归因人数（按 game_key::creative_id 或 game_key::GIFT_CODE） */
  attributedByCreative?: Record<string, number>;
  attributedByGiftCode?: Record<string, number>;
}

const GAME_NAME_HINTS: Array<{ game_key: string; keywords: string[] }> = [
  { game_key: 'biehuang', keywords: ['宋江别慌张', '武松', '高俅', '扈三娘', '梁山', '花荣', '32位'] },
  { game_key: 'songjiang', keywords: ['营救宋江', '少华龙蛇阵', '炊饼', '史进', '朱武', '麻将听牌', '108将'] },
  { game_key: 'blackrosa', keywords: ['墨字防线', '汉字当炮弹', '万箭齐发', '霜火', '字阵', '黑玫瑰'] },
  { game_key: 'hotpot', keywords: ['别捞水果', '水果锅', '捞水果', '神勺连捞', '卡皮巴拉', '多肉葡萄', '果切', '抓大鹅'] },
  { game_key: 'jiancai', keywords: ['扫荡菜场', '早市', '蔬菜', '小厨房', '摊位'] },
  { game_key: 'huahua', keywords: ['花花妙屋', '玻璃花房', '鲜花', '花束', '花店'] },
  { game_key: 'petTower', keywords: ['灵宠消消塔', '智龙迷城', '转珠', '通天塔', '灵宠', '玉蝉'] },
  { game_key: 'dresssort', keywords: ['一裙又一裙', '衣帽间', '礼服', '换装整理', '裙子'] },
  { game_key: 'caizhu', keywords: ['彩珠五连', '五子连珠', '彩珠'] },
  { game_key: 'wujin_wenzhang', keywords: ['无尽纹章', '纹章'] },
  { game_key: 'cunkou', keywords: ['村口大战外星人', '村口'] },
  { game_key: 'duanju', keywords: ['翻盘女王'] },
  { game_key: 'mori', keywords: ['末日囤货狂', '囤货'] },
  { game_key: 'mohuo', keywords: ['刷宝大侠'] },
  { game_key: 'naiyou', keywords: ['奶油捏捏消'] },
  { game_key: 'sanguozc', keywords: ['三国占城令', '占城令', '六边形占城', '合营占城', '瓷玉沙盘'] },
];

const FALLBACK_GAME_NAMES: Record<string, string> = {
  biehuang: '宋江别慌张',
  songjiang: '营救宋江',
  blackrosa: '墨字防线',
  hotpot: '别捞水果',
  jiancai: '扫荡菜场',
  huahua: '花花妙屋',
  petTower: '灵宠消消塔',
  dresssort: '一裙又一裙',
  caizhu: '彩珠五连',
  wujin_wenzhang: '无尽纹章',
  cunkou: '村口大战外星人',
  duanju: '翻盘女王',
  mori: '末日囤货狂',
  mohuo: '刷宝大侠',
  naiyou: '奶油捏捏消',
  sanguozc: '三国占城令',
};

function normKey(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

interface MatchedJobMeta {
  job_id: number | null;
  game_key: string;
  creative_id: string;
  gift_code: string;
  cover_url: string;
  finished_at: number;
}

function inferPostJobMeta(
  platform: PublisherPlatform,
  post: WxChannelsPostSummary,
  jobsByFeedId: Map<string, MatchedJobMeta>,
  jobsByTitle: Map<string, MatchedJobMeta>,
): MatchedJobMeta {
  const fid = String(post.feed_id || '').trim();
  if (fid && jobsByFeedId.has(`${platform}::${fid}`)) {
    return jobsByFeedId.get(`${platform}::${fid}`)!;
  }
  const tk = normKey(post.title || '');
  if (tk.length >= 4 && jobsByTitle.has(`${platform}::${tk}`)) {
    return jobsByTitle.get(`${platform}::${tk}`)!;
  }
  const blob = `${post.title || ''} ${post.description || ''}`;
  for (const h of GAME_NAME_HINTS) {
    if (h.keywords.some((kw) => blob.includes(kw))) {
      return {
        job_id: null,
        game_key: h.game_key,
        creative_id: '',
        gift_code: '',
        cover_url: '',
        finished_at: 0,
      };
    }
  }
  return {
    job_id: null,
    game_key: 'unmapped',
    creative_id: '',
    gift_code: '',
    cover_url: '',
    finished_at: 0,
  };
}

/**
 * 确定性综合效果排序分（仅用于列表默认排序，不作为前端评分展示）：
 * 优先权重：直归因进游 > 按游戏百新产值加权的真实播放 > 互动量与互动率 > 该游戏48h搜一搜背景信号。
 */
export function computeVideoEffectScore(params: {
  plays: number;
  engagements: number;
  engagementRate: number | null;
  attributedUsers: number;
  gameRevPer100: number;
  gameWxSearch48h: number;
  isStudioGame: boolean;
}): number {
  const plays = Math.max(0, Number(params.plays || 0));
  const eng = Math.max(0, Number(params.engagements || 0));
  const attr = Math.max(0, Number(params.attributedUsers || 0));
  const rev100 = Math.max(0, Number(params.gameRevPer100 || 0));
  const search48 = Math.max(0, Number(params.gameWxSearch48h || 0));

  const valueMultiplier = params.isStudioGame ? 0.5 + Math.min(rev100, 40) / 20 : 0.25;
  const engRateBonus =
    plays >= 30 && params.engagementRate !== null ? Math.min(params.engagementRate * 100, 12) * 10 : 0;
  const searchSignal = params.isStudioGame && plays >= 40 ? Math.min(search48, 30) * 4 : 0;

  return Math.round(attr * 160 + plays * valueMultiplier + eng * 12 + engRateBonus + searchSignal);
}

export function buildExposureToInstallFunnel(input: ExposureFunnelBuildInput): ExposureFunnelReport {
  const jobsByFeedId = new Map<string, MatchedJobMeta>();
  const jobsByTitle = new Map<string, MatchedJobMeta>();
  for (const j of input.publishedJobs || []) {
    const meta: MatchedJobMeta = {
      job_id: j.id,
      game_key: j.game_key,
      creative_id: j.creative_id || '',
      gift_code: String(j.gift_code || '').trim().toUpperCase(),
      cover_url: String(j.cover_url || '').trim(),
      finished_at: Number(j.finished_at || 0),
    };
    if (j.published_feed_id) {
      jobsByFeedId.set(`${j.platform}::${j.published_feed_id}`, meta);
    }
    const tk = normKey(j.short_title);
    if (tk.length >= 4 && !jobsByTitle.has(`${j.platform}::${tk}`)) {
      jobsByTitle.set(`${j.platform}::${tk}`, meta);
    }
  }

  const accountByPlat = new Map<PublisherPlatform, ExposureFunnelBuildInput['accounts'][number]>();
  for (const acc of input.accounts || []) {
    accountByPlat.set(acc.platform, acc);
  }

  const portfolioByGame = new Map(
    (input.portfolioGames || []).map((g) => [g.game_key, g]),
  );
  const pulseByGame = new Map(input.gamePulse48h.map((g) => [g.game_key, g]));
  const kitByGame = new Map(input.creatorKitCatalog.map((k) => [k.game_key, k]));
  const attrByCreative = input.attributedByCreative || {};
  const attrByCode = input.attributedByGiftCode || {};

  const hookAgg = new Map<
    HookGeneKey,
    {
      posts: number;
      plays: number;
      engagements: number;
      topPost: { platform: PublisherPlatform; title: string; plays: number; game_key: string } | null;
    }
  >();
  for (const k of HOOK_GENE_ORDER) {
    hookAgg.set(k, { posts: 0, plays: 0, engagements: 0, topPost: null });
  }

  const gameExposure = new Map<string, { posts: number; plays: number; engagements: number }>();
  const platformFunnel: ExposureFunnelPlatformRow[] = [];
  const offlinePlatforms: Array<{ platform: PublisherPlatform; label: string; reason: string }> = [];

  const rawVideos: Array<{
    platform: PublisherPlatform;
    post: WxChannelsPostSummary;
    matched: MatchedJobMeta;
    gene: HookGeneKey;
    plays: number;
    likes: number;
    comments: number;
    shares: number;
    favs: number;
    engagements: number;
  }> = [];

  let totalPosts = 0;
  let totalPlays = 0;
  let totalEngagements = 0;
  let studioPosts = 0;
  let studioPlays = 0;
  let studioEngagements = 0;
  let unmappedPosts = 0;
  let unmappedPlays = 0;
  let onlinePlatforms = 0;

  for (const plat of PUBLISHER_PLATFORM_ORDER) {
    const meta = PUBLISHER_PLATFORM_META[plat];
    const acc = accountByPlat.get(plat);
    const posts = Array.isArray(acc?.recent_posts) ? acc!.recent_posts : [];
    const lastErr = String(acc?.last_error || '').trim();
    const isOffline = Boolean(lastErr && /过期|expired|未绑定|未登录/i.test(lastErr)) || !acc;
    if (!isOffline) onlinePlatforms += 1;
    else {
      offlinePlatforms.push({
        platform: plat,
        label: meta.shortLabel,
        reason: lastErr || '尚未扫码绑定',
      });
    }

    let pPostsStudio = 0;
    let pPlaysStudio = 0;
    let pEngStudio = 0;

    for (const post of posts) {
      const plays = Math.max(0, Number(post.play_count || 0));
      const likes = Math.max(0, Number(post.like_count || 0));
      const comments = Math.max(0, Number(post.comment_count || 0));
      const shares = Math.max(0, Number(post.forward_count || 0));
      const favs = Math.max(0, Number(post.fav_count || 0));
      const eng = likes + comments + shares + favs;

      totalPosts += 1;
      totalPlays += plays;
      totalEngagements += eng;

      const matched = inferPostJobMeta(plat, post, jobsByFeedId, jobsByTitle);
      const gene = classifyPostHookGene({
        title: post.title,
        creative_id: matched.creative_id,
        description: post.description,
      });

      rawVideos.push({
        platform: plat,
        post,
        matched,
        gene,
        plays,
        likes,
        comments,
        shares,
        favs,
        engagements: eng,
      });

      if (matched.game_key !== 'unmapped') {
        studioPosts += 1;
        studioPlays += plays;
        studioEngagements += eng;
        pPostsStudio += 1;
        pPlaysStudio += plays;
        pEngStudio += eng;

        // 仅用真实归属到工作室游戏的视频计算题材排行，避免个人非游戏旧贴（如洛克王国手游）污染结论
        const hg = hookAgg.get(gene)!;
        hg.posts += 1;
        hg.plays += plays;
        hg.engagements += eng;
        if (!hg.topPost || plays > hg.topPost.plays) {
          hg.topPost = {
            platform: plat,
            title: post.title || '（无标题）',
            plays,
            game_key: matched.game_key,
          };
        }

        const ge = gameExposure.get(matched.game_key) || { posts: 0, plays: 0, engagements: 0 };
        ge.posts += 1;
        ge.plays += plays;
        ge.engagements += eng;
        gameExposure.set(matched.game_key, ge);
      } else {
        unmappedPosts += 1;
        unmappedPlays += plays;
      }
    }

    const avgPlays = pPostsStudio > 0 ? Math.round(pPlaysStudio / pPostsStudio) : 0;
    const engRate = pPlaysStudio > 0 ? pEngStudio / pPlaysStudio : null;
    let warning = '';
    if (isOffline) {
      warning = lastErr || '登录态已过期，需扫码续期';
    } else if (plat === 'wx_channels' && pPlaysStudio >= 500) {
      warning = '已有稳定播放，待认证后可挂小游戏直达链接';
    } else if (plat === 'bilibili' && pPostsStudio >= 5 && avgPlays < 15) {
      warning = 'B站篇均较低，更适合 45–60 秒横屏玩法拆解';
    } else if (plat === 'douyin' && pPostsStudio >= 5 && avgPlays < 30) {
      warning = '保持 4 小时错峰与跨游戏间隔，避免同标题连发';
    }

    platformFunnel.push({
      platform: plat,
      label: meta.label,
      short_label: meta.shortLabel,
      tag_color: meta.tagColor,
      nickname: acc?.nickname || meta.defaultAccountKey,
      posts: pPostsStudio,
      plays: pPlaysStudio,
      avg_plays: avgPlays,
      engagements: pEngStudio,
      engagement_rate: engRate,
      online: !isOffline,
      status_warning: warning,
    });
  }

  // 构建单条视频排行榜 + 按母片跨平台聚合榜
  const usedAttrKeys = new Set<string>();
  let totalDirectAttr = 0;

  const videoLeaderboard: ExposureFunnelVideoRow[] = rawVideos.map((rv, idx) => {
    const platMeta = PUBLISHER_PLATFORM_META[rv.platform];
    const geneMeta = HOOK_GENE_META[rv.gene];
    const gk = rv.matched.game_key;
    const isStudio = gk !== 'unmapped';
    const pg = isStudio ? portfolioByGame.get(gk) : undefined;
    const gp = isStudio ? pulseByGame.get(gk) : undefined;
    const ge = isStudio ? gameExposure.get(gk) : undefined;

    const gameName = isStudio ? pg?.display_name || FALLBACK_GAME_NAMES[gk] || gk : '未归属旧贴';
    const gameNew48h = gp ? (gp.today_new || 0) + (gp.yesterday_new || 0) : 0;
    const gameSearch48h = gp ? (gp.today_wx_search || 0) + (gp.yesterday_wx_search || 0) : 0;
    const gameRev100 = Number(pg?.rev_per_100_new_cny || 0);
    const gameAvgPlays = ge && ge.posts > 0 ? Math.round(ge.plays / ge.posts) : 0;
    const lift =
      isStudio && ge && ge.posts >= 2 && gameAvgPlays > 0
        ? Math.round((rv.plays / gameAvgPlays) * 10) / 10
        : null;

    let attributedUsers = 0;
    if (isStudio) {
      const codeKey = rv.matched.gift_code ? `${gk}::${rv.matched.gift_code}` : '';
      const creativeKey = rv.matched.creative_id ? `${gk}::${rv.matched.creative_id}` : '';
      if (codeKey && attrByCode[codeKey]) {
        attributedUsers = Math.max(attributedUsers, Number(attrByCode[codeKey] || 0));
        if (!usedAttrKeys.has(`code::${codeKey}`)) {
          usedAttrKeys.add(`code::${codeKey}`);
          totalDirectAttr += attributedUsers;
        }
      } else if (creativeKey && attrByCreative[creativeKey]) {
        attributedUsers = Math.max(attributedUsers, Number(attrByCreative[creativeKey] || 0));
        if (!usedAttrKeys.has(`cid::${creativeKey}`)) {
          usedAttrKeys.add(`cid::${creativeKey}`);
          totalDirectAttr += attributedUsers;
        }
      }
    }

    const engRate = rv.plays > 0 ? rv.engagements / rv.plays : null;
    const createTime = Number(rv.post.create_time || 0) || rv.matched.finished_at || 0;
    const effectScore = computeVideoEffectScore({
      plays: rv.plays,
      engagements: rv.engagements,
      engagementRate: engRate,
      attributedUsers,
      gameRevPer100: gameRev100,
      gameWxSearch48h: gameSearch48h,
      isStudioGame: isStudio,
    });

    return {
      row_key: `${rv.platform}::${rv.post.feed_id || normKey(rv.post.title) || idx}`,
      platform: rv.platform,
      platform_label: platMeta.shortLabel,
      platform_color: platMeta.tagColor,
      feed_id: String(rv.post.feed_id || ''),
      job_id: rv.matched.job_id,
      creative_id: rv.matched.creative_id,
      game_key: gk,
      game_name: gameName,
      is_studio_game: isStudio,
      title: String(rv.post.title || '（无标题）').trim(),
      cover_url: String(rv.post.cover_url || rv.matched.cover_url || '').trim(),
      create_time: createTime,
      status_label: String(rv.post.status_label || '已发布'),
      gene_key: rv.gene,
      gene_label: geneMeta.shortLabel,
      gene_color: geneMeta.color,
      plays: rv.plays,
      likes: rv.likes,
      comments: rv.comments,
      shares: rv.shares,
      favs: rv.favs,
      engagements: rv.engagements,
      engagement_rate: engRate,
      gift_code: rv.matched.gift_code,
      attributed_users: attributedUsers,
      game_new_48h: gameNew48h,
      game_wx_search_48h: gameSearch48h,
      game_rev_per_100_new_cny: gameRev100,
      game_avg_plays: gameAvgPlays,
      lift_vs_game_avg: lift,
      effect_score: effectScore,
    };
  }).sort((a, b) => {
    if (a.is_studio_game !== b.is_studio_game) return a.is_studio_game ? -1 : 1;
    return b.effect_score - a.effect_score || b.plays - a.plays || b.engagements - a.engagements;
  });

  // 按母片跨平台聚合（同一 creative_id 或 同游戏同规范标题合并）
  const pieceMap = new Map<
    string,
    {
      piece_key: string;
      creative_id: string;
      game_key: string;
      game_name: string;
      is_studio_game: boolean;
      title: string;
      cover_url: string;
      gene_key: HookGeneKey;
      gene_label: string;
      gene_color: string;
      total_plays: number;
      total_likes: number;
      total_comments: number;
      total_shares: number;
      total_favs: number;
      total_engagements: number;
      attributed_users: number;
      game_new_48h: number;
      game_wx_search_48h: number;
      game_rev_per_100_new_cny: number;
      latest_create_time: number;
      byPlatform: Map<
        PublisherPlatform,
        { platform: PublisherPlatform; short_label: string; tag_color: string; plays: number; engagements: number; feed_id: string }
      >;
    }
  >();

  for (const v of videoLeaderboard) {
    const pKey = v.creative_id
      ? `${v.game_key}::cid::${v.creative_id}`
      : `${v.game_key}::title::${normKey(v.title).slice(0, 18) || v.row_key}`;
    let cur = pieceMap.get(pKey);
    if (!cur) {
      cur = {
        piece_key: pKey,
        creative_id: v.creative_id,
        game_key: v.game_key,
        game_name: v.game_name,
        is_studio_game: v.is_studio_game,
        title: v.title,
        cover_url: v.cover_url,
        gene_key: v.gene_key,
        gene_label: v.gene_label,
        gene_color: v.gene_color,
        total_plays: 0,
        total_likes: 0,
        total_comments: 0,
        total_shares: 0,
        total_favs: 0,
        total_engagements: 0,
        attributed_users: 0,
        game_new_48h: v.game_new_48h,
        game_wx_search_48h: v.game_wx_search_48h,
        game_rev_per_100_new_cny: v.game_rev_per_100_new_cny,
        latest_create_time: v.create_time,
        byPlatform: new Map(),
      };
      pieceMap.set(pKey, cur);
    }
    if (!cur.cover_url && v.cover_url) cur.cover_url = v.cover_url;
    if (v.create_time > cur.latest_create_time) cur.latest_create_time = v.create_time;
    cur.total_plays += v.plays;
    cur.total_likes += v.likes;
    cur.total_comments += v.comments;
    cur.total_shares += v.shares;
    cur.total_favs += v.favs;
    cur.total_engagements += v.engagements;
    cur.attributed_users = Math.max(cur.attributed_users, v.attributed_users);

    const prevPlat = cur.byPlatform.get(v.platform);
    if (!prevPlat) {
      cur.byPlatform.set(v.platform, {
        platform: v.platform,
        short_label: v.platform_label,
        tag_color: v.platform_color,
        plays: v.plays,
        engagements: v.engagements,
        feed_id: v.feed_id,
      });
    } else {
      cur.byPlatform.set(v.platform, {
        platform: v.platform,
        short_label: v.platform_label,
        tag_color: v.platform_color,
        plays: prevPlat.plays + v.plays,
        engagements: prevPlat.engagements + v.engagements,
        feed_id: v.plays >= prevPlat.plays ? v.feed_id || prevPlat.feed_id : prevPlat.feed_id || v.feed_id,
      });
    }
  }

  const pieceLeaderboard: ExposureFunnelPieceRow[] = Array.from(pieceMap.values())
    .map((p) => {
      const breakdown = PUBLISHER_PLATFORM_ORDER.filter((pl) => p.byPlatform.has(pl)).map(
        (pl) => p.byPlatform.get(pl)!,
      );
      const publishedPlatforms = breakdown.map((b) => b.platform);
      const missingPlatforms = PUBLISHER_PLATFORM_ORDER.filter((pl) => !p.byPlatform.has(pl));
      const best = breakdown.reduce<(typeof breakdown)[number] | null>(
        (acc, item) => (!acc || item.plays > acc.plays ? item : acc),
        null,
      );
      const engRate = p.total_plays > 0 ? p.total_engagements / p.total_plays : null;
      const effectScore = computeVideoEffectScore({
        plays: p.total_plays,
        engagements: p.total_engagements,
        engagementRate: engRate,
        attributedUsers: p.attributed_users,
        gameRevPer100: p.game_rev_per_100_new_cny,
        gameWxSearch48h: p.game_wx_search_48h,
        isStudioGame: p.is_studio_game,
      });
      return {
        piece_key: p.piece_key,
        creative_id: p.creative_id,
        game_key: p.game_key,
        game_name: p.game_name,
        is_studio_game: p.is_studio_game,
        title: p.title,
        cover_url: p.cover_url,
        gene_key: p.gene_key,
        gene_label: p.gene_label,
        gene_color: p.gene_color,
        published_platforms: publishedPlatforms,
        missing_platforms: missingPlatforms,
        total_plays: p.total_plays,
        total_likes: p.total_likes,
        total_comments: p.total_comments,
        total_shares: p.total_shares,
        total_favs: p.total_favs,
        total_engagements: p.total_engagements,
        engagement_rate: engRate,
        attributed_users: p.attributed_users,
        game_new_48h: p.game_new_48h,
        game_wx_search_48h: p.game_wx_search_48h,
        game_rev_per_100_new_cny: p.game_rev_per_100_new_cny,
        best_platform: best?.platform || null,
        best_platform_plays: best?.plays || 0,
        latest_create_time: p.latest_create_time,
        platform_breakdown: breakdown,
        effect_score: effectScore,
      };
    })
    .sort((a, b) => {
      if (a.is_studio_game !== b.is_studio_game) return a.is_studio_game ? -1 : 1;
      return b.effect_score - a.effect_score || b.total_plays - a.total_plays;
    });

  const hookLeaderboard: ExposureFunnelHookRow[] = HOOK_GENE_ORDER.map((k) => {
    const meta = HOOK_GENE_META[k];
    const a = hookAgg.get(k)!;
    const avgPlays = a.posts > 0 ? Math.round(a.plays / a.posts) : 0;
    const engRate = a.plays > 0 ? a.engagements / a.plays : null;
    let verdict: ExposureFunnelHookRow['verdict'] = 'testing';
    let hint = '样本较少，可再补发 2–3 篇观察均播与互动';
    if (a.posts >= 2 && (avgPlays >= 180 || (a.topPost && a.topPost.plays >= 300))) {
      verdict = 'winning';
      hint = '均播表现较好，可优先安排给百新收入较高的游戏复拍';
    } else if (a.posts >= 2 && avgPlays >= 75) {
      verdict = 'rising';
      hint = '播放稳定，可保留主结构微调前 3 秒开场继续测';
    } else if (a.posts >= 5 && avgPlays < 25) {
      verdict = 'needs_refresh';
      hint = '当前均播偏低，建议暂停同模板重复发片并更换切入角度';
    }
    return {
      gene_key: k,
      label: meta.label,
      short_label: meta.shortLabel,
      color: meta.color,
      formula: meta.formula,
      posts: a.posts,
      total_plays: a.plays,
      avg_plays: avgPlays,
      engagements: a.engagements,
      engagement_rate: engRate,
      verdict,
      top_post: a.topPost,
      action_hint: hint,
    };
  }).sort((a, b) => b.avg_plays - a.avg_plays || b.total_plays - a.total_plays);

  const gameOpportunityMatrix: ExposureFunnelGameRow[] = (input.portfolioGames || [])
    .map((g) => {
      const exp = gameExposure.get(g.game_key) || { posts: 0, plays: 0, engagements: 0 };
      const gp = pulseByGame.get(g.game_key);
      const kit = kitByGame.get(g.game_key);
      const new48h = (gp?.today_new || 0) + (gp?.yesterday_new || 0);
      const search48h = (gp?.today_wx_search || 0) + (gp?.yesterday_wx_search || 0);
      const rev100 = Number(g.rev_per_100_new_cny || 0);
      const kitVideos = kit?.video_count || 0;
      const kitScripts = kit?.script_count || 0;

      let leverageTag: ExposureFunnelGameRow['leverage_tag'] = 'steady';
      let leverageLabel = '常规观察';
      let actionNote = '按排期正常更新，持续观察 48h 搜一搜和留存';

      if (rev100 >= 15 && exp.plays < 150) {
        leverageTag = 'ignite_cashcow';
        leverageLabel = '高单产·缺曝光';
        actionNote =
          kitVideos === 0
            ? `近14天百新 ¥${rev100.toFixed(2)}，官号仅 ${exp.plays} 播且暂无达人母带，优先补素材并排片`
            : `近14天百新 ¥${rev100.toFixed(2)}，官号仅 ${exp.plays} 播，可优先安排五平台发片测试`;
      } else if (rev100 >= 12 && exp.plays >= 150) {
        leverageTag = 'scale_winner';
        leverageLabel = '高单产·已起量';
        actionNote = `官号已累计 ${exp.plays.toLocaleString()} 播，百新 ¥${rev100.toFixed(2)}，适合持续排片并同步给达人领料站`;
      } else if (exp.plays >= 300 && rev100 < 5) {
        leverageTag = 'fix_conversion';
        leverageLabel = '有曝光·单产偏低';
        actionNote = `官号播放 ${exp.plays.toLocaleString()} 但百新仅 ¥${rev100.toFixed(2)}，先排查广告变现或配置向高单产游戏互推`;
      }

      return {
        game_key: g.game_key,
        display_name: g.display_name,
        rev_per_100_new_cny: rev100,
        new_14d: g.new_users,
        real_revenue_14d_cny: g.real_revenue_cny,
        new_48h: new48h,
        wx_search_48h: search48h,
        official_posts: exp.posts,
        official_plays: exp.plays,
        official_engagements: exp.engagements,
        kit_videos: kitVideos,
        kit_scripts: kitScripts,
        exposure_verdict: g.exposure_verdict,
        leverage_tag: leverageTag,
        leverage_label: leverageLabel,
        action_note: actionNote,
      };
    })
    .filter((row) => row.rev_per_100_new_cny > 0 || row.official_plays > 0 || row.new_14d > 0)
    .sort((a, b) => {
      const rank = { ignite_cashcow: 0, scale_winner: 1, fix_conversion: 2, steady: 3 };
      if (rank[a.leverage_tag] !== rank[b.leverage_tag]) return rank[a.leverage_tag] - rank[b.leverage_tag];
      return b.rev_per_100_new_cny - a.rev_per_100_new_cny;
    });

  const wxSearch48h =
    Number(input.pulseSummary.today_wx_search_users || 0) +
    Number(input.pulseSummary.yesterday_wx_search_users || 0);
  const yodGrowthPct =
    input.pulseSummary.yesterday_same_hour_new_users > 0
      ? (input.pulseSummary.today_new_users - input.pulseSummary.yesterday_same_hour_new_users) /
        input.pulseSummary.yesterday_same_hour_new_users
      : null;

  const insights: string[] = [];
  const topStudioVideo = videoLeaderboard.find((v) => v.is_studio_game && v.plays > 0);
  if (topStudioVideo) {
    const revStr =
      topStudioVideo.game_rev_per_100_new_cny > 0
        ? `，对应游戏近14天百新 ¥${topStudioVideo.game_rev_per_100_new_cny.toFixed(1)}`
        : '';
    const attrStr =
      topStudioVideo.attributed_users > 0 ? `，直归因进游 +${topStudioVideo.attributed_users} 人` : '';
    insights.push(
      `当前综合表现最佳：${topStudioVideo.game_name} · ${topStudioVideo.platform_label}「${topStudioVideo.title.slice(0, 22)}」(${topStudioVideo.plays.toLocaleString()} 播${attrStr}${revStr})。`,
    );
  }
  const igniteList = gameOpportunityMatrix.filter((g) => g.leverage_tag === 'ignite_cashcow').slice(0, 3);
  if (igniteList.length > 0) {
    insights.push(
      `待补内容曝光：${igniteList.map((g) => `《${g.display_name}》(百新¥${g.rev_per_100_new_cny.toFixed(1)}，当前${g.official_plays}播)`).join('、')}，建议优先安排排片验证进游。`,
    );
  }
  if (offlinePlatforms.length > 0) {
    insights.push(
      `通道待续期：${offlinePlatforms.map((p) => `${p.label}(${p.reason.slice(0, 24)})`).join('；')}，扫码恢复后排期单可正常发射。`,
    );
  }

  return {
    ok: true,
    generated_at: Date.now(),
    window_days: input.windowDays,
    totals: {
      total_posts: totalPosts,
      total_plays: totalPlays,
      total_engagements: totalEngagements,
      avg_engagement_rate: studioPlays > 0 ? studioEngagements / studioPlays : totalPlays > 0 ? totalEngagements / totalPlays : null,
      studio_posts: studioPosts,
      studio_plays: studioPlays,
      studio_engagements: studioEngagements,
      unmapped_posts: unmappedPosts,
      unmapped_plays: unmappedPlays,
      direct_attributed_users: totalDirectAttr,
      online_platforms: onlinePlatforms,
      total_platforms: PUBLISHER_PLATFORM_ORDER.length,
      offline_platforms: offlinePlatforms,
      today_new_users: input.pulseSummary.today_new_users,
      yesterday_same_hour_new_users: input.pulseSummary.yesterday_same_hour_new_users,
      yod_growth_pct: yodGrowthPct,
      wx_search_48h: wxSearch48h,
      search_per_1k_plays: studioPlays >= 200 ? (wxSearch48h / studioPlays) * 1000 : null,
    },
    video_leaderboard: videoLeaderboard,
    piece_leaderboard: pieceLeaderboard,
    hook_leaderboard: hookLeaderboard,
    platform_funnel: platformFunnel,
    game_opportunity_matrix: gameOpportunityMatrix,
    executive_insights: insights,
  };
}
