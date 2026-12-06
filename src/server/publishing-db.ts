import { getMysqlPool, isMysqlMode } from './db';
import { normalizeChannelGroup, type ChannelGroup } from './wechat-scene-map';

let migrated = false;

export interface PromoCreativeRow {
  game_key: string;
  creative_id: string;
  hook_type: string;
  hook_id: string;
  mid_id: string;
  cta_id: string;
  angle: string;
  format: string;
  duration_sec: number;
  voice_type: string;
  creator_id: string;
  status: string;
  meta_json: string;
  created_at: number;
  updated_at: number;
}

export interface ChannelCostRow {
  id?: number;
  game_key: string;
  date_key: string;
  channel_group: ChannelGroup;
  provider: string;
  channel: string;
  campaign_id: string;
  creative_id: string;
  cost_cny: number;
  cost_type: 'cash' | 'heating_credit' | 'cps_share' | 'kol_fee';
  note: string;
  created_at: number;
  updated_at: number;
}

export interface GiftCodeAttributionRow {
  game_key: string;
  code: string;
  provider: string;
  channel_group: ChannelGroup;
  channel: string;
  campaign_id: string;
  creator_id: string;
  creative_id: string;
  hook_type: string;
  persona: string;
  reward_desc: string;
  note: string;
  created_at: number;
  updated_at: number;
}

function clean(val: unknown, maxLen: number): string {
  const s = String(val ?? '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

export async function ensurePublishingTables(): Promise<void> {
  if (!isMysqlMode() || migrated) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS promo_creatives (
      game_key VARCHAR(32) NOT NULL,
      creative_id VARCHAR(128) NOT NULL,
      hook_type VARCHAR(64) NOT NULL DEFAULT '',
      hook_id VARCHAR(64) NOT NULL DEFAULT '',
      mid_id VARCHAR(64) NOT NULL DEFAULT '',
      cta_id VARCHAR(64) NOT NULL DEFAULT '',
      angle VARCHAR(255) NOT NULL DEFAULT '',
      format VARCHAR(64) NOT NULL DEFAULT '',
      duration_sec DOUBLE NOT NULL DEFAULT 0,
      voice_type VARCHAR(64) NOT NULL DEFAULT '',
      creator_id VARCHAR(64) NOT NULL DEFAULT '',
      status VARCHAR(32) NOT NULL DEFAULT 'draft',
      meta_json JSON NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, creative_id),
      INDEX idx_game_hook (game_key, hook_type),
      INDEX idx_game_status (game_key, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS channel_cost_ledger (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      channel_group VARCHAR(32) NOT NULL,
      provider VARCHAR(64) NOT NULL DEFAULT '',
      channel VARCHAR(64) NOT NULL DEFAULT '',
      campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      cost_type VARCHAR(32) NOT NULL DEFAULT 'cash',
      note VARCHAR(255) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uniq_ledger (game_key, date_key, channel_group, channel, campaign_id, cost_type),
      INDEX idx_game_date (game_key, date_key),
      INDEX idx_game_group (game_key, channel_group, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS gift_code_attribution_map (
      game_key VARCHAR(32) NOT NULL,
      code VARCHAR(32) NOT NULL,
      provider VARCHAR(64) NOT NULL,
      channel_group VARCHAR(32) NOT NULL,
      channel VARCHAR(64) NOT NULL,
      campaign_id VARCHAR(128) NOT NULL DEFAULT '',
      creator_id VARCHAR(64) NOT NULL DEFAULT '',
      creative_id VARCHAR(128) NOT NULL DEFAULT '',
      hook_type VARCHAR(64) NOT NULL DEFAULT '',
      persona VARCHAR(128) NOT NULL DEFAULT '',
      reward_desc VARCHAR(255) NOT NULL DEFAULT '',
      note VARCHAR(255) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, code),
      INDEX idx_game_group (game_key, channel_group),
      INDEX idx_game_creator (game_key, creator_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  migrated = true;
}

export async function upsertPromoCreatives(gameKey: string, items: Array<Record<string, unknown>>): Promise<number> {
  await ensurePublishingTables();
  if (!isMysqlMode() || items.length === 0) return 0;
  const pool = await getMysqlPool();
  const now = Date.now();
  let count = 0;

  for (const raw of items) {
    const cid = clean(raw.creative_id, 128);
    if (!cid) continue;
    await pool.query(
      `INSERT INTO promo_creatives
        (game_key, creative_id, hook_type, hook_id, mid_id, cta_id, angle, format, duration_sec, voice_type, creator_id, status, meta_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        hook_type = VALUES(hook_type),
        hook_id = VALUES(hook_id),
        mid_id = VALUES(mid_id),
        cta_id = VALUES(cta_id),
        angle = VALUES(angle),
        format = VALUES(format),
        duration_sec = VALUES(duration_sec),
        voice_type = VALUES(voice_type),
        creator_id = VALUES(creator_id),
        status = VALUES(status),
        meta_json = VALUES(meta_json),
        updated_at = VALUES(updated_at)`,
      [
        gameKey,
        cid,
        clean(raw.hook_type, 64),
        clean(raw.hook_id, 64),
        clean(raw.mid_id, 64),
        clean(raw.cta_id, 64),
        clean(raw.angle, 255),
        clean(raw.format, 64),
        Number(raw.duration_sec || 0) || 0,
        clean(raw.voice_type, 64),
        clean(raw.creator_id, 64),
        clean(raw.status || 'draft', 32),
        JSON.stringify(raw),
        now,
        now,
      ],
    );
    count += 1;
  }
  return count;
}

export async function listPromoCreatives(gameKey: string): Promise<PromoCreativeRow[]> {
  await ensurePublishingTables();
  if (!isMysqlMode()) return [];
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM promo_creatives WHERE game_key = ? ORDER BY updated_at DESC, creative_id ASC`,
    [gameKey],
  );
  return rows as PromoCreativeRow[];
}

export async function upsertChannelCosts(gameKey: string, items: Array<Record<string, unknown>>): Promise<number> {
  await ensurePublishingTables();
  if (!isMysqlMode() || items.length === 0) return 0;
  const pool = await getMysqlPool();
  const now = Date.now();
  let count = 0;

  for (const raw of items) {
    const dateKey = clean(raw.date_key, 10);
    const grp = normalizeChannelGroup(String(raw.channel_group || ''));
    if (!dateKey || !grp) continue;
    const costTypeRaw = clean(raw.cost_type || 'cash', 32);
    const costType = (['cash', 'heating_credit', 'cps_share', 'kol_fee'].includes(costTypeRaw) ? costTypeRaw : 'cash') as ChannelCostRow['cost_type'];
    const costCny = Math.max(0, Number(raw.cost_cny || 0) || 0);
    await pool.query(
      `INSERT INTO channel_cost_ledger
        (game_key, date_key, channel_group, provider, channel, campaign_id, creative_id, cost_cny, cost_type, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        provider = VALUES(provider),
        creative_id = VALUES(creative_id),
        cost_cny = VALUES(cost_cny),
        note = VALUES(note),
        updated_at = VALUES(updated_at)`,
      [
        gameKey,
        dateKey,
        grp,
        clean(raw.provider || grp, 64),
        clean(raw.channel || raw.provider || grp, 64),
        clean(raw.campaign_id, 128),
        clean(raw.creative_id, 128),
        Math.round(costCny * 100) / 100,
        costType,
        clean(raw.note, 255),
        now,
        now,
      ],
    );
    count += 1;
  }
  return count;
}

export async function listChannelCosts(gameKey: string, fromDate: string, toDate: string): Promise<ChannelCostRow[]> {
  await ensurePublishingTables();
  if (!isMysqlMode()) return [];
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM channel_cost_ledger
      WHERE game_key = ? AND date_key BETWEEN ? AND ?
      ORDER BY date_key DESC, channel_group ASC`,
    [gameKey, fromDate, toDate],
  );
  return rows as ChannelCostRow[];
}

export async function upsertGiftCodeMaps(gameKey: string, items: Array<Record<string, unknown>>): Promise<number> {
  await ensurePublishingTables();
  if (!isMysqlMode() || items.length === 0) return 0;
  const pool = await getMysqlPool();
  const now = Date.now();
  let count = 0;

  for (const raw of items) {
    const code = clean(raw.code, 32).toUpperCase();
    const grp = normalizeChannelGroup(String(raw.channel_group || 'creator_content')) || 'creator_content';
    if (!code) continue;
    const provider = clean(raw.provider || raw.channel || grp, 64);
    const channel = clean(raw.channel || provider, 64);
    await pool.query(
      `INSERT INTO gift_code_attribution_map
        (game_key, code, provider, channel_group, channel, campaign_id, creator_id, creative_id, hook_type, persona, reward_desc, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
        provider = VALUES(provider),
        channel_group = VALUES(channel_group),
        channel = VALUES(channel),
        campaign_id = VALUES(campaign_id),
        creator_id = VALUES(creator_id),
        creative_id = VALUES(creative_id),
        hook_type = VALUES(hook_type),
        persona = VALUES(persona),
        reward_desc = VALUES(reward_desc),
        note = VALUES(note),
        updated_at = VALUES(updated_at)`,
      [
        gameKey,
        code,
        provider,
        grp,
        channel,
        clean(raw.campaign_id, 128),
        clean(raw.creator_id, 64),
        clean(raw.creative_id, 128),
        clean(raw.hook_type, 64),
        clean(raw.persona, 128),
        clean(raw.reward_desc, 255),
        clean(raw.note, 255),
        now,
        now,
      ],
    );
    count += 1;
  }
  return count;
}

export async function listGiftCodeMaps(gameKey: string): Promise<GiftCodeAttributionRow[]> {
  await ensurePublishingTables();
  if (!isMysqlMode()) return [];
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM gift_code_attribution_map WHERE game_key = ? ORDER BY updated_at DESC, code ASC`,
    [gameKey],
  );
  return rows as GiftCodeAttributionRow[];
}
