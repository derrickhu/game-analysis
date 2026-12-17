import type mysql from 'mysql2/promise';

import { resolveCanonicalGameKey } from '../../shared/games';
import {
  inferCreativeAssetRole,
  inferCreativeVersionTag,
  type CreativeAssetRole,
} from '../../shared/creative-hub';
import {
  normalizeChannelGroup,
  type ChannelCostRecord,
  type ChannelCostType,
  type ChannelGroup,
  type CreativeFormat,
  type CreativeStatus,
  type GiftCodeAttributionRecord,
  type PromoCreativeRecord,
} from '../../shared/publishing';
import { initAttributionStorage } from '../attribution-db';
import { getMysqlPool } from '../db';
import { toShanghaiDateKey } from '../time';
import {
  CODE_BACKFILL_WINDOW_MS,
  VALID_COST_TYPES,
  VALID_FORMATS,
  VALID_STATUSES,
  cleanStr,
  ensurePublishingTables,
  parseJsonObject,
  round2,
} from './schema';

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
  return (rows as Array<Record<string, unknown>>).map((r) => {
    const creativeId = cleanStr(r.creative_id, 128);
    const visualStyle = cleanStr(r.visual_style, 64);
    const title = cleanStr(r.title, 191);
    const parentCreativeId = cleanStr(r.parent_creative_id, 128);
    const watermarkFree = Boolean(Number(r.watermark_free || 0));
    const assetRole = inferCreativeAssetRole({
      asset_role: cleanStr(r.asset_role, 32),
      creative_id: creativeId,
      parent_creative_id: parentCreativeId,
      title,
      watermark_free: watermarkFree,
      channel_group: cleanStr(r.channel_group, 32),
    });
    const versionTag = inferCreativeVersionTag({
      version_tag: cleanStr(r.version_tag, 32),
      creative_id: creativeId,
      visual_style: visualStyle,
      asset_role: assetRole,
    });
    const rawCover = cleanStr(r.cover_url, 512);
    const assetSrc = cleanStr(r.asset_source_path, 512);
    return {
      game_key: cleanStr(r.game_key, 32),
      creative_id: creativeId,
      channel_group: normalizeChannelGroup(r.channel_group) || 'paid_ua',
      format: (VALID_FORMATS.has(cleanStr(r.format)) ? cleanStr(r.format) : 'other') as CreativeFormat,
      hook_type: cleanStr(r.hook_type, 64),
      visual_style: visualStyle,
      core_mechanic_tag: cleanStr(r.core_mechanic_tag, 64),
      title,
      preview_url: cleanStr(r.preview_url, 512),
      asset_source_path: assetSrc,
      script_summary: String(r.script_summary || ''),
      status: (VALID_STATUSES.has(cleanStr(r.status)) ? cleanStr(r.status) : 'fresh') as CreativeStatus,
      asset_role: assetRole,
      parent_creative_id: parentCreativeId,
      version_tag: versionTag,
      cover_url: rawCover || (/^https?:\/\/.*\.(png|jpe?g|webp)(\?.*)?$/i.test(assetSrc) ? assetSrc : ''),
      duration_sec: Math.max(0, Number(r.duration_sec || 0)),
      watermark_free: watermarkFree,
      distribute_official: r.distribute_official === undefined ? true : Boolean(Number(r.distribute_official)),
      distribute_creator_kit: Boolean(Number(r.distribute_creator_kit || 0)),
      distribute_paid_ua: Boolean(Number(r.distribute_paid_ua || 0)),
      evolution_note: cleanStr(r.evolution_note, 512),
      created_at: Number(r.created_at || 0),
      updated_at: Number(r.updated_at || 0),
    };
  });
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
  // 素材母库血统与三轨分发字段（全可选，旧调用方未传时自动保留库内原值）
  asset_role?: CreativeAssetRole | string;
  parent_creative_id?: string;
  version_tag?: string;
  cover_url?: string;
  duration_sec?: number;
  watermark_free?: boolean;
  distribute_official?: boolean;
  distribute_creator_kit?: boolean;
  distribute_paid_ua?: boolean;
  evolution_note?: string;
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

    // 读取已有记录以保护未显式传入的血统与三轨开关字段（防止旧接口覆盖母库配置）
    const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM promo_creatives WHERE game_key = ? AND creative_id = ? LIMIT 1`,
      [gameKey, creativeId],
    );
    const prev = existingRows[0] as Record<string, unknown> | undefined;

    const channelGroup =
      normalizeChannelGroup(raw.channel_group) ||
      normalizeChannelGroup(prev?.channel_group) ||
      'paid_ua';
    const fmtRaw = cleanStr(raw.format || prev?.format, 32) || 'video_9x16';
    const format = (VALID_FORMATS.has(fmtRaw) ? fmtRaw : 'other') as CreativeFormat;
    const statusRaw = cleanStr(raw.status || prev?.status, 24) || 'fresh';
    const status = (VALID_STATUSES.has(statusRaw) ? statusRaw : 'fresh') as CreativeStatus;
    const title = cleanStr(raw.title ?? prev?.title ?? raw.creative_id, 191);
    const visualStyle = cleanStr(raw.visual_style ?? raw.style ?? prev?.visual_style, 64);
    const parentCreativeId =
      raw.parent_creative_id !== undefined
        ? cleanStr(raw.parent_creative_id, 128)
        : cleanStr(prev?.parent_creative_id, 128);
    const watermarkFree =
      raw.watermark_free !== undefined
        ? Boolean(raw.watermark_free)
        : Boolean(Number(prev?.watermark_free || 0));
    const assetRole = inferCreativeAssetRole({
      asset_role: raw.asset_role !== undefined ? String(raw.asset_role) : cleanStr(prev?.asset_role, 32),
      creative_id: creativeId,
      parent_creative_id: parentCreativeId,
      title,
      watermark_free: watermarkFree,
      channel_group: channelGroup,
    });
    const versionTag = inferCreativeVersionTag({
      version_tag: raw.version_tag !== undefined ? String(raw.version_tag) : cleanStr(prev?.version_tag, 32),
      creative_id: creativeId,
      visual_style: visualStyle,
      asset_role: assetRole,
    });
    const coverUrl =
      raw.cover_url !== undefined ? cleanStr(raw.cover_url, 512) : cleanStr(prev?.cover_url, 512);
    const durationSec =
      raw.duration_sec !== undefined
        ? Math.max(0, Number(raw.duration_sec) || 0)
        : Math.max(0, Number(prev?.duration_sec || 0));
    const distributeOfficial =
      raw.distribute_official !== undefined
        ? Boolean(raw.distribute_official)
        : prev
          ? Boolean(Number(prev.distribute_official ?? 1))
          : true;
    const distributeCreatorKit =
      raw.distribute_creator_kit !== undefined
        ? Boolean(raw.distribute_creator_kit)
        : prev
          ? Boolean(Number(prev.distribute_creator_kit || 0))
          : assetRole === 'raw_gameplay';
    const distributePaidUa =
      raw.distribute_paid_ua !== undefined
        ? Boolean(raw.distribute_paid_ua)
        : prev
          ? Boolean(Number(prev.distribute_paid_ua || 0))
          : false;
    const evolutionNote =
      raw.evolution_note !== undefined
        ? cleanStr(raw.evolution_note, 512)
        : cleanStr(prev?.evolution_note, 512);

    const record: PromoCreativeRecord = {
      game_key: gameKey,
      creative_id: creativeId,
      channel_group: channelGroup,
      format,
      hook_type: cleanStr(raw.hook_type ?? raw.hook ?? prev?.hook_type, 64),
      visual_style: visualStyle,
      core_mechanic_tag: cleanStr(raw.core_mechanic_tag ?? prev?.core_mechanic_tag, 64),
      title,
      preview_url: cleanStr(raw.preview_url ?? prev?.preview_url, 512),
      asset_source_path: cleanStr(raw.asset_source_path ?? raw.output_file ?? prev?.asset_source_path, 512),
      script_summary: String(raw.script_summary ?? raw.cta ?? prev?.script_summary ?? '').slice(0, 2000),
      status,
      asset_role: assetRole,
      parent_creative_id: parentCreativeId,
      version_tag: versionTag,
      cover_url: coverUrl,
      duration_sec: durationSec,
      watermark_free: watermarkFree,
      distribute_official: distributeOfficial,
      distribute_creator_kit: distributeCreatorKit,
      distribute_paid_ua: distributePaidUa,
      evolution_note: evolutionNote,
      created_at: prev ? Number(prev.created_at || now) : now,
      updated_at: now,
    };

    await pool.query(
      `INSERT INTO promo_creatives (
         game_key, creative_id, channel_group, format, hook_type, visual_style,
         core_mechanic_tag, title, preview_url, asset_source_path, script_summary,
         status, asset_role, parent_creative_id, version_tag, cover_url, duration_sec,
         watermark_free, distribute_official, distribute_creator_kit, distribute_paid_ua,
         evolution_note, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         channel_group = VALUES(channel_group),
         format = VALUES(format),
         hook_type = VALUES(hook_type),
         visual_style = VALUES(visual_style),
         core_mechanic_tag = VALUES(core_mechanic_tag),
         title = VALUES(title),
         preview_url = VALUES(preview_url),
         asset_source_path = VALUES(asset_source_path),
         script_summary = VALUES(script_summary),
         status = VALUES(status),
         asset_role = VALUES(asset_role),
         parent_creative_id = VALUES(parent_creative_id),
         version_tag = VALUES(version_tag),
         cover_url = VALUES(cover_url),
         duration_sec = VALUES(duration_sec),
         watermark_free = VALUES(watermark_free),
         distribute_official = VALUES(distribute_official),
         distribute_creator_kit = VALUES(distribute_creator_kit),
         distribute_paid_ua = VALUES(distribute_paid_ua),
         evolution_note = VALUES(evolution_note),
         updated_at = VALUES(updated_at)`,
      [
        record.game_key,
        record.creative_id,
        record.channel_group,
        record.format,
        record.hook_type,
        record.visual_style,
        record.core_mechanic_tag,
        record.title,
        record.preview_url,
        record.asset_source_path,
        record.script_summary,
        record.status,
        record.asset_role,
        record.parent_creative_id,
        record.version_tag,
        record.cover_url,
        record.duration_sec,
        record.watermark_free ? 1 : 0,
        record.distribute_official ? 1 : 0,
        record.distribute_creator_kit ? 1 : 0,
        record.distribute_paid_ua ? 1 : 0,
        record.evolution_note,
        record.created_at,
        record.updated_at,
      ],
    );
    normalized.push(record);
  }

  return { upserted: normalized.length, items: normalized };
}

/**
 * 反向自登记（SSOT 护栏）：官号/达人/投放侧新建素材时若母库尚无此 creative_id，则自动落库，不覆盖既有精编记录。
 */
export async function ensureCreativeHubRecordForMedia(input: {
  game_key: string;
  creative_id: string;
  title?: string;
  preview_url?: string;
  cover_url?: string;
  format?: CreativeFormat;
  script_summary?: string;
  channel_group?: ChannelGroup;
  distribute_official?: boolean;
  distribute_paid_ua?: boolean;
}): Promise<void> {
  const creativeId = cleanStr(input.creative_id, 128);
  const gameKeyRaw = cleanStr(input.game_key, 32);
  if (!creativeId || !gameKeyRaw) return;
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const gameKey = resolveCanonicalGameKey(gameKeyRaw);
  const now = Date.now();
  const title = cleanStr(input.title || creativeId, 191);
  const assetRole = inferCreativeAssetRole({ creative_id: creativeId, title });
  const versionTag = inferCreativeVersionTag({ creative_id: creativeId, asset_role: assetRole });
  await pool.query(
    `INSERT IGNORE INTO promo_creatives (
       game_key, creative_id, channel_group, format, hook_type, visual_style,
       core_mechanic_tag, title, preview_url, asset_source_path, script_summary,
       status, asset_role, parent_creative_id, version_tag, cover_url, duration_sec,
       watermark_free, distribute_official, distribute_creator_kit, distribute_paid_ua,
       evolution_note, created_at, updated_at
     ) VALUES (?, ?, ?, ?, '', '', '', ?, ?, ?, ?, 'fresh', ?, '', ?, ?, 0, 0, ?, 0, ?, '', ?, ?)`,
    [
      gameKey,
      creativeId,
      input.channel_group || 'creator_content',
      input.format || 'video_9x16',
      title,
      cleanStr(input.preview_url, 512),
      cleanStr(input.cover_url, 512),
      String(input.script_summary || '').slice(0, 2000),
      assetRole,
      versionTag,
      cleanStr(input.cover_url, 512),
      input.distribute_official === false ? 0 : 1,
      input.distribute_paid_ua ? 1 : 0,
      now,
      now,
    ],
  );
}

/**
 * 批量点亮/关闭素材的三轨分发资格开关（官号 / 达人领料站 / AI 付费投放）。
 */
export async function markCreativesDistributedToTrack(params: {
  game_key?: string;
  creative_ids: string[];
  distribute_official?: boolean;
  distribute_creator_kit?: boolean;
  distribute_paid_ua?: boolean;
}): Promise<number> {
  const ids = Array.from(new Set(params.creative_ids.map((x) => cleanStr(x, 128)).filter(Boolean)));
  if (ids.length === 0) return 0;
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (params.distribute_official !== undefined) {
    sets.push('distribute_official = ?');
    vals.push(params.distribute_official ? 1 : 0);
  }
  if (params.distribute_creator_kit !== undefined) {
    sets.push('distribute_creator_kit = ?');
    vals.push(params.distribute_creator_kit ? 1 : 0);
  }
  if (params.distribute_paid_ua !== undefined) {
    sets.push('distribute_paid_ua = ?');
    vals.push(params.distribute_paid_ua ? 1 : 0);
  }
  if (sets.length === 0) return 0;
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  sets.push('updated_at = ?');
  vals.push(Date.now());
  const ph = ids.map(() => '?').join(',');
  let sql = `UPDATE promo_creatives SET ${sets.join(', ')} WHERE creative_id IN (${ph})`;
  const queryParams = [...vals, ...ids];
  if (params.game_key) {
    sql += ' AND game_key = ?';
    queryParams.push(resolveCanonicalGameKey(params.game_key));
  }
  const [res] = await pool.query<mysql.ResultSetHeader>(sql, queryParams);
  return res.affectedRows || 0;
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

/**
 * 幂等替换同步型渠道成本（例如 AI 投放中心 CSV 导入同步 `source='ua_csv_import'`）：
 * 同 (game_key, date_key, channel_group, channel, cost_type, source) 先删旧再插新，彻底杜绝重复导入导致成本总账翻倍。
 */
export async function replaceSyncedChannelCosts(
  items: UpsertChannelCostInput[],
  defaultGameKey?: string,
  syncSource = 'ua_csv_import',
): Promise<{ inserted: number; ids: number[] }> {
  await ensurePublishingTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  const now = Date.now();
  const ids: number[] = [];
  const src = cleanStr(syncSource, 32) || 'ua_csv_import';

  try {
    await conn.beginTransaction();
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
      const channel = cleanStr(raw.channel, 64);
      const costTypeRaw = cleanStr(raw.cost_type, 32) || 'other';
      const costType = (VALID_COST_TYPES.has(costTypeRaw) ? costTypeRaw : 'other') as ChannelCostType;

      await conn.query(
        `DELETE FROM channel_cost_ledger
          WHERE game_key = ? AND date_key = ? AND channel_group = ?
            AND channel = ? AND cost_type = ? AND source = ?`,
        [gameKey, dateKey, channelGroup, channel, costType, src],
      );
      const [res] = await conn.query(
        `INSERT INTO channel_cost_ledger
          (game_key, date_key, channel_group, channel, campaign_id, creative_id, cost_cny, cost_type, note, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          gameKey,
          dateKey,
          channelGroup,
          channel,
          cleanStr(raw.campaign_id, 128),
          cleanStr(raw.creative_id, 128),
          round2(cost),
          costType,
          cleanStr(raw.note, 255),
          src,
          now,
          now,
        ],
      );
      ids.push(Number((res as mysql.ResultSetHeader).insertId));
    }
    await conn.commit();
    return { inserted: ids.length, ids };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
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
