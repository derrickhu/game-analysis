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
    label: 'H6 热游/经典玩法平替借势',
    shortLabel: '玩法平替借势',
    color: 'magenta',
    formula: '用经典/热游核心手感破冰，主打轻量免下载平替（不拉踩竞品）',
  },
  H2_ODDLY_SATISFYING: {
    key: 'H2_ODDLY_SATISFYING',
    label: 'H2 强迫症清屏/满屏解压',
    shortLabel: '强迫症清屏',
    color: 'green',
    formula: '3 秒满屏清空 / 神勺连捞 / 极速收纳的直接感官多巴胺',
  },
  H3_COMMUTE_SLICE: {
    key: 'H3_COMMUTE_SLICE',
    label: 'H3 睡前/午休/通勤真实切片',
    shortLabel: '睡前通勤切片',
    color: 'cyan',
    formula: '睡前放空 / 地铁三站 / 玻璃花房等零广告感生活场景安利',
  },
  H1_SKIT_MEME: {
    key: 'H1_SKIT_MEME',
    label: 'H1 职场/情侣反差喜剧老梗',
    shortLabel: '职场反差喜剧',
    color: 'gold',
    formula: '老板抓包真香 / 闺蜜吐槽 / 睡前抢手机 4.5 秒实拍反差钩',
  },
  H4_CRAFT_DEVLOG: {
    key: 'H4_CRAFT_DEVLOG',
    label: 'H4 机制实录/开发日志/手办美学',
    shortLabel: '机制实录日志',
    color: 'geekblue',
    formula: '45–60s 横屏机制拆解 + 评论区下版本内容投票 / 潮玩细节展示',
  },
  H5_CHALLENGE_DEBATE: {
    key: 'H5_CHALLENGE_DEBATE',
    label: 'H5 残血极限翻盘/流派争论',
    shortLabel: '残血翻盘挑衅',
    color: 'volcano',
    formula: '第 8 波丝血反杀 / 关底 Boss 蒸发 + 评论区流派二选一挑衅',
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

export interface ExposureFunnelReport {
  ok: true;
  generated_at: number;
  window_days: number;
  totals: {
    total_posts: number;
    total_plays: number;
    total_engagements: number;
    avg_engagement_rate: number | null;
    online_platforms: number;
    total_platforms: number;
    offline_platforms: Array<{ platform: PublisherPlatform; label: string; reason: string }>;
    today_new_users: number;
    yesterday_same_hour_new_users: number;
    yod_growth_pct: number | null;
    wx_search_48h: number;
    search_per_1k_plays: number | null;
  };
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
];

function normKey(s: string): string {
  return String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function inferPostGameKey(
  platform: PublisherPlatform,
  post: WxChannelsPostSummary,
  jobsByFeedId: Map<string, { game_key: string; creative_id: string }>,
  jobsByTitle: Map<string, { game_key: string; creative_id: string }>,
): { game_key: string; creative_id: string } {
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
      return { game_key: h.game_key, creative_id: '' };
    }
  }
  return { game_key: 'unmapped', creative_id: '' };
}

export function buildExposureToInstallFunnel(input: ExposureFunnelBuildInput): ExposureFunnelReport {
  const jobsByFeedId = new Map<string, { game_key: string; creative_id: string }>();
  const jobsByTitle = new Map<string, { game_key: string; creative_id: string }>();
  for (const j of input.publishedJobs || []) {
    if (j.published_feed_id) {
      jobsByFeedId.set(`${j.platform}::${j.published_feed_id}`, {
        game_key: j.game_key,
        creative_id: j.creative_id,
      });
    }
    const tk = normKey(j.short_title);
    if (tk.length >= 4 && !jobsByTitle.has(`${j.platform}::${tk}`)) {
      jobsByTitle.set(`${j.platform}::${tk}`, {
        game_key: j.game_key,
        creative_id: j.creative_id,
      });
    }
  }

  const accountByPlat = new Map<PublisherPlatform, ExposureFunnelBuildInput['accounts'][number]>();
  for (const acc of input.accounts || []) {
    accountByPlat.set(acc.platform, acc);
  }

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

  let totalPosts = 0;
  let totalPlays = 0;
  let totalEngagements = 0;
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

    let pPlays = 0;
    let pEng = 0;
    for (const post of posts) {
      const plays = Math.max(0, Number(post.play_count || 0));
      const eng =
        Math.max(0, Number(post.like_count || 0)) +
        Math.max(0, Number(post.comment_count || 0)) +
        Math.max(0, Number(post.forward_count || 0)) +
        Math.max(0, Number(post.fav_count || 0));
      pPlays += plays;
      pEng += eng;

      const matched = inferPostGameKey(plat, post, jobsByFeedId, jobsByTitle);
      const gene = classifyPostHookGene({
        title: post.title,
        creative_id: matched.creative_id,
        description: post.description,
      });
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

      if (matched.game_key !== 'unmapped') {
        const ge = gameExposure.get(matched.game_key) || { posts: 0, plays: 0, engagements: 0 };
        ge.posts += 1;
        ge.plays += plays;
        ge.engagements += eng;
        gameExposure.set(matched.game_key, ge);
      }
    }

    totalPosts += posts.length;
    totalPlays += pPlays;
    totalEngagements += pEng;

    const avgPlays = posts.length > 0 ? Math.round(pPlays / posts.length) : 0;
    const engRate = pPlays > 0 ? pEng / pPlays : null;
    let warning = '';
    if (isOffline) {
      warning = lastErr || '登录态过期，请扫码续期';
    } else if (plat === 'wx_channels' && pPlays >= 500) {
      warning = '自然曝光充沛，认证通过后优先挂小游戏直达卡';
    } else if (plat === 'bilibili' && posts.length >= 5 && avgPlays < 15) {
      warning = 'B站偏爱 55–60s 横屏开发实录+评论区投票';
    } else if (plat === 'douyin' && posts.length >= 5 && avgPlays < 30) {
      warning = '抖音严控同标题连发，保持 4h 错峰跨游穿插';
    }

    platformFunnel.push({
      platform: plat,
      label: meta.label,
      short_label: meta.shortLabel,
      tag_color: meta.tagColor,
      nickname: acc?.nickname || meta.defaultAccountKey,
      posts: posts.length,
      plays: pPlays,
      avg_plays: avgPlays,
      engagements: pEng,
      engagement_rate: engRate,
      online: !isOffline,
      status_warning: warning,
    });
  }

  const hookLeaderboard: ExposureFunnelHookRow[] = HOOK_GENE_ORDER.map((k) => {
    const meta = HOOK_GENE_META[k];
    const a = hookAgg.get(k)!;
    const avgPlays = a.posts > 0 ? Math.round(a.plays / a.posts) : 0;
    const engRate = a.plays > 0 ? a.engagements / a.plays : null;
    let verdict: ExposureFunnelHookRow['verdict'] = 'testing';
    let hint = '样本较少，建议跨 2–3 款高单产游戏继续赛马';
    if (a.posts >= 2 && (avgPlays >= 180 || (a.topPost && a.topPost.plays >= 300))) {
      verdict = 'winning';
      hint = '🏆 已验证爆款基因：立即复制到高单产现金牛 + 沉淀进达人领料站百倍放大';
    } else if (a.posts >= 2 && avgPlays >= 75) {
      verdict = 'rising';
      hint = '📈 表现稳健：保留主体结构，高频替换前 3 秒钩子冲击二阶流量池';
    } else if (a.posts >= 5 && avgPlays < 25) {
      verdict = 'needs_refresh';
      hint = '⚠️ 篇均偏低：停止原模板复制，切换平替借势或 60s 横屏实录重测';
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

  const pulseByGame = new Map(input.gamePulse48h.map((g) => [g.game_key, g]));
  const kitByGame = new Map(input.creatorKitCatalog.map((k) => [k.game_key, k]));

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
      let leverageLabel = '常规追踪';
      let actionNote = '维持错峰放量并观测 48h 搜一搜脉冲';

      if (rev100 >= 15 && exp.plays < 150) {
        leverageTag = 'ignite_cashcow';
        leverageLabel = '🔥 高单产缺曝光·立即点火';
        actionNote =
          kitVideos === 0
            ? `百新 ¥${rev100.toFixed(2)} 但官号仅 ${exp.plays} 播且缺 30fps 母带，立即补母带+平替图文+CPS 招募`
            : `百新 ¥${rev100.toFixed(2)} 变现强劲但官号仅 ${exp.plays} 播，优先切「玩法平替借势」五平台放量`;
      } else if (rev100 >= 12 && exp.plays >= 150) {
        leverageTag = 'scale_winner';
        leverageLabel = '🏆 赢家现金牛·达人百倍放大';
        actionNote = `官号已验 ${exp.plays.toLocaleString()} 播 + 百新 ¥${rev100.toFixed(2)}，直接推公开领料站挂 CPS 放大 50+ 达人`;
      } else if (exp.plays >= 300 && rev100 < 5) {
        leverageTag = 'fix_conversion';
        leverageLabel = '🧪 曝光旺但单产偏低·补互推/调变现';
        actionNote = `官号曝光 ${exp.plays.toLocaleString()} 播，适合做矩阵流量入口向高百新现金牛导流并调优广告位`;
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
  const topHook = hookLeaderboard.find((h) => h.posts > 0);
  if (topHook) {
    insights.push(
      `🏆 当前第一爆款基因：「${topHook.short_label}」篇均 ${topHook.avg_plays.toLocaleString()} 播（共 ${topHook.posts} 篇 · ${topHook.total_plays.toLocaleString()} 播），代表作「${topHook.top_post?.title?.slice(0, 22) || ''}」。`,
    );
  }
  const igniteList = gameOpportunityMatrix.filter((g) => g.leverage_tag === 'ignite_cashcow').slice(0, 3);
  if (igniteList.length > 0) {
    insights.push(
      `🔥 高单产急需点火现金牛：${igniteList.map((g) => `《${g.display_name}》(百新¥${g.rev_per_100_new_cny.toFixed(1)}/仅${g.official_plays}播)`).join('、')}，优先给它们排满五平台错峰与 CPS 达人任务。`,
    );
  }
  if (offlinePlatforms.length > 0) {
    insights.push(
      `⚠️ 通道保活预警：${offlinePlatforms.map((p) => `${p.label}(${p.reason.slice(0, 24)})`).join('；')}，建议立即扫码续期避免错峰队列中断。`,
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
      avg_engagement_rate: totalPlays > 0 ? totalEngagements / totalPlays : null,
      online_platforms: onlinePlatforms,
      total_platforms: PUBLISHER_PLATFORM_ORDER.length,
      offline_platforms: offlinePlatforms,
      today_new_users: input.pulseSummary.today_new_users,
      yesterday_same_hour_new_users: input.pulseSummary.yesterday_same_hour_new_users,
      yod_growth_pct: yodGrowthPct,
      wx_search_48h: wxSearch48h,
      search_per_1k_plays: totalPlays >= 200 ? (wxSearch48h / totalPlays) * 1000 : null,
    },
    hook_leaderboard: hookLeaderboard,
    platform_funnel: platformFunnel,
    game_opportunity_matrix: gameOpportunityMatrix,
    executive_insights: insights,
  };
}
