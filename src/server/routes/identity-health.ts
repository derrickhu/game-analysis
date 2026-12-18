import type { FastifyInstance } from 'fastify';
import type mysql from 'mysql2/promise';

import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../shared/channel-session-health';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
} from '../../shared/publishing';
import { getMysqlPool } from '../db';
import { getRunnerStatusSummary } from '../release-runner';
import { createWxChannelsJob, getWxChannelsJob } from '../wx-channels/jobs';
import {
  cleanAccountKey,
  cleanPlatform,
  defaultAccountKeyForPlatform,
  ensureWxChannelsTables,
  listWxChannelsAccounts,
} from '../wx-channels/schema';
import { isAuthSessionFailureError } from '../wx-channels/scheduling';

export interface IdentityPlatformItem {
  platform: PublisherPlatform;
  label: string;
  short_label: string;
  account_key: string;
  nickname: string;
  avatar_url: string;
  session_alive: boolean;
  health: ChannelSessionHealth;
  urgency_rank: number;
  queued_count: number;
  running_count: number;
  recoverable_failed_count: number;
  next_scheduled_at: string;
  active_scan_job: {
    id: number;
    action: string;
    status: string;
    step_text: string;
    scan_hint: string;
    qr_image_data_url: string;
    short_title: string;
    error_message: string;
    updated_at: number;
  } | null;
}

export interface IdentityHealthResponse {
  ok: true;
  generated_at: number;
  runner_online: boolean;
  summary: {
    total_platforms: number;
    healthy_count: number;
    expiring_soon_count: number;
    expired_count: number;
    awaiting_scan_count: number;
    urgent_count: number;
    total_queued_jobs: number;
    total_recoverable_jobs: number;
  };
  platforms: IdentityPlatformItem[];
}

function urgencyRank(status: ChannelSessionHealth['status'], hasAwaitingScan: boolean): number {
  if (hasAwaitingScan) return 0;
  if (status === 'expired') return 1;
  if (status === 'expiring_soon') return 2;
  if (status === 'unbound') return 3;
  return 4;
}

export async function registerIdentityHealthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/identity/health', async () => {
    await ensureWxChannelsTables();
    const pool = await getMysqlPool();
    const now = Date.now();
    const failedCutoff = now - 7 * 86_400_000;

    const [runnerSummary, accounts, jobRowsResult] = await Promise.all([
      getRunnerStatusSummary().catch(() => ({ online: false })),
      listWxChannelsAccounts(),
      pool.query<mysql.RowDataPacket[]>(
        `SELECT id, platform, account_key, action, status, scheduled_at, short_title,
                step_text, scan_hint, error_message, updated_at,
                CASE WHEN status IN ('awaiting_scan', 'running') THEN qr_image_data_url ELSE NULL END AS qr_image_data_url
           FROM wx_channels_publish_jobs
          WHERE status IN ('queued', 'running', 'awaiting_scan')
             OR (status = 'failed' AND action = 'publish_video' AND updated_at >= ?)
          ORDER BY id DESC
          LIMIT 300`,
        [failedCutoff],
      ),
    ]);

    const jobRows = jobRowsResult[0] || [];
    const accByPlat = new Map<PublisherPlatform, (typeof accounts)[number]>();
    for (const acc of accounts) {
      const p = cleanPlatform(acc.platform);
      if (!accByPlat.has(p)) accByPlat.set(p, acc);
    }

    const items: IdentityPlatformItem[] = PUBLISHER_PLATFORM_ORDER.map((plat) => {
      const meta = PUBLISHER_PLATFORM_META[plat];
      const acc = accByPlat.get(plat);
      const accountKey = acc?.account_key || defaultAccountKeyForPlatform(plat);
      const platJobs = jobRows.filter((r) => cleanPlatform(String(r.platform || '')) === plat);

      let queuedCount = 0;
      let runningCount = 0;
      let recoverableCount = 0;
      let nextScheduledAt = '';
      let activeScanJob: IdentityPlatformItem['active_scan_job'] = null;

      for (const r of platJobs) {
        const st = String(r.status || '');
        const act = String(r.action || '');
        if (act === 'publish_video' && st === 'queued') {
          queuedCount += 1;
          const sched = String(r.scheduled_at || '').trim();
          if (sched && (!nextScheduledAt || sched < nextScheduledAt)) {
            nextScheduledAt = sched;
          }
        } else if (act === 'publish_video' && (st === 'running' || st === 'awaiting_scan')) {
          runningCount += 1;
        } else if (act === 'publish_video' && st === 'failed' && isAuthSessionFailureError(String(r.error_message || ''))) {
          recoverableCount += 1;
        }

        // Prioritize any live awaiting_scan job, or active bind_login job
        if (!activeScanJob && st === 'awaiting_scan') {
          activeScanJob = {
            id: Number(r.id),
            action: act,
            status: st,
            step_text: String(r.step_text || ''),
            scan_hint: String(r.scan_hint || ''),
            qr_image_data_url: String(r.qr_image_data_url || ''),
            short_title: String(r.short_title || ''),
            error_message: String(r.error_message || ''),
            updated_at: Number(r.updated_at || 0),
          };
        } else if (!activeScanJob && act === 'bind_login' && (st === 'queued' || st === 'running')) {
          activeScanJob = {
            id: Number(r.id),
            action: act,
            status: st,
            step_text: String(r.step_text || ''),
            scan_hint: String(r.scan_hint || ''),
            qr_image_data_url: String(r.qr_image_data_url || ''),
            short_title: String(r.short_title || ''),
            error_message: String(r.error_message || ''),
            updated_at: Number(r.updated_at || 0),
          };
        }
      }

      const health = evaluateChannelSessionHealth({
        platform: plat,
        session_alive: Boolean(acc?.session_alive),
        cookie_ttl_summary: acc?.cookie_ttl_summary,
        last_login_at: acc?.last_login_at,
        last_synced_at: acc?.last_synced_at,
        last_error: acc?.last_error,
        next_scheduled_job_at: nextScheduledAt,
        queued_jobs_count: queuedCount + runningCount,
      });

      const hasAwaiting = Boolean(activeScanJob && activeScanJob.status === 'awaiting_scan');

      return {
        platform: plat,
        label: meta.label,
        short_label: meta.shortLabel,
        account_key: accountKey,
        nickname: acc?.nickname || '',
        avatar_url: acc?.avatar_url || '',
        session_alive: Boolean(acc?.session_alive),
        health,
        urgency_rank: urgencyRank(health.status, hasAwaiting),
        queued_count: queuedCount,
        running_count: runningCount,
        recoverable_failed_count: recoverableCount,
        next_scheduled_at: nextScheduledAt,
        active_scan_job: activeScanJob,
      };
    });

    items.sort((a, b) => a.urgency_rank - b.urgency_rank);

    const healthyCount = items.filter((i) => i.session_alive && i.active_scan_job?.status !== 'awaiting_scan').length;
    const expiringSoonCount = items.filter((i) => i.session_alive && i.health.status === 'expiring_soon').length;
    const expiredCount = items.filter((i) => !i.session_alive || i.health.status === 'expired' || i.health.status === 'unbound').length;
    const awaitingScanCount = items.filter((i) => i.active_scan_job?.status === 'awaiting_scan').length;
    // 仅真正已失效 / 未绑定 / 正在卡扫码阻断才计入 urgent_count；临期/快过期（仍在线）不弹窗打扰
    const urgentCount = items.filter(
      (i) =>
        i.active_scan_job?.status === 'awaiting_scan' ||
        !i.session_alive ||
        i.health.status === 'expired' ||
        i.health.status === 'unbound',
    ).length;

    const payload: IdentityHealthResponse = {
      ok: true,
      generated_at: now,
      runner_online: Boolean(runnerSummary.online),
      summary: {
        total_platforms: items.length,
        healthy_count: healthyCount,
        expiring_soon_count: expiringSoonCount,
        expired_count: expiredCount,
        awaiting_scan_count: awaitingScanCount,
        urgent_count: urgentCount,
        total_queued_jobs: items.reduce((s, i) => s + i.queued_count + i.running_count, 0),
        total_recoverable_jobs: items.reduce((s, i) => s + i.recoverable_failed_count, 0),
      },
      platforms: items,
    };

    return payload;
  });

  app.post('/api/identity/refresh', async (request, reply) => {
    try {
      await ensureWxChannelsTables();
      const body = (request.body || {}) as { platform?: PublisherPlatform; account_key?: string };
      const plat = cleanPlatform(body.platform);
      const accountKey = cleanAccountKey(body.account_key || defaultAccountKeyForPlatform(plat));
      const pool = await getMysqlPool();

      // 若已有进行中的扫码/登录任务，直接复用避免重复弹窗
      const [activeRows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id FROM wx_channels_publish_jobs
          WHERE platform = ?
            AND account_key = ?
            AND (
              status = 'awaiting_scan'
              OR (action = 'bind_login' AND status IN ('queued', 'running'))
            )
          ORDER BY id DESC LIMIT 1`,
        [plat, accountKey],
      );
      if (activeRows?.[0]?.id) {
        const existingJob = await getWxChannelsJob(Number(activeRows[0].id), { omitLargeImages: false });
        if (existingJob) return { ok: true, reused: true, job: existingJob };
      }

      const job = await createWxChannelsJob({
        platform: plat,
        account_key: accountKey,
        game_key: 'biehuang',
        action: 'bind_login',
        auto_queue: true,
        actor: 'boss-identity-guard',
      });
      return { ok: true, reused: false, job };
    } catch (error) {
      return reply.code(400).send({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
}
