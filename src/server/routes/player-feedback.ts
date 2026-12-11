import type { FastifyInstance } from 'fastify';

import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import type { FeedbackPriority, FeedbackTriageStatus } from '../../shared/player-feedback';
import {
  generateFeedbackRoadmapPlan,
  getLatestFeedbackRoadmapPlan,
  getPlayerFeedbackOverview,
  ingestPlayerFeedbackBatch,
  listPlayerFeedbackItems,
  runAiTriageForFeedback,
  updateFeedbackItemTriage,
  type IngestFeedbackChannelStatusInput,
  type IngestFeedbackItemInput,
} from '../player-feedback';
import { enqueueReleaseAutomationJob, isRunnerOnlineForPlatform } from '../release-runner';

/**
 * 玩家舆情与版本反馈接口：
 *   - /api/manage/feedback/*  GameOS Web / 经分小程序 / 本机执行器专用
 *   - /api/ai/v1/feedback     AI Agent 只读语义接口，方便策划/研发 Agent 直接读取已筛选玩家反馈
 */
export async function registerPlayerFeedbackRoutes(app: FastifyInstance): Promise<void> {
  // 1. 本机执行器推送采集到的微信游戏圈帖子/评论 + 微信官方用户反馈
  app.post('/api/manage/feedback/ingest', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      items?: IngestFeedbackItemInput[];
      channels?: IngestFeedbackChannelStatusInput[];
      auto_ai_triage?: boolean;
    };
    if (!body.game_key) {
      return reply.code(400).send({ ok: false, error: '缺少 game_key' });
    }
    const res = await ingestPlayerFeedbackBatch({
      game_key: body.game_key,
      items: body.items,
      channels: body.channels,
    });
    // 若本次有新入库玩家反馈且开启自动分诊，异步触发 DeepSeek 深度打分，不阻塞执行器推送
    if (res.inserted > 0 && body.auto_ai_triage !== false) {
      void runAiTriageForFeedback({ game_key: res.game_key, force_recheck: false, limit: 30 }).catch(() => {});
    }
    return res;
  });

  // 2. 全盘玩家舆情概览（默认聚焦近 30 天，支持 days=7|30|90|0 与 game 过滤分类统计）
  app.get('/api/manage/feedback/overview', async (request) => {
    const q = (request.query || {}) as { days?: string; game?: string; game_key?: string };
    const days = q.days !== undefined && q.days !== '' ? Number(q.days) : 30;
    const data = await getPlayerFeedbackOverview({
      days,
      game_key: q.game_key || q.game || 'all',
    });
    return { ok: true, ...data };
  });

  // 3. 玩家反馈明细列表（支持按时间窗 days、排序 sort、游戏、渠道、5大根因、仅高价值、状态、关键字筛选）
  app.get('/api/manage/feedback/items', async (request) => {
    const q = (request.query || {}) as {
      game?: string;
      game_key?: string;
      source?: string;
      category?: string;
      status?: string;
      days?: string;
      sort?: string;
      valuable_only?: string;
      include_official?: string;
      search?: string;
      limit?: string;
    };
    const days = q.days !== undefined && q.days !== '' ? Number(q.days) : 30;
    const data = await listPlayerFeedbackItems({
      game_key: q.game_key || q.game || 'all',
      source: q.source || 'all',
      category: q.category || 'all',
      triage_status: q.status || 'all',
      days,
      sort: q.sort === 'value' ? 'value' : 'latest',
      valuable_only: q.valuable_only === '1' || q.valuable_only === 'true',
      include_official: q.include_official === '1' || q.include_official === 'true',
      search: q.search || '',
      limit: Number(q.limit || 80),
    });
    return { ok: true, ...data };
  });

  // 4. 更新单条反馈流转状态（纳入版本规划 / 标记已解决 / 忽略 / 填写目标版本号）
  app.post('/api/manage/feedback/items/:id/triage', async (request, reply) => {
    const params = request.params as { id: string };
    const id = Number(params.id);
    if (!Number.isFinite(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效反馈 ID' });
    }
    const body = (request.body || {}) as {
      triage_status?: FeedbackTriageStatus;
      target_version?: string;
      owner_note?: string;
      ai_priority?: FeedbackPriority;
      ai_is_valuable?: boolean;
    };
    const updated = await updateFeedbackItemTriage(id, body);
    if (!updated) {
      return reply.code(404).send({ ok: false, error: '反馈记录不存在' });
    }
    return { ok: true, item: updated };
  });

  // 5. 手动触发 DeepSeek AI 批量筛选打分
  app.post('/api/manage/feedback/ai-triage', async (request) => {
    const body = (request.body || {}) as {
      game_key?: string;
      force_recheck?: boolean;
      limit?: number;
    };
    const res = await runAiTriageForFeedback({
      game_key: body.game_key || 'all',
      force_recheck: Boolean(body.force_recheck),
      limit: Number(body.limit || 40),
    });
    return res;
  });

  // 6. 读取/生成「下版本规划建议」报告
  app.get('/api/manage/feedback/roadmap', async (request) => {
    const q = (request.query || {}) as { game?: string; game_key?: string };
    const digest = await getLatestFeedbackRoadmapPlan(q.game_key || q.game || 'all');
    return { ok: true, digest };
  });

  app.post('/api/manage/feedback/roadmap', async (request) => {
    const body = (request.body || {}) as { game_key?: string; window_days?: number };
    const digest = await generateFeedbackRoadmapPlan({
      game_key: body.game_key || 'all',
      window_days: body.window_days !== undefined ? Number(body.window_days) : 30,
    });
    return { ok: true, digest };
  });

  // 7. 从 GameOS Web 一键派发本机执行器立即拉取最新微信游戏圈 + 用户反馈
  app.post('/api/manage/feedback/sync-now', async (request, reply) => {
    const body = (request.body || {}) as { game_key?: string; actor?: string };
    const online = await isRunnerOnlineForPlatform('wechat');
    if (!online) {
      return reply.code(503).send({
        ok: false,
        error: '本机受托执行器当前离线，请在 Mac 保持 cn.luckygua.release-runner 运行后重试',
      });
    }
    const rawKey = String(body.game_key || 'all').trim();
    const isAll = !rawKey || rawKey === 'all';
    const canonical = isAll ? 'all' : resolveCanonicalGameKey(rawKey) || rawKey;
    const desc = isAll ? null : getGameDescriptor(canonical);

    const job = await enqueueReleaseAutomationJob({
      game_key: isAll ? 'petTower' : canonical,
      platform: 'wechat',
      app_id: desc?.wechatAppId || '',
      version: isAll ? 'ALL' : '',
      action: 'sync_feedback',
      options: { sync_all_games: isAll },
      actor: String(body.actor || '管理员'),
      source: 'web',
    });
    return {
      ok: true,
      job,
      message: isAll
        ? '已派发本机执行器拉取全部已保活游戏的微信游戏圈与用户反馈，预计 5-15 秒完成'
        : `已派发本机执行器拉取「${desc?.displayName || canonical}」最新游戏圈与用户反馈`,
    };
  });

  // 8. AI Agent 只读语义接口：默认聚焦近 30 天高价值玩家反馈与下版本规划输入（可传 days=0 看全历史）
  app.get('/api/ai/v1/feedback', async (request) => {
    const q = (request.query || {}) as { game?: string; days?: string; valuable_only?: string; limit?: string };
    const gameKey = q.game ? resolveCanonicalGameKey(q.game) || q.game : 'all';
    const days = q.days !== undefined && q.days !== '' ? Number(q.days) : 30;
    const [overview, list, roadmap] = await Promise.all([
      getPlayerFeedbackOverview({ days, game_key: gameKey }),
      listPlayerFeedbackItems({
        game_key: gameKey,
        days,
        valuable_only: q.valuable_only !== '0' && q.valuable_only !== 'false',
        include_official: false,
        limit: Number(q.limit || 40),
      }),
      getLatestFeedbackRoadmapPlan(gameKey),
    ]);
    return {
      ok: true,
      game_key: gameKey,
      window_days: days,
      summary: overview.summary,
      category_counts: overview.category_counts,
      source_counts: overview.source_counts,
      items: list.items,
      total: list.total,
      latest_roadmap: roadmap,
    };
  });
}
