/**
 * 统一小游戏版本管理核心服务（Release Center v1）：
 * - 全 14 款游戏体验版上报、体验验收（通过/打回）、提审、全量发外网、灰度放量、紧急回滚与审计日志；
 * - 实时融合微信线上历史版本 / 灰度计划 / 体验成员数 / 太阳码，并自动对账外网发布状态；
 * - 维护工作室自主可控的运行时版本闸门（min_version / latest_version / force_update / maintenance_mode / gray_percent / feature_flags），
 *   经 `/api/client/v1/game-config` 毫秒级下发至全部小游戏端 `publish_sdk`。
 */

import crypto from 'node:crypto';
import type mysql from 'mysql2/promise';

import { type ClientReleaseControl } from '../shared/game-manage';
import {
  compareSemverStr,
  normalizeReleasePlatform,
  type GameReleaseControlRecord,
  type GameReleaseDetailPayload,
  type GameReleaseLogRecord,
  type GameReleaseOverviewRow,
  type GameReleaseRecord,
  type ReleaseActionResult,
  type ReleaseActionSource,
  type ReleasePlatform,
  type ReleaseQaStatus,
  type ReleaseStage,
  type WechatLiveVersionSnapshot,
  type WechatMpSessionSnapshot,
} from '../shared/game-release';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool } from './db';
import {
  buildDouyinConsoleUrl,
  callDouyinReleaseOnline,
  callDouyinRollbackRelease,
  callDouyinSubmitAudit,
  callDouyinUndoAudit,
  ensureDouyinOpenTables,
  fetchDouyinLiveVersionSnapshot,
  getDouyinOpenPlatformStatusSummary,
  invalidateDouyinLiveCache,
  resolveDouyinGameCredential,
} from './douyin-open-platform';
import {
  callWechatGrayRelease,
  callWechatReleaseOnline,
  callWechatRevertRelease,
  callWechatSubmitAudit,
  callWechatUndoAudit,
  ensureWechatOpenTables,
  fetchWechatLiveVersionSnapshot,
  getOpenPlatformStatusSummary,
  invalidateWechatLiveCache,
} from './wechat-open-platform';
import {
  enqueueReleaseAutomationJob,
  ensureReleaseRunnerTables,
  getRunnerStatusSummary,
  getWechatMpSessionSnapshot,
  isRunnerOnlineForPlatform,
  listAutomationJobsForGame,
  listWechatMpSessionSnapshots,
} from './release-runner';

let releaseTablesReady = false;
let releaseTablesPromise: Promise<void> | null = null;

const controlCache = new Map<string, { record: GameReleaseControlRecord; expiresAt: number }>();

export async function ensureGameReleaseTables(): Promise<void> {
  if (releaseTablesReady) return;
  if (releaseTablesPromise) return releaseTablesPromise;
  releaseTablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_releases (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL,
        platform VARCHAR(32) NOT NULL DEFAULT 'wechat',
        version VARCHAR(32) NOT NULL,
        description VARCHAR(512) NOT NULL DEFAULT '',
        stage VARCHAR(32) NOT NULL DEFAULT 'trial_uploaded',
        qa_status VARCHAR(24) NOT NULL DEFAULT 'pending',
        qa_reviewer VARCHAR(64) NOT NULL DEFAULT '',
        qa_notes VARCHAR(512) NOT NULL DEFAULT '',
        qa_checked_at BIGINT NULL,
        package_size_kb INT NOT NULL DEFAULT 0,
        cdn_data_url VARCHAR(512) NOT NULL DEFAULT '',
        git_commit VARCHAR(64) NOT NULL DEFAULT '',
        uploaded_by VARCHAR(64) NOT NULL DEFAULT '',
        wx_audit_id VARCHAR(64) NOT NULL DEFAULT '',
        wx_audit_status VARCHAR(32) NOT NULL DEFAULT '',
        wx_audit_reason VARCHAR(512) NOT NULL DEFAULT '',
        wx_app_version BIGINT NULL,
        gray_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
        released_at BIGINT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        UNIQUE KEY uq_release_game_plat_ver (game_key, platform, version),
        KEY idx_release_game_updated (game_key, updated_at),
        KEY idx_release_stage (stage)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_release_logs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        game_key VARCHAR(64) NOT NULL,
        release_id BIGINT UNSIGNED NULL,
        version VARCHAR(32) NOT NULL DEFAULT '',
        action VARCHAR(48) NOT NULL,
        actor VARCHAR(64) NOT NULL DEFAULT 'admin',
        source VARCHAR(32) NOT NULL DEFAULT 'web',
        result VARCHAR(24) NOT NULL DEFAULT 'ok',
        detail VARCHAR(1000) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        KEY idx_rlog_game_time (game_key, created_at),
        KEY idx_rlog_release (release_id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_release_controls (
        game_key VARCHAR(64) NOT NULL PRIMARY KEY,
        min_version VARCHAR(32) NOT NULL DEFAULT '',
        latest_version VARCHAR(32) NOT NULL DEFAULT '',
        force_update TINYINT(1) NOT NULL DEFAULT 0,
        maintenance_mode TINYINT(1) NOT NULL DEFAULT 0,
        notice VARCHAR(512) NOT NULL DEFAULT '',
        channel VARCHAR(32) NOT NULL DEFAULT 'release',
        trial_approved_version VARCHAR(32) NOT NULL DEFAULT '',
        gray_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
        feature_flags_json TEXT NULL,
        updated_by VARCHAR(64) NOT NULL DEFAULT 'system',
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await ensureWechatOpenTables();
    await ensureDouyinOpenTables();
    await ensureReleaseRunnerTables();
    // 幂等补齐抖音测试码 / 测试通道扩展字段（兼容存量 MySQL 库无痛迁移）
    const extraCols: Array<[string, string]> = [
      ['qr_data_url', 'MEDIUMTEXT NULL'],
      ['qr_short_url', "VARCHAR(512) NOT NULL DEFAULT ''"],
      ['qr_expire_at', 'BIGINT NULL'],
      ['test_channel', "VARCHAR(32) NOT NULL DEFAULT ''"],
      ['wx_baseline_app_version', 'BIGINT NULL'],
    ];
    for (const [col, def] of extraCols) {
      const [cols] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_releases' AND COLUMN_NAME = ?`,
        [col],
      );
      if ((cols as unknown[]).length === 0) {
        await pool.query(`ALTER TABLE game_releases ADD COLUMN ${col} ${def}`);
      }
    }
    releaseTablesReady = true;
  })().finally(() => {
    releaseTablesPromise = null;
  });
  return releaseTablesPromise;
}

function defaultControlRecord(gameKey: string): GameReleaseControlRecord {
  return {
    game_key: gameKey,
    min_version: '',
    latest_version: '',
    force_update: false,
    maintenance_mode: false,
    notice: '',
    channel: 'release',
    trial_approved_version: '',
    gray_percent: 0,
    feature_flags: {},
    updated_by: 'system',
    updated_at: 0,
  };
}

function parseFeatureFlags(raw: unknown): Record<string, boolean | number | string> {
  if (!raw) return {};
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out: Record<string, boolean | number | string> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function mapReleaseRow(row: Record<string, unknown>): GameReleaseRecord {
  return {
    id: Number(row.id),
    game_key: String(row.game_key || ''),
    platform: String(row.platform || 'wechat'),
    version: String(row.version || ''),
    description: String(row.description || ''),
    stage: (String(row.stage || 'trial_uploaded') as ReleaseStage),
    qa_status: (String(row.qa_status || 'pending') as ReleaseQaStatus),
    qa_reviewer: String(row.qa_reviewer || ''),
    qa_notes: String(row.qa_notes || ''),
    qa_checked_at: row.qa_checked_at != null ? Number(row.qa_checked_at) : null,
    package_size_kb: Number(row.package_size_kb || 0),
    cdn_data_url: String(row.cdn_data_url || ''),
    git_commit: String(row.git_commit || ''),
    uploaded_by: String(row.uploaded_by || ''),
    wx_audit_id: String(row.wx_audit_id || ''),
    wx_audit_status: String(row.wx_audit_status || ''),
    wx_audit_reason: String(row.wx_audit_reason || ''),
    wx_app_version: row.wx_app_version != null ? Number(row.wx_app_version) : null,
    wx_baseline_app_version:
      row.wx_baseline_app_version != null ? Number(row.wx_baseline_app_version) : null,
    gray_percent: Number(row.gray_percent || 0),
    qr_data_url: String(row.qr_data_url || ''),
    qr_short_url: String(row.qr_short_url || ''),
    qr_expire_at: row.qr_expire_at != null ? Number(row.qr_expire_at) : null,
    test_channel: String(row.test_channel || ''),
    released_at: row.released_at != null ? Number(row.released_at) : null,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

function mapLogRow(row: Record<string, unknown>): GameReleaseLogRecord {
  return {
    id: Number(row.id),
    game_key: String(row.game_key || ''),
    release_id: row.release_id != null ? Number(row.release_id) : null,
    version: String(row.version || ''),
    action: String(row.action || ''),
    actor: String(row.actor || ''),
    source: (String(row.source || 'web') as ReleaseActionSource),
    result: (String(row.result || 'ok') as 'ok' | 'guided' | 'failed'),
    detail: String(row.detail || ''),
    created_at: Number(row.created_at || 0),
  };
}

function mapControlRow(row: Record<string, unknown>): GameReleaseControlRecord {
  return {
    game_key: String(row.game_key || ''),
    min_version: String(row.min_version || ''),
    latest_version: String(row.latest_version || ''),
    force_update: Number(row.force_update || 0) === 1,
    maintenance_mode: Number(row.maintenance_mode || 0) === 1,
    notice: String(row.notice || ''),
    channel: String(row.channel || 'release'),
    trial_approved_version: String(row.trial_approved_version || ''),
    gray_percent: Number(row.gray_percent || 0),
    feature_flags: parseFeatureFlags(row.feature_flags_json),
    updated_by: String(row.updated_by || 'system'),
    updated_at: Number(row.updated_at || 0),
  };
}

async function appendReleaseLog(input: {
  gameKey: string;
  releaseId?: number | null;
  version?: string;
  action: string;
  actor?: string;
  source?: ReleaseActionSource;
  result?: 'ok' | 'guided' | 'failed';
  detail?: string;
}): Promise<void> {
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO game_release_logs (
       game_key, release_id, version, action, actor, source, result, detail, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      resolveCanonicalGameKey(input.gameKey),
      input.releaseId ?? null,
      String(input.version || '').slice(0, 32),
      String(input.action || '').slice(0, 48),
      String(input.actor || 'admin').slice(0, 64),
      input.source || 'web',
      input.result || 'ok',
      String(input.detail || '').slice(0, 990),
      Date.now(),
    ],
  );
}

export async function getGameReleaseControl(gameKeyInput: string): Promise<GameReleaseControlRecord> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const cached = controlCache.get(gameKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.record;
  }
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM game_release_controls WHERE game_key = ? LIMIT 1`,
    [gameKey],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  const record = first ? mapControlRow(first) : defaultControlRecord(gameKey);
  controlCache.set(gameKey, { record, expiresAt: Date.now() + 15_000 });
  return record;
}

/**
 * 给 `/api/client/v1/game-config` 调用的极速运行时版本闸门计算（含确定性灰度分桶）。
 */
export async function resolveClientReleaseControl(input: {
  gameKey: string;
  openId?: string;
  unionId?: string;
  appVersion?: string;
}): Promise<ClientReleaseControl> {
  const gameKey = resolveCanonicalGameKey(input.gameKey);
  const ctrl = await getGameReleaseControl(gameKey);
  const seedKey = (input.unionId || input.openId || '').trim();
  let inGrayBucket = false;
  if (ctrl.gray_percent >= 100) {
    inGrayBucket = true;
  } else if (ctrl.gray_percent > 0 && seedKey) {
    const hash = crypto.createHash('sha256').update(`${gameKey}:${seedKey}`).digest();
    const bucket = hash.readUInt16BE(0) % 100;
    inGrayBucket = bucket < ctrl.gray_percent;
  }
  return {
    min_version: ctrl.min_version,
    latest_version: ctrl.latest_version,
    force_update: ctrl.force_update,
    maintenance_mode: ctrl.maintenance_mode,
    notice: ctrl.notice,
    channel: ctrl.channel,
    trial_approved_version: ctrl.trial_approved_version,
    gray_percent: ctrl.gray_percent,
    in_gray_bucket: inGrayBucket,
    feature_flags: ctrl.feature_flags,
    updated_at: ctrl.updated_at,
  };
}

export async function updateGameReleaseControl(
  gameKeyInput: string,
  patch: {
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
    source?: ReleaseActionSource;
  },
): Promise<GameReleaseControlRecord> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const current = await getGameReleaseControl(gameKey);
  const now = Date.now();
  const next: GameReleaseControlRecord = {
    game_key: gameKey,
    min_version: patch.min_version !== undefined ? String(patch.min_version || '').trim().slice(0, 32) : current.min_version,
    latest_version: patch.latest_version !== undefined ? String(patch.latest_version || '').trim().slice(0, 32) : current.latest_version,
    force_update: patch.force_update !== undefined ? Boolean(patch.force_update) : current.force_update,
    maintenance_mode: patch.maintenance_mode !== undefined ? Boolean(patch.maintenance_mode) : current.maintenance_mode,
    notice: patch.notice !== undefined ? String(patch.notice || '').trim().slice(0, 500) : current.notice,
    channel: patch.channel !== undefined ? String(patch.channel || 'release').trim().slice(0, 32) : current.channel,
    trial_approved_version:
      patch.trial_approved_version !== undefined
        ? String(patch.trial_approved_version || '').trim().slice(0, 32)
        : current.trial_approved_version,
    gray_percent:
      patch.gray_percent !== undefined
        ? Math.max(0, Math.min(100, Math.round(Number(patch.gray_percent) || 0)))
        : current.gray_percent,
    feature_flags:
      patch.feature_flags !== undefined ? parseFeatureFlags(patch.feature_flags) : current.feature_flags,
    updated_by: String(patch.actor || 'admin').slice(0, 64),
    updated_at: now,
  };

  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO game_release_controls (
       game_key, min_version, latest_version, force_update, maintenance_mode, notice,
       channel, trial_approved_version, gray_percent, feature_flags_json, updated_by, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       min_version = VALUES(min_version),
       latest_version = VALUES(latest_version),
       force_update = VALUES(force_update),
       maintenance_mode = VALUES(maintenance_mode),
       notice = VALUES(notice),
       channel = VALUES(channel),
       trial_approved_version = VALUES(trial_approved_version),
       gray_percent = VALUES(gray_percent),
       feature_flags_json = VALUES(feature_flags_json),
       updated_by = VALUES(updated_by),
       updated_at = VALUES(updated_at)`,
    [
      next.game_key,
      next.min_version,
      next.latest_version,
      next.force_update ? 1 : 0,
      next.maintenance_mode ? 1 : 0,
      next.notice,
      next.channel,
      next.trial_approved_version,
      next.gray_percent,
      JSON.stringify(next.feature_flags),
      next.updated_by,
      next.updated_at,
    ],
  );
  controlCache.set(gameKey, { record: next, expiresAt: now + 15_000 });
  await appendReleaseLog({
    gameKey,
    version: next.latest_version,
    action: 'update_release_control',
    actor: next.updated_by,
    source: patch.source || 'web',
    result: 'ok',
    detail: `min=${next.min_version || '-'} latest=${next.latest_version || '-'} force=${next.force_update ? 1 : 0} maint=${next.maintenance_mode ? 1 : 0} gray=${next.gray_percent}%`,
  });
  return next;
}

export async function getReleaseById(id: number): Promise<GameReleaseRecord | null> {
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(`SELECT * FROM game_releases WHERE id = ? LIMIT 1`, [id]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapReleaseRow(first) : null;
}

export async function getLatestTrialQrMeta(
  gameKeyInput: string,
  platform: ReleasePlatform = 'douyin',
): Promise<{ qr_data_url: string; qr_short_url: string; qr_expire_at: number | null; test_channel: string; version: string } | null> {
  await ensureGameReleaseTables();
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT version, qr_data_url, qr_short_url, qr_expire_at, test_channel
       FROM game_releases
      WHERE game_key = ? AND platform = ? AND qr_data_url IS NOT NULL AND qr_data_url <> ''
      ORDER BY updated_at DESC LIMIT 1`,
    [gameKey, platform],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  if (!first) return null;
  return {
    version: String(first.version || ''),
    qr_data_url: String(first.qr_data_url || ''),
    qr_short_url: String(first.qr_short_url || ''),
    qr_expire_at: first.qr_expire_at != null ? Number(first.qr_expire_at) : null,
    test_channel: String(first.test_channel || ''),
  };
}

/**
 * 上报/登记一个体验服/测试版（由 upload_wx.mjs / upload_minigame.mjs 自动上报，或在 Web / 幸运呱小程序手动登记）。
 */
export async function reportTrialRelease(input: {
  game_key: string;
  platform?: string;
  version: string;
  description?: string;
  package_size_kb?: number;
  cdn_data_url?: string;
  git_commit?: string;
  uploaded_by?: string;
  qr_data_url?: string;
  qr_short_url?: string;
  qr_expire_at?: number | null;
  test_channel?: string;
  source?: ReleaseActionSource;
}): Promise<{ record: GameReleaseRecord; created: boolean }> {
  const gameKey = resolveCanonicalGameKey(String(input.game_key || '').trim());
  const version = String(input.version || '').trim().replace(/^v/i, '');
  if (!gameKey) throw new Error('缺少 game_key');
  if (!version) throw new Error('缺少版本号（如 1.0.8）');

  const platform = normalizeReleasePlatform(input.platform);
  const desc = String(input.description || '').trim().slice(0, 500);
  const pkgKb = Math.max(0, Math.round(Number(input.package_size_kb || 0)));
  const cdnUrl = String(input.cdn_data_url || '').trim().slice(0, 500);
  const gitCommit = String(input.git_commit || '').trim().slice(0, 64);
  const uploadedBy = String(input.uploaded_by || 'devtools').trim().slice(0, 64);
  const qrDataUrl = String(input.qr_data_url || '').trim();
  const qrShortUrl = String(input.qr_short_url || '').trim().slice(0, 500);
  const qrExpireAt = input.qr_expire_at != null && Number.isFinite(Number(input.qr_expire_at))
    ? Number(input.qr_expire_at)
    : null;
  const testChannel = String(input.test_channel || '').trim().slice(0, 32);
  const now = Date.now();

  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  const [existingRows] = await pool.query(
    `SELECT * FROM game_releases WHERE game_key = ? AND platform = ? AND version = ? LIMIT 1`,
    [gameKey, platform, version],
  );
  const existing = (existingRows as Array<Record<string, unknown>>)[0];

  let record: GameReleaseRecord;
  let created = false;
  if (existing) {
    const id = Number(existing.id);
    const keepReleased = String(existing.stage) === 'released';
    await pool.query(
      `UPDATE game_releases
          SET description = CASE WHEN ? <> '' THEN ? ELSE description END,
              stage = CASE WHEN ? = 1 THEN stage ELSE 'trial_uploaded' END,
              qa_status = CASE WHEN ? = 1 THEN qa_status ELSE 'pending' END,
              package_size_kb = CASE WHEN ? > 0 THEN ? ELSE package_size_kb END,
              cdn_data_url = CASE WHEN ? <> '' THEN ? ELSE cdn_data_url END,
              git_commit = CASE WHEN ? <> '' THEN ? ELSE git_commit END,
              uploaded_by = CASE WHEN ? <> '' THEN ? ELSE uploaded_by END,
              qr_data_url = CASE WHEN ? <> '' THEN ? ELSE qr_data_url END,
              qr_short_url = CASE WHEN ? <> '' THEN ? ELSE qr_short_url END,
              qr_expire_at = COALESCE(?, qr_expire_at),
              test_channel = CASE WHEN ? <> '' THEN ? ELSE test_channel END,
              updated_at = ?
        WHERE id = ?`,
      [
        desc, desc,
        keepReleased ? 1 : 0,
        keepReleased ? 1 : 0,
        pkgKb, pkgKb,
        cdnUrl, cdnUrl,
        gitCommit, gitCommit,
        uploadedBy, uploadedBy,
        qrDataUrl, qrDataUrl,
        qrShortUrl, qrShortUrl,
        qrExpireAt,
        testChannel, testChannel,
        now,
        id,
      ],
    );
    record = (await getReleaseById(id))!;
  } else {
    const [res] = await pool.query(
      `INSERT INTO game_releases (
         game_key, platform, version, description, stage, qa_status,
         package_size_kb, cdn_data_url, git_commit, uploaded_by,
         qr_data_url, qr_short_url, qr_expire_at, test_channel, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'trial_uploaded', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        gameKey,
        platform,
        version,
        desc,
        pkgKb,
        cdnUrl,
        gitCommit,
        uploadedBy,
        qrDataUrl || null,
        qrShortUrl,
        qrExpireAt,
        testChannel,
        now,
        now,
      ],
    );
    const id = Number((res as mysql.ResultSetHeader).insertId);
    record = (await getReleaseById(id))!;
    created = true;
  }

  if (platform === 'douyin') invalidateDouyinLiveCache(gameKey);

  await appendReleaseLog({
    gameKey,
    releaseId: record.id,
    version,
    action: created ? `${platform}_trial_uploaded` : `${platform}_trial_reuploaded`,
    actor: uploadedBy,
    source: input.source || 'cli',
    result: 'ok',
    detail:
      `[${platform === 'douyin' ? '抖音' : '微信'}${testChannel ? ` 通道${testChannel}` : ''}] ` +
      (desc || `测试版 v${version} 已上传登记${qrDataUrl ? '（已自动同步测试二维码）' : ''}`),
  });
  return { record, created };
}

/**
 * 体验服验收：通过（trial_verified）或打回（rejected）。
 */
export async function reviewTrialRelease(
  releaseId: number,
  input: {
    decision: 'approved' | 'rejected';
    reviewer?: string;
    notes?: string;
    source?: ReleaseActionSource;
  },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  const now = Date.now();
  const reviewer = String(input.reviewer || '管理员').trim().slice(0, 64);
  const notes = String(input.notes || '').trim().slice(0, 500);
  const nextStage: ReleaseStage = input.decision === 'approved' ? 'trial_verified' : 'rejected';
  const nextQa: ReleaseQaStatus = input.decision === 'approved' ? 'approved' : 'rejected';

  const pool = await getMysqlPool();
  await pool.query(
    `UPDATE game_releases
        SET stage = ?, qa_status = ?, qa_reviewer = ?, qa_notes = ?, qa_checked_at = ?, updated_at = ?
      WHERE id = ?`,
    [nextStage, nextQa, reviewer, notes, now, now, releaseId],
  );
  const updated = (await getReleaseById(releaseId))!;

  let control: GameReleaseControlRecord | undefined;
  if (input.decision === 'approved') {
    control = await updateGameReleaseControl(rec.game_key, {
      trial_approved_version: rec.version,
      actor: reviewer,
      source: input.source || 'web',
    });
  }

  await appendReleaseLog({
    gameKey: rec.game_key,
    releaseId,
    version: rec.version,
    action: input.decision === 'approved' ? 'trial_verified' : 'trial_rejected',
    actor: reviewer,
    source: input.source || 'web',
    result: 'ok',
    detail: notes || (input.decision === 'approved' ? '体验服实机验收通过，准许提审/发外网' : '体验服打回修复'),
  });

  return {
    ok: true,
    executed_via: 'runtime_control',
    release: updated,
    control,
    message:
      input.decision === 'approved'
        ? `v${rec.version} 体验验收通过，已开放提审与发外网操作`
        : `v${rec.version} 已打回修复`,
  };
}

/**
 * 将已验收的体验版本提交微信审核（若已授权第三方平台则真调微信 submit_audit，否则推进台账并给出清晰引导）。
 */
export async function submitReleaseForAudit(
  releaseId: number,
  input: {
    actor?: string;
    version_desc?: string;
    auto_publish?: boolean;
    feedback_info?: string;
    source?: ReleaseActionSource;
    skip_qa_check?: boolean;
    auto_approve_qa?: boolean;
  },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const now = Date.now();
  const pool = await getMysqlPool();

  if (rec.qa_status !== 'approved' && !input.skip_qa_check) {
    if (input.auto_approve_qa !== false) {
      await pool.query(
        `UPDATE game_releases
            SET stage = 'trial_verified', qa_status = 'approved', qa_reviewer = ?, qa_notes = IF(qa_notes = '', '提审时自动确认验收', qa_notes), qa_checked_at = ?, updated_at = ?
          WHERE id = ?`,
        [actor, now, now, releaseId],
      );
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'trial_verified',
        actor,
        source: input.source || 'web',
        result: 'ok',
        detail: '提审自动确认通过并进入提交流程',
      });
    } else {
      throw new Error(`v${rec.version} 尚未通过「体验验收」，请先确认验收后再提审`);
    }
  }

  const desc = String(input.version_desc || rec.description || `v${rec.version} 版本迭代更新`).trim().slice(0, 120);
  const platform = normalizeReleasePlatform(rec.platform);

  if (platform === 'douyin') {
    const dyRes = await callDouyinSubmitAudit(rec.game_key, desc, ['douyin']);
    const dyAppId = resolveDouyinGameCredential(rec.game_key)?.appId || '';
    const dyConsoleUrl = buildDouyinConsoleUrl(dyAppId);
    if (dyRes.ok) {
      await pool.query(
        `UPDATE game_releases
            SET stage = 'audit_submitted', wx_audit_id = 'douyin_tp', wx_audit_status = 'submitted', wx_audit_reason = '', updated_at = ?
          WHERE id = ?`,
        [now, releaseId],
      );
      const updated = (await getReleaseById(releaseId))!;
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'douyin_submit_audit',
        actor,
        source: input.source || 'web',
        result: 'ok',
        detail: '已通过抖音开放平台第三方服务商提交审核（host=douyin）',
      });
      return {
        ok: true,
        executed_via: 'third_party',
        release: updated,
        wx_errcode: 0,
        message: `v${rec.version} 已自动提交抖音审核（过审后由您手动决定是否发外网）`,
      };
    }
    if (dyRes.executed_via === 'guided_only') {
      if (await isRunnerOnlineForPlatform('douyin')) {
        const autoPub = input.auto_publish !== false;
        const job = await enqueueReleaseAutomationJob({
          release_id: releaseId,
          game_key: rec.game_key,
          platform: 'douyin',
          app_id: dyAppId,
          version: rec.version,
          description: desc,
          test_channel: rec.test_channel || '',
          action: 'submit_audit',
          options: { auto_publish: autoPub },
          actor,
          source: input.source || 'web',
        });
        return {
          ok: true,
          executed_via: 'runner_queued',
          release: rec,
          job,
          mp_url: dyConsoleUrl,
          message: autoPub
            ? `已派发抖音 v${rec.version} 提审（过审自动发外网），执行中…`
            : `已派发抖音 v${rec.version} 提审，执行中…`,
        };
      }
      // 严禁假推进状态：未真实提交到抖音开放平台时绝不改 game_releases.stage 为 audit_submitted！
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'douyin_submit_audit_blocked',
        actor,
        source: input.source || 'web',
        result: 'failed',
        detail: '本机双端发版执行器离线且未配置抖音服务商直发，未向抖音提交审核（状态保持不变）',
      });
      return {
        ok: false,
        executed_via: 'guided_only',
        release: rec,
        wx_errmsg: 'runner_offline',
        mp_url: dyConsoleUrl,
        message: `未提交抖音审核：本机发版执行器当前离线，并未真正提交到抖音后台（状态未修改）。请先在电脑端启动 npm run runner:start 后再点提交审核。`,
      };
    }
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'douyin_submit_audit',
      actor,
      source: input.source || 'web',
      result: 'failed',
      detail: `errno=${dyRes.dy_errcode} ${dyRes.dy_errmsg}`,
    });
    return {
      ok: false,
      executed_via: dyRes.executed_via,
      release: rec,
      wx_errcode: dyRes.dy_errcode,
      wx_errmsg: dyRes.dy_errmsg,
      message: `抖音提审返回错误 (${dyRes.dy_errcode}): ${dyRes.dy_errmsg}`,
    };
  }

  const wxRes = await callWechatSubmitAudit(rec.game_key, desc, input.feedback_info);

  if (wxRes.ok) {
    const auditId = wxRes.data?.auditid || '';
    await pool.query(
      `UPDATE game_releases
          SET stage = 'audit_submitted', wx_audit_id = ?, wx_audit_status = 'submitted', wx_audit_reason = '', updated_at = ?
        WHERE id = ?`,
      [auditId, now, releaseId],
    );
    const updated = (await getReleaseById(releaseId))!;
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'submit_audit',
      actor,
      source: input.source || 'web',
      result: 'ok',
      detail: `已通过微信第三方平台提交审核（audit_id=${auditId || '-'}）`,
    });
    return {
      ok: true,
      executed_via: 'third_party',
      release: updated,
      wx_errcode: 0,
      message: `v${rec.version} 已自动提交微信审核（审核单号 ${auditId || '已受理'}）`,
    };
  }

  if (wxRes.executed_via === 'guided_only') {
    if (await isRunnerOnlineForPlatform('wechat')) {
      const wxAppId = getGameDescriptor(rec.game_key)?.wechatAppId || '';
      const job = await enqueueReleaseAutomationJob({
        release_id: releaseId,
        game_key: rec.game_key,
        platform: 'wechat',
        app_id: wxAppId,
        version: rec.version,
        description: desc,
        action: 'submit_audit',
        options: {},
        actor,
        source: input.source || 'web',
      });
      return {
        ok: true,
        executed_via: 'runner_queued',
        release: rec,
        job,
        mp_url: 'https://mp.weixin.qq.com/',
        message: `已派发微信 v${rec.version} 提审指令，请在小程序实时查看进度（如需管理员扫码将自动亮码）`,
      };
    }
    // 严禁假推进状态：既未授权微信第三方平台，执行器又离线时，绝不假改 stage 为 audit_submitted！
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'submit_audit_blocked',
      actor,
      source: input.source || 'web',
      result: 'failed',
      detail: '未授权微信第三方直发且本机执行器离线，未向微信提交审核（状态保持不变）',
    });
    return {
      ok: false,
      executed_via: 'guided_only',
      release: rec,
      wx_errcode: wxRes.wx_errcode,
      wx_errmsg: wxRes.wx_errmsg || 'runner_offline',
      mp_url: 'https://mp.weixin.qq.com/',
      message: `未提交微信审核：该小游戏尚未完成微信第三方授权，且本机发版执行器离线，未真正提交到微信后台。请点「一键授权」或在电脑启动 runner 后重试。`,
    };
  }

  await appendReleaseLog({
    gameKey: rec.game_key,
    releaseId,
    version: rec.version,
    action: 'submit_audit',
    actor,
    source: input.source || 'web',
    result: 'failed',
    detail: `errcode=${wxRes.wx_errcode} ${wxRes.wx_errmsg}`,
  });
  return {
    ok: false,
    executed_via: wxRes.executed_via,
    release: rec,
    wx_errcode: wxRes.wx_errcode,
    wx_errmsg: wxRes.wx_errmsg,
    message: `微信提审返回错误 (${wxRes.wx_errcode}): ${wxRes.wx_errmsg}`,
  };
}

/**
 * 撤回微信审核中的版本（支持单手机在微信「小程序助手」撤回后直接传 confirm_wx_recalled=true 退回待提审，不再弹单手机扫不了的网页码）。
 */
export async function undoReleaseAudit(
  releaseId: number,
  input: { actor?: string; source?: ReleaseActionSource; confirm_wx_recalled?: boolean },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const platform = normalizeReleasePlatform(rec.platform);
  const pool = await getMysqlPool();
  const now = Date.now();

  if (platform === 'douyin') {
    const dyRes = await callDouyinUndoAudit(rec.game_key);
    if (dyRes.executed_via === 'guided_only' && !input.confirm_wx_recalled && (await isRunnerOnlineForPlatform('douyin'))) {
      const dyAppId = resolveDouyinGameCredential(rec.game_key)?.appId || '';
      const job = await enqueueReleaseAutomationJob({
        release_id: releaseId,
        game_key: rec.game_key,
        platform: 'douyin',
        app_id: dyAppId,
        version: rec.version,
        action: 'undo_audit',
        actor,
        source: input.source || 'web',
      });
      return {
        ok: true,
        executed_via: 'runner_queued',
        release: rec,
        job,
        message: `已派发抖音 v${rec.version} 撤回审核指令，执行器处理中`,
      };
    }
    if (dyRes.ok || dyRes.executed_via === 'guided_only') {
      await pool.query(
        `UPDATE game_releases SET stage = 'trial_verified', wx_audit_status = 'recalled', updated_at = ? WHERE id = ?`,
        [now, releaseId],
      );
      const updated = (await getReleaseById(releaseId))!;
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'douyin_undo_audit',
        actor,
        source: input.source || 'web',
        result: dyRes.ok ? 'ok' : 'guided',
        detail: dyRes.ok ? '已通过抖音 OpenAPI 撤回审核' : '已将台账回退为待提审（抖音侧如已提审请同步撤回）',
      });
      return {
        ok: true,
        executed_via: dyRes.executed_via,
        release: updated,
        message: dyRes.ok
          ? `v${rec.version} 抖音审核已撤回，退回「待提审」状态`
          : `台账已退回「待提审」（可立即重新提审）`,
      };
    }
    return {
      ok: false,
      executed_via: dyRes.executed_via,
      release: rec,
      wx_errcode: dyRes.dy_errcode,
      wx_errmsg: dyRes.dy_errmsg,
      message: `抖音撤回审核失败 (${dyRes.dy_errcode}): ${dyRes.dy_errmsg}`,
    };
  }

  // 单手机在腾讯官方「小程序助手」完成撤回后，直接校准台账退回「待提审」，避免电脑端弹窗推送微信相册不可识别的二维码
  if (input.confirm_wx_recalled === true) {
    await pool.query(
      `UPDATE game_releases SET stage = 'trial_verified', wx_audit_status = 'recalled', wx_audit_reason = '', updated_at = ? WHERE id = ?`,
      [now, releaseId],
    );
    const updated = (await getReleaseById(releaseId))!;
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'undo_audit',
      actor,
      source: input.source || 'web',
      result: 'ok',
      detail: '已在微信撤回审核，台账已退回「待提审」，可直接重新免扫码提交审核',
    });
    return {
      ok: true,
      executed_via: 'runtime_control',
      release: updated,
      message: `v${rec.version} 已退回「待提审」状态，随时可重新免扫码提交审核`,
    };
  }

  const wxRes = await callWechatUndoAudit(rec.game_key);

  if (wxRes.executed_via === 'guided_only' && (await isRunnerOnlineForPlatform('wechat'))) {
    const wxAppId = getGameDescriptor(rec.game_key)?.wechatAppId || '';
    const job = await enqueueReleaseAutomationJob({
      release_id: releaseId,
      game_key: rec.game_key,
      platform: 'wechat',
      app_id: wxAppId,
      version: rec.version,
      action: 'undo_audit',
      actor,
      source: input.source || 'web',
    });
    return {
      ok: true,
      executed_via: 'runner_queued',
      release: rec,
      job,
      message: `已派发微信 v${rec.version} 撤回审核指令，执行器处理中`,
    };
  }

  if (wxRes.ok || wxRes.executed_via === 'guided_only') {
    await pool.query(
      `UPDATE game_releases SET stage = 'trial_verified', wx_audit_status = 'recalled', updated_at = ? WHERE id = ?`,
      [now, releaseId],
    );
    const updated = (await getReleaseById(releaseId))!;
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'undo_audit',
      actor,
      source: input.source || 'web',
      result: wxRes.ok ? 'ok' : 'guided',
      detail: wxRes.ok ? '已通过微信 API 撤回审核' : '已将台账回退为已验收（微信侧如已提审请在 MP 后台撤回）',
    });
    return {
      ok: true,
      executed_via: wxRes.executed_via,
      release: updated,
      message: wxRes.ok
        ? `v${rec.version} 微信审核已撤回，退回「体验已验收」状态`
        : `台账已退回「体验已验收」（若微信 MP 后台已提审，请同步在 MP 撤回）`,
    };
  }
  return {
    ok: false,
    executed_via: wxRes.executed_via,
    release: rec,
    wx_errcode: wxRes.wx_errcode,
    wx_errmsg: wxRes.wx_errmsg,
    message: `撤回审核失败 (${wxRes.wx_errcode}): ${wxRes.wx_errmsg}`,
  };
}

/**
 * 校准外部已执行的版本状态（例如通过微信官方「小程序助手」过审/发布/撤回，或通过官方 CLI 提审后立即与台账对齐）。
 */
export async function syncReleaseStageManually(
  releaseId: number,
  input: {
    stage: 'trial_verified' | 'audit_submitted' | 'audit_approved' | 'released';
    note?: string;
    actor?: string;
    source?: ReleaseActionSource;
  },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const now = Date.now();
  const pool = await getMysqlPool();
  const stage = input.stage;

  const wxAuditStatusMap: Record<typeof stage, string> = {
    trial_verified: 'recalled',
    audit_submitted: 'submitted',
    audit_approved: 'approved',
    released: 'released',
  };
  const labelMap: Record<typeof stage, string> = {
    trial_verified: '待提审',
    audit_submitted: '微信审核中',
    audit_approved: '已过审 · 待发布',
    released: '已发外网',
  };

  await pool.query(
    `UPDATE game_releases
        SET stage = ?,
            qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
            wx_audit_status = ?,
            wx_audit_reason = '',
            released_at = CASE WHEN ? = 'released' THEN COALESCE(released_at, ?) ELSE released_at END,
            updated_at = ?
      WHERE id = ?`,
    [stage, wxAuditStatusMap[stage], stage, now, now, releaseId],
  );

  let updatedControl: GameReleaseControlRecord | undefined;
  if (stage === 'released') {
    updatedControl = await updateGameReleaseControl(rec.game_key, {
      latest_version: rec.version,
      gray_percent: 0,
      channel: 'release',
      actor,
      source: input.source || 'web',
    });
  }

  const updated = (await getReleaseById(releaseId))!;
  const detail = String(input.note || '').trim() || `已同步校准台账状态为「${labelMap[stage]}」`;
  await appendReleaseLog({
    gameKey: rec.game_key,
    releaseId,
    version: rec.version,
    action: `sync_stage_${stage}`,
    actor,
    source: input.source || 'web',
    result: 'ok',
    detail,
  });

  return {
    ok: true,
    executed_via: 'runtime_control',
    release: updated,
    control: updatedControl,
    message: `已将 v${rec.version} 状态同步为「${labelMap[stage]}」`,
  };
}

/**
 * 核心动作：将体验验收通过的版本发外网（全量发布或分阶段灰度放量）+ 同步更新小游戏端运行时版本闸门。
 */
export async function publishReleaseToExternal(
  releaseId: number,
  input: {
    mode: 'full' | 'gray';
    gray_percent?: number;
    confirm_wx_released?: boolean;
    sync_runtime_control?: boolean;
    min_version?: string;
    force_update?: boolean;
    notice?: string;
    actor?: string;
    source?: ReleaseActionSource;
  },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  if (rec.qa_status !== 'approved' && rec.stage !== 'audit_approved' && rec.stage !== 'gray_releasing') {
    throw new Error(`v${rec.version} 尚未通过体验验收，请先完成体验验收后再发外网`);
  }

  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const platform = normalizeReleasePlatform(rec.platform);
  const mode = input.mode === 'gray' ? 'gray' : 'full';
  const grayPercent = mode === 'gray' ? Math.max(1, Math.min(99, Math.round(Number(input.gray_percent || 10)))) : 0;
  const now = Date.now();
  const pool = await getMysqlPool();
  const syncControl = input.sync_runtime_control !== false;
  let updatedControl: GameReleaseControlRecord | undefined;

  if (platform === 'douyin') {
    const dyAppId = resolveDouyinGameCredential(rec.game_key)?.appId || '';
    const dyConsoleUrl = buildDouyinConsoleUrl(dyAppId);
    // 抖音开放平台第三方 API 支持全量 release（灰度放量走运行时闸门 + 后台）
    const dyRes = mode === 'gray'
      ? { ok: false, executed_via: 'guided_only' as const, dy_errmsg: '抖音分阶段灰度通过游戏运行时闸门控制或抖音开放平台后台配置' }
      : await callDouyinReleaseOnline(rec.game_key);

    if (dyRes.ok) {
      await pool.query(
        `UPDATE game_releases
            SET stage = 'released', gray_percent = 0, released_at = COALESCE(released_at, ?), updated_at = ?
          WHERE id = ?`,
        [now, now, releaseId],
      );
      if (syncControl) {
        updatedControl = await updateGameReleaseControl(rec.game_key, {
          latest_version: rec.version,
          min_version: input.min_version !== undefined ? input.min_version : undefined,
          force_update: input.force_update !== undefined ? input.force_update : undefined,
          notice: input.notice !== undefined ? input.notice : undefined,
          gray_percent: 0,
          channel: 'release',
          actor,
          source: input.source || 'web',
        });
      }
      const updated = (await getReleaseById(releaseId))!;
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'douyin_publish_full',
        actor,
        source: input.source || 'web',
        result: 'ok',
        detail: `已通过抖音官方 OpenAPI 全量发外网（v${rec.version}）`,
      });
      return {
        ok: true,
        executed_via: 'third_party',
        release: updated,
        control: updatedControl,
        wx_errcode: 0,
        message: `🎉 抖音 v${rec.version} 已直调抖音官方接口全量发布到外网！`,
      };
    }

    if (dyRes.executed_via === 'guided_only') {
      const confirmedReleased = input.confirm_wx_released === true;
      if (!confirmedReleased && (await isRunnerOnlineForPlatform('douyin'))) {
        const job = await enqueueReleaseAutomationJob({
          release_id: releaseId,
          game_key: rec.game_key,
          platform: 'douyin',
          app_id: dyAppId,
          version: rec.version,
          description: rec.description,
          test_channel: rec.test_channel || '',
          action: mode === 'gray' ? 'publish_gray' : 'publish_full',
          options: { gray_percent: grayPercent },
          actor,
          source: input.source || 'web',
        });
        return {
          ok: true,
          executed_via: 'runner_queued',
          release: rec,
          job,
          mp_url: dyConsoleUrl,
          message:
            mode === 'gray'
              ? `已派发抖音 v${rec.version} ${grayPercent}% 灰度发布指令，请在小程序实时查看进度`
              : `已派发抖音 v${rec.version} 全量发外网指令，请在小程序实时查看进度（如需扫码将自动亮码）`,
        };
      }
      if (!confirmedReleased) {
        // 严禁假推进到 audit_approved / gray_releasing！
        await appendReleaseLog({
          gameKey: rec.game_key,
          releaseId,
          version: rec.version,
          action: 'douyin_publish_blocked',
          actor,
          source: input.source || 'web',
          result: 'failed',
          detail: '本机执行器离线且未授权抖音服务商，未执行抖音发布（状态未变更）',
        });
        return {
          ok: false,
          executed_via: 'guided_only',
          release: rec,
          wx_errmsg: 'runner_offline',
          mp_url: dyConsoleUrl,
          message: `未执行抖音发布：本机发版执行器离线，并未向抖音后台发起发布（状态未修改）。请启动电脑端 runner 后再操作。`,
        };
      }
      await pool.query(
        `UPDATE game_releases
            SET stage = 'released', gray_percent = 0, released_at = COALESCE(released_at, ?), updated_at = ?
          WHERE id = ?`,
        [now, now, releaseId],
      );
      if (syncControl) {
        updatedControl = await updateGameReleaseControl(rec.game_key, {
          latest_version: rec.version,
          min_version: input.min_version !== undefined ? input.min_version : undefined,
          force_update: input.force_update !== undefined ? input.force_update : undefined,
          notice: input.notice !== undefined ? input.notice : undefined,
          gray_percent: 0,
          channel: 'release',
          actor,
          source: input.source || 'web',
        });
      }
      const updated = (await getReleaseById(releaseId))!;
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'douyin_confirm_external_release',
        actor,
        source: input.source || 'web',
        result: 'ok',
        detail: `已确认抖音外网发布 v${rec.version}，并同步运行时版本闸门`,
      });
      return {
        ok: true,
        executed_via: 'runtime_control',
        release: updated,
        control: updatedControl,
        mp_url: dyConsoleUrl,
        message: `✅ 已登记抖音 v${rec.version} 正式发布外网！`,
      };
    }

    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'douyin_publish_full',
      actor,
      source: input.source || 'web',
      result: 'failed',
      detail: `errno=${dyRes.dy_errcode} ${dyRes.dy_errmsg}`,
    });
    return {
      ok: false,
      executed_via: dyRes.executed_via,
      release: rec,
      wx_errcode: dyRes.dy_errcode,
      wx_errmsg: dyRes.dy_errmsg,
      message: `抖音发布外网失败 (${dyRes.dy_errcode}): ${dyRes.dy_errmsg}`,
    };
  }

  const wxRes =
    mode === 'gray'
      ? await callWechatGrayRelease(rec.game_key, grayPercent)
      : await callWechatReleaseOnline(rec.game_key);

  if (wxRes.ok) {
    const nextStage: ReleaseStage = mode === 'gray' ? 'gray_releasing' : 'released';
    await pool.query(
      `UPDATE game_releases
          SET stage = ?, gray_percent = ?, released_at = COALESCE(released_at, ?), updated_at = ?
        WHERE id = ?`,
      [nextStage, grayPercent, now, now, releaseId],
    );
    if (syncControl) {
      updatedControl = await updateGameReleaseControl(rec.game_key, {
        latest_version: rec.version,
        min_version: input.min_version !== undefined ? input.min_version : undefined,
        force_update: input.force_update !== undefined ? input.force_update : undefined,
        notice: input.notice !== undefined ? input.notice : undefined,
        gray_percent: mode === 'gray' ? grayPercent : 0,
        channel: mode === 'gray' ? 'gray' : 'release',
        actor,
        source: input.source || 'web',
      });
    }
    const updated = (await getReleaseById(releaseId))!;
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: mode === 'gray' ? 'publish_gray' : 'publish_full',
      actor,
      source: input.source || 'web',
      result: 'ok',
      detail:
        mode === 'gray'
          ? `已通过微信官方 API 开启 ${grayPercent}% 灰度发外网，并同步小游戏端灰度分桶`
          : `已通过微信官方 API 全量发外网（v${rec.version}），并同步小游戏端最新版本配置`,
    });
    return {
      ok: true,
      executed_via: 'third_party',
      release: updated,
      control: updatedControl,
      wx_errcode: 0,
      message:
        mode === 'gray'
          ? `🎉 v${rec.version} 已直调微信开启 ${grayPercent}% 灰度发外网！`
          : `🎉 v${rec.version} 已直调微信全量发布到外网！`,
    };
  }

  // 非第三方授权模式：同步自主可控的运行时外网闸门 + 如实引导微信侧点击发布（或登记已手动外网发布）
  if (wxRes.executed_via === 'guided_only') {
    const confirmedReleased = input.confirm_wx_released === true;
    if (!confirmedReleased && (await isRunnerOnlineForPlatform('wechat'))) {
      const wxAppId = getGameDescriptor(rec.game_key)?.wechatAppId || '';
      const job = await enqueueReleaseAutomationJob({
        release_id: releaseId,
        game_key: rec.game_key,
        platform: 'wechat',
        app_id: wxAppId,
        version: rec.version,
        description: rec.description,
        action: mode === 'gray' ? 'publish_gray' : 'publish_full',
        options: { gray_percent: grayPercent },
        actor,
        source: input.source || 'web',
      });
      return {
        ok: true,
        executed_via: 'runner_queued',
        release: rec,
        job,
        mp_url: 'https://mp.weixin.qq.com/',
        message:
          mode === 'gray'
            ? `已派发微信 v${rec.version} ${grayPercent}% 灰度发布指令，管理员扫码后立即生效`
            : `已派发微信 v${rec.version} 全量发外网指令，请在小程序内扫码确认发布`,
      };
    }
    if (!confirmedReleased) {
      // 严禁假推进到 audit_approved / gray_releasing！
      await appendReleaseLog({
        gameKey: rec.game_key,
        releaseId,
        version: rec.version,
        action: 'publish_blocked',
        actor,
        source: input.source || 'web',
        result: 'failed',
        detail: '未授权微信第三方直发且本机执行器离线，未执行微信发外网（状态未变更）',
      });
      return {
        ok: false,
        executed_via: 'guided_only',
        release: rec,
        wx_errcode: wxRes.wx_errcode,
        wx_errmsg: wxRes.wx_errmsg || 'runner_offline',
        mp_url: 'https://mp.weixin.qq.com/',
        message: `未执行微信发外网：尚未完成微信第三方授权且本机执行器离线（状态未修改）。请授权或启动电脑端 runner 后重试。`,
      };
    }

    await pool.query(
      `UPDATE game_releases
          SET stage = 'released', gray_percent = 0, released_at = COALESCE(released_at, ?), updated_at = ?
        WHERE id = ?`,
      [now, now, releaseId],
    );

    if (syncControl) {
      updatedControl = await updateGameReleaseControl(rec.game_key, {
        latest_version: rec.version,
        min_version: input.min_version !== undefined ? input.min_version : undefined,
        force_update: input.force_update !== undefined ? input.force_update : undefined,
        notice: input.notice !== undefined ? input.notice : undefined,
        gray_percent: 0,
        channel: 'release',
        actor,
        source: input.source || 'web',
      });
    }

    const updated = (await getReleaseById(releaseId))!;
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId,
      version: rec.version,
      action: 'confirm_external_release',
      actor,
      source: input.source || 'web',
      result: 'ok',
      detail: `已确认微信外网发布 v${rec.version}，并同步小游戏端运行时版本闸门`,
    });

    return {
      ok: true,
      executed_via: confirmedReleased ? 'runtime_control' : 'guided_only',
      release: updated,
      control: updatedControl,
      wx_errcode: wxRes.wx_errcode,
      wx_errmsg: wxRes.wx_errmsg,
      mp_url: 'https://mp.weixin.qq.com/',
      message: confirmedReleased
        ? `✅ 已登记 v${rec.version} 正式发布外网，小游戏端最新版本闸门已同步生效！`
        : mode === 'gray'
          ? `小游戏端 ${grayPercent}% 自主灰度分桶已立即生效；微信包侧灰度发布需授权第三方平台或在 MP 后台同步开启。`
          : `小游戏端运行时外网配置已就绪（latest=v${rec.version}）；因尚未授权微信第三方平台，请在 MP 后台点一下「发布」或先完成一次第三方平台授权即可全自动直发外网。`,
      guide_steps: confirmedReleased
        ? undefined
        : [
            '小游戏端运行时版本闸门（latest_version / min_version / 灰度桶）已立即下发生效。',
            '微信代码包外网发布：完成顶部「微信第三方平台」一键授权后，此处点击即可真调 /wxa/release 零跳转发外网。',
            '若您已在 MP 后台点击了发布，点「同步微信线上版本」或勾选「确认已在 MP 发布」即可自动闭环。',
          ],
    };
  }

  await appendReleaseLog({
    gameKey: rec.game_key,
    releaseId,
    version: rec.version,
    action: mode === 'gray' ? 'publish_gray' : 'publish_full',
    actor,
    source: input.source || 'web',
    result: 'failed',
    detail: `errcode=${wxRes.wx_errcode} ${wxRes.wx_errmsg}`,
  });
  return {
    ok: false,
    executed_via: wxRes.executed_via,
    release: rec,
    wx_errcode: wxRes.wx_errcode,
    wx_errmsg: wxRes.wx_errmsg,
    message: `微信发布外网失败 (${wxRes.wx_errcode}): ${wxRes.wx_errmsg}`,
  };
}

/**
 * 紧急回滚线上版本（支持指定历史版本号或微信 app_version + 同步更新小游戏端版本闸门）。
 */
export async function rollbackGameRelease(
  gameKeyInput: string,
  input: {
    platform?: string;
    target_version?: string;
    target_app_version?: number | null;
    reason?: string;
    enable_maintenance?: boolean;
    actor?: string;
    source?: ReleaseActionSource;
  },
): Promise<ReleaseActionResult> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const platform = normalizeReleasePlatform(input.platform);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const reason = String(input.reason || '紧急版本回滚').trim().slice(0, 300);
  const now = Date.now();
  const pool = await getMysqlPool();

  if (platform === 'douyin') {
    const dyAppId = resolveDouyinGameCredential(gameKey)?.appId || '';
    const dyRes = await callDouyinRollbackRelease(gameKey);
    if (dyRes.executed_via === 'guided_only' && (await isRunnerOnlineForPlatform('douyin'))) {
      const job = await enqueueReleaseAutomationJob({
        game_key: gameKey,
        platform: 'douyin',
        app_id: dyAppId,
        version: input.target_version || '',
        action: 'rollback',
        options: { target_version: input.target_version, reason },
        actor,
        source: input.source || 'web',
      });
      return {
        ok: true,
        executed_via: 'runner_queued',
        job,
        mp_url: buildDouyinConsoleUrl(dyAppId),
        message: '已派发抖音线上版本回滚指令，请在小程序查看进度与扫码确认',
      };
    }
    if (dyRes.ok) {
      await pool.query(
        `UPDATE game_releases SET stage = 'rolled_back', updated_at = ? WHERE game_key = ? AND platform = 'douyin' AND stage IN ('released', 'gray_releasing')`,
        [now, gameKey],
      );
    }
    const control = await updateGameReleaseControl(gameKey, {
      latest_version: input.target_version ? String(input.target_version).trim() : undefined,
      maintenance_mode: input.enable_maintenance !== undefined ? input.enable_maintenance : undefined,
      gray_percent: 0,
      notice: input.enable_maintenance ? reason : undefined,
      actor,
      source: input.source || 'web',
    });
    await appendReleaseLog({
      gameKey,
      version: input.target_version || '',
      action: 'douyin_rollback_release',
      actor,
      source: input.source || 'web',
      result: dyRes.ok ? 'ok' : dyRes.executed_via === 'guided_only' ? 'guided' : 'failed',
      detail: `${reason}${dyRes.dy_errmsg ? ` | ${dyRes.dy_errmsg}` : ''}`,
    });
    if (dyRes.ok) {
      return {
        ok: true,
        executed_via: 'third_party',
        control,
        wx_errcode: 0,
        message: '已通过抖音官方 OpenAPI 回滚上一线上版本（约 3~5 分钟全网生效），灰度已归零',
      };
    }
    return {
      ok: dyRes.executed_via === 'guided_only',
      executed_via: dyRes.executed_via,
      control,
      wx_errcode: dyRes.dy_errcode,
      wx_errmsg: dyRes.dy_errmsg,
      mp_url: buildDouyinConsoleUrl(dyAppId),
      message:
        dyRes.executed_via === 'guided_only'
          ? `已同步抖音端运行时回滚控制（灰度归零${input.enable_maintenance ? '、维护熔断已开启' : ''}）；代码包回滚需抖音服务商授权或在开放平台操作。`
          : `抖音回滚接口报错 (${dyRes.dy_errcode}): ${dyRes.dy_errmsg}`,
    };
  }

  const wxRes = await callWechatRevertRelease(gameKey, input.target_app_version);

  if (wxRes.executed_via === 'guided_only' && (await isRunnerOnlineForPlatform('wechat'))) {
    const wxAppId = getGameDescriptor(gameKey)?.wechatAppId || '';
    const job = await enqueueReleaseAutomationJob({
      game_key: gameKey,
      platform: 'wechat',
      app_id: wxAppId,
      version: input.target_version || '',
      action: 'rollback',
      options: { target_version: input.target_version, reason },
      actor,
      source: input.source || 'web',
    });
    return {
      ok: true,
      executed_via: 'runner_queued',
      job,
      mp_url: 'https://mp.weixin.qq.com/',
      message: '已派发微信线上版本回滚指令，请在小程序扫码确认',
    };
  }

  if (wxRes.ok) {
    await pool.query(
      `UPDATE game_releases SET stage = 'rolled_back', updated_at = ? WHERE game_key = ? AND stage IN ('released', 'gray_releasing')`,
      [now, gameKey],
    );
  }

  const control = await updateGameReleaseControl(gameKey, {
    latest_version: input.target_version ? String(input.target_version).trim() : undefined,
    maintenance_mode: input.enable_maintenance !== undefined ? input.enable_maintenance : undefined,
    gray_percent: 0,
    notice: input.enable_maintenance ? reason : undefined,
    actor,
    source: input.source || 'web',
  });

  await appendReleaseLog({
    gameKey,
    version: input.target_version || '',
    action: 'rollback_release',
    actor,
    source: input.source || 'web',
    result: wxRes.ok ? 'ok' : wxRes.executed_via === 'guided_only' ? 'guided' : 'failed',
    detail: `${reason}${wxRes.wx_errmsg ? ` | ${wxRes.wx_errmsg}` : ''}`,
  });

  if (wxRes.ok) {
    return {
      ok: true,
      executed_via: 'third_party',
      control,
      wx_errcode: 0,
      message: `已通过微信官方 API 回滚线上版本${input.target_version ? `至 v${input.target_version}` : ''}，并已清零灰度比例`,
    };
  }

  return {
    ok: wxRes.executed_via === 'guided_only',
    executed_via: wxRes.executed_via,
    control,
    wx_errcode: wxRes.wx_errcode,
    wx_errmsg: wxRes.wx_errmsg,
    mp_url: 'https://mp.weixin.qq.com/',
    message:
      wxRes.executed_via === 'guided_only'
        ? `已同步小游戏端运行时回滚控制（灰度已归零${input.enable_maintenance ? '、维护熔断已开启' : ''}）；微信代码包回滚需第三方平台授权或在 MP 后台操作。`
        : `微信回滚接口报错 (${wxRes.wx_errcode}): ${wxRes.wx_errmsg}`,
  };
}

/**
 * 接收微信开放平台审核结果回调事件，自动推进 game_releases 状态。
 */
export async function applyWechatAuditCallbackEvent(input: {
  gameKey: string;
  event: string;
  reason?: string;
}): Promise<void> {
  const gameKey = resolveCanonicalGameKey(input.gameKey);
  if (!gameKey) return;
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM game_releases WHERE game_key = ? AND stage = 'audit_submitted' ORDER BY updated_at DESC LIMIT 1`,
    [gameKey],
  );
  const rec = (rows as Array<Record<string, unknown>>)[0];
  if (!rec) return;
  const id = Number(rec.id);
  const version = String(rec.version || '');
  const now = Date.now();

  if (input.event === 'weapp_audit_success') {
    await pool.query(
      `UPDATE game_releases SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '', updated_at = ? WHERE id = ?`,
      [now, id],
    );
    await appendReleaseLog({
      gameKey,
      releaseId: id,
      version,
      action: 'wechat_audit_approved',
      actor: 'wechat',
      source: 'wechat_callback',
      result: 'ok',
      detail: '微信审核通过！现在可一键发布外网',
    });
  } else if (input.event === 'weapp_audit_fail') {
    await pool.query(
      `UPDATE game_releases SET stage = 'rejected', wx_audit_status = 'rejected', wx_audit_reason = ?, updated_at = ? WHERE id = ?`,
      [String(input.reason || '').slice(0, 500), now, id],
    );
    await appendReleaseLog({
      gameKey,
      releaseId: id,
      version,
      action: 'wechat_audit_rejected',
      actor: 'wechat',
      source: 'wechat_callback',
      result: 'failed',
      detail: String(input.reason || '微信审核未通过'),
    });
  }
  invalidateWechatLiveCache(gameKey);
}

/**
 * 接收抖音开放平台第三方审核结果回调事件（PACKAGE_AUDIT），自动推进抖音台账为 audit_approved / rejected。
 * 严禁自动发外网：过审后只推进到 audit_approved，等待老板手动点击「发外网」。
 */
export async function applyDouyinAuditCallbackEvent(input: {
  gameKey: string;
  status?: number;
  reason?: string;
  version?: string;
}): Promise<void> {
  const gameKey = resolveCanonicalGameKey(input.gameKey);
  if (!gameKey) return;
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM game_releases WHERE game_key = ? AND platform = 'douyin' AND stage = 'audit_submitted' ORDER BY updated_at DESC LIMIT 1`,
    [gameKey],
  );
  const rec = (rows as Array<Record<string, unknown>>)[0];
  if (!rec) return;
  const id = Number(rec.id);
  const version = String(rec.version || input.version || '');
  const now = Date.now();

  if (input.status === 1) {
    await pool.query(
      `UPDATE game_releases SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '', updated_at = ? WHERE id = ?`,
      [now, id],
    );
    await appendReleaseLog({
      gameKey,
      releaseId: id,
      version,
      action: 'douyin_audit_approved',
      actor: 'douyin',
      source: 'douyin_callback',
      result: 'ok',
      detail: '抖音审核通过！等待管理员手动决定是否发布外网',
    });
  } else if (input.status === 2) {
    await pool.query(
      `UPDATE game_releases SET stage = 'rejected', wx_audit_status = 'rejected', wx_audit_reason = ?, updated_at = ? WHERE id = ?`,
      [String(input.reason || '').slice(0, 500), now, id],
    );
    await appendReleaseLog({
      gameKey,
      releaseId: id,
      version,
      action: 'douyin_audit_rejected',
      actor: 'douyin',
      source: 'douyin_callback',
      result: 'failed',
      detail: String(input.reason || '抖音审核未通过'),
    });
  }
  invalidateDouyinLiveCache(gameKey);
}

/**
 * 当微信第三方平台已授权并拉回实时 exp_version / audit_status 时，自动同步进 game_releases 台账，
 * 做到零手动登记即可直接展示体验版与审核中版本并触发发外网。
 */
async function reconcileWechatExpAndAuditWithLedger(
  gameKey: string,
  expVersion: string,
  expDesc: string,
  auditStatus: { audit_id: string; status: number; reason: string } | null,
): Promise<void> {
  if (!expVersion && !auditStatus) return;
  const pool = await getMysqlPool();
  const now = Date.now();
  if (expVersion) {
    const [existing] = await pool.query(
      `SELECT id, stage FROM game_releases WHERE game_key = ? AND platform = 'wechat' AND version = ? LIMIT 1`,
      [gameKey, expVersion],
    );
    const first = (existing as Array<Record<string, unknown>>)[0];
    if (!first) {
      await pool.query(
        `INSERT INTO game_releases (
           game_key, platform, version, description, stage, qa_status,
           uploaded_by, created_at, updated_at
         ) VALUES (?, 'wechat', ?, ?, 'trial_uploaded', 'pending', 'wechat_live', ?, ?)`,
        [gameKey, expVersion, expDesc.slice(0, 500), now, now],
      );
    } else if (expDesc) {
      await pool.query(
        `UPDATE game_releases SET description = IF(description = '', ?, description), updated_at = ? WHERE id = ?`,
        [expDesc.slice(0, 500), now, Number(first.id)],
      );
    }
  }
  if (auditStatus && auditStatus.audit_id) {
    const stageByAudit: Record<number, ReleaseStage> = {
      0: 'audit_approved',
      1: 'rejected',
      2: 'audit_submitted',
      3: 'trial_verified',
      4: 'audit_submitted',
    };
    const nextStage = stageByAudit[auditStatus.status];
    if (nextStage) {
      const [updRes] = await pool.query(
        `UPDATE game_releases
            SET stage = CASE WHEN stage = 'released' THEN stage ELSE ? END,
                wx_audit_id = ?,
                wx_audit_status = ?,
                wx_audit_reason = ?,
                updated_at = ?
          WHERE game_key = ? AND platform = 'wechat'
            AND (wx_audit_id = ? OR version = ?)
          ORDER BY updated_at DESC LIMIT 1`,
        [
          nextStage,
          auditStatus.audit_id,
          String(auditStatus.status),
          String(auditStatus.reason || '').slice(0, 500),
          now,
          gameKey,
          auditStatus.audit_id,
          expVersion || '',
        ],
      );
      const affected = Number((updRes as { affectedRows?: number })?.affectedRows || 0);
      if (affected === 0 && (auditStatus.status === 0 || auditStatus.status === 2 || auditStatus.status === 4)) {
        const [latestNonRel] = await pool.query(
          `SELECT id FROM game_releases
            WHERE game_key = ? AND platform = 'wechat' AND stage <> 'released'
            ORDER BY updated_at DESC LIMIT 1`,
          [gameKey],
        );
        const target = (latestNonRel as Array<Record<string, unknown>>)[0];
        if (target) {
          await pool.query(
            `UPDATE game_releases
                SET stage = ?, wx_audit_id = ?, wx_audit_status = ?, wx_audit_reason = ?, updated_at = ?
              WHERE id = ?`,
            [
              nextStage,
              auditStatus.audit_id,
              String(auditStatus.status),
              String(auditStatus.reason || '').slice(0, 500),
              now,
              Number(target.id),
            ],
          );
        } else {
          await pool.query(
            `INSERT INTO game_releases (
               game_key, platform, version, description, stage, qa_status,
               uploaded_by, wx_audit_id, wx_audit_status, wx_audit_reason, created_at, updated_at
             ) VALUES (?, 'wechat', ?, ?, ?, 'approved', 'wechat_live', ?, ?, ?, ?, ?)`,
            [
              gameKey,
              expVersion || `audit-${auditStatus.audit_id.slice(-6)}`,
              expDesc || '微信线上审核单自动同步',
              nextStage,
              auditStatus.audit_id,
              String(auditStatus.status),
              String(auditStatus.reason || '').slice(0, 500),
              now,
              now,
            ],
          );
        }
      }
    }
  }
}

interface TelemetryOnlineVersionInfo {
  version: string;
  lastTs: number;
  events: number;
}

const TELEMETRY_RELEASE_CACHE_TTL_MS = 60_000;
let telemetryReleaseCache: { fetchedAt: number; map: Map<string, TelemetryOnlineVersionInfo> } | null = null;

function isValidReleaseSemver(ver: string): boolean {
  const s = String(ver || '').trim().replace(/^v/i, '');
  if (!s || s === '0.0.0' || s === '0.1.0' || s === '1.0.0') return false;
  return /^\d+\.\d+(?:\.\d+)?$/.test(s);
}

/**
 * 信号 1：从真实微信正式版玩家埋点（params_json._env = 'release'）聚合各游戏当前真实外网版本号。
 * 60 秒内存缓存；用户点「刷新」(forceRefresh=true) 时立即实时查询。
 */
async function fetchTelemetryWechatReleaseVersions(
  forceRefresh = false,
): Promise<Map<string, TelemetryOnlineVersionInfo>> {
  const now = Date.now();
  if (!forceRefresh && telemetryReleaseCache && now - telemetryReleaseCache.fetchedAt < TELEMETRY_RELEASE_CACHE_TTL_MS) {
    return telemetryReleaseCache.map;
  }
  const map = new Map<string, TelemetryOnlineVersionInfo>();
  try {
    const pool = await getMysqlPool();
    const sinceTs = now - 14 * 24 * 3600 * 1000;
    const [rows] = await pool.query(
      `SELECT game_key, app_version, MAX(event_ts) AS last_ts, COUNT(*) AS evs
         FROM analytics_events
        WHERE event_ts >= ?
          AND JSON_UNQUOTE(JSON_EXTRACT(params_json, '$._env')) = 'release'
          AND LOWER(IFNULL(platform, '')) IN ('wechat', 'wx', 'weixin', 'minigame')
          AND IFNULL(app_version, '') NOT IN ('', '0.0.0', '0.1.0', '1.0.0')
        GROUP BY game_key, app_version`,
      [sinceTs],
    );
    for (const r of rows as Array<Record<string, unknown>>) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const ver = String(r.app_version || '').trim().replace(/^v/i, '');
      const lastTs = Number(r.last_ts || 0);
      const events = Number(r.evs || 0);
      if (!gk || !isValidReleaseSemver(ver) || events < 1) continue;
      const prev = map.get(gk);
      if (!prev || compareSemverStr(ver, prev.version) > 0) {
        map.set(gk, { version: ver, lastTs, events });
      }
    }
  } catch {
    // 若埋点表暂不可用，不影响主流程，退回已有缓存或空表
    if (telemetryReleaseCache) return telemetryReleaseCache.map;
  }
  telemetryReleaseCache = { fetchedAt: now, map };
  return map;
}

/**
 * 双信号自动检测微信实际外网版本并自动把已发布版本推进为 released：
 *   - 信号 1（真实正式版玩家上报 _env='release'）：只要真实玩家启动了新正式版，直接锁定精确外网版本号并自动推进台账；
 *   - 信号 2（微信官方 /wxa/getrevertcoderelease 历史回滚基准递增）：提审时记录 wx_baseline_app_version，
 *     只要微信发布后 history_versions[0].app_version 严格大于基准，0 玩家也能在刷新瞬间自动识别已发外网！
 */
async function autoDetectAndSyncWechatOnline(
  gameKey: string,
  wechatLive: WechatLiveVersionSnapshot,
  wxList: GameReleaseRecord[],
  telemetryMap: Map<string, TelemetryOnlineVersionInfo>,
  mpSnap?: WechatMpSessionSnapshot | null,
): Promise<boolean> {
  const pool = await getMysqlPool();
  const now = Date.now();
  let mutated = false;

  const mpAlive = Boolean(mpSnap?.session_alive);
  const protectedAuditVer = getLiveMpActiveAuditVersion(mpSnap);
  const telemetry = telemetryMap.get(gameKey) || null;
  const topHist = wechatLive.history_versions?.[0];
  const currentTopAppVer = Number(topHist?.app_version || 0);

  // 信号 1：真实微信正式版玩家上报版本 → 自动推进同版本或更低版本的未闭环台账为 released
  // 注意：当受托 MP 会话在线且实时抓取到正在审核/待发外网版本时，绝不让历史埋点覆盖实时 MP 真源（含同版本号复审或版本号回退如 1.3.6 -> 1.0.13）
  if (telemetry && isValidReleaseSemver(telemetry.version)) {
    for (const item of wxList) {
      if (protectedAuditVer && item.version === protectedAuditVer) continue;
      if (mpAlive && (item.stage === 'audit_submitted' || item.stage === 'audit_approved')) continue;
      if (
        item.stage !== 'released' &&
        item.stage !== 'rolled_back' &&
        compareSemverStr(telemetry.version, item.version) >= 0
      ) {
        const isExact = compareSemverStr(telemetry.version, item.version) === 0;
        if (!isExact) continue;
        await pool.query(
          `UPDATE game_releases
              SET stage = 'released',
                  qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                  wx_audit_status = 'released',
                  wx_app_version = COALESCE(wx_app_version, ?),
                  released_at = COALESCE(released_at, ?),
                  updated_at = ?
            WHERE id = ? AND stage <> 'released'`,
          [currentTopAppVer > 0 ? currentTopAppVer : null, telemetry.lastTs || now, now, item.id],
        );
        item.stage = 'released';
        item.wx_audit_status = 'released';
        item.released_at = item.released_at || telemetry.lastTs || now;
        item.updated_at = now;
        mutated = true;
        await appendReleaseLog({
          gameKey,
          releaseId: item.id,
          version: item.version,
          action: 'auto_sync_released',
          actor: '系统自动同步',
          source: 'system',
          result: 'ok',
          detail: `检测到微信正式版玩家已运行 v${telemetry.version}，自动更新 v${item.version} 为已发外网`,
        }).catch(() => {});
      }
    }
  }

  // 信号 2：微信官方回滚历史 app_version 基准递增（0 玩家也可瞬间感知已发外网）
  const activeSubmitted = wxList
    .filter((x) => (x.stage === 'audit_submitted' || x.stage === 'audit_approved') && x.version !== protectedAuditVer)
    .sort((a, b) => compareSemverStr(b.version, a.version) || b.updated_at - a.updated_at)[0];

  if (!mpAlive && activeSubmitted && currentTopAppVer > 0) {
    const baseline = Number(activeSubmitted.wx_baseline_app_version || 0);
    if (baseline > 0 && currentTopAppVer > baseline) {
      await pool.query(
        `UPDATE game_releases
            SET stage = 'released',
                qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
                wx_audit_status = 'released',
                wx_app_version = COALESCE(wx_app_version, ?),
                released_at = COALESCE(released_at, ?),
                updated_at = ?
          WHERE id = ? AND stage IN ('audit_submitted', 'audit_approved')`,
        [currentTopAppVer + 1, now, now, activeSubmitted.id],
      );
      activeSubmitted.stage = 'released';
      activeSubmitted.wx_audit_status = 'released';
      activeSubmitted.released_at = activeSubmitted.released_at || now;
      activeSubmitted.updated_at = now;
      mutated = true;
      await appendReleaseLog({
        gameKey,
        releaseId: activeSubmitted.id,
        version: activeSubmitted.version,
        action: 'auto_sync_released',
        actor: '系统自动同步',
        source: 'system',
        result: 'ok',
        detail: `微信线上版本已更新（回滚基准 #${baseline} → #${currentTopAppVer}），自动更新 v${activeSubmitted.version} 为已发外网`,
      }).catch(() => {});
    } else if (baseline === 0) {
      // 首次补录基准水位，供下次发外网自动识别
      await pool
        .query(`UPDATE game_releases SET wx_baseline_app_version = ? WHERE id = ? AND wx_baseline_app_version IS NULL`, [
          currentTopAppVer,
          activeSubmitted.id,
        ])
        .catch(() => {});
      activeSubmitted.wx_baseline_app_version = currentTopAppVer;
    }
  }

  // 合成最准确的外网正式版本号回填到 wechatLive.online_version（供小程序与经分 Web 直接展示）
  const latestReleasedRec = wxList
    .filter((x) => x.stage === 'released')
    .sort((a, b) => compareSemverStr(b.version, a.version) || b.updated_at - a.updated_at)[0];

  const candidates = [
    wechatLive.online_version,
    telemetry?.version || '',
    latestReleasedRec?.version || '',
  ].filter((v) => isValidReleaseSemver(v));

  if (candidates.length > 0) {
    candidates.sort((a, b) => compareSemverStr(b, a));
    const bestOnline = candidates[0];
    if (!wechatLive.online_version || compareSemverStr(bestOnline, wechatLive.online_version) > 0) {
      wechatLive.online_version = bestOnline;
      if (!wechatLive.online_commit_time) {
        wechatLive.online_commit_time =
          (telemetry && telemetry.version === bestOnline ? telemetry.lastTs : null) ||
          (latestReleasedRec && latestReleasedRec.version === bestOnline ? latestReleasedRec.released_at : null);
      }
    }
  }

  if (mutated && wechatLive.online_version) {
    await updateGameReleaseControl(gameKey, {
      latest_version: wechatLive.online_version,
      gray_percent: 0,
      channel: 'release',
      actor: '系统自动同步',
      source: 'system',
    }).catch(() => {});
  }

  return mutated;
}

/**
 * 自动将微信线上真实已发布版本与本地 game_releases 台账对账：
 * 若微信线上版本号已包含某条未闭环记录，则自动将其推进为 released，保证多端状态真实一致。
 */
async function reconcileWechatOnlineWithLedger(
  gameKey: string,
  onlineVersion: string,
  onlineCommitTime: number | null,
  historyAppVersion: number | null,
  protectedAuditVersion = '',
): Promise<void> {
  if (!onlineVersion) return;
  if (protectedAuditVersion && onlineVersion === protectedAuditVersion) return;
  const pool = await getMysqlPool();
  const now = Date.now();
  await pool.query(
    `UPDATE game_releases
        SET stage = 'released',
            qa_status = CASE WHEN qa_status = 'pending' THEN 'approved' ELSE qa_status END,
            wx_app_version = COALESCE(wx_app_version, ?),
            released_at = COALESCE(released_at, ?),
            updated_at = ?
      WHERE game_key = ?
        AND platform = 'wechat'
        AND version = ?
        AND stage IN ('trial_uploaded', 'trial_verified', 'audit_submitted', 'audit_approved', 'gray_releasing')`,
    [historyAppVersion, onlineCommitTime || now, now, gameKey, onlineVersion],
  );
}

function getLiveMpActiveAuditVersion(mpSnap: WechatMpSessionSnapshot | null | undefined): string {
  if (!mpSnap || !mpSnap.session_alive) return '';
  const lbl = mpSnap.audit_status_label || '';
  const isActive = /通过|待发布|待发外网|审核中|审中|驳回|不通过|拒绝/.test(lbl);
  return isActive ? String(mpSnap.audit_version || '').trim().replace(/^v/i, '') : '';
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx]);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * 将本机受托 Runner 采集的微信实时版本快照融合进 wechatLive：
 *   1) 全局 1 登免扫码通道（minigame-helper）同步的开发版/草稿列表，无需 MP 登录即可覆盖全部 16 款游戏；
 *   2) 独立 MP 会话在线时，纯后台 HTTP/无头抓取的线上/审核/草稿三态为最高权威真源。
 */
function hydrateWechatLiveWithMpSession(
  wechatLive: WechatLiveVersionSnapshot,
  mpSnap: WechatMpSessionSnapshot | null | undefined,
): void {
  if (!mpSnap) return;
  const now = Date.now();
  const freshMpAlive =
    mpSnap.session_alive || (mpSnap.last_alive_at != null && now - mpSnap.last_alive_at < 24 * 3600_000);
  const freshHelperExp = mpSnap.last_synced_at > 0 && now - mpSnap.last_synced_at < 24 * 3600_000;
  if (!freshMpAlive && !freshHelperExp) return;

  // 即使该游戏未扫独立 MP，只要全局 1 登免扫码通道 24h 内同步了开发版/草稿，也直接填充体验版信息
  if (mpSnap.exp_version && (mpSnap.session_alive || !wechatLive.exp_version)) {
    wechatLive.exp_version = mpSnap.exp_version;
    if (!wechatLive.exp_desc && Array.isArray(mpSnap.draft_versions) && mpSnap.draft_versions.length > 0) {
      const matchedDraft =
        mpSnap.draft_versions.find((d) => d.version === mpSnap.exp_version) || mpSnap.draft_versions[0];
      if (matchedDraft?.desc) wechatLive.exp_desc = matchedDraft.desc;
    }
  }
  if (!freshMpAlive) return;

  // 当实时 MP 会话在线时，微信公众平台直接抓取的线上/开发/审核三态为最高权威真源，优先覆盖本地台账或历史回退估算
  if (mpSnap.online_version && isValidReleaseSemver(mpSnap.online_version)) {
    if (mpSnap.session_alive || !wechatLive.online_version || compareSemverStr(mpSnap.online_version, wechatLive.online_version) > 0) {
      wechatLive.online_version = mpSnap.online_version;
    }
  }
  if (mpSnap.session_alive || !wechatLive.audit_status) {
    const lbl = mpSnap.audit_status_label || '';
    const isApproved = /通过|待发布|待发外网/.test(lbl);
    const isRejected = /驳回|不通过|拒绝/.test(lbl);
    const isInAudit = /审核中|审中/.test(lbl) && !isApproved && !isRejected;
    const auditVer = mpSnap.audit_version || '';
    const alreadySuperseded = Boolean(
      !mpSnap.session_alive &&
        auditVer &&
        wechatLive.online_version &&
        compareSemverStr(auditVer, wechatLive.online_version) <= 0,
    );
    if (!alreadySuperseded && (isApproved || isRejected || isInAudit)) {
      wechatLive.audit_status = {
        audit_id: 'mp_browser',
        status: isApproved ? 0 : isRejected ? 1 : 2,
        status_label: isApproved ? '过审待发外网' : isRejected ? '审核未通过' : '微信审核中',
        reason: isRejected ? mpSnap.audit_reject_reason || '' : '',
        audit_version: auditVer || undefined,
      };
    } else if (mpSnap.session_alive) {
      // 实时 MP 页面明确无在审/待发布版本时，清空第三方平台可能残留的历史旧 audit_status
      wechatLive.audit_status = null;
    }
  }
}

/**
 * 获取全部 14 款游戏的统一版本管理总览（并发实时拉取微信线上版本 + 灰度 + 体验人数 + 本地验收台账）。
 */
export async function getReleaseOverview(opts?: { refreshWechat?: boolean; refreshDouyin?: boolean }): Promise<{
  games: GameReleaseOverviewRow[];
  open_platform: ReturnType<typeof getOpenPlatformStatusSummary> extends Promise<infer U> ? U : never;
  douyin_open_platform: ReturnType<typeof getDouyinOpenPlatformStatusSummary> extends Promise<infer U> ? U : never;
  runner_status: ReturnType<typeof getRunnerStatusSummary> extends Promise<infer U> ? U : never;
  synced_at: number;
}> {
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();

  const [[releaseRows], [controlRows], openPlatform, douyinOpenPlatform, runnerStatus, telemetryReleaseMap, mpSessionMap] =
    await Promise.all([
      pool.query(`SELECT * FROM game_releases ORDER BY updated_at DESC`),
      pool.query(`SELECT * FROM game_release_controls`),
      getOpenPlatformStatusSummary(),
      getDouyinOpenPlatformStatusSummary(),
      getRunnerStatusSummary(),
      fetchTelemetryWechatReleaseVersions(Boolean(opts?.refreshWechat)),
      listWechatMpSessionSnapshots().catch(() => new Map<string, WechatMpSessionSnapshot>()),
    ]);

  const releasesByGame = new Map<string, GameReleaseRecord[]>();
  for (const r of releaseRows as Array<Record<string, unknown>>) {
    const rec = mapReleaseRow(r);
    const list = releasesByGame.get(rec.game_key) || [];
    list.push(rec);
    releasesByGame.set(rec.game_key, list);
  }

  const controlByGame = new Map<string, GameReleaseControlRecord>();
  for (const r of controlRows as Array<Record<string, unknown>>) {
    const ctrl = mapControlRow(r);
    controlByGame.set(ctrl.game_key, ctrl);
  }

  const games = await mapWithConcurrency(ALL_GAMES, 5, async (g) => {
    const allList = releasesByGame.get(g.gameKey) || [];
    const wxList = allList.filter((x) => normalizeReleasePlatform(x.platform) === 'wechat');
    const dyList = allList.filter((x) => normalizeReleasePlatform(x.platform) === 'douyin');
    dyList.sort((a, b) => {
      const cmp = compareSemverStr(b.version, a.version);
      return cmp !== 0 ? cmp : b.updated_at - a.updated_at;
    });
    const latestDy = dyList[0] || null;

    const [wechatLive, douyinLive] = await Promise.all([
      fetchWechatLiveVersionSnapshot(g.gameKey, {
        forceRefresh: opts?.refreshWechat,
      }),
      fetchDouyinLiveVersionSnapshot(g.gameKey, {
        forceRefresh: opts?.refreshDouyin || opts?.refreshWechat,
        latestReported: latestDy,
      }),
    ]);

    const mpSnap = mpSessionMap.get(g.gameKey) || null;
    const protectedAuditVer = getLiveMpActiveAuditVersion(mpSnap);

    if (wechatLive.online_version) {
      const topHist = wechatLive.history_versions[0];
      await reconcileWechatOnlineWithLedger(
        g.gameKey,
        wechatLive.online_version,
        wechatLive.online_commit_time,
        topHist?.app_version ?? null,
        protectedAuditVer,
      ).catch(() => {});
    }
    if (!mpSnap?.session_alive && (wechatLive.exp_version || wechatLive.audit_status)) {
      await reconcileWechatExpAndAuditWithLedger(
        g.gameKey,
        wechatLive.exp_version,
        wechatLive.exp_desc,
        wechatLive.audit_status,
      ).catch(() => {});
    }

    await autoDetectAndSyncWechatOnline(g.gameKey, wechatLive, wxList, telemetryReleaseMap, mpSnap).catch(() => {});

    hydrateWechatLiveWithMpSession(wechatLive, mpSnap);

    for (const item of wxList) {
      if (
        wechatLive.online_version &&
        item.version === wechatLive.online_version &&
        item.version !== protectedAuditVer &&
        item.stage !== 'released' &&
        item.stage !== 'rolled_back'
      ) {
        item.stage = 'released';
        if (item.qa_status === 'pending') item.qa_status = 'approved';
      }
    }
    wxList.sort((a, b) => {
      const cmp = compareSemverStr(b.version, a.version);
      return cmp !== 0 ? cmp : b.updated_at - a.updated_at;
    });

    const control = controlByGame.get(g.gameKey) || defaultControlRecord(g.gameKey);
    const pendingQaCount = wxList.filter((x) => x.stage === 'trial_uploaded').length;
    const readyToReleaseCount = wxList.filter(
      (x) => x.stage === 'trial_verified' || x.stage === 'audit_approved' || x.stage === 'gray_releasing',
    ).length;
    const dyPendingQaCount = dyList.filter((x) => x.stage === 'trial_uploaded').length;
    const dyReadyToReleaseCount = dyList.filter(
      (x) => x.stage === 'trial_verified' || x.stage === 'audit_approved' || x.stage === 'gray_releasing',
    ).length;

    const pickActiveAuditRelease = (
      list: GameReleaseRecord[],
      liveOnlineVersion: string,
      authoritativeAuditVersion = '',
    ): GameReleaseRecord | null => {
      // 当微信公众平台实时会话已明确抓取到当前在审/过审待发外网版本号时，直接精确匹配（支持同版本复审如 2.31.8 与版本号回退如 1.3.6 -> 1.0.13）
      if (authoritativeAuditVersion) {
        const exact = list.find(
          (x) =>
            x.version === authoritativeAuditVersion &&
            (x.stage === 'audit_approved' || x.stage === 'gray_releasing' || x.stage === 'audit_submitted'),
        );
        if (exact) return exact;
      }

      const releasedVersions = list
        .filter((x) => x.stage === 'released')
        .map((x) => x.version);
      if (liveOnlineVersion) releasedVersions.push(liveOnlineVersion);
      releasedVersions.sort((a, b) => compareSemverStr(b, a));
      const maxOnlineVer = releasedVersions[0] || '';

      const isActiveCandidate = (x: GameReleaseRecord): boolean => {
        if (x.stage !== 'audit_approved' && x.stage !== 'gray_releasing' && x.stage !== 'audit_submitted') {
          return false;
        }
        if (maxOnlineVer && compareSemverStr(x.version, maxOnlineVer) <= 0) {
          return false;
        }
        return true;
      };

      const candidates = list.filter(isActiveCandidate);
      if (!candidates.length) return null;
      const stagePriority = (s: ReleaseStage): number => {
        if (s === 'audit_approved' || s === 'gray_releasing') return 0;
        if (s === 'audit_submitted') return 1;
        return 2;
      };
      candidates.sort((a, b) => {
        const pa = stagePriority(a.stage);
        const pb = stagePriority(b.stage);
        if (pa !== pb) return pa - pb;
        const verCmp = compareSemverStr(b.version, a.version);
        return verCmp !== 0 ? verCmp : b.updated_at - a.updated_at;
      });
      return candidates[0] || null;
    };

    const activeWxAudit = pickActiveAuditRelease(wxList, wechatLive.online_version || '', protectedAuditVer);
    const activeDyAudit = pickActiveAuditRelease(dyList, douyinLive.online_version || '');

    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      wechat_app_id: g.wechatAppId || wechatLive.app_id || '',
      douyin_app_id: g.douyinAppId || douyinLive.app_id || '',
      workspace_dir: g.workspaceDir || '',
      wechat_live: wechatLive,
      douyin_live: douyinLive,
      wx_mp_session: mpSnap,
      latest_release: wxList[0] || null,
      latest_douyin_release: latestDy,
      active_audit_release: activeWxAudit,
      active_douyin_audit_release: activeDyAudit,
      control,
      pending_qa_count: pendingQaCount,
      ready_to_release_count: readyToReleaseCount,
      douyin_pending_qa_count: dyPendingQaCount,
      douyin_ready_to_release_count: dyReadyToReleaseCount,
    };
  });

  return {
    games,
    open_platform: openPlatform,
    douyin_open_platform: douyinOpenPlatform,
    runner_status: runnerStatus,
    synced_at: Date.now(),
  };
}

/**
 * 获取单款游戏的完整版本工作台数据（支持 platform=wechat|douyin，兼容默认微信）。
 */
export async function getGameReleaseDetail(
  gameKeyInput: string,
  opts?: { platform?: string; refreshWechat?: boolean; refreshDouyin?: boolean },
): Promise<GameReleaseDetailPayload> {
  const gameKey = resolveCanonicalGameKey(gameKeyInput);
  const platform = normalizeReleasePlatform(opts?.platform);
  const desc = getGameDescriptor(gameKey);
  if (!desc) {
    throw new Error(`未找到游戏: ${gameKeyInput}`);
  }
  await ensureGameReleaseTables();
  const pool = await getMysqlPool();

  const [[relRows], [logRows], control, openPlatform, douyinOpenPlatform, runnerStatus, activeJobs, mpSnap] = await Promise.all([
    pool.query(`SELECT * FROM game_releases WHERE game_key = ? ORDER BY updated_at DESC LIMIT 80`, [gameKey]),
    pool.query(`SELECT * FROM game_release_logs WHERE game_key = ? ORDER BY created_at DESC LIMIT 60`, [gameKey]),
    getGameReleaseControl(gameKey),
    getOpenPlatformStatusSummary(),
    getDouyinOpenPlatformStatusSummary(),
    getRunnerStatusSummary(),
    listAutomationJobsForGame(gameKey, platform, 8),
    getWechatMpSessionSnapshot(gameKey).catch(() => null),
  ]);

  const allReleases = (relRows as Array<Record<string, unknown>>).map(mapReleaseRow);
  const dyAll = allReleases.filter((x) => normalizeReleasePlatform(x.platform) === 'douyin');
  dyAll.sort((a, b) => {
    const cmp = compareSemverStr(b.version, a.version);
    return cmp !== 0 ? cmp : b.updated_at - a.updated_at;
  });

  const [wechatLive, douyinLive, telemetryReleaseMap] = await Promise.all([
    fetchWechatLiveVersionSnapshot(gameKey, { forceRefresh: opts?.refreshWechat }),
    fetchDouyinLiveVersionSnapshot(gameKey, {
      forceRefresh: opts?.refreshDouyin || (platform === 'douyin' && opts?.refreshWechat),
      latestReported: dyAll[0] || null,
    }),
    fetchTelemetryWechatReleaseVersions(Boolean(opts?.refreshWechat)),
  ]);

  const protectedAuditVer = getLiveMpActiveAuditVersion(mpSnap);
  let ledgerMutated = false;
  if (wechatLive.online_version) {
    await reconcileWechatOnlineWithLedger(
      gameKey,
      wechatLive.online_version,
      wechatLive.online_commit_time,
      wechatLive.history_versions[0]?.app_version ?? null,
      protectedAuditVer,
    ).catch(() => {});
    ledgerMutated = true;
  }
  if (!mpSnap?.session_alive && (wechatLive.exp_version || wechatLive.audit_status)) {
    await reconcileWechatExpAndAuditWithLedger(
      gameKey,
      wechatLive.exp_version,
      wechatLive.exp_desc,
      wechatLive.audit_status,
    ).catch(() => {});
    ledgerMutated = true;
  }
  const wxAll = allReleases.filter((x) => normalizeReleasePlatform(x.platform) === 'wechat');
  const autoDetected = await autoDetectAndSyncWechatOnline(
    gameKey,
    wechatLive,
    wxAll,
    telemetryReleaseMap,
    mpSnap,
  ).catch(() => false);
  if (autoDetected) {
    ledgerMutated = true;
  }
  hydrateWechatLiveWithMpSession(wechatLive, mpSnap);

  let finalAllReleases = allReleases;
  if (ledgerMutated && platform === 'wechat') {
    const [freshRows] = await pool.query(
      `SELECT * FROM game_releases WHERE game_key = ? ORDER BY updated_at DESC LIMIT 80`,
      [gameKey],
    );
    finalAllReleases = (freshRows as Array<Record<string, unknown>>).map(mapReleaseRow);
  }

  const releases = finalAllReleases
    .filter((x) => normalizeReleasePlatform(x.platform) === platform)
    .sort((a, b) => {
      const cmp = compareSemverStr(b.version, a.version);
      return cmp !== 0 ? cmp : b.updated_at - a.updated_at;
    });

  return {
    ok: true,
    platform,
    game: {
      game_key: desc.gameKey,
      display_name: desc.displayName,
      wechat_app_id: desc.wechatAppId || wechatLive.app_id || '',
      douyin_app_id: desc.douyinAppId || douyinLive.app_id || '',
      workspace_dir: desc.workspaceDir || '',
    },
    wechat_live: wechatLive,
    douyin_live: douyinLive,
    wx_mp_session: mpSnap,
    control,
    releases,
    logs: (logRows as Array<Record<string, unknown>>).map(mapLogRow),
    open_platform: openPlatform,
    douyin_open_platform: douyinOpenPlatform,
    runner_status: runnerStatus,
    active_jobs: activeJobs,
  };
}
