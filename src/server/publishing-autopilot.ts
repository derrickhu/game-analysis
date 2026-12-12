/**
 * M4.1 每日 09:00（Asia/Shanghai）无人值守 AI 发行晨报 + 48h 创意基因自主进化
 * M4.2 oCPX 三绿门禁追踪器 + ¥300/天 Draft-Only 小额买量回本测算器
 *
 * 硬安全红线：
 * 1. 48h 创意基因进化仅更新 promo_creatives.status（winning / fatiguing），严禁删除任何已发平台内容；
 * 2. oCPX 买量建议严格锁定 Draft-Only（draft_mode = 'draft_only'），严禁自动激活广告或加预算；
 * 3. Webhook 推送完全可选（未配置 PUBLISHING_BRIEF_WEBHOOK_URL 时安全跳过，不影响 DB 决策卡落盘）。
 */

import type mysql from 'mysql2/promise';

import { getGameDescriptor } from '../shared/games';
import type {
  CreativeGeneEvolutionAction,
  CreativeStatus,
  OcpxGateReport,
  OcpxPaybackDraft,
  PublishingDecisionAction,
  PublishingDecisionCardRecord,
  StudioAutopilotBriefResponse,
} from '../shared/publishing';
import { getMysqlPool, isMysqlMode } from './db';
import { getStudioEcosystemAudit } from './publishing-ecosystem';
import {
  getOcpxGateStatus,
  getPublishingDigest,
  getPublishingPortfolioOverview,
  getStudioMatrixOverview,
  listPromoCreatives,
  listPublishingDecisionCards,
  upsertPublishingDecisionCard,
} from './publishing-db';
import { toShanghaiDateKey } from './time';

const WECHAT_180D_INCENTIVE_MULTIPLIER = 1.35;
const OCPX_CANDIDATE_GAMES = ['biehuang', 'songjiang', 'blackrosa', 'dresssort', 'huahua', 'jiancai', 'hotpot'];
const DEFAULT_AUTOPILOT_CRON = '0 9 * * *';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

// ============================================================================
// 1. 纯函数：48h 创意基因自主进化判定器（永不删已发内容，仅打标签）
// ============================================================================

export interface ClassifyCreativeGeneInput {
  currentStatus: CreativeStatus;
  newUsers: number;
  d1RetentionRate: number | null;
  avgLtvEstimatedCny: number | null;
  ageHours: number;
  benchmarkD1?: number;
}

export function classifyCreativeGene48h(input: ClassifyCreativeGeneInput): {
  nextStatus: CreativeStatus;
  changed: boolean;
  reason: string;
} {
  const { currentStatus, newUsers, d1RetentionRate, avgLtvEstimatedCny, ageHours } = input;
  const benchmarkD1 = Math.max(0.18, input.benchmarkD1 ?? 0.2);

  if (currentStatus === 'retired') {
    return { nextStatus: 'retired', changed: false, reason: '已人工停用，保持 retired' };
  }
  if (ageHours < 48) {
    return {
      nextStatus: currentStatus,
      changed: false,
      reason: `未满 48h 观察窗（已运行 ${Math.round(ageHours)}h），保持 ${currentStatus}`,
    };
  }
  if (newUsers < 15) {
    return {
      nextStatus: currentStatus,
      changed: false,
      reason: `近 7 日归因样本 ${newUsers} 人（<15 人统计底线），暂不误判`,
    };
  }

  // 赢家基因晋升：D1 >= 基准 或 估算单人 LTV >= ¥0.35
  if (
    (d1RetentionRate !== null && d1RetentionRate >= benchmarkD1) ||
    (avgLtvEstimatedCny !== null && avgLtvEstimatedCny >= 0.35)
  ) {
    const reason =
      d1RetentionRate !== null && d1RetentionRate >= benchmarkD1
        ? `满 48h 且 D1 ${(d1RetentionRate * 100).toFixed(1)}% ≥ ${(benchmarkD1 * 100).toFixed(0)}% 赢家线（样本 ${newUsers} 人），自动标记为赢家基因`
        : `满 48h 且估算 LTV ¥${(avgLtvEstimatedCny ?? 0).toFixed(2)} ≥ ¥0.35（样本 ${newUsers} 人），自动标记为赢家基因`;
    return {
      nextStatus: 'winning',
      changed: currentStatus !== 'winning',
      reason,
    };
  }

  // 衰减基因告警：样本 >= 30 且 D1 < 10%（或已晋升赢家跌破 12%）且 LTV < ¥0.12
  const fatigueD1Floor = currentStatus === 'winning' ? 0.12 : 0.10;
  if (
    newUsers >= 30 &&
    d1RetentionRate !== null &&
    d1RetentionRate < fatigueD1Floor &&
    (avgLtvEstimatedCny === null || avgLtvEstimatedCny < 0.12)
  ) {
    return {
      nextStatus: 'fatiguing',
      changed: currentStatus !== 'fatiguing',
      reason: `满 48h 且样本 ${newUsers} 人下 D1 跌至 ${(d1RetentionRate * 100).toFixed(1)}%（<${(fatigueD1Floor * 100).toFixed(0)}%）且 LTV 偏低，自动标为衰减预警（不删原片，提示换新钩子）`,
    };
  }

  return {
    nextStatus: currentStatus,
    changed: false,
    reason: `指标处于正常观察区间（样本 ${newUsers} 人），保持 ${currentStatus}`,
  };
}

// ============================================================================
// 2. 纯函数：oCPX 三绿门禁 + ¥300/天 Draft-Only 回本测算器
// ============================================================================

export interface EvaluateOcpxPaybackInput {
  gameKey: string;
  displayName: string;
  ocpxGate: OcpxGateReport;
  sampleNewUsers7d: number;
  d1RetentionRate: number | null;
  avgAdPerUser7d: number | null;
  estEcpmCny: number;
  realRev7dCny: number;
}

export function evaluateOcpxPaybackDraft(input: EvaluateOcpxPaybackInput): OcpxPaybackDraft {
  const {
    gameKey,
    displayName,
    ocpxGate,
    sampleNewUsers7d,
    d1RetentionRate,
    avgAdPerUser7d,
    estEcpmCny,
    realRev7dCny,
  } = input;

  const passedCount = ocpxGate.checks.filter((c) => c.passed).length;
  const blockingReasons = ocpxGate.checks
    .filter((c) => !c.passed)
    .map((c) => `${c.label}未达标（${c.detail}）`);

  const ecpm = Number.isFinite(estEcpmCny) && estEcpmCny > 0 ? round2(estEcpmCny) : 25;
  let estD1Ltv: number | null = null;
  if (avgAdPerUser7d !== null && avgAdPerUser7d > 0) {
    estD1Ltv = round2((avgAdPerUser7d * ecpm) / 1000);
  } else if (sampleNewUsers7d >= 10 && realRev7dCny > 0) {
    estD1Ltv = round2(realRev7dCny / sampleNewUsers7d);
  }

  // 保守 IAA 幂律 D7 倍数：1 + 2.2 * clamp(D1, 0.05, 0.45)
  const clampedD1 = d1RetentionRate !== null ? Math.max(0.05, Math.min(0.45, d1RetentionRate)) : 0.12;
  const d7Multiplier = 1 + 2.2 * clampedD1;

  const estD7Cash = estD1Ltv !== null ? round2(estD1Ltv * d7Multiplier) : null;
  const estD7Inc = estD7Cash !== null ? round2(estD7Cash * WECHAT_180D_INCENTIVE_MULTIPLIER) : null;

  const readyDraftOnly = ocpxGate.ready_for_live && estD7Inc !== null && estD7Inc > 0;
  if (ocpxGate.ready_for_live && (estD7Inc === null || estD7Inc <= 0)) {
    blockingReasons.push('尚无有效人均广告/流水样本，无法测算安全回本 CPI');
  }

  const breakevenHint =
    estD7Inc !== null
      ? `现金回本 CPI ≤ ¥${(estD7Cash ?? 0).toFixed(2)}，含 180 天 35% 激励回本 CPI ≤ ¥${estD7Inc.toFixed(2)}`
      : '待产生广告样本后自动输出回本 CPI 上限';

  return {
    game_key: gameKey,
    display_name: displayName,
    ready_for_live: ocpxGate.ready_for_live,
    passed_gate_count: passedCount,
    total_gate_count: ocpxGate.checks.length,
    blocking_reasons: blockingReasons,
    checks: ocpxGate.checks,
    sample_new_users_7d: sampleNewUsers7d,
    d1_retention_rate: d1RetentionRate,
    avg_ad_per_user_7d: avgAdPerUser7d,
    est_ecpm_cny: ecpm,
    est_d1_ltv_cny: estD1Ltv,
    est_d7_ltv_cash_cny: estD7Cash,
    est_d7_ltv_with_incentive_cny: estD7Inc,
    daily_test_budget_cny: 300,
    recommended_test_days: 2,
    breakeven_cpi_cash_cny: estD7Cash,
    breakeven_cpi_incentive_cny: estD7Inc,
    stop_loss_48h_rule: `严格 Draft-Only 演练草稿（¥300/天 × 2天，上限 ¥600）：${breakevenHint}；若 48h 实测 CPI 超含激励回本线或首日 ROI < 35%，立即人工止损停投，系统绝不自动激活或加预算。`,
    draft_mode: 'draft_only',
    verdict: readyDraftOnly ? 'ready_draft_only' : 'blocked_by_gates',
  };
}

// ============================================================================
// 3. 48h 创意基因巡检执行 + oCPX 测算汇总 + Webhook 推送
// ============================================================================

async function runCreativeGeneEvolution48h(): Promise<{
  evaluated: number;
  promoted_winning: number;
  flagged_fatiguing: number;
  actions: CreativeGeneEvolutionAction[];
}> {
  const pool = await getMysqlPool();
  const now = Date.now();
  const creatives = await listPromoCreatives({ limit: 300 });
  if (creatives.length === 0) {
    return { evaluated: 0, promoted_winning: 0, flagged_fatiguing: 0, actions: [] };
  }

  const byGame = new Map<string, typeof creatives>();
  for (const c of creatives) {
    const arr = byGame.get(c.game_key) || [];
    arr.push(c);
    byGame.set(c.game_key, arr);
  }

  const actions: CreativeGeneEvolutionAction[] = [];
  let promotedWinning = 0;
  let flaggedFatiguing = 0;

  for (const [gk, list] of byGame.entries()) {
    let rankMap = new Map<string, { new_users: number; d1: number | null; ltv: number | null }>();
    try {
      const digest = await getPublishingDigest({ gameKey: gk, days: 7 });
      rankMap = new Map(
        digest.creative_rankings.map((r) => [
          r.creative_id,
          {
            new_users: r.new_users,
            d1: r.d1_retention_rate,
            ltv: r.avg_ltv_estimated_cny,
          },
        ]),
      );
    } catch {
      // digest error should not abort entire autopilot
    }

    const displayName = getGameDescriptor(gk)?.displayName || gk;
    for (const c of list) {
      const perf = rankMap.get(c.creative_id) || { new_users: 0, d1: null, ltv: null };
      const ageHours = Math.max(0, (now - (c.created_at || now)) / 3_600_000);
      const verdict = classifyCreativeGene48h({
        currentStatus: c.status,
        newUsers: perf.new_users,
        d1RetentionRate: perf.d1,
        avgLtvEstimatedCny: perf.ltv,
        ageHours,
      });

      if (verdict.changed) {
        await pool.query(
          `UPDATE promo_creatives SET status = ?, updated_at = ? WHERE game_key = ? AND creative_id = ?`,
          [verdict.nextStatus, now, gk, c.creative_id],
        );
        if (verdict.nextStatus === 'winning') promotedWinning += 1;
        if (verdict.nextStatus === 'fatiguing') flaggedFatiguing += 1;
        actions.push({
          game_key: gk,
          display_name: displayName,
          creative_id: c.creative_id,
          title: c.title || c.creative_id,
          prev_status: c.status,
          next_status: verdict.nextStatus,
          reason: verdict.reason,
          new_users_7d: perf.new_users,
          d1_retention_rate: perf.d1,
          avg_ltv_estimated_cny: perf.ltv,
          applied: true,
        });
      }
    }
  }

  return {
    evaluated: creatives.length,
    promoted_winning: promotedWinning,
    flagged_fatiguing: flaggedFatiguing,
    actions,
  };
}

async function computeStudioOcpxDrafts(
  portfolioGames: Array<{
    game_key: string;
    display_name: string;
    new_users: number;
    d1_retention_rate: number | null;
    ad_show_cnt: number;
    active_users: number;
    real_revenue_cny: number;
  }>,
): Promise<OcpxPaybackDraft[]> {
  const pool = await getMysqlPool();
  const today = toShanghaiDateKey(Date.now());
  const d7Start = toShanghaiDateKey(Date.now() - 6 * 86_400_000);

  const ecpmMap = new Map<string, number>();
  try {
    const [ecpmRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              SUM(exposure_count) AS exps,
              SUM(income_cny) AS income
         FROM wechat_publisher_ad_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [d7Start, today],
    );
    for (const r of ecpmRows) {
      const exps = Number(r.exps || 0);
      const inc = Number(r.income || 0);
      if (exps >= 50 && inc > 0) {
        ecpmMap.set(String(r.game_key || ''), round2((inc / exps) * 1000));
      }
    }
  } catch {
    // fallback default eCPM
  }

  const pMap = new Map(portfolioGames.map((g) => [g.game_key, g]));
  const drafts: OcpxPaybackDraft[] = [];

  for (const gk of OCPX_CANDIDATE_GAMES) {
    const desc = getGameDescriptor(gk);
    const displayName = desc?.displayName || gk;
    const gate = await getOcpxGateStatus(gk, 7);
    const p = pMap.get(gk);
    const avgAd = p && p.active_users > 0 ? round2(p.ad_show_cnt / p.active_users) : null;
    const ecpm = ecpmMap.get(gk) || 25;

    drafts.push(
      evaluateOcpxPaybackDraft({
        gameKey: gk,
        displayName,
        ocpxGate: gate,
        sampleNewUsers7d: p?.new_users || 0,
        d1RetentionRate: p?.d1_retention_rate ?? null,
        avgAdPerUser7d: avgAd,
        estEcpmCny: ecpm,
        realRev7dCny: p?.real_revenue_cny || 0,
      }),
    );
  }

  return drafts.sort(
    (a, b) =>
      Number(b.ready_for_live) - Number(a.ready_for_live) ||
      b.passed_gate_count - a.passed_gate_count ||
      b.sample_new_users_7d - a.sample_new_users_7d,
  );
}

async function sendBriefWebhookIfConfigured(
  headline: string,
  markdown: string,
): Promise<{ configured: boolean; sent: boolean; error: string }> {
  const url = String(process.env.PUBLISHING_BRIEF_WEBHOOK_URL || '').trim();
  if (!url) {
    return { configured: false, sent: false, error: '' };
  }
  try {
    const isFeishu = url.includes('feishu.cn') || url.includes('larksuite.com');
    const body = isFeishu
      ? {
          msg_type: 'text',
          content: { text: `${headline}\n\n${markdown}` },
        }
      : {
          msgtype: 'markdown',
          markdown: { content: `## ${headline}\n\n${markdown}` },
        };
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) {
      return { configured: true, sent: false, error: `Webhook HTTP ${resp.status}` };
    }
    return { configured: true, sent: true, error: '' };
  } catch (err) {
    return {
      configured: true,
      sent: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runDailyStudioAutopilotBrief(options?: {
  trigger?: 'cron' | 'manual';
  sendWebhook?: boolean;
}): Promise<StudioAutopilotBriefResponse> {
  if (!isMysqlMode()) {
    throw new Error('无人值守 AI 发行晨报仅支持 MySQL 模式');
  }
  const trigger = options?.trigger || 'manual';
  const dateKey = toShanghaiDateKey(Date.now());
  const cronExpr = process.env.PUBLISHING_AUTOPILOT_CRON || DEFAULT_AUTOPILOT_CRON;

  const [portfolio, matrix, ecosystem, geneEvolution] = await Promise.all([
    getPublishingPortfolioOverview({ days: 7 }),
    getStudioMatrixOverview({ days: 7 }),
    getStudioEcosystemAudit(),
    runCreativeGeneEvolution48h(),
  ]);

  const ocpxDrafts = await computeStudioOcpxDrafts(portfolio.games);
  const redAlerts = matrix.cannibalization_alerts.filter((a) => a.status === 'alert');
  const watchAlerts = matrix.cannibalization_alerts.filter((a) => a.status === 'watch');
  const readyOcpx = ocpxDrafts.filter((d) => d.verdict === 'ready_draft_only');

  const actions: PublishingDecisionAction[] = [];

  if (redAlerts.length > 0) {
    actions.push({
      id: `cann_${dateKey}`,
      category: 'product_fix',
      priority: 'P0',
      title: `🚨 源游 D1 防自噬红警（${redAlerts.map((a) => a.source_display_name).join('、')}）`,
      rationale: redAlerts.map((a) => `${a.source_display_name}: ${a.advice}`).join('；'),
      owner: '矩阵中控台 / 研发负责人',
    });
  }

  if (portfolio.summary.pending_video_reviews > 0) {
    actions.push({
      id: `dispatch_${dateKey}`,
      category: 'channel_dispatch',
      priority: 'P1',
      title: `🎬 待审批五平台视频队列：${portfolio.summary.pending_video_reviews} 条就绪`,
      rationale: '一键批准即可由本机无头 Runner 自动分发至视频号 / 抖音 / 快手 / 小红书 / B站，日审片耗时 <5 分钟。',
      owner: '老板 / 发行负责人',
    });
  }

  if (geneEvolution.promoted_winning > 0 || geneEvolution.flagged_fatiguing > 0) {
    actions.push({
      id: `gene_${dateKey}`,
      category: 'creative_evolve',
      priority: 'P1',
      title: `🧬 48h 基因进化：晋升赢家 ${geneEvolution.promoted_winning} 条 · 标记衰减 ${geneEvolution.flagged_fatiguing} 条`,
      rationale: '已按 48h 归因表现自动打标（绝不删原片）；赢家基因建议延展新钩子，衰减创意准备替换首 3 秒。',
      owner: 'AI 素材工厂',
    });
  }

  const topEcosystemGap = ecosystem.games
    .filter((g) => g.wau_7d > 0 && g.score < 85)
    .sort((a, b) => b.wau_7d - a.wau_7d)[0];
  if (topEcosystemGap) {
    actions.push({
      id: `eco_${topEcosystemGap.game_key}_${dateKey}`,
      category: 'matrix_scale',
      priority: 'P2',
      title: `🧭 官方生态补短板：${topEcosystemGap.display_name}（${topEcosystemGap.score} 分 / 7日WAU ${topEcosystemGap.wau_7d}）`,
      rationale: topEcosystemGap.top_gap,
      owner: '发行中台',
    });
  }

  actions.push({
    id: `ocpx_${dateKey}`,
    category: 'paid_gate',
    priority: 'GUARD',
    title:
      readyOcpx.length > 0
        ? `🛡️ oCPX 三绿达标（${readyOcpx.map((d) => d.display_name).join('、')}）· 可人工审阅 ¥300/天 Draft-Only 草稿`
        : `🛡️ oCPX 买量红线守护：0/${ocpxDrafts.length} 款满足三绿门禁，继续锁定零买量纯免费放量`,
    rationale:
      readyOcpx.length > 0
        ? readyOcpx.map((d) => `${d.display_name}: ${d.stop_loss_48h_rule}`).join('；')
        : '继续优先执行五平台免费内容分发 + 20 位高匹配达人纯 CPS + 15 游零成本矩阵互推，绝不盲目烧钱买量。',
    owner: '负责人拍板（Draft-Only）',
  });

  const headline =
    `[${dateKey} 09:00 AI 发行晨报] 7日新增 ${portfolio.summary.total_new_users} 人 · 实结 ¥${portfolio.summary.real_revenue_cny.toFixed(2)} · ` +
    `待审发片 ${portfolio.summary.pending_video_reviews} 条 · ` +
    (redAlerts.length > 0 ? `🚨自噬告警 ${redAlerts.length} 款` : `矩阵安全(${matrix.active_rule_count}条连线)`);

  const mdLines = [
    `### 全工作室近 7 日免费发行盘面（${portfolio.from_date} ~ ${portfolio.to_date}）`,
    `- **全盘新增**：${portfolio.summary.total_new_users} 人（日均 ${portfolio.summary.avg_daily_new} 人）· **总活跃**：${portfolio.summary.total_active_users} 人`,
    `- **全盘实结广告流水**：¥${portfolio.summary.real_revenue_cny.toFixed(2)}（微信 ¥${portfolio.summary.wechat_revenue_cny.toFixed(2)} + 抖音 ¥${portfolio.summary.douyin_revenue_cny.toFixed(2)}）· **付费买量消耗**：¥${portfolio.summary.paid_ad_spend_cny.toFixed(2)}`,
    `- **微信 CPS**：已开 ${portfolio.summary.cps_enabled_games} 款 · 7日 CPS 新增 ${portfolio.summary.cps_new_users} 人 · 流水 ¥${portfolio.summary.cps_revenue_cny.toFixed(2)}`,
    `- **15 游矩阵中控**：生效连线 ${matrix.active_rule_count} 条 · 防自噬告警红灯 ${redAlerts.length} / 观察 ${watchAlerts.length}`,
    `- **15 游生态体检均分**：${ecosystem.avg_score}/100（S级 ${ecosystem.grade_counts.S} · A级 ${ecosystem.grade_counts.A} · B级 ${ecosystem.grade_counts.B} · C级 ${ecosystem.grade_counts.C}）`,
    `- **48h 创意基因巡检**：评估 ${geneEvolution.evaluated} 条 · 晋升赢家 ${geneEvolution.promoted_winning} · 标记衰减 ${geneEvolution.flagged_fatiguing}`,
    `- **oCPX 买量门禁（严格 Draft-Only）**：达标 ${readyOcpx.length}/${ocpxDrafts.length} 款`,
    '',
    '### 今日优先拍板清单',
    ...actions.map((a, idx) => `${idx + 1}. **[${a.priority}] ${a.title}** — ${a.rationale}`),
  ];
  const markdown = mdLines.join('\n');

  const verdictLevel: 'cold_start' | 'growing' | 'scale_ready' =
    readyOcpx.length > 0 && portfolio.summary.total_new_users >= 500
      ? 'scale_ready'
      : portfolio.summary.total_new_users >= 100
        ? 'growing'
        : 'cold_start';

  const card = await upsertPublishingDecisionCard({
    game_key: 'studio_all',
    date_key: dateKey,
    window_days: 7,
    verdict_level: verdictLevel,
    headline,
    summary: {
      total_new_users_7d: portfolio.summary.total_new_users,
      total_active_users_7d: portfolio.summary.total_active_users,
      real_revenue_7d_cny: portfolio.summary.real_revenue_cny,
      pending_video_reviews: portfolio.summary.pending_video_reviews,
      active_matrix_rules: matrix.active_rule_count,
      cannibalization_red_count: redAlerts.length,
      ecosystem_avg_score: ecosystem.avg_score,
      ocpx_ready_count: readyOcpx.length,
      gene_evaluated: geneEvolution.evaluated,
      gene_promoted_winning: geneEvolution.promoted_winning,
      gene_flagged_fatiguing: geneEvolution.flagged_fatiguing,
      trigger,
    },
    actions,
    gene_verdicts: geneEvolution.actions.map((a) => ({ ...a })),
    markdown,
  });

  const webhook = options?.sendWebhook
    ? await sendBriefWebhookIfConfigured(headline, markdown)
    : {
        configured: Boolean(String(process.env.PUBLISHING_BRIEF_WEBHOOK_URL || '').trim()),
        sent: false,
        error: '',
      };

  const recentCards = await listPublishingDecisionCards('studio_all', 10);

  return {
    ok: true,
    date_key: dateKey,
    generated_at: Date.now(),
    trigger,
    cron_expression: cronExpr,
    webhook_configured: webhook.configured,
    webhook_sent: webhook.sent,
    webhook_error: webhook.error,
    card,
    gene_evolution: geneEvolution,
    ocpx_drafts: ocpxDrafts,
    cannibalization_alerts: matrix.cannibalization_alerts,
    recent_cards: recentCards,
  };
}

export async function getLatestStudioAutopilotBrief(): Promise<StudioAutopilotBriefResponse> {
  if (!isMysqlMode()) {
    throw new Error('无人值守 AI 发行晨报仅支持 MySQL 模式');
  }
  const today = toShanghaiDateKey(Date.now());
  const cronExpr = process.env.PUBLISHING_AUTOPILOT_CRON || DEFAULT_AUTOPILOT_CRON;
  const recentCards = await listPublishingDecisionCards('studio_all', 10);
  const todayCard = recentCards.find((c) => c.date_key === today) || null;

  if (!todayCard) {
    return runDailyStudioAutopilotBrief({ trigger: 'manual', sendWebhook: false });
  }

  const [portfolio, matrix] = await Promise.all([
    getPublishingPortfolioOverview({ days: 7 }),
    getStudioMatrixOverview({ days: 7 }),
  ]);
  const ocpxDrafts = await computeStudioOcpxDrafts(portfolio.games);
  const geneVerdicts = (todayCard.gene_verdicts || []) as unknown as CreativeGeneEvolutionAction[];
  const summaryObj = (todayCard.summary || {}) as Record<string, unknown>;

  return {
    ok: true,
    date_key: todayCard.date_key,
    generated_at: todayCard.updated_at || Date.now(),
    trigger: 'cached',
    cron_expression: cronExpr,
    webhook_configured: Boolean(String(process.env.PUBLISHING_BRIEF_WEBHOOK_URL || '').trim()),
    webhook_sent: false,
    webhook_error: '',
    card: todayCard,
    gene_evolution: {
      evaluated: Number(summaryObj.gene_evaluated ?? geneVerdicts.length),
      promoted_winning: Number(summaryObj.gene_promoted_winning ?? 0),
      flagged_fatiguing: Number(summaryObj.gene_flagged_fatiguing ?? 0),
      actions: geneVerdicts,
    },
    ocpx_drafts: ocpxDrafts,
    cannibalization_alerts: matrix.cannibalization_alerts,
    recent_cards: recentCards,
  };
}
