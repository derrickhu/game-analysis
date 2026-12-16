/**
 * AI 投放中心 — AI 智能建单草案（严格 Draft-Only）、计划状态流转、账户累计日预算总硬顶校验与财务审计。
 */
import type mysql from 'mysql2/promise';
import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  UA_PLATFORM_META,
  buildAiCampaignDraftSpec,
  validateAccountTotalBudgetCap,
  validateBudgetScaleGuardrail,
  type AiCampaignDraftSpec,
  type UaBidStrategy,
  type UaCampaignRecord,
  type UaCampaignStatus,
  type UaFundingSource,
  type UaPlatform,
  type UaPoolType,
} from '../../shared/ua-ad-center';
import { getMysqlPool } from '../db';
import { getOcpxGateStatus, getPublishingPortfolioOverview, markCreativesDistributedToTrack } from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { ensureUaAdCenterTables, loadAccountCredentials } from './accounts';
import { syncApprovedCampaignToRemote } from './adapters';
import {
  VALID_BID,
  VALID_FUNDING,
  VALID_POOLS,
  cleanNum,
  cleanStr,
  cleanUaPlatform,
  mapCampaignRow,
  recordUaAuditLog,
  round2,
  round4,
} from './schema';

/**
 * 校验某账户下「其他活跃计划日预算总和 + 候选预算」是否超过账户总日硬顶。
 */
async function enforceAccountTotalBudgetCap(
  pool: mysql.Pool,
  accountId: number | null,
  candidateBudgetCny: number,
  excludeCampaignId?: number,
): Promise<void> {
  if (!accountId) return;
  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT account_name, daily_budget_cap_cny FROM ua_ad_accounts WHERE id = ? LIMIT 1`,
    [accountId],
  );
  if (!accRows[0]) return;
  const cap = Number(accRows[0].daily_budget_cap_cny || 0);
  const accName = cleanStr(accRows[0].account_name, 128);

  const [sumRows] = await pool.query<mysql.RowDataPacket[]>(
    excludeCampaignId
      ? `SELECT COALESCE(SUM(daily_budget_cny), 0) AS total_budget
           FROM ua_campaigns
          WHERE account_id = ? AND status = 'active' AND id <> ?`
      : `SELECT COALESCE(SUM(daily_budget_cny), 0) AS total_budget
           FROM ua_campaigns
          WHERE account_id = ? AND status = 'active'`,
    excludeCampaignId ? [accountId, excludeCampaignId] : [accountId],
  );
  const otherActiveSum = Number(sumRows[0]?.total_budget || 0);
  const check = validateAccountTotalBudgetCap({
    accountName: accName,
    accountDailyCapCny: cap,
    otherActiveBudgetsSumCny: otherActiveSum,
    candidateBudgetCny,
  });
  if (!check.ok) {
    throw new Error(check.error);
  }
}

/**
 * 调用实时 GameOS 经济模型与 oCPX 门禁生成 AI 投放计划草案（绝不自动激活）。
 */
export async function generateAiCampaignDraft(input: {
  game_key: string;
  platform: UaPlatform;
  pool_type?: UaPoolType;
  funding_source?: UaFundingSource;
  daily_budget_cny?: number;
  creative_ids?: string[];
}): Promise<{ draft: AiCampaignDraftSpec; ocpx_gate: Record<string, unknown> }> {
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const desc = getGameDescriptor(gameKey);
  const displayName = desc?.displayName || gameKey;
  const platform = cleanUaPlatform(input.platform);
  const poolType: UaPoolType = VALID_POOLS.has(input.pool_type as UaPoolType)
    ? (input.pool_type as UaPoolType)
    : 'test_pool';
  const fundingSource: UaFundingSource = VALID_FUNDING.has(input.funding_source as UaFundingSource)
    ? (input.funding_source as UaFundingSource)
    : platform === 'tencent_ads' || platform === 'wx_mp_boost'
      ? 'incentive_credit'
      : 'cash';

  const [ocpx, portfolio] = await Promise.all([
    getOcpxGateStatus(gameKey, 14).catch(() => null),
    getPublishingPortfolioOverview({ days: 14 }).catch(() => null),
  ]);

  const gameRow = (portfolio?.games || []).find((g) => g.game_key === gameKey);
  // 仅使用真实实测单新变现均值（样本 >= 10 且有真实收入），绝不拍脑袋乘 1.25x / 1.5x 虚估 LTV
  const revPerNew =
    gameRow && gameRow.new_users >= 10 && gameRow.total_revenue_cny > 0
      ? round2(gameRow.total_revenue_cny / gameRow.new_users)
      : null;
  const d7LtvCash = revPerNew;
  const breakevenInc = revPerNew;

  const blockingReasons = (ocpx?.checks || [])
    .filter((c) => !c.passed)
    .map((c) => `${c.label}: ${c.detail}`);

  const draft = buildAiCampaignDraftSpec({
    game_key: gameKey,
    display_name: displayName,
    platform,
    pool_type: poolType,
    funding_source: fundingSource,
    daily_budget_cny: cleanNum(input.daily_budget_cny, 200),
    creative_ids: Array.isArray(input.creative_ids)
      ? input.creative_ids.map((s) => cleanStr(s, 128)).filter(Boolean)
      : [],
    d1_retention_rate: gameRow?.d1_retention_rate ?? null,
    est_ecpm_cny: null,
    est_d7_ltv_cash_cny: d7LtvCash,
    breakeven_cpi_incentive_cny: breakevenInc,
    ocpx_ready: Boolean(ocpx?.ready_for_live),
    ocpx_blocking_reasons: blockingReasons,
  });

  return {
    draft,
    ocpx_gate: (ocpx as unknown as Record<string, unknown>) || {},
  };
}

export interface CreateUaCampaignInput {
  account_id?: number | null;
  platform: UaPlatform;
  game_key: string;
  campaign_name?: string;
  remote_campaign_id?: string;
  pool_type?: UaPoolType;
  funding_source?: UaFundingSource;
  bid_strategy?: UaBidStrategy;
  target_cpi_cny?: number;
  target_d1_roas?: number;
  daily_budget_cny?: number;
  creative_ids?: string[];
  targeting?: Record<string, unknown>;
  ocpx_gate_snapshot?: Record<string, unknown> | null;
  notes?: string;
  created_by?: string;
}

/**
 * 创建投放计划：严格强制初始状态为 `draft`（PAUSED 草稿态），并校验单账户累计日预算安全硬顶。
 */
export async function createUaCampaignDraft(input: CreateUaCampaignInput): Promise<UaCampaignRecord> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const gameKey = resolveCanonicalGameKey(input.game_key || 'songjiang');
  const desc = getGameDescriptor(gameKey);
  const now = Date.now();
  const poolType: UaPoolType = VALID_POOLS.has(input.pool_type as UaPoolType)
    ? (input.pool_type as UaPoolType)
    : 'test_pool';
  const fundingSource: UaFundingSource = VALID_FUNDING.has(input.funding_source as UaFundingSource)
    ? (input.funding_source as UaFundingSource)
    : 'incentive_credit';
  const bidStrategy: UaBidStrategy = VALID_BID.has(input.bid_strategy as UaBidStrategy)
    ? (input.bid_strategy as UaBidStrategy)
    : 'KEY_ACTION_AD_VIEW';
  const dailyBudget = round2(Math.max(50, cleanNum(input.daily_budget_cny, 200)));
  const targetCpi = round2(Math.max(0.2, cleanNum(input.target_cpi_cny, 0.8)));
  const targetD1Roas = round4(Math.max(0.05, cleanNum(input.target_d1_roas, 0.35)));
  const name =
    cleanStr(input.campaign_name, 191) ||
    `${desc?.displayName || gameKey}_${UA_PLATFORM_META[platform].shortLabel}_${poolType === 'test_pool' ? '测款' : '放量'}_${toShanghaiDateKey(now)}`;
  const creativeIds = Array.isArray(input.creative_ids)
    ? input.creative_ids.map((s) => cleanStr(s, 128)).filter(Boolean)
    : [];

  await enforceAccountTotalBudgetCap(pool, input.account_id || null, dailyBudget);

  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO ua_campaigns (
       account_id, platform, game_key, campaign_name, remote_campaign_id,
       pool_type, funding_source, bid_strategy, target_cpi_cny, target_d1_roas,
       daily_budget_cny, creative_ids_json, targeting_json, status,
       ocpx_gate_snapshot_json, notes, created_by, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
    [
      input.account_id || null,
      platform,
      gameKey,
      name,
      cleanStr(input.remote_campaign_id, 128),
      poolType,
      fundingSource,
      bidStrategy,
      targetCpi,
      targetD1Roas,
      dailyBudget,
      JSON.stringify(creativeIds),
      JSON.stringify(input.targeting || {}),
      input.ocpx_gate_snapshot ? JSON.stringify(input.ocpx_gate_snapshot) : null,
      cleanStr(input.notes, 1000),
      cleanStr(input.created_by || 'AI 投放中心', 64),
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ?`, [res.insertId]);
  const created = mapCampaignRow(rows[0]);
  if (creativeIds.length > 0) {
    await markCreativesDistributedToTrack({
      game_key: gameKey,
      creative_ids: creativeIds,
      distribute_paid_ua: true,
    }).catch(() => {});
  }
  await recordUaAuditLog({
    entity_type: 'campaign',
    entity_id: created.id,
    action: 'create_draft',
    actor: created.created_by,
    after: {
      campaign_name: created.campaign_name,
      platform: created.platform,
      daily_budget_cny: created.daily_budget_cny,
      status: created.status,
    },
    note: `创建 PAUSED 投放计划草稿 ${created.campaign_name}`,
  });
  return created;
}

export async function transitionUaCampaign(params: {
  id: number;
  action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget';
  next_budget_cny?: number;
  actor?: string;
  note?: string;
}): Promise<{ campaign: UaCampaignRecord; remote_sync: { synced_remote: boolean; note: string } }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1`, [params.id]);
  if (!rows[0]) throw new Error('投放计划不存在');
  const existing = mapCampaignRow(rows[0]);
  const actor = cleanStr(params.actor || '负责人', 64);
  const now = Date.now();

  let nextStatus: UaCampaignStatus = existing.status;
  let nextBudget = existing.daily_budget_cny;
  let nextLastScaled = existing.last_scaled_at;
  let nextLaunched = existing.launched_at;
  let remoteAction: 'activate' | 'pause' | 'kill' | 'scale_budget' = 'pause';

  if (params.action === 'approve_launch') {
    if (existing.status === 'killed') throw new Error('已止损关停的计划不可重新开启，请新建测试计划');
    // 启动前强制复检账户累计在投日预算硬顶
    await enforceAccountTotalBudgetCap(pool, existing.account_id, existing.daily_budget_cny, existing.id);
    nextStatus = 'active';
    nextLaunched = existing.launched_at || now;
    remoteAction = 'activate';
  } else if (params.action === 'pause') {
    nextStatus = 'paused';
    remoteAction = 'pause';
  } else if (params.action === 'kill') {
    nextStatus = 'killed';
    remoteAction = 'kill';
  } else if (params.action === 'scale_budget') {
    const candidateBudget = round2(cleanNum(params.next_budget_cny, existing.daily_budget_cny));
    const check = validateBudgetScaleGuardrail({
      currentBudgetCny: existing.daily_budget_cny,
      nextBudgetCny: candidateBudget,
      lastScaledAtMs: existing.last_scaled_at,
      nowMs: now,
    });
    if (!check.ok) throw new Error(check.error);
    // 扩量同样强制复检账户累计在投日预算硬顶
    if (existing.status === 'active') {
      await enforceAccountTotalBudgetCap(pool, existing.account_id, candidateBudget, existing.id);
    }
    nextBudget = candidateBudget;
    if (nextBudget > existing.daily_budget_cny) {
      nextLastScaled = now;
    }
    remoteAction = 'scale_budget';
  }

  const accInfo = await loadAccountCredentials(existing.account_id);
  const remoteSync = await syncApprovedCampaignToRemote({
    platform: existing.platform,
    advertiserId: accInfo.advertiser_id,
    action: remoteAction,
    remoteCampaignId: existing.remote_campaign_id,
    dailyBudgetCny: nextBudget,
    credentials: accInfo.credentials,
  });

  // 未真正推送至远端广告平台激活时，严禁虚假标记为「投放中 active」，改标为 approved_paused（已审批待远端开启）
  if (params.action === 'approve_launch' && !remoteSync.synced_remote) {
    nextStatus = 'approved_paused';
    nextLaunched = existing.launched_at;
  }

  const mergedNote = [existing.notes, cleanStr(params.note, 300), `[${actor} ${params.action}] ${remoteSync.note}`]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 1000);

  await pool.query(
    `UPDATE ua_campaigns
        SET status = ?, daily_budget_cny = ?, last_scaled_at = ?, launched_at = ?,
            approved_by = ?, approved_at = ?, notes = ?, updated_at = ?
      WHERE id = ?`,
    [
      nextStatus,
      nextBudget,
      nextLastScaled,
      nextLaunched,
      actor,
      now,
      mergedNote,
      now,
      params.id,
    ],
  );
  const [after] = await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ?`, [params.id]);
  const updated = mapCampaignRow(after[0]);

  await recordUaAuditLog({
    entity_type: 'campaign',
    entity_id: updated.id,
    action: params.action,
    actor,
    before: { status: existing.status, daily_budget_cny: existing.daily_budget_cny },
    after: { status: updated.status, daily_budget_cny: updated.daily_budget_cny, synced_remote: remoteSync.synced_remote },
    note: remoteSync.note,
  });

  return { campaign: updated, remote_sync: remoteSync };
}
