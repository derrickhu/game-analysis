import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';

import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import type {
  FeedbackDeviceInfo,
  FeedbackItemType,
  FeedbackPriority,
  FeedbackSource,
  FeedbackTriageStatus,
} from '../../shared/player-feedback';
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
import { syncTapTapFeedbackForStudio } from '../taptap-feedback';
import { syncWechatFeedbackForStudio, wechatFeedbackApiEnabled } from '../wechat-feedback';

const syncServices = {
  wechat: syncWechatFeedbackForStudio,
  taptap: syncTapTapFeedbackForStudio,
  online: isRunnerOnlineForPlatform,
  enqueue: enqueueReleaseAutomationJob,
  ingest: ingestPlayerFeedbackBatch,
};

// 游戏内直达反馈公开接口防刷限流（每 IP + 游戏 60 秒最多 5 条）
const clientFeedbackRateMap = new Map<string, number[]>();

function checkClientFeedbackRateLimit(key: string): boolean {
  const now = Date.now();
  const arr = (clientFeedbackRateMap.get(key) || []).filter((ts) => now - ts < 60_000);
  if (arr.length >= 5) return false;
  arr.push(now);
  clientFeedbackRateMap.set(key, arr);
  if (clientFeedbackRateMap.size > 2000) {
    for (const [k, list] of clientFeedbackRateMap.entries()) {
      if (!list.some((ts) => now - ts < 60_000)) clientFeedbackRateMap.delete(k);
    }
  }
  return true;
}

/**
 * 玩家舆情与版本反馈接口：
 *   - /api/manage/feedback/*  GameOS Web / 经分小程序 / 本机执行器专用
 *   - /api/client/feedback    全 15 游客户端直达意见反馈上报接口（免 BasicAuth，带防刷限流）
 *   - /api/ai/v1/feedback     AI Agent 只读语义接口，方便策划/研发 Agent 直接读取已筛选玩家反馈
 */
export async function registerPlayerFeedbackRoutes(app: FastifyInstance, sync = syncServices): Promise<void> {
  // 1. 本机执行器推送采集到的多渠道玩家反馈（微信游戏圈 + 微信官方用户反馈 + 视频号评论等）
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
    // 旧执行器仍会捎带工单。保留去重入库，但不能让网页会话状态覆盖官方接口结果。
    const res = await sync.ingest({
      game_key: body.game_key,
      items: body.items,
      channels: wechatFeedbackApiEnabled() && Array.isArray(body.channels)
        ? body.channels.filter(channel => channel.source !== 'wechat_mp_feedback')
        : body.channels,
    });
    if (res.inserted > 0 && body.auto_ai_triage !== false) {
      void runAiTriageForFeedback({ game_key: res.game_key, force_recheck: false, limit: 60 }).catch(() => {});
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
      limit: Number(q.limit || 100),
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

  // 5. 手动触发 DeepSeek AI 批量筛选打分（纯打卡自动 0ms 过滤，实质帖子分块深度分析）
  app.post('/api/manage/feedback/ai-triage', async (request) => {
    const body = (request.body || {}) as {
      game_key?: string;
      force_recheck?: boolean;
      limit?: number;
    };
    const res = await runAiTriageForFeedback({
      game_key: body.game_key || 'all',
      force_recheck: Boolean(body.force_recheck),
      limit: Number(body.limit || 60),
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

  // 7. 单独同步微信用户反馈不检查执行器；旧版全渠道按钮也优先调用同一官方接口。
  app.post('/api/manage/feedback/sync-now', async (request, reply) => {
    const body = (request.body || {}) as { game_key?: string; actor?: string; source?: string };
    const rawKey = String(body.game_key || 'all').trim();
    const isAll = !rawKey || rawKey === 'all';
    const canonical = isAll ? 'all' : resolveCanonicalGameKey(rawKey);
    const desc = isAll ? null : getGameDescriptor(canonical);
    if (!isAll && !desc) return reply.code(400).send({ ok: false, error: '无效游戏标识' });
    if (body.source && body.source !== 'all' && body.source !== 'wechat_mp_feedback') {
      return reply.code(400).send({ ok: false, error: '不支持该同步渠道' });
    }

    const official = sync.wechat(canonical).catch(() => ({
      ok: false, partial: false, enabled: true, message: '微信官方反馈同步异常',
      games_scanned: 0, total_fetched: 0, total_inserted: 0, details: [],
    }));
    if (body.source === 'wechat_mp_feedback') {
      const wechat_feedback = await official;
      const { ok, partial, message } = wechat_feedback;
      const result = { ok, partial, message, wechat_feedback, job: null };
      return ok || partial ? result : reply.code(503).send({ ...result, error: message });
    }

    const dispatch = async () => {
      if (!await sync.online('wechat')) return { job: null, runner: 'offline', note: '执行器离线，游戏圈未同步' };
      const job = await sync.enqueue({
        game_key: isAll ? 'petTower' : canonical,
        platform: 'wechat',
        app_id: desc?.wechatAppId || '',
        version: isAll ? 'ALL' : '',
        action: 'sync_feedback',
        options: { sync_all_games: isAll },
        actor: String(body.actor || '管理员'),
        source: 'web',
      });
      return { job: { id: job.id }, runner: 'queued', note: '游戏圈同步已排队' };
    };
    const [wechat_feedback, taptap, { job, runner, note }] = await Promise.all([
      official,
      sync.taptap(canonical).catch(() => ({
        ok: false, games_scanned: 0, total_fetched: 0, total_inserted: 0, details: [],
      })),
      dispatch().catch(() => ({ job: null, runner: 'error', note: '游戏圈同步派发失败' })),
    ]);
    const tapOk = taptap.details.filter(d => d.status === 'ok').length;
    const tapFailed = !taptap.ok || tapOk < taptap.games_scanned;
    const tapNote = tapFailed ? `TapTap 部分或全部失败（成功 ${tapOk} 款）`
      : tapOk ? `TapTap 新增 ${taptap.total_inserted} 条` : '';
    const ok = wechat_feedback.ok || wechat_feedback.partial || tapOk > 0 || !!job;
    const partial = ok && (!wechat_feedback.ok || tapFailed || !job);
    const message = [wechat_feedback.message, tapNote, note].filter(Boolean).join('；');
    const result = { ok, partial, job, runner, taptap, wechat_feedback, message };
    return ok ? result : reply.code(503).send({ ...result, error: message });
  });

  // 8. 管理员快速录入外部渠道舆情（抖音评论 / 小红书 / B站 / 玩家群 / 客服反馈统一汇入 AI 规划闭环）
  app.post('/api/manage/feedback/manual', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      source?: FeedbackSource;
      item_type?: FeedbackItemType;
      title?: string;
      content?: string;
      author_name?: string;
      author_tags?: string[];
      device_model?: string;
      published_at?: number;
    };
    const canonical = resolveCanonicalGameKey(String(body.game_key || '').trim());
    if (!canonical || !getGameDescriptor(canonical)) {
      return reply.code(400).send({ ok: false, error: '请选择有效的游戏' });
    }
    const content = String(body.content || '').trim();
    if (!content) {
      return reply.code(400).send({ ok: false, error: '请输入玩家反馈原文' });
    }
    const validSources = new Set<FeedbackSource>([
      'wechat_game_circle',
      'wechat_mp_feedback',
      'wechat_channels_comment',
      'taptap_review',
      'douyin_comment',
      'in_game_feedback',
    ]);
    const source: FeedbackSource = body.source && validSources.has(body.source) ? body.source : 'in_game_feedback';
    const itemType: FeedbackItemType =
      body.item_type || (source === 'douyin_comment' || source === 'wechat_channels_comment' ? 'comment' : source === 'taptap_review' ? 'review' : 'post');
    const hash = crypto.createHash('sha1').update(`${canonical}|${source}|${content}|${Date.now()}`).digest('hex').slice(0, 16);

    const res = await ingestPlayerFeedbackBatch({
      game_key: canonical,
      items: [
        {
          source,
          item_type: itemType,
          external_id: `manual_${hash}`,
          title: String(body.title || '').trim(),
          content,
          author_name: String(body.author_name || '玩家反馈录入').trim(),
          author_tags: Array.isArray(body.author_tags) ? body.author_tags : ['人工汇入'],
          device_info: body.device_model ? { model: String(body.device_model).trim() } : null,
          published_at: Number(body.published_at || Date.now()),
        },
      ],
    });
    const aiRes = await runAiTriageForFeedback({ game_key: canonical, force_recheck: false, limit: 10 }).catch(() => null);
    return { ...res, ai: aiRes };
  });

  // 9. 全 15 游客户端游戏内直达意见反馈上报接口（免 BasicAuth，支持微信小程序/抖音/TapTap 客户端直接上报）
  app.post('/api/client/feedback', async (request, reply) => {
    const body = (request.body || {}) as {
      game?: string;
      game_key?: string;
      title?: string;
      content?: string;
      player_name?: string;
      player_id?: string;
      platform?: string;
      app_version?: string;
      device_info?: FeedbackDeviceInfo;
      tags?: string[];
    };
    const rawKey = String(body.game_key || body.game || '').trim();
    const canonical = resolveCanonicalGameKey(rawKey);
    if (!canonical || !getGameDescriptor(canonical)) {
      return reply.code(400).send({ ok: false, error: 'unknown game_key' });
    }
    const content = String(body.content || '').trim();
    if (content.length < 2 || content.length > 2000) {
      return reply.code(400).send({ ok: false, error: '反馈内容需在 2-2000 字之间' });
    }
    const rateKey = `${request.ip || 'unknown'}:${canonical}`;
    if (!checkClientFeedbackRateLimit(rateKey)) {
      return reply.code(429).send({ ok: false, error: '提交过于频繁，请 1 分钟后再试' });
    }
    const tags: string[] = [];
    if (body.platform) tags.push(String(body.platform).slice(0, 24));
    if (body.app_version) tags.push(`v${String(body.app_version).replace(/^v/i, '').slice(0, 20)}`);
    if (Array.isArray(body.tags)) {
      for (const t of body.tags.slice(0, 4)) tags.push(String(t).slice(0, 24));
    }
    const extId = `ingame_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const res = await ingestPlayerFeedbackBatch({
      game_key: canonical,
      items: [
        {
          source: 'in_game_feedback',
          item_type: 'bug_ticket',
          external_id: extId,
          title: String(body.title || '游戏内玩家反馈').trim().slice(0, 120),
          content,
          author_name: String(body.player_name || '游戏内玩家').trim().slice(0, 60),
          author_openid: String(body.player_id || '').trim().slice(0, 100),
          author_tags: tags,
          device_info: body.device_info && typeof body.device_info === 'object' ? body.device_info : null,
          published_at: Date.now(),
        },
      ],
      channels: [
        {
          source: 'in_game_feedback',
          status: 'ok',
          fetched_count: 1,
          total_remote: 1,
          message: '游戏内直达反馈通道正常接收',
        },
      ],
    });
    if (res.inserted > 0) {
      void runAiTriageForFeedback({ game_key: canonical, force_recheck: false, limit: 10 }).catch(() => {});
    }
    return { ok: true, id: extId };
  });

  // 10. AI Agent 只读语义接口：默认聚焦近 30 天高价值玩家反馈与下版本规划输入（可传 days=0 看全历史）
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
