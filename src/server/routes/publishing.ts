import type { FastifyInstance } from 'fastify';

import { ALL_GAMES, resolveCanonicalGameKey } from '../../shared/games';
import { CHANNEL_GROUP_META, WECHAT_SCENE_MAP } from '../../shared/publishing';
import {
  bindCreativeToCreators,
  deleteChannelCost,
  deleteGiftCodeMap,
  deleteMatrixCrossPromoRule,
  deletePromoCreative,
  evolveCreativeVariant,
  getActiveClientCrossPromo,
  getCreativeAssetHubOverview,
  getOcpxGateStatus,
  getPublishingDigest,
  getPublishingPortfolioOverview,
  getStudioMatrixOverview,
  insertChannelCosts,
  listChannelCosts,
  listCreatorKitHubCreativesByGame,
  listGiftCodeMaps,
  listMatrixCrossPromoRules,
  listPromoCreatives,
  listPublishingDecisionCards,
  markCreativesDistributedToTrack,
  reviewPublishingDecisionCard,
  runGiftCodeBackfillForGame,
  seedPilotMatrixRules,
  syncCreativeHubFromUpstreamTracks,
  upsertGiftCodeMaps,
  upsertMatrixCrossPromoRule,
  upsertPromoCreatives,
  upsertPublishingDecisionCard,
  type UpsertChannelCostInput,
  type UpsertDecisionCardInput,
  type UpsertGiftCodeInput,
  type UpsertMatrixRuleInput,
  type UpsertPromoCreativeInput,
} from '../publishing-db';
import { createUaCampaignDraft, generateAiCampaignDraft } from '../ua-ad-center-db';
import type { CreativeAssetRole } from '../../shared/creative-hub';
import type { UaPlatform } from '../../shared/ua-ad-center';
import { recomputeAttribution } from '../metrics/attribution';
import {
  batchApproveWxChannelsJobs,
  claimNextWxChannelsJob,
  consumeWxChannelsVerifyCommand,
  createWxChannelsJob,
  deleteWxChannelsContentPiece,
  deleteWxChannelsJob,
  getWxChannelsJob,
  getWxChannelsOverview,
  previewStaggeredBatchSchedule,
  publishPieceAcrossAllPlatforms,
  recoverAllOnlinePlatformsOverdueJobs,
  reviewAndDispatchWxChannelsJob,
  sanitizeXiaohongshuQueueJobs,
  submitWxChannelsVerifyCommand,
  updateWxChannelsJobDraft,
  updateWxChannelsJobProgress,
  upsertWxChannelsAccountSync,
  WxChannelsError,
  type CreateWxChannelsJobInput,
  type PublishPieceAllPlatformsInput,
  type ReviewWxChannelsJobInput,
  type UpdateWxChannelsJobDraftInput,
  type UpdateWxChannelsJobProgressInput,
  type UpsertWxChannelsAccountInput,
} from '../wx-channels-db';
import {
  generateTier0PlatformCopy,
  type GenerateCopyInput,
} from '../publishing-copywriter';
import {
  getWxCpsOverview,
  listWxCpsSceneConfigsMap,
  upsertWxCpsSyncBatch,
  type WxCpsSyncGamePayload,
} from '../wx-cps-db';
import {
  buildPublicCreatorKitPayload,
  listPublicCreatorKitCatalog,
  renderPublicCreatorKitHtml,
  renderPublicCreatorKitIndexHtml,
} from '../creator-kit';
import {
  batchBlastCreatorIcebreakers,
  batchUpsertCreatorOutreach,
  cancelQueuedCreatorDms,
  claimNextCreatorDmJob,
  claimNextCreatorReplyMessage,
  completeCreatorDmJob,
  completeCreatorReplyMessage,
  deleteCreatorOutreach,
  getCreatorMessages,
  getCreatorOutreachOverview,
  getCreatorPartnerContact,
  getPublishingExposureFunnel,
  getStudioEcosystemAudit,
  purgeFakeTemplateCreators,
  queueCreatorDirectDm,
  queueCreatorReplyMessage,
  refreshCreatorAiDraft,
  saveCreatorPartnerContact,
  syncCreatorInboxBatch,
  updateDmAutopilotPolicy,
  upsertCreatorOutreach,
  type BatchBlastCreatorInput,
  type SyncInboxThreadInput,
  type UpsertCreatorOutreachInput,
} from '../publishing-ecosystem';
import {
  getLatestStudioAutopilotBrief,
  runDailyStudioAutopilotBrief,
} from '../publishing-autopilot';
import { getMobilePublishingBrief } from '../publishing-mobile-brief';

function pickGameKey(queryOrBody: { game_key?: string; game?: string } | undefined): string {
  const raw = queryOrBody?.game_key || queryOrBody?.game || '';
  return raw ? resolveCanonicalGameKey(raw) : ALL_GAMES[0]?.gameKey || 'biehuang';
}

/**
 * 全渠道发行归因与资产台账接口（/api/publishing/*）：
 * - 对齐 game-skills/30-pub/publishing-attribution-loop 四轨归因协议；
 * - 同时服务 Web「发行中心」、外部 AI Agent（Antigravity Skills）及 generate_pub_review.py。
 */
export async function registerPublishingRoutes(app: FastifyInstance): Promise<void> {
  // 0) 微信 scene 语义字典与 7 大渠道组枚举（兼容 /api/publishing/scenes）
  app.get('/api/publishing/scenes', async () => ({
    ok: true,
    channel_groups: Object.fromEntries(
      Object.entries(CHANNEL_GROUP_META).map(([k, v]) => [k, v.label]),
    ),
    scenes: WECHAT_SCENE_MAP,
  }));

  // 0.5) 全公司 15 游发行大盘总览（老板视角默认入口：一次汇总全公司新增/活跃/实结收入/每百名新客产值/CPS/渠道结构）
  app.get('/api/publishing/portfolio', async (request, reply) => {
    const q = (request.query || {}) as {
      from?: string;
      to?: string;
      days?: string;
    };
    try {
      return await getPublishingPortfolioOverview({
        fromDate: q.from,
        toDate: q.to,
        days: q.days ? Number(q.days) : undefined,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 1) 全渠道发行总账（7 大渠道组 Blended ROAS + 创意基因排行 + 口令码染色 + oCPX 门禁）
  app.get('/api/publishing/digest', async (request, reply) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      from?: string;
      to?: string;
      days?: string;
    };
    const gameKey = pickGameKey(q);
    try {
      return await getPublishingDigest({
        gameKey,
        fromDate: q.from,
        toDate: q.to,
        days: q.days ? Number(q.days) : undefined,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 2) 创意基因台账（promo_creatives）查询与批量/单条登记
  app.get('/api/publishing/creatives', async (request) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      status?: string;
      channel_group?: string;
      limit?: string;
    };
    const items = await listPromoCreatives({
      gameKey: q.game_key || q.game,
      status: q.status,
      channelGroup: q.channel_group,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    return { ok: true, count: items.length, creatives: items };
  });

  app.post('/api/publishing/creatives', async (request, reply) => {
    const body = request.body as
      | UpsertPromoCreativeInput
      | UpsertPromoCreativeInput[]
      | { game_key?: string; game?: string; creatives?: UpsertPromoCreativeInput[]; items?: UpsertPromoCreativeInput[] }
      | undefined;
    try {
      let items: UpsertPromoCreativeInput[] = [];
      let defaultGameKey: string | undefined;
      if (Array.isArray(body)) {
        items = body;
      } else if (body && Array.isArray((body as { creatives?: unknown }).creatives)) {
        items = (body as { creatives: UpsertPromoCreativeInput[] }).creatives;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && Array.isArray((body as { items?: unknown }).items)) {
        items = (body as { items: UpsertPromoCreativeInput[] }).items;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && typeof body === 'object') {
        items = [body as UpsertPromoCreativeInput];
      }
      if (items.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供至少 1 条创意记录（creative_id + game_key）' });
      }
      const res = await upsertPromoCreatives(items, defaultGameKey);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/creatives/:gameKey/:creativeId', async (request, reply) => {
    const { gameKey, creativeId } = request.params as { gameKey: string; creativeId: string };
    const deleted = await deletePromoCreative(gameKey, creativeId);
    if (!deleted) {
      return reply.code(404).send({ ok: false, error: '创意记录不存在' });
    }
    return { ok: true, deleted: true };
  });

  // 2.5) 🧱 统一素材资产母库（Creative-First Foundational Asset Hub：官号 × 达人 × 投放三轨全景 + 演化）
  app.get('/api/publishing/creative-hub/overview', async (request, reply) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      status?: string;
      asset_role?: string;
      track?: string;
      search?: string;
      days?: string;
      auto_sync?: string;
    };
    try {
      const trackVal =
        q.track === 'official' || q.track === 'creator' || q.track === 'ua' || q.track === 'gap'
          ? q.track
          : 'all';
      return await getCreativeAssetHubOverview({
        gameKey: q.game_key || q.game,
        status: q.status,
        assetRole: q.asset_role,
        track: trackVal,
        search: q.search,
        days: q.days ? Number(q.days) : undefined,
        autoSync: q.auto_sync === '1' || q.auto_sync === 'true',
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/creative-hub/toggle-tracks', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      creative_id?: string;
      creative_ids?: string[];
      distribute_official?: boolean;
      distribute_creator_kit?: boolean;
      distribute_paid_ua?: boolean;
    };
    try {
      const ids = Array.isArray(body.creative_ids)
        ? body.creative_ids
        : body.creative_id
          ? [body.creative_id]
          : [];
      if (ids.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供 creative_id 或 creative_ids' });
      }
      const updated = await markCreativesDistributedToTrack({
        game_key: body.game_key,
        creative_ids: ids,
        distribute_official: body.distribute_official,
        distribute_creator_kit: body.distribute_creator_kit,
        distribute_paid_ua: body.distribute_paid_ua,
      });
      return { ok: true, updated };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/creative-hub/evolve', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      parent_creative_id?: string;
      new_creative_id?: string;
      title?: string;
      hook_type?: string;
      visual_style?: string;
      evolution_note?: string;
      preview_url?: string;
      cover_url?: string;
      script_summary?: string;
      asset_role?: CreativeAssetRole;
      distribute_official?: boolean;
      distribute_creator_kit?: boolean;
      distribute_paid_ua?: boolean;
    };
    try {
      if (!body.game_key || !body.parent_creative_id) {
        return reply.code(400).send({ ok: false, error: '请提供 game_key 与 parent_creative_id' });
      }
      const creative = await evolveCreativeVariant({
        game_key: body.game_key,
        parent_creative_id: body.parent_creative_id,
        new_creative_id: body.new_creative_id,
        title: body.title,
        hook_type: body.hook_type,
        visual_style: body.visual_style,
        evolution_note: body.evolution_note,
        preview_url: body.preview_url,
        cover_url: body.cover_url,
        script_summary: body.script_summary,
        asset_role: body.asset_role,
        distribute_official: body.distribute_official,
        distribute_creator_kit: body.distribute_creator_kit,
        distribute_paid_ua: body.distribute_paid_ua,
      });
      return { ok: true, creative };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/creative-hub/sync-from-channels', async (_request, reply) => {
    try {
      const res = await syncCreativeHubFromUpstreamTracks();
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/creative-hub/bind-creators', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      creative_id?: string;
      creator_ids?: number[];
      also_open_creator_kit?: boolean;
    };
    try {
      if (!body.game_key || !body.creative_id || !Array.isArray(body.creator_ids) || body.creator_ids.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供 game_key、creative_id 与至少 1 位达人 ID' });
      }
      const res = await bindCreativeToCreators({
        game_key: body.game_key,
        creative_id: body.creative_id,
        creator_ids: body.creator_ids,
        also_open_creator_kit: body.also_open_creator_kit,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/creative-hub/dispatch-ua', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      creative_id?: string;
      platform?: UaPlatform;
      daily_budget_cny?: number;
      actor?: string;
    };
    try {
      if (!body.game_key || !body.creative_id) {
        return reply.code(400).send({ ok: false, error: '请提供 game_key 与 creative_id' });
      }
      const canonical = resolveCanonicalGameKey(body.game_key);
      const platform: UaPlatform =
        body.platform || (canonical === 'petTower' || canonical === 'huahua' ? 'ocean_engine' : 'tencent_ads');
      const generated = await generateAiCampaignDraft({
        game_key: canonical,
        platform,
        creative_ids: [body.creative_id],
        daily_budget_cny:
          body.daily_budget_cny && Number(body.daily_budget_cny) > 0
            ? Number(body.daily_budget_cny)
            : undefined,
      });
      const draft = generated.draft;
      const campaign = await createUaCampaignDraft({
        game_key: canonical,
        platform,
        campaign_name: draft.campaign_name,
        pool_type: draft.pool_type,
        funding_source: draft.funding_source,
        bid_strategy: draft.bid_strategy,
        daily_budget_cny: draft.daily_budget_cny,
        creative_ids: [body.creative_id],
        targeting: draft.targeting,
        ocpx_gate_snapshot: generated.ocpx_gate,
        notes: `由素材母库一键送入测款池（Draft-Only）· ${draft.rationale}`,
        created_by: body.actor || '素材母库一键晋升',
      });
      return { ok: true, campaign, spec: draft };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 3) 全渠道成本总账（channel_cost_ledger）
  app.get('/api/publishing/costs', async (request) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      from?: string;
      to?: string;
      channel_group?: string;
      limit?: string;
    };
    const items = await listChannelCosts({
      gameKey: q.game_key || q.game,
      fromDate: q.from,
      toDate: q.to,
      channelGroup: q.channel_group,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    const totalCost = Math.round(items.reduce((sum, r) => sum + r.cost_cny, 0) * 100) / 100;
    return { ok: true, count: items.length, total_cost_cny: totalCost, costs: items };
  });

  app.post('/api/publishing/costs', async (request, reply) => {
    const body = request.body as
      | UpsertChannelCostInput
      | UpsertChannelCostInput[]
      | { game_key?: string; game?: string; costs?: UpsertChannelCostInput[]; items?: UpsertChannelCostInput[] }
      | undefined;
    try {
      let items: UpsertChannelCostInput[] = [];
      let defaultGameKey: string | undefined;
      if (Array.isArray(body)) {
        items = body;
      } else if (body && Array.isArray((body as { costs?: unknown }).costs)) {
        items = (body as { costs: UpsertChannelCostInput[] }).costs;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && Array.isArray((body as { items?: unknown }).items)) {
        items = (body as { items: UpsertChannelCostInput[] }).items;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && typeof body === 'object') {
        items = [body as UpsertChannelCostInput];
      }
      if (items.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供至少 1 条成本记录' });
      }
      const res = await insertChannelCosts(items, defaultGameKey);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/costs/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的成本记录 ID' });
    }
    const deleted = await deleteChannelCost(id);
    if (!deleted) {
      return reply.code(404).send({ ok: false, error: '成本记录不存在' });
    }
    return { ok: true, deleted: true };
  });

  // 4) 域外种草口令码反向染色映射（gift_code_attribution_map）
  app.get('/api/publishing/gift-codes', async (request) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      status?: string;
    };
    const items = await listGiftCodeMaps({
      gameKey: q.game_key || q.game,
      status: q.status,
    });
    return { ok: true, count: items.length, gift_codes: items, codes: items };
  });

  app.post('/api/publishing/gift-codes', async (request, reply) => {
    const body = request.body as
      | UpsertGiftCodeInput
      | UpsertGiftCodeInput[]
      | {
          game_key?: string;
          game?: string;
          codes?: UpsertGiftCodeInput[];
          gift_codes?: UpsertGiftCodeInput[];
          items?: UpsertGiftCodeInput[];
        }
      | undefined;
    try {
      let items: UpsertGiftCodeInput[] = [];
      let defaultGameKey: string | undefined;
      if (Array.isArray(body)) {
        items = body;
      } else if (body && Array.isArray((body as { codes?: unknown }).codes)) {
        items = (body as { codes: UpsertGiftCodeInput[] }).codes;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && Array.isArray((body as { gift_codes?: unknown }).gift_codes)) {
        items = (body as { gift_codes: UpsertGiftCodeInput[] }).gift_codes;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && Array.isArray((body as { items?: unknown }).items)) {
        items = (body as { items: UpsertGiftCodeInput[] }).items;
        defaultGameKey = (body as { game_key?: string; game?: string }).game_key || (body as { game?: string }).game;
      } else if (body && typeof body === 'object') {
        items = [body as UpsertGiftCodeInput];
      }
      if (items.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供至少 1 条口令码映射' });
      }
      const res = await upsertGiftCodeMaps(items, defaultGameKey);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/gift-codes/:gameKey/:code', async (request, reply) => {
    const { gameKey, code } = request.params as { gameKey: string; code: string };
    const deleted = await deleteGiftCodeMap(gameKey, code);
    if (!deleted) {
      return reply.code(404).send({ ok: false, error: '口令码映射不存在' });
    }
    return { ok: true, deleted: true };
  });

  // 5) 手动触发口令码 7 天防串账反向染色 & 可选归因重算
  app.post('/api/publishing/backfill', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      game?: string;
      recompute_attribution?: boolean;
      from?: string;
      to?: string;
    };
    const gameKey = pickGameKey(body);
    try {
      let recompute: unknown = null;
      if (body.recompute_attribution) {
        recompute = await recomputeAttribution(gameKey, {
          fromDate: body.from,
          toDate: body.to,
        });
      }
      const backfill = await runGiftCodeBackfillForGame(gameKey);
      return { ok: true, backfill, recompute };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 5b) 兼容按需重算指定时间窗归因（POST /api/publishing/recompute）
  app.post('/api/publishing/recompute', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      game?: string;
      from?: string;
      to?: string;
    };
    const gameKey = pickGameKey(body);
    try {
      const res = await recomputeAttribution(gameKey, {
        fromDate: body.from,
        toDate: body.to,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 6) oCPX 生产回传三项门禁独立查询
  app.get('/api/publishing/ocpx-gates', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string; days?: string };
    const gameKey = pickGameKey(q);
    const gate = await getOcpxGateStatus(gameKey, q.days ? Number(q.days) : 7);
    return { ok: true, ...gate };
  });

  // 7) 工作室 15 游矩阵中控台（3 大题材星系 WAU + 跨游互推规则与实时转化漏斗）
  app.get('/api/publishing/matrix', async (request, reply) => {
    const q = (request.query || {}) as { game_key?: string; target_game_key?: string; days?: string };
    try {
      const target = q.target_game_key || q.game_key || '';
      return await getStudioMatrixOverview({
        days: q.days ? Number(q.days) : 7,
        targetGameKey: target || undefined,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get('/api/publishing/matrix/rules', async (request) => {
    const q = (request.query || {}) as { source_game_key?: string; target_game_key?: string; enabled?: string };
    const rules = await listMatrixCrossPromoRules({
      sourceGameKey: q.source_game_key,
      targetGameKey: q.target_game_key,
      enabledOnly: q.enabled === '1' || q.enabled === 'true',
    });
    return { ok: true, count: rules.length, rules };
  });

  app.post('/api/publishing/matrix/rules', async (request, reply) => {
    try {
      const body = (request.body || {}) as UpsertMatrixRuleInput;
      const rule = await upsertMatrixCrossPromoRule(body);
      return { ok: true, rule };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/matrix/rules/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const deleted = await deleteMatrixCrossPromoRule(Number(id));
    if (!deleted) return reply.code(404).send({ ok: false, error: '矩阵互推规则不存在' });
    return { ok: true, deleted: true };
  });

  app.post('/api/publishing/matrix/seed-pilot', async (request, reply) => {
    try {
      const body = (request.body || {}) as { target_game_key?: string; game_key?: string };
      const target = body.target_game_key || body.game_key || 'biehuang';
      const res = await seedPilotMatrixRules(target);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 8) AI 48h 作战决策卡（Agent 自动写入 + 负责人一键拍板）
  app.get('/api/publishing/decision-cards', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string; limit?: string };
    const gk = q.game_key || q.game || undefined;
    const cards = await listPublishingDecisionCards(gk, q.limit ? Number(q.limit) : 15);
    return { ok: true, count: cards.length, cards };
  });

  app.post('/api/publishing/decision-cards', async (request, reply) => {
    try {
      const body = (request.body || {}) as UpsertDecisionCardInput;
      const card = await upsertPublishingDecisionCard(body);
      return { ok: true, card };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/decision-cards/:id/review', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { status?: string; actor?: string; note?: string };
    const status = body.status === 'approved' || body.status === 'rejected' ? body.status : 'pending';
    const card = await reviewPublishingDecisionCard({
      id: Number(id),
      status,
      actor: body.actor,
      note: body.note,
    });
    if (!card) return reply.code(404).send({ ok: false, error: '作战决策卡不存在' });
    return { ok: true, card };
  });

  // 9) 微信视频号 AI 原生全流程自动发行管线（审阅入队 + 老板一键拍板 + 本机 Runner 扫码/上传/发表闭环）
  app.get('/api/publishing/channels/overview', async (request, reply) => {
    const q = (request.query || {}) as { game_key?: string; game?: string };
    try {
      const gk = q.game_key || q.game || undefined;
      return await getWxChannelsOverview(gk);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get('/api/publishing/channels/jobs/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const job = await getWxChannelsJob(id, { omitLargeImages: false });
    if (!job) return reply.code(404).send({ ok: false, error: '视频号发布任务不存在' });
    return { ok: true, job };
  });

  app.post('/api/publishing/channels/jobs', async (request, reply) => {
    try {
      const body = (request.body || {}) as CreateWxChannelsJobInput;
      const job = await createWxChannelsJob(body);
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/jobs/preview-stagger', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        job_ids?: number[];
        scope?: 'selected' | 'all_pending';
        game_key?: string;
        stagger_hours?: number;
        skip_duplicate_titles?: boolean;
      };
      const scope = body.scope === 'all_pending' ? 'all_pending' : 'selected';
      if (scope === 'selected' && (!Array.isArray(body.job_ids) || body.job_ids.length === 0)) {
        return reply.code(400).send({ ok: false, error: '请提供非空 job_ids 列表，或设置 scope="all_pending"' });
      }
      const res = await previewStaggeredBatchSchedule({
        jobIds: body.job_ids,
        scope,
        gameKey: body.game_key,
        staggerHours: body.stagger_hours ?? 4,
        skipDuplicateTitles: body.skip_duplicate_titles,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/jobs/approve-batch', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        job_ids?: number[];
        scope?: 'selected' | 'all_pending';
        game_key?: string;
        publish_mode?: 'draft' | 'publish_now' | 'schedule';
        stagger_hours?: number;
        skip_duplicate_titles?: boolean;
        actor?: string;
      };
      const scope = body.scope === 'all_pending' ? 'all_pending' : 'selected';
      if (scope === 'selected' && (!Array.isArray(body.job_ids) || body.job_ids.length === 0)) {
        return reply.code(400).send({ ok: false, error: '请提供非空 job_ids 列表，或设置 scope="all_pending"' });
      }
      const res = await batchApproveWxChannelsJobs({
        jobIds: body.job_ids,
        scope,
        gameKey: body.game_key,
        publishMode: body.publish_mode,
        staggerHours: body.stagger_hours,
        skipDuplicateTitles: body.skip_duplicate_titles,
        actor: body.actor,
      });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/publishing/channels/jobs/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const body = (request.body || {}) as Omit<UpdateWxChannelsJobDraftInput, 'id'>;
      const job = await updateWxChannelsJobDraft({ ...body, id });
      if (!job) return reply.code(404).send({ ok: false, error: '发布任务不存在' });
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/channels/jobs/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const res = await deleteWxChannelsJob(id);
      if (!res.deleted) {
        return reply.code(404).send({ ok: false, error: '发布任务不存在' });
      }
      return { ok: true, deleted: true, id };
    } catch (error) {
      const status = error instanceof WxChannelsError ? error.statusCode : 400;
      return reply.code(status).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/channels/pieces', async (request, reply) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      creative_id?: string;
      job_ids?: string;
      delete_creative?: string;
    };
    const body = (request.body && typeof request.body === 'object' ? request.body : {}) as {
      game_key?: string;
      game?: string;
      creative_id?: string;
      job_ids?: number[] | string;
      delete_creative?: boolean | string;
    };
    const rawGameKey = q.game_key || q.game || body.game_key || body.game || '';
    const creativeId = q.creative_id ?? body.creative_id ?? '';
    const rawJobIds = q.job_ids ?? body.job_ids;
    const jobIds = Array.isArray(rawJobIds)
      ? rawJobIds.map((v) => Number(v))
      : typeof rawJobIds === 'string' && rawJobIds.trim()
        ? rawJobIds.split(',').map((v) => Number(v.trim()))
        : [];
    const rawDeleteCreative = q.delete_creative ?? body.delete_creative;
    const deleteCreative =
      rawDeleteCreative === false || rawDeleteCreative === 'false' || rawDeleteCreative === '0'
        ? false
        : true;

    try {
      const res = await deleteWxChannelsContentPiece({
        gameKey: rawGameKey,
        creativeId,
        jobIds,
        deleteCreative,
      });
      if (res.deleted_jobs === 0 && !res.deleted_creative) {
        return reply.code(404).send({ ok: false, error: '未找到要删除的内容记录' });
      }
      return { ok: true, deleted: true, ...res };
    } catch (error) {
      const status = error instanceof WxChannelsError ? error.statusCode : 400;
      return reply.code(status).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/copy/generate', async (request, reply) => {
    try {
      const body = (request.body || {}) as Partial<GenerateCopyInput>;
      const validPlatforms = new Set(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili']);
      const platform = validPlatforms.has(String(body.platform || ''))
        ? (body.platform as GenerateCopyInput['platform'])
        : 'wx_channels';
      const result = await generateTier0PlatformCopy({
        game_key: pickGameKey(body),
        platform,
        creative_id: body.creative_id,
        media_type: body.media_type,
        piece_title: body.piece_title,
        piece_summary: body.piece_summary,
        current_title: body.current_title,
        current_description: body.current_description,
        gift_code: body.gift_code,
        angle: body.angle,
        prefer_fast: Boolean(body.prefer_fast),
      });
      return result;
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 单条母片「一键全平台发」原子入口：未排单自动补全 S 级文案入队，待审/失败直接入队，已发/执行中自动 4 层防重跳过
  app.post('/api/publishing/channels/pieces/publish-all', async (request, reply) => {
    try {
      const body = (request.body || {}) as Partial<PublishPieceAllPlatformsInput>;
      const res = await publishPieceAcrossAllPlatforms({
        game_key: pickGameKey(body),
        creative_id: body.creative_id,
        media_type: body.media_type,
        video_url: body.video_url,
        cover_url: body.cover_url,
        image_urls: body.image_urls,
        title: body.title,
        summary: body.summary,
        platforms: body.platforms,
        actor: body.actor,
      });
      return res;
    } catch (error) {
      const status = error instanceof WxChannelsError ? error.statusCode : 400;
      return reply.code(status).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 账号恢复在线后全平台一键巡检补排（捞回掉线失败单 + 积压过期排期，按 4h 黄金时段自动错峰）
  app.post('/api/publishing/channels/recover-overdue', async (_request, reply) => {
    try {
      const res = await recoverAllOnlinePlatformsOverdueJobs();
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 小红书队列一键合规净化（去微信/搜一搜站外词 + 切换安全草稿箱或 8h 拟人低频排期）
  app.post('/api/publishing/channels/xhs/sanitize-queue', async (request, reply) => {
    try {
      const body = (request.body || {}) as { mode?: 'draft' | 'stagger_safe' };
      const res = await sanitizeXiaohongshuQueueJobs({ mode: body.mode });
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/jobs/:id/review', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const body = (request.body || {}) as Omit<ReviewWxChannelsJobInput, 'id'>;
      const job = await reviewAndDispatchWxChannelsJob({ ...body, id });
      if (!job) return reply.code(404).send({ ok: false, error: '视频号发布任务不存在' });
      return { ok: true, job };
    } catch (error) {
      const status = error instanceof WxChannelsError ? error.statusCode : 400;
      return reply.code(status).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/runner/claim', async (request, reply) => {
    try {
      const body = (request.body || {}) as { runner_id?: string; busy_lanes?: string[] };
      const busyLanes = Array.isArray(body.busy_lanes)
        ? body.busy_lanes.map((v) => String(v || '').trim()).filter(Boolean).slice(0, 20)
        : [];
      const job = await claimNextWxChannelsJob(String(body.runner_id || ''), { busyLanes });
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/jobs/:id/verify-input', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const body = (request.body || {}) as { action?: string; code?: string };
      const action = body.action === 'send_sms' ? 'send_sms' : 'submit_code';
      return await submitWxChannelsVerifyCommand({ id, action, code: body.code });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/runner/jobs/:id/consume-verify', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const command = await consumeWxChannelsVerifyCommand(id);
      return { ok: true, command };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/runner/jobs/:id/progress', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    try {
      const body = (request.body || {}) as Omit<UpdateWxChannelsJobProgressInput, 'id'>;
      const job = await updateWxChannelsJobProgress({ ...body, id });
      if (!job) return reply.code(404).send({ ok: false, error: '视频号发布任务不存在' });
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/channels/runner/account-sync', async (request, reply) => {
    try {
      const body = (request.body || {}) as UpsertWxChannelsAccountInput;
      const account = await upsertWxChannelsAccountSync(body);
      return { ok: true, account };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── 微信小游戏 CPS 合作（全 16 游服务商/短视频/公众号表现）────────────────────
  app.get('/api/publishing/cps/overview', async (request, reply) => {
    const q = (request.query || {}) as {
      game_key?: string;
      game?: string;
      from?: string;
      to?: string;
      days?: string;
    };
    const gameKey = pickGameKey(q);
    try {
      return await getWxCpsOverview({
        gameKey,
        fromDate: q.from,
        toDate: q.to,
        days: q.days ? Number(q.days) : undefined,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/sync', async (request, reply) => {
    const body = (request.body || {}) as { games?: WxCpsSyncGamePayload[] };
    try {
      if (!Array.isArray(body.games) || body.games.length === 0) {
        return reply.code(400).send({ ok: false, error: '请提供非空 games 数组' });
      }
      const res = await upsertWxCpsSyncBatch(body.games);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── 公开免登录：CPS 达人自助领料站（零内网 BI 数据，实时融合素材母库开放给达人的最新资产）──
  app.get('/api/public/creator-kit', async (_request, reply) => {
    const hubMap = await listCreatorKitHubCreativesByGame().catch(() => new Map());
    reply.header('Cache-Control', 'public, max-age=120');
    reply.header('Access-Control-Allow-Origin', '*');
    return {
      ok: true,
      studio: '幸运呱科技',
      games: listPublicCreatorKitCatalog(hubMap),
    };
  });

  app.get('/api/public/creator-kit/:gameKey', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const canonical = resolveCanonicalGameKey(gameKey || 'biehuang');
    const [scenesMap, hubMap] = await Promise.all([
      listWxCpsSceneConfigsMap().catch(() => new Map()),
      listCreatorKitHubCreativesByGame(canonical).catch(() => new Map()),
    ]);
    const payload = buildPublicCreatorKitPayload(
      canonical,
      scenesMap.get(canonical) || null,
      hubMap.get(canonical) || [],
    );
    reply.header('Cache-Control', 'public, max-age=120');
    reply.header('Access-Control-Allow-Origin', '*');
    return { ok: true, kit: payload };
  });

  const handleCreatorKitPage = async (
    request: { raw: { url?: string }; headers: Record<string, unknown>; params?: { gameKey?: string } },
    reply: { header: (k: string, v: string) => unknown; type: (t: string) => { send: (body: string) => unknown } },
  ) => {
    const rawGameKey = request.params?.gameKey;
    const [scenesMap, partnerContact, hubMap] = await Promise.all([
      listWxCpsSceneConfigsMap().catch(() => new Map()),
      getCreatorPartnerContact().catch(() => null),
      listCreatorKitHubCreativesByGame().catch(() => new Map()),
    ]);
    const catalog = listPublicCreatorKitCatalog(hubMap);
    const rawUrl = String(request.raw?.url || '');
    const host = String(request.headers?.host || '');
    const basePrefix =
      rawUrl.startsWith('/game-analysis/') || rawUrl === '/game-analysis' || host.includes('luckygua.cn')
        ? '/game-analysis'
        : '';

    if (!rawGameKey) {
      const html = renderPublicCreatorKitIndexHtml(catalog, scenesMap, partnerContact, basePrefix);
      reply.header('Cache-Control', 'public, max-age=120');
      return reply.type('text/html; charset=utf-8').send(html);
    }

    const canonical = resolveCanonicalGameKey(rawGameKey);
    const payload = buildPublicCreatorKitPayload(
      canonical,
      scenesMap.get(canonical) || null,
      hubMap.get(canonical) || [],
    );
    const html = renderPublicCreatorKitHtml(payload, catalog, basePrefix, partnerContact);
    reply.header('Cache-Control', 'public, max-age=120');
    return reply.type('text/html; charset=utf-8').send(html);
  };

  // ── 公开免登录：达人自助领单报名接口（带限流，零内网 BI 泄露，直落 CRM）──
  const publicClaimRateMap = new Map<string, number[]>();

  app.options('/api/public/creator-kit/claim', async (_request, reply) => {
    reply
      .header('Access-Control-Allow-Origin', '*')
      .header('Access-Control-Allow-Methods', 'POST, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Content-Type');
    return reply.code(204).send();
  });

  app.post('/api/public/creator-kit/claim', async (request, reply) => {
    reply.header('Access-Control-Allow-Origin', '*');
    const ip = String(request.ip || request.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const recent = (publicClaimRateMap.get(ip) || []).filter((ts) => now - ts < 10 * 60_000);
    if (recent.length >= 10) {
      return reply.code(429).send({ ok: false, error: '提交过于频繁，请 10 分钟后再试' });
    }
    const body = (request.body || {}) as {
      game_key?: string;
      platform?: string;
      creator_name?: string;
      contact_handle?: string;
      follower_tier?: string;
      vertical?: string;
    };
    const creatorName = String(body.creator_name || '').trim().slice(0, 48);
    const contactHandle = String(body.contact_handle || '').trim().slice(0, 80);
    if (!creatorName || !contactHandle) {
      return reply.code(400).send({ ok: false, error: '请填写您的达人昵称和联系方式/主页号' });
    }
    const canonicalGame = resolveCanonicalGameKey(String(body.game_key || 'biehuang'));
    const validPlatforms = new Set(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili']);
    const rawPlat = String(body.platform || 'wx_channels').trim().toLowerCase();
    const platform = (validPlatforms.has(rawPlat) ? rawPlat : 'wx_channels') as
      | 'wx_channels'
      | 'douyin'
      | 'kuaishou'
      | 'xiaohongshu'
      | 'bilibili';
    const followerTier = String(body.follower_tier || '1千-5万').trim().slice(0, 32);
    const vertical = String(body.vertical || '小游戏测评/实机解说').trim().slice(0, 48);
    try {
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactHandle);
      const isPhone = /^1[3-9]\d{9}$/.test(contactHandle);
      const isUrl = /^https?:\/\//i.test(contactHandle);
      const saved = await upsertCreatorOutreach({
        platform,
        creator_name: creatorName,
        contact_handle: contactHandle,
        contact_email: isEmail ? contactHandle : '',
        contact_phone: isPhone ? contactHandle : '',
        contact_wechat: !isEmail && !isPhone && !isUrl ? contactHandle : '',
        profile_url: isUrl ? contactHandle : '',
        follower_tier: followerTier,
        vertical,
        source: 'inbound_kit',
        target_game_key: canonicalGame,
        status: 'replied',
        notes: '官网合作页自助提交意向（高意向优先跟进）',
      });
      recent.push(now);
      publicClaimRateMap.set(ip, recent);
      return {
        ok: true,
        claim_id: saved.id,
        game_key: canonicalGame,
        kit_url: `https://www.luckygua.cn/game-analysis/creator-kit/${canonicalGame}`,
        message: '合作意向已收到。您可直接下载本页实机素材开始创作，商务团队将在 1 个工作日内与您联系对接。',
      };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : '报名登记失败，请稍后重试',
      });
    }
  });

  app.get('/creator-kit', async (request, reply) => {
    return handleCreatorKitPage(request as never, reply as never);
  });

  app.get('/creator-kit/:gameKey', async (request, reply) => {
    return handleCreatorKitPage(request as never, reply as never);
  });

  // ── 免鉴权客户端接口：15 游统一远端互推规则拉取（供 Unity/PixiJS 零云函数直连）──
  app.options('/api/client/matrix-rules', async (_request, reply) => {
    reply
      .header('Access-Control-Allow-Origin', '*')
      .header('Access-Control-Allow-Methods', 'GET, OPTIONS')
      .header('Access-Control-Allow-Headers', 'Content-Type');
    return reply.code(204).send();
  });

  app.get('/api/client/matrix-rules', async (request, reply) => {
    const q = (request.query || {}) as { source_game?: string; game?: string; slot?: string };
    const rawSource = String(q.source_game || q.game || '').trim();
    reply
      .header('Access-Control-Allow-Origin', '*')
      .header('Cache-Control', 'public, max-age=60');
    if (!rawSource) {
      return reply.code(400).send({ ok: false, error: '缺少 source_game 参数' });
    }
    const sourceGameKey = resolveCanonicalGameKey(rawSource);
    try {
      let items = await getActiveClientCrossPromo(sourceGameKey);
      const slotFilter = String(q.slot || '').trim();
      if (slotFilter) {
        items = items.filter((item) => item.slot === slotFilter);
      }
      return {
        ok: true,
        source_game: sourceGameKey,
        count: items.length,
        rules: items,
        ts: Date.now(),
      };
    } catch (error) {
      return reply.code(500).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── 达人商务对接人配置（同步生效于全部公开领料站 /creator-kit 与单游领料页）──
  app.get('/api/publishing/cps/partner-contact', async () => {
    const contact = await getCreatorPartnerContact();
    return { ok: true, contact };
  });

  app.put('/api/publishing/cps/partner-contact', async (request, reply) => {
    try {
      const body = (request.body || {}) as Record<string, unknown>;
      const contact = await saveCreatorPartnerContact(body as never);
      return { ok: true, contact };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── M3.2 双平台 CPS（微信 + 抖音）与 20 位高匹配达人冷启私信建联 CRM ──────────
  app.get('/api/publishing/cps/outreach', async (request, reply) => {
    const q = (request.query || {}) as { platform?: string; status?: string; game_key?: string };
    try {
      return await getCreatorOutreachOverview({
        platform: q.platform,
        status: q.status,
        gameKey: q.game_key,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach', async (request, reply) => {
    try {
      const body = (request.body || {}) as UpsertCreatorOutreachInput;
      const creator = await upsertCreatorOutreach(body);
      return { ok: true, creator };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/publishing/cps/outreach/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    try {
      const body = (request.body || {}) as UpsertCreatorOutreachInput;
      const creator = await upsertCreatorOutreach({ ...body, id });
      return { ok: true, creator };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/batch', async (request, reply) => {
    try {
      const body = (request.body || {}) as { items?: UpsertCreatorOutreachInput[] };
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) {
        return reply.code(400).send({ ok: false, error: 'items 数组不能为空' });
      }
      const res = await batchUpsertCreatorOutreach(items.slice(0, 300));
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/purge-templates', async (_request, reply) => {
    try {
      const res = await purgeFakeTemplateCreators();
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/queue-dm', async (request, reply) => {
    try {
      const body = (request.body || {}) as { ids?: number[]; custom_message?: string };
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const res = await queueCreatorDirectDm(ids, body.custom_message);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 一键批量破冰群发（支持 dry_run 实时预览 + 6 套差异化防风控话术 + 今日安全配额硬顶）
  app.post('/api/publishing/cps/outreach/batch-blast', async (request, reply) => {
    try {
      const body = (request.body || {}) as BatchBlastCreatorInput;
      return await batchBlastCreatorIcebreakers(body);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 安全刹车：一键暂停/撤销排队中尚未发出的站内私信
  app.post('/api/publishing/cps/outreach/cancel-queued-dm', async (request, reply) => {
    try {
      const body = (request.body || {}) as { ids?: number[] };
      const res = await cancelQueuedCreatorDms(body.ids);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 调整各平台每日自动配额或手动清除冷却（跨天排队策略）
  app.put('/api/publishing/cps/outreach/dm-policy', async (request, reply) => {
    try {
      const body = (request.body || {}) as {
        bilibili_cap?: number;
        douyin_cap?: number;
        clear_cooldown?: boolean;
      };
      const policy = await updateDmAutopilotPolicy(body);
      return { ok: true, policy };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/runner/claim-dm', async (request, reply) => {
    try {
      const body = (request.body || {}) as { platforms?: string[]; daily_cap?: number };
      const platforms = Array.isArray(body.platforms)
        ? (body.platforms.filter((p) =>
            ['bilibili', 'douyin', 'xiaohongshu', 'kuaishou'].includes(p),
          ) as ('bilibili' | 'douyin' | 'xiaohongshu' | 'kuaishou')[])
        : undefined;
      const cap =
        body.daily_cap !== undefined && Number(body.daily_cap) > 0
          ? Math.max(1, Math.min(120, Number(body.daily_cap)))
          : undefined;
      const job = await claimNextCreatorDmJob(platforms, cap);
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/runner/:id/dm-result', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    try {
      const body = (request.body || {}) as { ok?: boolean; error?: string; external_msg_id?: string };
      const creator = await completeCreatorDmJob(id, {
        ok: Boolean(body.ok),
        error: body.error,
        external_msg_id: body.external_msg_id,
      });
      return { ok: true, creator };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── 统一达人收件箱 · 双向消息历史 / 一键续聊 / AI 草稿 / 执行器同步 ─────────────
  app.get('/api/publishing/cps/outreach/:id/messages', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    const q = (request.query || {}) as { mark_read?: string };
    const markRead = q.mark_read !== '0' && q.mark_read !== 'false';
    const data = await getCreatorMessages(id, markRead);
    if (!data) return reply.code(404).send({ ok: false, error: '达人记录不存在' });
    return data;
  });

  app.post('/api/publishing/cps/outreach/:id/reply', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    try {
      const body = (request.body || {}) as { content?: string };
      const res = await queueCreatorReplyMessage(id, String(body.content || ''));
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/:id/ai-draft', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    try {
      const creator = await refreshCreatorAiDraft(id);
      if (!creator) return reply.code(404).send({ ok: false, error: '达人记录不存在' });
      return { ok: true, creator };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/runner/sync-inbox', async (request, reply) => {
    try {
      const body = (request.body || {}) as { threads?: SyncInboxThreadInput[] };
      const threads = Array.isArray(body.threads) ? body.threads : [];
      const res = await syncCreatorInboxBatch(threads);
      return { ok: true, ...res };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/runner/claim-reply', async (request, reply) => {
    try {
      const body = (request.body || {}) as { platforms?: string[] };
      const platforms = Array.isArray(body.platforms)
        ? (body.platforms.filter((p) => ['bilibili', 'douyin', 'wx_channels'].includes(p)) as (
            | 'bilibili'
            | 'douyin'
            | 'wx_channels'
          )[])
        : undefined;
      const job = await claimNextCreatorReplyMessage(platforms);
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/cps/outreach/runner/reply/:msgId/result', async (request, reply) => {
    const msgId = Number((request.params as { msgId: string }).msgId);
    if (!Number.isInteger(msgId) || msgId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的消息 ID' });
    }
    try {
      const body = (request.body || {}) as { ok?: boolean; external_msg_id?: string; error?: string };
      const msg = await completeCreatorReplyMessage(msgId, {
        ok: Boolean(body.ok),
        external_msg_id: body.external_msg_id,
        error: body.error,
      });
      return { ok: true, message: msg };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/publishing/cps/outreach/:id', async (request, reply) => {
    const id = Number((request.params as { id: string }).id);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的达人记录 ID' });
    }
    const deleted = await deleteCreatorOutreach(id);
    if (!deleted) return reply.code(404).send({ ok: false, error: '达人建联记录不存在' });
    return { ok: true, deleted: true, id };
  });

  // ── M3.3 全工作室 15 游官方生态与 ASO 就绪度体检中心 ─────────────────────────
  app.get('/api/publishing/ecosystem-audit', async (_request, reply) => {
    try {
      return await getStudioEcosystemAudit();
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── 移动管理端（幸运呱管理小程序）专用：发行曝光与游戏回流只读驾驶舱聚合接口 ────
  app.get('/api/publishing/mobile-brief', async (request, reply) => {
    const q = (request.query || {}) as { days?: string };
    try {
      return await getMobilePublishingBrief(q.days ? Number(q.days) : 14);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── M8.3 五平台曝光 → 48h 搜一搜进游脉冲 & 6 大爆款基因实时赛马漏斗 ───────────
  app.get('/api/publishing/exposure-funnel', async (request, reply) => {
    const q = (request.query || {}) as { days?: string };
    try {
      return await getPublishingExposureFunnel(q.days ? Number(q.days) : 14);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // ── M4.1 + M4.2 每日 09:00 无人值守 AI 发行晨报 + 48h 进化 + oCPX Draft-Only ──
  app.get('/api/publishing/autopilot/latest', async (_request, reply) => {
    try {
      return await getLatestStudioAutopilotBrief();
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/publishing/autopilot/run', async (request, reply) => {
    const body = (request.body || {}) as { send_webhook?: boolean };
    try {
      return await runDailyStudioAutopilotBrief({
        trigger: 'manual',
        sendWebhook: Boolean(body.send_webhook),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
