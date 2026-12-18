import crypto from 'node:crypto';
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
import { ingestTencentAdsBusinessInputs } from '../jobs/ingest-tencent-ads';
import { toShanghaiDateKey } from '../time';
import {
  buildTencentUserAuthorizeUrl,
  buildUaOauthAuthorizeUrl,
  captureHourlySpendSnapshots,
  cleanUaPlatform,
  clearTencentRemoteStatusCache,
  completeUaOauthCallback,
  createUaCampaignDraft,
  deleteTencentOperatorSession,
  deleteUaAccount,
  drainAttributionPostbackQueueToUa,
  enrichUaMetricsWithAttribution,
  generateAiCampaignDraft,
  getUaCenterOverview,
  importUaCsvMetrics,
  inspectOceanEngineAccountReadiness,
  listTencentOperatorSessions,
  listUaAuditLogs,
  normalizeTencentUserToken,
  pushCampaignToOceanEngine,
  pushCampaignToTencentAds,
  recordAndDispatchPostback,
  retryFailedUaPostbacks,
  reviewUaDecision,
  runUaAutopilotScan,
  syncOceanEngineLiveMetrics,
  syncTencentAdgroupDailyMetrics,
  syncTencentAdsRawToUaMetrics,
  syncTencentCreativeDailyMetrics,
  syncUaAccountLive,
  transitionUaCampaign,
  upsertTencentOperatorSession,
  upsertUaAccount,
  type UaCredentialsPayload,
} from '../ua-ad-center';

function oauthStateSecret(): string {
  return (
    process.env.UA_CREDENTIALS_SECRET ||
    process.env.GA_BASIC_AUTH_PASSWORD ||
    process.env.GA_ACCESS_PASSWORD ||
    'gameos-ua-oauth-state-v1'
  );
}

function signOperatorState(payload: {
  operator_name: string;
  operator_wechat?: string;
  operator_phone?: string;
  operator_role?: string;
  bound_advertiser_ids?: string[];
  notes?: string;
  ts: number;
}): string {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', oauthStateSecret()).update(raw).digest('base64url').slice(0, 24);
  return `${raw}.${sig}`;
}

function verifyOperatorState(state: string): {
  operator_name: string;
  operator_wechat?: string;
  operator_phone?: string;
  operator_role?: string;
  bound_advertiser_ids?: string[];
  notes?: string;
  ts: number;
} | null {
  const [raw, sig] = String(state || '').split('.');
  if (!raw || !sig) return null;
  const expected = crypto.createHmac('sha256', oauthStateSecret()).update(raw).digest('base64url').slice(0, 24);
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      operator_name?: string;
      operator_wechat?: string;
      operator_phone?: string;
      operator_role?: string;
      bound_advertiser_ids?: string[];
      notes?: string;
      ts?: number;
    };
    // 2 小时有效期，方便发到微信群/私聊给投手扫码
    if (!parsed.ts || Math.abs(Date.now() - parsed.ts) > 120 * 60_000 || !parsed.operator_name) return null;
    return {
      operator_name: parsed.operator_name,
      operator_wechat: parsed.operator_wechat,
      operator_phone: parsed.operator_phone,
      operator_role: parsed.operator_role,
      bound_advertiser_ids: parsed.bound_advertiser_ids,
      notes: parsed.notes,
      ts: parsed.ts,
    };
  } catch {
    return null;
  }
}

function signOauthState(payload: { platform: UaPlatform; accountId?: number | null; ts: number }): string {
  const secret =
    process.env.UA_CREDENTIALS_SECRET ||
    process.env.GA_BASIC_AUTH_PASSWORD ||
    process.env.GA_ACCESS_PASSWORD ||
    'gameos-ua-oauth-state-v1';
  const raw = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(raw).digest('base64url').slice(0, 24);
  return `${raw}.${sig}`;
}

function verifyOauthState(state: string): { platform: UaPlatform; accountId?: number | null; ts: number } | null {
  const [raw, sig] = String(state || '').split('.');
  if (!raw || !sig) return null;
  const secret =
    process.env.UA_CREDENTIALS_SECRET ||
    process.env.GA_BASIC_AUTH_PASSWORD ||
    process.env.GA_ACCESS_PASSWORD ||
    'gameos-ua-oauth-state-v1';
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('base64url').slice(0, 24);
  if (sig !== expected) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      platform: UaPlatform;
      accountId?: number | null;
      ts: number;
    };
    // 30 分钟有效期防重放
    if (!parsed.ts || Math.abs(Date.now() - parsed.ts) > 30 * 60_000) return null;
    return parsed;
  } catch {
    return null;
  }
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parsePositiveIntId(raw: string, label: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`无效的${label} ID`);
  }
  return n;
}

/**
 * GameOS 原生 AI 投放中心（AI UA Hub）REST API 路由（/api/ua/*）。
 */
export async function registerUaAdCenterRoutes(app: FastifyInstance): Promise<void> {
  // 1) 驾驶舱全景数据（KPI、账户、计划、日趋势、AI 待批决策、素材晋升池、oCPX 回传健康度、接入清单）
  app.get('/api/ua/overview', async (request, reply) => {
    try {
      const q = (request.query || {}) as { days?: string; game_key?: string; refresh_remote?: string };
      const data = await getUaCenterOverview({
        days: q.days ? Number(q.days) : 14,
        gameKey: q.game_key || undefined,
        refreshRemote: q.refresh_remote === '1' || q.refresh_remote === 'true',
      });
      return data;
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 2) 投放账户管理（新增/更新，凭证服务端脱敏保存；外部手工接口严禁伪造 connected 状态）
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
        confirmed?: boolean;
        approval_pin?: string;
      };
      const account = await upsertUaAccount({
        ...body,
        confirmed: Boolean(body.confirmed),
        approval_pin: body.approval_pin,
        request_ip: request.ip,
        allowVerifiedStatus: false,
      });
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
      const numericId = parsePositiveIntId(id, '投放账户');
      const body = (request.body || {}) as Record<string, unknown>;
      const account = await upsertUaAccount({
        ...(body as unknown as Parameters<typeof upsertUaAccount>[0]),
        id: numericId,
        confirmed: Boolean(body.confirmed),
        approval_pin: typeof body.approval_pin === 'string' ? body.approval_pin : undefined,
        request_ip: request.ip,
        allowVerifiedStatus: false,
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
    try {
      const { id } = request.params as { id: string };
      const numericId = parsePositiveIntId(id, '投放账户');
      const deleted = await deleteUaAccount(numericId);
      if (!deleted) return reply.code(404).send({ ok: false, error: '投放账户不存在' });
      return { ok: true, deleted: true };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/ua/accounts/:id/sync', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const numericId = parsePositiveIntId(id, '投放账户');
      const res = await syncUaAccountLive(numericId);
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

  // 5) 人工审批流转计划（启动 / 暂停 / 止损关停 / 护栏校验扩量 ≤ +30% 且 ≥ 24h；强校验 confirmed=true）
  app.post('/api/ua/campaigns/:id/transition', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const numericId = parsePositiveIntId(id, '投放计划');
      const body = (request.body || {}) as {
        action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget' | 'update_bid';
        next_budget_cny?: number;
        next_bid_amount_fen?: number;
        expected_current_budget_cny?: number;
        confirmed?: boolean;
        approval_pin?: string;
        actor?: string;
        note?: string;
      };
      const res = await transitionUaCampaign({
        id: numericId,
        action: body.action,
        next_budget_cny: body.next_budget_cny,
        next_bid_amount_fen: body.next_bid_amount_fen,
        expected_current_budget_cny: body.expected_current_budget_cny,
        confirmed: Boolean(body.confirmed),
        approval_pin: body.approval_pin,
        request_ip: request.ip,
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

  // 9) 审批 AI 决策卡（批准并原子化执行，强校验 confirmed=true，或驳回）
  app.post('/api/ua/decisions/:id/review', async (request, reply) => {
    try {
      const { id } = request.params as { id: string };
      const numericId = parsePositiveIntId(id, 'AI 决策单');
      const body = (request.body || {}) as {
        decision: 'approve' | 'reject';
        confirmed?: boolean;
        approval_pin?: string;
        actor?: string;
        note?: string;
      };
      const res = await reviewUaDecision({
        id: numericId,
        decision: body.decision === 'reject' ? 'reject' : 'approve',
        confirmed: Boolean(body.confirmed),
        approval_pin: body.approval_pin,
        request_ip: request.ip,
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

  // 11) 一键打通实时数据：拉取腾讯广告最新日报 -> 写入台账 + 拉取巨量引擎 OpenAPI v3.0 日报 + 真实归因次留/收入回填
  app.post('/api/ua/metrics/sync-live', async (request, reply) => {
    try {
      const body = (request.body || {}) as { days?: number };
      const days = Math.max(1, Math.min(90, Number(body.days) || 14));
      const toDate = toShanghaiDateKey(Date.now());
      const fromDate = toShanghaiDateKey(Date.now() - (days - 1) * 86_400_000);
      const tencentIngest = await ingestTencentAdsBusinessInputs({ fromDate, toDate }).catch((err) => ({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }));
      await syncTencentAdgroupDailyMetrics(days).catch(() => ({ accounts_scanned: 0, rows_saved: 0 }));
      const [tencentSync, oceanSync, creativeSync] = await Promise.all([
        syncTencentAdsRawToUaMetrics(days),
        syncOceanEngineLiveMetrics(days),
        syncTencentCreativeDailyMetrics(days).catch(() => ({ accounts_scanned: 0, rows_upserted: 0 })),
      ]);
      clearTencentRemoteStatusCache();
      const [attrEnrich] = await Promise.all([
        enrichUaMetricsWithAttribution(days),
        captureHourlySpendSnapshots().catch(() => ({ captured: 0 })),
      ]);
      return {
        ok: true,
        tencent_ingest: tencentIngest,
        tencent_sync: tencentSync,
        ocean_sync: oceanSync,
        creative_sync: creativeSync,
        attribution_enrich: attrEnrich,
      };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 12) 消费真实归因 postback_queue 并执行失败回传指数退避重试
  app.post('/api/ua/postbacks/drain-queue', async (request, reply) => {
    try {
      const body = (request.body || {}) as { limit?: number };
      const [drained, retried] = await Promise.all([
        drainAttributionPostbackQueueToUa(body.limit || 50),
        retryFailedUaPostbacks(30),
      ]);
      return { ok: true, drained, retried };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 13) 财务与审批审计流水查询
  app.get('/api/ua/audit-logs', async (request, reply) => {
    try {
      const q = (request.query || {}) as { limit?: string };
      const logs = await listUaAuditLogs(q.limit ? Number(q.limit) : 40);
      return { ok: true, logs };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 14) 腾讯广告 / 巨量引擎 OAuth2 一键授权链接与回调换 Token
  app.get('/api/ua/oauth/:platform/url', async (request, reply) => {
    const { platform: rawPlat } = request.params as { platform: string };
    const q = (request.query || {}) as { account_id?: string };
    const platform = cleanUaPlatform(rawPlat);
    const publicBase = String(process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/$/, '');
    const redirectUri = `${publicBase}/api/ua/oauth/${platform}/callback`;
    const clientId =
      platform === 'tencent_ads'
        ? String(process.env.TENCENT_ADS_CLIENT_ID || '').trim()
        : String(process.env.OCEAN_ENGINE_APP_ID || '').trim();
    const state = signOauthState({
      platform,
      accountId: q.account_id ? Number(q.account_id) : null,
      ts: Date.now(),
    });
    const built = buildUaOauthAuthorizeUrl({ platform, clientId, redirectUri, state });
    if (!built.ok) {
      return reply.code(400).send({ ok: false, error: built.error, redirect_uri: redirectUri });
    }
    return { ok: true, authorize_url: built.authorize_url, redirect_uri: redirectUri };
  });

  app.get('/api/ua/oauth/:platform/callback', async (request, reply) => {
    const { platform: rawPlat } = request.params as { platform: string };
    const q = (request.query || {}) as { authorization_code?: string; auth_code?: string; code?: string; state?: string };
    const platform = cleanUaPlatform(rawPlat);
    const verified = verifyOauthState(q.state || '');
    if (!verified || verified.platform !== platform) {
      return reply.code(400).send({ ok: false, error: 'OAuth state 校验失败或已过期，请从 GameOS 重新发起授权' });
    }
    const authCode = String(q.authorization_code || q.auth_code || q.code || '').trim();
    if (!authCode) {
      return reply.code(400).send({ ok: false, error: '回调缺少授权码 authorization_code / auth_code' });
    }
    const publicBase = String(process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/$/, '');
    const redirectUri = `${publicBase}/api/ua/oauth/${platform}/callback`;
    const result = await completeUaOauthCallback({
      platform,
      authCode,
      redirectUri,
      accountId: verified.accountId || null,
    });
    if (!result.ok) {
      return reply.code(400).send(result);
    }
    return reply.type('text/html; charset=utf-8').send(
      `<!doctype html><meta charset="utf-8"><title>GameOS 投放授权成功</title><body style="font-family:system-ui;background:#0b1220;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="background:#111c30;border:1px solid #1e3a5f;border-radius:14px;padding:28px 36px;max-width:460px;text-align:center"><h2 style="color:#34d399;margin-top:0">✅ 投放账户授权成功</h2><p>${escapeHtml(result.message)}</p><p style="font-size:13px;color:#94a3b8">凭证已采用 AES-256-GCM 加密写入 GameOS，可直接关闭本页并返回「🎯 AI 投放中心」刷新查看。</p></div></body>`,
    );
  });

  // 15) 腾讯广告 15 天投手实名认证托管（录入投手资料 + 生成官方微信扫码实名链接 + 回调入库 + 删除）
  app.get('/api/ua/tencent/operators', async (_request, reply) => {
    try {
      const operators = await listTencentOperatorSessions();
      return { ok: true, operators };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/ua/tencent/operators/auth-url', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        operator_name?: string;
        operator_wechat?: string;
        operator_phone?: string;
        operator_role?: string;
        bound_advertiser_ids?: string[];
        notes?: string;
      };
      const operatorName = String(body.operator_name || '').trim();
      if (!operatorName) {
        return reply.code(400).send({ ok: false, error: '请填写投手姓名或花名（如：张三 / 投放小王）' });
      }
      // 先落库登记投手详细信息（user_status=0 待扫码），扫码回调回来后自动升级为 user_status=2 并写入加密 15 天令牌
      const saved = await upsertTencentOperatorSession({
        operator_name: operatorName,
        operator_wechat: body.operator_wechat,
        operator_phone: body.operator_phone,
        operator_role: body.operator_role || 'media_buyer',
        bound_advertiser_ids: body.bound_advertiser_ids || [],
        user_status: 0,
        notes: body.notes,
        actor: 'owner',
      });

      const publicBase = String(process.env.GA_PUBLIC_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/$/, '');
      const redirectUri = `${publicBase}/api/ua/oauth/tencent_ads/user-token-callback`;
      const state = signOperatorState({
        operator_name: saved.operator_name,
        operator_wechat: saved.operator_wechat,
        operator_phone: saved.operator_phone,
        operator_role: saved.operator_role,
        bound_advertiser_ids: saved.bound_advertiser_ids,
        notes: saved.notes,
        ts: Date.now(),
      });
      const built = buildTencentUserAuthorizeUrl({ redirectUri, state });
      if (!built.ok) {
        return reply.code(400).send(built);
      }
      return {
        ok: true,
        operator: saved,
        authorize_url: built.authorize_url,
        redirect_uri: redirectUri,
        share_message: `【GameOS 腾讯广告投手实名授权】请用已绑定腾讯广告户的微信点开此链接完成实名扫码（2小时内有效，扫一次管15天）：${built.authorize_url}`,
      };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/ua/tencent/operators/manual-bind', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        operator_name?: string;
        operator_wechat?: string;
        operator_phone?: string;
        operator_role?: string;
        bound_advertiser_ids?: string[];
        user_token?: string;
        callback_url?: string;
        expire_time?: number;
        notes?: string;
      };
      let token = String(body.user_token || '').trim();
      let expireSec = body.expire_time ? Number(body.expire_time) : null;
      let userStatus = 2;
      if (!token && body.callback_url) {
        try {
          const u = new URL(body.callback_url.trim());
          token = u.searchParams.get('user_token') || '';
          const expRaw = u.searchParams.get('expire_time');
          if (expRaw && Number(expRaw) > 0) expireSec = Number(expRaw);
          const stRaw = u.searchParams.get('user_status');
          if (stRaw !== null && stRaw !== '') userStatus = Number(stRaw);
        } catch {
          return reply.code(400).send({ ok: false, error: '回调链接格式无效，请粘贴完整回调 URL 或直接粘贴 user_token' });
        }
      }
      token = normalizeTencentUserToken(token);
      if (!token || token.length < 16) {
        return reply.code(400).send({ ok: false, error: '缺少有效的 user_token（至少 16 位）' });
      }
      const saved = await upsertTencentOperatorSession({
        operator_name: String(body.operator_name || '').trim() || '腾讯主投手',
        operator_wechat: body.operator_wechat,
        operator_phone: body.operator_phone,
        operator_role: body.operator_role || 'media_buyer',
        bound_advertiser_ids: body.bound_advertiser_ids || [],
        user_status: userStatus,
        user_token: token,
        expire_time_sec: expireSec,
        notes: body.notes,
        actor: 'owner',
      });
      return { ok: true, operator: saved };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/ua/tencent/operators/:id', async (request, reply) => {
    try {
      const id = parsePositiveIntId((request.params as { id: string }).id, '投手会话');
      const deleted = await deleteTencentOperatorSession(id);
      if (!deleted) return reply.code(404).send({ ok: false, error: '投手会话不存在' });
      return { ok: true, deleted: true };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 腾讯广告官方实名组件回调（免 Basic Auth，由 HMAC-SHA256 state 验签防伪造）
  app.get('/api/ua/oauth/tencent_ads/user-token-callback', async (request, reply) => {
    const q = (request.query || {}) as {
      state?: string;
      user_status?: string;
      user_token?: string;
      expire_time?: string;
    };
    const verified = verifyOperatorState(q.state || '');
    if (!verified) {
      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>链接已过期</title><body style="font-family:system-ui;background:#0b1220;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px"><div style="background:#111c30;border:1px solid #7f1d1d;border-radius:14px;padding:24px 28px;max-width:420px;text-align:center"><h2 style="color:#f87171;margin-top:0">⚠️ 扫码链接校验失败或已过期</h2><p style="font-size:14px;line-height:1.6">该实名授权链接已超过 2 小时或签名无效，请回到 GameOS「账号与密钥中心 → 投放投手」重新生成链接再扫码。</p></div></body>`,
        );
    }

    const userStatus = Number(q.user_status ?? 0);
    const decodedToken = normalizeTencentUserToken(q.user_token || '');
    const expireSec = q.expire_time && Number(q.expire_time) > 0 ? Number(q.expire_time) : null;

    if (userStatus !== 2 || !decodedToken) {
      const reason =
        userStatus === 0
          ? '未找到对应腾讯广告员工账号，请确认所扫微信号已绑定腾讯广告投放户（如 80675251）。'
          : userStatus === 1
            ? '该员工账号尚未在腾讯广告完成实名认证，请先在腾讯广告后台完成实名后再重新扫码。'
            : `腾讯返回状态 user_status=${userStatus}，未下发有效 user_token。`;
      await upsertTencentOperatorSession({
        operator_name: verified.operator_name,
        operator_wechat: verified.operator_wechat,
        operator_phone: verified.operator_phone,
        operator_role: verified.operator_role,
        bound_advertiser_ids: verified.bound_advertiser_ids,
        user_status: userStatus,
        notes: reason,
        actor: verified.operator_name,
      }).catch(() => undefined);
      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>实名状态未通过</title><body style="font-family:system-ui;background:#0b1220;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px"><div style="background:#111c30;border:1px solid #92400e;border-radius:14px;padding:24px 28px;max-width:440px;text-align:center"><h2 style="color:#fbbf24;margin-top:0">⚠️ 腾讯实名校验未通过</h2><p style="font-size:14px;line-height:1.6">${escapeHtml(reason)}</p></div></body>`,
        );
    }

    const saved = await upsertTencentOperatorSession({
      operator_name: verified.operator_name,
      operator_wechat: verified.operator_wechat,
      operator_phone: verified.operator_phone,
      operator_role: verified.operator_role,
      bound_advertiser_ids: verified.bound_advertiser_ids,
      user_status: 2,
      user_token: decodedToken,
      expire_time_sec: expireSec,
      notes: verified.notes || '已通过官方实名扫码接入 GameOS 闭环投放',
      actor: verified.operator_name,
    });
    const expStr = saved.expire_time_ms
      ? new Date(saved.expire_time_ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
      : '15 天后';

    return reply
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GameOS 投手实名授权成功</title><body style="font-family:system-ui;background:#0b1220;color:#e2e8f0;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:16px"><div style="background:#111c30;border:1px solid #065f46;border-radius:14px;padding:28px 32px;max-width:440px;text-align:center"><h2 style="color:#34d399;margin-top:0">✅ 腾讯广告投手实名已接入 GameOS</h2><p style="font-size:15px">投手：<b>${escapeHtml(saved.operator_name)}</b></p><p style="font-size:13px;color:#94a3b8;line-height:1.6">15 天实名令牌（${escapeHtml(saved.user_token_masked)}）已通过 AES-256-GCM 加密托管至 GameOS「账号与密钥中心」，有效期至 <b>${escapeHtml(expStr)}</b>。<br/>现在可以直接关闭本页，回到 GameOS AI 投放中心一键闭环推腾讯建组、挂视频与 AI 自动优化！</p></div></body>`,
      );
  });

  // 16) 巨量引擎只读投放就绪度体检（主体解封态、余额、抖音小游戏资产与既有项目，严格零写零消耗）
  app.get('/api/ua/ocean/readiness/:accountId', async (request, reply) => {
    try {
      const accountId = parsePositiveIntId((request.params as { accountId: string }).accountId, '巨量账户');
      const q = (request.query || {}) as { game_key?: string };
      const report = await inspectOceanEngineAccountReadiness(accountId, q.game_key || undefined);
      return report;
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 17) 一键闭环推送草稿计划至远端广告平台（按平台自动分发至腾讯广告或巨量引擎 v3.0；默认建暂停态 ¥0 消耗）
  app.post('/api/ua/campaigns/:id/push-remote', async (request, reply) => {
    try {
      const id = parsePositiveIntId((request.params as { id: string }).id, '计划');
      const body = (request.body || {}) as {
        platform?: UaPlatform;
        confirmed?: boolean;
        approval_pin?: string;
        launch_active?: boolean;
        bid_amount_fen?: number;
        bid_amount_cny?: number;
        roi_goal?: number;
        ad_descriptions?: string[];
        ad_titles?: string[];
        actor?: string;
      };
      let targetPlatform = body.platform;
      if (!targetPlatform) {
        const pool = await (await import('../db')).getMysqlPool();
        const [rows] = await pool.query<Array<{ platform?: string }> & import('mysql2/promise').RowDataPacket[]>(
          `SELECT platform FROM ua_campaigns WHERE id = ? LIMIT 1`,
          [id],
        );
        if (rows[0]?.platform) targetPlatform = cleanUaPlatform(rows[0].platform);
      }
      if (targetPlatform === 'ocean_engine') {
        const result = await pushCampaignToOceanEngine({
          campaignId: id,
          confirmed: Boolean(body.confirmed),
          approvalPin: body.approval_pin,
          launchActive: Boolean(body.launch_active),
          bidAmountCny: body.bid_amount_cny,
          roiGoal: body.roi_goal,
          adTitles: body.ad_titles || body.ad_descriptions,
          actor: body.actor,
        });
        return result;
      }
      const result = await pushCampaignToTencentAds({
        campaignId: id,
        confirmed: Boolean(body.confirmed),
        approvalPin: body.approval_pin,
        launchActive: Boolean(body.launch_active),
        bidAmountFen: body.bid_amount_fen,
        roiGoal: body.roi_goal,
        adDescriptions: body.ad_descriptions,
        actor: body.actor,
      });
      return result;
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/ua/campaigns/:id/push-remote-ocean', async (request, reply) => {
    try {
      const id = parsePositiveIntId((request.params as { id: string }).id, '计划');
      const body = (request.body || {}) as {
        confirmed?: boolean;
        approval_pin?: string;
        launch_active?: boolean;
        bid_amount_cny?: number;
        roi_goal?: number;
        ad_titles?: string[];
        actor?: string;
      };
      const result = await pushCampaignToOceanEngine({
        campaignId: id,
        confirmed: Boolean(body.confirmed),
        approvalPin: body.approval_pin,
        launchActive: Boolean(body.launch_active),
        bidAmountCny: body.bid_amount_cny,
        roiGoal: body.roi_goal,
        adTitles: body.ad_titles,
        actor: body.actor,
      });
      return result;
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
