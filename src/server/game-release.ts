/**
 * 统一小游戏版本管理核心服务（Release Center v1）：
 * - 全 14 款游戏体验版上报、体验验收（通过/打回）、提审、全量发外网、灰度放量、紧急回滚与审计日志；
 * - 微信版本快照仅作展示，发布动作经受托执行器排队、核验；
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
  type WechatMpSessionSnapshot,
} from '../shared/game-release';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool } from './db';
import { wechatCapabilities } from './wechat-capabilities';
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
  ensureWechatOpenTables,
  fetchWechatLiveVersionSnapshot,
  getOpenPlatformStatusSummary,
  invalidateWechatLiveCache,
} from './wechat-open-platform';
import {
  assertWechatBuild,
  assertWechatSubmission,
  freshWechatSession,
  hasWechatQa,
  isWechatLiveApprovedTarget,
  isWechatPublishable,
  isWechatReportRetry,
  normalizeWechatVersion,
  validateWechatBuildId,
  wechatLiveForDisplay,
  type WechatBuild,
} from './wechat-release-policy';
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
      ['build_id', "VARCHAR(128) NOT NULL DEFAULT ''"],
      ['wx_build_conflict', 'TINYINT UNSIGNED NOT NULL DEFAULT 0'],
    ];
    for (const [col, def] of extraCols) {
      const [cols] = await pool.query(
        `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'game_releases' AND COLUMN_NAME = ?`,
        [col],
      );
      if ((cols as unknown[]).length === 0) {
        try {
          await pool.query(`ALTER TABLE game_releases ADD COLUMN ${col} ${def}`);
        } catch (err) {
          if ((err as { code?: string }).code !== 'ER_DUP_FIELDNAME') throw err;
        }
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

function mapReleaseRow(row: Record<string, unknown>): WechatBuild {
  return {
    id: Number(row.id),
    ...(row.platform === 'wechat' ? {
      build_id: String(row.build_id || `legacy:${row.id}`),
      wx_build_conflict: Boolean(Number(row.wx_build_conflict)),
    } : {}),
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

export async function getReleaseById(id: number): Promise<WechatBuild | null> {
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
  build_id?: string;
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
  if (platform === 'wechat' && normalizeWechatVersion(version) !== version) throw new Error('微信版本号须为数字版本号，如 1.0.8');
  let buildId = platform === 'wechat' ? validateWechatBuildId(input.build_id) : '';
  const desc = String(input.description || '').trim().slice(0, 500);
  const pkgKb = Math.max(0, Math.round(Number(input.package_size_kb || 0)));
  const cdnUrl = String(input.cdn_data_url || '').trim().slice(0, 500);
  const gitCommit = String(input.git_commit || '').trim().slice(0, 64);
  if (platform === 'wechat' && !buildId && /^[0-9a-f]{7,64}$/i.test(gitCommit) && pkgKb > 0
      && /(?:^|\/)[0-9a-f]{32,64}(?:\.|$)/i.test(cdnUrl)) {
    buildId = `artifact:${crypto.createHash('sha256').update(JSON.stringify([gitCommit, cdnUrl, pkgKb])).digest('hex')}`;
  }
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
  const lookup = async () => {
    const [rows] = await pool.query(
      `SELECT * FROM game_releases WHERE game_key = ? AND platform = ? AND version = ? LIMIT 1`,
      [gameKey, platform, version],
    );
    return (rows as Array<Record<string, unknown>>)[0];
  };

  const handleDuplicateWechatReport = async (existing: Record<string, unknown>) => {
    const previous = mapReleaseRow(existing);
    if (isWechatReportRetry(previous, {
      build_id: existing.build_id ? buildId : input.build_id, git_commit: gitCommit, cdn_data_url: cdnUrl, package_size_kb: pkgKb,
    })) {
      return { record: previous, created: false };
    }
    // 实际上传可能已发生。保留原构建和验收证据，但隔离有歧义的版本，禁止沿用旧验收。
    await pool.query(`UPDATE game_releases SET wx_build_conflict = 1 WHERE id = ? AND platform = 'wechat'`, [previous.id]);
    await appendReleaseLog({
      gameKey, releaseId: previous.id, version, actor: uploadedBy, source: input.source || 'cli',
      action: 'wechat_build_conflict', result: 'failed', detail: '同号上报无法确认为同一构建，原记录已锁定，请递增版本号重新验收',
    });
    throw new Error(`微信 v${version} 已登记，无法复用验收，请递增版本号重新上传`);
  };
  const existing = await lookup();
  let record: GameReleaseRecord;
  let created = false;
  if (existing && platform === 'wechat') return handleDuplicateWechatReport(existing);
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
    const inserted = await pool.query(
      `INSERT INTO game_releases (
         game_key, platform, version, description, stage, qa_status,
         package_size_kb, cdn_data_url, git_commit, uploaded_by,
         qr_data_url, qr_short_url, qr_expire_at, test_channel, created_at, updated_at, build_id
       ) VALUES (?, ?, ?, ?, 'trial_uploaded', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        platform === 'wechat' ? buildId || crypto.randomUUID() : '',
      ],
    ).catch((error: unknown) => {
      // 两次上报同时通过 lookup 时，唯一键竞争的输家也必须走构建冲突检查。
      if (platform === 'wechat' && (error as { code?: string })?.code === 'ER_DUP_ENTRY') return null;
      throw error;
    });
    if (!inserted) {
      const concurrent = await lookup();
      if (!concurrent) throw new Error('微信同号并发上报冲突，请核对版本记录');
      return handleDuplicateWechatReport(concurrent);
    }
    const id = Number((inserted[0] as mysql.ResultSetHeader).insertId);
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
    build_id?: string;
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
  const wechat = normalizeReleasePlatform(rec.platform) === 'wechat';
  if (wechat) {
    assertWechatBuild(rec, input.build_id);
    if (!reviewer || (rec.stage !== 'trial_uploaded' && rec.stage !== 'trial_verified')) {
      throw new Error('微信仅允许验收待验收或已验收的体验版，请核实审核状态和验收人');
    }
  }
  const [qaResult] = await pool.query(
    `UPDATE game_releases
        SET stage = ?, qa_status = ?, qa_reviewer = ?, qa_notes = ?, qa_checked_at = ?, updated_at = ?
      WHERE id = ?${wechat ? " AND platform = 'wechat' AND stage = ? AND updated_at = ? AND wx_build_conflict = 0" : ''}`,
    [nextStage, nextQa, reviewer, notes, now, now, releaseId, ...(wechat ? [rec.stage, rec.updated_at] : [])],
  );
  if (wechat && (qaResult as mysql.ResultSetHeader).affectedRows !== 1) throw new Error('微信构建状态已变更，请刷新后重新验收');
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
    detail: notes || (input.decision === 'approved' ? (wechat ? '微信体验验收通过，可提审' : '体验服实机验收通过，准许提审/发外网') : '体验服打回修复'),
  });

  return {
    ok: true,
    executed_via: 'runtime_control',
    release: updated,
    control,
    message:
      input.decision === 'approved'
        ? (wechat ? `微信 v${rec.version} 体验验收通过，可提审；发布仍需微信过审` : `v${rec.version} 体验验收通过，已开放提审与发外网操作`)
        : `v${rec.version} 已打回修复`,
  };
}

const WECHAT_CONSOLE = 'https://mp.weixin.qq.com/';

async function recordWechatClaim(
  rec: GameReleaseRecord,
  claim: string,
  actor: string,
  source?: ReleaseActionSource,
  note?: string,
): Promise<ReleaseActionResult> {
  const message = `微信 v${rec.version} 人工登记「${claim}」待复核；未执行微信操作，未修改版本状态或运行时配置。`;
  await appendReleaseLog({
    gameKey: rec.game_key, releaseId: rec.id, version: rec.version, action: 'wechat_manual_pending',
    actor, source: source || 'web', result: 'guided', detail: `${message}${note ? ` 备注：${note}` : ''}`,
  });
  return { ok: true, executed_via: 'guided_only', release: rec, mp_url: WECHAT_CONSOLE, message };
}

const WECHAT_ACTIONS = {
  submit_audit: '提审', undo_audit: '撤回审核', publish_full: '全量发布', publish_gray: '灰度发布', rollback: '版本回退',
};

async function queueWechatAction(input: {
  gameKey: string;
  actor: string;
  source?: ReleaseActionSource;
} & (
  | { action: 'rollback'; target_version: string; reason: string }
  | { action: 'submit_audit'; rec: WechatBuild; description: string; auto_approve_qa?: boolean }
  | { action: 'undo_audit'; rec: WechatBuild }
  | { action: 'publish_full' | 'publish_gray'; rec: WechatBuild; gray_percent: number; auto_approve_qa?: boolean }
)): Promise<ReleaseActionResult> {
  const { gameKey, actor, action, source = 'web' } = input;
  const rec = action === 'rollback' ? undefined : input.rec;
  const appId = getGameDescriptor(gameKey)?.wechatAppId;
  const version = action === 'rollback' ? input.target_version : input.rec.version;
  const label = WECHAT_ACTIONS[action];
  if (!appId || !(await isRunnerOnlineForPlatform('wechat'))) {
    const message = `未执行微信${label}：${appId ? '执行器离线' : '缺少小游戏 AppID'}。请前往微信公众平台「版本管理」核对目标并手动操作。`;
    await appendReleaseLog({
      gameKey, releaseId: rec?.id, version, actor, source, action: `${action}_blocked`, result: 'failed', detail: message,
    });
    return {
      ok: false, executed_via: 'guided_only', release: rec, mp_url: WECHAT_CONSOLE, message,
      wx_errmsg: appId ? 'runner_offline' : 'missing_app_id',
    };
  }
  const session = rec ? freshWechatSession(await getWechatMpSessionSnapshot(gameKey), gameKey, Date.now()) : null;
  let reconcilePublish = false;
  if (action === 'submit_audit') {
    const pool = await getMysqlPool();
    const [rows] = await pool.query(`SELECT version FROM game_releases WHERE game_key = ? AND platform = 'wechat'`, [gameKey]);
    const versions = (rows as { version: string }[]).map(row => row.version);
    assertWechatSubmission(input.rec, versions, session, input.auto_approve_qa);
  } else if (action === 'undo_audit') {
    if (!session || normalizeWechatVersion(session.audit_version) !== version || !/^(微信审核中|审核中|审中)$/.test(session.audit_status_label)) {
      throw new Error('无法确认微信当前在审版本与撤回目标一致，请刷新后复核');
    }
  } else if (action !== 'rollback' && !isWechatPublishable(input.rec, session)) {
    if (input.auto_approve_qa === true && isWechatLiveApprovedTarget(input.rec, session)) {
      reconcilePublish = true;
    } else {
      throw new Error(`微信 v${version} 尚未明确验收或不是当前唯一过审目标，请刷新微信公众平台审核状态后复核`);
    }
  }
  const approveQa = action === 'submit_audit' && input.auto_approve_qa === true && !hasWechatQa(input.rec);
  if (rec && approveQa) {
    await reviewTrialRelease(rec.id, {
      decision: 'approved', reviewer: actor, source, build_id: rec.build_id, notes: '提审时明确确认体验验收通过',
    });
  }
  if (rec && reconcilePublish) {
    const pool = await getMysqlPool();
    const now = Date.now();
    const needsQa = !hasWechatQa(rec);
    const [upd] = needsQa
      ? await pool.query(
          `UPDATE game_releases
              SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '',
                  qa_status = 'approved', qa_reviewer = ?, qa_notes = ?, qa_checked_at = ?, updated_at = ?
            WHERE id = ? AND platform = 'wechat' AND stage = ? AND updated_at = ? AND wx_build_conflict = 0`,
          [actor, '发布前明确确认体验验收通过', now, now, rec.id, rec.stage, rec.updated_at],
        )
      : await pool.query(
          `UPDATE game_releases
              SET stage = 'audit_approved', wx_audit_status = 'approved', wx_audit_reason = '', updated_at = ?
            WHERE id = ? AND platform = 'wechat' AND stage = ? AND updated_at = ? AND wx_build_conflict = 0`,
          [now, rec.id, rec.stage, rec.updated_at],
        );
    if ((upd as mysql.ResultSetHeader).affectedRows !== 1) {
      throw new Error('微信版本状态已变更，请刷新后重新操作');
    }
    await appendReleaseLog({
      gameKey: rec.game_key,
      releaseId: rec.id,
      version: rec.version,
      action: 'mp_reconcile_audit_approved',
      actor,
      source,
      result: 'ok',
      detail: needsQa
        ? `发布前核实微信公众平台过审状态（v${rec.version}）并记录本人体验验收通过`
        : `发布前核实微信公众平台过审状态（v${rec.version}）并补录待发台账`,
    });
  }
  const current = rec ? await getReleaseById(rec.id) : null;
  if (rec) {
    if (!current) throw new Error('微信版本已变更，请刷新后重新操作');
    assertWechatBuild(current, rec.build_id);
    if (current.version !== version || current.game_key !== gameKey
      || (approveQa
        ? current.stage !== 'trial_verified'
        : reconcilePublish
          ? !isWechatPublishable(current, session)
          : current.stage !== rec.stage || current.updated_at !== rec.updated_at)
      || (action !== 'undo_audit' && !hasWechatQa(current))) {
      throw new Error('微信验收或审核状态已变更，请刷新后重新操作');
    }
  }
  const jobOptions = {
    build_id: current?.build_id, auto_publish: false,
    ...(action === 'rollback' ? { target_version: version, reason: input.reason } : {}),
    ...(action === 'publish_gray' || action === 'publish_full' ? { gray_percent: input.gray_percent } : {}),
  };
  const job = await enqueueReleaseAutomationJob({
    game_key: gameKey, platform: 'wechat', app_id: appId, release_id: current?.id, version,
    description: action === 'submit_audit' ? input.description : current?.description,
    action, options: jobOptions, actor, source,
  });
  return {
    ok: true, executed_via: 'runner_queued', release: current || undefined, job, mp_url: WECHAT_CONSOLE,
    message: `微信 v${version} ${label}任务已排队，尚未执行，请等待微信后台核验结果。`,
  };
}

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
    build_id?: string;
  },
): Promise<ReleaseActionResult> {
  const rec = await getReleaseById(releaseId);
  if (!rec) throw new Error(`未找到版本记录 #${releaseId}`);
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const now = Date.now();
  const pool = await getMysqlPool();
  const desc = String(input.version_desc || rec.description || `v${rec.version} 版本迭代更新`).trim().slice(0, 120);
  if (normalizeReleasePlatform(rec.platform) === 'wechat') {
    assertWechatBuild(rec, input.build_id);
    return queueWechatAction({
      gameKey: rec.game_key, action: 'submit_audit', actor, source: input.source, rec,
      description: desc, auto_approve_qa: input.auto_approve_qa,
    });
  }

  // 仅抖音沿用原验收逻辑；微信不读取 skip_qa_check。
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

  if (normalizeReleasePlatform(rec.platform) === 'douyin') {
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
  throw new Error('不支持的提审平台');
}

export async function undoReleaseAudit(
  releaseId: number,
  input: { actor?: string; source?: ReleaseActionSource; confirm_wx_recalled?: boolean; build_id?: string },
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

  if (input.confirm_wx_recalled === true) {
    return recordWechatClaim(rec, '已撤回审核', actor, input.source);
  }
  if (input.confirm_wx_recalled !== undefined && input.confirm_wx_recalled !== false) {
    throw new Error('微信撤回标记必须为布尔值');
  }
  assertWechatBuild(rec, input.build_id);
  if (rec.stage !== 'audit_submitted') throw new Error('仅可撤回微信审核中的版本');
  return queueWechatAction({ gameKey: rec.game_key, action: 'undo_audit', actor, source: input.source, rec });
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
  if (normalizeReleasePlatform(rec.platform) === 'wechat') {
    return recordWechatClaim(rec, labelMap[stage], actor, input.source, input.note);
  }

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
 * 微信人工登记仅留待复核记录；真实发布仅对当前过审构建排队。
 */
export async function publishReleaseToExternal(
  releaseId: number,
  input: {
    mode: 'full' | 'gray';
    confirm_publish?: boolean;
    auto_approve_qa?: boolean;
    build_id?: string;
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
  const actor = String(input.actor || '管理员').trim().slice(0, 64);
  const platform = normalizeReleasePlatform(rec.platform);
  const mode = input.mode === 'gray' ? 'gray' : 'full';
  const grayPercent = mode === 'gray' ? Math.max(1, Math.min(99, Math.round(Number(input.gray_percent || 10)))) : 0;
  const now = Date.now();
  const pool = await getMysqlPool();
  const syncControl = input.sync_runtime_control !== false;
  let updatedControl: GameReleaseControlRecord | undefined;

  if (platform === 'douyin') {
    if (rec.qa_status !== 'approved' && rec.stage !== 'audit_approved' && rec.stage !== 'gray_releasing') {
      throw new Error(`v${rec.version} 尚未通过体验验收，请先完成体验验收后再发外网`);
    }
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

  if (input.confirm_wx_released === true) return recordWechatClaim(rec, '已发外网', actor, input.source);
  if (input.confirm_wx_released !== undefined && input.confirm_wx_released !== false) {
    throw new Error('微信发布标记必须为布尔值');
  }
  assertWechatBuild(rec, input.build_id);
  if (input.confirm_publish !== true) throw new Error('需要本人确认微信发布，请在新版管理端重新核对');
  if (mode === 'gray' && input.gray_percent !== undefined && input.gray_percent !== grayPercent) {
    throw new Error('微信灰度比例必须为 1–99 的整数');
  }
  return queueWechatAction({
    gameKey: rec.game_key, action: mode === 'gray' ? 'publish_gray' : 'publish_full', actor, source: input.source, rec,
    gray_percent: grayPercent, auto_approve_qa: input.auto_approve_qa === true,
  });
}

/**
 * 微信回退需要明确版本，历史 app_version 不能替代目标版本号。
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

  const target = normalizeWechatVersion(input.target_version || '');
  if (!target) {
    return {
      ok: false, executed_via: 'guided_only', mp_url: WECHAT_CONSOLE,
      message: '未执行微信版本回退：缺少唯一目标版本号，请前往微信公众平台「版本管理」核对并手动操作。',
    };
  }
  return queueWechatAction({ gameKey, action: 'rollback', actor, source: input.source, target_version: target, reason });
}

/**
 * 回调没有版本号或审核单号，不能拿最近一条在审记录猜测目标。
 */
export async function applyWechatAuditCallbackEvent(input: {
  gameKey: string;
  event: string;
  reason?: string;
}): Promise<void> {
  const gameKey = resolveCanonicalGameKey(input.gameKey);
  if (!gameKey) return;
  if (!['weapp_audit_success', 'weapp_audit_fail'].includes(input.event)) return;
  await appendReleaseLog({
    gameKey, action: 'wechat_callback_pending', actor: 'wechat', source: 'wechat_callback', result: 'guided',
    detail: `微信回调缺少唯一审核目标，待复核：${input.event} ${input.reason || ''}`,
  });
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

  const [[releaseRows], [controlRows], openPlatform, douyinOpenPlatform, runnerStatus, mpSessionMap] =
    await Promise.all([
      pool.query(`SELECT * FROM game_releases ORDER BY updated_at DESC`),
      pool.query(`SELECT * FROM game_release_controls`),
      getOpenPlatformStatusSummary(),
      getDouyinOpenPlatformStatusSummary(),
      getRunnerStatusSummary(),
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

    const [wechatBase, douyinLive] = await Promise.all([
      fetchWechatLiveVersionSnapshot(g.gameKey, {
        forceRefresh: opts?.refreshWechat,
      }),
      fetchDouyinLiveVersionSnapshot(g.gameKey, {
        forceRefresh: opts?.refreshDouyin || opts?.refreshWechat,
        latestReported: latestDy,
      }),
    ]);

    const mpSnap = mpSessionMap.get(g.gameKey) || null;
    const session = freshWechatSession(mpSnap, g.gameKey, Date.now());
    const wechatLive = wechatLiveForDisplay(wechatBase, session, mpSnap);
    wxList.sort((a, b) => {
      const cmp = compareSemverStr(b.version, a.version);
      return cmp !== 0 ? cmp : b.updated_at - a.updated_at;
    });

    const control = controlByGame.get(g.gameKey) || defaultControlRecord(g.gameKey);
    const pendingQaCount = wxList.filter((x) => x.stage === 'trial_uploaded').length;
    const liveAuditVer = wechatLive.audit_status?.audit_version || '';
    const liveAuditSt = wechatLive.audit_status?.status;
    const activeWxAudit = session
      ? (wxList.find(x => x.version === liveAuditVer
          && ((liveAuditSt === 2 && x.stage === 'audit_submitted')
            || (liveAuditSt === 0 && x.stage === 'audit_approved')))
        || (liveAuditSt === 0 && liveAuditVer
          ? wxList.find(x => x.version === liveAuditVer && isWechatLiveApprovedTarget(x, session)) || null
          : liveAuditSt === 2 && liveAuditVer
            ? wxList.find(x => x.version === liveAuditVer && !x.wx_build_conflict && x.stage !== 'released' && x.stage !== 'rejected') || null
            : null))
      : wxList.find(x => x.stage === 'audit_submitted' || x.stage === 'audit_approved') || null;
    const readyToReleaseCount = activeWxAudit
      && (isWechatPublishable(activeWxAudit, session) || isWechatLiveApprovedTarget(activeWxAudit, session))
      ? 1 : 0;
    const dyPendingQaCount = dyList.filter((x) => x.stage === 'trial_uploaded').length;
    const dyReadyToReleaseCount = dyList.filter(
      (x) => x.stage === 'trial_verified' || x.stage === 'audit_approved' || x.stage === 'gray_releasing',
    ).length;

    const pickActiveDouyinAuditRelease = (
      list: GameReleaseRecord[],
      liveOnlineVersion: string,
    ): GameReleaseRecord | null => {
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

    const activeDyAudit = pickActiveDouyinAuditRelease(dyList, douyinLive.online_version || '');

    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      wechat_app_id: g.wechatAppId || wechatLive.app_id || '',
      douyin_app_id: g.douyinAppId || douyinLive.app_id || '',
      workspace_dir: g.workspaceDir || '',
      wechat_live: wechatLive,
      wx_capabilities: wechatCapabilities(g, runnerStatus, mpSnap),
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

  const [wechatBase, douyinLive] = await Promise.all([
    fetchWechatLiveVersionSnapshot(gameKey, { forceRefresh: opts?.refreshWechat }),
    fetchDouyinLiveVersionSnapshot(gameKey, {
      forceRefresh: opts?.refreshDouyin || (platform === 'douyin' && opts?.refreshWechat),
      latestReported: dyAll[0] || null,
    }),
  ]);

  const wechatLive = wechatLiveForDisplay(wechatBase, freshWechatSession(mpSnap, gameKey, Date.now()), mpSnap);
  const releases = allReleases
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
    wx_capabilities: wechatCapabilities(desc, runnerStatus, mpSnap),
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
