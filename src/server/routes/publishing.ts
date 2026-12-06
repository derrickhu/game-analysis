import type { FastifyInstance } from 'fastify';

import { resolveCanonicalGameKey } from '../../shared/games';
import { getConfig } from '../config';
import { recomputeAttribution } from '../metrics/attribution';
import { getPublishingDigest } from '../metrics/publishing-digest';
import {
  listChannelCosts,
  listGiftCodeMaps,
  listPromoCreatives,
  upsertChannelCosts,
  upsertGiftCodeMaps,
  upsertPromoCreatives,
} from '../publishing-db';
import { toShanghaiDateKey } from '../time';
import { CHANNEL_GROUP_LABELS, WECHAT_SCENE_MAP } from '../wechat-scene-map';

function defaultRange(days = 7): { fromDate: string; toDate: string } {
  const now = Date.now();
  return {
    fromDate: toShanghaiDateKey(now - Math.max(0, days - 1) * 86_400_000),
    toDate: toShanghaiDateKey(now),
  };
}

function resolveGame(raw?: string): string {
  const cfg = getConfig();
  return resolveCanonicalGameKey(String(raw || '').trim() || cfg.defaultGameKey);
}

/**
 * 全渠道发行与四轨归因回流 API（/api/publishing/*）：
 * - GET  /api/publishing/digest      7大渠道组 + 创意基因排行 + 域外口令码反向染色 + Blended ROI
 * - GET  /api/publishing/scenes      微信 scene 语义字典与 7 大渠道组枚举
 * - GET/POST /api/publishing/creatives   创意基因台账登记与查询
 * - GET/POST /api/publishing/costs       全渠道成本与分成台账录入与查询
 * - GET/POST /api/publishing/gift-codes  域外口令码反向归因映射登记与查询
 * - POST /api/publishing/recompute       按需重算指定时间窗归因（含口令码染色）
 */
export async function registerPublishingRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/publishing/scenes', async () => ({
    ok: true,
    channel_groups: CHANNEL_GROUP_LABELS,
    scenes: WECHAT_SCENE_MAP,
  }));

  app.get('/api/publishing/digest', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string; from?: string; to?: string; days?: string };
    const gameKey = resolveGame(q.game_key || q.game);
    const days = Math.max(1, Math.min(90, Number(q.days) || 7));
    const def = defaultRange(days);
    const fromDate = q.from || def.fromDate;
    const toDate = q.to || def.toDate;
    const digest = await getPublishingDigest(gameKey, fromDate, toDate);
    return { ok: true, ...digest };
  });

  app.get('/api/publishing/creatives', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string };
    const gameKey = resolveGame(q.game_key || q.game);
    const rows = await listPromoCreatives(gameKey);
    return { ok: true, game_key: gameKey, count: rows.length, creatives: rows };
  });

  app.post('/api/publishing/creatives', async (request, reply) => {
    const body = (request.body || {}) as { game_key?: string; game?: string; creatives?: Array<Record<string, unknown>> };
    const gameKey = resolveGame(body.game_key || body.game);
    const items = Array.isArray(body.creatives) ? body.creatives : [];
    if (items.length === 0) {
      return reply.code(400).send({ ok: false, error: 'creatives 数组不能为空' });
    }
    const upserted = await upsertPromoCreatives(gameKey, items);
    return { ok: true, game_key: gameKey, upserted };
  });

  app.get('/api/publishing/costs', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string; from?: string; to?: string; days?: string };
    const gameKey = resolveGame(q.game_key || q.game);
    const def = defaultRange(Math.max(1, Math.min(90, Number(q.days) || 30)));
    const rows = await listChannelCosts(gameKey, q.from || def.fromDate, q.to || def.toDate);
    return { ok: true, game_key: gameKey, count: rows.length, costs: rows };
  });

  app.post('/api/publishing/costs', async (request, reply) => {
    const body = (request.body || {}) as { game_key?: string; game?: string; costs?: Array<Record<string, unknown>> };
    const gameKey = resolveGame(body.game_key || body.game);
    const items = Array.isArray(body.costs) ? body.costs : [];
    if (items.length === 0) {
      return reply.code(400).send({ ok: false, error: 'costs 数组不能为空' });
    }
    const upserted = await upsertChannelCosts(gameKey, items);
    return { ok: true, game_key: gameKey, upserted };
  });

  app.get('/api/publishing/gift-codes', async (request) => {
    const q = (request.query || {}) as { game_key?: string; game?: string };
    const gameKey = resolveGame(q.game_key || q.game);
    const rows = await listGiftCodeMaps(gameKey);
    return { ok: true, game_key: gameKey, count: rows.length, codes: rows };
  });

  app.post('/api/publishing/gift-codes', async (request, reply) => {
    const body = (request.body || {}) as { game_key?: string; game?: string; codes?: Array<Record<string, unknown>> };
    const gameKey = resolveGame(body.game_key || body.game);
    const items = Array.isArray(body.codes) ? body.codes : [];
    if (items.length === 0) {
      return reply.code(400).send({ ok: false, error: 'codes 数组不能为空' });
    }
    const upserted = await upsertGiftCodeMaps(gameKey, items);
    return { ok: true, game_key: gameKey, upserted };
  });

  app.post('/api/publishing/recompute', async (request) => {
    const body = (request.body || {}) as { game_key?: string; game?: string; from?: string; to?: string; days?: number };
    const gameKey = resolveGame(body.game_key || body.game);
    const def = defaultRange(Math.max(1, Math.min(30, Number(body.days) || 7)));
    const res = await recomputeAttribution(gameKey, {
      fromDate: body.from || def.fromDate,
      toDate: body.to || def.toDate,
    });
    return { ok: true, ...res };
  });
}
