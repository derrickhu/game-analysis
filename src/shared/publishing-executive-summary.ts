import type {
  OcpxPaybackDraft,
  PublishingPortfolioResponse,
  StudioAutopilotBriefResponse,
} from './publishing';
import type { PiecePerfSummary } from './publishing-content-analytics';

export type PublishingPillarKey =
  | 'overview'
  | 'creatives'
  | 'content'
  | 'creators'
  | 'acquisition'
  | 'strategy'
  | 'single';

export type PaidUaHealthStatus =
  | 'scaling'
  | 'watch_paid'
  | 'stop_loss'
  | 'ready_to_test'
  | 'free_cold_start';

export interface PaidUaReadinessVerdict {
  status: PaidUaHealthStatus;
  badgeLabel: string;
  tone: 'success' | 'processing' | 'warning' | 'error' | 'default';
  headline: string;
  detail: string;
  totalSpendCny: number;
  paidAdSpendCny: number;
  blendedRoas: number | null;
  blendedRoasWithIncentive: number | null;
  readyGamesCount: number;
  totalEvaluatedGames: number;
  topCandidateGameKey: string | null;
  topCandidateName: string | null;
  bestBreakevenCpi: number | null;
  topBlocker: string | null;
}

export interface PublishingNextStepCard {
  id: string;
  priority: 'P0' | 'P1' | 'P2';
  tag: string;
  tone: 'success' | 'warning' | 'processing' | 'error';
  title: string;
  detail: string;
  ctaLabel: string;
  targetPillar: PublishingPillarKey;
  targetSubTab?: string;
  targetGameKey?: string;
}

export interface ContentUaReuseBadge {
  recommended: boolean;
  level: 'ua_ready' | 'creator_ready' | 'testing';
  label: string;
  tooltip: string;
}

/**
 * 根据时间窗口自动决定主页趋势图默认视角：
 * - 今/昨/48h（<=2天）自动展示「近48h按小时脉冲」；
 * - 7/14/30天 自动展示「按日新增与实结收入趋势」，避免 2 根柱子与 48 根小时柱混在一起看不懂。
 */
export function pickDefaultTrendView(windowDays: number | undefined | null): 'daily' | 'hourly' {
  const days = Number(windowDays ?? 7);
  if (Number.isFinite(days) && days > 0 && days <= 2) return 'hourly';
  return 'daily';
}

/**
 * 综合全公司推广花费 + 实结回收 + oCPX 三绿门禁，用一句话直接回答老板：
 * 「我们现在的买量到底 OK 不 OK？能不能开投？卡在哪里？」
 */
export function evaluatePaidUaReadiness(
  portfolio: PublishingPortfolioResponse | null | undefined,
  brief: StudioAutopilotBriefResponse | null | undefined,
): PaidUaReadinessVerdict {
  const summary = portfolio?.summary;
  const totalSpend = Number(summary?.total_cost_cny ?? 0);
  const paidSpend = Number(summary?.paid_ad_spend_cny ?? 0);
  const roas = summary?.blended_roas ?? null;
  const roasInc = summary?.blended_roas_with_incentive ?? null;
  const drafts: OcpxPaybackDraft[] = brief?.ocpx_drafts || [];

  const readyDrafts = drafts.filter((d) => d.verdict === 'ready_draft_only' || d.ready_for_live);
  const sortedCandidates = [...drafts].sort((a, b) => {
    const aReady = a.ready_for_live ? 1 : 0;
    const bReady = b.ready_for_live ? 1 : 0;
    if (aReady !== bReady) return bReady - aReady;
    if (b.passed_gate_count !== a.passed_gate_count) return b.passed_gate_count - a.passed_gate_count;
    return (b.breakeven_cpi_incentive_cny ?? -1) - (a.breakeven_cpi_incentive_cny ?? -1);
  });
  const topCandidate = sortedCandidates[0] || null;
  const topBlocker =
    topCandidate?.blocking_reasons?.[0] ||
    drafts.find((d) => d.blocking_reasons?.length > 0)?.blocking_reasons?.[0] ||
    null;

  // Case 1: 已经产生付费消耗 -> 按 ROAS 给出明确红黄绿结论
  if (totalSpend > 0) {
    const effectiveRoas = roasInc ?? roas;
    if (effectiveRoas !== null && effectiveRoas >= 1.0) {
      return {
        status: 'scaling',
        badgeLabel: '买量正向 · 可放量',
        tone: 'success',
        headline: `已投 ¥${totalSpend.toFixed(0)}，含激励回本 ${(effectiveRoas * 100).toFixed(0)}%（达标）`,
        detail: `现金 ROAS ${roas !== null ? `${(roas * 100).toFixed(0)}%` : '—'}，可挑选内容管线中的赢家素材放大预算。`,
        totalSpendCny: totalSpend,
        paidAdSpendCny: paidSpend,
        blendedRoas: roas,
        blendedRoasWithIncentive: roasInc,
        readyGamesCount: readyDrafts.length,
        totalEvaluatedGames: drafts.length,
        topCandidateGameKey: topCandidate?.game_key || null,
        topCandidateName: topCandidate?.display_name || null,
        bestBreakevenCpi: topCandidate?.breakeven_cpi_incentive_cny ?? null,
        topBlocker,
      };
    }
    if (effectiveRoas !== null && effectiveRoas >= 0.7) {
      return {
        status: 'watch_paid',
        badgeLabel: '回本临界 · 换素材观察',
        tone: 'warning',
        headline: `已投 ¥${totalSpend.toFixed(0)}，含激励回本 ${(effectiveRoas * 100).toFixed(0)}%（接近回本线）`,
        detail: '先稳住日预算不扩量，用内容管线跑出的高互动新片替换衰退素材，盯紧 48h 止损线。',
        totalSpendCny: totalSpend,
        paidAdSpendCny: paidSpend,
        blendedRoas: roas,
        blendedRoasWithIncentive: roasInc,
        readyGamesCount: readyDrafts.length,
        totalEvaluatedGames: drafts.length,
        topCandidateGameKey: topCandidate?.game_key || null,
        topCandidateName: topCandidate?.display_name || null,
        bestBreakevenCpi: topCandidate?.breakeven_cpi_incentive_cny ?? null,
        topBlocker,
      };
    }
    return {
      status: 'stop_loss',
      badgeLabel: '回收偏低 · 暂停扩量',
      tone: 'error',
      headline: `已投 ¥${totalSpend.toFixed(0)}，当前回收偏低（${effectiveRoas !== null ? `${(effectiveRoas * 100).toFixed(0)}%` : '待回流'}）`,
      detail: '立即复盘渠道成本账与首关留存/变现，暂停低效计划并改用自然流量验证过的爆款钩子。',
      totalSpendCny: totalSpend,
      paidAdSpendCny: paidSpend,
      blendedRoas: roas,
      blendedRoasWithIncentive: roasInc,
      readyGamesCount: readyDrafts.length,
      totalEvaluatedGames: drafts.length,
      topCandidateGameKey: topCandidate?.game_key || null,
      topCandidateName: topCandidate?.display_name || null,
      bestBreakevenCpi: topCandidate?.breakeven_cpi_incentive_cny ?? null,
      topBlocker,
    };
  }

  // Case 2: 0 元花费，但已有游戏通过 oCPX 三绿门禁 -> 明确告知可以开启小额测投
  if (readyDrafts.length > 0) {
    const best = readyDrafts[0];
    const cpiTxt =
      best.breakeven_cpi_incentive_cny !== null
        ? `回本 CPI ≤ ¥${best.breakeven_cpi_incentive_cny.toFixed(2)}`
        : '满足三绿门禁';
    return {
      status: 'ready_to_test',
      badgeLabel: `${readyDrafts.length} 款具备小额测投条件`,
      tone: 'processing',
      headline: `当前 ¥0 买量 · 「${best.display_name}」等 ${readyDrafts.length} 款已过三绿门禁`,
      detail: `${cpiTxt}，可在「渠道与买量」核对 ¥300/天 Draft-Only 测投测算并挑选赢家内容起量。`,
      totalSpendCny: 0,
      paidAdSpendCny: 0,
      blendedRoas: null,
      blendedRoasWithIncentive: null,
      readyGamesCount: readyDrafts.length,
      totalEvaluatedGames: drafts.length,
      topCandidateGameKey: best.game_key,
      topCandidateName: best.display_name,
      bestBreakevenCpi: best.breakeven_cpi_incentive_cny,
      topBlocker: null,
    };
  }

  // Case 3: 0 元花费且尚无游戏过三绿门禁 -> 明确告知先别盲目花钱，先跑内容传播 & 补齐卡点
  const candidateHint = topCandidate
    ? `最接近的是「${topCandidate.display_name}」(${topCandidate.passed_gate_count}/${topCandidate.total_gate_count} 绿${topBlocker ? `，卡点：${topBlocker}` : ''})`
    : '继续跑内容传播与 CPS 积累自然样本';
  return {
    status: 'free_cold_start',
    badgeLabel: '零买量 · 先跑内容免费起量',
    tone: 'default',
    headline: `当前 ¥0 买量 · 暂不建议盲目投钱（0/${drafts.length || 0} 过三绿门禁）`,
    detail: `${candidateHint}。优先靠内容管线赛马验证爆款，同时完善归因与变现。`,
    totalSpendCny: 0,
    paidAdSpendCny: 0,
    blendedRoas: null,
    blendedRoasWithIncentive: null,
    readyGamesCount: 0,
    totalEvaluatedGames: drafts.length,
    topCandidateGameKey: topCandidate?.game_key || null,
    topCandidateName: topCandidate?.display_name || null,
    bestBreakevenCpi: topCandidate?.breakeven_cpi_incentive_cny ?? null,
    topBlocker,
  };
}

/**
 * 合成全站「今日最该做的 3 件事」（严格去重、最多 3 张，每张都有明确落点按钮）：
 * 让老板进发行中心 5 秒就知道下一步该往哪里做。
 */
export function buildPublishingNextSteps(
  portfolio: PublishingPortfolioResponse | null | undefined,
  brief: StudioAutopilotBriefResponse | null | undefined,
): PublishingNextStepCard[] {
  const steps: PublishingNextStepCard[] = [];
  const s = portfolio?.summary;
  const ua = evaluatePaidUaReadiness(portfolio, brief);
  const games = portfolio?.games || [];
  const topScale = games.find((g) => g.exposure_verdict === 'scale_now') || games[0];

  // 1) 内容管线待审积压优先清掉（最快拿到免费曝光 & 为买量筛素材）
  if ((s?.pending_video_reviews ?? 0) > 0) {
    const gameWithPending =
      games.find((g) => g.pending_video_reviews > 0) || topScale;
    steps.push({
      id: 'clear_pending_content',
      priority: 'P0',
      tag: '内容管线',
      tone: 'warning',
      title: `审核并发布 ${s?.pending_video_reviews} 条待发成片`,
      detail: `当前有成片积压在内容队列中，批准分发后可同步验证多渠道自然播放、首评口令引流，并筛出可转买量的赢家素材。`,
      ctaLabel: '去内容管线处理',
      targetPillar: 'content',
      targetSubTab: 'dispatch',
      targetGameKey: gameWithPending?.game_key,
    });
  }

  // 2) 买量与渠道来源判断（直接回答「买量是不是 OK、下一步怎么扩量」）
  if (ua.status === 'stop_loss' || ua.status === 'watch_paid') {
    steps.push({
      id: 'ua_optimize',
      priority: 'P0',
      tag: '买量止损',
      tone: ua.status === 'stop_loss' ? 'error' : 'warning',
      title: ua.headline,
      detail: ua.detail,
      ctaLabel: '查看买量与回本账',
      targetPillar: 'acquisition',
      targetSubTab: 'ua_readiness',
    });
  } else if (ua.status === 'ready_to_test') {
    steps.push({
      id: 'ua_ready_test',
      priority: 'P1',
      tag: '买量就绪',
      tone: 'success',
      title: `核对「${ua.topCandidateName}」¥300/天测投方案`,
      detail: ua.detail,
      ctaLabel: '去买量门禁看测算',
      targetPillar: 'acquisition',
      targetSubTab: 'ua_readiness',
      targetGameKey: ua.topCandidateGameKey || undefined,
    });
  } else {
    steps.push({
      id: 'channel_sources_check',
      priority: 'P1',
      tag: '渠道与买量',
      tone: 'processing',
      title: ua.topBlocker
        ? `补齐「${ua.topCandidateName || '主力游'}」买量前置卡点`
        : '核查各渠道来源并放大高效渠道',
      detail: ua.detail,
      ctaLabel: '看渠道来源与门禁',
      targetPillar: 'acquisition',
      targetSubTab: 'ua_readiness',
      targetGameKey: ua.topCandidateGameKey || undefined,
    });
  }

  // 3) 补齐第 3 张：从后端 executive_actions 或 AI 晨报挑最不重复的一项核心战略动作
  const existingPillars = new Set(steps.map((st) => st.targetPillar));
  for (const act of portfolio?.executive_actions || []) {
    if (steps.length >= 3) break;
    const mappedPillar: PublishingPillarKey =
      act.target_tab === 'official_studio'
        ? 'content'
        : act.target_tab === 'cps_hub'
          ? 'creators'
          : act.target_tab === 'traffic_ledger'
            ? 'acquisition'
            : act.target_game_key
              ? 'single'
              : 'strategy';
    // 避免与前两张完全撞车
    if (mappedPillar === 'content' && existingPillars.has('content') && steps.length < 3) {
      continue;
    }
    const mappedSubTab =
      act.target_tab === 'traffic_ledger'
        ? 'sources'
        : act.target_tab === 'matrix_evolution'
          ? 'matrix'
          : undefined;
    steps.push({
      id: `exec_${steps.length}_${act.tag}`,
      priority: act.level === 'warning' ? 'P0' : 'P1',
      tag: act.tag,
      tone: act.level === 'info' ? 'processing' : act.level,
      title: act.title,
      detail: act.detail,
      ctaLabel: act.target_game_key ? '立即去处理' : '查看详情',
      targetPillar: mappedPillar,
      targetSubTab: mappedSubTab,
      targetGameKey: act.target_game_key,
    });
    existingPillars.add(mappedPillar);
  }

  // 若仍不足 3 张，补「每日 AI 晨报与 15 游体检」
  if (steps.length < 3) {
    const pendingCard = brief?.card && brief.card.approval_status === 'pending';
    steps.push({
      id: 'daily_strategy_review',
      priority: pendingCard ? 'P1' : 'P2',
      tag: '决策与体检',
      tone: pendingCard ? 'warning' : 'processing',
      title: pendingCard ? '拍板今日 09:00 AI 发行晨报' : '复盘 15 游发行就绪度短板',
      detail: pendingCard
        ? brief?.card?.headline || '今日 AI 发行行动建议待确认，一键批准后进入执行。'
        : '按 6 维实数检查哪些游戏缺内容、缺 CPS 或缺互推配置，集中精力打爆主力 Top 3。',
      ctaLabel: '进入决策与体检',
      targetPillar: 'strategy',
    });
  }

  return steps.slice(0, 3);
}

/**
 * 评估单支内容母片的「买量复用 / 达人打样」价值：
 * 打破“内容只发社媒”的窄思路，把自然跑赢的爆款直接标记为「可转买量测试」。
 */
export function evaluateContentUaSuitability(
  perf: PiecePerfSummary | undefined,
  creativeStatus: string | undefined,
): ContentUaReuseBadge {
  if (creativeStatus === 'winning') {
    return {
      recommended: true,
      level: 'ua_ready',
      label: '💎 可转买量测试',
      tooltip: '已被标记为赢家创意基因，建议直接复用到腾讯广告/巨量引擎做小额测投或放进达人素材包。',
    };
  }
  if (perf && perf.tracked_count > 0) {
    if (perf.tier === 'S' || (perf.total_plays >= 500 && (perf.engagement_rate ?? 0) >= 0.03)) {
      return {
        recommended: true,
        level: 'ua_ready',
        label: '💎 自然跑赢·可转买量',
        tooltip: `自然传播表现突出（播放 ${perf.total_plays.toLocaleString()}，互动率 ${perf.engagement_rate !== null ? `${(perf.engagement_rate * 100).toFixed(1)}%` : '—'}），建议复用为付费买量与达人标杆片。`,
      };
    }
    if (perf.tier === 'A' || perf.total_plays >= 200 || perf.total_attributed_users > 0) {
      return {
        recommended: true,
        level: 'creator_ready',
        label: '🤝 可供达人打样',
        tooltip: '自然曝光与反馈稳定，适合同步放入达人 CPS 素材包继续放量验证，达标后可转买量。',
      };
    }
  }
  return {
    recommended: false,
    level: 'testing',
    label: '🧪 社媒赛马验证中',
    tooltip: '先通过自然内容传播低成本验证完播与互动，跑赢后再放大到付费买量。',
  };
}
