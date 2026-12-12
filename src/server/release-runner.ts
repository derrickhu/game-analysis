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
import type { PoolConnection } from 'mysql2/promise';
import { existingIntent, isRead, verifiedReceipt } from './wechat-capabilities';
import { auditState, normalizeWechatVersion } from './wechat-release-policy';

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
    // 以游戏为粒度串行入队。与实际发版任务分开，空队列也有可锁定的行。
    await pool.query(`CREATE TABLE IF NOT EXISTS release_job_lanes (
      game_key VARCHAR(64) NOT NULL, platform VARCHAR(24) NOT NULL,
      PRIMARY KEY(game_key,platform)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
    await pool.query(`CREATE TABLE IF NOT EXISTS wx_helper_observations (
      game_key VARCHAR(64) NOT NULL PRIMARY KEY, helper_runner_id VARCHAR(96) NOT NULL,
      helper_checked_at BIGINT NOT NULL, helper_error VARCHAR(512) NOT NULL DEFAULT '',
      helper_drafts TEXT, helper_version VARCHAR(32) NOT NULL DEFAULT ''
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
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

async function transaction<T>(work: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await (await getMysqlPool()).getConnection();
  try {
    await conn.beginTransaction();
    const value = await work(conn);
    await conn.commit();
    return value;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally { conn.release(); }
}

async function expireStaleJobs(): Promise<void> {
  const pool = await getMysqlPool();
  const now = Date.now();
  const cutoff = now - JOB_STALE_TIMEOUT_MS;
  await pool.query(
    `UPDATE release_automation_jobs
        SET status = IF(platform='wechat' AND action NOT IN ('sync_status','sync_feedback')
              AND status <> 'pending', 'needs_review', 'failed'),
            step_text = IF(status='needs_review','结果待核实，请勿重复执行','任务已超时'),
            error_message = IF(status='needs_review','执行中断，请先核对微信实际结果','等待执行器超时，未取得结果'),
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
    build_id?: string;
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
  const jobId = await transaction(async pool => {
    await pool.query(`INSERT INTO release_job_lanes (game_key,platform) VALUES (?,?)
      ON DUPLICATE KEY UPDATE game_key=VALUES(game_key)`, [gameKey, platform]);
    const [rows] = await pool.query(
      `SELECT * FROM release_automation_jobs WHERE game_key=? AND platform=?
         AND status IN ('pending','running','awaiting_scan','needs_review') ORDER BY created_at FOR UPDATE`,
      [gameKey, platform]);
    const prior = existingIntent((rows as Record<string, unknown>[]).map(r => mapJobRow(r)), {
      release_id: input.release_id ?? null, action: input.action, version, app_id: appId,
      description, test_channel: testChannel, options: input.options || {},
    });
    if (prior) return prior.id;
    if (platform === 'wechat' && !isRead(input.action) && process.env.WECHAT_RELEASE_WRITES === '0') {
      throw new Error('微信版本操作已暂停，请在官方入口核实');
    }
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
    return Number((ins as { insertId: number }).insertId);
  });
  return (await getAutomationJobById(jobId))!;
}

export async function getAutomationJobById(jobId: number): Promise<ReleaseAutomationJobRecord | null> {
  await ensureReleaseRunnerTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM release_automation_jobs WHERE id = ? LIMIT 1`, [jobId]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapJobRow(first) : null;
}

export async function listActiveReleaseJobs() {
  await ensureReleaseRunnerTables();
  const [rows] = await (await getMysqlPool()).query(`SELECT id,game_key,display_name,platform,version,
    action,status,step_text,release_id,updated_at,created_at FROM release_automation_jobs
    WHERE status IN ('pending','running','awaiting_scan','needs_review')
    AND action NOT IN ('sync_status','sync_feedback') ORDER BY created_at DESC`);
  return (rows as Record<string,unknown>[]).map(r => mapJobRow(r, { omitLargeImages: true }));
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
          ORDER BY (status IN ('pending','running','awaiting_scan','needs_review')) DESC,
            (action NOT IN ('sync_status','sync_feedback')) DESC, created_at DESC LIMIT ?`,
        [gameKey, platform, safeLimit],
      )
    : await pool.query(
        `SELECT * FROM release_automation_jobs
          WHERE game_key = ?
          ORDER BY (status IN ('pending','running','awaiting_scan','needs_review')) DESC,
            (action NOT IN ('sync_status','sync_feedback')) DESC, created_at DESC LIMIT ?`,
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
    `SELECT id FROM release_automation_jobs j
      WHERE status = 'pending' AND platform IN (${placeholders})
      AND (platform <> 'wechat' OR action IN ('sync_status','sync_feedback') OR
        (? = 1 AND EXISTS (SELECT 1 FROM release_runner_hosts h WHERE h.runner_id=? AND h.version='2.0.0')))
      ORDER BY created_at ASC LIMIT 1`,
    [...plats, process.env.WECHAT_RELEASE_WRITES === '0' ? 0 : 1, runnerId],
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
  const claimed = await getAutomationJobById(jobId);
  if (claimed?.platform === 'wechat' && !isRead(claimed.action)) {
    if (!(await validTarget(claimed, pool))) {
      await updateAutomationJobProgress(jobId, {
        runner_id: runnerId, status: 'failed', error_message: '版本、验收或构建已变化，未执行，请重新核对',
      });
      return null;
    }
  }
  await pool.query(
    `UPDATE release_runner_hosts SET busy_job_id = ?, last_heartbeat_at = ?, updated_at = ? WHERE runner_id = ?`,
    [jobId, now, now, runnerId],
  );
  return getAutomationJobById(jobId);
}

async function validTarget(job: ReleaseAutomationJobRecord, db: Pick<PoolConnection, 'query'>, lock = false) {
  if (!job.app_id || job.app_id !== getGameDescriptor(job.game_key)?.wechatAppId ||
    !normalizeWechatVersion(job.version)) return false;
  if (job.action === 'rollback') return job.options.target_version === job.version;
  if (!job.release_id || !job.options.build_id) return false;
  const stage = job.action === 'submit_audit' ? 'trial_verified' : job.action === 'undo_audit' ? 'audit_submitted' : 'audit_approved';
  const [r] = await db.query(
    `SELECT id FROM game_releases WHERE id=? AND game_key=? AND platform='wechat' AND version=?
      AND BINARY COALESCE(NULLIF(build_id,''),CONCAT('legacy:',id))=? AND wx_build_conflict=0 AND stage=?
      AND ((qa_status='approved' AND qa_checked_at>=created_at AND qa_reviewer<>'' AND qa_notes<>'提审时自动确认验收')
        OR ?='undo_audit') ${lock ? 'FOR UPDATE' : ''}`,
    [job.release_id, job.game_key, job.version, job.options.build_id, stage, job.action]);
  return Array.isArray(r) && r.length === 1;
}

export async function cancelAutomationJob(jobId: number, actor = '管理员', confirmedNotExecuted = false): Promise<ReleaseAutomationJobRecord> {
  await ensureReleaseRunnerTables();
  const job = await getAutomationJobById(jobId);
  if (!job) throw new Error(`未找到发版任务 #${jobId}`);
  if (job.status === 'needs_review' && !confirmedNotExecuted) throw new Error('请先确认微信侧未执行');
  if (job.platform === 'wechat' && !isRead(job.action) && ['running','awaiting_scan'].includes(job.status)) {
    throw new Error('操作已交给微信，请在官方入口取消或等待结果，不能仅在本地解除');
  }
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
      WHERE id = ? AND status = ? AND status IN ('pending','running','awaiting_scan','needs_review')`,
    [`${actor} ${job.status === 'needs_review' ? '已确认微信未执行并解除' : '已取消'}`, now, now, jobId, job.status],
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
  await transaction(async pool => {
    const [rows] = await pool.query(`SELECT * FROM release_automation_jobs WHERE id=? FOR UPDATE`, [jobId]);
    const row = (rows as Record<string,unknown>[])[0];
    if (!row) throw new Error(`未找到发版任务 #${jobId}`);
    const existing = mapJobRow(row);
    if (!input.runner_id || input.runner_id !== existing.runner_id) throw new Error('任务执行器不匹配');
    if (!['running','awaiting_scan'].includes(existing.status)) return;
    const now = Date.now();
    let nextStatus = input.status || existing.status;
    if (!['running','awaiting_scan','succeeded','failed','needs_review'].includes(nextStatus)) {
      throw new Error('无效的执行状态');
    }
    if (existing.platform === 'wechat' && nextStatus === 'succeeded' && !isRead(existing.action)
      && (!verifiedReceipt(existing, input.live_snapshot ?? null) || !await validTarget(existing, pool, true))) {
      nextStatus = 'needs_review';
      input = { ...input, step_text: '结果待核实', error_message: '回执或目标构建不匹配，请核对微信实际结果' };
    }
    const isFinal = nextStatus !== 'running' && nextStatus !== 'awaiting_scan';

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
        `UPDATE release_runner_hosts SET busy_job_id = NULL, last_heartbeat_at = ?, updated_at = ? WHERE runner_id = ? AND busy_job_id = ?`,
        [now, now, existing.runner_id, jobId],
      );
    }

    // 任务成功完成时，自动同步推进 game_releases 台账与审计日志，做到真正端到端闭环
    if (nextStatus === 'succeeded') {
      await syncLedgerOnRunnerSuccess(existing, nextSnapshot, now, pool);
    } else if (isFinal && existing.release_id) {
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
        );
    }
  });
  return (await getAutomationJobById(jobId))!;
}

async function syncLedgerOnRunnerSuccess(
  job: ReleaseAutomationJobRecord,
  snapshot: ReleaseAutomationLiveSnapshot | null,
  now: number,
  pool: PoolConnection,
): Promise<void> {
  const relId = job.release_id;

  if (job.action === 'submit_audit' && relId) {
    const autoPub = Boolean(job.options?.auto_publish);
    await pool.query(
      `UPDATE game_releases
          SET stage = 'audit_submitted',
              wx_audit_status = ?,
              wx_audit_reason = '',
              updated_at = ?
        WHERE id = ?`,
      [autoPub ? 'submitted_auto_publish' : 'submitted', now, relId],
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
    const publishedVer = String(snapshot?.online_version || (job.platform === 'douyin' ? job.version : '')).trim().replace(/^v/i, '');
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
    // 微信发布只更新版本台账，运行时强更/灰度策略由独立入口管理。
    if (publishedVer && job.platform === 'douyin') {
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
    if (job.platform === 'douyin') {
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

  if (job.platform === 'wechat' && snapshot && !['submit_audit','sync_feedback'].includes(job.action)) {
    await saveObservation({
      ...snapshot, session_alive: snapshot.session_alive === true, runner_id: job.runner_id,
      game_key: job.game_key, skipLedgerReconcile: job.action !== 'sync_status',
    }, pool);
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

async function observations(db: Pick<PoolConnection,'query'>, key?: string) {
  const map = new Map<string, WechatMpSessionSnapshot>();
  const where = key ? ' WHERE game_key=?' : '';
  const args = key ? [key] : [];
  const [rows] = await db.query('SELECT * FROM wx_mp_session_snapshots' + where, args);
  for (const row of rows as Record<string,unknown>[]) {
    const mp = mapMpSessionRow(row);
    map.set(mp.game_key, mp);
  }
  const [helpers] = await db.query('SELECT * FROM wx_helper_observations' + where, args);
  for (const row of helpers as Record<string,unknown>[]) {
    const id = String(row.game_key);
    const mp = map.get(id) || mapMpSessionRow({ game_key: id });
    mp.helper_checked_at = Number(row.helper_checked_at);
    mp.helper_error = String(row.helper_error || '');
    mp.helper_runner_id = String(row.helper_runner_id);
    if (!mp.helper_error && mp.helper_checked_at >= (mp.last_alive_at || 0)) {
      mp.draft_versions = safeJsonParse(row.helper_drafts, []);
      mp.exp_version = String(row.helper_version || '');
    }
    map.set(id, mp);
  }
  return map;
}

export async function listWechatMpSessionSnapshots() {
  await ensureReleaseRunnerTables();
  return observations(await getMysqlPool());
}

export async function getWechatMpSessionSnapshot(gameKeyInput: string) {
  await ensureReleaseRunnerTables();
  const key = resolveCanonicalGameKey(gameKeyInput);
  return (await observations(await getMysqlPool(), key)).get(key) || null;
}

type Observation = {
  runner_id?: string;
  game_key: string;
  sync_source?: 'mp_session' | 'wx_helper';
  session_alive: boolean;
  account_name?: string;
  online_version?: string;
  audit_version?: string;
  audit_status_label?: string;
  audit_reject_reason?: string;
  audit_empty?: boolean;
  gray_version?: string;
  gray_percent?: number;
  exp_version?: string;
  draft_versions?: WechatMpDraftItem[];
  error?: string;
  skipLedgerReconcile?: boolean;
  actor?: string;
  source?: ReleaseActionSource;
};

export async function recordWechatMpSessionSync(input: Observation) {
  await ensureReleaseRunnerTables();
  return transaction(pool => saveObservation(input, pool));
}

async function saveObservation(input: Observation, pool: PoolConnection) {
  const gameKey = resolveCanonicalGameKey(input.game_key);
  if (!gameKey || !getGameDescriptor(gameKey)?.wechatAppId) throw new Error('未配置的微信游戏');
  const now = Date.now();
  const runnerId = String(input.runner_id || 'runner').trim().slice(0, 96);
  const isHelperOnly = input.sync_source === 'wx_helper';
  const alive = input.session_alive === true && !input.error && !isHelperOnly;
  const cleanVer = (v?: string) => normalizeWechatVersion(String(v || ''));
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

  const transitions: string[] = [];
  if (isHelperOnly) {
    const version = cleanVer(input.exp_version);
    const valid = !input.error && version && incomingDrafts.some(d => d.version === version);
    await pool.query(`INSERT INTO wx_helper_observations
      (game_key,helper_runner_id,helper_checked_at,helper_error,helper_drafts,helper_version)
      VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE helper_runner_id=VALUES(helper_runner_id),
      helper_checked_at=VALUES(helper_checked_at), helper_error=VALUES(helper_error),
      helper_drafts=VALUES(helper_drafts), helper_version=VALUES(helper_version)`,
      [gameKey,runnerId,now,valid ? '' : '助手查询未成功，请核对游戏授权',JSON.stringify(incomingDrafts),version]);
    return { ok: true, snapshot: (await observations(pool,gameKey)).get(gameKey)!, transitions };
  }
  const [rows] = await pool.query('SELECT * FROM wx_mp_session_snapshots WHERE game_key=? FOR UPDATE', [gameKey]);
  const prev = mapMpSessionRow((rows as Record<string,unknown>[])[0] || {});
  const accountName = String(input.account_name || prev.account_name).trim().slice(0, 128);
  const onlineVer = alive ? cleanVer(input.online_version) : prev.online_version;
  const auditVer = alive ? cleanVer(input.audit_version) : prev.audit_version;
  const auditLabel = alive ? String(input.audit_status_label || '').trim().slice(0, 64) : prev.audit_status_label;
  const auditReason = alive ? String(input.audit_reject_reason || '').trim().slice(0, 500) : prev.audit_reject_reason;
  const expVer = alive ? cleanVer(input.exp_version) : prev.exp_version;
  const drafts = alive && Array.isArray(input.draft_versions) ? incomingDrafts : prev.draft_versions;
  const lastError = alive ? '' : '微信版本管理查询失败，请核对授权';
  const lastAliveAt = alive ? now : prev.last_alive_at;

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

  // 缺失的审核区、开发版或线上号均不是撤回、过审或发版凭据。
  if (alive && !input.skipLedgerReconcile) {
    const audit = auditState(auditLabel);
    const liveEvidence = { ...input, session_alive: true, sync_source: 'mp_session' as const };
    const [pending] = await pool.query(`SELECT * FROM release_automation_jobs WHERE game_key=?
      AND platform='wechat' AND status='needs_review'
      AND action IN ('submit_audit','publish_full','publish_gray','undo_audit','rollback') FOR UPDATE`, [gameKey]);
    for (const row of pending as Record<string,unknown>[]) {
      const job = mapJobRow(row);
      const confirmed = job.action === 'submit_audit' ? audit && auditVer === job.version
        : verifiedReceipt(job, liveEvidence);
      if (!confirmed || !await validTarget(job, pool, true)) continue;
      await syncLedgerOnRunnerSuccess(job, null, now, pool);
      await pool.query(`UPDATE release_automation_jobs SET status='succeeded', step_text='微信回读已核实',
        error_message='', updated_at=?,finished_at=? WHERE id=?`, [now, now, job.id]);
      transitions.push(`confirmed:${job.id}`);
    }
    if (audit && auditVer && !(audit === 'approved' && auditReason)) {
      const stage = audit === 'approved' ? 'audit_approved' : audit === 'rejected' ? 'rejected' : 'audit_submitted';
      const [res] = await pool.query(`UPDATE game_releases SET stage=?,wx_audit_status=?,wx_audit_reason=?,updated_at=?
        WHERE game_key=? AND platform='wechat' AND version=? AND wx_build_conflict=0 AND qa_status='approved'
        AND qa_checked_at>=created_at AND qa_reviewer<>'' AND stage=?`,
        [stage,audit,auditReason,now,gameKey,auditVer,audit === 'submitted' ? 'trial_verified' : 'audit_submitted']);
      if ((res as {affectedRows:number}).affectedRows) {
        transitions.push(`${stage}:v${auditVer}`);
        await pool.query(`INSERT INTO game_release_logs (game_key,version,action,actor,source,result,detail,created_at)
          VALUES (?,?,?,'微信版本核验','runner','ok',?,?)`, [gameKey,auditVer,`mp_${stage}`,auditLabel,now]);
      }
    } else if (onlineVer && input.audit_empty === true && !auditVer && !auditLabel && !input.gray_version && !input.gray_percent) {
      // 仅当 MP 明确回读到目标版本已全量上线且审核区明确为空时，将已过审/灰度中的记录推进为 released（不改动运行时强更配置）
      const [res] = await pool.query(`UPDATE game_releases SET stage='released',wx_audit_status='released',gray_percent=0,
        released_at=COALESCE(released_at,?),updated_at=?
        WHERE game_key=? AND platform='wechat' AND version=? AND wx_build_conflict=0 AND qa_status='approved'
        AND qa_checked_at>=created_at AND qa_reviewer<>'' AND stage IN ('audit_approved','gray_releasing')`,
        [now,now,gameKey,onlineVer]);
      if ((res as {affectedRows:number}).affectedRows) {
        transitions.push(`released:v${onlineVer}`);
        await pool.query(`INSERT INTO game_release_logs (game_key,version,action,actor,source,result,detail,created_at)
          VALUES (?,?,?,'微信版本核验','runner','ok',?,?)`, [gameKey,onlineVer,'mp_released',`微信 MP 确认 v${onlineVer} 已全量上线`,now]);
      }
    }
  }
  return { ok: true, snapshot: (await observations(pool,gameKey)).get(gameKey)!, transitions };
}
