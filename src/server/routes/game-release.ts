import type { FastifyInstance } from 'fastify';

import { normalizeReleasePlatform, type ReleaseActionSource } from '../../shared/game-release';
import {
  applyDouyinAuditCallbackEvent,
  applyWechatAuditCallbackEvent,
  getGameReleaseDetail,
  getLatestTrialQrMeta,
  getReleaseOverview,
  publishReleaseToExternal,
  reportTrialRelease,
  reviewTrialRelease,
  rollbackGameRelease,
  submitReleaseForAudit,
  syncReleaseStageManually,
  undoReleaseAudit,
  updateGameReleaseControl,
} from '../game-release';
import {
  completeDouyinOpenAuthCode,
  createDouyinOpenAuthUrl,
  fetchDouyinMiniGameQrCodeBuffer,
  getDouyinOpenPlatformStatusSummary,
  handleDouyinOpenCallbackPayload,
  parseDouyinOpenAppEventPayload,
  resolveGameKeyByDouyinAppId,
} from '../douyin-open-platform';
import {
  deleteTesterAndUnbind,
  listTestersOverview,
  syncAllTesters,
  syncTesterById,
  upsertTesterAndSync,
} from '../game-testers';
import {
  cancelSingleWxMpMemberJob,
  cancelWxMpMemberJobs,
  claimNextWxMpMemberJob,
  createOrGrantWxMpMember,
  deleteWxMpMemberRecord,
  getWxMpMemberJobById,
  getWxMpMembersOverview,
  retryWxMpMemberGrants,
  updateWxMpMemberJobProgress,
} from '../wx-mp-members';
import {
  buildRawWechatAuthUrls,
  completeOpenPlatformAuthCode,
  createOpenPlatformAuthUrl,
  fetchMiniGameQrCodeBuffer,
  getOpenPlatformConfig,
  getOpenPlatformStatusSummary,
  handleOpenPlatformCallbackXml,
  parseOpenPlatformAppEventXml,
  refreshOpenPlatformRuntimeConfig,
  resolveGameKeyByWechatAppId,
  runOpenPlatformPermissionSelfTest,
  saveOpenPlatformRuntimeConfig,
  triggerWechatStartPushTicket,
  verifyWechatOpenGetSignature,
} from '../wechat-open-platform';
import {
  cancelAutomationJob,
  claimNextAutomationJob,
  enqueueReleaseAutomationJob,
  getAutomationJobById,
  getRunnerStatusSummary,
  listAutomationJobsForGame,
  listActiveReleaseJobs,
  listWechatMpSessionSnapshots,
  recordRunnerHeartbeat,
  recordWechatMpSessionSync,
  updateAutomationJobProgress,
} from '../release-runner';

function parseSource(raw?: unknown): ReleaseActionSource {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'miniprogram' || s === 'cli' || s === 'runner' || s === 'wechat_callback' || s === 'douyin_callback' || s === 'system') return s;
  return 'web';
}

export async function registerGameReleaseRoutes(app: FastifyInstance): Promise<void> {
  // 允许接收微信开放平台推送的 text/xml 回调体
  app.addContentTypeParser(['text/xml', 'application/xml'], { parseAs: 'string' }, (_req, body, done) => {
    done(null, typeof body === 'string' ? body : String(body || ''));
  });

  // =========================================================================
  // 一、经分管理后台 & 经分小程序受保护接口（受 Basic Auth 保护）
  // =========================================================================

  app.get('/api/manage/releases/overview', async (request) => {
    const q = (request.query || {}) as { refresh?: string };
    const refreshWechat = q.refresh === '1' || q.refresh === 'true';
    const data = await getReleaseOverview({ refreshWechat });
    return { ok: true, ...data, active_jobs: await listActiveReleaseJobs() };
  });

  app.get('/api/manage/releases/open-platform/status', async () => {
    const [status, douyinStatus] = await Promise.all([
      getOpenPlatformStatusSummary(),
      getDouyinOpenPlatformStatusSummary(),
    ]);
    return { ok: true, open_platform: status, douyin_open_platform: douyinStatus };
  });

  app.get('/api/manage/releases/douyin-open-platform/status', async () => {
    const douyinStatus = await getDouyinOpenPlatformStatusSummary();
    return { ok: true, douyin_open_platform: douyinStatus };
  });

  app.post('/api/manage/releases/douyin-open-platform/auth-url', async (request, reply) => {
    const body = (request.body || {}) as { redirect_uri?: string };
    try {
      const data = await createDouyinOpenAuthUrl(body.redirect_uri);
      return { ok: true, ...data };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/open-platform/auth-url', async (request, reply) => {
    const body = (request.body || {}) as { redirect_uri?: string };
    try {
      const data = await createOpenPlatformAuthUrl(body.redirect_uri);
      return { ok: true, ...data };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/open-platform/trigger-ticket', async () => {
    return triggerWechatStartPushTicket();
  });

  const handleOpenPlatformSelfTest = async () => {
    return runOpenPlatformPermissionSelfTest();
  };
  app.post('/api/manage/releases/open-platform/self-test', handleOpenPlatformSelfTest);
  app.get('/api/manage/releases/open-platform/self-test', handleOpenPlatformSelfTest);

  const handleSaveOpenConfig = async (
    request: { body: unknown },
    reply: { code: (n: number) => { send: (payload: unknown) => unknown } },
  ) => {
    const b = (request.body || {}) as {
      component_app_id?: string;
      component_secret?: string;
      token?: string;
      encoding_aes_key?: string;
    };
    try {
      await saveOpenPlatformRuntimeConfig(b);
      const status = await getOpenPlatformStatusSummary();
      return { ok: true, open_platform: status };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };
  app.post('/api/manage/releases/open-platform/config', handleSaveOpenConfig);
  app.patch('/api/manage/releases/open-platform/config', handleSaveOpenConfig);

  app.get('/api/manage/releases/:gameKey', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const q = (request.query || {}) as { refresh?: string; platform?: string };
    try {
      const refresh = q.refresh === '1' || q.refresh === 'true';
      return await getGameReleaseDetail(gameKey, {
        platform: q.platform,
        refreshWechat: refresh,
        refreshDouyin: refresh,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:gameKey/sync-wechat', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    try {
      return await getGameReleaseDetail(gameKey, { platform: 'wechat', refreshWechat: true });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:gameKey/sync-douyin', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    try {
      return await getGameReleaseDetail(gameKey, { platform: 'douyin', refreshDouyin: true });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get('/api/manage/releases/:gameKey/qrcode', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const q = (request.query || {}) as { env?: string; format?: string; platform?: string };
    const envVersion = q.env === 'release' ? 'release' : 'trial';
    const platform = normalizeReleasePlatform(q.platform);
    try {
      if (platform === 'douyin') {
        const latestQr = envVersion === 'trial' ? await getLatestTrialQrMeta(gameKey, 'douyin') : null;
        const { buffer, contentType } = await fetchDouyinMiniGameQrCodeBuffer(
          gameKey,
          envVersion,
          latestQr?.qr_data_url,
        );
        if (q.format === 'base64') {
          return {
            ok: true,
            game_key: gameKey,
            platform: 'douyin',
            env_version: envVersion,
            data_url: `data:${contentType};base64,${buffer.toString('base64')}`,
            short_url: latestQr?.qr_short_url || '',
            expire_at: latestQr?.qr_expire_at ?? null,
            test_channel: latestQr?.test_channel || '',
            version: latestQr?.version || '',
          };
        }
        reply.header('Cache-Control', 'private, max-age=120');
        return reply.type(contentType).send(buffer);
      }

      const { buffer, contentType } = await fetchMiniGameQrCodeBuffer(gameKey, envVersion);
      if (q.format === 'base64') {
        return {
          ok: true,
          game_key: gameKey,
          platform: 'wechat',
          env_version: envVersion,
          data_url: `data:${contentType};base64,${buffer.toString('base64')}`,
        };
      }
      reply.header('Cache-Control', 'private, max-age=300');
      return reply.type(contentType).send(buffer);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/report', async (request, reply) => {
    const b = (request.body || {}) as {
      build_id?: string;
      game_key?: string;
      game?: string;
      app_id?: string;
      platform?: string;
      version?: string;
      description?: string;
      package_size_kb?: number;
      cdn_data_url?: string;
      git_commit?: string;
      uploaded_by?: string;
      qr_data_url?: string;
      qr_short_url?: string;
      qr_expire_at?: number | null;
      test_channel?: string;
      source?: string;
    };
    const appIdClean = String(b.app_id || '').trim();
    const inferredPlatform = b.platform
      ? normalizeReleasePlatform(b.platform)
      : appIdClean.startsWith('tt')
        ? 'douyin'
        : 'wechat';
    const resolvedGame =
      String(b.game_key || b.game || '').trim() ||
      (appIdClean
        ? inferredPlatform === 'douyin'
          ? resolveGameKeyByDouyinAppId(appIdClean)
          : resolveGameKeyByWechatAppId(appIdClean)
        : '');
    try {
      const { record, created } = await reportTrialRelease({
        build_id: b.build_id,
        game_key: resolvedGame,
        platform: inferredPlatform,
        version: String(b.version || ''),
        description: b.description,
        package_size_kb: b.package_size_kb,
        cdn_data_url: b.cdn_data_url,
        git_commit: b.git_commit,
        uploaded_by: b.uploaded_by,
        qr_data_url: b.qr_data_url,
        qr_short_url: b.qr_short_url,
        qr_expire_at: b.qr_expire_at,
        test_channel: b.test_channel,
        source: parseSource(b.source),
      });
      // 新微信开发版刚上报时，立即自动派发一次免扫码 sync_status 刷新 MP 草稿列表，
      // 消除 15 分钟保活窗口内快照滞后于刚上传版本导致「不是唯一最新构建」误拦截。
      let autoSyncJobId: number | null = null;
      if (inferredPlatform === 'wechat' && created) {
        try {
          const status = await getRunnerStatusSummary();
          if (status.wechat_online) {
            const syncJob = await enqueueReleaseAutomationJob({
              game_key: record.game_key,
              platform: 'wechat',
              action: 'sync_status',
              options: {},
              actor: record.uploaded_by || 'cli',
              source: parseSource(b.source),
            });
            autoSyncJobId = syncJob.id;
          }
        } catch {
          // 自动同步为尽力加速项，不阻断版本上报主流程
        }
      }
      return { ok: true, created, release: record, auto_sync_job_id: autoSyncJobId };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:id/review', async (request, reply) => {
    const { id } = request.params as { id: string };
    const releaseId = Number(id);
    if (!Number.isInteger(releaseId) || releaseId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的版本记录 ID' });
    }
    const b = (request.body || {}) as {
      build_id?: string;
      decision?: 'approved' | 'rejected';
      reviewer?: string;
      notes?: string;
      source?: string;
    };
    if (b.decision !== 'approved' && b.decision !== 'rejected') {
      return reply.code(400).send({ ok: false, error: 'decision 必须为 approved 或 rejected' });
    }
    try {
      return await reviewTrialRelease(releaseId, {
        build_id: b.build_id,
        decision: b.decision,
        reviewer: '管理端（共享授权）',
        notes: b.notes,
        source: parseSource(b.source),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:id/submit-audit', async (request, reply) => {
    const { id } = request.params as { id: string };
    const releaseId = Number(id);
    if (!Number.isInteger(releaseId) || releaseId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的版本记录 ID' });
    }
    const b = (request.body || {}) as {
      build_id?: string;
      actor?: string;
      version_desc?: string;
      auto_publish?: boolean;
      feedback_info?: string;
      skip_qa_check?: boolean;
      auto_approve_qa?: boolean;
      source?: string;
    };
    try {
      return await submitReleaseForAudit(releaseId, {
        build_id: b.build_id,
        actor: '管理端（共享授权）',
        version_desc: b.version_desc,
        auto_publish: b.auto_publish,
        feedback_info: b.feedback_info,
        skip_qa_check: b.skip_qa_check,
        auto_approve_qa: b.auto_approve_qa,
        source: parseSource(b.source),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:id/undo-audit', async (request, reply) => {
    const { id } = request.params as { id: string };
    const releaseId = Number(id);
    if (!Number.isInteger(releaseId) || releaseId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的版本记录 ID' });
    }
    const b = (request.body || {}) as {
      build_id?: string; actor?: string; source?: string; confirm_wx_recalled?: boolean };
    try {
      return await undoReleaseAudit(releaseId, {
        build_id: b.build_id,
        actor: '管理端（共享授权）',
        source: parseSource(b.source),
        confirm_wx_recalled: Boolean(b.confirm_wx_recalled),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:id/sync-stage', async (request, reply) => {
    const { id } = request.params as { id: string };
    const releaseId = Number(id);
    if (!Number.isInteger(releaseId) || releaseId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的版本记录 ID' });
    }
    const b = (request.body || {}) as {
      stage?: string;
      note?: string;
      actor?: string;
      source?: string;
    };
    const allowed = new Set(['trial_verified', 'audit_submitted', 'audit_approved', 'released']);
    if (!b.stage || !allowed.has(b.stage)) {
      return reply.code(400).send({
        ok: false,
        error: 'stage 必须为 trial_verified | audit_submitted | audit_approved | released',
      });
    }
    try {
      return await syncReleaseStageManually(releaseId, {
        stage: b.stage as 'trial_verified' | 'audit_submitted' | 'audit_approved' | 'released',
        note: b.note,
        actor: '管理端（共享授权）',
        source: parseSource(b.source),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:id/publish', async (request, reply) => {
    const { id } = request.params as { id: string };
    const releaseId = Number(id);
    if (!Number.isInteger(releaseId) || releaseId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的版本记录 ID' });
    }
    const b = (request.body || {}) as {
      build_id?: string;
      mode?: 'full' | 'gray';
      confirm_publish?: boolean;
      auto_approve_qa?: boolean;
      gray_percent?: number;
      confirm_wx_released?: boolean;
      sync_runtime_control?: boolean;
      min_version?: string;
      force_update?: boolean;
      notice?: string;
      actor?: string;
      source?: string;
    };
    try {
      return await publishReleaseToExternal(releaseId, {
        build_id: b.build_id,
        mode: b.mode === 'gray' ? 'gray' : 'full',
        confirm_publish: b.confirm_publish === true,
        auto_approve_qa: b.auto_approve_qa === true,
        gray_percent: b.gray_percent,
        confirm_wx_released: b.confirm_wx_released,
        sync_runtime_control: b.sync_runtime_control,
        min_version: b.min_version,
        force_update: b.force_update,
        notice: b.notice,
        actor: '管理端（共享授权）',
        source: parseSource(b.source),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/releases/:gameKey/rollback', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const b = (request.body || {}) as {
      platform?: string;
      target_version?: string;
      target_app_version?: number | null;
      reason?: string;
      enable_maintenance?: boolean;
      actor?: string;
      source?: string;
    };
    try {
      return await rollbackGameRelease(gameKey, {
        platform: b.platform,
        target_version: b.target_version,
        target_app_version: b.target_app_version,
        reason: b.reason,
        enable_maintenance: b.enable_maintenance,
        actor: '管理端（共享授权）',
        source: parseSource(b.source),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.patch('/api/manage/releases/:gameKey/control', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const b = (request.body || {}) as {
      min_version?: string;
      latest_version?: string;
      force_update?: boolean;
      maintenance_mode?: boolean;
      notice?: string;
      channel?: string;
      trial_approved_version?: string;
      gray_percent?: number;
      feature_flags?: Record<string, boolean | number | string>;
      actor?: string;
      source?: string;
    };
    try {
      const control = await updateGameReleaseControl(gameKey, {
        ...b,
        source: parseSource(b.source),
      });
      return { ok: true, control };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // 兼容小程序不支持 PATCH 时直接 POST 更新运行时版本闸门
  app.post('/api/manage/releases/:gameKey/control', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const b = (request.body || {}) as {
      min_version?: string;
      latest_version?: string;
      force_update?: boolean;
      maintenance_mode?: boolean;
      notice?: string;
      channel?: string;
      trial_approved_version?: string;
      gray_percent?: number;
      feature_flags?: Record<string, boolean | number | string>;
      actor?: string;
      source?: string;
    };
    try {
      const control = await updateGameReleaseControl(gameKey, {
        ...b,
        source: parseSource(b.source),
      });
      return { ok: true, control };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // =========================================================================
  // 一（续 0）、双端发版受托执行器（Local Release Runner）与实时扫码中继接口
  // =========================================================================

  app.get('/api/manage/releases/runner/status', async () => {
    const runnerStatus = await getRunnerStatusSummary();
    return { ok: true, runner_status: runnerStatus };
  });

  app.post('/api/manage/releases/runner/heartbeat', async (request, reply) => {
    const b = (request.body || {}) as {
      runner_id?: string;
      hostname?: string;
      platforms?: string[];
      busy_job_id?: number | null;
      version?: string;
    };
    try {
      const runnerStatus = await recordRunnerHeartbeat({
        runner_id: String(b.runner_id || ''),
        hostname: b.hostname,
        platforms: b.platforms,
        busy_job_id: b.busy_job_id,
        version: b.version,
      });
      return { ok: true, runner_status: runnerStatus };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/manage/releases/runner/claim', async (request, reply) => {
    const b = (request.body || {}) as { runner_id?: string; platforms?: string[] };
    try {
      const job = await claimNextAutomationJob({
        runner_id: String(b.runner_id || ''),
        platforms: b.platforms,
      });
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/manage/releases/runner/jobs/:jobId/progress', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const b = (request.body || {}) as {
      runner_id?: string;
      status?: 'pending' | 'running' | 'awaiting_scan' | 'needs_review' | 'succeeded' | 'failed' | 'cancelled';
      step_text?: string;
      scan_hint?: string;
      qr_image_data_url?: string | null;
      result_screenshot_data_url?: string | null;
      live_snapshot?: {
        online_version?: string;
        audit_status_label?: string;
        audit_version?: string;
        exp_version?: string;
      } | null;
      error_message?: string;
    };
    try {
      const job = await updateAutomationJobProgress(id, b);
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/manage/releases/jobs/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const job = await getAutomationJobById(id);
    if (!job) return reply.code(404).send({ ok: false, error: `任务 #${id} 不存在` });
    return { ok: true, job };
  });

  app.get('/api/manage/releases/:gameKey/jobs', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const q = (request.query || {}) as { platform?: string; limit?: string };
    try {
      const plat = q.platform ? normalizeReleasePlatform(q.platform) : undefined;
      const jobs = await listAutomationJobsForGame(gameKey, plat, Number(q.limit || 10));
      return { ok: true, jobs };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/manage/releases/jobs/:jobId/cancel', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const b = (request.body || {}) as { confirm_not_executed?: boolean };
    try {
      const job = await cancelAutomationJob(id, '管理端（共享授权）', b.confirm_not_executed === true);
      return { ok: true, job };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.post('/api/manage/releases/:gameKey/runner-sync', async (request, reply) => {
    const { gameKey } = request.params as { gameKey: string };
    const b = (request.body || {}) as {
      platform?: string;
      actor?: string;
      source?: string;
      force_mp_login?: boolean;
    };
    const platform = normalizeReleasePlatform(b.platform);
    try {
      const status = await getRunnerStatusSummary();
      const online = platform === 'douyin' ? status.douyin_online : status.wechat_online;
      if (!online) {
        return reply.code(400).send({
          ok: false,
          error: '本机双端发版执行器当前离线，请先在本机启动 luckygua-release-runner',
        });
      }
      const forceMpLogin = b.force_mp_login === true;
      const job = await enqueueReleaseAutomationJob({
        game_key: gameKey,
        platform,
        action: 'sync_status',
        options: forceMpLogin ? { force_mp_login: true } : {},
        actor: '管理端（共享授权）',
        source: parseSource(b.source),
      });
      return {
        ok: true,
        executed_via: 'runner_queued',
        job,
        message:
          platform === 'douyin'
            ? '已派发抖音后台实时状态同步指令'
            : forceMpLogin
              ? '已派发微信 MP 扫码盯审接入指令'
              : '微信版本核对任务已受理',
      };
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  // 本机受托 Runner 定时保活/自动巡检回传微信 MP Cookie 会话真实三态（或全局 1 登免扫码开发版快照）
  app.post('/api/manage/releases/runner/wx-mp-sync', async (request, reply) => {
    const b = (request.body || {}) as {
      runner_id?: string;
      game_key?: string;
      sync_source?: 'mp_session' | 'wx_helper';
      session_alive?: boolean;
      account_name?: string;
      online_version?: string;
      audit_version?: string;
      audit_status_label?: string;
      audit_reject_reason?: string;
      audit_empty?: boolean;
      gray_version?: string;
      gray_percent?: number;
      exp_version?: string;
      draft_versions?: Array<{ version: string; desc?: string; uploader?: string; submit_time?: string }>;
      error?: string;
      actor?: string;
    };
    if (!b.game_key) {
      return reply.code(400).send({ ok: false, error: '缺少 game_key' });
    }
    try {
      return await recordWechatMpSessionSync({
        runner_id: b.runner_id,
        game_key: b.game_key,
        sync_source: b.sync_source,
        session_alive: b.session_alive === true,
        account_name: b.account_name,
        online_version: b.online_version,
        audit_version: b.audit_version,
        audit_status_label: b.audit_status_label,
        audit_reject_reason: b.audit_reject_reason,
        audit_empty: b.audit_empty === true ? true : undefined,
        gray_version: b.gray_version,
        gray_percent: typeof b.gray_percent === 'number' ? b.gray_percent : undefined,
        exp_version: b.exp_version,
        draft_versions: b.draft_versions,
        error: b.error,
        actor: b.actor || (b.sync_source === 'wx_helper' ? '全局免扫码同步' : 'MP自动巡检'),
        source: 'runner',
      });
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  // 供本机 Runner 获取需要优先巡检的微信小游戏清单（当前在审 + 已存 MP 会话）
  app.get('/api/manage/releases/runner/wx-poll-targets', async () => {
    const [ov, mpMap] = await Promise.all([
      getReleaseOverview({ refreshWechat: false, refreshDouyin: false }),
      listWechatMpSessionSnapshots().catch(() => new Map()),
    ]);
    const targets = ov.games
      .filter((g) => Boolean(g.wechat_app_id))
      .map((g) => {
        const snap = mpMap.get(g.game_key) || null;
        return {
          game_key: g.game_key,
          display_name: g.display_name,
          wechat_app_id: g.wechat_app_id,
          active_audit_stage: g.active_audit_release?.stage || '',
          active_audit_version: g.active_audit_release?.version || '',
          session_alive: Boolean(snap?.session_alive),
          last_synced_at: snap?.last_synced_at || 0,
        };
      });
    return { ok: true, targets };
  });

  // =========================================================================
  // 一（续）、全工作室体验成员矩阵接口（一键同步全部 14 款微信小游戏）
  // =========================================================================

  app.get('/api/manage/testers', async (request) => {
    const q = (request.query || {}) as { refresh?: string };
    return listTestersOverview({ refreshWechat: q.refresh === '1' || q.refresh === 'true' });
  });

  app.post('/api/manage/testers', async (request, reply) => {
    const b = (request.body || {}) as {
      wechat_id?: string;
      label?: string;
      role?: string;
      scope_mode?: string;
      game_keys?: string[];
    };
    try {
      return await upsertTesterAndSync({
        wechat_id: String(b.wechat_id || ''),
        label: b.label,
        role: b.role,
        scope_mode: b.scope_mode,
        game_keys: Array.isArray(b.game_keys) ? b.game_keys : undefined,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/testers/sync-all', async (request, reply) => {
    const b = (request.body || {}) as { game_key?: string };
    try {
      return await syncAllTesters({ gameKey: b.game_key });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/testers/:id/sync', async (request, reply) => {
    const { id } = request.params as { id: string };
    const testerId = Number(id);
    if (!Number.isInteger(testerId) || testerId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的体验成员 ID' });
    }
    const b = (request.body || {}) as {
      label?: string;
      role?: string;
      scope_mode?: string;
      game_keys?: string[];
    };
    try {
      return await syncTesterById(testerId, b);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.delete('/api/manage/testers/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const testerId = Number(id);
    if (!Number.isInteger(testerId) || testerId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的体验成员 ID' });
    }
    try {
      return await deleteTesterAndUnbind(testerId);
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  // =========================================================================
  // 一（再续）、微信 MP 全权限项目成员批量扫码授权（1 个微信号一键全游开放全部权限）
  // =========================================================================

  app.get('/api/manage/mp-members', async () => {
    return getWxMpMembersOverview();
  });

  app.post('/api/manage/mp-members', async (request, reply) => {
    const b = (request.body || {}) as {
      wechat_id?: string;
      label?: string;
      authority_mask?: number | number[];
      func_permission_mask?: number | number[];
      scope_mode?: string;
      game_keys?: string[];
      force_resync?: boolean;
    };
    try {
      return await createOrGrantWxMpMember({
        wechat_id: String(b.wechat_id || ''),
        label: b.label,
        authority_mask: b.authority_mask,
        func_permission_mask: b.func_permission_mask,
        scope_mode: b.scope_mode,
        game_keys: Array.isArray(b.game_keys) ? b.game_keys : undefined,
        force_resync: Boolean(b.force_resync),
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/mp-members/:id/retry', async (request, reply) => {
    const { id } = request.params as { id: string };
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的成员 ID' });
    }
    const b = (request.body || {}) as {
      game_keys?: string[];
      force_resync?: boolean;
      authority_mask?: number | number[];
      func_permission_mask?: number | number[];
    };
    try {
      return await retryWxMpMemberGrants(memberId, {
        game_keys: Array.isArray(b.game_keys) ? b.game_keys : undefined,
        force_resync: Boolean(b.force_resync),
        authority_mask: b.authority_mask,
        func_permission_mask: b.func_permission_mask,
      });
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.post('/api/manage/mp-members/:id/cancel', async (request, reply) => {
    const { id } = request.params as { id: string };
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的成员 ID' });
    }
    try {
      return await cancelWxMpMemberJobs(memberId);
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.delete('/api/manage/mp-members/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const memberId = Number(id);
    if (!Number.isInteger(memberId) || memberId <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的成员 ID' });
    }
    try {
      return await deleteWxMpMemberRecord(memberId);
    } catch (error) {
      return reply.code(400).send({ ok: false, error: error instanceof Error ? error.message : String(error) });
    }
  });

  app.get('/api/manage/mp-members/jobs/:jobId', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const job = await getWxMpMemberJobById(id);
    if (!job) return reply.code(404).send({ ok: false, error: '未找到该成员授权任务' });
    return { ok: true, job };
  });

  app.post('/api/manage/mp-members/jobs/:jobId/cancel', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    return cancelSingleWxMpMemberJob(id);
  });

  app.post('/api/manage/mp-members/runner/claim', async (request, reply) => {
    const b = (request.body || {}) as { runner_id?: string };
    const runnerId = String(b.runner_id || '').trim();
    if (!runnerId) return reply.code(400).send({ ok: false, error: '缺少 runner_id' });
    const job = await claimNextWxMpMemberJob(runnerId);
    return { ok: true, job };
  });

  app.post('/api/manage/mp-members/runner/jobs/:jobId/progress', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const id = Number(jobId);
    if (!Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ ok: false, error: '无效的任务 ID' });
    }
    const b = (request.body || {}) as {
      status?: 'pending' | 'running' | 'awaiting_scan' | 'succeeded' | 'failed' | 'cancelled';
      scan_phase?: '' | 'login' | 'confirm';
      step_text?: string;
      scan_hint?: string;
      qr_image_data_url?: string | null;
      result_screenshot_data_url?: string | null;
      granted_authority?: number;
      granted_func_permission?: number;
      func_permission_note?: string;
      member_nickname?: string;
      member_openid?: string;
      already_bound_role?: '' | 'admin' | 'member';
      error_message?: string;
    };
    const job = await updateWxMpMemberJobProgress(id, b);
    if (!job) return reply.code(404).send({ ok: false, error: '未找到该成员授权任务' });
    return { ok: true, job };
  });

  // =========================================================================
  // 二、微信开放平台第三方平台回调路由（由微信签名保护，免 Basic Auth）
  // =========================================================================

  app.get('/api/wechat/open/callback', async (request, reply) => {
    const q = (request.query || {}) as {
      signature?: string;
      timestamp?: string;
      nonce?: string;
      echostr?: string;
    };
    if (!q.echostr) {
      return reply.type('text/plain').send('ok');
    }
    const ok = await verifyWechatOpenGetSignature({
      signature: String(q.signature || ''),
      timestamp: String(q.timestamp || ''),
      nonce: String(q.nonce || ''),
    });
    if (!ok) {
      return reply.code(403).type('text/plain').send('invalid signature');
    }
    return reply.type('text/plain').send(String(q.echostr));
  });

  app.post('/api/wechat/open/callback', async (request, reply) => {
    const q = (request.query || {}) as {
      msg_signature?: string;
      timestamp?: string;
      nonce?: string;
    };
    try {
      await handleOpenPlatformCallbackXml({
        xml: typeof request.body === 'string' ? request.body : String(request.body || ''),
        msgSignature: String(q.msg_signature || ''),
        timestamp: String(q.timestamp || ''),
        nonce: String(q.nonce || ''),
      });
      return reply.type('text/plain').send('success');
    } catch (error) {
      request.log.warn(error, '微信第三方平台回调验签/处理失败');
      return reply.code(400).type('text/plain').send('fail');
    }
  });

  app.get('/api/wechat/open/events/:appId', async (request, reply) => {
    const q = (request.query || {}) as {
      signature?: string;
      timestamp?: string;
      nonce?: string;
      echostr?: string;
    };
    if (!q.echostr) {
      return reply.type('text/plain').send('ok');
    }
    const ok = await verifyWechatOpenGetSignature({
      signature: String(q.signature || ''),
      timestamp: String(q.timestamp || ''),
      nonce: String(q.nonce || ''),
    });
    if (!ok) {
      return reply.code(403).type('text/plain').send('invalid signature');
    }
    return reply.type('text/plain').send(String(q.echostr));
  });

  app.post('/api/wechat/open/events/:appId', async (request, reply) => {
    const { appId } = request.params as { appId: string };
    const q = (request.query || {}) as {
      msg_signature?: string;
      timestamp?: string;
      nonce?: string;
    };
    try {
      const parsed = await parseOpenPlatformAppEventXml({
        xml: typeof request.body === 'string' ? request.body : String(request.body || ''),
        msgSignature: String(q.msg_signature || ''),
        timestamp: String(q.timestamp || ''),
        nonce: String(q.nonce || ''),
      });
      const gameKey = resolveGameKeyByWechatAppId(appId);
      if (gameKey && (parsed.event === 'weapp_audit_success' || parsed.event === 'weapp_audit_fail')) {
        await applyWechatAuditCallbackEvent({
          gameKey,
          event: parsed.event,
          reason: parsed.reason,
        });
      }
      return reply.type('text/plain').send('success');
    } catch (error) {
      request.log.warn(error, '微信第三方平台消息事件处理失败');
      return reply.code(400).type('text/plain').send('fail');
    }
  });

  app.get('/api/wechat/open/go-auth', async (request, reply) => {
    const q = (request.query || {}) as { mode?: string; code?: string; redirect_uri?: string };
    const code = String(q.code || '').trim();
    const mode = String(q.mode || 'pc').toLowerCase() === 'mobile' ? 'mobile' : 'pc';
    if (!/^preauthcode@@@[A-Za-z0-9_-]{16,180}$/.test(code)) {
      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send('<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px"><h3>授权链接参数无效或已过期</h3><p>请在经分管理端或经分小程序重新点击「生成授权链接」。</p></body>');
    }
    await refreshOpenPlatformRuntimeConfig();
    const cfg = getOpenPlatformConfig();
    if (!cfg.componentAppId) {
      return reply.code(500).type('text/plain').send('WeChat Open Platform not configured');
    }
    const { raw_pc_auth_url, raw_mobile_auth_url } = buildRawWechatAuthUrls({
      componentAppId: cfg.componentAppId,
      preAuthCode: code,
      redirectUri: q.redirect_uri || undefined,
    });
    const targetUrl = mode === 'mobile' ? raw_mobile_auth_url : raw_pc_auth_url;
    const safeAttr = targetUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    const safeJs = JSON.stringify(targetUrl);
    return reply
      .header('Referrer-Policy', 'origin')
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">` +
          `<meta name="viewport" content="width=device-width,initial-scale=1">` +
          `<meta name="referrer" content="origin">` +
          `<title>正在前往微信第三方平台授权…</title>` +
          `<style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;background:#f8fafc;color:#0f172a;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}.card{max-width:440px;width:100%;background:#fff;border-radius:16px;padding:28px;box-shadow:0 8px 30px rgba(15,23,42,.08);text-align:center}h2{margin:0 0 10px;font-size:20px}p{margin:0 0 20px;font-size:14px;color:#475569;line-height:1.6}.btn{display:inline-block;background:#07c160;color:#fff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 24px;border-radius:10px}</style>` +
          `</head><body><div class="card">` +
          `<h2>幸运呱科技 · 微信第三方授权</h2>` +
          `<p>正在安全跳转至微信官方授权确认页（携带受信任发起页域名 www.luckygua.cn）…</p>` +
          `<a id="wx-go-auth" class="btn" href="${safeAttr}">立即前往微信授权</a>` +
          `</div><script>setTimeout(function(){var a=document.getElementById('wx-go-auth');if(a){a.click();}else{location.href=${safeJs};}},80);</script></body></html>`,
      );
  });

  app.get('/api/wechat/open/auth-callback', async (request, reply) => {
    const q = (request.query || {}) as { auth_code?: string };
    if (!q.auth_code) {
      return reply.code(400).type('text/html; charset=utf-8').send('<h3>缺少 auth_code，授权未完成</h3>');
    }
    try {
      const res = await completeOpenPlatformAuthCode(q.auth_code);
      if (res.game_key) {
        void syncAllTesters({ gameKey: res.game_key }).catch(() => {
          // 授权后静默同步预录入体验成员，不阻断回调展示
        });
      }
      return reply
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px;max-width:520px;margin:0 auto">` +
            `<h2>✅ 微信小游戏第三方授权成功</h2>` +
            `<p>小游戏：<strong>${res.nick_name || res.authorizer_appid}</strong> (${res.game_key || res.authorizer_appid})</p>` +
            `<p>现在可以在经分管理端与经分小程序直接提交审核、灰度与发布外网了。</p>` +
            `<p><a href="/game-analysis/manage?tab=releases">返回经分版本管理中心</a></p></body>`,
        );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return reply
        .code(400)
        .type('text/html; charset=utf-8')
        .send(`<h3>授权失败</h3><p>${msg}</p>`);
    }
  });

  // =========================================================================
  // 三、抖音开放平台第三方服务商（ISV）回调路由（由抖音签名保护，免 Basic Auth）
  // =========================================================================

  app.post('/api/douyin/open/callback', async (request, reply) => {
    const q = (request.query || {}) as { msg_signature?: string; timestamp?: string; nonce?: string };
    try {
      await handleDouyinOpenCallbackPayload({
        rawBody: request.body,
        msgSignature: String(q.msg_signature || ''),
        timestamp: String(q.timestamp || ''),
        nonce: String(q.nonce || ''),
      });
      return reply.type('text/plain').send('success');
    } catch (error) {
      request.log.warn(error, '抖音第三方服务商回调验签/处理失败');
      return reply.code(400).type('text/plain').send('fail');
    }
  });

  app.post('/api/douyin/open/events/:appId', async (request, reply) => {
    const { appId } = request.params as { appId: string };
    const q = (request.query || {}) as { msg_signature?: string; timestamp?: string; nonce?: string };
    try {
      const parsed = await parseDouyinOpenAppEventPayload({
        rawBody: request.body,
        msgSignature: String(q.msg_signature || ''),
        timestamp: String(q.timestamp || ''),
        nonce: String(q.nonce || ''),
      });
      const gameKey = resolveGameKeyByDouyinAppId(appId);
      if (gameKey && (parsed.event === 'PACKAGE_AUDIT' || parsed.status === 1 || parsed.status === 2)) {
        await applyDouyinAuditCallbackEvent({
          gameKey,
          status: parsed.status,
          reason: parsed.reason,
          version: parsed.version,
        });
      }
      return reply.type('text/plain').send('success');
    } catch (error) {
      request.log.warn(error, '抖音第三方服务商审核事件处理失败');
      return reply.code(400).type('text/plain').send('fail');
    }
  });

  app.get('/api/douyin/open/auth-callback', async (request, reply) => {
    const q = (request.query || {}) as { authorization_code?: string; auth_code?: string };
    const code = String(q.authorization_code || q.auth_code || '').trim();
    if (!code) {
      return reply.code(400).type('text/html; charset=utf-8').send('<h3>缺少 authorization_code，抖音授权未完成</h3>');
    }
    try {
      const res = await completeDouyinOpenAuthCode(code);
      return reply
        .type('text/html; charset=utf-8')
        .send(
          `<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif;padding:40px;max-width:520px;margin:0 auto">` +
            `<h2>✅ 抖音小游戏第三方服务商授权成功</h2>` +
            `<p>小游戏：<strong>${res.nick_name || res.authorizer_appid}</strong> (${res.game_key || res.authorizer_appid})</p>` +
            `<p>现在可以在经分后台与幸运呱管理小程序直接一键提交抖音审核、手动发外网与回滚了。</p>` +
            `<p><a href="/game-analysis/manage?tab=releases">返回经分版本管理中心</a></p></body>`,
        );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return reply.code(400).type('text/html; charset=utf-8').send(`<h3>抖音授权失败</h3><p>${msg}</p>`);
    }
  });
}
