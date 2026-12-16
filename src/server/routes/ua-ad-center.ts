import type { FastifyInstance } from 'fastify';
import type {
  UaAccountAuthMode,
  UaAccountStatus,
  UaBidStrategy,
  UaFundingSource,
  UaPlatform,
  UaPoolType,
  UaPostbackEventType,
} from '../../shared/ua-ad-center';
import {
  cleanUaPlatform,
  createUaCampaignDraft,
  deleteUaAccount,
  generateAiCampaignDraft,
  getUaCenterOverview,
  importUaCsvMetrics,
  recordAndDispatchPostback,
  reviewUaDecision,
  runUaAutopilotScan,
  syncUaAccountLive,
  transitionUaCampaign,
  upsertUaAccount,
} from '../ua-ad-center-db';
import type { UaCredentialsPayload } from '../ua-channel-adapters';

/**
 * GameOS 原生 AI 投放中心（AI UA Hub）REST API 路由（/api/ua/*）。
 */
export async function registerUaAdCenterRoutes(app: FastifyInstance): Promise<void> {
  // 1) 驾驶舱全景数据（KPI、账户、计划、日趋势、AI 待批决策、素材晋升池、oCPX 回传健康度、接入清单）
  app.get('/api/ua/overview', async (request, reply) => {
    try {
      const q = (request.query || {}) as { days?: string; game_key?: string };
      const data = await getUaCenterOverview({
        days: q.days ? Number(q.days) : 14,
        gameKey: q.game_key || undefined,
      });
      return data;
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 2) 投放账户管理（新增/更新，凭证服务端脱敏保存）
  app.post('/api/ua/accounts', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        id?: number;
        platform: UaPlatform;
        account_name: string;
        advertiser_id?: string;
        auth_mode?: UaAccountAuthMode;
        status?: UaAccountStatus;
        cash_balance_cny?: number;
        incentive_credit_cny?: number;
        daily_budget_cap_cny?: number;
        auto_emergency_pause?: boolean;
        credentials?: UaCredentialsPayload;
        notes?: string;
      };
      const account = await upsertUaAccount(body);
      return { ok: true, account };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/ua/accounts/:id', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const body = (request.body || {}) as Record<string, unknown>;
      const account = await upsertUaAccount({
        ...(body as unknown as Parameters<typeof upsertUaAccount>[0]),
        id: Number(id),
      });
      return { ok: true, account };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/ua/accounts/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const deleted = await deleteUaAccount(Number(id));
    if (!deleted) return reply.code(404).send({ ok: false, error: '投放账户不存在' });
    return { ok: true, deleted: true };
  });

  app.post('/api/ua/accounts/:id/sync', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const res = await syncUaAccountLive(Number(id));
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 3) AI 智能建单预览（读取实时 LTV / eCPM / oCPX 三绿门禁输出结构化 PAUSED 草案）
  app.post('/api/ua/campaigns/ai-draft', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        game_key: string;
        platform: UaPlatform;
        pool_type?: UaPoolType;
        funding_source?: UaFundingSource;
        daily_budget_cny?: number;
        creative_ids?: string[];
      };
      const res = await generateAiCampaignDraft(body);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 4) 保存投放计划草案（永远 Draft-Only PAUSED）
  app.post('/api/ua/campaigns', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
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
      };
      const campaign = await createUaCampaignDraft(body);
      return { ok: true, campaign };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 5) 人工审批流转计划（启动 / 暂停 / 止损关停 / 护栏校验扩量 ≤ +30% 且 ≥ 24h）
  app.post('/api/ua/campaigns/:id/transition', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const body = (request.body || {}) as {
        action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget';
        next_budget_cny?: number;
        actor?: string;
        note?: string;
      };
      const res = await transitionUaCampaign({
        id: Number(id),
        action: body.action,
        next_budget_cny: body.next_budget_cny,
        actor: body.actor,
        note: body.note,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 6) 一键将内容管线赢家素材晋升为测款池 PAUSED 计划草案
  app.post('/api/ua/creatives/promote', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        game_key: string;
        creative_id: string;
        platform?: UaPlatform;
        funding_source?: UaFundingSource;
        daily_budget_cny?: number;
        account_id?: number | null;
        actor?: string;
      };
      const platform = cleanUaPlatform(body.platform || 'tencent_ads');
      const { draft, ocpx_gate } = await generateAiCampaignDraft({
        game_key: body.game_key,
        platform,
        pool_type: 'test_pool',
        funding_source:
          body.funding_source || (platform === 'tencent_ads' || platform === 'wx_mp_boost' ? 'incentive_credit' : 'cash'),
        daily_budget_cny: body.daily_budget_cny ?? 200,
        creative_ids: body.creative_id ? [body.creative_id] : [],
      });
      const campaign = await createUaCampaignDraft({
        account_id: body.account_id || null,
        platform: draft.platform,
        game_key: draft.game_key,
        campaign_name: draft.campaign_name,
        pool_type: draft.pool_type,
        funding_source: draft.funding_source,
        bid_strategy: draft.bid_strategy,
        target_cpi_cny: draft.target_cpi_cny,
        target_d1_roas: draft.target_d1_roas,
        daily_budget_cny: draft.daily_budget_cny,
        creative_ids: draft.creative_ids,
        targeting: draft.targeting,
        ocpx_gate_snapshot: ocpx_gate,
        notes: `由内容管线爆款素材 ${body.creative_id} 一键晋升至测款池`,
        created_by: body.actor || 'AI 投放中心',
      });
      return { ok: true, campaign, draft };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 7) 腾讯广告 / 巨量引擎 CSV 报表一键导入并同步全局成本总账
  app.post('/api/ua/metrics/import-csv', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        platform: UaPlatform;
        game_key: string;
        account_id?: number | null;
        campaign_id?: number | null;
        csv_text: string;
        sync_cost_ledger?: boolean;
      };
      const res = await importUaCsvMetrics(body);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 8) 48h AI 盯盘巡检（自动产出 KILL / SCALE / REFRESH / PROMOTE 审批卡片）
  app.post('/api/ua/autopilot/scan', async (_request, reply) => {
    try {
      const res = await runUaAutopilotScan();
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 9) 审批 AI 决策卡（批准并原子化执行，或驳回）
  app.post('/api/ua/decisions/:id/review', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const body = (request.body || {}) as {
        decision: 'approve' | 'reject';
        actor?: string;
        note?: string;
      };
      const res = await reviewUaDecision({
        id: Number(id),
        decision: body.decision === 'reject' ? 'reject' : 'approve',
        actor: body.actor,
        note: body.note,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 10) 服务端 oCPX 转化回传上报与自检（dry_run / live 自动按凭证切换）
  app.post('/api/ua/postbacks/dispatch', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        platform: UaPlatform;
        game_key: string;
        account_id?: number | null;
        openid?: string;
        click_id?: string;
        gdt_vid?: string;
        event_type: UaPostbackEventType;
        event_value_cny?: number;
        force_dry_run?: boolean;
      };
      const res = await recordAndDispatchPostback(body);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
