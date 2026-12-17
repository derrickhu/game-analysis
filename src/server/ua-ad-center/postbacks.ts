/**
 * AI 投放中心 — oCPX 转化回传引擎：
 *  1) 支持单条手工触发 / 干跑验签自检；
 *  2) 自动消费 GameOS 真实归因 `postback_queue`（每 15 分钟产出真实 gdt_vid / click_id 玩家行为），幂等去重下发；
 *  3) 失败回传指数退避自动重试队列（5m / 20m / 60m，最多重试 3 次），杜绝网络抖动丢转化导致算法模型学歪。
 */
import type mysql from 'mysql2/promise';
import { getGameDescriptor, resolveCanonicalGameKey } from '../../shared/games';
import {
  mapAttributionEventToUaPostback,
  shouldRetryFailedPostback,
  type UaPlatform,
  type UaPostbackEventType,
  type UaPostbackHealthSummary,
  type UaPostbackRecord,
} from '../../shared/ua-ad-center';
import { getMysqlPool, isMysqlMode } from '../db';
import { ensureUaAdCenterTables, loadAccountCredentials } from './accounts';
import { dispatchOcpxPostback } from './adapters';
import {
  VALID_POSTBACK_EVENTS,
  cleanNum,
  cleanStr,
  cleanUaPlatform,
  mapPostbackRow,
  parseJsonSafe,
  round4,
} from './schema';

export async function loadPostbackHealthAndRecent(): Promise<{
  health: UaPostbackHealthSummary;
  recent: UaPostbackRecord[];
}> {
  const pool = await getMysqlPool();
  const since = Date.now() - 24 * 3600_000;
  // 仅统计真实归因回传记录，彻底排除历史 dry_run / 合成测试数据
  const [recentRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_conversion_postbacks
      WHERE status <> 'dry_run'
        AND openid NOT LIKE 'test_openid_%'
        AND gdt_vid NOT LIKE 'gdt_test_%'
        AND click_id NOT LIKE 'dy_click_%'
      ORDER BY id DESC LIMIT 30`,
  );
  const [aggRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT event_type, status, COUNT(*) AS cnt
       FROM ua_conversion_postbacks
      WHERE created_at >= ?
        AND status <> 'dry_run'
        AND openid NOT LIKE 'test_openid_%'
        AND gdt_vid NOT LIKE 'gdt_test_%'
        AND click_id NOT LIKE 'dy_click_%'
      GROUP BY event_type, status`,
    [since],
  );

  let total = 0;
  let sent = 0;
  let dryRun = 0;
  let failed = 0;
  const byEvent: Record<UaPostbackEventType, number> = {
    register: 0,
    level1_clear: 0,
    ad_view_3: 0,
    ad_revenue: 0,
  };
  for (const r of aggRows) {
    const cnt = Number(r.cnt || 0);
    total += cnt;
    const st = String(r.status || '');
    if (st === 'sent') sent += cnt;
    else if (st === 'dry_run') dryRun += cnt;
    else if (st === 'failed') failed += cnt;
    const ev = String(r.event_type || '') as UaPostbackEventType;
    if (ev in byEvent) byEvent[ev] += cnt;
  }
  const attemptedLive = sent + failed;
  return {
    health: {
      total_24h: total,
      sent_24h: sent,
      dry_run_24h: dryRun,
      failed_24h: failed,
      // 严禁无实发记录时虚报 100% 成功率
      success_rate: attemptedLive > 0 ? round4(sent / attemptedLive) : null,
      by_event: byEvent,
    },
    recent: recentRows.map(mapPostbackRow),
  };
}

/**
 * 按 game_key 从 TENCENT_ADS_GAME_MAPPINGS_JSON 精准解析腾讯广告主 ID，杜绝多户回传串户。
 */
export function matchTencentAdvertiserIdForGame(
  gameKey: string,
  rawMappingsJson = process.env.TENCENT_ADS_GAME_MAPPINGS_JSON || '',
): string | null {
  const canonical = resolveCanonicalGameKey(gameKey);
  if (!canonical || !rawMappingsJson.trim()) return null;
  try {
    const parsed = JSON.parse(rawMappingsJson);
    if (!Array.isArray(parsed)) return null;
    for (const item of parsed as Array<{ gameKey?: string; accountId?: string }>) {
      const mapped = resolveCanonicalGameKey(String(item.gameKey || '').trim());
      const advId = String(item.accountId || '').trim();
      if (mapped === canonical && advId) return advId;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * 精准按 (platform, gameKey) 解析对应已连通广告账户（Fail-Closed：多户场景找不到对应游戏户时绝不错发给其他游戏）。
 */
async function resolveAccountForPlatformAndGame(
  pool: mysql.Pool,
  platform: UaPlatform,
  gameKey: string,
): Promise<{ accountId: number | null; mismatchError?: string }> {
  const canonical = resolveCanonicalGameKey(gameKey);

  // 1) 腾讯广告：优先匹配 TENCENT_ADS_GAME_MAPPINGS_JSON 精确绑定的 advertiser_id
  if (platform === 'tencent_ads' || platform === 'wx_mp_boost') {
    const mappedAdvId = matchTencentAdvertiserIdForGame(canonical);
    if (mappedAdvId) {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id FROM ua_ad_accounts
          WHERE platform IN ('tencent_ads', 'wx_mp_boost')
            AND advertiser_id = ?
            AND status = 'connected'
          ORDER BY id DESC LIMIT 1`,
        [mappedAdvId],
      );
      if (rows[0]) return { accountId: Number(rows[0].id) };
    }
  }

  // 2) 其次匹配 ua_campaigns 中该游戏已绑定的连通投放账户
  const [campRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT c.account_id
       FROM ua_campaigns c
       INNER JOIN ua_ad_accounts a ON a.id = c.account_id
      WHERE c.platform = ? AND c.game_key = ? AND a.status = 'connected'
      ORDER BY FIELD(c.status, 'active', 'approved_paused', 'paused', 'draft', 'killed'), c.id DESC
      LIMIT 1`,
    [platform, canonical],
  );
  if (campRows[0]?.account_id) {
    return { accountId: Number(campRows[0].account_id) };
  }

  // 3) 其次按账户备注/名称中的游戏标识精确匹配
  const desc = getGameDescriptor(canonical);
  const [accRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, account_name, notes FROM ua_ad_accounts WHERE platform = ? AND status = 'connected' ORDER BY id DESC`,
    [platform],
  );
  if (accRows.length === 0) return { accountId: null };
  if (accRows.length === 1 && platform === 'ocean_engine') {
    // 巨量引擎通常为公司级单主户管理多款抖音小游戏，单主户可直接匹配
    return { accountId: Number(accRows[0].id) };
  }
  for (const row of accRows) {
    const name = cleanStr(row.account_name, 128);
    const notes = cleanStr(row.notes, 1000);
    if (
      notes.includes(`关联游戏 ${canonical}`) ||
      (desc?.displayName && name.includes(desc.displayName))
    ) {
      return { accountId: Number(row.id) };
    }
  }
  if (accRows.length === 1) {
    return { accountId: Number(accRows[0].id) };
  }

  // 多账户存在但未匹配到当前游戏时强制 Fail-Closed，严禁错发给其他游戏的广告账户污染算法模型
  return {
    accountId: null,
    mismatchError: `拒绝跨户误回传：${platform} 存在 ${accRows.length} 个已连通账户，但未找到游戏 ${canonical}（${desc?.displayName || canonical}）的专属绑定账户`,
  };
}

export async function recordAndDispatchPostback(input: {
  platform: UaPlatform;
  game_key: string;
  account_id?: number | null;
  openid?: string;
  click_id?: string;
  gdt_vid?: string;
  event_type: UaPostbackEventType;
  event_value_cny?: number;
  force_dry_run?: boolean;
  dedupe_key?: string;
}): Promise<{ postback: UaPostbackRecord; payload_preview: Record<string, unknown> }> {
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const platform = cleanUaPlatform(input.platform);
  const rawGameKey = cleanStr(input.game_key, 64);
  if (!rawGameKey) throw new Error('缺少真实游戏标识 game_key');
  const gameKey = resolveCanonicalGameKey(rawGameKey);
  const eventType: UaPostbackEventType = VALID_POSTBACK_EVENTS.has(input.event_type)
    ? input.event_type
    : 'register';
  const eventVal = round4(Math.max(0, cleanNum(input.event_value_cny)));
  const openid = cleanStr(input.openid, 128);
  const gdtVid = cleanStr(input.gdt_vid, 191);
  const clickId = cleanStr(input.click_id, 191);
  if (!gdtVid && !clickId) {
    throw new Error('拒绝生成合成假回传：必须提供真实玩家的 gdt_vid 或 click_id');
  }
  const dedupeKey = input.dedupe_key ? cleanStr(input.dedupe_key, 191) : null;

  let accId = input.account_id || null;
  if (!accId) {
    const resolved = await resolveAccountForPlatformAndGame(pool, platform, gameKey);
    if (resolved.mismatchError) {
      throw new Error(resolved.mismatchError);
    }
    accId = resolved.accountId;
  }
  const accInfo = await loadAccountCredentials(accId);

  const dispatched = await dispatchOcpxPostback({
    platform,
    advertiser_id: accInfo.advertiser_id,
    game_key: gameKey,
    openid,
    click_id: clickId,
    gdt_vid: gdtVid,
    event_type: eventType,
    event_value_cny: eventVal,
    credentials: accInfo.credentials,
    forceDryRun: input.force_dry_run,
  });

  // dry_run 仅作内存协议预览，绝不污染生产回传表
  if (dispatched.status === 'dry_run') {
    const now = Date.now();
    return {
      postback: {
        id: 0,
        platform,
        game_key: gameKey,
        openid,
        click_id: clickId,
        gdt_vid: gdtVid,
        event_type: eventType,
        event_value_cny: eventVal,
        status: 'dry_run',
        http_status: dispatched.http_status,
        response_snippet: dispatched.response_snippet.slice(0, 512),
        retry_count: 0,
        created_at: now,
        sent_at: null,
      },
      payload_preview: dispatched.payload_preview,
    };
  }

  const now = Date.now();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO ua_conversion_postbacks (
       platform, game_key, openid, click_id, gdt_vid, event_type, event_value_cny,
       status, http_status, response_snippet, retry_count, dedupe_key, created_at, sent_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       status = VALUES(status),
       http_status = VALUES(http_status),
       response_snippet = VALUES(response_snippet),
       sent_at = COALESCE(VALUES(sent_at), sent_at)`,
    [
      platform,
      gameKey,
      openid,
      clickId,
      gdtVid,
      eventType,
      eventVal,
      dispatched.status,
      dispatched.http_status,
      dispatched.response_snippet.slice(0, 512),
      dedupeKey,
      now,
      dispatched.status === 'sent' ? now : null,
    ],
  );

  const rowId = res.insertId;
  const [rows] = rowId
    ? await pool.query<mysql.RowDataPacket[]>(`SELECT * FROM ua_conversion_postbacks WHERE id = ?`, [rowId])
    : await pool.query<mysql.RowDataPacket[]>(
        `SELECT * FROM ua_conversion_postbacks WHERE dedupe_key = ? LIMIT 1`,
        [dedupeKey],
      );
  return {
    postback: mapPostbackRow(rows[0]),
    payload_preview: dispatched.payload_preview,
  };
}

/**
 * 自动消费 GameOS 真实归因 `postback_queue`（将真实玩家的 gdt_vid / click_id 转化送入 oCPX 派发器）。
 */
export async function drainAttributionPostbackQueueToUa(limit = 50): Promise<{
  scanned: number;
  dispatched: number;
  sent: number;
  dry_run: number;
  failed: number;
}> {
  if (!isMysqlMode()) return { scanned: 0, dispatched: 0, sent: 0, dry_run: 0, failed: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const batchSize = Math.max(1, Math.min(200, Math.trunc(limit) || 50));

  let queueRows: mysql.RowDataPacket[] = [];
  try {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT pq.id, pq.game_key, pq.user_key, pq.event_name, pq.platform, pq.dedupe_key,
              pq.payload_json, pq.attribution_json
         FROM postback_queue pq
         LEFT JOIN ua_conversion_postbacks ucp ON ucp.dedupe_key = pq.dedupe_key
        WHERE pq.status IN ('pending', 'dry_run')
          AND ucp.id IS NULL
        ORDER BY pq.id ASC
        LIMIT ?`,
      [batchSize],
    );
    queueRows = rows;
  } catch {
    return { scanned: 0, dispatched: 0, sent: 0, dry_run: 0, failed: 0 };
  }

  let sent = 0;
  let dryRun = 0;
  let failed = 0;

  for (const q of queueRows) {
    const payload = parseJsonSafe<Record<string, unknown>>(q.payload_json, {});
    const attr = parseJsonSafe<Record<string, unknown>>(q.attribution_json, {});
    const rawPlat = cleanStr(q.platform, 32).toLowerCase();
    const uaPlatform: UaPlatform =
      rawPlat.includes('ocean') || rawPlat.includes('douyin') ? 'ocean_engine' : 'tencent_ads';
    const gdtVid = cleanStr(payload.gdt_vid || attr.gdt_vid, 191);
    const clickId = cleanStr(payload.click_id || attr.click_id, 191);
    if (!gdtVid && !clickId) continue;

    const openid = cleanStr(payload.user_id || attr.user_id || q.user_key, 128);
    const eventType = mapAttributionEventToUaPostback(cleanStr(q.event_name, 64));
    const eventValue = cleanNum(payload.value_cny || payload.revenue_cny, 0);

    try {
      const res = await recordAndDispatchPostback({
        platform: uaPlatform,
        game_key: cleanStr(q.game_key, 64),
        openid,
        click_id: clickId,
        gdt_vid: gdtVid,
        event_type: eventType,
        event_value_cny: eventValue,
        dedupe_key: cleanStr(q.dedupe_key, 191),
      });
      if (res.postback.status === 'sent') {
        sent += 1;
        await pool
          .query(`UPDATE postback_queue SET status = 'sent', updated_at = ? WHERE id = ?`, [Date.now(), q.id])
          .catch(() => undefined);
      } else if (res.postback.status === 'failed') {
        failed += 1;
      } else {
        dryRun += 1;
      }
    } catch {
      failed += 1;
    }
  }

  return {
    scanned: queueRows.length,
    dispatched: sent + dryRun + failed,
    sent,
    dry_run: dryRun,
    failed,
  };
}

/**
 * 失败回传指数退避自动重试队列（最多 3 次：5m / 20m / 60m）。
 */
export async function retryFailedUaPostbacks(limit = 30): Promise<{
  checked: number;
  retried: number;
  recovered: number;
}> {
  if (!isMysqlMode()) return { checked: 0, retried: 0, recovered: 0 };
  await ensureUaAdCenterTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM ua_conversion_postbacks
      WHERE status = 'failed' AND retry_count < 3
      ORDER BY id ASC
      LIMIT ?`,
    [Math.max(1, Math.min(100, Math.trunc(limit) || 30))],
  );

  let retried = 0;
  let recovered = 0;
  for (const r of rows) {
    const rec = mapPostbackRow(r);
    if (
      !shouldRetryFailedPostback({
        status: rec.status,
        retryCount: rec.retry_count,
        lastAttemptMs: rec.sent_at || rec.created_at,
        nowMs: now,
      })
    ) {
      continue;
    }
    const resolved = await resolveAccountForPlatformAndGame(pool, rec.platform, rec.game_key);
    if (resolved.mismatchError || !resolved.accountId) {
      await pool.query(
        `UPDATE ua_conversion_postbacks
            SET response_snippet = ?, retry_count = 3, sent_at = ?
          WHERE id = ?`,
        [cleanStr(resolved.mismatchError || '未找到对应游戏的已连通投放账户，停止重试', 512), now, rec.id],
      );
      continue;
    }
    const accInfo = await loadAccountCredentials(resolved.accountId);
    const dispatched = await dispatchOcpxPostback({
      platform: rec.platform,
      advertiser_id: accInfo.advertiser_id,
      game_key: rec.game_key,
      openid: rec.openid,
      click_id: rec.click_id,
      gdt_vid: rec.gdt_vid,
      event_type: rec.event_type,
      event_value_cny: rec.event_value_cny,
      credentials: accInfo.credentials,
    });
    retried += 1;
    if (dispatched.status === 'sent') recovered += 1;
    await pool.query(
      `UPDATE ua_conversion_postbacks
          SET status = ?,
              http_status = ?,
              response_snippet = ?,
              retry_count = retry_count + 1,
              sent_at = ?
        WHERE id = ?`,
      [dispatched.status, dispatched.http_status, dispatched.response_snippet.slice(0, 512), now, rec.id],
    );
  }

  return { checked: rows.length, retried, recovered };
}
