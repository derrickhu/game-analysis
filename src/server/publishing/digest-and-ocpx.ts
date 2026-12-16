import type mysql from 'mysql2/promise';

import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  GRANULAR_SOURCE_META,
  GRANULAR_SOURCE_ORDER,
  classifyChannelGroup,
  classifyGranularTrafficSource,
  normalizeChannelGroup,
  resolveWechatSceneSemantic,
  type ChannelGroup,
  type GranularTrafficSourceKey,
  type OcpxGateCheckItem,
  type OcpxGateReport,
  type PromoCreativeRecord,
  type PublishingChannelGroupRow,
  type PublishingCodeBackfillRow,
  type PublishingCreativeRankRow,
  type PublishingDigestResponse,
  type PublishingGranularSourceRow,
} from '../../shared/publishing';
import { initAttributionStorage } from '../attribution-db';
import { getMysqlPool } from '../db';
import { toShanghaiDateKey } from '../time';
import { listGiftCodeMaps, listPromoCreatives } from './assets-and-costs';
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

export async function getOcpxGateStatus(gameKey: string, windowDays = 7): Promise<OcpxGateReport> {
  const canonical = resolveCanonicalGameKey(gameKey);
  const days = Math.max(1, Math.min(30, Number(windowDays) || 7));
  const toDate = toShanghaiDateKey(Date.now());
  const fromDate = addDays(toDate, -(days - 1));
  const pool = await getMysqlPool();

  const liveGames = new Set(
    String(process.env.TENCENT_ADS_LIVE_POSTBACK_GAMES || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(resolveCanonicalGameKey),
  );
  const mode: 'dry_run' | 'live' = liveGames.has(canonical) ? 'live' : 'dry_run';

  // Gate 1: 付费触点 click_id/gdt_vid + openid (user_id) 覆盖率 >= 90%
  let paidTouches = 0;
  let validClickAndOpenid = 0;
  try {
    const [touchRows] = await pool.query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN (click_id <> '' OR gdt_vid <> '') AND user_id <> '' THEN 1 ELSE 0 END) AS ok_cnt
         FROM attribution_touchpoints
        WHERE game_key = ?
          AND event_ts BETWEEN ? AND ?
          AND (channel_group = 'paid_ua' OR provider IN ('tencent_ads', 'ocean', 'gdt') OR click_id <> '' OR gdt_vid <> '')`,
      [canonical, dateStartTs(fromDate), dateEndTs(toDate)],
    );
    const r = (touchRows as Array<Record<string, unknown>>)[0] || {};
    paidTouches = Number(r.total || 0);
    validClickAndOpenid = Number(r.ok_cnt || 0);
  } catch {
    // attribution_touchpoints may not exist yet
  }
  const clickCoverage = paidTouches > 0 ? round4(validClickAndOpenid / paidTouches) : null;
  const gate1Pass = clickCoverage !== null && paidTouches >= 10 && clickCoverage >= 0.9;

  // Gate 2: 首关通关率 >= 75%（优先读永久 fact_level_progress_daily）
  let l1Starts = 0;
  let l1Clears = 0;
  try {
    const [lvlRows] = await pool.query(
      `SELECT SUM(start_cnt) AS starts, SUM(clear_cnt) AS clears
         FROM fact_level_progress_daily
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
          AND level_id IN ('1', 'L1', 'level_1', 'stage_1', '01')`,
      [canonical, fromDate, toDate],
    );
    const r = (lvlRows as Array<Record<string, unknown>>)[0] || {};
    l1Starts = Number(r.starts || 0);
    l1Clears = Number(r.clears || 0);
  } catch {
    // ignore
  }
  const l1Rate = l1Starts > 0 ? round4(Math.min(1, l1Clears / l1Starts)) : null;
  const gate2Pass = l1Rate !== null && l1Starts >= 20 && l1Rate >= 0.75;

  // Gate 3: 流量主广告曝光率 >= 85%
  let adReqs = 0;
  let adExps = 0;
  try {
    const [pubRows] = await pool.query(
      `SELECT SUM(req_succ_count) AS reqs, SUM(exposure_count) AS exps
         FROM wechat_publisher_ad_daily
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?`,
      [canonical, fromDate, toDate],
    );
    const r = (pubRows as Array<Record<string, unknown>>)[0] || {};
    adReqs = Number(r.reqs || 0);
    adExps = Number(r.exps || 0);
  } catch {
    // ignore
  }
  const expRate = adReqs > 0 ? round4(adExps / adReqs) : null;
  const gate3Pass = expRate !== null && adReqs >= 50 && expRate >= 0.85;

  const checks: OcpxGateCheckItem[] = [
    {
      key: 'click_id_coverage',
      label: '买量 click_id / gdt_vid + OpenID 覆盖率',
      threshold_label: '≥ 90%（样本 ≥ 10）',
      actual_value: clickCoverage,
      sample_size: paidTouches,
      passed: gate1Pass,
      detail:
        paidTouches === 0
          ? '近窗暂无付费买量点击触点（尚未开始买量测试或未带 gdt_vid）'
          : `${validClickAndOpenid}/${paidTouches} 条付费触点同时具备 click_id/gdt_vid 与 openid`,
    },
    {
      key: 'level1_clear_rate',
      label: '首关通关率（防漏水产品买量）',
      threshold_label: '≥ 75%（样本 ≥ 20）',
      actual_value: l1Rate,
      sample_size: l1Starts,
      passed: gate2Pass,
      detail:
        l1Starts === 0
          ? 'fact_level_progress_daily 近窗暂无第 1 关样本（请确认已上报 level_start/level_clear）'
          : `首关通关 ${l1Clears} / 开局 ${l1Starts}`,
    },
    {
      key: 'ad_exposure_rate',
      label: '流量主广告曝光率（防双加载浪费）',
      threshold_label: '≥ 85%（请求 ≥ 50）',
      actual_value: expRate,
      sample_size: adReqs,
      passed: gate3Pass,
      detail:
        adReqs === 0
          ? 'wechat_publisher_ad_daily 近窗暂无流量主拉取记录'
          : `曝光 ${adExps.toLocaleString()} / 拉取成功 ${adReqs.toLocaleString()}`,
    },
  ];

  return {
    game_key: canonical,
    window_days: days,
    mode,
    ready_for_live: checks.every((c) => c.passed),
    checks,
  };
}

// ============================================================================
// 5. 全渠道发行经分总账（GET /api/publishing/digest）
// ============================================================================

export async function getPublishingDigest(options: {
  gameKey: string;
  fromDate?: string;
  toDate?: string;
  days?: number;
}): Promise<PublishingDigestResponse> {
  const canonical = resolveCanonicalGameKey(options.gameKey);
  await ensurePublishingTables();
  await initAttributionStorage();

  const today = toShanghaiDateKey(Date.now());
  const days = Math.max(1, Math.min(90, Number(options.days) || 7));
  const toDate = options.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate) ? options.toDate : today;
  const fromDate =
    options.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
      ? options.fromDate
      : addDays(toDate, -(days - 1));

  const pool = await getMysqlPool();
  const cohortStartTs = dateStartTs(fromDate);
  const cohortEndTs = dateEndTs(toDate);

  // 1) 并行拉取：归因新客、财务真值、渠道成本总账、创意库、口令码库、oCPX 门禁
  const [
    [uaCohortRows],
    [bizRows],
    [costRows],
    creatives,
    giftCodes,
    ocpxGate,
  ] = await Promise.all([
    pool.query(
      `SELECT ua.user_key,
              ua.first_seen_ts,
              ua.attribution_type,
              ua.match_type,
              ua.provider,
              ua.channel_group,
              ua.channel,
              ua.campaign_id,
              ua.creative_id,
              ua.click_id,
              ua.gdt_vid,
              ua.launch_scene,
              ua.raw_json,
              DATE_FORMAT(FROM_UNIXTIME(ua.first_seen_ts / 1000), '%Y-%m-%d') AS first_date
         FROM user_attribution ua
        WHERE ua.game_key = ?
          AND ua.first_seen_ts BETWEEN ? AND ?`,
      [canonical, cohortStartTs, cohortEndTs],
    ),
    pool.query(
      `SELECT ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_rev,
              ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_rev,
              ROUND(SUM(spend_cny), 2) AS paid_spend
         FROM business_daily_inputs
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?`,
      [canonical, fromDate, toDate],
    ),
    pool.query(
      `SELECT channel_group, creative_id, ROUND(SUM(cost_cny), 2) AS total_cost
         FROM channel_cost_ledger
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
        GROUP BY channel_group, creative_id`,
      [canonical, fromDate, toDate],
    ),
    listPromoCreatives({ gameKey: canonical, limit: 300 }),
    listGiftCodeMaps({ gameKey: canonical }),
    getOcpxGateStatus(canonical, Math.min(14, days)),
  ]);

  // 2) 拉取新客在窗口及次日（D1）的表现（analytics_user_daily）
  const d1UpperDate = addDays(toDate, 1);
  const [dailyRows] = await pool.query(
    `SELECT user_key,
            first_seen_date,
            SUM(ad_show_cnt) AS ad_show_cnt,
            ROUND(SUM(ad_revenue_estimated_cny), 4) AS est_ad_rev,
            ROUND(SUM(IFNULL(iap_revenue_cny, 0)), 4) AS iap_rev,
            MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained
       FROM analytics_user_daily
      WHERE game_key = ?
        AND first_seen_date BETWEEN ? AND ?
        AND date_key BETWEEN ? AND ?
      GROUP BY user_key, first_seen_date`,
    [canonical, fromDate, toDate, fromDate, d1UpperDate],
  );

  const perfByUser = new Map<
    string,
    { firstDate: string; adShow: number; estRev: number; d1: number }
  >();
  for (const r of dailyRows as Array<Record<string, unknown>>) {
    const uk = cleanStr(r.user_key, 191);
    if (!uk) continue;
    perfByUser.set(uk, {
      firstDate: cleanStr(r.first_seen_date, 10),
      adShow: Number(r.ad_show_cnt || 0),
      estRev: Number(r.est_ad_rev || 0) + Number(r.iap_rev || 0),
      d1: Number(r.d1_retained || 0),
    });
  }

  // 若 user_attribution 暂无记录（例如刚接入 SDK 尚未跑归因批处理），优雅回退到 analytics_user_daily 新客
  interface CohortUser {
    userKey: string;
    channelGroup: ChannelGroup;
    channel: string;
    creativeId: string;
    attributionType: string;
    backfillCode: string;
    adShow: number;
    estRev: number;
    d1: number;
  }

  let dataSource: 'user_attribution' | 'analytics_fallback' = 'user_attribution';
  const cohortUsers: CohortUser[] = [];
  const uaList = uaCohortRows as Array<Record<string, unknown>>;

  if (uaList.length > 0) {
    for (const r of uaList) {
      const uk = cleanStr(r.user_key, 191);
      const raw = parseJsonObject(r.raw_json);
      const launchScene = cleanStr(r.launch_scene, 64);
      const sceneSem = resolveWechatSceneSemantic(launchScene);
      const group = classifyChannelGroup({
        channelGroup: cleanStr(r.channel_group, 32) || cleanStr(raw.channel_group, 32),
        provider: cleanStr(r.provider, 64),
        channel: cleanStr(r.channel, 64),
        launchScene,
        clickId: cleanStr(r.click_id, 191),
        gdtVid: cleanStr(r.gdt_vid, 191),
        fromGame: cleanStr(raw.from_game, 64),
        cpsId: cleanStr(raw.cps_id, 64),
        creatorId: cleanStr(raw.creator_id || raw.backfill_creator_id, 64),
        inviterId: cleanStr(raw.inviter_id, 128),
        attributionType: cleanStr(r.attribution_type, 32),
      });
      const perf = perfByUser.get(uk) || { firstDate: cleanStr(r.first_date, 10), adShow: 0, estRev: 0, d1: 0 };
      cohortUsers.push({
        userKey: uk,
        channelGroup: group,
        channel: cleanStr(r.channel, 64) || sceneSem?.channel || 'organic',
        creativeId: cleanStr(r.creative_id, 128),
        attributionType: cleanStr(r.attribution_type, 32) || 'organic',
        backfillCode: cleanStr(raw.backfill_gift_code, 32).toUpperCase(),
        adShow: perf.adShow,
        estRev: perf.estRev,
        d1: perf.d1,
      });
    }
  } else {
    dataSource = 'analytics_fallback';
    for (const [uk, perf] of perfByUser.entries()) {
      cohortUsers.push({
        userKey: uk,
        channelGroup: 'organic_other',
        channel: 'organic',
        creativeId: '',
        attributionType: 'organic',
        backfillCode: '',
        adShow: perf.adShow,
        estRev: perf.estRev,
        d1: perf.d1,
      });
    }
  }

  // 3) 汇总财务真值与成本总账
  const biz = (bizRows as Array<Record<string, unknown>>)[0] || {};
  const realPublisherRev = round2(Number(biz.wechat_rev || 0) + Number(biz.douyin_rev || 0));
  const paidAdSpend = round2(Number(biz.paid_spend || 0));

  const ledgerCostByGroup = new Map<ChannelGroup, number>();
  const ledgerCostByCreative = new Map<string, number>();
  let ledgerTotalCost = 0;

  for (const r of costRows as Array<Record<string, unknown>>) {
    const grp = normalizeChannelGroup(r.channel_group) || 'creator_content';
    const cost = Number(r.total_cost || 0);
    ledgerTotalCost += cost;
    ledgerCostByGroup.set(grp, (ledgerCostByGroup.get(grp) || 0) + cost);
    const cid = cleanStr(r.creative_id, 128);
    if (cid) {
      ledgerCostByCreative.set(cid, (ledgerCostByCreative.get(cid) || 0) + cost);
    }
  }

  // 4) 按 7 大渠道组聚合
  const groupAcc = new Map<
    ChannelGroup,
    { users: number; d1: number; adShow: number; estRev: number }
  >();
  for (const grp of CHANNEL_GROUP_ORDER) {
    groupAcc.set(grp, { users: 0, d1: 0, adShow: 0, estRev: 0 });
  }

  const creativeAcc = new Map<
    string,
    { channelGroup: ChannelGroup; users: number; d1: number; adShow: number; estRev: number }
  >();
  const backfillAcc = new Map<
    string,
    { users: number; d1: number; estRev: number }
  >();

  let knownChannelUsers = 0;
  let codeBackfillUsers = 0;
  let organicUsers = 0;
  let estimatedCohortRev = 0;

  for (const u of cohortUsers) {
    const ga = groupAcc.get(u.channelGroup)!;
    ga.users += 1;
    ga.d1 += u.d1;
    ga.adShow += u.adShow;
    ga.estRev += u.estRev;
    estimatedCohortRev += u.estRev;

    if (u.attributionType === 'code_backfill' || u.backfillCode) {
      codeBackfillUsers += 1;
      if (u.backfillCode) {
        const ba = backfillAcc.get(u.backfillCode) || { users: 0, d1: 0, estRev: 0 };
        ba.users += 1;
        ba.d1 += u.d1;
        ba.estRev += u.estRev;
        backfillAcc.set(u.backfillCode, ba);
      }
    }
    if (u.channelGroup === 'organic_other') {
      organicUsers += 1;
    } else {
      knownChannelUsers += 1;
    }

    if (u.creativeId) {
      const ca = creativeAcc.get(u.creativeId) || {
        channelGroup: u.channelGroup,
        users: 0,
        d1: 0,
        adShow: 0,
        estRev: 0,
      };
      ca.users += 1;
      ca.d1 += u.d1;
      ca.adShow += u.adShow;
      ca.estRev += u.estRev;
      creativeAcc.set(u.creativeId, ca);
    }
  }

  const channelGroups: PublishingChannelGroupRow[] = CHANNEL_GROUP_ORDER.map((grp) => {
    const acc = groupAcc.get(grp)!;
    const extraLedger = ledgerCostByGroup.get(grp) || 0;
    const cost = round2(grp === 'paid_ua' ? paidAdSpend + extraLedger : extraLedger);
    const rev = round2(acc.estRev);
    const cpi = acc.users > 0 && cost > 0 ? round2(cost / acc.users) : null;
    const d1Rate = acc.users > 0 ? round4(acc.d1 / acc.users) : null;
    const avgAd = acc.users > 0 ? round2(acc.adShow / acc.users) : null;
    const avgLtv = acc.users > 0 ? round2(acc.estRev / acc.users) : null;
    const roas = cost > 0 ? round4(rev / cost) : null;
    const roasInc = cost > 0 ? round4((rev * WECHAT_INCENTIVE_MULTIPLIER) / cost) : null;

    return {
      channel_group: grp,
      label: CHANNEL_GROUP_META[grp].label,
      new_users: acc.users,
      cost_cny: cost,
      cpi_cny: cpi,
      d1_retained_users: acc.d1,
      d1_retention_rate: d1Rate,
      ad_show_cnt: acc.adShow,
      avg_ad_show_per_user: avgAd,
      revenue_estimated_cny: rev,
      avg_ltv_estimated_cny: avgLtv,
      estimated_roas: roas,
      estimated_roas_with_incentive: roasInc,
    };
  });

  // 5) 创意基因排行榜（合并 promo_creatives 登记表 + 实际归因到的 creative_id）
  const creativeMetaMap = new Map<string, PromoCreativeRecord>();
  for (const c of creatives) creativeMetaMap.set(c.creative_id, c);
  const allCreativeIds = new Set<string>([
    ...Array.from(creativeAcc.keys()),
    ...Array.from(creativeMetaMap.keys()),
  ]);

  const creativeRankings: PublishingCreativeRankRow[] = Array.from(allCreativeIds)
    .map((cid) => {
      const meta = creativeMetaMap.get(cid);
      const acc = creativeAcc.get(cid) || {
        channelGroup: meta?.channel_group || 'paid_ua',
        users: 0,
        d1: 0,
        adShow: 0,
        estRev: 0,
      };
      const cost = round2(ledgerCostByCreative.get(cid) || 0);
      return {
        creative_id: cid,
        title: meta?.title || cid,
        channel_group: meta?.channel_group || acc.channelGroup,
        hook_type: meta?.hook_type || 'untagged',
        format: meta?.format || 'video_9x16',
        visual_style: meta?.visual_style || '',
        status: meta?.status || 'fresh',
        new_users: acc.users,
        cost_cny: cost,
        cpi_cny: acc.users > 0 && cost > 0 ? round2(cost / acc.users) : null,
        d1_retention_rate: acc.users > 0 ? round4(acc.d1 / acc.users) : null,
        avg_ad_show_per_user: acc.users > 0 ? round2(acc.adShow / acc.users) : null,
        avg_ltv_estimated_cny: acc.users > 0 ? round2(acc.estRev / acc.users) : null,
        estimated_roas: cost > 0 ? round4(acc.estRev / cost) : null,
      };
    })
    .sort((a, b) => b.new_users - a.new_users || b.cost_cny - a.cost_cny);

  // 6) 口令码反向染色排行
  const codeBackfills: PublishingCodeBackfillRow[] = giftCodes
    .map((gc) => {
      const acc = backfillAcc.get(gc.gift_code) || { users: 0, d1: 0, estRev: 0 };
      const cpi = acc.users > 0 && gc.cost_cny > 0 ? round2(gc.cost_cny / acc.users) : null;
      return {
        code: gc.gift_code,
        gift_code: gc.gift_code,
        provider: gc.provider,
        channel_group: gc.channel_group,
        channel: gc.channel,
        campaign_id: gc.campaign_id,
        creator_id: gc.creator_id,
        creative_id: gc.creative_id,
        cost_cny: gc.cost_cny,
        users: acc.users,
        backfilled_users: acc.users,
        cpi_cny: cpi,
        d1_retention_rate: acc.users > 0 ? round4(acc.d1 / acc.users) : null,
        avg_ltv_estimated_cny: acc.users > 0 ? round2(acc.estRev / acc.users) : null,
      };
    })
    .sort((a, b) => b.users - a.users || b.cost_cny - a.cost_cny);

  const totalCost = round2(paidAdSpend + ledgerTotalCost);
  const totalNewUsers = cohortUsers.length;
  const totalRevenue = realPublisherRev > 0 ? realPublisherRev : round2(estimatedCohortRev);
  const blendedCpi = totalNewUsers > 0 && totalCost > 0 ? round2(totalCost / totalNewUsers) : null;
  const blendedRoas = totalCost > 0 ? round4(totalRevenue / totalCost) : null;
  const blendedRoasInc =
    totalCost > 0 ? round4((totalRevenue * WECHAT_INCENTIVE_MULTIPLIER) / totalCost) : null;

  return {
    ok: true,
    game_key: canonical,
    from_date: fromDate,
    to_date: toDate,
    meta: {
      generated_at: Date.now(),
      data_source: dataSource,
      wechat_incentive_multiplier: WECHAT_INCENTIVE_MULTIPLIER,
    },
    summary: {
      total_new_users: totalNewUsers,
      known_channel_users: knownChannelUsers,
      code_backfill_users: codeBackfillUsers,
      organic_users: organicUsers,
      total_cost_cny: totalCost,
      paid_ad_spend_cny: paidAdSpend,
      ledger_cost_cny: round2(ledgerTotalCost),
      blended_cpi_cny: blendedCpi,
      total_revenue_cny: totalRevenue,
      real_publisher_revenue_cny: realPublisherRev,
      estimated_cohort_revenue_cny: round2(estimatedCohortRev),
      blended_roas: blendedRoas,
      blended_roas_with_incentive: blendedRoasInc,
    },
    channel_groups: channelGroups,
    creative_rankings: creativeRankings,
    code_backfills: codeBackfills,
    ocpx_gate: ocpxGate,
  };
}

// ============================================================================
// 6. 工作室 15 游矩阵跨游互推中控台（matrix_cross_promo_rules）
// ============================================================================
