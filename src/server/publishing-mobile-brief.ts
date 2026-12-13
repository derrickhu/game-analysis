/**
 * GameOS 移动管理端（幸运呱管理小程序）专用「发行曝光与回流」只读高管驾驶舱聚合引擎
 *
 * 一次请求汇总：
 * 1. 全盘发行核心脉冲（今日实时拉新 vs 昨日同时段、区间新增/环比、实结流水、每百新客产出）
 * 2. 五平台内容曝光实况（视频号/小红书/快手/抖音/B站播放、篇均、互动率、千播搜一搜转化、Top 作品）
 * 3. 游戏回流与留存大盘（每日老客回流 vs 新增双曲线、全盘加权 D1/D3/D7、下拉复访/CPS回流/矩阵/裂变、分游戏红黑健康榜）
 * 4. 达人与微信 CPS 只读速报（无繁杂操作，一眼看有无未读回复与 30 天拉新回流）
 */

import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool, isMysqlMode } from './db';
import { getPublishingPortfolioOverview } from './publishing-db';
import { getCreatorOutreachOverview, getPublishingExposureFunnel } from './publishing-ecosystem';
import { toShanghaiDateKey } from './time';
import { getWxCpsOverview } from './wx-cps-db';

export interface MobileGameHealthInput {
  new_users: number;
  returning_users: number;
  d1_retention: number | null;
  d7_retention: number | null;
  rev_per_100_new_cny: number;
  ad_exposure_rate: number | null;
}

export function classifyMobileGameHealth(input: MobileGameHealthInput): {
  tag: string;
  tone: 'green' | 'blue' | 'amber' | 'red' | 'muted';
  note: string;
} {
  const newUsers = Number(input.new_users || 0);
  const d1 = input.d1_retention;
  const exp = input.ad_exposure_rate;
  const rev100 = Number(input.rev_per_100_new_cny || 0);

  if (newUsers < 15 && Number(input.returning_users || 0) < 15) {
    return { tag: '待冷启', tone: 'muted', note: '样本偏小，暂未形成稳定留存基线' };
  }
  if (exp !== null && exp < 0.45 && newUsers >= 30) {
    return {
      tag: '广告漏损',
      tone: 'amber',
      note: `流量主曝光率仅 ${(exp * 100).toFixed(1)}%，优先修双加载`,
    };
  }
  if (d1 !== null && d1 >= 0.2 && rev100 >= 20) {
    return { tag: '放量主力', tone: 'green', note: '留存与变现双过线，适合加速曝光' };
  }
  if (d1 !== null && d1 < 0.05 && newUsers >= 50) {
    return {
      tag: rev100 >= 12 ? '吸量·留存漏水' : '低留存预警',
      tone: 'red',
      note: `次留仅 ${(d1 * 100).toFixed(1)}%，先修首关与前3分钟`,
    };
  }
  if (rev100 >= 15) {
    return { tag: '高单产·拉留存', tone: 'blue', note: `百新产出 ¥${rev100.toFixed(1)}，拉高次留即可起飞` };
  }
  if (d1 !== null && d1 >= 0.09) {
    return { tag: '留存苗子', tone: 'green', note: `次留 ${(d1 * 100).toFixed(1)}% 领先全司，可补曝光` };
  }
  return { tag: '观察调优', tone: 'amber', note: '持续跟踪留存与广告渗透' };
}

function addDays(dateKey: string, delta: number): string {
  const ms = Date.parse(`${dateKey}T00:00:00+08:00`) + delta * 86_400_000;
  return toShanghaiDateKey(ms);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export async function getMobilePublishingBrief(rawDays = 14) {
  const days = Math.max(7, Math.min(30, Math.round(Number(rawDays) || 14)));
  const today = toShanghaiDateKey(Date.now());
  const fromDate = addDays(today, -(days - 1));
  const yesterday = addDays(today, -1);
  const d3Cutoff = addDays(today, -3);
  const d7Cutoff = addDays(today, -7);

  const [portfolio, exposure, cps, outreach] = await Promise.all([
    getPublishingPortfolioOverview({ days }),
    getPublishingExposureFunnel(days),
    getWxCpsOverview({ days: 30 }).catch(() => null),
    getCreatorOutreachOverview().catch(() => null),
  ]);

  // 1) 从 analytics_user_daily 实算每日「老客回流 vs 每日新增」双曲线 + 全司/分游精确 D1/D3/D7 留存
  const dailyUserMap = new Map<string, { dau: number; newUsers: number; returningUsers: number }>();
  const returningByGame = new Map<string, number>();
  const retByGame = new Map<
    string,
    {
      d1Cohort: number;
      d1Retained: number;
      d3Cohort: number;
      d3Retained: number;
      d7Cohort: number;
      d7Retained: number;
    }
  >();
  const adExpByGame = new Map<string, { reqSucc: number; exposure: number; income: number }>();

  let studioDistinctReturning = 0;
  let studioD1Cohort = 0;
  let studioD1Retained = 0;
  let studioD3Cohort = 0;
  let studioD3Retained = 0;
  let studioD7Cohort = 0;
  let studioD7Retained = 0;

  if (isMysqlMode()) {
    const pool = await getMysqlPool();
    const [dailyRows, retGameRows, distinctRetRows, adRows] = await Promise.all([
      pool
        .query<mysql.RowDataPacket[]>(
          `SELECT date_key,
                  COUNT(DISTINCT user_key) AS dau,
                  COUNT(DISTINCT CASE WHEN is_new_user = 1 THEN user_key END) AS new_users,
                  COUNT(DISTINCT CASE WHEN is_new_user = 0 THEN user_key END) AS returning_users
             FROM analytics_user_daily
            WHERE date_key BETWEEN ? AND ?
              AND is_active = 1
              AND platform <> 'devtools'
            GROUP BY date_key
            ORDER BY date_key ASC`,
          [fromDate, today],
        )
        .then(([r]) => r)
        .catch(() => []),
      // 以至少 14 天窗计算 D1/D3/D7 完整 Cohort（确保 D7 样本充足）
      pool
        .query<mysql.RowDataPacket[]>(
          `SELECT game_key,
                  SUM(CASE WHEN first_seen_date <= ? THEN 1 ELSE 0 END) AS d1_cohort,
                  SUM(CASE WHEN first_seen_date <= ? AND d1_hit = 1 THEN 1 ELSE 0 END) AS d1_ret,
                  SUM(CASE WHEN first_seen_date <= ? THEN 1 ELSE 0 END) AS d3_cohort,
                  SUM(CASE WHEN first_seen_date <= ? AND d3_hit = 1 THEN 1 ELSE 0 END) AS d3_ret,
                  SUM(CASE WHEN first_seen_date <= ? THEN 1 ELSE 0 END) AS d7_cohort,
                  SUM(CASE WHEN first_seen_date <= ? AND d7_hit = 1 THEN 1 ELSE 0 END) AS d7_ret
             FROM (
               SELECT game_key,
                      user_key,
                      MIN(first_seen_date) AS first_seen_date,
                      MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_hit,
                      MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 3 AND is_active = 1 THEN 1 ELSE 0 END) AS d3_hit,
                      MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 7 AND is_active = 1 THEN 1 ELSE 0 END) AS d7_hit
                 FROM analytics_user_daily
                WHERE first_seen_date BETWEEN ? AND ?
                  AND date_key BETWEEN ? AND ?
                  AND platform <> 'devtools'
                GROUP BY game_key, user_key
             ) t
            GROUP BY game_key`,
          [
            yesterday,
            yesterday,
            d3Cutoff,
            d3Cutoff,
            d7Cutoff,
            d7Cutoff,
            addDays(today, -(Math.max(days, 14) - 1)),
            yesterday,
            addDays(today, -(Math.max(days, 14) - 1)),
            today,
          ],
        )
        .then(([r]) => r)
        .catch(() => []),
      pool
        .query<mysql.RowDataPacket[]>(
          `SELECT game_key, COUNT(DISTINCT user_key) AS returning_users
             FROM analytics_user_daily
            WHERE date_key BETWEEN ? AND ?
              AND is_active = 1
              AND is_new_user = 0
              AND platform <> 'devtools'
            GROUP BY game_key`,
          [fromDate, today],
        )
        .then(([r]) => r)
        .catch(() => []),
      pool
        .query<mysql.RowDataPacket[]>(
          `SELECT game_key,
                  SUM(req_succ_count) AS req_succ,
                  SUM(exposure_count) AS exposure,
                  SUM(income_cny) AS income
             FROM wechat_publisher_ad_daily
            WHERE date_key BETWEEN ? AND ?
            GROUP BY game_key`,
          [fromDate, today],
        )
        .then(([r]) => r)
        .catch(() => []),
    ]);

    for (const r of dailyRows) {
      const dk = String(r.date_key || '');
      if (!dk) continue;
      dailyUserMap.set(dk, {
        dau: Number(r.dau || 0),
        newUsers: Number(r.new_users || 0),
        returningUsers: Number(r.returning_users || 0),
      });
    }

    for (const r of distinctRetRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const cnt = Number(r.returning_users || 0);
      returningByGame.set(gk, (returningByGame.get(gk) || 0) + cnt);
      studioDistinctReturning += cnt;
    }

    for (const r of retGameRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const prev = retByGame.get(gk) || {
        d1Cohort: 0,
        d1Retained: 0,
        d3Cohort: 0,
        d3Retained: 0,
        d7Cohort: 0,
        d7Retained: 0,
      };
      prev.d1Cohort += Number(r.d1_cohort || 0);
      prev.d1Retained += Number(r.d1_ret || 0);
      prev.d3Cohort += Number(r.d3_cohort || 0);
      prev.d3Retained += Number(r.d3_ret || 0);
      prev.d7Cohort += Number(r.d7_cohort || 0);
      prev.d7Retained += Number(r.d7_ret || 0);
      retByGame.set(gk, prev);
      studioD1Cohort += Number(r.d1_cohort || 0);
      studioD1Retained += Number(r.d1_ret || 0);
      studioD3Cohort += Number(r.d3_cohort || 0);
      studioD3Retained += Number(r.d3_ret || 0);
      studioD7Cohort += Number(r.d7_cohort || 0);
      studioD7Retained += Number(r.d7_ret || 0);
    }

    for (const r of adRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const prev = adExpByGame.get(gk) || { reqSucc: 0, exposure: 0, income: 0 };
      prev.reqSucc += Number(r.req_succ || 0);
      prev.exposure += Number(r.exposure || 0);
      prev.income += Number(r.income || 0);
      adExpByGame.set(gk, prev);
    }
  }

  // 2) 组装每日双曲线（新增 vs 老客回流活跃）
  const revByDate = new Map<string, number>();
  for (const row of portfolio.daily_series || []) {
    revByDate.set(row.date_key, Number(row.real_revenue_cny || 0));
  }
  const dailyTrend: Array<{
    date: string;
    dau: number;
    new_users: number;
    returning_users: number;
    revenue_cny: number;
  }> = [];
  for (let i = 0; i < days; i += 1) {
    const dk = addDays(fromDate, i);
    const u = dailyUserMap.get(dk) || { dau: 0, newUsers: 0, returningUsers: 0 };
    dailyTrend.push({
      date: dk,
      dau: u.dau,
      new_users: u.newUsers,
      returning_users: u.returningUsers,
      revenue_cny: round2(revByDate.get(dk) || 0),
    });
  }

  // 3) 细分来源 & 回流渠道提取
  const granular = portfolio.granular_sources || [];
  const totalGranular = granular.reduce((s, x) => s + Number(x.new_users || 0), 0) || 1;
  const pickSource = (key: string) => granular.find((g) => g.source_key === key)?.new_users || 0;

  const trafficSources = granular
    .filter((g) => Number(g.new_users || 0) > 0)
    .sort((a, b) => Number(b.new_users || 0) - Number(a.new_users || 0))
    .map((g) => ({
      key: g.source_key,
      label: g.short_label || g.label,
      full_label: g.label,
      new_users: Number(g.new_users || 0),
      share_pct: round1((Number(g.new_users || 0) / totalGranular) * 100),
      color: g.color || '#64748B',
      highlight: Boolean(g.highlight),
    }));

  // 4) 内容曝光：5 平台战况 + Top 10 实发爆款作品 + 分游戏曝光
  const totalPlatformPlays =
    (exposure.platform_funnel || []).reduce((s, p) => s + Number(p.plays || 0), 0) || 1;
  const platforms = (exposure.platform_funnel || [])
    .slice()
    .sort((a, b) => Number(b.plays || 0) - Number(a.plays || 0))
    .map((p) => ({
      platform: p.platform,
      label: p.short_label || p.label,
      full_label: p.label,
      nickname: p.nickname || '',
      posts: Number(p.posts || 0),
      plays: Number(p.plays || 0),
      avg_plays: Number(p.avg_plays || 0),
      engagements: Number(p.engagements || 0),
      engagement_rate: p.engagement_rate != null ? round4(p.engagement_rate) : null,
      play_share_pct: round1((Number(p.plays || 0) / totalPlatformPlays) * 100),
      online: Boolean(p.online),
      status_warning: p.status_warning || '',
    }));

  const topVideos = (exposure.video_leaderboard || [])
    .filter((v) => v.is_studio_game)
    .slice(0, 10)
    .map((v) => ({
      platform: v.platform,
      platform_label: v.platform_label,
      game_key: v.game_key,
      game_name: v.game_name,
      title: v.title,
      gene_label: v.gene_label,
      plays: Number(v.plays || 0),
      likes: Number(v.likes || 0),
      comments: Number(v.comments || 0),
      engagements: Number(v.engagements || 0),
      create_time: Number(v.create_time || 0),
    }));

  const gameExposureMap = new Map<
    string,
    { posts: number; plays: number; engagements: number; wx_search_48h: number }
  >();
  for (const row of exposure.game_opportunity_matrix || []) {
    gameExposureMap.set(resolveCanonicalGameKey(row.game_key), {
      posts: Number(row.official_posts || 0),
      plays: Number(row.official_plays || 0),
      engagements: Number(row.official_engagements || 0),
      wx_search_48h: Number(row.wx_search_48h || 0),
    });
  }

  // 5) CPS 30 天分游戏回流/拉新映射
  const cpsGameMap = new Map<
    string,
    { reg_new: number; backflow_new: number; rev_cny: number; sv_pct: number; fuwu_pct: number }
  >();
  for (const cg of cps?.studio_games || []) {
    const gk = resolveCanonicalGameKey(cg.game_key);
    cpsGameMap.set(gk, {
      reg_new: Number(cg.reg_new_users || 0),
      backflow_new: Number(cg.backflow_new_users || 0),
      rev_cny: round2(Number(cg.total_revenue_cny || 0)),
      sv_pct: Number(cg.scenes?.shortvideo?.reg_pct || 0),
      fuwu_pct: Number(cg.scenes?.fuwu?.reg_pct || 0),
    });
  }

  // 6) 分游戏回流与留存健康榜
  const games = (portfolio.games || [])
    .map((g) => {
      const gk = resolveCanonicalGameKey(g.game_key);
      const ret = retByGame.get(gk);
      const d1 =
        ret && ret.d1Cohort > 0
          ? round4(ret.d1Retained / ret.d1Cohort)
          : g.d1_retention_rate != null
            ? round4(g.d1_retention_rate)
            : null;
      const d3 = ret && ret.d3Cohort > 0 ? round4(ret.d3Retained / ret.d3Cohort) : null;
      const d7 = ret && ret.d7Cohort > 0 ? round4(ret.d7Retained / ret.d7Cohort) : null;
      const returningUsers = returningByGame.get(gk) ?? Math.max(0, Number(g.active_users || 0) - Number(g.new_users || 0));
      const activeUsers = Math.max(Number(g.active_users || 0), Number(g.new_users || 0));
      const returningShare = activeUsers > 0 ? round4(returningUsers / activeUsers) : 0;

      const ad = adExpByGame.get(gk);
      const adExposureRate = ad && ad.reqSucc > 0 ? round4(ad.exposure / ad.reqSucc) : null;
      const ecpm = ad && ad.exposure > 0 ? round2((ad.income / ad.exposure) * 1000) : null;
      const exp = gameExposureMap.get(gk) || { posts: 0, plays: 0, engagements: 0, wx_search_48h: 0 };
      const cg = cpsGameMap.get(gk) || { reg_new: 0, backflow_new: 0, rev_cny: 0, sv_pct: 0, fuwu_pct: 0 };

      const health = classifyMobileGameHealth({
        new_users: Number(g.new_users || 0),
        returning_users: returningUsers,
        d1_retention: d1,
        d7_retention: d7,
        rev_per_100_new_cny: Number(g.rev_per_100_new_cny || 0),
        ad_exposure_rate: adExposureRate,
      });

      return {
        game_key: gk,
        display_name: getGameDescriptor(gk)?.displayName || g.display_name || gk,
        new_users: Number(g.new_users || 0),
        active_users: activeUsers,
        returning_users: returningUsers,
        returning_share: returningShare,
        d1_retention: d1,
        d3_retention: d3,
        d7_retention: d7,
        d1_cohort: ret?.d1Cohort ?? Number(g.d1_cohort_users || 0),
        d7_cohort: ret?.d7Cohort ?? 0,
        real_revenue_cny: round2(Number(g.real_revenue_cny || 0)),
        rev_per_100_new_cny: round2(Number(g.rev_per_100_new_cny || 0)),
        ad_exposure_rate: adExposureRate,
        ecpm_cny: ecpm,
        official_posts: exp.posts,
        official_plays: exp.plays,
        wx_search_48h: exp.wx_search_48h,
        cps_reg_new_30d: cg.reg_new,
        cps_backflow_30d: cg.backflow_new,
        cps_rev_30d_cny: cg.rev_cny,
        cps_sv_pct: cg.sv_pct,
        health_tag: health.tag,
        health_tone: health.tone,
        health_note: health.note,
      };
    })
    .filter((g) => g.active_users > 0 || g.official_plays > 0 || g.real_revenue_cny > 0)
    .sort((a, b) => b.active_users - a.active_users || b.real_revenue_cny - a.real_revenue_cny);

  const summary = portfolio.summary;
  const weightedD1 =
    studioD1Cohort > 0
      ? round4(studioD1Retained / studioD1Cohort)
      : summary.weighted_d1_retention != null
        ? round4(summary.weighted_d1_retention)
        : null;
  const weightedD3 = studioD3Cohort > 0 ? round4(studioD3Retained / studioD3Cohort) : null;
  const weightedD7 = studioD7Cohort > 0 ? round4(studioD7Retained / studioD7Cohort) : null;

  const totalActive = Math.max(Number(summary.total_active_users || 0), Number(summary.total_new_users || 0));
  const returningUsersTotal =
    studioDistinctReturning > 0
      ? studioDistinctReturning
      : Math.max(0, totalActive - Number(summary.total_new_users || 0));
  const returningShareTotal = totalActive > 0 ? round4(returningUsersTotal / totalActive) : 0;

  // 7) 达人与 CPS 只读速报
  const cpsTotals = cps?.studio_totals;
  const topCpsGames = (cps?.studio_games || [])
    .filter((g) => Number(g.reg_new_users || 0) > 0 || Number(g.total_revenue_cny || 0) > 0)
    .sort((a, b) => Number(b.total_revenue_cny || 0) - Number(a.total_revenue_cny || 0) || Number(b.reg_new_users || 0) - Number(a.reg_new_users || 0))
    .slice(0, 6)
    .map((g) => ({
      game_key: resolveCanonicalGameKey(g.game_key),
      display_name: getGameDescriptor(resolveCanonicalGameKey(g.game_key))?.displayName || g.display_name,
      reg_new_30d: Number(g.reg_new_users || 0),
      backflow_30d: Number(g.backflow_new_users || 0),
      revenue_30d_cny: round2(Number(g.total_revenue_cny || 0)),
      sv_pct: Number(g.scenes?.shortvideo?.reg_pct || 0),
    }));

  const dmQuota = outreach?.dm_quota_today || {};

  return {
    ok: true as const,
    window_days: days,
    from_date: fromDate,
    to_date: today,
    generated_at: Date.now(),
    hero: {
      total_games: ALL_GAMES.length,
      today_new_users: Number(exposure.totals.today_new_users || 0),
      yesterday_same_hour_new_users: Number(exposure.totals.yesterday_same_hour_new_users || 0),
      today_yod_pct: exposure.totals.yod_growth_pct != null ? round4(exposure.totals.yod_growth_pct) : null,
      total_new_users: Number(summary.total_new_users || 0),
      prev_total_new_users: Number(summary.prev_total_new_users || 0),
      new_users_delta_pct: summary.new_users_delta_pct != null ? round4(summary.new_users_delta_pct) : null,
      avg_daily_new: round1(Number(summary.avg_daily_new || 0)),
      total_active_users: totalActive,
      returning_active_users: returningUsersTotal,
      returning_share: returningShareTotal,
      weighted_d1_retention: weightedD1,
      weighted_d3_retention: weightedD3,
      weighted_d7_retention: weightedD7,
      d1_cohort: studioD1Cohort,
      d7_cohort: studioD7Cohort,
      real_revenue_cny: round2(Number(summary.real_revenue_cny || 0)),
      wechat_revenue_cny: round2(Number(summary.wechat_revenue_cny || 0)),
      douyin_revenue_cny: round2(Number(summary.douyin_revenue_cny || 0)),
      avg_rev_per_100_new_cny: round2(Number(summary.avg_rev_per_100_new_cny || 0)),
      paid_ad_spend_cny: round2(Number(summary.paid_ad_spend_cny || 0)),
      blended_roas: summary.blended_roas != null ? round2(summary.blended_roas) : null,
    },
    content_exposure: {
      total_posts: Number(exposure.totals.total_posts || 0),
      total_plays: Number(exposure.totals.total_plays || 0),
      studio_posts: Number(exposure.totals.studio_posts || 0),
      studio_plays: Number(exposure.totals.studio_plays || 0),
      total_engagements: Number(exposure.totals.total_engagements || 0),
      avg_engagement_rate:
        exposure.totals.avg_engagement_rate != null ? round4(exposure.totals.avg_engagement_rate) : null,
      wx_search_48h: Number(exposure.totals.wx_search_48h || 0),
      search_per_1k_plays:
        exposure.totals.search_per_1k_plays != null ? round2(exposure.totals.search_per_1k_plays) : null,
      online_platforms: Number(exposure.totals.online_platforms || 0),
      total_platforms: Number(exposure.totals.total_platforms || 5),
      offline_platforms: exposure.totals.offline_platforms || [],
      platforms,
      top_videos: topVideos,
    },
    backflow: {
      daily_trend: dailyTrend,
      channels: {
        revisit_bar_users: pickSource('revisit_bar'),
        wx_search_users: pickSource('wx_search'),
        wx_game_pool_users: pickSource('wx_game_pool'),
        cps_partner_users: pickSource('cps_partner'),
        cps_backflow_30d: Number(cpsTotals?.total_backflow_new || 0),
        studio_matrix_users: pickSource('studio_matrix'),
        social_viral_users: pickSource('social_viral'),
        total_share_cnt: Number(summary.total_share_cnt || 0),
        unknown_missing_scene: pickSource('unknown_missing_scene'),
      },
      games,
    },
    traffic_sources: trafficSources,
    creator_cps_pulse: {
      cps_enabled_games: Number(cpsTotals?.enabled_games ?? summary.cps_enabled_games ?? 0),
      cps_active_games: Number(cpsTotals?.active_games ?? summary.cps_active_games ?? 0),
      cps_reg_new_30d: Number(cpsTotals?.total_reg_new ?? 0),
      cps_backflow_30d: Number(cpsTotals?.total_backflow_new ?? 0),
      cps_rev_30d_cny: round2(Number(cpsTotals?.total_rev ?? 0)),
      cps_sv_new_30d: Number(cpsTotals?.total_sv_reg_new ?? 0),
      cps_fuwu_new_30d: Number(cpsTotals?.total_fuwu_reg_new ?? 0),
      cps_partners_count: Number(cpsTotals?.total_partners ?? 0),
      real_creators_count: Number(outreach?.real_creators_count ?? 0),
      dm_sent_count: Number(outreach?.dm_sent_count ?? 0),
      dm_queued_count: Number(outreach?.dm_queued_count ?? 0),
      replied_count: Number(outreach?.replied_threads_count ?? 0),
      unread_messages_count: Number(outreach?.total_unread_messages ?? 0),
      published_creators_count: Number(outreach?.summary_by_status?.published ?? 0),
      today_dm_sent: Number(dmQuota.bilibili?.sent || 0) + Number(dmQuota.douyin?.sent || 0),
      top_cps_games: topCpsGames,
    },
  };
}
