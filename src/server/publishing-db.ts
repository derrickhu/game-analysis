import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { type ClientCrossPromoItem } from '../shared/game-manage';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  GRANULAR_SOURCE_META,
  GRANULAR_SOURCE_ORDER,
  STUDIO_GALAXIES,
  classifyChannelGroup,
  classifyGranularTrafficSource,
  normalizeChannelGroup,
  resolveGameGalaxy,
  resolveWechatSceneSemantic,
  type CannibalizationStatus,
  type ChannelCostRecord,
  type ChannelCostType,
  type ChannelGroup,
  type CreativeFormat,
  type CreativeStatus,
  type GiftCodeAttributionRecord,
  type GranularTrafficSourceKey,
  type MatrixCannibalizationAlertRow,
  type MatrixCrossPromoRuleRecord,
  type MatrixFunnelRuleRow,
  type MatrixGamePoolRow,
  type OcpxGateCheckItem,
  type OcpxGateReport,
  type PromoCreativeRecord,
  type PublisherPlatform,
  type PublishingChannelGroupRow,
  type PublishingCodeBackfillRow,
  type PublishingCreativeRankRow,
  type PublishingDecisionAction,
  type PublishingDecisionCardRecord,
  type PublishingDigestResponse,
  type PublishingGamePulse48hRow,
  type PublishingGranularSourceRow,
  type PublishingHourlyPulsePoint,
  type PortfolioExposureVerdict,
  type PublishingPortfolioActionItem,
  type PublishingPortfolioChannelRow,
  type PublishingPortfolioDailyPoint,
  type PublishingPortfolioGameRow,
  type PublishingPortfolioResponse,
  type PublishingRecentPostRow,
  type StudioMatrixOverviewResponse,
} from '../shared/publishing';
import { initAttributionStorage } from './attribution-db';
import { getMysqlPool, isMysqlMode } from './db';
import { toShanghaiDateKey } from './time';

const WECHAT_INCENTIVE_MULTIPLIER = 1.35;
const CODE_BACKFILL_WINDOW_MS = 7 * 86_400_000;
const VALID_FORMATS = new Set<string>(['video_9x16', 'video_16x9', 'playable', 'image_card', 'kol_script', 'other']);
const VALID_STATUSES = new Set<string>(['fresh', 'winning', 'fatiguing', 'retired']);
const VALID_COST_TYPES = new Set<string>(['ad_spend', 'video_boost', 'kol_fee', 'koc_fee', 'cps_payable', 'other']);

let migrated = false;

function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('发行归因与总账当前仅支持 MySQL 模式');
  }
}

function cleanStr(value: unknown, maxLen = 191): string {
  if (value === undefined || value === null) return '';
  const s = String(value).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function parseJsonObject(value: unknown): Record<string, unknown> {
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

function dateStartTs(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00+08:00`).getTime();
}

function dateEndTs(dateKey: string): number {
  return new Date(`${dateKey}T23:59:59.999+08:00`).getTime();
}

function addDays(dateKey: string, delta: number): string {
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
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, creative_id),
      INDEX idx_pc_game_status (game_key, status, updated_at),
      INDEX idx_pc_hook (game_key, hook_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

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

export async function listPromoCreatives(filters: {
  gameKey?: string;
  status?: string;
  channelGroup?: string;
  limit?: number;
} = {}): Promise<PromoCreativeRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.gameKey && filters.gameKey !== 'all') {
    where.push('game_key = ?');
    params.push(resolveCanonicalGameKey(filters.gameKey));
  }
  if (filters.status && filters.status !== 'all') {
    where.push('status = ?');
    params.push(filters.status);
  }
  if (filters.channelGroup && filters.channelGroup !== 'all') {
    where.push('channel_group = ?');
    params.push(filters.channelGroup);
  }
  const limit = Math.max(1, Math.min(500, Number(filters.limit) || 200));
  const [rows] = await pool.query(
    `SELECT * FROM promo_creatives
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY updated_at DESC
      LIMIT ?`,
    [...params, limit],
  );
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    game_key: cleanStr(r.game_key, 32),
    creative_id: cleanStr(r.creative_id, 128),
    channel_group: normalizeChannelGroup(r.channel_group) || 'paid_ua',
    format: (VALID_FORMATS.has(cleanStr(r.format)) ? cleanStr(r.format) : 'other') as CreativeFormat,
    hook_type: cleanStr(r.hook_type, 64),
    visual_style: cleanStr(r.visual_style, 64),
    core_mechanic_tag: cleanStr(r.core_mechanic_tag, 64),
    title: cleanStr(r.title, 191),
    preview_url: cleanStr(r.preview_url, 512),
    asset_source_path: cleanStr(r.asset_source_path, 512),
    script_summary: String(r.script_summary || ''),
    status: (VALID_STATUSES.has(cleanStr(r.status)) ? cleanStr(r.status) : 'fresh') as CreativeStatus,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  }));
}

export interface UpsertPromoCreativeInput {
  game_key?: string;
  creative_id?: string;
  channel_group?: string;
  format?: string;
  hook_type?: string;
  visual_style?: string;
  core_mechanic_tag?: string;
  title?: string;
  preview_url?: string;
  asset_source_path?: string;
  script_summary?: string;
  status?: string;
  // 兼容 batch_remix_ua_videos.py / creative_registry.json 字段名
  hook?: string;
  style?: string;
  output_file?: string;
  cta?: string;
}

export async function upsertPromoCreatives(
  items: UpsertPromoCreativeInput[],
  defaultGameKey?: string,
): Promise<{ upserted: number; items: PromoCreativeRecord[] }> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const normalized: PromoCreativeRecord[] = [];

  for (const raw of items) {
    const gameKeyRaw = cleanStr(raw.game_key || defaultGameKey, 32);
    const creativeId = cleanStr(raw.creative_id, 128);
    if (!gameKeyRaw || !creativeId) {
      throw new Error('每条创意记录均需提供 game_key 与 creative_id');
    }
    const gameKey = resolveCanonicalGameKey(gameKeyRaw);
    const channelGroup = normalizeChannelGroup(raw.channel_group) || 'paid_ua';
    const fmtRaw = cleanStr(raw.format, 32) || 'video_9x16';
    const format = (VALID_FORMATS.has(fmtRaw) ? fmtRaw : 'other') as CreativeFormat;
    const statusRaw = cleanStr(raw.status, 24) || 'fresh';
    const status = (VALID_STATUSES.has(statusRaw) ? statusRaw : 'fresh') as CreativeStatus;

    normalized.push({
      game_key: gameKey,
      creative_id: creativeId,
      channel_group: channelGroup,
      format,
      hook_type: cleanStr(raw.hook_type || raw.hook, 64),
      visual_style: cleanStr(raw.visual_style || raw.style, 64),
      core_mechanic_tag: cleanStr(raw.core_mechanic_tag, 64),
      title: cleanStr(raw.title || raw.creative_id, 191),
      preview_url: cleanStr(raw.preview_url, 512),
      asset_source_path: cleanStr(raw.asset_source_path || raw.output_file, 512),
      script_summary: String(raw.script_summary || raw.cta || '').slice(0, 2000),
      status,
      created_at: now,
      updated_at: now,
    });
  }

  if (normalized.length === 0) return { upserted: 0, items: [] };

  const cols = [
    'game_key', 'creative_id', 'channel_group', 'format', 'hook_type', 'visual_style',
    'core_mechanic_tag', 'title', 'preview_url', 'asset_source_path', 'script_summary',
    'status', 'created_at', 'updated_at',
  ];
  const placeholders = `(${cols.map(() => '?').join(',')})`;
  const updateSet = cols
    .filter((c) => c !== 'game_key' && c !== 'creative_id' && c !== 'created_at')
    .map((c) => `${c}=VALUES(${c})`)
    .join(',');

  for (let i = 0; i < normalized.length; i += 100) {
    const slice = normalized.slice(i, i + 100);
    const values: unknown[] = [];
    for (const item of slice) {
      values.push(...cols.map((c) => (item as unknown as Record<string, unknown>)[c]));
    }
    await pool.query(
      `INSERT INTO promo_creatives (${cols.join(',')}) VALUES ${slice.map(() => placeholders).join(',')}
       ON DUPLICATE KEY UPDATE ${updateSet}`,
      values,
    );
  }

  return { upserted: normalized.length, items: normalized };
}

export async function deletePromoCreative(gameKey: string, creativeId: string): Promise<boolean> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query(
    `DELETE FROM promo_creatives WHERE game_key = ? AND creative_id = ?`,
    [resolveCanonicalGameKey(gameKey), cleanStr(creativeId, 128)],
  );
  return ((res as mysql.ResultSetHeader).affectedRows || 0) > 0;
}

// ============================================================================
// 2. 全渠道成本总账（channel_cost_ledger）
// ============================================================================

export async function listChannelCosts(filters: {
  gameKey?: string;
  fromDate?: string;
  toDate?: string;
  channelGroup?: string;
  limit?: number;
} = {}): Promise<ChannelCostRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.gameKey && filters.gameKey !== 'all') {
    where.push('game_key = ?');
    params.push(resolveCanonicalGameKey(filters.gameKey));
  }
  if (filters.fromDate && filters.toDate) {
    where.push('date_key BETWEEN ? AND ?');
    params.push(filters.fromDate, filters.toDate);
  }
  if (filters.channelGroup && filters.channelGroup !== 'all') {
    where.push('channel_group = ?');
    params.push(filters.channelGroup);
  }
  const limit = Math.max(1, Math.min(500, Number(filters.limit) || 200));
  const [rows] = await pool.query(
    `SELECT * FROM channel_cost_ledger
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY date_key DESC, id DESC
      LIMIT ?`,
    [...params, limit],
  );
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    id: Number(r.id),
    game_key: cleanStr(r.game_key, 32),
    date_key: cleanStr(r.date_key, 10),
    channel_group: normalizeChannelGroup(r.channel_group) || 'creator_content',
    channel: cleanStr(r.channel, 64),
    campaign_id: cleanStr(r.campaign_id, 128),
    creative_id: cleanStr(r.creative_id, 128),
    cost_cny: round2(Number(r.cost_cny || 0)),
    cost_type: (VALID_COST_TYPES.has(cleanStr(r.cost_type)) ? cleanStr(r.cost_type) : 'other') as ChannelCostType,
    note: cleanStr(r.note, 255),
    source: cleanStr(r.source, 32) || 'manual',
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  }));
}

export interface UpsertChannelCostInput {
  game_key?: string;
  date_key?: string;
  channel_group?: string;
  channel?: string;
  campaign_id?: string;
  creative_id?: string;
  cost_cny?: number;
  cost_type?: string;
  note?: string;
  source?: string;
}

export async function insertChannelCosts(
  items: UpsertChannelCostInput[],
  defaultGameKey?: string,
): Promise<{ inserted: number; ids: number[] }> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const ids: number[] = [];

  for (const raw of items) {
    const gameKeyRaw = cleanStr(raw.game_key || defaultGameKey, 32);
    const dateKey = cleanStr(raw.date_key || toShanghaiDateKey(now), 10);
    const cost = Number(raw.cost_cny);
    if (!gameKeyRaw || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
      throw new Error('每条成本记录需提供有效 game_key 与 date_key (YYYY-MM-DD)');
    }
    if (!Number.isFinite(cost) || cost < 0) {
      throw new Error('cost_cny 必须为非负数字');
    }
    const gameKey = resolveCanonicalGameKey(gameKeyRaw);
    const channelGroup = normalizeChannelGroup(raw.channel_group) || 'creator_content';
    const costTypeRaw = cleanStr(raw.cost_type, 32) || 'other';
    const costType = (VALID_COST_TYPES.has(costTypeRaw) ? costTypeRaw : 'other') as ChannelCostType;

    const [res] = await pool.query(
      `INSERT INTO channel_cost_ledger
        (game_key, date_key, channel_group, channel, campaign_id, creative_id, cost_cny, cost_type, note, source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        gameKey,
        dateKey,
        channelGroup,
        cleanStr(raw.channel, 64),
        cleanStr(raw.campaign_id, 128),
        cleanStr(raw.creative_id, 128),
        round2(cost),
        costType,
        cleanStr(raw.note, 255),
        cleanStr(raw.source, 32) || 'manual',
        now,
        now,
      ],
    );
    ids.push(Number((res as mysql.ResultSetHeader).insertId));
  }

  return { inserted: ids.length, ids };
}

export async function deleteChannelCost(id: number): Promise<boolean> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query(`DELETE FROM channel_cost_ledger WHERE id = ?`, [id]);
  return ((res as mysql.ResultSetHeader).affectedRows || 0) > 0;
}

// ============================================================================
// 3. 域外口令码反向染色映射（gift_code_attribution_map）
// ============================================================================

export async function listGiftCodeMaps(filters: {
  gameKey?: string;
  status?: string;
} = {}): Promise<GiftCodeAttributionRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.gameKey && filters.gameKey !== 'all') {
    where.push('game_key = ?');
    params.push(resolveCanonicalGameKey(filters.gameKey));
  }
  if (filters.status && filters.status !== 'all') {
    where.push('status = ?');
    params.push(filters.status);
  }
  const [rows] = await pool.query(
    `SELECT * FROM gift_code_attribution_map
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY updated_at DESC`,
    params,
  );
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    game_key: cleanStr(r.game_key, 32),
    gift_code: cleanStr(r.gift_code, 32).toUpperCase(),
    provider: cleanStr(r.provider, 64) || 'creator_content',
    channel_group: normalizeChannelGroup(r.channel_group) || 'creator_content',
    channel: cleanStr(r.channel, 64),
    campaign_id: cleanStr(r.campaign_id, 128),
    creator_id: cleanStr(r.creator_id, 128),
    creative_id: cleanStr(r.creative_id, 128),
    cost_cny: round2(Number(r.cost_cny || 0)),
    note: cleanStr(r.note, 255),
    status: (['active', 'paused', 'expired'].includes(cleanStr(r.status)) ? cleanStr(r.status) : 'active') as
      | 'active'
      | 'paused'
      | 'expired',
    expires_at: r.expires_at ? Number(r.expires_at) : null,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  }));
}

export interface UpsertGiftCodeInput {
  game_key?: string;
  gift_code?: string;
  code?: string;
  provider?: string;
  channel_group?: string;
  channel?: string;
  campaign_id?: string;
  creator_id?: string;
  creative_id?: string;
  cost_cny?: number;
  note?: string;
  status?: string;
  expires_at?: number | null;
}

export async function upsertGiftCodeMaps(
  items: UpsertGiftCodeInput[],
  defaultGameKey?: string,
): Promise<{ upserted: number; items: GiftCodeAttributionRecord[] }> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const normalized: GiftCodeAttributionRecord[] = [];

  for (const raw of items) {
    const gameKeyRaw = cleanStr(raw.game_key || defaultGameKey, 32);
    const code = cleanStr(raw.gift_code || raw.code, 32).toUpperCase();
    if (!gameKeyRaw || !code) {
      throw new Error('每条口令码映射需提供 game_key 与 gift_code (或 code)');
    }
    if (!/^[A-Z0-9_-]{4,32}$/.test(code)) {
      throw new Error(`口令码 "${code}" 格式非法：仅支持 4-32 位大写字母、数字、下划线或短横线`);
    }
    const gameKey = resolveCanonicalGameKey(gameKeyRaw);
    const channelGroup = normalizeChannelGroup(raw.channel_group) || 'creator_content';
    const statusRaw = cleanStr(raw.status, 16) || 'active';
    const status = (['active', 'paused', 'expired'].includes(statusRaw) ? statusRaw : 'active') as
      | 'active'
      | 'paused'
      | 'expired';

    normalized.push({
      game_key: gameKey,
      gift_code: code,
      provider: cleanStr(raw.provider, 64) || cleanStr(raw.channel, 64) || channelGroup,
      channel_group: channelGroup,
      channel: cleanStr(raw.channel, 64) || cleanStr(raw.provider, 64) || 'kol_code',
      campaign_id: cleanStr(raw.campaign_id, 128),
      creator_id: cleanStr(raw.creator_id, 128),
      creative_id: cleanStr(raw.creative_id, 128),
      cost_cny: round2(Math.max(0, Number(raw.cost_cny) || 0)),
      note: cleanStr(raw.note, 255),
      status,
      expires_at: raw.expires_at ? Number(raw.expires_at) : null,
      created_at: now,
      updated_at: now,
    });
  }

  if (normalized.length === 0) return { upserted: 0, items: [] };

  const cols = [
    'game_key', 'gift_code', 'provider', 'channel_group', 'channel', 'campaign_id',
    'creator_id', 'creative_id', 'cost_cny', 'note', 'status', 'expires_at',
    'created_at', 'updated_at',
  ];
  const placeholders = `(${cols.map(() => '?').join(',')})`;
  const updateSet = cols
    .filter((c) => c !== 'game_key' && c !== 'gift_code' && c !== 'created_at')
    .map((c) => `${c}=VALUES(${c})`)
    .join(',');

  for (let i = 0; i < normalized.length; i += 100) {
    const slice = normalized.slice(i, i + 100);
    const values: unknown[] = [];
    for (const item of slice) {
      values.push(...cols.map((c) => (item as unknown as Record<string, unknown>)[c]));
    }
    await pool.query(
      `INSERT INTO gift_code_attribution_map (${cols.join(',')}) VALUES ${slice.map(() => placeholders).join(',')}
       ON DUPLICATE KEY UPDATE ${updateSet}`,
      values,
    );
  }

  return { upserted: normalized.length, items: normalized };
}

export async function deleteGiftCodeMap(gameKey: string, giftCode: string): Promise<boolean> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query(
    `DELETE FROM gift_code_attribution_map WHERE game_key = ? AND gift_code = ?`,
    [resolveCanonicalGameKey(gameKey), cleanStr(giftCode, 32).toUpperCase()],
  );
  return ((res as mysql.ResultSetHeader).affectedRows || 0) > 0;
}

export async function loadActiveGiftCodeMap(gameKey: string): Promise<Map<string, GiftCodeAttributionRecord>> {
  const rows = await listGiftCodeMaps({ gameKey, status: 'active' });
  const now = Date.now();
  const map = new Map<string, GiftCodeAttributionRecord>();
  for (const r of rows) {
    if (r.expires_at && r.expires_at < now) continue;
    map.set(r.gift_code.toUpperCase(), r);
  }
  return map;
}

/**
 * 轨 D：扫描 redeem_attribution 事件，对「注册 7 天内」且非确定性付费点击用户执行反向染色。
 * 严格防串账：已有 click_id / gdt_vid 或 match_type='deterministic' 的买量用户绝不被覆盖。
 */
export async function runGiftCodeBackfillForGame(gameKey: string): Promise<{
  game_key: string;
  active_codes: number;
  scanned_events: number;
  backfilled_users: number;
  skipped_paid_users: number;
}> {
  const canonical = resolveCanonicalGameKey(gameKey);
  await ensurePublishingTables();
  await initAttributionStorage();

  const codeMap = await loadActiveGiftCodeMap(canonical);
  if (codeMap.size === 0) {
    return {
      game_key: canonical,
      active_codes: 0,
      scanned_events: 0,
      backfilled_users: 0,
      skipped_paid_users: 0,
    };
  }

  const pool = await getMysqlPool();
  const [eventRows] = await pool.query(
    `SELECT COALESCE(NULLIF(user_id, ''), anonymous_id) AS user_key,
            event_ts,
            params_json
       FROM analytics_events
      WHERE game_key = ?
        AND event_name = 'redeem_attribution'
      ORDER BY event_ts ASC`,
    [canonical],
  );

  // 取每个用户最早命中的已登记口令码
  const firstMatchByUser = new Map<string, { code: string; eventTs: number; cfg: GiftCodeAttributionRecord }>();
  for (const row of eventRows as Array<Record<string, unknown>>) {
    const userKey = cleanStr(row.user_key, 191);
    if (!userKey || firstMatchByUser.has(userKey)) continue;
    const params = parseJsonObject(row.params_json);
    const code = cleanStr(params.code || params.gift_code, 32).toUpperCase();
    const cfg = codeMap.get(code);
    if (!cfg) continue;
    firstMatchByUser.set(userKey, { code, eventTs: Number(row.event_ts || 0), cfg });
  }

  if (firstMatchByUser.size === 0) {
    return {
      game_key: canonical,
      active_codes: codeMap.size,
      scanned_events: (eventRows as unknown[]).length,
      backfilled_users: 0,
      skipped_paid_users: 0,
    };
  }

  const userKeys = Array.from(firstMatchByUser.keys());
  let backfilled = 0;
  let skippedPaid = 0;
  const now = Date.now();

  for (let i = 0; i < userKeys.length; i += 200) {
    const chunk = userKeys.slice(i, i + 200);
    const placeholders = chunk.map(() => '?').join(',');
    const [uaRows] = await pool.query(
      `SELECT user_key, first_seen_ts, match_type, click_id, gdt_vid, raw_json
         FROM user_attribution
        WHERE game_key = ?
          AND user_key IN (${placeholders})`,
      [canonical, ...chunk],
    );

    for (const ua of uaRows as Array<Record<string, unknown>>) {
      const userKey = cleanStr(ua.user_key, 191);
      const hit = firstMatchByUser.get(userKey);
      if (!hit) continue;

      const clickId = cleanStr(ua.click_id, 191);
      const gdtVid = cleanStr(ua.gdt_vid, 191);
      const matchType = cleanStr(ua.match_type, 32);
      if (clickId || gdtVid || matchType === 'deterministic') {
        skippedPaid += 1;
        continue;
      }

      const firstSeenTs = Number(ua.first_seen_ts || 0);
      if (firstSeenTs > 0 && hit.eventTs > 0) {
        const diff = hit.eventTs - firstSeenTs;
        if (diff < -86_400_000 || diff > CODE_BACKFILL_WINDOW_MS) continue;
      }

      const prevRaw = parseJsonObject(ua.raw_json);
      const mergedRaw = {
        ...prevRaw,
        backfill_gift_code: hit.code,
        backfill_creator_id: hit.cfg.creator_id,
        backfill_event_ts: hit.eventTs,
      };

      await pool.query(
        `UPDATE user_attribution
            SET attribution_type = 'code_backfill',
                match_type = 'code_backfill',
                confidence = 0.8,
                provider = ?,
                channel_group = ?,
                channel = ?,
                campaign_id = ?,
                creative_id = ?,
                raw_json = ?,
                updated_at = ?
          WHERE game_key = ? AND user_key = ?`,
        [
          hit.cfg.provider,
          hit.cfg.channel_group,
          hit.cfg.channel,
          hit.cfg.campaign_id,
          hit.cfg.creative_id,
          JSON.stringify(mergedRaw),
          now,
          canonical,
          userKey,
        ],
      );

      await pool.query(
        `UPDATE attributed_user_daily
            SET attribution_type = 'code_backfill',
                match_type = 'code_backfill',
                confidence = 0.8,
                provider = ?,
                channel_group = ?,
                channel = ?,
                campaign_id = ?,
                creative_id = ?,
                updated_at = ?
          WHERE game_key = ? AND user_key = ?`,
        [
          hit.cfg.provider,
          hit.cfg.channel_group,
          hit.cfg.channel,
          hit.cfg.campaign_id,
          hit.cfg.creative_id,
          now,
          canonical,
          userKey,
        ],
      );

      backfilled += 1;
    }
  }

  return {
    game_key: canonical,
    active_codes: codeMap.size,
    scanned_events: (eventRows as unknown[]).length,
    backfilled_users: backfilled,
    skipped_paid_users: skippedPaid,
  };
}

// ============================================================================
// 4. oCPX 生产回传三项硬门禁检查
// ============================================================================

export async function getOcpxGateStatus(gameKey: string, windowDays = 7): Promise<OcpxGateReport> {
  const canonical = resolveCanonicalGameKey(gameKey);
  const days = Math.max(1, Math.min(30, Number(windowDays) || 7));
  const toDate = toShanghaiDateKey(Date.now());
  const fromDate = addDays(toDate, -(days - 1));
  const pool = await getMysqlPool();

  const liveGames = new Set(
    String(process.env.TENCENT_ADS_LIVE_POSTBACK_GAMES || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(resolveCanonicalGameKey),
  );
  const mode: 'dry_run' | 'live' = liveGames.has(canonical) ? 'live' : 'dry_run';

  // Gate 1: 付费触点 click_id/gdt_vid + openid (user_id) 覆盖率 >= 90%
  let paidTouches = 0;
  let validClickAndOpenid = 0;
  try {
    const [touchRows] = await pool.query(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN (click_id <> '' OR gdt_vid <> '') AND user_id <> '' THEN 1 ELSE 0 END) AS ok_cnt
         FROM attribution_touchpoints
        WHERE game_key = ?
          AND event_ts BETWEEN ? AND ?
          AND (channel_group = 'paid_ua' OR provider IN ('tencent_ads', 'ocean', 'gdt') OR click_id <> '' OR gdt_vid <> '')`,
      [canonical, dateStartTs(fromDate), dateEndTs(toDate)],
    );
    const r = (touchRows as Array<Record<string, unknown>>)[0] || {};
    paidTouches = Number(r.total || 0);
    validClickAndOpenid = Number(r.ok_cnt || 0);
  } catch {
    // attribution_touchpoints may not exist yet
  }
  const clickCoverage = paidTouches > 0 ? round4(validClickAndOpenid / paidTouches) : null;
  const gate1Pass = clickCoverage !== null && paidTouches >= 10 && clickCoverage >= 0.9;

  // Gate 2: 首关通关率 >= 75%（优先读永久 fact_level_progress_daily）
  let l1Starts = 0;
  let l1Clears = 0;
  try {
    const [lvlRows] = await pool.query(
      `SELECT SUM(start_cnt) AS starts, SUM(clear_cnt) AS clears
         FROM fact_level_progress_daily
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
          AND level_id IN ('1', 'L1', 'level_1', 'stage_1', '01')`,
      [canonical, fromDate, toDate],
    );
    const r = (lvlRows as Array<Record<string, unknown>>)[0] || {};
    l1Starts = Number(r.starts || 0);
    l1Clears = Number(r.clears || 0);
  } catch {
    // ignore
  }
  const l1Rate = l1Starts > 0 ? round4(Math.min(1, l1Clears / l1Starts)) : null;
  const gate2Pass = l1Rate !== null && l1Starts >= 20 && l1Rate >= 0.75;

  // Gate 3: 流量主广告曝光率 >= 85%
  let adReqs = 0;
  let adExps = 0;
  try {
    const [pubRows] = await pool.query(
      `SELECT SUM(req_succ_count) AS reqs, SUM(exposure_count) AS exps
         FROM wechat_publisher_ad_daily
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?`,
      [canonical, fromDate, toDate],
    );
    const r = (pubRows as Array<Record<string, unknown>>)[0] || {};
    adReqs = Number(r.reqs || 0);
    adExps = Number(r.exps || 0);
  } catch {
    // ignore
  }
  const expRate = adReqs > 0 ? round4(adExps / adReqs) : null;
  const gate3Pass = expRate !== null && adReqs >= 50 && expRate >= 0.85;

  const checks: OcpxGateCheckItem[] = [
    {
      key: 'click_id_coverage',
      label: '买量 click_id / gdt_vid + OpenID 覆盖率',
      threshold_label: '≥ 90%（样本 ≥ 10）',
      actual_value: clickCoverage,
      sample_size: paidTouches,
      passed: gate1Pass,
      detail:
        paidTouches === 0
          ? '近窗暂无付费买量点击触点（尚未开始买量测试或未带 gdt_vid）'
          : `${validClickAndOpenid}/${paidTouches} 条付费触点同时具备 click_id/gdt_vid 与 openid`,
    },
    {
      key: 'level1_clear_rate',
      label: '首关通关率（防漏水产品买量）',
      threshold_label: '≥ 75%（样本 ≥ 20）',
      actual_value: l1Rate,
      sample_size: l1Starts,
      passed: gate2Pass,
      detail:
        l1Starts === 0
          ? 'fact_level_progress_daily 近窗暂无第 1 关样本（请确认已上报 level_start/level_clear）'
          : `首关通关 ${l1Clears} / 开局 ${l1Starts}`,
    },
    {
      key: 'ad_exposure_rate',
      label: '流量主广告曝光率（防双加载浪费）',
      threshold_label: '≥ 85%（请求 ≥ 50）',
      actual_value: expRate,
      sample_size: adReqs,
      passed: gate3Pass,
      detail:
        adReqs === 0
          ? 'wechat_publisher_ad_daily 近窗暂无流量主拉取记录'
          : `曝光 ${adExps.toLocaleString()} / 拉取成功 ${adReqs.toLocaleString()}`,
    },
  ];

  return {
    game_key: canonical,
    window_days: days,
    mode,
    ready_for_live: checks.every((c) => c.passed),
    checks,
  };
}

// ============================================================================
// 5. 全渠道发行经分总账（GET /api/publishing/digest）
// ============================================================================

export async function getPublishingDigest(options: {
  gameKey: string;
  fromDate?: string;
  toDate?: string;
  days?: number;
}): Promise<PublishingDigestResponse> {
  const canonical = resolveCanonicalGameKey(options.gameKey);
  await ensurePublishingTables();
  await initAttributionStorage();

  const today = toShanghaiDateKey(Date.now());
  const days = Math.max(1, Math.min(90, Number(options.days) || 7));
  const toDate = options.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate) ? options.toDate : today;
  const fromDate =
    options.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
      ? options.fromDate
      : addDays(toDate, -(days - 1));

  const pool = await getMysqlPool();
  const cohortStartTs = dateStartTs(fromDate);
  const cohortEndTs = dateEndTs(toDate);

  // 1) 并行拉取：归因新客、财务真值、渠道成本总账、创意库、口令码库、oCPX 门禁
  const [
    [uaCohortRows],
    [bizRows],
    [costRows],
    creatives,
    giftCodes,
    ocpxGate,
  ] = await Promise.all([
    pool.query(
      `SELECT ua.user_key,
              ua.first_seen_ts,
              ua.attribution_type,
              ua.match_type,
              ua.provider,
              ua.channel_group,
              ua.channel,
              ua.campaign_id,
              ua.creative_id,
              ua.click_id,
              ua.gdt_vid,
              ua.launch_scene,
              ua.raw_json,
              DATE_FORMAT(FROM_UNIXTIME(ua.first_seen_ts / 1000), '%Y-%m-%d') AS first_date
         FROM user_attribution ua
        WHERE ua.game_key = ?
          AND ua.first_seen_ts BETWEEN ? AND ?`,
      [canonical, cohortStartTs, cohortEndTs],
    ),
    pool.query(
      `SELECT ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_rev,
              ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_rev,
              ROUND(SUM(spend_cny), 2) AS paid_spend
         FROM business_daily_inputs
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?`,
      [canonical, fromDate, toDate],
    ),
    pool.query(
      `SELECT channel_group, creative_id, ROUND(SUM(cost_cny), 2) AS total_cost
         FROM channel_cost_ledger
        WHERE game_key = ?
          AND date_key BETWEEN ? AND ?
        GROUP BY channel_group, creative_id`,
      [canonical, fromDate, toDate],
    ),
    listPromoCreatives({ gameKey: canonical, limit: 300 }),
    listGiftCodeMaps({ gameKey: canonical }),
    getOcpxGateStatus(canonical, Math.min(14, days)),
  ]);

  // 2) 拉取新客在窗口及次日（D1）的表现（analytics_user_daily）
  const d1UpperDate = addDays(toDate, 1);
  const [dailyRows] = await pool.query(
    `SELECT user_key,
            first_seen_date,
            SUM(ad_show_cnt) AS ad_show_cnt,
            ROUND(SUM(ad_revenue_estimated_cny), 4) AS est_ad_rev,
            ROUND(SUM(IFNULL(iap_revenue_cny, 0)), 4) AS iap_rev,
            MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained
       FROM analytics_user_daily
      WHERE game_key = ?
        AND first_seen_date BETWEEN ? AND ?
        AND date_key BETWEEN ? AND ?
      GROUP BY user_key, first_seen_date`,
    [canonical, fromDate, toDate, fromDate, d1UpperDate],
  );

  const perfByUser = new Map<
    string,
    { firstDate: string; adShow: number; estRev: number; d1: number }
  >();
  for (const r of dailyRows as Array<Record<string, unknown>>) {
    const uk = cleanStr(r.user_key, 191);
    if (!uk) continue;
    perfByUser.set(uk, {
      firstDate: cleanStr(r.first_seen_date, 10),
      adShow: Number(r.ad_show_cnt || 0),
      estRev: Number(r.est_ad_rev || 0) + Number(r.iap_rev || 0),
      d1: Number(r.d1_retained || 0),
    });
  }

  // 若 user_attribution 暂无记录（例如刚接入 SDK 尚未跑归因批处理），优雅回退到 analytics_user_daily 新客
  interface CohortUser {
    userKey: string;
    channelGroup: ChannelGroup;
    channel: string;
    creativeId: string;
    attributionType: string;
    backfillCode: string;
    adShow: number;
    estRev: number;
    d1: number;
  }

  let dataSource: 'user_attribution' | 'analytics_fallback' = 'user_attribution';
  const cohortUsers: CohortUser[] = [];
  const uaList = uaCohortRows as Array<Record<string, unknown>>;

  if (uaList.length > 0) {
    for (const r of uaList) {
      const uk = cleanStr(r.user_key, 191);
      const raw = parseJsonObject(r.raw_json);
      const launchScene = cleanStr(r.launch_scene, 64);
      const sceneSem = resolveWechatSceneSemantic(launchScene);
      const group = classifyChannelGroup({
        channelGroup: cleanStr(r.channel_group, 32) || cleanStr(raw.channel_group, 32),
        provider: cleanStr(r.provider, 64),
        channel: cleanStr(r.channel, 64),
        launchScene,
        clickId: cleanStr(r.click_id, 191),
        gdtVid: cleanStr(r.gdt_vid, 191),
        fromGame: cleanStr(raw.from_game, 64),
        cpsId: cleanStr(raw.cps_id, 64),
        creatorId: cleanStr(raw.creator_id || raw.backfill_creator_id, 64),
        inviterId: cleanStr(raw.inviter_id, 128),
        attributionType: cleanStr(r.attribution_type, 32),
      });
      const perf = perfByUser.get(uk) || { firstDate: cleanStr(r.first_date, 10), adShow: 0, estRev: 0, d1: 0 };
      cohortUsers.push({
        userKey: uk,
        channelGroup: group,
        channel: cleanStr(r.channel, 64) || sceneSem?.channel || 'organic',
        creativeId: cleanStr(r.creative_id, 128),
        attributionType: cleanStr(r.attribution_type, 32) || 'organic',
        backfillCode: cleanStr(raw.backfill_gift_code, 32).toUpperCase(),
        adShow: perf.adShow,
        estRev: perf.estRev,
        d1: perf.d1,
      });
    }
  } else {
    dataSource = 'analytics_fallback';
    for (const [uk, perf] of perfByUser.entries()) {
      cohortUsers.push({
        userKey: uk,
        channelGroup: 'organic_other',
        channel: 'organic',
        creativeId: '',
        attributionType: 'organic',
        backfillCode: '',
        adShow: perf.adShow,
        estRev: perf.estRev,
        d1: perf.d1,
      });
    }
  }

  // 3) 汇总财务真值与成本总账
  const biz = (bizRows as Array<Record<string, unknown>>)[0] || {};
  const realPublisherRev = round2(Number(biz.wechat_rev || 0) + Number(biz.douyin_rev || 0));
  const paidAdSpend = round2(Number(biz.paid_spend || 0));

  const ledgerCostByGroup = new Map<ChannelGroup, number>();
  const ledgerCostByCreative = new Map<string, number>();
  let ledgerTotalCost = 0;

  for (const r of costRows as Array<Record<string, unknown>>) {
    const grp = normalizeChannelGroup(r.channel_group) || 'creator_content';
    const cost = Number(r.total_cost || 0);
    ledgerTotalCost += cost;
    ledgerCostByGroup.set(grp, (ledgerCostByGroup.get(grp) || 0) + cost);
    const cid = cleanStr(r.creative_id, 128);
    if (cid) {
      ledgerCostByCreative.set(cid, (ledgerCostByCreative.get(cid) || 0) + cost);
    }
  }

  // 4) 按 7 大渠道组聚合
  const groupAcc = new Map<
    ChannelGroup,
    { users: number; d1: number; adShow: number; estRev: number }
  >();
  for (const grp of CHANNEL_GROUP_ORDER) {
    groupAcc.set(grp, { users: 0, d1: 0, adShow: 0, estRev: 0 });
  }

  const creativeAcc = new Map<
    string,
    { channelGroup: ChannelGroup; users: number; d1: number; adShow: number; estRev: number }
  >();
  const backfillAcc = new Map<
    string,
    { users: number; d1: number; estRev: number }
  >();

  let knownChannelUsers = 0;
  let codeBackfillUsers = 0;
  let organicUsers = 0;
  let estimatedCohortRev = 0;

  for (const u of cohortUsers) {
    const ga = groupAcc.get(u.channelGroup)!;
    ga.users += 1;
    ga.d1 += u.d1;
    ga.adShow += u.adShow;
    ga.estRev += u.estRev;
    estimatedCohortRev += u.estRev;

    if (u.attributionType === 'code_backfill' || u.backfillCode) {
      codeBackfillUsers += 1;
      if (u.backfillCode) {
        const ba = backfillAcc.get(u.backfillCode) || { users: 0, d1: 0, estRev: 0 };
        ba.users += 1;
        ba.d1 += u.d1;
        ba.estRev += u.estRev;
        backfillAcc.set(u.backfillCode, ba);
      }
    }
    if (u.channelGroup === 'organic_other') {
      organicUsers += 1;
    } else {
      knownChannelUsers += 1;
    }

    if (u.creativeId) {
      const ca = creativeAcc.get(u.creativeId) || {
        channelGroup: u.channelGroup,
        users: 0,
        d1: 0,
        adShow: 0,
        estRev: 0,
      };
      ca.users += 1;
      ca.d1 += u.d1;
      ca.adShow += u.adShow;
      ca.estRev += u.estRev;
      creativeAcc.set(u.creativeId, ca);
    }
  }

  const channelGroups: PublishingChannelGroupRow[] = CHANNEL_GROUP_ORDER.map((grp) => {
    const acc = groupAcc.get(grp)!;
    const extraLedger = ledgerCostByGroup.get(grp) || 0;
    const cost = round2(grp === 'paid_ua' ? paidAdSpend + extraLedger : extraLedger);
    const rev = round2(acc.estRev);
    const cpi = acc.users > 0 && cost > 0 ? round2(cost / acc.users) : null;
    const d1Rate = acc.users > 0 ? round4(acc.d1 / acc.users) : null;
    const avgAd = acc.users > 0 ? round2(acc.adShow / acc.users) : null;
    const avgLtv = acc.users > 0 ? round2(acc.estRev / acc.users) : null;
    const roas = cost > 0 ? round4(rev / cost) : null;
    const roasInc = cost > 0 ? round4((rev * WECHAT_INCENTIVE_MULTIPLIER) / cost) : null;

    return {
      channel_group: grp,
      label: CHANNEL_GROUP_META[grp].label,
      new_users: acc.users,
      cost_cny: cost,
      cpi_cny: cpi,
      d1_retained_users: acc.d1,
      d1_retention_rate: d1Rate,
      ad_show_cnt: acc.adShow,
      avg_ad_show_per_user: avgAd,
      revenue_estimated_cny: rev,
      avg_ltv_estimated_cny: avgLtv,
      estimated_roas: roas,
      estimated_roas_with_incentive: roasInc,
    };
  });

  // 5) 创意基因排行榜（合并 promo_creatives 登记表 + 实际归因到的 creative_id）
  const creativeMetaMap = new Map<string, PromoCreativeRecord>();
  for (const c of creatives) creativeMetaMap.set(c.creative_id, c);
  const allCreativeIds = new Set<string>([
    ...Array.from(creativeAcc.keys()),
    ...Array.from(creativeMetaMap.keys()),
  ]);

  const creativeRankings: PublishingCreativeRankRow[] = Array.from(allCreativeIds)
    .map((cid) => {
      const meta = creativeMetaMap.get(cid);
      const acc = creativeAcc.get(cid) || {
        channelGroup: meta?.channel_group || 'paid_ua',
        users: 0,
        d1: 0,
        adShow: 0,
        estRev: 0,
      };
      const cost = round2(ledgerCostByCreative.get(cid) || 0);
      return {
        creative_id: cid,
        title: meta?.title || cid,
        channel_group: meta?.channel_group || acc.channelGroup,
        hook_type: meta?.hook_type || 'untagged',
        format: meta?.format || 'video_9x16',
        visual_style: meta?.visual_style || '',
        status: meta?.status || 'fresh',
        new_users: acc.users,
        cost_cny: cost,
        cpi_cny: acc.users > 0 && cost > 0 ? round2(cost / acc.users) : null,
        d1_retention_rate: acc.users > 0 ? round4(acc.d1 / acc.users) : null,
        avg_ad_show_per_user: acc.users > 0 ? round2(acc.adShow / acc.users) : null,
        avg_ltv_estimated_cny: acc.users > 0 ? round2(acc.estRev / acc.users) : null,
        estimated_roas: cost > 0 ? round4(acc.estRev / cost) : null,
      };
    })
    .sort((a, b) => b.new_users - a.new_users || b.cost_cny - a.cost_cny);

  // 6) 口令码反向染色排行
  const codeBackfills: PublishingCodeBackfillRow[] = giftCodes
    .map((gc) => {
      const acc = backfillAcc.get(gc.gift_code) || { users: 0, d1: 0, estRev: 0 };
      const cpi = acc.users > 0 && gc.cost_cny > 0 ? round2(gc.cost_cny / acc.users) : null;
      return {
        code: gc.gift_code,
        gift_code: gc.gift_code,
        provider: gc.provider,
        channel_group: gc.channel_group,
        channel: gc.channel,
        campaign_id: gc.campaign_id,
        creator_id: gc.creator_id,
        creative_id: gc.creative_id,
        cost_cny: gc.cost_cny,
        users: acc.users,
        backfilled_users: acc.users,
        cpi_cny: cpi,
        d1_retention_rate: acc.users > 0 ? round4(acc.d1 / acc.users) : null,
        avg_ltv_estimated_cny: acc.users > 0 ? round2(acc.estRev / acc.users) : null,
      };
    })
    .sort((a, b) => b.users - a.users || b.cost_cny - a.cost_cny);

  const totalCost = round2(paidAdSpend + ledgerTotalCost);
  const totalNewUsers = cohortUsers.length;
  const totalRevenue = realPublisherRev > 0 ? realPublisherRev : round2(estimatedCohortRev);
  const blendedCpi = totalNewUsers > 0 && totalCost > 0 ? round2(totalCost / totalNewUsers) : null;
  const blendedRoas = totalCost > 0 ? round4(totalRevenue / totalCost) : null;
  const blendedRoasInc =
    totalCost > 0 ? round4((totalRevenue * WECHAT_INCENTIVE_MULTIPLIER) / totalCost) : null;

  return {
    ok: true,
    game_key: canonical,
    from_date: fromDate,
    to_date: toDate,
    meta: {
      generated_at: Date.now(),
      data_source: dataSource,
      wechat_incentive_multiplier: WECHAT_INCENTIVE_MULTIPLIER,
    },
    summary: {
      total_new_users: totalNewUsers,
      known_channel_users: knownChannelUsers,
      code_backfill_users: codeBackfillUsers,
      organic_users: organicUsers,
      total_cost_cny: totalCost,
      paid_ad_spend_cny: paidAdSpend,
      ledger_cost_cny: round2(ledgerTotalCost),
      blended_cpi_cny: blendedCpi,
      total_revenue_cny: totalRevenue,
      real_publisher_revenue_cny: realPublisherRev,
      estimated_cohort_revenue_cny: round2(estimatedCohortRev),
      blended_roas: blendedRoas,
      blended_roas_with_incentive: blendedRoasInc,
    },
    channel_groups: channelGroups,
    creative_rankings: creativeRankings,
    code_backfills: codeBackfills,
    ocpx_gate: ocpxGate,
  };
}

// ============================================================================
// 6. 工作室 15 游矩阵跨游互推中控台（matrix_cross_promo_rules）
// ============================================================================

export interface UpsertMatrixRuleInput {
  id?: number;
  source_game_key: string;
  target_game_key: string;
  target_app_id?: string;
  slot?: string;
  title?: string;
  subtitle?: string;
  badge_text?: string;
  gift_code?: string;
  creative_id?: string;
  campaign_id?: string;
  utm_query?: string;
  weight?: number;
  min_cleared_stage?: number;
  enabled?: boolean;
}

function buildMatrixUtmQuery(params: {
  source: string;
  slot: string;
  campaign: string;
  creative: string;
}): string {
  const qs = new URLSearchParams();
  qs.set('utm_source', 'studio_matrix');
  qs.set('utm_medium', params.slot || 'lobby_float');
  if (params.campaign) qs.set('utm_campaign', params.campaign);
  if (params.creative) qs.set('utm_content', params.creative);
  qs.set('from_game', params.source);
  return qs.toString();
}

function mapMatrixRuleRow(r: Record<string, unknown>): MatrixCrossPromoRuleRecord {
  return {
    id: Number(r.id),
    source_game_key: String(r.source_game_key || ''),
    target_game_key: String(r.target_game_key || ''),
    target_app_id: String(r.target_app_id || ''),
    slot: String(r.slot || 'lobby_float'),
    title: String(r.title || ''),
    subtitle: String(r.subtitle || ''),
    badge_text: String(r.badge_text || '同厂新作'),
    gift_code: String(r.gift_code || ''),
    creative_id: String(r.creative_id || ''),
    campaign_id: String(r.campaign_id || ''),
    utm_query: String(r.utm_query || ''),
    weight: Number(r.weight || 100),
    min_cleared_stage: Number(r.min_cleared_stage ?? 1),
    enabled: Number(r.enabled) === 1,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
}

export async function listMatrixCrossPromoRules(filters?: {
  sourceGameKey?: string;
  targetGameKey?: string;
  enabledOnly?: boolean;
}): Promise<MatrixCrossPromoRuleRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters?.sourceGameKey) {
    where.push('source_game_key = ?');
    params.push(resolveCanonicalGameKey(filters.sourceGameKey));
  }
  if (filters?.targetGameKey) {
    where.push('target_game_key = ?');
    params.push(resolveCanonicalGameKey(filters.targetGameKey));
  }
  if (filters?.enabledOnly) {
    where.push('enabled = 1');
  }
  const sql = `SELECT * FROM matrix_cross_promo_rules ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY enabled DESC, weight DESC, updated_at DESC`;
  const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
  return rows.map((r) => mapMatrixRuleRow(r as Record<string, unknown>));
}

export async function upsertMatrixCrossPromoRule(input: UpsertMatrixRuleInput): Promise<MatrixCrossPromoRuleRecord> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const source = resolveCanonicalGameKey(cleanStr(input.source_game_key, 32));
  const target = resolveCanonicalGameKey(cleanStr(input.target_game_key, 32));
  if (!source || !target) throw new Error('source_game_key 与 target_game_key 不能为空');
  if (source === target) throw new Error('源游戏与目标游戏不能相同');

  const targetDesc = getGameDescriptor(target);
  const slot = cleanStr(input.slot || 'lobby_float', 48) || 'lobby_float';
  const targetAppId = cleanStr(input.target_app_id || targetDesc?.wechatAppId || '', 64);
  const title = cleanStr(input.title || (targetDesc ? `《${targetDesc.displayName}》同厂新作` : target), 128);
  const subtitle = cleanStr(input.subtitle || '点击复制专属福利口令并试玩兄弟新作', 255);
  const badgeText = cleanStr(input.badge_text || '同厂新作', 32) || '同厂新作';
  const giftCode = cleanStr(input.gift_code || '', 32).toUpperCase();
  const campaignId = cleanStr(input.campaign_id || `${target}_matrix_p1`, 128);
  const creativeId = cleanStr(input.creative_id || `${target}_mat_${source}_01`, 128);
  const utmQuery = cleanStr(
    input.utm_query || buildMatrixUtmQuery({ source, slot, campaign: campaignId, creative: creativeId }),
    512,
  );
  const weight = Math.max(1, Math.min(1000, Math.round(Number(input.weight ?? 100) || 100)));
  const minClearedStage = Math.max(0, Math.min(100, Math.round(Number(input.min_cleared_stage ?? 1))));
  const enabled = input.enabled ? 1 : 0;
  const now = Date.now();

  if (input.id && Number.isFinite(Number(input.id))) {
    await pool.query(
      `UPDATE matrix_cross_promo_rules
          SET source_game_key = ?, target_game_key = ?, target_app_id = ?, slot = ?, title = ?, subtitle = ?,
              badge_text = ?, gift_code = ?, creative_id = ?, campaign_id = ?, utm_query = ?, weight = ?,
              min_cleared_stage = ?, enabled = ?, updated_at = ?
        WHERE id = ?`,
      [
        source,
        target,
        targetAppId,
        slot,
        title,
        subtitle,
        badgeText,
        giftCode,
        creativeId,
        campaignId,
        utmQuery,
        weight,
        minClearedStage,
        enabled,
        now,
        Number(input.id),
      ],
    );
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT * FROM matrix_cross_promo_rules WHERE id = ? LIMIT 1',
      [Number(input.id)],
    );
    if (rows.length > 0) return mapMatrixRuleRow(rows[0] as Record<string, unknown>);
  }

  await pool.query(
    `INSERT INTO matrix_cross_promo_rules
      (source_game_key, target_game_key, target_app_id, slot, title, subtitle, badge_text, gift_code,
       creative_id, campaign_id, utm_query, weight, min_cleared_stage, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       target_app_id = VALUES(target_app_id),
       title = VALUES(title),
       subtitle = VALUES(subtitle),
       badge_text = VALUES(badge_text),
       gift_code = VALUES(gift_code),
       creative_id = VALUES(creative_id),
       campaign_id = VALUES(campaign_id),
       utm_query = VALUES(utm_query),
       weight = VALUES(weight),
       min_cleared_stage = VALUES(min_cleared_stage),
       enabled = VALUES(enabled),
       updated_at = VALUES(updated_at)`,
    [
      source,
      target,
      targetAppId,
      slot,
      title,
      subtitle,
      badgeText,
      giftCode,
      creativeId,
      campaignId,
      utmQuery,
      weight,
      minClearedStage,
      enabled,
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM matrix_cross_promo_rules WHERE source_game_key = ? AND target_game_key = ? AND slot = ? LIMIT 1',
    [source, target, slot],
  );
  return mapMatrixRuleRow(rows[0] as Record<string, unknown>);
}

export async function deleteMatrixCrossPromoRule(id: number): Promise<boolean> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>('DELETE FROM matrix_cross_promo_rules WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

/** 供 `/api/client/v1/game-config` 非阻塞下发该源游当前生效的远程互推列表。 */
export async function getActiveClientCrossPromo(sourceGameKey: string): Promise<ClientCrossPromoItem[]> {
  if (!isMysqlMode()) return [];
  await ensurePublishingTables();
  const rules = await listMatrixCrossPromoRules({ sourceGameKey, enabledOnly: true });
  return rules
    .filter((r) => Boolean(r.target_app_id))
    .map((r) => ({
      rule_id: r.id,
      target_game_key: r.target_game_key,
      target_app_id: r.target_app_id,
      slot: r.slot,
      title: r.title,
      subtitle: r.subtitle,
      badge_text: r.badge_text,
      gift_code: r.gift_code,
      creative_id: r.creative_id,
      campaign_id: r.campaign_id,
      utm_query: r.utm_query,
      weight: r.weight,
      min_cleared_stage: r.min_cleared_stage,
    }));
}

/** 一键为指定目标游戏初始化 Top-5 高活兄弟游戏互推规则（默认仅开启已验证的 songjiang，其余就绪待负责人一键开启）。 */
export async function seedPilotMatrixRules(targetGameKey: string): Promise<{ seeded: number; rules: MatrixCrossPromoRuleRecord[] }> {
  const target = resolveCanonicalGameKey(targetGameKey || 'biehuang');
  const targetDesc = getGameDescriptor(target);
  const targetName = targetDesc?.displayName || target;
  const seeds: Array<{ source: string; slot: string; code: string; enabled: boolean; weight: number; badge: string }> = [
    { source: 'songjiang', slot: 'lobby_float', code: 'MAT01', enabled: true, weight: 120, badge: '梁山新作' },
    { source: 'blackrosa', slot: 'settle_card', code: 'MAT02', enabled: false, weight: 110, badge: '同厂新作' },
    { source: 'jiancai', slot: 'lobby_float', code: 'MAT03', enabled: false, weight: 100, badge: '同厂新作' },
    { source: 'hotpot', slot: 'welfare_wall', code: 'MAT04', enabled: false, weight: 90, badge: '试玩领礼' },
    { source: 'huahua', slot: 'welfare_wall', code: 'MAT05', enabled: false, weight: 80, badge: '试玩领礼' },
  ];
  const created: MatrixCrossPromoRuleRecord[] = [];
  for (const s of seeds) {
    if (s.source === target) continue;
    const r = await upsertMatrixCrossPromoRule({
      source_game_key: s.source,
      target_game_key: target,
      slot: s.slot,
      title: `《${targetName}》· 水泊割草新作`,
      subtitle: `输入专属口令 ${s.code} 立领招募令与元宝礼`,
      badge_text: s.badge,
      gift_code: s.code,
      creative_id: `${target}_mat_${s.source}_01`,
      campaign_id: `${target}_matrix_p1`,
      weight: s.weight,
      min_cleared_stage: 1,
      enabled: s.enabled,
    });
    created.push(r);
  }
  return { seeded: created.length, rules: created };
}

/**
 * 评估跨游互推源游 D1 防自噬状态（确定性纯函数，供中控台与 09:00 晨报共用）：
 * - 近 7 日 D1（不含今天，保证次日已成熟）与前 7 日基线 D1 对比；
 * - 双方样本均 >= 10 且下滑 >= 2.0pp 触发红色 alert（建议立即降权或调高 min_cleared_stage）；
 * - 下滑 1.0–2.0pp 触发 watch 观察态；任一方样本 < 10 返回 no_data（严禁低样本误报）。
 */
export function evaluateSourceD1Cannibalization(
  recentD1: number | null,
  baselineD1: number | null,
  recentSample: number,
  baselineSample: number,
): { delta_pp: number | null; status: CannibalizationStatus; advice: string } {
  const deltaPp =
    recentD1 !== null && baselineD1 !== null ? round2((recentD1 - baselineD1) * 100) : null;
  if (recentD1 === null || baselineD1 === null || recentSample < 10 || baselineSample < 10 || deltaPp === null) {
    return {
      delta_pp: deltaPp,
      status: 'no_data',
      advice: `样本积累中（近7日 ${recentSample} 人 / 基线 ${baselineSample} 人，双方均 ≥10 人后启用自动告警）`,
    };
  }
  if (deltaPp <= -2.0) {
    return {
      delta_pp: deltaPp,
      status: 'alert',
      advice: `源游 D1 较前 7 日基线下降 ${Math.abs(deltaPp).toFixed(1)}pp（超 -2.0pp 红线），建议立即调高 min_cleared_stage 或暂时关闭该源游互推`,
    };
  }
  if (deltaPp <= -1.0) {
    return {
      delta_pp: deltaPp,
      status: 'watch',
      advice: `源游 D1 轻微回落 ${Math.abs(deltaPp).toFixed(1)}pp（-1.0pp ~ -2.0pp 观察区），持续关注 48h`,
    };
  }
  return {
    delta_pp: deltaPp,
    status: 'safe',
    advice: deltaPp >= 0
      ? `源游 D1 稳健（+${deltaPp.toFixed(1)}pp），跨游导流零自噬`
      : `源游 D1 在正常波动范围内（${deltaPp.toFixed(1)}pp），未触发自噬红线`,
  };
}

export async function getStudioMatrixOverview(params?: {
  days?: number;
  targetGameKey?: string;
}): Promise<StudioMatrixOverviewResponse> {
  await ensurePublishingTables();
  await initAttributionStorage();
  const pool = await getMysqlPool();
  const days = Math.max(1, Math.min(90, Number(params?.days || 7)));
  const targetKey = params?.targetGameKey ? resolveCanonicalGameKey(params.targetGameKey) : '';
  const toDate = toShanghaiDateKey(Date.now());
  const fromDate = addDays(toDate, -(days - 1));
  const fromTs = dateStartTs(fromDate);
  const toTs = dateEndTs(toDate);

  // 1) 15 游近 N 天真实 WAU（优先 analytics_user_daily 全量玩家口径，兼容未跑归因的新游）
  const wauMap = new Map<string, number>();
  try {
    const [wauRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, COUNT(DISTINCT user_key) AS wau
         FROM analytics_user_daily
        WHERE date_key >= ? AND date_key <= ?
          AND is_active = 1
        GROUP BY game_key`,
      [fromDate, toDate],
    );
    for (const r of wauRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      wauMap.set(gk, (wauMap.get(gk) || 0) + Number(r.wau || 0));
    }
  } catch {
    const [wauRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, COUNT(DISTINCT user_key) AS wau
         FROM attributed_user_daily
        WHERE date_key >= ? AND date_key <= ?
        GROUP BY game_key`,
      [fromDate, toDate],
    );
    for (const r of wauRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      wauMap.set(gk, (wauMap.get(gk) || 0) + Number(r.wau || 0));
    }
  }

  // 1b) 源游 D1 防自噬对比基线：严格取已完整度过 24h 次日的成熟队列
  //     近 7 日成熟队列 [toDate-8 .. toDate-2]（其 D1 落在 [toDate-7 .. toDate-1] 已满 24h）
  //     vs 前 7 日基线 [toDate-15 .. toDate-9]，避免凌晨/上午因「昨天新客今天尚未回访」触发假红警
  const recentD1End = addDays(toDate, -2);
  const recentD1Start = addDays(toDate, -8);
  const baseD1End = addDays(toDate, -9);
  const baseD1Start = addDays(toDate, -15);
  const d1UpperBound = addDays(toDate, -1);
  const sourceD1Map = new Map<
    string,
    { recentCohort: number; recentRetained: number; baseCohort: number; baseRetained: number }
  >();
  try {
    const [d1Rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS recent_cohort,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? AND d1_retained = 1 THEN 1 ELSE 0 END) AS recent_retained,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? THEN 1 ELSE 0 END) AS base_cohort,
              SUM(CASE WHEN first_seen_date BETWEEN ? AND ? AND d1_retained = 1 THEN 1 ELSE 0 END) AS base_retained
         FROM (
           SELECT game_key,
                  user_key,
                  MIN(first_seen_date) AS first_seen_date,
                  MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained
             FROM analytics_user_daily
            WHERE first_seen_date BETWEEN ? AND ?
              AND date_key BETWEEN ? AND ?
            GROUP BY game_key, user_key
         ) t
        GROUP BY game_key`,
      [
        recentD1Start,
        recentD1End,
        recentD1Start,
        recentD1End,
        baseD1Start,
        baseD1End,
        baseD1Start,
        baseD1End,
        baseD1Start,
        recentD1End,
        baseD1Start,
        d1UpperBound,
      ],
    );
    for (const r of d1Rows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      const cur = sourceD1Map.get(gk) || {
        recentCohort: 0,
        recentRetained: 0,
        baseCohort: 0,
        baseRetained: 0,
      };
      cur.recentCohort += Number(r.recent_cohort || 0);
      cur.recentRetained += Number(r.recent_retained || 0);
      cur.baseCohort += Number(r.base_cohort || 0);
      cur.baseRetained += Number(r.base_retained || 0);
      sourceD1Map.set(gk, cur);
    }
  } catch {
    // 兼容无 analytics_user_daily 环境
  }

  // 2) 全部规则
  const allRules = await listMatrixCrossPromoRules();

  // 3) 源游出站点击数（cross_promo_click 事件）
  const clickMap = new Map<string, number>();
  try {
    const [clickRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(payload_json, '$.target_game')), '') AS target_game,
              COUNT(1) AS clicks
         FROM analytics_events
        WHERE event_name = 'cross_promo_click'
          AND event_ts >= ? AND event_ts <= ?
        GROUP BY game_key, target_game`,
      [fromTs, toTs],
    );
    for (const r of clickRows) {
      const src = resolveCanonicalGameKey(String(r.game_key || ''));
      const tgt = resolveCanonicalGameKey(String(r.target_game || ''));
      const k = `${src}::${tgt}`;
      clickMap.set(k, (clickMap.get(k) || 0) + Number(r.clicks || 0));
    }
  } catch {
    // 若历史环境无该事件则保持 0
  }

  // 4) 目标游矩阵归因激活、D1 与估算 LTV（对齐 user_attribution.first_seen_ts + user_key）
  const installMap = new Map<string, { installs: number; d1: number; rev: number }>();
  try {
    const [instRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT ua.game_key AS target_game,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ua.raw_json, '$.from_game')), ua.channel, '') AS src_hint,
              COUNT(DISTINCT ua.user_key) AS installs,
              SUM(CASE WHEN EXISTS (
                SELECT 1 FROM analytics_user_daily d2
                 WHERE d2.game_key = ua.game_key
                   AND d2.user_key = ua.user_key
                   AND d2.is_active = 1
                   AND d2.date_key = DATE_FORMAT(DATE_ADD(DATE(FROM_UNIXTIME(ua.first_seen_ts / 1000)), INTERVAL 1 DAY), '%Y-%m-%d')
              ) THEN 1 ELSE 0 END) AS d1_users
         FROM user_attribution ua
        WHERE ua.channel_group = 'studio_matrix'
          AND ua.first_seen_ts >= ? AND ua.first_seen_ts <= ?
        GROUP BY ua.game_key, src_hint`,
      [fromTs, toTs],
    );
    for (const r of instRows) {
      const tgt = resolveCanonicalGameKey(String(r.target_game || ''));
      const src = resolveCanonicalGameKey(String(r.src_hint || '').replace(/^matrix_/, ''));
      const k = `${src}::${tgt}`;
      const cur = installMap.get(k) || { installs: 0, d1: 0, rev: 0 };
      cur.installs += Number(r.installs || 0);
      cur.d1 += Number(r.d1_users || 0);
      installMap.set(k, cur);
    }
  } catch {
    // 兼容空归因表
  }

  const outboundActiveCount = new Map<string, number>();
  const inboundActiveCount = new Map<string, number>();
  for (const r of allRules) {
    if (!r.enabled) continue;
    outboundActiveCount.set(r.source_game_key, (outboundActiveCount.get(r.source_game_key) || 0) + 1);
    inboundActiveCount.set(r.target_game_key, (inboundActiveCount.get(r.target_game_key) || 0) + 1);
  }

  const poolRows: MatrixGamePoolRow[] = ALL_GAMES.map((g) => ({
    game_key: g.gameKey,
    display_name: g.displayName,
    galaxy: resolveGameGalaxy(g.gameKey),
    wechat_app_id: g.wechatAppId || '',
    wau: wauMap.get(g.gameKey) || 0,
    active_outbound_rules: outboundActiveCount.get(g.gameKey) || 0,
    active_inbound_rules: inboundActiveCount.get(g.gameKey) || 0,
  }));

  const galaxies = STUDIO_GALAXIES.map((gal) => {
    const games = poolRows
      .filter((p) => p.galaxy === gal.id)
      .sort((a, b) => b.wau - a.wau);
    const total_wau = games.reduce((sum, x) => sum + x.wau, 0);
    return { ...gal, total_wau, games };
  });

  const filteredRules = targetKey ? allRules.filter((r) => r.target_game_key === targetKey || r.source_game_key === targetKey) : allRules;
  const rules: MatrixFunnelRuleRow[] = filteredRules.map((r) => {
    const pairKey = `${r.source_game_key}::${r.target_game_key}`;
    const clicks = clickMap.get(pairKey) || 0;
    const inst = installMap.get(pairKey) || { installs: 0, d1: 0, rev: 0 };
    const srcD1 = sourceD1Map.get(r.source_game_key) || {
      recentCohort: 0,
      recentRetained: 0,
      baseCohort: 0,
      baseRetained: 0,
    };
    const recentRate = srcD1.recentCohort > 0 ? round4(srcD1.recentRetained / srcD1.recentCohort) : null;
    const baseRate = srcD1.baseCohort > 0 ? round4(srcD1.baseRetained / srcD1.baseCohort) : null;
    const cann = evaluateSourceD1Cannibalization(recentRate, baseRate, srcD1.recentCohort, srcD1.baseCohort);
    return {
      ...r,
      source_display_name: getGameDescriptor(r.source_game_key)?.displayName || r.source_game_key,
      target_display_name: getGameDescriptor(r.target_game_key)?.displayName || r.target_game_key,
      source_galaxy: resolveGameGalaxy(r.source_game_key),
      target_galaxy: resolveGameGalaxy(r.target_game_key),
      source_wau: wauMap.get(r.source_game_key) || 0,
      clicks,
      attributed_installs: inst.installs,
      click_to_install_rate: clicks > 0 ? round4(inst.installs / clicks) : null,
      d1_retention_rate: inst.installs > 0 ? round4(inst.d1 / inst.installs) : null,
      avg_ltv_estimated_cny: inst.installs > 0 && inst.rev > 0 ? round2(inst.rev / inst.installs) : null,
      source_d1_recent: recentRate,
      source_d1_baseline: baseRate,
      source_d1_delta_pp: cann.delta_pp,
      source_d1_recent_sample: srcD1.recentCohort,
      source_d1_baseline_sample: srcD1.baseCohort,
      cannibalization_status: cann.status,
    };
  });

  // 汇总全部已开启外导源游的防自噬状态（红/黄告警靠前）
  const activeSourceKeys = Array.from(outboundActiveCount.keys());
  const cannibalizationAlerts: MatrixCannibalizationAlertRow[] = activeSourceKeys
    .map((srcKey) => {
      const srcD1 = sourceD1Map.get(srcKey) || {
        recentCohort: 0,
        recentRetained: 0,
        baseCohort: 0,
        baseRetained: 0,
      };
      const recentRate = srcD1.recentCohort > 0 ? round4(srcD1.recentRetained / srcD1.recentCohort) : null;
      const baseRate = srcD1.baseCohort > 0 ? round4(srcD1.baseRetained / srcD1.baseCohort) : null;
      const cann = evaluateSourceD1Cannibalization(recentRate, baseRate, srcD1.recentCohort, srcD1.baseCohort);
      return {
        source_game_key: srcKey,
        source_display_name: getGameDescriptor(srcKey)?.displayName || srcKey,
        recent_d1: recentRate,
        baseline_d1: baseRate,
        delta_pp: cann.delta_pp,
        recent_sample: srcD1.recentCohort,
        baseline_sample: srcD1.baseCohort,
        status: cann.status,
        enabled_rule_count: outboundActiveCount.get(srcKey) || 0,
        advice: cann.advice,
      };
    })
    .sort((a, b) => {
      const order: Record<CannibalizationStatus, number> = { alert: 0, watch: 1, safe: 2, no_data: 3 };
      return order[a.status] - order[b.status] || (a.delta_pp ?? 999) - (b.delta_pp ?? 999);
    });

  const activeSourcesToTarget = new Set(
    allRules.filter((r) => r.enabled && (!targetKey || r.target_game_key === targetKey)).map((r) => r.source_game_key),
  );
  const opportunities = poolRows
    .filter((p) => p.game_key !== targetKey && p.wau > 0 && !activeSourcesToTarget.has(p.game_key))
    .sort((a, b) => b.wau - a.wau);

  const totalStudioWau = poolRows.reduce((s, x) => s + x.wau, 0);
  const nonTargetWau = poolRows.filter((x) => x.game_key !== targetKey).reduce((s, x) => s + x.wau, 0);

  return {
    ok: true,
    window_days: days,
    target_game_key: targetKey,
    total_studio_wau: totalStudioWau,
    non_target_wau: nonTargetWau,
    active_rule_count: allRules.filter((r) => r.enabled).length,
    galaxies,
    rules,
    opportunities,
    cannibalization_alerts: cannibalizationAlerts,
  };
}

// ============================================================================
// 7. AI 48h 作战决策卡（publishing_decision_cards，老板一键拍板）
// ============================================================================

export interface UpsertDecisionCardInput {
  game_key: string;
  date_key?: string;
  window_days?: number;
  verdict_level?: string;
  headline: string;
  summary?: Record<string, unknown>;
  actions?: PublishingDecisionAction[];
  gene_verdicts?: Array<Record<string, unknown>>;
  markdown?: string;
}

function mapDecisionCardRow(r: Record<string, unknown>): PublishingDecisionCardRecord {
  const parseArr = (raw: unknown): unknown[] => {
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string' && raw.trim()) {
      try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  };
  const statusRaw = String(r.approval_status || 'pending');
  const approvalStatus: 'pending' | 'approved' | 'rejected' =
    statusRaw === 'approved' || statusRaw === 'rejected' ? statusRaw : 'pending';
  const levelRaw = String(r.verdict_level || 'cold_start');
  const verdictLevel: 'cold_start' | 'growing' | 'scale_ready' =
    levelRaw === 'growing' || levelRaw === 'scale_ready' ? levelRaw : 'cold_start';
  return {
    id: Number(r.id),
    game_key: String(r.game_key || ''),
    date_key: String(r.date_key || ''),
    window_days: Number(r.window_days || 7),
    verdict_level: verdictLevel,
    headline: String(r.headline || ''),
    summary: parseJsonObject(r.summary_json),
    actions: parseArr(r.actions_json) as PublishingDecisionAction[],
    gene_verdicts: parseArr(r.gene_verdicts_json) as Array<Record<string, unknown>>,
    markdown: String(r.markdown || ''),
    approval_status: approvalStatus,
    approved_by: String(r.approved_by || ''),
    approved_note: String(r.approved_note || ''),
    approved_at: r.approved_at != null ? Number(r.approved_at) : null,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
}

export async function listPublishingDecisionCards(gameKey?: string, limit = 15): Promise<PublishingDecisionCardRecord[]> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const safeLimit = Math.max(1, Math.min(50, Math.round(limit)));
  if (gameKey) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      'SELECT * FROM publishing_decision_cards WHERE game_key = ? ORDER BY date_key DESC, updated_at DESC LIMIT ?',
      [resolveCanonicalGameKey(gameKey), safeLimit],
    );
    return rows.map((r) => mapDecisionCardRow(r as Record<string, unknown>));
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards ORDER BY date_key DESC, updated_at DESC LIMIT ?',
    [safeLimit],
  );
  return rows.map((r) => mapDecisionCardRow(r as Record<string, unknown>));
}

export async function upsertPublishingDecisionCard(
  input: UpsertDecisionCardInput,
): Promise<PublishingDecisionCardRecord> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const gk = resolveCanonicalGameKey(cleanStr(input.game_key, 32));
  if (!gk) throw new Error('game_key 不能为空');
  const dateKey = cleanStr(input.date_key || toShanghaiDateKey(Date.now()), 10);
  const windowDays = Math.max(1, Math.min(90, Number(input.window_days || 7)));
  const verdictLevel = ['cold_start', 'growing', 'scale_ready'].includes(String(input.verdict_level || ''))
    ? String(input.verdict_level)
    : 'cold_start';
  const headline = cleanStr(input.headline || '', 255);
  const summaryJson = JSON.stringify(input.summary || {});
  const actionsJson = JSON.stringify(input.actions || []);
  const geneJson = JSON.stringify(input.gene_verdicts || []);
  const markdown = String(input.markdown || '');
  const now = Date.now();

  await pool.query(
    `INSERT INTO publishing_decision_cards
      (game_key, date_key, window_days, verdict_level, headline, summary_json, actions_json,
       gene_verdicts_json, markdown, approval_status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
     ON DUPLICATE KEY UPDATE
       window_days = VALUES(window_days),
       verdict_level = VALUES(verdict_level),
       headline = VALUES(headline),
       summary_json = VALUES(summary_json),
       actions_json = VALUES(actions_json),
       gene_verdicts_json = VALUES(gene_verdicts_json),
       markdown = VALUES(markdown),
       updated_at = VALUES(updated_at)`,
    [gk, dateKey, windowDays, verdictLevel, headline, summaryJson, actionsJson, geneJson, markdown, now, now],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards WHERE game_key = ? AND date_key = ? LIMIT 1',
    [gk, dateKey],
  );
  return mapDecisionCardRow(rows[0] as Record<string, unknown>);
}

export async function reviewPublishingDecisionCard(input: {
  id: number;
  status: 'approved' | 'rejected' | 'pending';
  actor?: string;
  note?: string;
}): Promise<PublishingDecisionCardRecord | null> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const actor = cleanStr(input.actor || 'producer', 64);
  const note = cleanStr(input.note || '', 255);
  const approvedAt = input.status === 'pending' ? null : now;
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE publishing_decision_cards
        SET approval_status = ?, approved_by = ?, approved_note = ?, approved_at = ?, updated_at = ?
      WHERE id = ?`,
    [input.status, actor, note, approvedAt, now, Number(input.id)],
  );
  if (res.affectedRows === 0) return null;
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    'SELECT * FROM publishing_decision_cards WHERE id = ? LIMIT 1',
    [Number(input.id)],
  );
  return rows.length ? mapDecisionCardRow(rows[0] as Record<string, unknown>) : null;
}

// ============================================================================
// 8. 全公司 15 游发行大盘总览（老板视角默认首页，GET /api/publishing/portfolio）
// ============================================================================

function listDateKeysBetween(fromDate: string, toDate: string): string[] {
  const out: string[] = [];
  let cur = fromDate;
  for (let i = 0; i < 120 && cur <= toDate; i += 1) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

function toShanghaiHourKeyLocal(ts: number): string {
  const d = new Date(ts + 8 * 3600_000);
  return d.toISOString().slice(0, 13);
}

function inferGameKeyFromPostText(title: string, description: string): string {
  const blob = `${title} ${description}`.toLowerCase();
  for (const g of ALL_GAMES) {
    if (g.displayName && blob.includes(g.displayName.toLowerCase())) {
      return g.gameKey;
    }
  }
  if (/宋画|108将|忠义酒馆|听牌|豪赌聚义|少华/.test(blob)) return 'songjiang';
  if (/宋江|武松|高俅|扈三娘|梁山|水浒/.test(blob)) return 'biehuang';
  if (/别捞水果|水果|火锅/.test(blob)) return 'hotpot';
  if (/花花|花园|花艺/.test(blob)) return 'huahua';
  if (/扫荡菜场|菜场/.test(blob)) return 'jiancai';
  if (/灵宠|消消塔/.test(blob)) return 'petTower';
  if (/墨字|防线/.test(blob)) return 'blackrosa';
  return '';
}

function normalizeSocialPlatform(raw: unknown): PublisherPlatform {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'douyin' || s === 'kuaishou' || s === 'xiaohongshu' || s === 'bilibili') return s;
  return 'wx_channels';
}

export async function getPublishingPortfolioOverview(options?: {
  fromDate?: string;
  toDate?: string;
  days?: number;
}): Promise<PublishingPortfolioResponse> {
  await ensurePublishingTables();
  await initAttributionStorage();

  const nowMs = Date.now();
  const today = toShanghaiDateKey(nowMs);
  const yesterday = addDays(today, -1);
  const yStartTs = dateStartTs(yesterday);
  const tStartTs = dateStartTs(today);
  const tEndTs = dateEndTs(today);
  const elapsedTodayMs = Math.max(0, Math.min(86_400_000, nowMs - tStartTs));
  const ySameMomentTs = yStartTs + elapsedTodayMs;
  const currentHourCst = Number(toShanghaiHourKeyLocal(nowMs).slice(11, 13));

  const requestedDays = Math.max(1, Math.min(90, Number(options?.days) || 30));
  const toDate =
    options?.toDate && /^\d{4}-\d{2}-\d{2}$/.test(options.toDate) ? options.toDate : today;
  const fromDate =
    options?.fromDate && /^\d{4}-\d{2}-\d{2}$/.test(options.fromDate)
      ? options.fromDate
      : addDays(toDate, -(requestedDays - 1));

  const dateKeys = listDateKeysBetween(fromDate, toDate);
  const windowDays = Math.max(1, dateKeys.length);
  const prevToDate = addDays(fromDate, -1);
  const prevFromDate = addDays(prevToDate, -(windowDays - 1));
  const d1UpperDate = addDays(toDate, 1);

  const pool = await getMysqlPool();

  async function safeQuery(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    try {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
      return rows as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  }

  // 并行拉取全工作室 15 游全部核心数据源（单次汇总，含 48h 准实时脉搏）
  const [
    userGameRows,
    d1GameRows,
    prevNewRows,
    dailyUserRows,
    bizRows,
    ledgerCostRows,
    uaGroupRows,
    cpsCfgRows,
    cpsDailyRows,
    channelsAcctRows,
    channelsPendingRows,
    matrixRules,
    latestEventRows,
    latestAttrRows,
    pulseUaRows,
    pulseDailyRows,
    pulseYesterdayBizRows,
    recentSucceededJobs,
  ] = await Promise.all([
    // 1) 窗口内每款游戏新增 / 活跃 / 广告曝光 / 分享 / 估算收入
    safeQuery(
      `SELECT game_key,
              COUNT(DISTINCT CASE WHEN first_seen_date BETWEEN ? AND ? THEN user_key END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS active_users,
              SUM(CASE WHEN is_active = 1 THEN ad_show_cnt ELSE 0 END) AS ad_show_cnt,
              SUM(CASE WHEN is_active = 1 THEN IFNULL(share_cnt, 0) ELSE 0 END) AS share_cnt,
              ROUND(SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)), 4) AS est_rev_cny
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [fromDate, toDate, fromDate, toDate],
    ),
    // 2) 新客群组 D1 次留与纯新客估算变现
    safeQuery(
      `SELECT game_key,
              COUNT(*) AS cohort_users,
              SUM(d1_retained) AS d1_retained_users,
              ROUND(SUM(cohort_est_rev), 4) AS cohort_est_rev_cny
         FROM (
           SELECT game_key,
                  user_key,
                  MAX(CASE WHEN DATEDIFF(date_key, first_seen_date) = 1 AND is_active = 1 THEN 1 ELSE 0 END) AS d1_retained,
                  SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)) AS cohort_est_rev
             FROM analytics_user_daily
            WHERE first_seen_date BETWEEN ? AND ?
              AND date_key BETWEEN ? AND ?
            GROUP BY game_key, user_key
         ) t
        GROUP BY game_key`,
      [fromDate, toDate, fromDate, d1UpperDate],
    ),
    // 3) 上个等长周期新增（用于算环比涨跌）
    safeQuery(
      `SELECT game_key,
              COUNT(DISTINCT user_key) AS prev_new_users
         FROM analytics_user_daily
        WHERE first_seen_date BETWEEN ? AND ?
          AND date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [prevFromDate, prevToDate, prevFromDate, prevToDate],
    ),
    // 4) 全公司每日新增 & 每日活跃曲线
    safeQuery(
      `SELECT date_key,
              COUNT(DISTINCT CASE WHEN first_seen_date = date_key THEN CONCAT(game_key, '#', user_key) END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN CONCAT(game_key, '#', user_key) END) AS active_users
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY date_key
        ORDER BY date_key ASC`,
      [fromDate, toDate],
    ),
    // 5) 全公司财务真值（微信 + 抖音实结广告收入 + 付费买量消耗）
    safeQuery(
      `SELECT game_key,
              date_key,
              ROUND(SUM(IFNULL(wechat_ad_revenue_cny, 0)), 4) AS wechat_rev,
              ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 4) AS douyin_rev,
              ROUND(SUM(IFNULL(spend_cny, 0)), 4) AS paid_spend
         FROM business_daily_inputs
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key, date_key`,
      [fromDate, toDate],
    ),
    // 6) 全渠道非买量成本台账（视频号加热 / 达人费 / KOC / CPS 分成）
    safeQuery(
      `SELECT game_key, date_key, channel_group, ROUND(SUM(cost_cny), 2) AS total_cost
         FROM channel_cost_ledger
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key, date_key, channel_group`,
      [fromDate, toDate],
    ),
    // 7) 全公司新客流量来源归因聚合（严格与窗口新增口径对齐，确保右图渠道合计 === 全公司总新增）
    safeQuery(
      `SELECT ua.game_key,
              ua.channel_group,
              ua.provider,
              ua.channel,
              ua.launch_scene,
              ua.attribution_type,
              CASE WHEN ua.click_id IS NOT NULL AND ua.click_id <> '' THEN 1 ELSE 0 END AS has_click,
              CASE WHEN ua.gdt_vid IS NOT NULL AND ua.gdt_vid <> '' THEN 1 ELSE 0 END AS has_gdt,
              COUNT(DISTINCT ua.user_key) AS users
         FROM user_attribution ua
        INNER JOIN (
          SELECT DISTINCT game_key, user_key
            FROM analytics_user_daily
           WHERE first_seen_date BETWEEN ? AND ?
             AND date_key BETWEEN ? AND ?
        ) nu
           ON nu.game_key = ua.game_key AND nu.user_key = ua.user_key
        GROUP BY ua.game_key, ua.channel_group, ua.provider, ua.channel, ua.launch_scene, ua.attribution_type, has_click, has_gdt`,
      [fromDate, toDate, fromDate, toDate],
    ),
    // 8) 全游微信 CPS 开通配置
    safeQuery(`SELECT game_key, scenes_json FROM wx_cps_game_configs`),
    // 9) 全游微信 CPS 每日表现
    safeQuery(
      `SELECT game_key,
              scene,
              SUM(reg_new_users) AS reg_new_users,
              ROUND(SUM(total_revenue_cny), 4) AS total_revenue_cny,
              SUM(video_plays) AS video_plays
         FROM wx_cps_daily_metrics
        WHERE date_key BETWEEN ? AND ?
          AND scene IN ('all', 'shortvideo')
        GROUP BY game_key, scene`,
      [fromDate, toDate],
    ),
    // 10) 五平台官方账号与近期播放
    safeQuery(
      `SELECT platform, account_key, nickname, fans_count, feeds_count, session_alive, recent_posts_json
         FROM wx_channels_accounts`,
    ),
    // 11) 待老板审核的视频号成片队列
    safeQuery(
      `SELECT game_key, COUNT(1) AS pending_cnt
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video' AND status = 'pending_review'
        GROUP BY game_key`,
    ),
    // 12) 15 游矩阵互推生效规则
    listMatrixCrossPromoRules({ enabledOnly: true }).catch(() => [] as MatrixCrossPromoRuleRecord[]),
    // 13) 实时埋点最近入库时间（确认 5 分钟链路新鲜度）
    safeQuery(
      `SELECT MAX(event_ts) AS last_event_ts FROM analytics_events WHERE event_ts >= ?`,
      [yStartTs],
    ),
    // 14) 最近归因重算时间（确认 15 分钟链路新鲜度）
    safeQuery(`SELECT MAX(updated_at) AS last_attr_ts FROM user_attribution`),
    // 15) 近 48h（昨天 00:00 → 今天 23:59 CST）逐人归因流水（用于按小时脉冲、搜一搜与今日/昨日同比）
    safeQuery(
      `SELECT game_key,
              user_key,
              first_seen_ts,
              channel_group,
              provider,
              channel,
              launch_scene,
              attribution_type,
              CASE WHEN click_id IS NOT NULL AND click_id <> '' THEN 1 ELSE 0 END AS has_click,
              CASE WHEN gdt_vid IS NOT NULL AND gdt_vid <> '' THEN 1 ELSE 0 END AS has_gdt
         FROM user_attribution
        WHERE first_seen_ts BETWEEN ? AND ?`,
      [yStartTs, tEndTs],
    ),
    // 16) 今天 & 昨天全游戏活跃与当日估算收入
    safeQuery(
      `SELECT game_key,
              date_key,
              COUNT(DISTINCT CASE WHEN first_seen_date = date_key THEN user_key END) AS new_users,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS active_users,
              ROUND(SUM(ad_revenue_estimated_cny + IFNULL(iap_revenue_cny, 0)), 4) AS est_rev_cny
         FROM analytics_user_daily
        WHERE date_key IN (?, ?)
        GROUP BY game_key, date_key`,
      [yesterday, today],
    ),
    // 17) 昨日（T-1）官方实结广告收入（微信 + 抖音）
    safeQuery(
      `SELECT game_key,
              ROUND(SUM(IFNULL(wechat_ad_revenue_cny, 0) + IFNULL(douyin_ad_revenue_cny, 0)), 4) AS real_rev
         FROM business_daily_inputs
        WHERE date_key = ?
        GROUP BY game_key`,
      [yesterday],
    ),
    // 18) 近 14 天已成功发布的社媒任务（用于将播放量精准映射回对应游戏）
    safeQuery(
      `SELECT platform, game_key, short_title, published_feed_id, finished_at
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
          AND status = 'succeeded'
          AND finished_at >= ?
        ORDER BY finished_at DESC
        LIMIT 80`,
      [nowMs - 14 * 86_400_000],
    ),
  ]);

  // ── 索引映射 ────────────────────────────────────────────────────────────────
  const userByGame = new Map<
    string,
    { newUsers: number; activeUsers: number; adShowCnt: number; shareCnt: number; estRev: number }
  >();
  for (const r of userGameRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cur = userByGame.get(gk) || {
      newUsers: 0,
      activeUsers: 0,
      adShowCnt: 0,
      shareCnt: 0,
      estRev: 0,
    };
    cur.newUsers += Number(r.new_users || 0);
    cur.activeUsers += Number(r.active_users || 0);
    cur.adShowCnt += Number(r.ad_show_cnt || 0);
    cur.shareCnt += Number(r.share_cnt || 0);
    cur.estRev += Number(r.est_rev_cny || 0);
    userByGame.set(gk, cur);
  }

  const d1ByGame = new Map<string, { cohort: number; retained: number; cohortEstRev: number }>();
  for (const r of d1GameRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cur = d1ByGame.get(gk) || { cohort: 0, retained: 0, cohortEstRev: 0 };
    cur.cohort += Number(r.cohort_users || 0);
    cur.retained += Number(r.d1_retained_users || 0);
    cur.cohortEstRev += Number(r.cohort_est_rev_cny || 0);
    d1ByGame.set(gk, cur);
  }

  const prevNewByGame = new Map<string, number>();
  for (const r of prevNewRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    prevNewByGame.set(gk, (prevNewByGame.get(gk) || 0) + Number(r.prev_new_users || 0));
  }

  // 每日大盘曲线桶
  const dailyMap = new Map<string, PublishingPortfolioDailyPoint>();
  for (const dk of dateKeys) {
    dailyMap.set(dk, {
      date_key: dk,
      new_users: 0,
      active_users: 0,
      wechat_revenue_cny: 0,
      douyin_revenue_cny: 0,
      real_revenue_cny: 0,
      total_cost_cny: 0,
    });
  }
  for (const r of dailyUserRows) {
    const dk = cleanStr(r.date_key, 10);
    const pt = dailyMap.get(dk);
    if (!pt) continue;
    pt.new_users += Number(r.new_users || 0);
    pt.active_users += Number(r.active_users || 0);
  }

  // 真实收入 & 付费消耗（按游戏 + 按天）
  const bizByGame = new Map<string, { wxRev: number; dyRev: number; paidSpend: number }>();
  let studioWxRev = 0;
  let studioDyRev = 0;
  let studioPaidSpend = 0;
  for (const r of bizRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const wx = Number(r.wechat_rev || 0);
    const dy = Number(r.douyin_rev || 0);
    const sp = Number(r.paid_spend || 0);
    studioWxRev += wx;
    studioDyRev += dy;
    studioPaidSpend += sp;
    const cur = bizByGame.get(gk) || { wxRev: 0, dyRev: 0, paidSpend: 0 };
    cur.wxRev += wx;
    cur.dyRev += dy;
    cur.paidSpend += sp;
    bizByGame.set(gk, cur);

    const pt = dailyMap.get(dk);
    if (pt) {
      pt.wechat_revenue_cny = round2(pt.wechat_revenue_cny + wx);
      pt.douyin_revenue_cny = round2(pt.douyin_revenue_cny + dy);
      pt.real_revenue_cny = round2(pt.wechat_revenue_cny + pt.douyin_revenue_cny);
      pt.total_cost_cny = round2(pt.total_cost_cny + sp);
    }
  }

  // 非买量成本台账（按游戏 + 按渠道组 + 按天）
  const ledgerCostByGame = new Map<string, number>();
  const ledgerCostByChannel = new Map<ChannelGroup, number>();
  let studioLedgerCost = 0;
  for (const r of ledgerCostRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const grp = normalizeChannelGroup(r.channel_group) || 'creator_content';
    const cost = Number(r.total_cost || 0);
    studioLedgerCost += cost;
    ledgerCostByGame.set(gk, (ledgerCostByGame.get(gk) || 0) + cost);
    ledgerCostByChannel.set(grp, (ledgerCostByChannel.get(grp) || 0) + cost);
    const pt = dailyMap.get(dk);
    if (pt) pt.total_cost_cny = round2(pt.total_cost_cny + cost);
  }

  // 7 大流量来源聚合 + 10 维细分实时来源聚合（把「主动搜一搜」独立拆出）
  const channelByGame = new Map<string, Map<ChannelGroup, number>>();
  const studioChannelUsers = new Map<ChannelGroup, number>();
  for (const grp of CHANNEL_GROUP_ORDER) studioChannelUsers.set(grp, 0);

  const studioGranularUsers = new Map<GranularTrafficSourceKey, number>();
  const granularGameCounts = new Map<GranularTrafficSourceKey, Map<string, number>>();
  for (const sk of GRANULAR_SOURCE_ORDER) {
    studioGranularUsers.set(sk, 0);
    granularGameCounts.set(sk, new Map());
  }

  for (const r of uaGroupRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const attrInput = {
      channelGroup: cleanStr(r.channel_group, 32),
      provider: cleanStr(r.provider, 64),
      channel: cleanStr(r.channel, 64),
      launchScene: cleanStr(r.launch_scene, 64),
      clickId: Number(r.has_click || 0) ? '1' : '',
      gdtVid: Number(r.has_gdt || 0) ? '1' : '',
      attributionType: cleanStr(r.attribution_type, 32),
    };
    const grp = classifyChannelGroup(attrInput);
    const granularKey = classifyGranularTrafficSource(attrInput);
    const cnt = Number(r.users || 0);
    if (cnt <= 0) continue;
    studioChannelUsers.set(grp, (studioChannelUsers.get(grp) || 0) + cnt);
    studioGranularUsers.set(granularKey, (studioGranularUsers.get(granularKey) || 0) + cnt);
    const gCounts = granularGameCounts.get(granularKey)!;
    gCounts.set(gk, (gCounts.get(gk) || 0) + cnt);

    let gm = channelByGame.get(gk);
    if (!gm) {
      gm = new Map<ChannelGroup, number>();
      channelByGame.set(gk, gm);
    }
    gm.set(grp, (gm.get(grp) || 0) + cnt);
  }

  // CPS 开关与数据
  const cpsCfgByGame = new Map<string, { enabled: boolean; effectiveFrom: string; pendingTomorrow: boolean }>();
  for (const r of cpsCfgRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const parsed = parseJsonObject(r.scenes_json);
    const fuwu = parseJsonObject(parsed.fuwu);
    const sv = parseJsonObject(parsed.shortvideo);
    const oa = parseJsonObject(parsed.public_account);
    const enabled = Boolean(fuwu.open || sv.open || oa.open);
    const effCandidates = [fuwu.effective_from, sv.effective_from, oa.effective_from]
      .map((x) => cleanStr(x, 32))
      .filter(Boolean)
      .sort();
    const effectiveFrom = effCandidates[0] || '';
    const pendingTomorrow = Boolean(enabled && effectiveFrom && effectiveFrom > today);
    cpsCfgByGame.set(gk, { enabled, effectiveFrom, pendingTomorrow });
  }

  const cpsMetricsByGame = new Map<string, { newUsers: number; rev: number; svPlays: number }>();
  for (const r of cpsDailyRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const scene = cleanStr(r.scene, 24);
    const cur = cpsMetricsByGame.get(gk) || { newUsers: 0, rev: 0, svPlays: 0 };
    if (scene === 'all') {
      cur.newUsers += Number(r.reg_new_users || 0);
      cur.rev += Number(r.total_revenue_cny || 0);
    } else if (scene === 'shortvideo') {
      cur.svPlays += Number(r.video_plays || 0);
    }
    cpsMetricsByGame.set(gk, cur);
  }

  // 官方视频号账号状态与待审队列
  let officialAccountAlive = false;
  let officialFansCount = 0;
  let officialFeedsCount = 0;
  let officialVideoPlays = 0;
  for (const r of channelsAcctRows) {
    if (Number(r.session_alive || 0)) officialAccountAlive = true;
    officialFansCount += Number(r.fans_count || 0);
    officialFeedsCount += Number(r.feeds_count || 0);
    if (r.recent_posts_json) {
      try {
        const posts =
          typeof r.recent_posts_json === 'string'
            ? (JSON.parse(r.recent_posts_json) as Array<Record<string, unknown>>)
            : (r.recent_posts_json as Array<Record<string, unknown>>);
        if (Array.isArray(posts)) {
          for (const p of posts) officialVideoPlays += Number(p?.play_count || 0);
        }
      } catch {
        // ignore malformed json
      }
    }
  }

  const pendingByGame = new Map<string, number>();
  let totalPendingReviews = 0;
  for (const r of channelsPendingRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const cnt = Number(r.pending_cnt || 0);
    pendingByGame.set(gk, (pendingByGame.get(gk) || 0) + cnt);
    totalPendingReviews += cnt;
  }

  // 矩阵互推规则计数
  const outboundMatrixByGame = new Map<string, number>();
  const inboundMatrixByGame = new Map<string, number>();
  for (const rule of matrixRules) {
    if (!rule.enabled) continue;
    outboundMatrixByGame.set(
      rule.source_game_key,
      (outboundMatrixByGame.get(rule.source_game_key) || 0) + 1,
    );
    inboundMatrixByGame.set(
      rule.target_game_key,
      (inboundMatrixByGame.get(rule.target_game_key) || 0) + 1,
    );
  }

  // ── 组装 15 游发行战力总表 ──────────────────────────────────────────────────
  const galaxyLabelMap = new Map(STUDIO_GALAXIES.map((g) => [g.id, g.shortLabel]));
  const games: PublishingPortfolioGameRow[] = ALL_GAMES.map((g) => {
    const gk = g.gameKey;
    const galaxy = resolveGameGalaxy(gk);
    const u = userByGame.get(gk) || { newUsers: 0, activeUsers: 0, adShowCnt: 0, shareCnt: 0, estRev: 0 };
    const d1 = d1ByGame.get(gk) || { cohort: 0, retained: 0, cohortEstRev: 0 };
    const prevNew = prevNewByGame.get(gk) || 0;
    const biz = bizByGame.get(gk) || { wxRev: 0, dyRev: 0, paidSpend: 0 };
    const extraCost = ledgerCostByGame.get(gk) || 0;
    const totalCost = round2(biz.paidSpend + extraCost);

    const realRev = round2(biz.wxRev + biz.dyRev);
    const estRev = round2(u.estRev);
    const totalRev = realRev > 0 ? realRev : estRev;
    const revSource: 'real' | 'estimated' | 'none' =
      realRev > 0 ? 'real' : estRev > 0 ? 'estimated' : 'none';

    const newUsersDeltaPct =
      prevNew >= 5 ? round4((u.newUsers - prevNew) / prevNew) : null;
    const avgDailyNew = round2(u.newUsers / windowDays);
    const d1Rate = d1.cohort >= 5 ? round4(d1.retained / d1.cohort) : null;

    // 大白话盈利效率：每 100 名新客赚多少钱（样本 >= 5 才给值，防止 1 个人拉爆误导）
    const revPer100New = u.newUsers >= 5 ? round2((totalRev / u.newUsers) * 100) : null;
    const cohortEstPer100New =
      d1.cohort >= 5 && d1.cohortEstRev > 0 ? round2((d1.cohortEstRev / d1.cohort) * 100) : null;

    const cpsCfg = cpsCfgByGame.get(gk) || { enabled: false, effectiveFrom: '', pendingTomorrow: false };
    const cpsM = cpsMetricsByGame.get(gk) || { newUsers: 0, rev: 0, svPlays: 0 };

    // 最大流量来源
    const chMap = channelByGame.get(gk);
    let dominantGroup: ChannelGroup = 'organic_other';
    let dominantCount = 0;
    let totalAttrUsers = 0;
    if (chMap && chMap.size > 0) {
      for (const [grp, cnt] of chMap.entries()) {
        totalAttrUsers += cnt;
        if (cnt > dominantCount) {
          dominantCount = cnt;
          dominantGroup = grp;
        }
      }
    }
    const dominantShare = totalAttrUsers > 0 ? round4(dominantCount / totalAttrUsers) : null;

    // 老板一眼看懂的 4 档发行动作建议
    const effRevPer100 = revPer100New ?? cohortEstPer100New;
    const realRevScaleThreshold = Math.max(15, windowDays * 0.6);
    const d1PctLabel = d1Rate !== null ? `${(d1Rate * 100).toFixed(1)}%` : '样本积攒中';

    let verdict: PortfolioExposureVerdict = 'watch';
    let verdictLabel = '⏸ 暂缓观望';
    let verdictReason = `近 ${windowDays} 天暂无新增与收入，暂不分配发行精力。`;

    if (
      ((u.newUsers >= 50 || u.activeUsers >= 120) &&
        effRevPer100 !== null &&
        effRevPer100 >= 5 &&
        realRev >= realRevScaleThreshold) ||
      (realRev >= realRevScaleThreshold * 2 && (effRevPer100 === null || effRevPer100 >= 4))
    ) {
      verdict = 'scale_now';
      verdictLabel = '🔥 主力放大';
      verdictReason = `每100名新客约赚 ¥${(effRevPer100 ?? 0).toFixed(1)}，次留 ${d1PctLabel}，实结收入 ¥${realRev.toFixed(2)}；变现效率已跑通，优先把短视频/矩阵/达人曝光集中给它！`;
    } else if (
      (u.newUsers >= 30 || u.activeUsers >= 80) &&
      effRevPer100 !== null &&
      effRevPer100 < 5
    ) {
      verdict = 'fix_monetization';
      verdictLabel = '🧪 先调变现';
      verdictReason = `近 ${windowDays} 天有 ${u.activeUsers} 活跃 / ${u.newUsers} 新增，但每100名新客仅赚 ¥${effRevPer100.toFixed(1)}（广告触发偏弱）；建议先调激励广告位，同时把老客矩阵导给主力游戏。`;
    } else if (
      u.newUsers > 0 ||
      u.activeUsers > 0 ||
      cpsCfg.enabled ||
      (pendingByGame.get(gk) || 0) > 0
    ) {
      verdict = 'cold_start';
      verdictLabel = '🌱 冷启待点火';
      verdictReason =
        effRevPer100 !== null && effRevPer100 >= 5
          ? `近 ${windowDays} 天仅 ${u.newUsers} 新增（日均 ${avgDailyNew} 人），但每100新客约赚 ¥${effRevPer100.toFixed(1)} 效率不差；适合用短视频/矩阵先测试 100 名种子玩家验证放量潜力。`
          : `近 ${windowDays} 天新增 ${u.newUsers} 人（日均 ${avgDailyNew} 人），尚未起量；先通过 1 批短视频或矩阵互推测试 100 名种子玩家再看赚钱效率。`;
    }

    return {
      game_key: gk,
      display_name: g.displayName,
      galaxy,
      galaxy_label: galaxyLabelMap.get(galaxy) || '轻度休闲群',
      wechat_app_id: g.wechatAppId || '',
      new_users: u.newUsers,
      prev_new_users: prevNew,
      new_users_delta_pct: newUsersDeltaPct,
      avg_daily_new: avgDailyNew,
      active_users: u.activeUsers,
      d1_cohort_users: d1.cohort,
      d1_retained_users: d1.retained,
      d1_retention_rate: d1Rate,
      ad_show_cnt: u.adShowCnt,
      share_cnt: u.shareCnt,
      wechat_revenue_cny: round2(biz.wxRev),
      douyin_revenue_cny: round2(biz.dyRev),
      real_revenue_cny: realRev,
      estimated_revenue_cny: estRev,
      total_revenue_cny: totalRev,
      revenue_source: revSource,
      rev_per_100_new_cny: revPer100New,
      cohort_est_per_100_new_cny: cohortEstPer100New,
      total_cost_cny: totalCost,
      cps_enabled: cpsCfg.enabled,
      cps_pending_tomorrow: cpsCfg.pendingTomorrow,
      cps_effective_from: cpsCfg.effectiveFrom,
      cps_new_users: cpsM.newUsers,
      cps_revenue_cny: round2(cpsM.rev),
      cps_sv_plays: cpsM.svPlays,
      dominant_channel_group: dominantGroup,
      dominant_channel_label: CHANNEL_GROUP_META[dominantGroup]?.shortLabel || '自然/复访',
      dominant_channel_share: dominantShare,
      pending_video_reviews: pendingByGame.get(gk) || 0,
      active_outbound_matrix_rules: outboundMatrixByGame.get(gk) || 0,
      active_inbound_matrix_rules: inboundMatrixByGame.get(gk) || 0,
      exposure_verdict: verdict,
      verdict_label: verdictLabel,
      verdict_reason: verdictReason,
    };
  });

  // 默认按「发行优先级档位 → 真实收入降序 → 活跃人数降序」排序
  const verdictOrder: Record<PortfolioExposureVerdict, number> = {
    scale_now: 0,
    fix_monetization: 1,
    cold_start: 2,
    watch: 3,
  };
  games.sort((a, b) => {
    const vd = verdictOrder[a.exposure_verdict] - verdictOrder[b.exposure_verdict];
    if (vd !== 0) return vd;
    if (b.real_revenue_cny !== a.real_revenue_cny) return b.real_revenue_cny - a.real_revenue_cny;
    if (b.active_users !== a.active_users) return b.active_users - a.active_users;
    return b.new_users - a.new_users;
  });

  // ── 全公司汇总指标 ──────────────────────────────────────────────────────────
  const totalNewUsers = games.reduce((s, x) => s + x.new_users, 0);
  const prevTotalNewUsers = games.reduce((s, x) => s + x.prev_new_users, 0);
  const totalActiveUsers = games.reduce((s, x) => s + x.active_users, 0);
  const totalD1Cohort = games.reduce((s, x) => s + x.d1_cohort_users, 0);
  const totalD1Retained = games.reduce((s, x) => s + x.d1_retained_users, 0);
  const totalShareCnt = games.reduce((s, x) => s + x.share_cnt, 0);
  const totalRealRev = round2(studioWxRev + studioDyRev);
  const totalEstRev = round2(games.reduce((s, x) => s + x.estimated_revenue_cny, 0));
  const totalRev = totalRealRev > 0 ? totalRealRev : totalEstRev;
  const totalCost = round2(studioPaidSpend + studioLedgerCost);

  const cpsEnabledGames = games.filter((g) => g.cps_enabled).length;
  const cpsActiveGames = games.filter((g) => g.cps_new_users > 0 || g.cps_revenue_cny > 0).length;
  const cpsNewUsers = games.reduce((s, x) => s + x.cps_new_users, 0);
  const cpsRev = round2(games.reduce((s, x) => s + x.cps_revenue_cny, 0));
  const cpsSvPlays = games.reduce((s, x) => s + x.cps_sv_plays, 0);

  const scaleNowGames = games.filter((g) => g.exposure_verdict === 'scale_now');
  const fixMonGames = games.filter((g) => g.exposure_verdict === 'fix_monetization');
  const coldStartGames = games.filter((g) => g.exposure_verdict === 'cold_start');

  // 若归因覆盖人数小于窗口总新增，把未落入 user_attribution 的自然新增补齐到 organic_other / unknown_missing_scene，确保渠道图总数 === 全公司总新增
  let studioAttrTotal = 0;
  for (const cnt of studioChannelUsers.values()) studioAttrTotal += cnt;
  if (totalNewUsers > studioAttrTotal) {
    const gap = totalNewUsers - studioAttrTotal;
    studioChannelUsers.set('organic_other', (studioChannelUsers.get('organic_other') || 0) + gap);
    studioGranularUsers.set(
      'unknown_missing_scene',
      (studioGranularUsers.get('unknown_missing_scene') || 0) + gap,
    );
    studioAttrTotal = totalNewUsers;
  }

  const displayNameByKey = new Map(ALL_GAMES.map((g) => [g.gameKey, g.displayName]));
  const granularSources: PublishingGranularSourceRow[] = GRANULAR_SOURCE_ORDER.map((sk) => {
    const users = studioGranularUsers.get(sk) || 0;
    const meta = GRANULAR_SOURCE_META[sk];
    const gMap = granularGameCounts.get(sk) || new Map<string, number>();
    const topGames = [...gMap.entries()]
      .filter(([, c]) => c > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([gk, c]) => ({
        game_key: gk,
        display_name: displayNameByKey.get(gk) || gk,
        users: c,
      }));
    return {
      source_key: sk,
      label: meta.label,
      short_label: meta.shortLabel,
      color: meta.color,
      description: meta.description,
      highlight: meta.highlight,
      new_users: users,
      share_pct: studioAttrTotal > 0 ? round4(users / studioAttrTotal) : 0,
      top_games: topGames,
    };
  }).sort((a, b) => b.new_users - a.new_users);

  // ── 48h 准实时转化脉搏（永远锚定今天+昨天，不受 30 天时间窗稀释） ──────────────
  const hourlyMap = new Map<string, PublishingHourlyPulsePoint>();
  for (let h = 0; h < 24; h += 1) {
    const hh = String(h).padStart(2, '0');
    const hk = `${yesterday}T${hh}`;
    hourlyMap.set(hk, {
      hour_key: hk,
      label: `昨 ${hh}:00`,
      new_users: 0,
      wx_search_users: 0,
      creator_or_code_users: 0,
      cps_matrix_users: 0,
    });
  }
  for (let h = 0; h <= currentHourCst; h += 1) {
    const hh = String(h).padStart(2, '0');
    const hk = `${today}T${hh}`;
    hourlyMap.set(hk, {
      hour_key: hk,
      label: `今 ${hh}:00`,
      new_users: 0,
      wx_search_users: 0,
      creator_or_code_users: 0,
      cps_matrix_users: 0,
    });
  }

  let pulseTodayNewAttr = 0;
  let pulseYesterdaySameHourNew = 0;
  let pulseYesterdayFullNewAttr = 0;
  let pulseTodayWxSearch = 0;
  let pulseYesterdayWxSearch = 0;
  let pulseTodayCreatorCode = 0;
  let pulseYesterdayCreatorCode = 0;
  let pulseMissingScene48h = 0;
  let pulseTotalUsers48h = 0;

  interface GamePulseAcc {
    todayNew: number;
    yesterdayNew: number;
    todayActive: number;
    yesterdayActive: number;
    todayWxSearch: number;
    yesterdayWxSearch: number;
    codeOrCreator48h: number;
    cps48h: number;
    matrix48h: number;
    missingScene48h: number;
    estRevToday: number;
    realRevYesterday: number;
    sourceCounts: Map<GranularTrafficSourceKey, number>;
  }
  const gamePulseAcc = new Map<string, GamePulseAcc>();
  const ensureGamePulse = (gk: string): GamePulseAcc => {
    let acc = gamePulseAcc.get(gk);
    if (!acc) {
      acc = {
        todayNew: 0,
        yesterdayNew: 0,
        todayActive: 0,
        yesterdayActive: 0,
        todayWxSearch: 0,
        yesterdayWxSearch: 0,
        codeOrCreator48h: 0,
        cps48h: 0,
        matrix48h: 0,
        missingScene48h: 0,
        estRevToday: 0,
        realRevYesterday: 0,
        sourceCounts: new Map(),
      };
      gamePulseAcc.set(gk, acc);
    }
    return acc;
  };

  for (const r of pulseUaRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const ts = Number(r.first_seen_ts || 0);
    if (!ts) continue;
    const sceneRaw = cleanStr(r.launch_scene, 64);
    const sk = classifyGranularTrafficSource({
      channelGroup: cleanStr(r.channel_group, 32),
      provider: cleanStr(r.provider, 64),
      channel: cleanStr(r.channel, 64),
      launchScene: sceneRaw,
      clickId: Number(r.has_click || 0) ? '1' : '',
      gdtVid: Number(r.has_gdt || 0) ? '1' : '',
      attributionType: cleanStr(r.attribution_type, 32),
    });

    const isToday = ts >= tStartTs && ts <= tEndTs;
    const isYesterday = ts >= yStartTs && ts < tStartTs;
    const acc = ensureGamePulse(gk);
    acc.sourceCounts.set(sk, (acc.sourceCounts.get(sk) || 0) + 1);
    pulseTotalUsers48h += 1;
    if (!sceneRaw || sceneRaw === '0') {
      pulseMissingScene48h += 1;
      acc.missingScene48h += 1;
    }

    if (isToday) {
      pulseTodayNewAttr += 1;
      acc.todayNew += 1;
      if (sk === 'wx_search') {
        pulseTodayWxSearch += 1;
        acc.todayWxSearch += 1;
      }
      if (sk === 'creator_and_code') {
        pulseTodayCreatorCode += 1;
        acc.codeOrCreator48h += 1;
      }
    } else if (isYesterday) {
      pulseYesterdayFullNewAttr += 1;
      acc.yesterdayNew += 1;
      if (ts <= ySameMomentTs) pulseYesterdaySameHourNew += 1;
      if (sk === 'wx_search') {
        pulseYesterdayWxSearch += 1;
        acc.yesterdayWxSearch += 1;
      }
      if (sk === 'creator_and_code') {
        pulseYesterdayCreatorCode += 1;
        acc.codeOrCreator48h += 1;
      }
    }
    if (sk === 'cps_partner') acc.cps48h += 1;
    if (sk === 'studio_matrix') acc.matrix48h += 1;

    const hk = toShanghaiHourKeyLocal(ts);
    const bucket = hourlyMap.get(hk);
    if (bucket) {
      bucket.new_users += 1;
      if (sk === 'wx_search') bucket.wx_search_users += 1;
      if (sk === 'creator_and_code') bucket.creator_or_code_users += 1;
      if (sk === 'cps_partner' || sk === 'studio_matrix') bucket.cps_matrix_users += 1;
    }
  }

  let pulseTodayActive = 0;
  let pulseYesterdayActive = 0;
  let pulseTodayEstRev = 0;
  let pulseTodayNewDaily = 0;
  let pulseYesterdayNewDaily = 0;
  for (const r of pulseDailyRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const dk = cleanStr(r.date_key, 10);
    const nu = Number(r.new_users || 0);
    const au = Number(r.active_users || 0);
    const est = Number(r.est_rev_cny || 0);
    const acc = ensureGamePulse(gk);
    if (dk === today) {
      pulseTodayActive += au;
      pulseTodayEstRev += est;
      pulseTodayNewDaily += nu;
      acc.todayActive += au;
      acc.estRevToday = round2(acc.estRevToday + est);
      if (nu > acc.todayNew) acc.todayNew = nu;
    } else if (dk === yesterday) {
      pulseYesterdayActive += au;
      pulseYesterdayNewDaily += nu;
      acc.yesterdayActive += au;
      if (nu > acc.yesterdayNew) acc.yesterdayNew = nu;
    }
  }

  let pulseYesterdayRealRev = 0;
  for (const r of pulseYesterdayBizRows) {
    const gk = resolveCanonicalGameKey(cleanStr(r.game_key, 32));
    const rev = Number(r.real_rev || 0);
    pulseYesterdayRealRev += rev;
    const acc = ensureGamePulse(gk);
    acc.realRevYesterday = round2(acc.realRevYesterday + rev);
  }

  const gamePulse48h: PublishingGamePulse48hRow[] = ALL_GAMES.map((g) => {
    const acc = gamePulseAcc.get(g.gameKey);
    if (!acc) return null;
    const total48 = acc.todayNew + acc.yesterdayNew + acc.todayActive + acc.yesterdayActive + acc.realRevYesterday;
    if (total48 <= 0) return null;
    let topSource: GranularTrafficSourceKey = 'unknown_missing_scene';
    let topCnt = -1;
    for (const [sk, c] of acc.sourceCounts.entries()) {
      if (c > topCnt) {
        topCnt = c;
        topSource = sk;
      }
    }
    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      today_new: acc.todayNew,
      yesterday_new: acc.yesterdayNew,
      today_active: acc.todayActive,
      yesterday_active: acc.yesterdayActive,
      today_wx_search: acc.todayWxSearch,
      yesterday_wx_search: acc.yesterdayWxSearch,
      code_or_creator_48h: acc.codeOrCreator48h,
      cps_48h: acc.cps48h,
      matrix_48h: acc.matrix48h,
      missing_scene_48h: acc.missingScene48h,
      top_source_label: topCnt > 0 ? GRANULAR_SOURCE_META[topSource].shortLabel : '—',
      est_rev_today_cny: round2(acc.estRevToday),
      real_rev_yesterday_cny: round2(acc.realRevYesterday),
    };
  })
    .filter((x): x is PublishingGamePulse48hRow => x !== null)
    .sort((a, b) => {
      const aScore = a.today_new * 3 + a.yesterday_new + a.today_wx_search * 2;
      const bScore = b.today_new * 3 + b.yesterday_new + b.today_wx_search * 2;
      if (bScore !== aScore) return bScore - aScore;
      return b.today_active + b.yesterday_active - (a.today_active + a.yesterday_active);
    });

  // 组装近 72h 各平台已发作品 ↔ 对应游戏 48h 搜一搜 & 新增对照
  const feedToGame = new Map<string, string>();
  const titleToGame = new Map<string, string>();
  for (const j of recentSucceededJobs) {
    const gk = resolveCanonicalGameKey(cleanStr(j.game_key, 32));
    const fid = cleanStr(j.published_feed_id, 191);
    const st = cleanStr(j.short_title, 128);
    if (fid) feedToGame.set(fid, gk);
    if (st) titleToGame.set(st, gk);
  }
  const recentPosts48h: PublishingRecentPostRow[] = [];
  const postCutoffMs = nowMs - 7 * 86_400_000;
  for (const r of channelsAcctRows) {
    const plat = normalizeSocialPlatform(r.platform);
    const nickname = cleanStr(r.nickname, 128) || cleanStr(r.account_key, 64);
    if (!r.recent_posts_json) continue;
    try {
      const posts =
        typeof r.recent_posts_json === 'string'
          ? (JSON.parse(r.recent_posts_json) as Array<Record<string, unknown>>)
          : (r.recent_posts_json as Array<Record<string, unknown>>);
      if (!Array.isArray(posts)) continue;
      for (const p of posts) {
        const ctRaw = Number(p?.create_time || 0);
        const ctMs = ctRaw > 0 && ctRaw < 1e12 ? ctRaw * 1000 : ctRaw;
        if (ctMs > 0 && ctMs < postCutoffMs) continue;
        const fid = cleanStr(p?.feed_id, 191);
        const title = cleanStr(p?.title, 160) || cleanStr(p?.description, 160).slice(0, 48);
        const desc = cleanStr(p?.description, 300);
        if (!title && !fid) continue;
        const inferredGk =
          feedToGame.get(fid) ||
          titleToGame.get(title) ||
          inferGameKeyFromPostText(title, desc);
        const gp = inferredGk ? gamePulseAcc.get(inferredGk) : undefined;
        recentPosts48h.push({
          platform: plat,
          account_nickname: nickname,
          feed_id: fid,
          title,
          create_time: ctMs,
          status_label: cleanStr(p?.status_label, 32) || '已发布',
          play_count: Number(p?.play_count || 0),
          like_count: Number(p?.like_count || 0),
          comment_count: Number(p?.comment_count || 0),
          inferred_game_key: inferredGk,
          inferred_game_name: inferredGk ? displayNameByKey.get(inferredGk) || inferredGk : '待识别',
          game_wx_search_48h: gp ? gp.todayWxSearch + gp.yesterdayWxSearch : 0,
          game_new_48h: gp ? gp.todayNew + gp.yesterdayNew : 0,
        });
      }
    } catch {
      // ignore malformed json
    }
  }
  recentPosts48h.sort((a, b) => (b.create_time || 0) - (a.create_time || 0) || b.play_count - a.play_count);

  const lastEventTsRaw = Number(latestEventRows[0]?.last_event_ts || 0);
  const lastAttrTsRaw = Number(latestAttrRows[0]?.last_attr_ts || 0);
  const realtimePulse = {
    last_event_ts: lastEventTsRaw > 0 ? lastEventTsRaw : null,
    last_attr_ts: lastAttrTsRaw > 0 ? lastAttrTsRaw : null,
    today_date: today,
    yesterday_date: yesterday,
    current_hour_cst: currentHourCst,
    today_new_users: Math.max(pulseTodayNewAttr, pulseTodayNewDaily),
    yesterday_same_hour_new_users: pulseYesterdaySameHourNew,
    yesterday_full_new_users: Math.max(pulseYesterdayFullNewAttr, pulseYesterdayNewDaily),
    today_active_users: pulseTodayActive,
    yesterday_active_users: pulseYesterdayActive,
    today_wx_search_users: pulseTodayWxSearch,
    yesterday_wx_search_users: pulseYesterdayWxSearch,
    today_creator_or_code_users: pulseTodayCreatorCode,
    yesterday_creator_or_code_users: pulseYesterdayCreatorCode,
    today_estimated_rev_cny: round2(pulseTodayEstRev),
    yesterday_real_rev_cny: round2(pulseYesterdayRealRev),
    missing_scene_users_48h: pulseMissingScene48h,
    total_users_48h: pulseTotalUsers48h,
    scene_coverage_48h:
      pulseTotalUsers48h > 0
        ? round4((pulseTotalUsers48h - pulseMissingScene48h) / pulseTotalUsers48h)
        : null,
    hourly_series: [...hourlyMap.values()],
    game_pulse_48h: gamePulse48h,
    recent_posts_48h: recentPosts48h.slice(0, 20),
  };

  const channelBreakdown: PublishingPortfolioChannelRow[] = CHANNEL_GROUP_ORDER.map((grp) => {
    const users = studioChannelUsers.get(grp) || 0;
    const extra = ledgerCostByChannel.get(grp) || 0;
    const cost = round2(grp === 'paid_ua' ? studioPaidSpend + extra : extra);
    const meta = CHANNEL_GROUP_META[grp];
    return {
      channel_group: grp,
      label: meta.label,
      short_label: meta.shortLabel,
      color: meta.color,
      new_users: users,
      share_pct: studioAttrTotal > 0 ? round4(users / studioAttrTotal) : 0,
      cost_cny: cost,
    };
  }).sort((a, b) => b.new_users - a.new_users);

  // ── 动态生成大白话全盘体检 + 今日 3 个核心获曝光动作 ─────────────────────────
  const avgDailyNew = round2(totalNewUsers / windowDays);
  const avgRevPer100New = totalNewUsers >= 10 ? round2((totalRev / totalNewUsers) * 100) : null;
  const topScaleNames = scaleNowGames
    .slice(0, 3)
    .map((g) => `《${g.display_name}》`)
    .join('、');
  const topFixNames = fixMonGames
    .slice(0, 3)
    .map((g) => `《${g.display_name}》`)
    .join('、');

  const headline = {
    type: (scaleNowGames.length > 0 ? 'info' : 'warning') as 'success' | 'info' | 'warning',
    title: `全公司近 ${windowDays} 天共新增 ${totalNewUsers.toLocaleString()} 人（日均 ${avgDailyNew} 人）、活跃底盘 ${totalActiveUsers.toLocaleString()} 人，实结收入 ¥${totalRealRev.toFixed(2)}`,
    detail:
      scaleNowGames.length > 0
        ? `当前有 ${scaleNowGames.length} 款「🔥主力放大」游戏（${topScaleNames}），全公司平均每100名新客赚 ${avgRevPer100New !== null ? `¥${avgRevPer100New.toFixed(1)}` : '统计中'}；${
            cpsSvPlays + officialVideoPlays < 500
              ? '最大增长瓶颈是外部短视频内容曝光几乎为 0，优先围绕这几款高赚钱游戏把免费曝光打起来！'
              : `官号与达人短视频累计曝光 ${(officialVideoPlays + cpsSvPlays).toLocaleString()} 次，持续扩充赢家素材与矩阵互导。`
          }`
        : `当前各游主要靠微信自然搜索进人，尚未跑出高转化爆款曝光；建议选出赚钱效率最高的 2~3 款集中测试免费短视频与老客矩阵互导。`,
  };

  const executiveActions: PublishingPortfolioActionItem[] = [];

  if (scaleNowGames.length > 0) {
    const top1 = scaleNowGames[0];
    executiveActions.push({
      level: 'success',
      tag: '第 1 步 · 集中火力',
      title: `把 80% 免费曝光集中打给 ${topScaleNames}`,
      detail: `这 ${Math.min(3, scaleNowGames.length)} 款游戏盈利效率排全公司前列（头名《${top1.display_name}》实结 ¥${top1.real_revenue_cny.toFixed(2)}，每100名新客约赚 ¥${(top1.rev_per_100_new_cny ?? 0).toFixed(1)}），优先把短视频、达人和老客互推都导向它们。`,
      target_game_key: top1.game_key,
      target_tab: 'official_studio',
    });
  }

  if (totalActiveUsers >= 500 && matrixRules.length < 5) {
    const topPoolGames = [...games]
      .sort((a, b) => b.active_users - a.active_users)
      .slice(0, 3)
      .map((g) => `《${g.display_name}》(${g.active_users}人)`)
      .join('、');
    executiveActions.push({
      level: 'warning',
      tag: '第 2 步 · 零成本内循环',
      title: `盘活 ${totalActiveUsers.toLocaleString()} 名自有老客池（当前仅开 ${matrixRules.length} 条矩阵互推）`,
      detail: `手里最大的免费曝光位就在 ${topPoolGames} 里！把高活跃但变现偏低的老游戏结算页/大厅浮窗挂上「🔥主力放大」游戏，0 元把老玩家循环导进高变现新作。`,
      target_game_key: scaleNowGames[0]?.game_key || 'biehuang',
      target_tab: 'matrix_evolution',
    });
  }

  if (cpsSvPlays === 0 || totalPendingReviews > 0) {
    const pendingGame = games.find((g) => g.pending_video_reviews > 0)?.game_key || scaleNowGames[0]?.game_key || 'biehuang';
    executiveActions.push({
      level: 'warning',
      tag: '第 3 步 · 打通内容曝光',
      title:
        totalPendingReviews > 0
          ? `视频号待审成片 ${totalPendingReviews} 条，且 CPS 短视频达人播放仍为 0`
          : `CPS 短视频达人播放为 0（现有 ${cpsNewUsers} 新增全靠服务商自然收录）`,
      detail: `只靠微信 CPS 后台被动躺等起不了量；必须「一鱼五吃」（同一条实机爽点视频同步发视频号/抖音/快手/小红书/B站），并主动找 30~50 个中小游戏博主发 AI 脚本，把 CPS 分佣变成达人真金白银的动力。`,
      target_game_key: pendingGame,
      target_tab: totalPendingReviews > 0 ? 'official_studio' : 'cps_hub',
    });
  }

  if (fixMonGames.length > 0 && executiveActions.length < 3) {
    executiveActions.push({
      level: 'info',
      tag: '止损提醒',
      title: `${topFixNames} 暂不追加外部曝光，先修广告变现`,
      detail: `这 ${fixMonGames.length} 款游戏有一定玩家盘子，但每100名新客赚得偏少；先排查激励视频触发点，或把它们的流量通过矩阵浮窗导给高变现兄弟游戏。`,
      target_game_key: fixMonGames[0].game_key,
      target_tab: 'traffic_ledger',
    });
  }

  return {
    ok: true,
    from_date: fromDate,
    to_date: toDate,
    window_days: windowDays,
    generated_at: Date.now(),
    summary: {
      total_games: ALL_GAMES.length,
      active_games: games.filter((g) => g.active_users > 0 || g.new_users > 0).length,
      total_new_users: totalNewUsers,
      prev_total_new_users: prevTotalNewUsers,
      new_users_delta_pct:
        prevTotalNewUsers >= 10 ? round4((totalNewUsers - prevTotalNewUsers) / prevTotalNewUsers) : null,
      avg_daily_new: avgDailyNew,
      total_active_users: totalActiveUsers,
      weighted_d1_retention: totalD1Cohort >= 10 ? round4(totalD1Retained / totalD1Cohort) : null,
      total_share_cnt: totalShareCnt,
      wechat_revenue_cny: round2(studioWxRev),
      douyin_revenue_cny: round2(studioDyRev),
      real_revenue_cny: totalRealRev,
      estimated_revenue_cny: totalEstRev,
      total_revenue_cny: totalRev,
      avg_rev_per_100_new_cny: avgRevPer100New,
      total_cost_cny: totalCost,
      paid_ad_spend_cny: round2(studioPaidSpend),
      ledger_cost_cny: round2(studioLedgerCost),
      blended_roas: totalCost > 0 ? round4(totalRev / totalCost) : null,
      blended_roas_with_incentive:
        totalCost > 0 ? round4((totalRev * WECHAT_INCENTIVE_MULTIPLIER) / totalCost) : null,
      cps_enabled_games: cpsEnabledGames,
      cps_active_games: cpsActiveGames,
      cps_new_users: cpsNewUsers,
      cps_revenue_cny: cpsRev,
      cps_sv_plays: cpsSvPlays,
      official_account_alive: officialAccountAlive,
      official_fans_count: officialFansCount,
      official_feeds_count: officialFeedsCount,
      official_video_plays: officialVideoPlays,
      pending_video_reviews: totalPendingReviews,
      active_matrix_rules: matrixRules.length,
      scale_now_count: scaleNowGames.length,
      fix_monetization_count: fixMonGames.length,
      cold_start_count: coldStartGames.length,
    },
    headline,
    executive_actions: executiveActions,
    daily_series: dateKeys.map((dk) => dailyMap.get(dk)!),
    channel_breakdown: channelBreakdown,
    granular_sources: granularSources,
    realtime_pulse: realtimePulse,
    games,
  };
}
