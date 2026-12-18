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
  validateCampaignFinancialGuardrails,
  type AiCampaignDraftSpec,
  type UaAccountStatus,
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
import { syncApprovedCampaignToRemote, type RemoteCampaignSyncResult } from './adapters';
import { encryptCredentialsPayload, verifyApprovalPin } from './crypto';
import { clearTencentRemoteStatusCache, resolveActiveTencentUserToken } from './tencent-launch';
import { clearOceanRemoteStatusCache } from './ocean-launch';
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
 * 校验某账户下「其他活跃计划日预算总和 + 候选预算」是否超过账户总日硬顶，并返回账户状态与余额。
 * 支持传入事务连接（`PoolConnection`）以启用 `FOR UPDATE` 行锁防并发穿透硬顶。
 */
async function enforceAccountTotalBudgetCap(
  executor: mysql.Pool | mysql.PoolConnection,
  accountId: number | null,
  candidateBudgetCny: number,
  excludeCampaignId?: number,
  forUpdate = false,
): Promise<{
  status: UaAccountStatus | null;
  totalBalanceCny: number | null;
  dailyCapCny: number | null;
}> {
  if (!accountId) return { status: null, totalBalanceCny: null, dailyCapCny: null };
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [accRows] = await executor.query<mysql.RowDataPacket[]>(
    `SELECT account_name, status, cash_balance_cny, incentive_credit_cny, daily_budget_cap_cny
       FROM ua_ad_accounts
      WHERE id = ?
      LIMIT 1${lockClause}`,
    [accountId],
  );
  if (!accRows[0]) {
    throw new Error(`所绑投放账户 #${accountId} 不存在`);
  }
  const cap = Number(accRows[0].daily_budget_cap_cny || 0);
  const accName = cleanStr(accRows[0].account_name, 128);
  const accStatus = cleanStr(accRows[0].status, 32) as UaAccountStatus;
  const totalBalanceCny = round2(
    Math.max(0, Number(accRows[0].cash_balance_cny || 0)) +
      Math.max(0, Number(accRows[0].incentive_credit_cny || 0)),
  );

  const [sumRows] = await executor.query<mysql.RowDataPacket[]>(
    excludeCampaignId
      ? `SELECT COALESCE(SUM(daily_budget_cny), 0) AS total_budget
           FROM ua_campaigns
          WHERE account_id = ? AND status = 'active' AND id <> ?${lockClause}`
      : `SELECT COALESCE(SUM(daily_budget_cny), 0) AS total_budget
           FROM ua_campaigns
          WHERE account_id = ? AND status = 'active'${lockClause}`,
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
  return { status: accStatus, totalBalanceCny, dailyCapCny: cap };
}

async function checkGameOcpxGate(gameKey: string): Promise<{ ready: boolean; blockingSummary: string }> {
  const ocpx = await getOcpxGateStatus(gameKey, 14).catch(() => null);
  if (!ocpx) {
    return { ready: false, blockingSummary: '无法读取 oCPX 门禁状态（Fail-Closed）' };
  }
  const blocking = (ocpx.checks || [])
    .filter((c) => !c.passed)
    .map((c) => c.label)
    .slice(0, 3)
    .join(' / ');
  return { ready: Boolean(ocpx.ready_for_live), blockingSummary: blocking };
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
  const dailyBudget = round2(cleanNum(input.daily_budget_cny, 200));
  const targetCpi = round2(Math.max(0.2, cleanNum(input.target_cpi_cny, 0.8)));
  const targetD1Roas = round4(Math.max(0.05, cleanNum(input.target_d1_roas, 0.35)));
  const name =
    cleanStr(input.campaign_name, 191) ||
    `${desc?.displayName || gameKey}_${UA_PLATFORM_META[platform].shortLabel}_${poolType === 'test_pool' ? '测款' : '放量'}_${toShanghaiDateKey(now)}`;
  const creativeIds = Array.isArray(input.creative_ids)
    ? input.creative_ids.map((s) => cleanStr(s, 128)).filter(Boolean)
    : [];

  // 后端强制执行单计划硬顶 + oCPX 三绿现金门禁（防止前端绕过预览直接建高额纯现金计划）
  const ocpxGate = await checkGameOcpxGate(gameKey);
  const finCheck = validateCampaignFinancialGuardrails({
    stage: 'create_draft',
    dailyBudgetCny: dailyBudget,
    fundingSource,
    ocpxReady: ocpxGate.ready,
    ocpxBlockingSummary: ocpxGate.blockingSummary,
    accountId: input.account_id || null,
  });
  if (!finCheck.ok) {
    throw new Error(finCheck.error);
  }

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
  action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget' | 'update_bid';
  next_budget_cny?: number;
  next_bid_amount_fen?: number;
  expected_current_budget_cny?: number;
  confirmed?: boolean;
  approval_pin?: string;
  request_ip?: string;
  actor?: string;
  note?: string;
}): Promise<{ campaign: UaCampaignRecord; remote_sync: RemoteCampaignSyncResult }> {
  await ensureUaAdCenterTables();
  if (!params.confirmed) {
    throw new Error('财务安全拦截：所有计划启停、关停、出价与预算变更均须经显式人工二次确认（confirmed=true）');
  }
  // 涉及开投、加预算、调出价或关停的高危资金动作强制校验审批二次口令（若服务端配置了 UA_APPROVAL_PIN）
  if (
    (params.action === 'approve_launch' ||
      params.action === 'scale_budget' ||
      params.action === 'update_bid' ||
      params.action === 'kill') &&
    !verifyApprovalPin(params.approval_pin)
  ) {
    throw new Error('审批二次口令（UA_APPROVAL_PIN）校验失败，拒绝执行高危投放动作');
  }

  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  const actor = cleanStr(params.actor || '负责人', 64);
  const now = Date.now();
  const remoteWriteEnabled = process.env.UA_ENABLE_REMOTE_API_WRITE === '1';

  let existing: UaCampaignRecord;
  let nextStatus: UaCampaignStatus;
  let nextBudget: number;
  let nextBidFen: number | undefined;
  let nextLastScaled: number | null;
  let nextLaunched: number | null;
  let remoteAction: 'activate' | 'pause' | 'kill' | 'scale_budget' | 'update_bid' = 'pause';
  let remoteSync: RemoteCampaignSyncResult;

  try {
    await conn.beginTransaction();
    const [rows] = await conn.query<mysql.RowDataPacket[]>(
      `SELECT * FROM ua_campaigns WHERE id = ? LIMIT 1 FOR UPDATE`,
      [params.id],
    );
    if (!rows[0]) throw new Error('投放计划不存在');
    existing = mapCampaignRow(rows[0]);

    nextStatus = existing.status;
    nextBudget = existing.daily_budget_cny;
    nextLastScaled = existing.last_scaled_at;
    nextLaunched = existing.launched_at;

    if (params.action === 'approve_launch') {
      if (existing.status === 'killed') throw new Error('已止损关停的计划不可重新开启，请新建测试计划');
      const accCheck = await enforceAccountTotalBudgetCap(
        conn,
        existing.account_id,
        existing.daily_budget_cny,
        existing.id,
        true,
      );
      const ocpxGate = await checkGameOcpxGate(existing.game_key);
      const finCheck = validateCampaignFinancialGuardrails({
        stage: 'approve_launch',
        dailyBudgetCny: existing.daily_budget_cny,
        fundingSource: existing.funding_source,
        ocpxReady: ocpxGate.ready,
        ocpxBlockingSummary: ocpxGate.blockingSummary,
        accountId: existing.account_id,
        accountStatus: accCheck.status,
        accountTotalBalanceCny: accCheck.totalBalanceCny,
        remoteWriteEnabled,
      });
      if (!finCheck.ok) throw new Error(finCheck.error);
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
      if (
        params.expected_current_budget_cny !== undefined &&
        params.expected_current_budget_cny > 0 &&
        Math.abs(existing.daily_budget_cny - params.expected_current_budget_cny) > 0.01
      ) {
        throw new Error(
          `防陈旧审批拦截：计划当前日预算已变为 ¥${existing.daily_budget_cny}（审批单生成时为 ¥${params.expected_current_budget_cny}），请刷新后重新核对决策`,
        );
      }
      const candidateBudget = round2(cleanNum(params.next_budget_cny, existing.daily_budget_cny));
      const check = validateBudgetScaleGuardrail({
        currentBudgetCny: existing.daily_budget_cny,
        nextBudgetCny: candidateBudget,
        lastScaledAtMs: existing.last_scaled_at,
        nowMs: now,
      });
      if (!check.ok) throw new Error(check.error);

      const ocpxGate = await checkGameOcpxGate(existing.game_key);
      const finCheck = validateCampaignFinancialGuardrails({
        stage: 'scale_budget',
        dailyBudgetCny: candidateBudget,
        fundingSource: existing.funding_source,
        ocpxReady: ocpxGate.ready,
        ocpxBlockingSummary: ocpxGate.blockingSummary,
        accountId: existing.account_id,
      });
      if (!finCheck.ok) throw new Error(finCheck.error);

      // 无论当前处于在投还是暂停态，扩量一律强制复检账户累计日预算硬顶（事务行锁防并发穿透）
      await enforceAccountTotalBudgetCap(conn, existing.account_id, candidateBudget, existing.id, true);

      nextBudget = candidateBudget;
      if (nextBudget > existing.daily_budget_cny) {
        nextLastScaled = now;
      }
      remoteAction = 'scale_budget';
    } else if (params.action === 'update_bid') {
      if (existing.status === 'killed') throw new Error('已止损关停的计划不可调价');
      const bidFen = Math.round(cleanNum(params.next_bid_amount_fen, 0));
      if (!Number.isFinite(bidFen) || bidFen < 1 || bidFen > 200) {
        throw new Error('出价护栏拦截：单次调价必须在 1~200 分（¥0.01~¥2.00）安全范围内');
      }
      nextBidFen = bidFen;
      remoteAction = 'update_bid';
    }

    const accInfo = await loadAccountCredentials(existing.account_id);
    const activeOp =
      existing.platform === 'tencent_ads'
        ? await resolveActiveTencentUserToken(accInfo.advertiser_id).catch(() => null)
        : null;
    remoteSync = await syncApprovedCampaignToRemote({
      platform: existing.platform,
      advertiserId: accInfo.advertiser_id,
      action: remoteAction,
      remoteCampaignId: existing.remote_campaign_id,
      dailyBudgetCny: nextBudget,
      bidAmountFen: nextBidFen,
      credentials: accInfo.credentials,
      userToken: activeOp?.userToken || null,
    });

    // 若远端写触发了自动续期，立刻持久化最新密文 Token，防止下次调用失效
    if (remoteSync.refreshed_credentials && existing.account_id) {
      await conn
        .query(`UPDATE ua_ad_accounts SET credentials_json = ?, updated_at = ? WHERE id = ?`, [
          encryptCredentialsPayload(remoteSync.refreshed_credentials),
          now,
          existing.account_id,
        ])
        .catch(() => undefined);
    }

    // 严格 Fail-Closed：开启实盘远端写模式时，远端下发失败绝不可假装本地已暂停/已关停/已调预算！
    if (remoteSync.mode === 'live_write' && !remoteSync.synced_remote) {
      await conn.rollback();
      await recordUaAuditLog({
        entity_type: 'campaign',
        entity_id: existing.id,
        action: `${params.action}_remote_failed`,
        actor,
        before: { status: existing.status, daily_budget_cny: existing.daily_budget_cny },
        after: {
          remote_mode: remoteSync.mode,
          remote_error: remoteSync.remote_error || remoteSync.note,
          ...(params.request_ip ? { request_ip: params.request_ip } : {}),
        },
        note: `🚨 P0 远端写失败（已阻断本地状态变更）：${remoteSync.note}`,
      });
      throw new Error(
        `🚨 实盘远端下发失败（已 Fail-Closed 阻断本地假状态变更，请立即前往广告平台人工核查止损）：${remoteSync.remote_error || remoteSync.note}`,
      );
    }

    // 观察模式/未绑远端 ID 时，approve_launch 绝不虚标为投放中 active，改标为 approved_paused
    if (params.action === 'approve_launch' && !remoteSync.synced_remote) {
      nextStatus = 'approved_paused';
      nextLaunched = existing.launched_at;
    }

    const mergedNote = [existing.notes, cleanStr(params.note, 300), `[${actor} ${params.action}] ${remoteSync.note}`]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 1000);

    await conn.query(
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
    const [after] = await conn.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_campaigns WHERE id = ?`, [params.id]);
    await conn.commit();
    const updated = mapCampaignRow(after[0]);
    if (updated.platform === 'tencent_ads' && updated.remote_campaign_id) {
      clearTencentRemoteStatusCache(updated.remote_campaign_id);
    } else if (updated.platform === 'ocean_engine' && updated.remote_campaign_id) {
      clearOceanRemoteStatusCache(updated.remote_campaign_id);
    }

    await recordUaAuditLog({
      entity_type: 'campaign',
      entity_id: updated.id,
      action: params.action,
      actor,
      before: { status: existing.status, daily_budget_cny: existing.daily_budget_cny },
      after: {
        status: updated.status,
        daily_budget_cny: updated.daily_budget_cny,
        ...(nextBidFen !== undefined ? { bid_amount_fen: nextBidFen } : {}),
        synced_remote: remoteSync.synced_remote,
        remote_mode: remoteSync.mode,
        confirmed: true,
        ...(params.request_ip ? { request_ip: params.request_ip } : {}),
      },
      note: remoteSync.note,
    });

    return { campaign: updated, remote_sync: remoteSync };
  } catch (err) {
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    conn.release();
  }
}
