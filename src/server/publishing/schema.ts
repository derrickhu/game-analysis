import type mysql from 'mysql2/promise';
import { getMysqlPool, isMysqlMode } from '../db';
import { toShanghaiDateKey } from '../time';

export const WECHAT_INCENTIVE_MULTIPLIER = 1.35;
export const CODE_BACKFILL_WINDOW_MS = 7 * 86_400_000;
export const VALID_FORMATS = new Set<string>(['video_9x16', 'video_16x9', 'playable', 'image_card', 'kol_script', 'other']);
export const VALID_STATUSES = new Set<string>(['fresh', 'winning', 'fatiguing', 'retired']);
export const VALID_COST_TYPES = new Set<string>(['ad_spend', 'video_boost', 'kol_fee', 'koc_fee', 'cps_payable', 'other']);

let migrated = false;

export function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('发行归因与总账当前仅支持 MySQL 模式');
  }
}

export function cleanStr(value: unknown, maxLen = 191): string {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

export function parseJsonObject(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function dateStartTs(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00+08:00`).getTime();
}

export function dateEndTs(dateKey: string): number {
  return new Date(`${dateKey}T23:59:59.999+08:00`).getTime();
}

export function addDays(dateKey: string, delta: number): string {
  return toShanghaiDateKey(dateStartTs(dateKey) + delta * 86_400_000);
}

export async function ensurePublishingTables(): Promise<void> {
  assertMysql();
  if (migrated) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS promo_creatives (
      game_key VARCHAR(32) NOT NULL,
      creative_id VARCHAR(128) NOT NULL,
      channel_group VARCHAR(32) NOT NULL DEFAULT 'paid_ua',
      format VARCHAR(32) NOT NULL DEFAULT 'video_9x16',
      hook_type VARCHAR(64) NOT NULL DEFAULT '',
      visual_style VARCHAR(64) NOT NULL DEFAULT '',
      core_mechanic_tag VARCHAR(64) NOT NULL DEFAULT '',
      title VARCHAR(191) NOT NULL DEFAULT '',
      preview_url VARCHAR(512) NOT NULL DEFAULT '',
      asset_source_path VARCHAR(512) NOT NULL DEFAULT '',
      script_summary TEXT NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'fresh',
      asset_role VARCHAR(32) NOT NULL DEFAULT 'finished_master',
      parent_creative_id VARCHAR(128) NOT NULL DEFAULT '',
      version_tag VARCHAR(32) NOT NULL DEFAULT '',
      cover_url VARCHAR(512) NOT NULL DEFAULT '',
      duration_sec DOUBLE NOT NULL DEFAULT 0,
      watermark_free TINYINT(1) NOT NULL DEFAULT 0,
      distribute_official TINYINT(1) NOT NULL DEFAULT 1,
      distribute_creator_kit TINYINT(1) NOT NULL DEFAULT 0,
      distribute_paid_ua TINYINT(1) NOT NULL DEFAULT 0,
      evolution_note VARCHAR(512) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, creative_id),
      INDEX idx_pc_game_status (game_key, status, updated_at),
      INDEX idx_pc_hook (game_key, hook_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 向后兼容迁移：为既有 promo_creatives 补齐素材母库血统谱系与三轨分发资格列
  try {
    const [colRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'promo_creatives'`,
    );
    const existingCols = new Set(colRows.map((c) => String(c.COLUMN_NAME || '').toLowerCase()));
    const alterSpecs: Array<[string, string]> = [
      ['asset_role', `VARCHAR(32) NOT NULL DEFAULT 'finished_master'`],
      ['parent_creative_id', `VARCHAR(128) NOT NULL DEFAULT ''`],
      ['version_tag', `VARCHAR(32) NOT NULL DEFAULT ''`],
      ['cover_url', `VARCHAR(512) NOT NULL DEFAULT ''`],
      ['duration_sec', `DOUBLE NOT NULL DEFAULT 0`],
      ['watermark_free', `TINYINT(1) NOT NULL DEFAULT 0`],
      ['distribute_official', `TINYINT(1) NOT NULL DEFAULT 1`],
      ['distribute_creator_kit', `TINYINT(1) NOT NULL DEFAULT 0`],
      ['distribute_paid_ua', `TINYINT(1) NOT NULL DEFAULT 0`],
      ['evolution_note', `VARCHAR(512) NOT NULL DEFAULT ''`],
    ];
    for (const [col, def] of alterSpecs) {
      if (!existingCols.has(col)) {
        await pool.query(`ALTER TABLE promo_creatives ADD COLUMN ${col} ${def}`);
      }
    }
  } catch {
    // 兼容并发或低权限环境
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS channel_cost_ledger (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      channel_group VARCHAR(32) NOT NULL DEFAULT 'creator_content',
      channel VARCHAR(64) NOT NULL DEFAULT '',
      campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      cost_type VARCHAR(32) NOT NULL DEFAULT 'other',
      note VARCHAR(255) NOT NULL DEFAULT '',
      source VARCHAR(32) NOT NULL DEFAULT 'manual',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      INDEX idx_ccl_game_date (game_key, date_key),
      INDEX idx_ccl_group (game_key, channel_group, date_key),
      INDEX idx_ccl_creative (game_key, creative_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS gift_code_attribution_map (
      game_key VARCHAR(32) NOT NULL,
      gift_code VARCHAR(32) NOT NULL,
      provider VARCHAR(64) NOT NULL DEFAULT 'creator_content',
      channel_group VARCHAR(32) NOT NULL DEFAULT 'creator_content',
      channel VARCHAR(64) NOT NULL DEFAULT '',
      campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      creator_id VARCHAR(128) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      note VARCHAR(255) NOT NULL DEFAULT '',
      status VARCHAR(16) NOT NULL DEFAULT 'active',
      expires_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, gift_code),
      INDEX idx_gcam_game_status (game_key, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS matrix_cross_promo_rules (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      source_game_key VARCHAR(32) NOT NULL,
      target_game_key VARCHAR(32) NOT NULL,
      target_app_id VARCHAR(64) NOT NULL DEFAULT '',
      slot VARCHAR(48) NOT NULL DEFAULT 'lobby_float',
      title VARCHAR(128) NOT NULL DEFAULT '',
      subtitle VARCHAR(255) NOT NULL DEFAULT '',
      badge_text VARCHAR(32) NOT NULL DEFAULT '同厂新作',
      gift_code VARCHAR(32) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      utm_query VARCHAR(512) NOT NULL DEFAULT '',
      weight INT NOT NULL DEFAULT 100,
      min_cleared_stage INT NOT NULL DEFAULT 1,
      enabled TINYINT(1) NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_matrix_src_tgt_slot (source_game_key, target_game_key, slot),
      KEY idx_matrix_src_enabled (source_game_key, enabled),
      KEY idx_matrix_tgt (target_game_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS publishing_decision_cards (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      window_days INT NOT NULL DEFAULT 7,
      verdict_level VARCHAR(24) NOT NULL DEFAULT 'cold_start',
      headline VARCHAR(255) NOT NULL DEFAULT '',
      summary_json LONGTEXT NOT NULL,
      actions_json LONGTEXT NOT NULL,
      gene_verdicts_json LONGTEXT NOT NULL,
      markdown LONGTEXT NOT NULL,
      approval_status VARCHAR(24) NOT NULL DEFAULT 'pending',
      approved_by VARCHAR(64) NOT NULL DEFAULT '',
      approved_note VARCHAR(255) NOT NULL DEFAULT '',
      approved_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_pdc_game_date (game_key, date_key),
      KEY idx_pdc_game_updated (game_key, updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  migrated = true;
}

// ============================================================================
// 1. 创意基因台账（promo_creatives）
// ============================================================================
