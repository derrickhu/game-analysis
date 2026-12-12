/**
 * 统一双端（微信 MP + 抖音开放平台）手机端一键发版执行器指令队列与实时扫码中继服务。
 *
 * 架构闭环：
 *   1. 手机（幸运呱管理小程序）或 Web 下发提审 / 撤审 / 发布 / 灰度 / 回滚 / 实时抓取指令；
 *   2. 若本机受托 Release Runner 在线（最近 45 秒有心跳），立即入队 release_automation_jobs；
 *   3. 本机 Runner 认领任务，使用管理员本人预登录的真实 Chrome Profile 操作官方后台；
 *   4. 任何需要登录或管理员确认扫码的节点（绝不绕过任何安全验证），Runner 截取官方二维码推送为 awaiting_scan，
 *      小程序实时弹出官方二维码供老板手机直接扫码确认，确认后 Runner 自动走完并回传控制台回执截图，同步更新台账。
 */

import {
  normalizeReleasePlatform,
  type ReleaseActionSource,
  type ReleaseAutomationAction,
  type ReleaseAutomationJobRecord,
  type ReleaseAutomationJobStatus,
  type ReleaseAutomationLiveSnapshot,
  type ReleasePlatform,
  type ReleaseRunnerHostInfo,
  type ReleaseRunnerStatusSummary,
  type WechatMpDraftItem,
  type WechatMpSessionSnapshot,
} from '../shared/game-release';
import { getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool } from './db';
import { fetchWechatLiveVersionSnapshot } from './wechat-open-platform';

const RUNNER_ONLINE_TTL_MS = 45_000;
const JOB_STALE_TIMEOUT_MS = 12 * 60_000;

let runnerTablesReady = false;
let runnerTablesPromise: Promise<void> | null = null;

export async function ensureReleaseRunnerTables(): Promise<void> {
  if (runnerTablesReady) return;
  if (runnerTablesPromise) return runnerTablesPromise;
  runnerTablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS release_runner_hosts (
        runner_id VARCHAR(96) NOT NULL PRIMARY KEY,
        hostname VARCHAR(128) NOT NULL DEFAULT '',
        platforms_json VARCHAR(256) NOT NULL DEFAULT '["wechat","douyin"]',
        busy_job_id BIGINT UNSIGNED NULL,
        version VARCHAR(32) NOT NULL DEFAULT '1.0.0',
        last_heartbeat_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS release_automation_jobs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        release_id BIGINT UNSIGNED NULL,
        game_key VARCHAR(64) NOT NULL,
        display_name VARCHAR(128) NOT NULL DEFAULT '',
        platform VARCHAR(24) NOT NULL DEFAULT 'douyin',
        app_id VARCHAR(64) NOT NULL DEFAULT '',
        version VARCHAR(32) NOT NULL DEFAULT '',
        description VARCHAR(512) NOT NULL DEFAULT '',
        test_channel VARCHAR(32) NOT NULL DEFAULT '',
        action VARCHAR(32) NOT NULL,
        options_json TEXT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'pending',
        runner_id VARCHAR(96) NOT NULL DEFAULT '',
        step_text VARCHAR(256) NOT NULL DEFAULT '',
        scan_hint VARCHAR(256) NOT NULL DEFAULT '',
        qr_image_data_url MEDIUMTEXT NULL,
        result_screenshot_data_url MEDIUMTEXT NULL,
        live_snapshot_json TEXT NULL,
        error_message VARCHAR(1000) NOT NULL DEFAULT '',
        actor VARCHAR(64) NOT NULL DEFAULT '管理员',
        source VARCHAR(32) NOT NULL DEFAULT 'miniprogram',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        finished_at BIGINT NULL,
        KEY idx_raj_status_created (status, created_at),
        KEY idx_raj_game_plat (game_key, platform, updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_mp_session_snapshots (
        game_key VARCHAR(64) NOT NULL PRIMARY KEY,
        runner_id VARCHAR(96) NOT NULL DEFAULT '',
        session_alive TINYINT(1) NOT NULL DEFAULT 0,
        account_name VARCHAR(128) NOT NULL DEFAULT '',
        online_version VARCHAR(32) NOT NULL DEFAULT '',
        audit_version VARCHAR(32) NOT NULL DEFAULT '',
        audit_status_label VARCHAR(64) NOT NULL DEFAULT '',
        audit_reject_reason VARCHAR(512) NOT NULL DEFAULT '',
        exp_version VARCHAR(32) NOT NULL DEFAULT '',
        draft_versions_json TEXT NULL,
        last_synced_at BIGINT NOT NULL,
        last_alive_at BIGINT NULL,
        last_error VARCHAR(512) NOT NULL DEFAULT '',
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    runnerTablesReady = true;
  })().finally(() => {
    runnerTablesPromise = null;
  });
  return runnerTablesPromise;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw || typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapJobRow(row: Record<string, unknown>, opts?: { omitLargeImages?: boolean }): ReleaseAutomationJobRecord {
  const omit = Boolean(opts?.omitLargeImages);
  return {
    id: Number(row.id),
    release_id: row.release_id != null ? Number(row.release_id) : null,
    game_key: String(row.game_key || ''),
    display_name: String(row.display_name || ''),
    platform: normalizeReleasePlatform(String(row.platform || 'wechat')),
    app_id: String(row.app_id || ''),
    version: String(row.version || ''),
    description: String(row.description || ''),
    test_channel: String(row.test_channel || ''),
    action: String(row.action || 'sync_status') as ReleaseAutomationAction,
    options: safeJsonParse(row.options_json, {}),
    status: String(row.status || 'pending') as ReleaseAutomationJobStatus,
    runner_id: String(row.runner_id || ''),
    step_text: String(row.step_text || ''),
    scan_hint: String(row.scan_hint || ''),
    qr_image_data_url: omit ? '' : String(row.qr_image_data_url || ''),
    result_screenshot_data_url: omit ? '' : String(row.result_screenshot_data_url || ''),
    live_snapshot: safeJsonParse<ReleaseAutomationLiveSnapshot | null>(row.live_snapshot_json, null),
    error_message: String(row.error_message || ''),
    actor: String(row.actor || '管理员'),
    source: (String(row.source || 'miniprogram') as ReleaseActionSource) || 'miniprogram',
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    finished_at: row.finished_at != null ? Number(row.finished_at) : null,
  };
}

async function expireStaleJobs(): Promise<void> {
  const pool = await getMysqlPool();
  const now = Date.now();
  const cutoff = now - JOB_STALE_TIMEOUT_MS;
  await pool.query(
    `UPDATE release_automation_jobs
        SET status = 'failed',
            error_message = IF(error_message = '', '执行器超时未响应（超过 12 分钟），请确认本机 Runner 运行正常后重试', error_message),
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE status IN ('pending', 'running', 'awaiting_scan')
        AND updated_at < ?`,
    [now, now, cutoff],
  );
}

export async function recordRunnerHeartbeat(input: {
  runner_id: string;
  hostname?: string;
  platforms?: string[];
  busy_job_id?: number | null;
  version?: string;
}): Promise<ReleaseRunnerStatusSummary> {
  await ensureReleaseRunnerTables();
  const runnerId = String(input.runner_id || '').trim().slice(0, 96);
  if (!runnerId) throw new Error('缺少 runner_id');
  const hostname = String(input.hostname || runnerId).trim().slice(0, 128);
  const plats = Array.isArray(input.platforms) && input.platforms.length > 0
    ? Array.from(new Set(input.platforms.map((p) => normalizeReleasePlatform(p))))
    : (['wechat', 'douyin'] as ReleasePlatform[]);
  const busyJobId = input.busy_job_id && Number.isInteger(Number(input.busy_job_id)) ? Number(input.busy_job_id) : null;
  const version = String(input.version || '1.0.0').trim().slice(0, 32);
  const now = Date.now();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO release_runner_hosts (
       runner_id, hostname, platforms_json, busy_job_id, version, last_heartbeat_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       hostname = VALUES(hostname),
       platforms_json = VALUES(platforms_json),
       busy_job_id = VALUES(busy_job_id),
       version = VALUES(version),
       last_heartbeat_at = VALUES(last_heartbeat_at),
       updated_at = VALUES(updated_at)`,
    [runnerId, hostname, JSON.stringify(plats), busyJobId, version, now, now],
  );
  return getRunnerStatusSummary();
}

export async function getRunnerStatusSummary(): Promise<ReleaseRunnerStatusSummary> {
  await ensureReleaseRunnerTables();
  await expireStaleJobs().catch(() => {});
  const pool = await getMysqlPool();
  const now = Date.now();
  const [hostRows] = await pool.query(`SELECT * FROM release_runner_hosts ORDER BY last_heartbeat_at DESC LIMIT 20`);
  const [activeRows] = await pool.query(
    `SELECT COUNT(*) AS cnt FROM release_automation_jobs WHERE status IN ('pending', 'running', 'awaiting_scan')`,
  );
  const activeCount = Number((activeRows as Array<Record<string, unknown>>)[0]?.cnt || 0);

  const runners: ReleaseRunnerHostInfo[] = (hostRows as Array<Record<string, unknown>>).map((r) => {
    const lastHb = Number(r.last_heartbeat_at || 0);
    const platforms = safeJsonParse<ReleasePlatform[]>(r.platforms_json, ['wechat', 'douyin']);
    return {
      runner_id: String(r.runner_id || ''),
      hostname: String(r.hostname || ''),
      platforms,
      busy_job_id: r.busy_job_id != null ? Number(r.busy_job_id) : null,
      version: String(r.version || '1.0.0'),
      last_heartbeat_at: lastHb,
      online: now - lastHb <= RUNNER_ONLINE_TTL_MS,
    };
  });

  const onlineRunners = runners.filter((r) => r.online);
  return {
    online: onlineRunners.length > 0,
    runner_count: onlineRunners.length,
    wechat_online: onlineRunners.some((r) => r.platforms.includes('wechat')),
    douyin_online: onlineRunners.some((r) => r.platforms.includes('douyin')),
    active_jobs_count: activeCount,
    runners,
  };
}

export async function isRunnerOnlineForPlatform(platform: ReleasePlatform): Promise<boolean> {
  const summary = await getRunnerStatusSummary();
  return platform === 'douyin' ? summary.douyin_online : summary.wechat_online;
}

export async function enqueueReleaseAutomationJob(input: {
  release_id?: number | null;
  game_key: string;
  platform: ReleasePlatform;
  app_id?: string;
  version?: string;
  description?: string;
  test_channel?: string;
  action: ReleaseAutomationAction;
  options?: {
    auto_publish?: boolean;
    gray_percent?: number;
    target_version?: string;
    reason?: string;
    sync_all_games?: boolean;
    force_mp_login?: boolean;
  };
  actor?: string;
  source?: ReleaseActionSource;
}): Promise<ReleaseAutomationJobRecord> {
  await ensureReleaseRunnerTables();
  await expireStaleJobs().catch(() => {});
  const gameKey = resolveCanonicalGameKey(input.game_key);
  const desc = getGameDescriptor(gameKey);
  const displayName = desc?.displayName || gameKey;
  const platform = normalizeReleasePlatform(input.platform);
  const appId = String(
    input.app_id || (platform === 'douyin' ? desc?.douyinAppId : desc?.wechatAppId) || '',
  ).trim();
  const version = String(input.version || '').trim().slice(0, 32);
  const description = String(input.description || '').trim().slice(0, 500);
  const testChannel = String(input.test_channel || '').trim().slice(0, 32);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const source = input.source || 'miniprogram';
  const now = Date.now();
  const pool = await getMysqlPool();

  // 取消同一游戏+同平台残留的旧未完成任务，避免重复并发点击冲突
  await pool.query(
    `UPDATE release_automation_jobs
        SET status = 'cancelled',
            error_message = '已被新的发版指令替代',
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE game_key = ? AND platform = ? AND status IN ('pending', 'awaiting_scan')`,
    [now, now, gameKey, platform],
  );

  const platLabel = platform === 'douyin' ? '抖音开放平台' : '微信公众平台';
  const [ins] = await pool.query(
    `INSERT INTO release_automation_jobs (
       release_id, game_key, display_name, platform, app_id, version, description, test_channel,
       action, options_json, status, step_text, actor, source, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`,
    [
      input.release_id ?? null,
      gameKey,
      displayName,
      platform,
      appId,
      version,
      description,
      testChannel,
      input.action,
      JSON.stringify(input.options || {}),
      `指令已入队，等待本机发版执行器连接${platLabel}…`,
      actor,
      source,
      now,
      now,
    ],
  );
  const jobId = Number((ins as { insertId: number }).insertId);
  return (await getAutomationJobById(jobId))!;
}

export async function getAutomationJobById(jobId: number): Promise<ReleaseAutomationJobRecord | null> {
  await ensureReleaseRunnerTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM release_automation_jobs WHERE id = ? LIMIT 1`, [jobId]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapJobRow(first) : null;
}

export async function listAutomationJobsForGame(
  gameKeyInput: string,
  platform?: ReleasePlatform,
  limit = 10,
): Promise<ReleaseAutomationJobRecord[]> {
  await ensureReleaseRunnerTables();
  await expireStaleJobs().catch(() => {});
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const pool = await getMysqlPool();
  const safeLimit = Math.max(1, Math.min(30, limit));
  const [rows] = platform
    ? await pool.query(
        `SELECT * FROM release_automation_jobs
          WHERE game_key = ? AND platform = ?
          ORDER BY created_at DESC LIMIT ?`,
        [gameKey, platform, safeLimit],
      )
    : await pool.query(
        `SELECT * FROM release_automation_jobs
          WHERE game_key = ?
          ORDER BY created_at DESC LIMIT ?`,
        [gameKey, safeLimit],
      );
  return (rows as Array<Record<string, unknown>>).map((r) => {
    const active = ['pending', 'running', 'awaiting_scan'].includes(String(r.status || ''));
    return mapJobRow(r, { omitLargeImages: !active });
  });
}

export async function claimNextAutomationJob(input: {
  runner_id: string;
  platforms?: string[];
}): Promise<ReleaseAutomationJobRecord | null> {
  await ensureReleaseRunnerTables();
  await expireStaleJobs().catch(() => {});
  const runnerId = String(input.runner_id || '').trim().slice(0, 96);
  if (!runnerId) throw new Error('缺少 runner_id');
  const plats = Array.isArray(input.platforms) && input.platforms.length > 0
    ? Array.from(new Set(input.platforms.map((p) => normalizeReleasePlatform(p))))
    : (['wechat', 'douyin'] as ReleasePlatform[]);
  const pool = await getMysqlPool();
  const placeholders = plats.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT id FROM release_automation_jobs
      WHERE status = 'pending' AND platform IN (${placeholders})
      ORDER BY created_at ASC LIMIT 1`,
    plats,
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  if (!first) return null;
  const jobId = Number(first.id);
  const now = Date.now();
  const [upd] = await pool.query(
    `UPDATE release_automation_jobs
        SET status = 'running', runner_id = ?, step_text = '执行器已接单，正在拉起官方后台…', updated_at = ?
      WHERE id = ? AND status = 'pending'`,
    [runnerId, now, jobId],
  );
  if (Number((upd as { affectedRows?: number }).affectedRows || 0) === 0) {
    return null;
  }
  await pool.query(
    `UPDATE release_runner_hosts SET busy_job_id = ?, last_heartbeat_at = ?, updated_at = ? WHERE runner_id = ?`,
    [jobId, now, now, runnerId],
  );
  return getAutomationJobById(jobId);
}

export async function cancelAutomationJob(jobId: number, actor = '管理员'): Promise<ReleaseAutomationJobRecord> {
  await ensureReleaseRunnerTables();
  const job = await getAutomationJobById(jobId);
  if (!job) throw new Error(`未找到发版任务 #${jobId}`);
  const now = Date.now();
  const pool = await getMysqlPool();
  await pool.query(
    `UPDATE release_automation_jobs
        SET status = 'cancelled',
            step_text = '已手动取消',
            error_message = ?,
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE id = ? AND status IN ('pending', 'running', 'awaiting_scan')`,
    [`由 ${actor} 在移动端取消`, now, now, jobId],
  );
  return (await getAutomationJobById(jobId))!;
}

export async function updateAutomationJobProgress(
  jobId: number,
  input: {
    runner_id?: string;
    status?: ReleaseAutomationJobStatus;
    step_text?: string;
    scan_hint?: string;
    qr_image_data_url?: string | null;
    result_screenshot_data_url?: string | null;
    live_snapshot?: ReleaseAutomationLiveSnapshot | null;
    error_message?: string;
  },
): Promise<ReleaseAutomationJobRecord> {
  await ensureReleaseRunnerTables();
  const existing = await getAutomationJobById(jobId);
  if (!existing) throw new Error(`未找到发版任务 #${jobId}`);
  if (existing.status === 'cancelled') return existing;

  const pool = await getMysqlPool();
  const now = Date.now();
  const nextStatus = input.status || existing.status;
  const isFinal = nextStatus === 'succeeded' || nextStatus === 'failed' || nextStatus === 'cancelled';

  const nextQr =
    nextStatus === 'awaiting_scan'
      ? input.qr_image_data_url !== undefined
        ? String(input.qr_image_data_url || '')
        : existing.qr_image_data_url
      : '';
  const nextShot =
    input.result_screenshot_data_url !== undefined
      ? String(input.result_screenshot_data_url || '')
      : existing.result_screenshot_data_url;
  const nextSnapshot =
    input.live_snapshot !== undefined ? input.live_snapshot : existing.live_snapshot;

  await pool.query(
    `UPDATE release_automation_jobs
        SET status = ?,
            step_text = ?,
            scan_hint = ?,
            qr_image_data_url = ?,
            result_screenshot_data_url = ?,
            live_snapshot_json = ?,
            error_message = ?,
            finished_at = CASE WHEN ? = 1 THEN COALESCE(finished_at, ?) ELSE finished_at END,
            updated_at = ?
      WHERE id = ?`,
    [
      nextStatus,
      String(input.step_text ?? existing.step_text).slice(0, 255),
      String(input.scan_hint ?? (nextStatus === 'awaiting_scan' ? existing.scan_hint : '')).slice(0, 255),
      nextQr || null,
      nextShot || null,
      nextSnapshot ? JSON.stringify(nextSnapshot) : null,
      String(input.error_message ?? existing.error_message).slice(0, 990),
      isFinal ? 1 : 0,
      now,
      now,
      jobId,
    ],
  );

  if (isFinal && (input.runner_id || existing.runner_id)) {
    await pool.query(
      `UPDATE release_runner_hosts SET busy_job_id = NULL, last_heartbeat_at = ?, updated_at = ? WHERE runner_id = ?`,
      [now, now, input.runner_id || existing.runner_id],
    );
  }

  // 任务成功完成时，自动同步推进 game_releases 台账与审计日志，做到真正端到端闭环
  if (nextStatus === 'succeeded') {
    await syncLedgerOnRunnerSuccess(existing, nextSnapshot, now).catch(() => {});
  } else if (nextStatus === 'failed' && existing.release_id) {
    await pool
      .query(
        `INSERT INTO game_release_logs (game_key, release_id, version, action, actor, source, result, detail, created_at)
         VALUES (?, ?, ?, ?, ?, 'runner', 'failed', ?, ?)`,
        [
          existing.game_key,
          existing.release_id,
          existing.version,
          `runner_${existing.platform}_${existing.action}`,
          existing.actor,
          String(input.error_message || '执行失败').slice(0, 950),
          now,
        ],
      )
      .catch(() => {});
  }

  return (await getAutomationJobById(jobId))!;
}

async function syncLedgerOnRunnerSuccess(
  job: ReleaseAutomationJobRecord,
  snapshot: ReleaseAutomationLiveSnapshot | null,
  now: number,
): Promise<void> {
  const pool = await getMysqlPool();
  const relId = job.release_id;

  if (job.action === 'submit_audit' && relId) {
    const autoPub = Boolean(job.options?.auto_publish);
    // 微信提审成功瞬间记录当前微信回滚历史顶部 app_version 基准，用于后续 0 玩家自动感知「已发外网」
    let baselineAppVer: number | null = null;
    if (job.platform === 'wechat') {
      try {
        const snap = await fetchWechatLiveVersionSnapshot(job.game_key, { forceRefresh: true });
        const topAppVer = Number(snap.history_versions?.[0]?.app_version || 0);
        if (topAppVer > 0) baselineAppVer = topAppVer;
      } catch {
        // ignore transient fetch failure; next overview/detail refresh backfills baseline
      }
    }
    await pool.query(
      `UPDATE game_releases
          SET stage = 'audit_submitted',
              wx_audit_status = ?,
              wx_audit_reason = '',
              wx_baseline_app_version = COALESCE(?, wx_baseline_app_version),
              updated_at = ?
        WHERE id = ?`,
      [autoPub ? 'submitted_auto_publish' : 'submitted', baselineAppVer, now, relId],
    );
  } else if (job.action === 'undo_audit' && relId) {
    await pool.query(
      `UPDATE game_releases
          SET stage = 'trial_verified',
              wx_audit_status = 'recalled',
              updated_at = ?
        WHERE id = ?`,
      [now, relId],
    );
  } else if (job.action === 'publish_full' && relId) {
    const publishedVer = String(snapshot?.online_version || job.version || '').trim().replace(/^v/i, '');
    await pool.query(
      `UPDATE game_releases
          SET stage = 'released',
              wx_audit_status = 'released',
              gray_percent = 0,
              released_at = COALESCE(released_at, ?),
              updated_at = ?
        WHERE id = ?`,
      [now, now, relId],
    );
    if (publishedVer) {
      await pool.query(
        `INSERT INTO game_release_controls (
           game_key, latest_version, gray_percent, channel, updated_by, updated_at
         ) VALUES (?, ?, 0, 'release', ?, ?)
         ON DUPLICATE KEY UPDATE
           latest_version = VALUES(latest_version),
           gray_percent = 0,
           channel = 'release',
           updated_by = VALUES(updated_by),
           updated_at = VALUES(updated_at)`,
        [job.game_key, publishedVer, job.actor, now],
      );
    }
  } else if (job.action === 'publish_gray' && relId) {
    const pct = Math.max(1, Math.min(99, Number(job.options?.gray_percent || 10)));
    await pool.query(
      `UPDATE game_releases
          SET stage = 'gray_releasing',
              gray_percent = ?,
              updated_at = ?
        WHERE id = ?`,
      [pct, now, relId],
    );
  } else if (job.action === 'rollback') {
    await pool.query(
      `UPDATE game_releases
          SET stage = 'rolled_back', updated_at = ?
        WHERE game_key = ? AND platform = ? AND stage IN ('released', 'gray_releasing')`,
      [now, job.game_key, job.platform],
    );
  } else if (job.action === 'sync_status' && snapshot) {
    if (job.platform === 'wechat') {
      const syncSource = snapshot.sync_source || (snapshot.session_alive === false ? 'wx_helper' : 'mp_session');
      await recordWechatMpSessionSync({
        runner_id: job.runner_id || 'runner',
        game_key: job.game_key,
        sync_source: syncSource,
        session_alive: syncSource === 'wx_helper' ? false : snapshot.session_alive !== false,
        account_name: snapshot.account_name || job.display_name || '',
        online_version: snapshot.online_version || '',
        audit_version: snapshot.audit_version || '',
        audit_status_label: snapshot.audit_status_label || '',
        audit_reject_reason: snapshot.audit_reject_reason || '',
        exp_version: snapshot.exp_version || '',
        draft_versions: snapshot.draft_versions,
        actor: job.actor,
        source: 'runner',
      }).catch(() => {});
    } else {
      if (snapshot.online_version) {
        await pool.query(
          `UPDATE game_releases
              SET stage = 'released',
                  qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                  released_at = COALESCE(released_at, ?),
                  updated_at = ?
            WHERE game_key = ? AND platform = ? AND version = ?
              AND stage IN ('trial_uploaded', 'trial_verified', 'audit_submitted', 'audit_approved', 'gray_releasing')`,
          [now, now, job.game_key, job.platform, snapshot.online_version],
        );
      }
      if (snapshot.audit_status_label && snapshot.audit_status_label.includes('通过')) {
        await pool.query(
          `UPDATE game_releases
              SET stage = 'audit_approved', wx_audit_status = 'approved', updated_at = ?
            WHERE game_key = ? AND platform = ? AND stage = 'audit_submitted'
            ORDER BY updated_at DESC LIMIT 1`,
          [now, job.game_key, job.platform],
        );
      } else if (snapshot.audit_status_label && snapshot.audit_status_label.includes('审核中')) {
        const targetAuditVer = String(snapshot.audit_version || snapshot.exp_version || '').trim();
        if (targetAuditVer) {
          await pool.query(
            `UPDATE game_releases
                SET stage = 'audit_submitted',
                    qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                    wx_audit_status = 'submitted',
                    updated_at = ?
              WHERE game_key = ? AND platform = ? AND version = ?
                AND stage IN ('trial_uploaded', 'trial_verified')`,
            [now, job.game_key, job.platform, targetAuditVer],
          );
        }
      } else if (snapshot.audit_status_label && snapshot.audit_status_label.includes('驳回')) {
        await pool.query(
          `UPDATE game_releases
              SET stage = 'rejected', wx_audit_status = 'rejected', updated_at = ?
            WHERE game_key = ? AND platform = ? AND stage = 'audit_submitted'
            ORDER BY updated_at DESC LIMIT 1`,
          [now, job.game_key, job.platform],
        );
      }
    }
  }

  // 微信其它成功操作（发外网/撤审/提审/回滚）若带回了实时 MP 快照，一并更新持久化会话快照
  if (job.platform === 'wechat' && job.action !== 'sync_status' && snapshot) {
    await recordWechatMpSessionSync({
      runner_id: job.runner_id || 'runner',
      game_key: job.game_key,
      session_alive: snapshot.session_alive !== false,
      account_name: snapshot.account_name || job.display_name || '',
      online_version: snapshot.online_version || '',
      audit_version: snapshot.audit_version || '',
      audit_status_label: snapshot.audit_status_label || '',
      audit_reject_reason: snapshot.audit_reject_reason || '',
      exp_version: snapshot.exp_version || '',
      draft_versions: snapshot.draft_versions,
      skipLedgerReconcile: true,
      actor: job.actor,
      source: 'runner',
    }).catch(() => {});
  }

  const snapSummary = snapshot
    ? [
        snapshot.online_version ? `线上v${snapshot.online_version}` : '',
        snapshot.audit_status_label ? `审核:${snapshot.audit_status_label}` : '',
        snapshot.exp_version ? `测试v${snapshot.exp_version}` : '',
      ]
        .filter(Boolean)
        .join(' / ')
    : '';
  await pool.query(
    `INSERT INTO game_release_logs (game_key, release_id, version, action, actor, source, result, detail, created_at)
     VALUES (?, ?, ?, ?, ?, 'runner', 'ok', ?, ?)`,
    [
      job.game_key,
      relId,
      job.version,
      `runner_${job.platform}_${job.action}`,
      job.actor,
      `${job.platform === 'douyin' ? '抖音' : '微信'}受托执行器已完成 ${job.action}${job.options?.auto_publish ? '（过审自动发布）' : ''}${snapSummary ? ` · ${snapSummary}` : ''}`.slice(0, 950),
      now,
    ],
  );
}

function mapMpSessionRow(row: Record<string, unknown>): WechatMpSessionSnapshot {
  const drafts = safeJsonParse<WechatMpDraftItem[]>(row.draft_versions_json, []);
  return {
    game_key: String(row.game_key || ''),
    runner_id: String(row.runner_id || ''),
    session_alive: Number(row.session_alive || 0) === 1,
    account_name: String(row.account_name || ''),
    online_version: String(row.online_version || ''),
    audit_version: String(row.audit_version || ''),
    audit_status_label: String(row.audit_status_label || ''),
    audit_reject_reason: String(row.audit_reject_reason || ''),
    exp_version: String(row.exp_version || ''),
    draft_versions: Array.isArray(drafts) ? drafts : [],
    last_synced_at: Number(row.last_synced_at || 0),
    last_alive_at: row.last_alive_at != null ? Number(row.last_alive_at) : null,
    last_error: String(row.last_error || ''),
  };
}

export async function listWechatMpSessionSnapshots(): Promise<Map<string, WechatMpSessionSnapshot>> {
  await ensureReleaseRunnerTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM wx_mp_session_snapshots`);
  const map = new Map<string, WechatMpSessionSnapshot>();
  for (const r of rows as Array<Record<string, unknown>>) {
    const snap = mapMpSessionRow(r);
    if (snap.game_key) map.set(snap.game_key, snap);
  }
  return map;
}

export async function getWechatMpSessionSnapshot(gameKeyInput: string): Promise<WechatMpSessionSnapshot | null> {
  await ensureReleaseRunnerTables();
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM wx_mp_session_snapshots WHERE game_key = ? LIMIT 1`, [gameKey]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapMpSessionRow(first) : null;
}

/**
 * 接收本机受托 Runner 定期保活/自动巡检推回的微信公众平台（mp.weixin.qq.com）实时三态：
 *   - 线上版本 / 审核版本（审核中 · 过审待发外网 · 审核被驳回 + 原因） / 开发版草稿列表；
 *   - 当 session_alive=true 时，自动与 game_releases 台账对账：
 *       1) 过审（审核通过 / 待发外网）→ 自动把审核中版本翻为 audit_approved；
 *       2) 驳回（审核不通过 / 驳回）→ 自动翻为 rejected 并记录驳回原因；
 *       3) 已上线（online_version 命中）→ 自动翻为 released 并同步运行时 latest_version；
 *       4) 审核中 → 若对应版本还在 trial_uploaded/trial_verified，自动校准为 audit_submitted。
 *   - 当 session_alive=false（会话被微信服务端超时回收）时，仅标记会话已过期，保留上次已知快照且绝不误改台账。
 */
function compareSemverStr(a: string, b: string): number {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

export async function recordWechatMpSessionSync(input: {
  runner_id?: string;
  game_key: string;
  sync_source?: 'mp_session' | 'wx_helper';
  session_alive: boolean;
  account_name?: string;
  online_version?: string;
  audit_version?: string;
  audit_status_label?: string;
  audit_reject_reason?: string;
  exp_version?: string;
  draft_versions?: WechatMpDraftItem[];
  error?: string;
  skipLedgerReconcile?: boolean;
  actor?: string;
  source?: ReleaseActionSource;
}): Promise<{ ok: true; snapshot: WechatMpSessionSnapshot; transitions: string[] }> {
  await ensureReleaseRunnerTables();
  const gameKey = resolveCanonicalGameKey(input.game_key);
  if (!gameKey) throw new Error('缺少 game_key');
  const pool = await getMysqlPool();
  const now = Date.now();
  const runnerId = String(input.runner_id || 'runner').trim().slice(0, 96);
  const isHelperOnly = input.sync_source === 'wx_helper';
  const prev = await getWechatMpSessionSnapshot(gameKey);
  const alive = isHelperOnly ? Boolean(prev?.session_alive) : Boolean(input.session_alive);

  const cleanVer = (v?: string) => String(v || '').trim().replace(/^v/i, '').slice(0, 32);
  const incomingDrafts: WechatMpDraftItem[] = Array.isArray(input.draft_versions)
    ? input.draft_versions
        .filter((d) => d && d.version)
        .slice(0, 10)
        .map((d) => ({
          version: cleanVer(d.version),
          desc: String(d.desc || '').slice(0, 180),
          uploader: String(d.uploader || '').slice(0, 64),
          submit_time: String(d.submit_time || '').slice(0, 48),
        }))
    : [];

  let onlineVer: string;
  let auditVer: string;
  let auditLabel: string;
  let auditReason: string;
  let expVer: string;
  let drafts: WechatMpDraftItem[];
  let lastError: string;
  let lastAliveAt: number | null;
  const accountName = String(input.account_name || prev?.account_name || '').trim().slice(0, 128);

  if (isHelperOnly) {
    // 全局 1 登免扫码通道（minigame-helper）：仅补充更新开发版与草稿列表，绝不覆盖/破坏独立 MP 会话状态与线上/审核态
    onlineVer = prev?.online_version || '';
    auditVer = prev?.audit_version || '';
    auditLabel = prev?.audit_status_label || '';
    auditReason = prev?.audit_reject_reason || '';
    const incomingExp = cleanVer(input.exp_version);
    const prevExp = prev?.exp_version || '';
    expVer =
      incomingExp && (!prev?.session_alive || !prevExp || compareSemverStr(incomingExp, prevExp) > 0)
        ? incomingExp
        : prevExp;
    drafts =
      incomingDrafts.length > 0 && (!prev?.session_alive || !(prev?.draft_versions?.length))
        ? incomingDrafts
        : prev?.draft_versions || [];
    lastError = prev?.last_error || '';
    lastAliveAt = prev?.last_alive_at ?? null;
  } else {
    onlineVer = alive ? cleanVer(input.online_version) : prev?.online_version || '';
    auditVer = alive ? cleanVer(input.audit_version) : prev?.audit_version || '';
    auditLabel = alive ? String(input.audit_status_label || '').trim().slice(0, 64) : prev?.audit_status_label || '';
    auditReason = alive ? String(input.audit_reject_reason || '').trim().slice(0, 500) : prev?.audit_reject_reason || '';
    expVer = alive ? cleanVer(input.exp_version) : prev?.exp_version || '';
    drafts = alive && Array.isArray(input.draft_versions) ? incomingDrafts : prev?.draft_versions || [];
    lastError = alive ? '' : String(input.error || '微信公众平台会话已过期，请重新扫码登录一次').trim().slice(0, 500);
    lastAliveAt = alive ? now : prev?.last_alive_at ?? null;
  }

  await pool.query(
    `INSERT INTO wx_mp_session_snapshots (
       game_key, runner_id, session_alive, account_name,
       online_version, audit_version, audit_status_label, audit_reject_reason,
       exp_version, draft_versions_json, last_synced_at, last_alive_at, last_error, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       runner_id = VALUES(runner_id),
       session_alive = VALUES(session_alive),
       account_name = VALUES(account_name),
       online_version = VALUES(online_version),
       audit_version = VALUES(audit_version),
       audit_status_label = VALUES(audit_status_label),
       audit_reject_reason = VALUES(audit_reject_reason),
       exp_version = VALUES(exp_version),
       draft_versions_json = VALUES(draft_versions_json),
       last_synced_at = VALUES(last_synced_at),
       last_alive_at = VALUES(last_alive_at),
       last_error = VALUES(last_error),
       updated_at = VALUES(updated_at)`,
    [
      gameKey,
      runnerId,
      alive ? 1 : 0,
      accountName,
      onlineVer,
      auditVer,
      auditLabel,
      auditReason,
      expVer,
      JSON.stringify(drafts),
      now,
      lastAliveAt,
      lastError,
      now,
    ],
  );

  const transitions: string[] = [];
  if (!isHelperOnly && alive && !input.skipLedgerReconcile) {
    const actor = String(input.actor || 'MP自动巡检').trim().slice(0, 64);
    const src = input.source || 'runner';

    const isApproved = /通过|待发布|待发外网/.test(auditLabel);
    const isRejected = /驳回|不通过|拒绝/.test(auditLabel);
    const isInAudit = /审核中|审中/.test(auditLabel) && !isApproved && !isRejected;
    const sameVerReauditedApproved = Boolean(isApproved && auditVer && onlineVer && auditVer === onlineVer);

    // 1. 线上版本已更新 → 自动推进对应版本为 released（若同一版本号恰好再次过审待发布，则优先保持 audit_approved 便于继续点发布）
    if (onlineVer && !sameVerReauditedApproved) {
      const [rUpd] = await pool.query(
        `UPDATE game_releases
            SET stage = 'released',
                qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                wx_audit_status = 'released',
                wx_audit_reason = '',
                gray_percent = 0,
                released_at = COALESCE(released_at, ?),
                updated_at = ?
          WHERE game_key = ? AND platform = 'wechat' AND version = ?
            AND stage IN ('trial_uploaded', 'trial_verified', 'audit_submitted', 'audit_approved', 'gray_releasing')`,
        [now, now, gameKey, onlineVer],
      );
      if (Number((rUpd as { affectedRows?: number }).affectedRows || 0) > 0) {
        transitions.push(`released:v${onlineVer}`);
        await pool.query(
          `INSERT INTO game_release_controls (
             game_key, latest_version, gray_percent, channel, updated_by, updated_at
           ) VALUES (?, ?, 0, 'release', ?, ?)
           ON DUPLICATE KEY UPDATE
             latest_version = VALUES(latest_version),
             gray_percent = 0,
             channel = 'release',
             updated_by = VALUES(updated_by),
             updated_at = VALUES(updated_at)`,
          [gameKey, onlineVer, actor, now],
        ).catch(() => {});
        await pool.query(
          `INSERT INTO game_release_logs (game_key, release_id, version, action, actor, source, result, detail, created_at)
           VALUES (?, NULL, ?, 'mp_auto_sync_released', ?, ?, 'ok', ?, ?)`,
          [gameKey, onlineVer, actor, src, `微信 MP 自动巡检确认 v${onlineVer} 已上线外网`, now],
        ).catch(() => {});
      }
    }

    // 2. 严格按微信 MP 真实 auditVer 对齐「审核中 / 过审待发外网 / 审核驳回」，严禁跨版本号串改！
    const ensureAuditRowStage = async (
      targetStage: 'audit_submitted' | 'audit_approved' | 'rejected',
      wxStatus: string,
      reason: string,
      allowFromReleased: boolean,
    ): Promise<boolean> => {
      if (!auditVer) return false;
      const fromStages = allowFromReleased
        ? `('trial_uploaded', 'trial_verified', 'audit_submitted', 'audit_approved', 'rejected', 'released')`
        : `('trial_uploaded', 'trial_verified', 'audit_submitted', 'audit_approved', 'rejected')`;
      const [u1] = await pool.query(
        `UPDATE game_releases
            SET stage = ?,
                qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                wx_audit_status = ?,
                wx_audit_reason = ?,
                updated_at = ?
          WHERE game_key = ? AND platform = 'wechat' AND version = ?
            AND stage IN ${fromStages}
            AND stage <> ?`,
        [targetStage, wxStatus, reason, now, gameKey, auditVer, targetStage],
      );
      if (Number((u1 as { affectedRows?: number }).affectedRows || 0) > 0) {
        return true;
      }
      // 检查该版本号是否已在库里（已处于目标状态则无需重复插入）
      const [existingRows] = await pool.query(
        `SELECT id, stage FROM game_releases WHERE game_key = ? AND platform = 'wechat' AND version = ? LIMIT 1`,
        [gameKey, auditVer],
      );
      if (Array.isArray(existingRows) && existingRows.length > 0) {
        return false;
      }
      // 库里尚无该版本号记录（如人工在开发者工具上传提审），自动补建一条以精确匹配微信 MP 真实状态
      await pool.query(
        `INSERT INTO game_releases (
           game_key, platform, version, description, stage, qa_status, wx_audit_status, wx_audit_reason,
           uploaded_by, created_at, updated_at
         ) VALUES (?, 'wechat', ?, ?, ?, 'approved', ?, ?, 'wx-mp-sync', ?, ?)`,
        [gameKey, auditVer, `从微信公众平台同步的审核版本 v${auditVer}`, targetStage, wxStatus, reason, now, now],
      );
      return true;
    };

    if (isApproved && auditVer) {
      const changed = await ensureAuditRowStage('audit_approved', 'approved', '', true);
      if (changed) {
        transitions.push(`audit_approved:v${auditVer}`);
        await pool.query(
          `INSERT INTO game_release_logs (game_key, release_id, version, action, actor, source, result, detail, created_at)
           VALUES (?, NULL, ?, 'mp_auto_sync_approved', ?, ?, 'ok', ?, ?)`,
          [gameKey, auditVer, actor, src, `🎉 微信 MP 自动巡检检测到 v${auditVer} 已审核通过，待发外网！`, now],
        ).catch(() => {});
      }
    } else if (isRejected && auditVer) {
      const reasonText = auditReason || '微信审核未通过，请查看驳回原因';
      const changed = await ensureAuditRowStage('rejected', 'rejected', reasonText, false);
      if (changed) {
        transitions.push(`rejected:v${auditVer}`);
        await pool.query(
          `INSERT INTO game_release_logs (game_key, release_id, version, action, actor, source, result, detail, created_at)
           VALUES (?, NULL, ?, 'mp_auto_sync_rejected', ?, ?, 'failed', ?, ?)`,
          [gameKey, auditVer, actor, src, `微信 MP 自动巡检检测到 v${auditVer} 审核未通过：${reasonText}`, now],
        ).catch(() => {});
      }
    } else if (isInAudit && auditVer) {
      const changed = await ensureAuditRowStage('audit_submitted', 'submitted', '', true);
      if (changed) {
        transitions.push(`audit_submitted:v${auditVer}`);
      }
    }

    // 3. 以真实微信 MP 页面为准自动纠偏历史脏台账（消除版本错位，如 v2.32.2 仍在开发版却错标成待发外网/已发布）
    const [staleAuditRows] = await pool.query(
      `SELECT id, version, stage FROM game_releases
        WHERE game_key = ? AND platform = 'wechat'
          AND stage IN ('audit_submitted', 'audit_approved', 'gray_releasing')`,
      [gameKey],
    );
    for (const r of (staleAuditRows as Array<{ id: number; version: string; stage: string }>) || []) {
      const ver = cleanVer(r.version);
      if (auditVer && ver === auditVer) continue;
      if (onlineVer && ver === onlineVer && !sameVerReauditedApproved) {
        await pool.query(
          `UPDATE game_releases SET stage = 'released', wx_audit_status = 'released', gray_percent = 0, released_at = COALESCE(released_at, ?), updated_at = ? WHERE id = ?`,
          [now, now, r.id],
        );
        transitions.push(`reconciled_released:v${ver}`);
      } else {
        await pool.query(
          `UPDATE game_releases SET stage = 'trial_uploaded', wx_audit_id = '', wx_audit_status = '', gray_percent = 0, updated_at = ? WHERE id = ?`,
          [now, r.id],
        );
        transitions.push(`reconciled_draft:v${ver}`);
      }
    }

    // 若某版本严格高于当前微信公众平台真实「线上版本」（非审核中/非线上版），却被旧台账误标为 released，自动纠偏回 trial_uploaded
    if (onlineVer) {
      const [relRows] = await pool.query(
        `SELECT id, version FROM game_releases
          WHERE game_key = ? AND platform = 'wechat' AND stage = 'released'`,
        [gameKey],
      );
      for (const r of (relRows as Array<{ id: number; version: string }>) || []) {
        const ver = cleanVer(r.version);
        if (ver !== onlineVer && ver !== auditVer && compareSemverStr(ver, onlineVer) > 0) {
          await pool.query(
            `UPDATE game_releases SET stage = 'trial_uploaded', wx_audit_id = '', wx_audit_status = '', released_at = NULL, updated_at = ? WHERE id = ?`,
            [now, r.id],
          );
          transitions.push(`reconciled_unreleased_draft:v${ver}`);
        }
      }
      // 同时纠偏被历史误操作推高的 game_release_controls.latest_version，使其不高于真实微信线上版
      const [ctrlRows] = await pool.query(
        `SELECT latest_version FROM game_release_controls WHERE game_key = ? LIMIT 1`,
        [gameKey],
      );
      const ctrlVer = cleanVer(String((ctrlRows as Array<{ latest_version?: string }>)[0]?.latest_version || ''));
      if (ctrlVer && compareSemverStr(ctrlVer, onlineVer) > 0) {
        await pool.query(
          `UPDATE game_release_controls SET latest_version = ?, updated_by = ?, updated_at = ? WHERE game_key = ?`,
          [onlineVer, actor, now, gameKey],
        ).catch(() => {});
        transitions.push(`reconciled_control:v${ctrlVer}->v${onlineVer}`);
      }
    }
  }

  const snapshot = (await getWechatMpSessionSnapshot(gameKey))!;
  return { ok: true, snapshot, transitions };
}
