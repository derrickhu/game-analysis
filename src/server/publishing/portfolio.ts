import type mysql from 'mysql2/promise';

import { ALL_GAMES, resolveCanonicalGameKey } from '../../shared/games';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  GRANULAR_SOURCE_META,
  GRANULAR_SOURCE_ORDER,
  STUDIO_GALAXIES,
  classifyChannelGroup,
  classifyGranularTrafficSource,
  normalizeChannelGroup,
  resolveGameGalaxy,
  resolveWechatSceneSemantic,
  type ChannelGroup,
  type GranularTrafficSourceKey,
  type MatrixCrossPromoRuleRecord,
  type PortfolioExposureVerdict,
  type PublisherPlatform,
  type PublishingGamePulse48hRow,
  type PublishingGranularSourceRow,
  type PublishingHourlyPulsePoint,
  type PublishingPortfolioActionItem,
  type PublishingPortfolioChannelRow,
  type PublishingPortfolioDailyPoint,
  type PublishingPortfolioGameRow,
  type PublishingPortfolioResponse,
  type PublishingRecentPostRow,
} from '../../shared/publishing';
import { initAttributionStorage } from '../attribution-db';
import { getMysqlPool } from '../db';
import { toShanghaiDateKey } from '../time';
import { listMatrixCrossPromoRules } from './matrix-and-decisions';
import {
  WECHAT_INCENTIVE_MULTIPLIER,
  addDays,
  cleanStr,
  dateEndTs,
  dateStartTs,
  ensurePublishingTables,
  parseJsonObject,
  round2,
  round4,
} from './schema';

function listDateKeysBetween(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  let cur = fromDate;
  for (let i = 0; i < 120 && cur <= toDate; i += 1) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

function toShanghaiHourKeyLocal(ts: number): string {
  const d = new Date(ts + 8 * 3600_000);
  return d.toISOString().slice(0, 13);
}

function inferGameKeyFromPostText(title: string, description: string): string {
  const blob = `${title} ${description}`.toLowerCase();
  for (const g of ALL_GAMES) {
    if (g.displayName && blob.includes(g.displayName.toLowerCase())) {
      return g.gameKey;
    }
  }
  if (/宋画|108将|忠义酒馆|听牌|豪赌聚义|少华/.test(blob)) return 'songjiang';
  if (/宋江|武松|高俅|扈三娘|梁山|水浒/.test(blob)) return 'biehuang';
  if (/别捞水果|水果|火锅/.test(blob)) return 'hotpot';
  if (/花花|花园|花艺/.test(blob)) return 'huahua';
  if (/扫荡菜场|菜场/.test(blob)) return 'jiancai';
  if (/灵宠|消消塔/.test(blob)) return 'petTower';
  if (/墨字|防线/.test(blob)) return 'blackrosa';
  return '';
}

function normalizeSocialPlatform(raw: unknown): PublisherPlatform {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'douyin' || s === 'kuaishou' || s === 'xiaohongshu' || s === 'bilibili') return s;
  return 'wx_channels';
}

export async function getPublishingPortfolioOverview(options?: {
  fromDate?: string;
  toDate?: string;
  days?: number;
}): Promise<PublishingPortfolioResponse> {
  await ensurePublishingTables();
  await initAttributionStorage();

  const nowMs = Date.now();
  const today = toShanghaiDateKey(nowMs);
  const yesterday = addDays(today, -1);
  const yStartTs = dateStartTs(yesterday);
  const tStartTs = dateStartTs(today);
  const tEndTs = dateEndTs(today);
  const elapsedTodayMs = Math.max(0, Math.min(86_400_000, nowMs - tStartTs));
  const ySameMomentTs = yStartTs + elapsedTodayMs;
  const currentHourCst = Number(toShanghaiHourKeyLocal(nowMs).slice(11, 13));

  const requestedDays = Math.max(1, Math.min(90, Number(options?.days) || 30));
  const toDate =
    options?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate) ? options.toDate : today;
  const fromDate =
    options?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
      ? options.fromDate
      : addDays(toDate, -(requestedDays - 1));

  const dateKeys = listDateKeysBetween(fromDate, toDate);
  const windowDays = Math.max(1, dateKeys.length);
  const prevToDate = addDays(fromDate, -1);
  const prevFromDate = addDays(prevToDate, -(windowDays - 1));
  const d1UpperDate = addDays(toDate, 1);

  const pool = await getMysqlPool();

  async function safeQuery(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    try {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
      return rows as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  }

  // 并行拉取全工作室 15 游全部核心数据源（单次汇总，含 48h 准实时脉搏）
  const [
    userGameRows,
    d1GameRows,
    prevNewRows,
    dailyUserRows,
    bizRows,
    ledgerCostRows,
    uaGroupRows,
    cpsCfgRows,
    cpsDailyRows,
    channelsAcctRows,
    channelsPendingRows,
    matrixRules,
    latestEventRows,
    latestAttrRows,
    pulseUaRows,
    pulseDailyRows,
    pulseYesterdayBizRows,
    recentSucceededJobs,
  ] = await Promise.all([
    // 1) 窗口内每款游戏新增 / 活跃 / 广告曝光 / 分享 / 估算收入
    safeQuery(
      `SELECT game_key,
              COUNT(DISTINCT CASE WHEN first_seen_date BETWEEN ? AND ? THEN user_key END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS active_users,
              SUM(CASE WHEN is_active = 1 THEN ad_show_cnt ELSE 0 END) AS ad_show_cnt,
              SUM(CASE WHEN is_active = 1 THEN IFNULL(share_cnt, 0) ELSE 0 END) AS share_cnt,
              ROUND(SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)), 4) AS est_rev_cny
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [fromDate, toDate, fromDate, toDate],
    ),
    // 2) 新客群组 D1 次留与纯新客估算变现
    safeQuery(
      `SELECT game_key,
              COUNT(*) AS cohort_users,
              SUM(d1_retained) AS d1_retained_users,
              ROUND(SUM(cohort_est_rev), 4) AS cohort_est_rev_cny
         FROM (
           SELECT game_key,
                  user_key,
                  MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained,
                  SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)) AS cohort_est_rev
             FROM analytics_user_daily
            WHERE first_seen_date BETWEEN ? AND ?
              AND date_key BETWEEN ? AND ?
            GROUP BY game_key, user_key
         ) t
        GROUP BY game_key`,
      [fromDate, toDate, fromDate, d1UpperDate],
    ),
    // 3) 上个等长周期新增（用于算环比涨跌）
    safeQuery(
      `SELECT game_key,
              COUNT(DISTINCT user_key) AS prev_new_users
         FROM analytics_user_daily
        WHERE first_seen_date BETWEEN ? AND ?
          AND date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [prevFromDate, prevToDate, prevFromDate, prevToDate],
    ),
    // 4) 全公司每日新增 & 每日活跃曲线
    safeQuery(
      `SELECT date_key,
              COUNT(DISTINCT CASE WHEN first_seen_date = date_key THEN CONCAT(game_key, '#', user_key) END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN CONCAT(game_key, '#', user_key) END) AS active_users
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY date_key
        ORDER BY date_key ASC`,
      [fromDate, toDate],
    ),
    // 5) 全公司财务真值（微信 + 抖音实结广告收入 + 付费买量消耗）
    safeQuery(
      `SELECT game_key,
              date_key,
              ROUND(SUM(IFNULL(wechat_ad_revenue_cny, 0)), 4) AS wechat_rev,
              ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 4) AS douyin_rev,
              ROUND(SUM(IFNULL(spend_cny, 0)), 4) AS paid_spend
         FROM business_daily_inputs
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key, date_key`,
      [fromDate, toDate],
    ),
    // 6) 全渠道非买量成本台账（视频号加热 / 达人费 / KOC / CPS 分成）
    safeQuery(
      `SELECT game_key, date_key, channel_group, ROUND(SUM(cost_cny), 2) AS total_cost
         FROM channel_cost_ledger
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key, date_key, channel_group`,
      [fromDate, toDate],
    ),
    // 7) 全公司新客流量来源归因聚合（严格与窗口新增口径对齐，确保右图渠道合计 === 全公司总新增）
    safeQuery(
      `SELECT ua.game_key,
              ua.channel_group,
              ua.provider,
              ua.channel,
              ua.launch_scene,
              ua.attribution_type,
              CASE WHEN ua.click_id IS NOT NULL AND ua.click_id <> '' THEN 1 ELSE 0 END AS has_click,
              CASE WHEN ua.gdt_vid IS NOT NULL AND ua.gdt_vid <> '' THEN 1 ELSE 0 END AS has_gdt,
              COUNT(DISTINCT ua.user_key) AS users
         FROM user_attribution ua
        INNER JOIN (
          SELECT DISTINCT game_key, user_key
            FROM analytics_user_daily
           WHERE first_seen_date BETWEEN ? AND ?
             AND date_key BETWEEN ? AND ?
        ) nu
           ON nu.game_key = ua.game_key AND nu.user_key = ua.user_key
        GROUP BY ua.game_key, ua.channel_group, ua.provider, ua.channel, ua.launch_scene, ua.attribution_type, has_click, has_gdt`,
      [fromDate, toDate, fromDate, toDate],
    ),
    // 8) 全游微信 CPS 开通配置
    safeQuery(`SELECT game_key, scenes_json FROM wx_cps_game_configs`),
    // 9) 全游微信 CPS 每日表现
    safeQuery(
      `SELECT game_key,
              scene,
              SUM(reg_new_users) AS reg_new_users,
              ROUND(SUM(total_revenue_cny), 4) AS total_revenue_cny,
              SUM(video_plays) AS video_plays
         FROM wx_cps_daily_metrics
        WHERE date_key BETWEEN ? AND ?
          AND scene IN ('all', 'shortvideo')
        GROUP BY game_key, scene`,
      [fromDate, toDate],
    ),
    // 10) 五平台官方账号与近期播放
    safeQuery(
      `SELECT platform, account_key, nickname, fans_count, feeds_count, session_alive, recent_posts_json
         FROM wx_channels_accounts`,
    ),
    // 11) 待老板审核的视频号成片队列
    safeQuery(
      `SELECT game_key, COUNT(1) AS pending_cnt
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video' AND status = 'pending_review'
        GROUP BY game_key`,
    ),
    // 12) 15 游矩阵互推生效规则
    listMatrixCrossPromoRules({ enabledOnly: true }).catch(() => [] as MatrixCrossPromoRuleRecord[]),
    // 13) 实时埋点最近入库时间（确认 5 分钟链路新鲜度）
    safeQuery(
      `SELECT MAX(event_ts) AS last_event_ts FROM analytics_events WHERE event_ts >= ?`,
      [yStartTs],
    ),
    // 14) 最近归因重算时间（确认 15 分钟链路新鲜度）
    safeQuery(`SELECT MAX(updated_at) AS last_attr_ts FROM user_attribution`),
    // 15) 近 48h（昨天 00:00 → 今天 23:59 CST）逐人归因流水（用于按小时脉冲、搜一搜与今日/昨日同比）
    safeQuery(
      `SELECT game_key,
              user_key,
              first_seen_ts,
              channel_group,
              provider,
              channel,
              launch_scene,
              attribution_type,
              CASE WHEN click_id IS NOT NULL AND click_id <> '' THEN 1 ELSE 0 END AS has_click,
              CASE WHEN gdt_vid IS NOT NULL AND gdt_vid <> '' THEN 1 ELSE 0 END AS has_gdt
         FROM user_attribution
        WHERE first_seen_ts BETWEEN ? AND ?`,
      [yStartTs, tEndTs],
    ),
    // 16) 今天 & 昨天全游戏活跃与当日估算收入
    safeQuery(
      `SELECT game_key,
              date_key,
              COUNT(DISTINCT CASE WHEN first_seen_date = date_key THEN user_key END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS active_users,
              ROUND(SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)), 4) AS est_rev_cny
         FROM analytics_user_daily
        WHERE date_key IN (?, ?)
        GROUP BY game_key, date_key`,
      [yesterday, today],
    ),
    // 17) 昨日（T-1）官方实结广告收入（微信 + 抖音）
    safeQuery(
      `SELECT game_key,
              ROUND(SUM(IFNULL(wechat_ad_revenue_cny, 0) + IFNULL(douyin_ad_revenue_cny, 0)), 4) AS real_rev
         FROM business_daily_inputs
        WHERE date_key = ?
        GROUP BY game_key`,
      [yesterday],
    ),
    // 18) 近 14 天已成功发布的社媒任务（用于将播放量精准映射回对应游戏）
    safeQuery(
      `SELECT platform, game_key, short_title, published_feed_id, finished_at
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND status = 'succeeded'
          AND finished_at >= ?
        ORDER BY finished_at DESC
        LIMIT 80`,
      [nowMs - 14 * 86_400_000],
    ),
  ]);

  // ── 索引映射 ────────────────────────────────────────────────────────────────
  const userByGame = new Map<
    string,
    { newUsers: number; activeUsers: number; adShowCnt: number; shareCnt: number; estRev: number }
  >();
  for (const r of userGameRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cur = userByGame.get(gk) || {
      newUsers: 0,
      activeUsers: 0,
      adShowCnt: 0,
      shareCnt: 0,
      estRev: 0,
    };
    cur.newUsers += Number(r.new_users || 0);
    cur.activeUsers += Number(r.active_users || 0);
    cur.adShowCnt += Number(r.ad_show_cnt || 0);
    cur.shareCnt += Number(r.share_cnt || 0);
    cur.estRev += Number(r.est_rev_cny || 0);
    userByGame.set(gk, cur);
  }

  const d1ByGame = new Map<string, { cohort: number; retained: number; cohortEstRev: number }>();
  for (const r of d1GameRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cur = d1ByGame.get(gk) || { cohort: 0, retained: 0, cohortEstRev: 0 };
    cur.cohort += Number(r.cohort_users || 0);
    cur.retained += Number(r.d1_retained_users || 0);
    cur.cohortEstRev += Number(r.cohort_est_rev_cny || 0);
    d1ByGame.set(gk, cur);
  }

  const prevNewByGame = new Map<string, number>();
  for (const r of prevNewRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    prevNewByGame.set(gk, (prevNewByGame.get(gk) || 0) + Number(r.prev_new_users || 0));
  }

  // 每日大盘曲线桶
  const dailyMap = new Map<string, PublishingPortfolioDailyPoint>();
  for (const dk of dateKeys) {
    dailyMap.set(dk, {
      date_key: dk,
      new_users: 0,
      active_users: 0,
      wechat_revenue_cny: 0,
      douyin_revenue_cny: 0,
      real_revenue_cny: 0,
      total_cost_cny: 0,
    });
  }
  for (const r of dailyUserRows) {
    const dk = cleanStr(r.date_key, 10);
    const pt = dailyMap.get(dk);
    if (!pt) continue;
    pt.new_users += Number(r.new_users || 0);
    pt.active_users += Number(r.active_users || 0);
  }

  // 真实收入 & 付费消耗（按游戏 + 按天）
  const bizByGame = new Map<string, { wxRev: number; dyRev: number; paidSpend: number }>();
  let studioWxRev = 0;
  let studioDyRev = 0;
  let studioPaidSpend = 0;
  for (const r of bizRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const wx = Number(r.wechat_rev || 0);
    const dy = Number(r.douyin_rev || 0);
    const sp = Number(r.paid_spend || 0);
    studioWxRev += wx;
    studioDyRev += dy;
    studioPaidSpend += sp;
    const cur = bizByGame.get(gk) || { wxRev: 0, dyRev: 0, paidSpend: 0 };
    cur.wxRev += wx;
    cur.dyRev += dy;
    cur.paidSpend += sp;
    bizByGame.set(gk, cur);

    const pt = dailyMap.get(dk);
    if (pt) {
      pt.wechat_revenue_cny = round2(pt.wechat_revenue_cny + wx);
      pt.douyin_revenue_cny = round2(pt.douyin_revenue_cny + dy);
      pt.real_revenue_cny = round2(pt.wechat_revenue_cny + pt.douyin_revenue_cny);
      pt.total_cost_cny = round2(pt.total_cost_cny + sp);
    }
  }

  // 非买量成本台账（按游戏 + 按渠道组 + 按天）
  const ledgerCostByGame = new Map<string, number>();
  const ledgerCostByChannel = new Map<ChannelGroup, number>();
  let studioLedgerCost = 0;
  for (const r of ledgerCostRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const grp = normalizeChannelGroup(r.channel_group) || 'creator_content';
    const cost = Number(r.total_cost || 0);
    studioLedgerCost += cost;
    ledgerCostByGame.set(gk, (ledgerCostByGame.get(gk) || 0) + cost);
    ledgerCostByChannel.set(grp, (ledgerCostByChannel.get(grp) || 0) + cost);
    const pt = dailyMap.get(dk);
    if (pt) pt.total_cost_cny = round2(pt.total_cost_cny + cost);
  }

  // 7 大流量来源聚合 + 10 维细分实时来源聚合（把「主动搜一搜」独立拆出）
  const channelByGame = new Map<string, Map<ChannelGroup, number>>();
  const studioChannelUsers = new Map<ChannelGroup, number>();
  for (const grp of CHANNEL_GROUP_ORDER) studioChannelUsers.set(grp, 0);

  const studioGranularUsers = new Map<GranularTrafficSourceKey, number>();
  const granularGameCounts = new Map<GranularTrafficSourceKey, Map<string, number>>();
  for (const sk of GRANULAR_SOURCE_ORDER) {
    studioGranularUsers.set(sk, 0);
    granularGameCounts.set(sk, new Map());
  }

  for (const r of uaGroupRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const attrInput = {
      channelGroup: cleanStr(r.channel_group, 32),
      provider: cleanStr(r.provider, 64),
      channel: cleanStr(r.channel, 64),
      launchScene: cleanStr(r.launch_scene, 64),
      clickId: Number(r.has_click || 0) ? '1' : '',
      gdtVid: Number(r.has_gdt || 0) ? '1' : '',
      attributionType: cleanStr(r.attribution_type, 32),
    };
    const grp = classifyChannelGroup(attrInput);
    const granularKey = classifyGranularTrafficSource(attrInput);
    const cnt = Number(r.users || 0);
    if (cnt <= 0) continue;
    studioChannelUsers.set(grp, (studioChannelUsers.get(grp) || 0) + cnt);
    studioGranularUsers.set(granularKey, (studioGranularUsers.get(granularKey) || 0) + cnt);
    const gCounts = granularGameCounts.get(granularKey)!;
    gCounts.set(gk, (gCounts.get(gk) || 0) + cnt);

    let gm = channelByGame.get(gk);
    if (!gm) {
      gm = new Map<ChannelGroup, number>();
      channelByGame.set(gk, gm);
    }
    gm.set(grp, (gm.get(grp) || 0) + cnt);
  }

  // CPS 开关与数据
  const cpsCfgByGame = new Map<string, { enabled: boolean; effectiveFrom: string; pendingTomorrow: boolean }>();
  for (const r of cpsCfgRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const parsed = parseJsonObject(r.scenes_json);
    const fuwu = parseJsonObject(parsed.fuwu);
    const sv = parseJsonObject(parsed.shortvideo);
    const oa = parseJsonObject(parsed.public_account);
    const enabled = Boolean(fuwu.open || sv.open || oa.open);
    const effCandidates = [fuwu.effective_from, sv.effective_from, oa.effective_from]
      .map((x) => cleanStr(x, 32))
      .filter(Boolean)
      .sort();
    const effectiveFrom = effCandidates[0] || '';
    const pendingTomorrow = Boolean(enabled && effectiveFrom && effectiveFrom > today);
    cpsCfgByGame.set(gk, { enabled, effectiveFrom, pendingTomorrow });
  }

  const cpsMetricsByGame = new Map<string, { newUsers: number; rev: number; svPlays: number }>();
  for (const r of cpsDailyRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const scene = cleanStr(r.scene, 24);
    const cur = cpsMetricsByGame.get(gk) || { newUsers: 0, rev: 0, svPlays: 0 };
    if (scene === 'all') {
      cur.newUsers += Number(r.reg_new_users || 0);
      cur.rev += Number(r.total_revenue_cny || 0);
    } else if (scene === 'shortvideo') {
      cur.svPlays += Number(r.video_plays || 0);
    }
    cpsMetricsByGame.set(gk, cur);
  }

  // 官方视频号账号状态与待审队列
  let officialAccountAlive = false;
  let officialFansCount = 0;
  let officialFeedsCount = 0;
  let officialVideoPlays = 0;
  for (const r of channelsAcctRows) {
    if (Number(r.session_alive || 0)) officialAccountAlive = true;
    officialFansCount += Number(r.fans_count || 0);
    officialFeedsCount += Number(r.feeds_count || 0);
    if (r.recent_posts_json) {
      try {
        const posts =
          typeof r.recent_posts_json === 'string'
            ? (JSON.parse(r.recent_posts_json) as Array<Record<string, unknown>>)
            : (r.recent_posts_json as Array<Record<string, unknown>>);
        if (Array.isArray(posts)) {
          for (const p of posts) officialVideoPlays += Number(p?.play_count || 0);
        }
      } catch {
        // ignore malformed json
      }
    }
  }

  const pendingByGame = new Map<string, number>();
  let totalPendingReviews = 0;
  for (const r of channelsPendingRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cnt = Number(r.pending_cnt || 0);
    pendingByGame.set(gk, (pendingByGame.get(gk) || 0) + cnt);
    totalPendingReviews += cnt;
  }

  // 矩阵互推规则计数
  const outboundMatrixByGame = new Map<string, number>();
  const inboundMatrixByGame = new Map<string, number>();
  for (const rule of matrixRules) {
    if (!rule.enabled) continue;
    outboundMatrixByGame.set(
      rule.source_game_key,
      (outboundMatrixByGame.get(rule.source_game_key) || 0) + 1,
    );
    inboundMatrixByGame.set(
      rule.target_game_key,
      (inboundMatrixByGame.get(rule.target_game_key) || 0) + 1,
    );
  }

  // ── 组装 15 游发行战力总表 ──────────────────────────────────────────────────
  const galaxyLabelMap = new Map(STUDIO_GALAXIES.map((g) => [g.id, g.shortLabel]));
  const games: PublishingPortfolioGameRow[] = ALL_GAMES.map((g) => {
    const gk = g.gameKey;
    const galaxy = resolveGameGalaxy(gk);
    const u = userByGame.get(gk) || { newUsers: 0, activeUsers: 0, adShowCnt: 0, shareCnt: 0, estRev: 0 };
    const d1 = d1ByGame.get(gk) || { cohort: 0, retained: 0, cohortEstRev: 0 };
    const prevNew = prevNewByGame.get(gk) || 0;
    const biz = bizByGame.get(gk) || { wxRev: 0, dyRev: 0, paidSpend: 0 };
    const extraCost = ledgerCostByGame.get(gk) || 0;
    const totalCost = round2(biz.paidSpend + extraCost);

    const realRev = round2(biz.wxRev + biz.dyRev);
    const estRev = round2(u.estRev);
    const totalRev = realRev > 0 ? realRev : estRev;
    const revSource: 'real' | 'estimated' | 'none' =
      realRev > 0 ? 'real' : estRev > 0 ? 'estimated' : 'none';

    const newUsersDeltaPct =
      prevNew >= 5 ? round4((u.newUsers - prevNew) / prevNew) : null;
    const avgDailyNew = round2(u.newUsers / windowDays);
    const d1Rate = d1.cohort >= 5 ? round4(d1.retained / d1.cohort) : null;

    // 大白话盈利效率：每 100 名新客赚多少钱（样本 >= 5 才给值，防止 1 个人拉爆误导）
    const revPer100New = u.newUsers >= 5 ? round2((totalRev / u.newUsers) * 100) : null;
    const cohortEstPer100New =
      d1.cohort >= 5 && d1.cohortEstRev > 0 ? round2((d1.cohortEstRev / d1.cohort) * 100) : null;

    const cpsCfg = cpsCfgByGame.get(gk) || { enabled: false, effectiveFrom: '', pendingTomorrow: false };
    const cpsM = cpsMetricsByGame.get(gk) || { newUsers: 0, rev: 0, svPlays: 0 };

    // 最大流量来源
    const chMap = channelByGame.get(gk);
    let dominantGroup: ChannelGroup = 'organic_other';
    let dominantCount = 0;
    let totalAttrUsers = 0;
    if (chMap && chMap.size > 0) {
      for (const [grp, cnt] of chMap.entries()) {
        totalAttrUsers += cnt;
        if (cnt > dominantCount) {
          dominantCount = cnt;
          dominantGroup = grp;
        }
      }
    }
    const dominantShare = totalAttrUsers > 0 ? round4(dominantCount / totalAttrUsers) : null;

    // 老板一眼看懂的 4 档发行动作建议
    const effRevPer100 = revPer100New ?? cohortEstPer100New;
    const realRevScaleThreshold = Math.max(15, windowDays * 0.6);
    const d1PctLabel = d1Rate !== null ? `${(d1Rate * 100).toFixed(1)}%` : '样本积攒中';

    let verdict: PortfolioExposureVerdict = 'watch';
    let verdictLabel = '⏸ 暂缓观望';
    let verdictReason = `近 ${windowDays} 天暂无新增与收入，暂不分配发行精力。`;

    if (
      ((u.newUsers >= 50 || u.activeUsers >= 120) &&
        effRevPer100 !== null &&
        effRevPer100 >= 5 &&
        realRev >= realRevScaleThreshold) ||
      (realRev >= realRevScaleThreshold * 2 && (effRevPer100 === null || effRevPer100 >= 4))
    ) {
      verdict = 'scale_now';
      verdictLabel = '优先放量';
      verdictReason = `每100名新客收入约 ¥${(effRevPer100 ?? 0).toFixed(1)}，次留 ${d1PctLabel}，实结收入 ¥${realRev.toFixed(2)}；变现效率较好，可优先安排短视频、互推与达人曝光。`;
    } else if (
      (u.newUsers >= 30 || u.activeUsers >= 80) &&
      effRevPer100 !== null &&
      effRevPer100 < 5
    ) {
      verdict = 'fix_monetization';
      verdictLabel = '先调变现';
      verdictReason = `近 ${windowDays} 天活跃 ${u.activeUsers} / 新增 ${u.newUsers}，每100名新客收入 ¥${effRevPer100.toFixed(1)}（偏低）；建议先优化广告入口，或通过互推导流至高单产游戏。`;
    } else if (
      u.newUsers > 0 ||
      u.activeUsers > 0 ||
      cpsCfg.enabled ||
      (pendingByGame.get(gk) || 0) > 0
    ) {
      verdict = 'cold_start';
      verdictLabel = '冷启测试';
      verdictReason =
        effRevPer100 !== null && effRevPer100 >= 5
          ? `近 ${windowDays} 天新增 ${u.newUsers} 人（日均 ${avgDailyNew} 人），每100新客收入约 ¥${effRevPer100.toFixed(1)}；可安排一批短视频或互推补充样本验证放量效果。`
          : `近 ${windowDays} 天新增 ${u.newUsers} 人（日均 ${avgDailyNew} 人），样本较少；先发一批短视频或配置互推观察留存与变现。`;
    }

    return {
      game_key: gk,
      display_name: g.displayName,
      galaxy,
      galaxy_label: galaxyLabelMap.get(galaxy) || '轻度休闲群',
      wechat_app_id: g.wechatAppId || '',
      new_users: u.newUsers,
      prev_new_users: prevNew,
      new_users_delta_pct: newUsersDeltaPct,
      avg_daily_new: avgDailyNew,
      active_users: u.activeUsers,
      d1_cohort_users: d1.cohort,
      d1_retained_users: d1.retained,
      d1_retention_rate: d1Rate,
      ad_show_cnt: u.adShowCnt,
      share_cnt: u.shareCnt,
      wechat_revenue_cny: round2(biz.wxRev),
      douyin_revenue_cny: round2(biz.dyRev),
      real_revenue_cny: realRev,
      estimated_revenue_cny: estRev,
      total_revenue_cny: totalRev,
      revenue_source: revSource,
      rev_per_100_new_cny: revPer100New,
      cohort_est_per_100_new_cny: cohortEstPer100New,
      total_cost_cny: totalCost,
      cps_enabled: cpsCfg.enabled,
      cps_pending_tomorrow: cpsCfg.pendingTomorrow,
      cps_effective_from: cpsCfg.effectiveFrom,
      cps_new_users: cpsM.newUsers,
      cps_revenue_cny: round2(cpsM.rev),
      cps_sv_plays: cpsM.svPlays,
      dominant_channel_group: dominantGroup,
      dominant_channel_label: CHANNEL_GROUP_META[dominantGroup]?.shortLabel || '自然/复访',
      dominant_channel_share: dominantShare,
      pending_video_reviews: pendingByGame.get(gk) || 0,
      active_outbound_matrix_rules: outboundMatrixByGame.get(gk) || 0,
      active_inbound_matrix_rules: inboundMatrixByGame.get(gk) || 0,
      exposure_verdict: verdict,
      verdict_label: verdictLabel,
      verdict_reason: verdictReason,
    };
  });

  // 默认按「发行优先级档位 → 真实收入降序 → 活跃人数降序」排序
  const verdictOrder: Record<PortfolioExposureVerdict, number> = {
    scale_now: 0,
    fix_monetization: 1,
    cold_start: 2,
    watch: 3,
  };
  games.sort((a, b) => {
    const vd = verdictOrder[a.exposure_verdict] - verdictOrder[b.exposure_verdict];
    if (vd !== 0) return vd;
    if (b.real_revenue_cny !== a.real_revenue_cny) return b.real_revenue_cny - a.real_revenue_cny;
    if (b.active_users !== a.active_users) return b.active_users - a.active_users;
    return b.new_users - a.new_users;
  });

  // ── 全公司汇总指标 ──────────────────────────────────────────────────────────
  const totalNewUsers = games.reduce((s, x) => s + x.new_users, 0);
  const prevTotalNewUsers = games.reduce((s, x) => s + x.prev_new_users, 0);
  const totalActiveUsers = games.reduce((s, x) => s + x.active_users, 0);
  const totalD1Cohort = games.reduce((s, x) => s + x.d1_cohort_users, 0);
  const totalD1Retained = games.reduce((s, x) => s + x.d1_retained_users, 0);
  const totalShareCnt = games.reduce((s, x) => s + x.share_cnt, 0);
  const totalRealRev = round2(studioWxRev + studioDyRev);
  const totalEstRev = round2(games.reduce((s, x) => s + x.estimated_revenue_cny, 0));
  const totalRev = totalRealRev > 0 ? totalRealRev : totalEstRev;
  const totalCost = round2(studioPaidSpend + studioLedgerCost);

  const cpsEnabledGames = games.filter((g) => g.cps_enabled).length;
  const cpsActiveGames = games.filter((g) => g.cps_new_users > 0 || g.cps_revenue_cny > 0).length;
  const cpsNewUsers = games.reduce((s, x) => s + x.cps_new_users, 0);
  const cpsRev = round2(games.reduce((s, x) => s + x.cps_revenue_cny, 0));
  const cpsSvPlays = games.reduce((s, x) => s + x.cps_sv_plays, 0);

  const scaleNowGames = games.filter((g) => g.exposure_verdict === 'scale_now');
  const fixMonGames = games.filter((g) => g.exposure_verdict === 'fix_monetization');
  const coldStartGames = games.filter((g) => g.exposure_verdict === 'cold_start');

  // 若归因覆盖人数小于窗口总新增，把未落入 user_attribution 的自然新增补齐到 organic_other / unknown_missing_scene，确保渠道图总数 === 全公司总新增
  let studioAttrTotal = 0;
  for (const cnt of studioChannelUsers.values()) studioAttrTotal += cnt;
  if (totalNewUsers > studioAttrTotal) {
    const gap = totalNewUsers - studioAttrTotal;
    studioChannelUsers.set('organic_other', (studioChannelUsers.get('organic_other') || 0) + gap);
    studioGranularUsers.set(
      'unknown_missing_scene',
      (studioGranularUsers.get('unknown_missing_scene') || 0) + gap,
    );
    studioAttrTotal = totalNewUsers;
  }

  const displayNameByKey = new Map(ALL_GAMES.map((g) => [g.gameKey, g.displayName]));
  const granularSources: PublishingGranularSourceRow[] = GRANULAR_SOURCE_ORDER.map((sk) => {
    const users = studioGranularUsers.get(sk) || 0;
    const meta = GRANULAR_SOURCE_META[sk];
    const gMap = granularGameCounts.get(sk) || new Map<string, number>();
    const topGames = [...gMap.entries()]
      .filter(([, c]) => c > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([gk, c]) => ({
        game_key: gk,
        display_name: displayNameByKey.get(gk) || gk,
        users: c,
      }));
    return {
      source_key: sk,
      label: meta.label,
      short_label: meta.shortLabel,
      color: meta.color,
      description: meta.description,
      highlight: meta.highlight,
      new_users: users,
      share_pct: studioAttrTotal > 0 ? round4(users / studioAttrTotal) : 0,
      top_games: topGames,
    };
  }).sort((a, b) => b.new_users - a.new_users);

  // ── 48h 准实时转化脉搏（永远锚定今天+昨天，不受 30 天时间窗稀释） ──────────────
  const hourlyMap = new Map<string, PublishingHourlyPulsePoint>();
  for (let h = 0; h < 24; h += 1) {
    const hh = String(h).padStart(2, '0');
    const hk = `${yesterday}T${hh}`;
    hourlyMap.set(hk, {
      hour_key: hk,
      label: `昨 ${hh}:00`,
      new_users: 0,
      wx_search_users: 0,
      creator_or_code_users: 0,
      cps_matrix_users: 0,
    });
  }
  for (let h = 0; h <= currentHourCst; h += 1) {
    const hh = String(h).padStart(2, '0');
    const hk = `${today}T${hh}`;
    hourlyMap.set(hk, {
      hour_key: hk,
      label: `今 ${hh}:00`,
      new_users: 0,
      wx_search_users: 0,
      creator_or_code_users: 0,
      cps_matrix_users: 0,
    });
  }

  let pulseTodayNewAttr = 0;
  let pulseYesterdaySameHourNew = 0;
  let pulseYesterdayFullNewAttr = 0;
  let pulseTodayWxSearch = 0;
  let pulseYesterdayWxSearch = 0;
  let pulseTodayCreatorCode = 0;
  let pulseYesterdayCreatorCode = 0;
  let pulseMissingScene48h = 0;
  let pulseTotalUsers48h = 0;

  interface GamePulseAcc {
    todayNew: number;
    yesterdayNew: number;
    todayActive: number;
    yesterdayActive: number;
    todayWxSearch: number;
    yesterdayWxSearch: number;
    codeOrCreator48h: number;
    cps48h: number;
    matrix48h: number;
    missingScene48h: number;
    estRevToday: number;
    realRevYesterday: number;
    sourceCounts: Map<GranularTrafficSourceKey, number>;
  }
  const gamePulseAcc = new Map<string, GamePulseAcc>();
  const ensureGamePulse = (gk: string): GamePulseAcc => {
    let acc = gamePulseAcc.get(gk);
    if (!acc) {
      acc = {
        todayNew: 0,
        yesterdayNew: 0,
        todayActive: 0,
        yesterdayActive: 0,
        todayWxSearch: 0,
        yesterdayWxSearch: 0,
        codeOrCreator48h: 0,
        cps48h: 0,
        matrix48h: 0,
        missingScene48h: 0,
        estRevToday: 0,
        realRevYesterday: 0,
        sourceCounts: new Map(),
      };
      gamePulseAcc.set(gk, acc);
    }
    return acc;
  };

  for (const r of pulseUaRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const ts = Number(r.first_seen_ts || 0);
    if (!ts) continue;
    const sceneRaw = cleanStr(r.launch_scene, 64);
    const sk = classifyGranularTrafficSource({
      channelGroup: cleanStr(r.channel_group, 32),
      provider: cleanStr(r.provider, 64),
      channel: cleanStr(r.channel, 64),
      launchScene: sceneRaw,
      clickId: Number(r.has_click || 0) ? '1' : '',
      gdtVid: Number(r.has_gdt || 0) ? '1' : '',
      attributionType: cleanStr(r.attribution_type, 32),
    });

    const isToday = ts >= tStartTs && ts <= tEndTs;
    const isYesterday = ts >= yStartTs && ts < tStartTs;
    const acc = ensureGamePulse(gk);
    acc.sourceCounts.set(sk, (acc.sourceCounts.get(sk) || 0) + 1);
    pulseTotalUsers48h += 1;
    if (!sceneRaw || sceneRaw === '0') {
      pulseMissingScene48h += 1;
      acc.missingScene48h += 1;
    }

    if (isToday) {
      pulseTodayNewAttr += 1;
      acc.todayNew += 1;
      if (sk === 'wx_search') {
        pulseTodayWxSearch += 1;
        acc.todayWxSearch += 1;
      }
      if (sk === 'creator_and_code') {
        pulseTodayCreatorCode += 1;
        acc.codeOrCreator48h += 1;
      }
    } else if (isYesterday) {
      pulseYesterdayFullNewAttr += 1;
      acc.yesterdayNew += 1;
      if (ts <= ySameMomentTs) pulseYesterdaySameHourNew += 1;
      if (sk === 'wx_search') {
        pulseYesterdayWxSearch += 1;
        acc.yesterdayWxSearch += 1;
      }
      if (sk === 'creator_and_code') {
        pulseYesterdayCreatorCode += 1;
        acc.codeOrCreator48h += 1;
      }
    }
    if (sk === 'cps_partner') acc.cps48h += 1;
    if (sk === 'studio_matrix') acc.matrix48h += 1;

    const hk = toShanghaiHourKeyLocal(ts);
    const bucket = hourlyMap.get(hk);
    if (bucket) {
      bucket.new_users += 1;
      if (sk === 'wx_search') bucket.wx_search_users += 1;
      if (sk === 'creator_and_code') bucket.creator_or_code_users += 1;
      if (sk === 'cps_partner' || sk === 'studio_matrix') bucket.cps_matrix_users += 1;
    }
  }

  let pulseTodayActive = 0;
  let pulseYesterdayActive = 0;
  let pulseTodayEstRev = 0;
  let pulseTodayNewDaily = 0;
  let pulseYesterdayNewDaily = 0;
  for (const r of pulseDailyRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const nu = Number(r.new_users || 0);
    const au = Number(r.active_users || 0);
    const est = Number(r.est_rev_cny || 0);
    const acc = ensureGamePulse(gk);
    if (dk === today) {
      pulseTodayActive += au;
      pulseTodayEstRev += est;
      pulseTodayNewDaily += nu;
      acc.todayActive += au;
      acc.estRevToday = round2(acc.estRevToday + est);
      if (nu > acc.todayNew) acc.todayNew = nu;
    } else if (dk === yesterday) {
      pulseYesterdayActive += au;
      pulseYesterdayNewDaily += nu;
      acc.yesterdayActive += au;
      if (nu > acc.yesterdayNew) acc.yesterdayNew = nu;
    }
  }

  let pulseYesterdayRealRev = 0;
  for (const r of pulseYesterdayBizRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const rev = Number(r.real_rev || 0);
    pulseYesterdayRealRev += rev;
    const acc = ensureGamePulse(gk);
    acc.realRevYesterday = round2(acc.realRevYesterday + rev);
  }

  const gamePulse48h: PublishingGamePulse48hRow[] = ALL_GAMES.map((g) => {
    const acc = gamePulseAcc.get(g.gameKey);
    if (!acc) return null;
    const total48 = acc.todayNew + acc.yesterdayNew + acc.todayActive + acc.yesterdayActive + acc.realRevYesterday;
    if (total48 <= 0) return null;
    let topSource: GranularTrafficSourceKey = 'unknown_missing_scene';
    let topCnt = -1;
    for (const [sk, c] of acc.sourceCounts.entries()) {
      if (c > topCnt) {
        topCnt = c;
        topSource = sk;
      }
    }
    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      today_new: acc.todayNew,
      yesterday_new: acc.yesterdayNew,
      today_active: acc.todayActive,
      yesterday_active: acc.yesterdayActive,
      today_wx_search: acc.todayWxSearch,
      yesterday_wx_search: acc.yesterdayWxSearch,
      code_or_creator_48h: acc.codeOrCreator48h,
      cps_48h: acc.cps48h,
      matrix_48h: acc.matrix48h,
      missing_scene_48h: acc.missingScene48h,
      top_source_label: topCnt > 0 ? GRANULAR_SOURCE_META[topSource].shortLabel : '—',
      est_rev_today_cny: round2(acc.estRevToday),
      real_rev_yesterday_cny: round2(acc.realRevYesterday),
    };
  })
    .filter((x): x is PublishingGamePulse48hRow => x !== null)
    .sort((a, b) => {
      const aScore = a.today_new * 3 + a.yesterday_new + a.today_wx_search * 2;
      const bScore = b.today_new * 3 + b.yesterday_new + b.today_wx_search * 2;
      if (bScore !== aScore) return bScore - aScore;
      return b.today_active + b.yesterday_active - (a.today_active + a.yesterday_active);
    });

  // 组装近 72h 各平台已发作品 ↔ 对应游戏 48h 搜一搜 & 新增对照
  const feedToGame = new Map<string, string>();
  const titleToGame = new Map<string, string>();
  for (const j of recentSucceededJobs) {
    const gk = resolveCanonicalGameKey(cleanStr(j.game_key, 32));
    const fid = cleanStr(j.published_feed_id, 191);
    const st = cleanStr(j.short_title, 128);
    if (fid) feedToGame.set(fid, gk);
    if (st) titleToGame.set(st, gk);
  }
  const recentPosts48h: PublishingRecentPostRow[] = [];
  const postCutoffMs = nowMs - 7 * 86_400_000;
  for (const r of channelsAcctRows) {
    const plat = normalizeSocialPlatform(r.platform);
    const nickname = cleanStr(r.nickname, 128) || cleanStr(r.account_key, 64);
    if (!r.recent_posts_json) continue;
    try {
      const posts =
        typeof r.recent_posts_json === 'string'
          ? (JSON.parse(r.recent_posts_json) as Array<Record<string, unknown>>)
          : (r.recent_posts_json as Array<Record<string, unknown>>);
      if (!Array.isArray(posts)) continue;
      for (const p of posts) {
        const ctRaw = Number(p?.create_time || 0);
        const ctMs = ctRaw > 0 && ctRaw < 1e12 ? ctRaw * 1000 : ctRaw;
        if (ctMs > 0 && ctMs < postCutoffMs) continue;
        const fid = cleanStr(p?.feed_id, 191);
        const title = cleanStr(p?.title, 160) || cleanStr(p?.description, 160).slice(0, 48);
        const desc = cleanStr(p?.description, 300);
        if (!title && !fid) continue;
        const inferredGk =
          feedToGame.get(fid) ||
          titleToGame.get(title) ||
          inferGameKeyFromPostText(title, desc);
        const gp = inferredGk ? gamePulseAcc.get(inferredGk) : undefined;
        recentPosts48h.push({
          platform: plat,
          account_nickname: nickname,
          feed_id: fid,
          title,
          create_time: ctMs,
          status_label: cleanStr(p?.status_label, 32) || '已发布',
          play_count: Number(p?.play_count || 0),
          like_count: Number(p?.like_count || 0),
          comment_count: Number(p?.comment_count || 0),
          inferred_game_key: inferredGk,
          inferred_game_name: inferredGk ? displayNameByKey.get(inferredGk) || inferredGk : '待识别',
          game_wx_search_48h: gp ? gp.todayWxSearch + gp.yesterdayWxSearch : 0,
          game_new_48h: gp ? gp.todayNew + gp.yesterdayNew : 0,
        });
      }
    } catch {
      // ignore malformed json
    }
  }
  recentPosts48h.sort((a, b) => (b.create_time || 0) - (a.create_time || 0) || b.play_count - a.play_count);

  const lastEventTsRaw = Number(latestEventRows[0]?.last_event_ts || 0);
  const lastAttrTsRaw = Number(latestAttrRows[0]?.last_attr_ts || 0);
  const realtimePulse = {
    last_event_ts: lastEventTsRaw > 0 ? lastEventTsRaw : null,
    last_attr_ts: lastAttrTsRaw > 0 ? lastAttrTsRaw : null,
    today_date: today,
    yesterday_date: yesterday,
    current_hour_cst: currentHourCst,
    today_new_users: Math.max(pulseTodayNewAttr, pulseTodayNewDaily),
    yesterday_same_hour_new_users: pulseYesterdaySameHourNew,
    yesterday_full_new_users: Math.max(pulseYesterdayFullNewAttr, pulseYesterdayNewDaily),
    today_active_users: pulseTodayActive,
    yesterday_active_users: pulseYesterdayActive,
    today_wx_search_users: pulseTodayWxSearch,
    yesterday_wx_search_users: pulseYesterdayWxSearch,
    today_creator_or_code_users: pulseTodayCreatorCode,
    yesterday_creator_or_code_users: pulseYesterdayCreatorCode,
    today_estimated_rev_cny: round2(pulseTodayEstRev),
    yesterday_real_rev_cny: round2(pulseYesterdayRealRev),
    missing_scene_users_48h: pulseMissingScene48h,
    total_users_48h: pulseTotalUsers48h,
    scene_coverage_48h:
      pulseTotalUsers48h > 0
        ? round4((pulseTotalUsers48h - pulseMissingScene48h) / pulseTotalUsers48h)
        : null,
    hourly_series: [...hourlyMap.values()],
    game_pulse_48h: gamePulse48h,
    recent_posts_48h: recentPosts48h.slice(0, 20),
  };

  const channelBreakdown: PublishingPortfolioChannelRow[] = CHANNEL_GROUP_ORDER.map((grp) => {
    const users = studioChannelUsers.get(grp) || 0;
    const extra = ledgerCostByChannel.get(grp) || 0;
    const cost = round2(grp === 'paid_ua' ? studioPaidSpend + extra : extra);
    const meta = CHANNEL_GROUP_META[grp];
    return {
      channel_group: grp,
      label: meta.label,
      short_label: meta.shortLabel,
      color: meta.color,
      new_users: users,
      share_pct: studioAttrTotal > 0 ? round4(users / studioAttrTotal) : 0,
      cost_cny: cost,
    };
  }).sort((a, b) => b.new_users - a.new_users);

  // ── 动态生成大白话全盘体检 + 今日 3 个核心获曝光动作 ─────────────────────────
  const avgDailyNew = round2(totalNewUsers / windowDays);
  const avgRevPer100New = totalNewUsers >= 10 ? round2((totalRev / totalNewUsers) * 100) : null;
  const topScaleNames = scaleNowGames
    .slice(0, 3)
    .map((g) => `《${g.display_name}》`)
    .join('、');
  const topFixNames = fixMonGames
    .slice(0, 3)
    .map((g) => `《${g.display_name}》`)
    .join('、');

  const headline = {
    type: (scaleNowGames.length > 0 ? 'info' : 'warning') as 'success' | 'info' | 'warning',
    title: `全公司近 ${windowDays} 天共新增 ${totalNewUsers.toLocaleString()} 人（日均 ${avgDailyNew} 人）、活跃底盘 ${totalActiveUsers.toLocaleString()} 人，实结收入 ¥${totalRealRev.toFixed(2)}`,
    detail:
      scaleNowGames.length > 0
        ? `当前有 ${scaleNowGames.length} 款「🔥主力放大」游戏（${topScaleNames}），全公司平均每100名新客赚 ${avgRevPer100New !== null ? `¥${avgRevPer100New.toFixed(1)}` : '统计中'}；${
            cpsSvPlays + officialVideoPlays < 500
              ? '最大增长瓶颈是外部短视频内容曝光几乎为 0，优先围绕这几款高赚钱游戏把免费曝光打起来！'
              : `官号与达人短视频累计曝光 ${(officialVideoPlays + cpsSvPlays).toLocaleString()} 次，持续扩充赢家素材与矩阵互导。`
          }`
        : `当前各游主要靠微信自然搜索进人，尚未跑出高转化爆款曝光；建议选出赚钱效率最高的 2~3 款集中测试免费短视频与老客矩阵互导。`,
  };

  const executiveActions: PublishingPortfolioActionItem[] = [];

  if (scaleNowGames.length > 0) {
    const top1 = scaleNowGames[0];
    executiveActions.push({
      level: 'success',
      tag: '第 1 步 · 集中火力',
      title: `把 80% 免费曝光集中打给 ${topScaleNames}`,
      detail: `这 ${Math.min(3, scaleNowGames.length)} 款游戏盈利效率排全公司前列（头名《${top1.display_name}》实结 ¥${top1.real_revenue_cny.toFixed(2)}，每100名新客约赚 ¥${(top1.rev_per_100_new_cny ?? 0).toFixed(1)}），优先把短视频、达人和老客互推都导向它们。`,
      target_game_key: top1.game_key,
      target_tab: 'official_studio',
    });
  }

  if (totalActiveUsers >= 500 && matrixRules.length < 5) {
    const topPoolGames = [...games]
      .sort((a, b) => b.active_users - a.active_users)
      .slice(0, 3)
      .map((g) => `《${g.display_name}》(${g.active_users}人)`)
      .join('、');
    executiveActions.push({
      level: 'warning',
      tag: '第 2 步 · 零成本内循环',
      title: `盘活 ${totalActiveUsers.toLocaleString()} 名自有老客池（当前仅开 ${matrixRules.length} 条矩阵互推）`,
      detail: `手里最大的免费曝光位就在 ${topPoolGames} 里！把高活跃但变现偏低的老游戏结算页/大厅浮窗挂上「🔥主力放大」游戏，0 元把老玩家循环导进高变现新作。`,
      target_game_key: scaleNowGames[0]?.game_key || 'biehuang',
      target_tab: 'matrix_evolution',
    });
  }

  if (cpsSvPlays === 0 || totalPendingReviews > 0) {
    const pendingGame = games.find((g) => g.pending_video_reviews > 0)?.game_key || scaleNowGames[0]?.game_key || 'biehuang';
    executiveActions.push({
      level: 'warning',
      tag: '第 3 步 · 打通内容曝光',
      title:
        totalPendingReviews > 0
          ? `视频号待审成片 ${totalPendingReviews} 条，且 CPS 短视频达人播放仍为 0`
          : `CPS 短视频达人播放为 0（现有 ${cpsNewUsers} 新增全靠服务商自然收录）`,
      detail: `只靠微信 CPS 后台被动躺等起不了量；必须「一鱼五吃」（同一条实机爽点视频同步发视频号/抖音/快手/小红书/B站），并主动找 30~50 个中小游戏博主发 AI 脚本，把 CPS 分佣变成达人真金白银的动力。`,
      target_game_key: pendingGame,
      target_tab: totalPendingReviews > 0 ? 'official_studio' : 'cps_hub',
    });
  }

  if (fixMonGames.length > 0 && executiveActions.length < 3) {
    executiveActions.push({
      level: 'info',
      tag: '止损提醒',
      title: `${topFixNames} 暂不追加外部曝光，先修广告变现`,
      detail: `这 ${fixMonGames.length} 款游戏有一定玩家盘子，但每100名新客赚得偏少；先排查激励视频触发点，或把它们的流量通过矩阵浮窗导给高变现兄弟游戏。`,
      target_game_key: fixMonGames[0].game_key,
      target_tab: 'traffic_ledger',
    });
  }

  return {
    ok: true,
    from_date: fromDate,
    to_date: toDate,
    window_days: windowDays,
    generated_at: Date.now(),
    summary: {
      total_games: ALL_GAMES.length,
      active_games: games.filter((g) => g.active_users > 0 || g.new_users > 0).length,
      total_new_users: totalNewUsers,
      prev_total_new_users: prevTotalNewUsers,
      new_users_delta_pct:
        prevTotalNewUsers >= 10 ? round4((totalNewUsers - prevTotalNewUsers) / prevTotalNewUsers) : null,
      avg_daily_new: avgDailyNew,
      total_active_users: totalActiveUsers,
      weighted_d1_retention: totalD1Cohort >= 10 ? round4(totalD1Retained / totalD1Cohort) : null,
      total_share_cnt: totalShareCnt,
      wechat_revenue_cny: round2(studioWxRev),
      douyin_revenue_cny: round2(studioDyRev),
      real_revenue_cny: totalRealRev,
      estimated_revenue_cny: totalEstRev,
      total_revenue_cny: totalRev,
      avg_rev_per_100_new_cny: avgRevPer100New,
      total_cost_cny: totalCost,
      paid_ad_spend_cny: round2(studioPaidSpend),
      ledger_cost_cny: round2(studioLedgerCost),
      blended_roas: totalCost > 0 ? round4(totalRev / totalCost) : null,
      blended_roas_with_incentive:
        totalCost > 0 ? round4((totalRev * WECHAT_INCENTIVE_MULTIPLIER) / totalCost) : null,
      cps_enabled_games: cpsEnabledGames,
      cps_active_games: cpsActiveGames,
      cps_new_users: cpsNewUsers,
      cps_revenue_cny: cpsRev,
      cps_sv_plays: cpsSvPlays,
      official_account_alive: officialAccountAlive,
      official_fans_count: officialFansCount,
      official_feeds_count: officialFeedsCount,
      official_video_plays: officialVideoPlays,
      pending_video_reviews: totalPendingReviews,
      active_matrix_rules: matrixRules.length,
      scale_now_count: scaleNowGames.length,
      fix_monetization_count: fixMonGames.length,
      cold_start_count: coldStartGames.length,
    },
    headline,
    executive_actions: executiveActions,
    daily_series: dateKeys.map((dk) => dailyMap.get(dk)!),
    channel_breakdown: channelBreakdown,
    granular_sources: granularSources,
    realtime_pulse: realtimePulse,
    games,
  };
}
