/**
 * 全工作室微信小游戏体验成员矩阵服务（Studio Experiencer Matrix）：
 * - 支持在第三方平台过审前预录入全工作室体验成员（微信号 + 备注 + 角色 + 全部14款/自选游戏）
 * - 第三方平台授权生效后，一键并发调用 /wxa/bind_tester & /wxa/unbind_tester 同步至全部目标游戏
 * - 持久化记录每款游戏的同步状态（synced / pending_auth / failed）与 userstr，支持幂等重试与全游一键移出
 */

import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';

import {
  type GameTesterBindingRecord,
  type GameTesterQuotaRow,
  type GameTesterRecord,
  type TesterActionResponse,
  type TesterBindingStatus,
  type TesterRole,
  type TesterScopeMode,
  type TestersOverviewResponse,
} from '../shared/game-release';
import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { getMysqlPool } from './db';
import {
  callWechatBindTester,
  callWechatUnbindTester,
  fetchWechatLiveVersionSnapshot,
  getOpenPlatformStatusSummary,
} from './wechat-open-platform';

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

async function ensureTesterTables(): Promise<void> {
  if (tablesReady) return;
  if (tablesPromise) return tablesPromise;
  tablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_experiencers (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        wechat_id VARCHAR(128) NOT NULL,
        wechat_id_norm VARCHAR(128) NOT NULL,
        label VARCHAR(128) NOT NULL DEFAULT '',
        role VARCHAR(32) NOT NULL DEFAULT 'qa',
        scope_mode VARCHAR(16) NOT NULL DEFAULT 'all',
        target_games_json TEXT NULL,
        enabled TINYINT(1) NOT NULL DEFAULT 1,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        UNIQUE KEY uniq_wx_experiencer (wechat_id_norm)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS game_experiencer_bindings (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        experiencer_id BIGINT UNSIGNED NOT NULL,
        game_key VARCHAR(64) NOT NULL,
        status VARCHAR(24) NOT NULL DEFAULT 'pending_auth',
        userstr VARCHAR(191) NOT NULL DEFAULT '',
        wx_errcode INT NULL,
        wx_errmsg VARCHAR(255) NOT NULL DEFAULT '',
        synced_at BIGINT NULL,
        updated_at BIGINT NOT NULL,
        UNIQUE KEY uniq_exp_game (experiencer_id, game_key),
        KEY idx_exp_game_status (game_key, status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    tablesReady = true;
  })().finally(() => {
    tablesPromise = null;
  });
  return tablesPromise;
}

function allWechatGameKeys(): string[] {
  return ALL_GAMES.filter((g) => Boolean(g.wechatAppId)).map((g) => g.gameKey);
}

function normalizeRole(raw?: string): TesterRole {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'dev' || v === 'partner') return v;
  return 'qa';
}

function normalizeScope(scopeMode?: string, gameKeys?: string[]): {
  scope_mode: TesterScopeMode;
  target_games: string[];
} {
  const allKeys = allWechatGameKeys();
  const mode: TesterScopeMode = scopeMode === 'selected' ? 'selected' : 'all';
  if (mode === 'all') {
    return { scope_mode: 'all', target_games: allKeys };
  }
  const set = new Set<string>();
  for (const k of gameKeys || []) {
    const canonical = resolveCanonicalGameKey(k);
    if (allKeys.includes(canonical)) set.add(canonical);
  }
  const list = Array.from(set);
  if (!list.length) {
    return { scope_mode: 'all', target_games: allKeys };
  }
  return { scope_mode: 'selected', target_games: list };
}

function normalizeWechatId(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) throw new Error('请输入微信号（wechatid）');
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('微信号长度应在 4~64 位之间，请填写微信号而非昵称');
  }
  if (/\s/.test(clean)) {
    throw new Error('微信号不能包含空格');
  }
  return clean;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function next(): Promise<void> {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  }
  const workers = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, () => next());
  await Promise.all(workers);
  return results;
}

function hydrateTesterRecord(
  row: RowDataPacket,
  bindingRows: RowDataPacket[],
): GameTesterRecord {
  const allKeys = allWechatGameKeys();
  let targetGames: string[] = allKeys;
  const scopeMode: TesterScopeMode = row.scope_mode === 'selected' ? 'selected' : 'all';
  if (scopeMode === 'selected' && row.target_games_json) {
    try {
      const parsed = JSON.parse(String(row.target_games_json));
      if (Array.isArray(parsed) && parsed.length > 0) {
        targetGames = parsed.map((k) => resolveCanonicalGameKey(String(k))).filter((k) => allKeys.includes(k));
      }
    } catch {
      targetGames = allKeys;
    }
  }

  const byGame = new Map<string, RowDataPacket>();
  for (const b of bindingRows) {
    byGame.set(resolveCanonicalGameKey(String(b.game_key)), b);
  }

  const bindings: GameTesterBindingRecord[] = targetGames.map((gk) => {
    const desc = getGameDescriptor(gk);
    const b = byGame.get(gk);
    const rawStatus = String(b?.status || 'pending_auth');
    const status: TesterBindingStatus =
      rawStatus === 'synced' || rawStatus === 'failed' || rawStatus === 'unbound'
        ? rawStatus
        : 'pending_auth';
    return {
      game_key: gk,
      display_name: desc?.displayName || gk,
      status,
      userstr: String(b?.userstr || ''),
      wx_errcode: b?.wx_errcode != null ? Number(b.wx_errcode) : null,
      wx_errmsg: String(b?.wx_errmsg || (status === 'pending_auth' ? '等待第三方平台授权后自动同步' : '')),
      synced_at: b?.synced_at != null ? Number(b.synced_at) : null,
    };
  });

  const synced_count = bindings.filter((b) => b.status === 'synced').length;
  const pending_count = bindings.filter((b) => b.status === 'pending_auth').length;
  const failed_count = bindings.filter((b) => b.status === 'failed').length;

  return {
    id: Number(row.id),
    wechat_id: String(row.wechat_id),
    label: String(row.label || ''),
    role: normalizeRole(String(row.role || 'qa')),
    scope_mode: scopeMode,
    target_games: targetGames,
    enabled: Number(row.enabled ?? 1) === 1,
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    bindings,
    synced_count,
    pending_count,
    failed_count,
    target_count: targetGames.length,
  };
}

async function getTesterById(id: number): Promise<GameTesterRecord | null> {
  await ensureTesterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencers WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows.length) return null;
  const [bindings] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencer_bindings WHERE experiencer_id = ?`,
    [id],
  );
  return hydrateTesterRecord(rows[0], bindings);
}

async function syncSingleTesterBindings(
  experiencerId: number,
  wechatId: string,
  targetGames: string[],
  opts?: { onlyGameKeys?: string[]; unbindRemovedGames?: boolean },
): Promise<{ synced: number; pending: number; failed: number }> {
  await ensureTesterTables();
  const pool = await getMysqlPool();
  const [existingRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencer_bindings WHERE experiencer_id = ?`,
    [experiencerId],
  );
  const existingByGame = new Map<string, RowDataPacket>();
  for (const r of existingRows) {
    existingByGame.set(resolveCanonicalGameKey(String(r.game_key)), r);
  }

  // 若缩小了目标游戏范围，自动从移除的游戏中解绑并清理记录
  if (opts?.unbindRemovedGames) {
    const targetSet = new Set(targetGames);
    const removed = existingRows.filter((r) => !targetSet.has(resolveCanonicalGameKey(String(r.game_key))));
    await runWithConcurrency(removed, 4, async (r) => {
      const gk = resolveCanonicalGameKey(String(r.game_key));
      if (String(r.status) === 'synced') {
        await callWechatUnbindTester(gk, {
          wechatId,
          userstr: String(r.userstr || ''),
        }).catch(() => null);
      }
      await pool.query(
        `DELETE FROM game_experiencer_bindings WHERE experiencer_id = ? AND game_key = ?`,
        [experiencerId, gk],
      );
    });
  }

  const filterSet = opts?.onlyGameKeys ? new Set(opts.onlyGameKeys.map((k) => resolveCanonicalGameKey(k))) : null;
  const gamesToProcess = targetGames.filter((gk) => !filterSet || filterSet.has(gk));

  let synced = 0;
  let pending = 0;
  let failed = 0;
  const now = Date.now();

  await runWithConcurrency(gamesToProcess, 4, async (gk) => {
    const prev = existingByGame.get(gk);
    if (prev && String(prev.status) === 'synced') {
      synced++;
      return;
    }
    const outcome = await callWechatBindTester(gk, wechatId);
    let status: TesterBindingStatus = 'pending_auth';
    let userstr = String(prev?.userstr || '');
    let syncedAt: number | null = prev?.synced_at != null ? Number(prev.synced_at) : null;

    if (outcome.ok) {
      status = 'synced';
      if (outcome.data?.userstr) userstr = outcome.data.userstr;
      syncedAt = now;
      synced++;
    } else if (outcome.executed_via === 'guided_only') {
      status = 'pending_auth';
      pending++;
    } else {
      status = 'failed';
      failed++;
    }

    await pool.query(
      `INSERT INTO game_experiencer_bindings
         (experiencer_id, game_key, status, userstr, wx_errcode, wx_errmsg, synced_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         userstr = IF(VALUES(userstr) != '', VALUES(userstr), userstr),
         wx_errcode = VALUES(wx_errcode),
         wx_errmsg = VALUES(wx_errmsg),
         synced_at = VALUES(synced_at),
         updated_at = VALUES(updated_at)`,
      [
        experiencerId,
        gk,
        status,
        userstr,
        outcome.wx_errcode ?? null,
        String(outcome.wx_errmsg || '').slice(0, 250),
        syncedAt,
        now,
      ],
    );
  });

  return { synced, pending, failed };
}

export async function listTestersOverview(opts?: { refreshWechat?: boolean }): Promise<TestersOverviewResponse> {
  await ensureTesterTables();
  const pool = await getMysqlPool();
  const [testerRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencers ORDER BY updated_at DESC, id DESC`,
  );
  const [bindingRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencer_bindings`,
  );
  const bindingsByExp = new Map<number, RowDataPacket[]>();
  for (const b of bindingRows) {
    const eid = Number(b.experiencer_id);
    const list = bindingsByExp.get(eid) || [];
    list.push(b);
    bindingsByExp.set(eid, list);
  }

  const testers = testerRows.map((row) =>
    hydrateTesterRecord(row, bindingsByExp.get(Number(row.id)) || []),
  );

  const wechatGames = ALL_GAMES.filter((g) => Boolean(g.wechatAppId));
  const [open_platform, snapshots] = await Promise.all([
    getOpenPlatformStatusSummary(),
    runWithConcurrency(wechatGames, 5, (g) =>
      fetchWechatLiveVersionSnapshot(g.gameKey, { forceRefresh: Boolean(opts?.refreshWechat) }),
    ),
  ]);

  const game_quotas: GameTesterQuotaRow[] = wechatGames.map((g, idx) => ({
    game_key: g.gameKey,
    display_name: g.displayName,
    wechat_app_id: g.wechatAppId || '',
    third_party_authorized: Boolean(snapshots[idx]?.third_party_authorized),
    experiencer_count: snapshots[idx]?.experiencer_count ?? null,
  }));

  return {
    ok: true,
    testers,
    game_quotas,
    open_platform,
  };
}

export async function upsertTesterAndSync(input: {
  wechat_id: string;
  label?: string;
  role?: string;
  scope_mode?: string;
  game_keys?: string[];
}): Promise<TesterActionResponse> {
  await ensureTesterTables();
  const wechatId = normalizeWechatId(input.wechat_id);
  const norm = wechatId.toLowerCase();
  const label = String(input.label || '').trim().slice(0, 80);
  const role = normalizeRole(input.role);
  const { scope_mode, target_games } = normalizeScope(input.scope_mode, input.game_keys);
  const pool = await getMysqlPool();
  const now = Date.now();

  const [existing] = await pool.query<RowDataPacket[]>(
    `SELECT id FROM game_experiencers WHERE wechat_id_norm = ? LIMIT 1`,
    [norm],
  );

  let id: number;
  if (existing.length > 0) {
    id = Number(existing[0].id);
    await pool.query(
      `UPDATE game_experiencers
       SET wechat_id = ?, label = ?, role = ?, scope_mode = ?, target_games_json = ?, enabled = 1, updated_at = ?
       WHERE id = ?`,
      [wechatId, label, role, scope_mode, JSON.stringify(target_games), now, id],
    );
  } else {
    const [res] = await pool.query<ResultSetHeader>(
      `INSERT INTO game_experiencers
         (wechat_id, wechat_id_norm, label, role, scope_mode, target_games_json, enabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [wechatId, norm, label, role, scope_mode, JSON.stringify(target_games), now, now],
    );
    id = Number(res.insertId);
  }

  const counts = await syncSingleTesterBindings(id, wechatId, target_games, { unbindRemovedGames: true });
  const tester = await getTesterById(id);

  let message = '';
  if (counts.synced === target_games.length) {
    message = `已生效：${label || wechatId} 已加入全部 ${counts.synced} 款小游戏体验成员`;
  } else if (counts.synced > 0) {
    message = `已生效 ${counts.synced} 款，待授权同步 ${counts.pending} 款${counts.failed ? `，失败 ${counts.failed} 款` : ''}`;
  } else if (counts.pending > 0 && counts.failed === 0) {
    message = `已加入工作室体验名单（${counts.pending} 款待第三方平台过审授权后自动/一键同步生效）`;
  } else {
    message = `已保存名单：生效 ${counts.synced} 款，待授权 ${counts.pending} 款，失败 ${counts.failed} 款`;
  }

  return {
    ok: true,
    tester: tester || undefined,
    synced_games: counts.synced,
    pending_games: counts.pending,
    failed_games: counts.failed,
    message,
  };
}

export async function syncTesterById(
  id: number,
  patch?: {
    label?: string;
    role?: string;
    scope_mode?: string;
    game_keys?: string[];
  },
): Promise<TesterActionResponse> {
  const existing = await getTesterById(id);
  if (!existing) throw new Error('体验成员不存在');

  let targetGames = existing.target_games;
  if (patch && (patch.label !== undefined || patch.role !== undefined || patch.scope_mode !== undefined || patch.game_keys !== undefined)) {
    const nextLabel = patch.label !== undefined ? String(patch.label).trim().slice(0, 80) : existing.label;
    const nextRole = patch.role !== undefined ? normalizeRole(patch.role) : existing.role;
    const nextScope = normalizeScope(
      patch.scope_mode ?? existing.scope_mode,
      patch.game_keys ?? existing.target_games,
    );
    targetGames = nextScope.target_games;
    const pool = await getMysqlPool();
    await pool.query(
      `UPDATE game_experiencers
       SET label = ?, role = ?, scope_mode = ?, target_games_json = ?, updated_at = ?
       WHERE id = ?`,
      [nextLabel, nextRole, nextScope.scope_mode, JSON.stringify(targetGames), Date.now(), id],
    );
  }

  const counts = await syncSingleTesterBindings(id, existing.wechat_id, targetGames, {
    unbindRemovedGames: true,
  });
  const tester = await getTesterById(id);
  const message =
    counts.synced > 0
      ? `同步完成：已生效 ${counts.synced}/${targetGames.length} 款${counts.pending ? `（${counts.pending} 款待授权）` : ''}${counts.failed ? `，失败 ${counts.failed} 款` : ''}`
      : counts.pending > 0
        ? `当前仍有 ${counts.pending} 款小游戏尚未完成第三方平台授权，过审授权后点击同步即可一键生效`
        : `同步完成：失败 ${counts.failed} 款，请查看具体失败原因`;

  return {
    ok: true,
    tester: tester || undefined,
    synced_games: counts.synced,
    pending_games: counts.pending,
    failed_games: counts.failed,
    message,
  };
}

export async function syncAllTesters(opts?: { gameKey?: string }): Promise<{
  ok: boolean;
  total_testers: number;
  synced_games: number;
  pending_games: number;
  failed_games: number;
  message: string;
}> {
  await ensureTesterTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM game_experiencers WHERE enabled = 1 ORDER BY id ASC`,
  );
  const [bindingRows] = await pool.query<RowDataPacket[]>(`SELECT * FROM game_experiencer_bindings`);
  const byExp = new Map<number, RowDataPacket[]>();
  for (const b of bindingRows) {
    const eid = Number(b.experiencer_id);
    const list = byExp.get(eid) || [];
    list.push(b);
    byExp.set(eid, list);
  }

  let synced = 0;
  let pending = 0;
  let failed = 0;
  const onlyGameKeys = opts?.gameKey ? [resolveCanonicalGameKey(opts.gameKey)] : undefined;

  for (const r of rows) {
    const t = hydrateTesterRecord(r, byExp.get(Number(r.id)) || []);
    const c = await syncSingleTesterBindings(t.id, t.wechat_id, t.target_games, { onlyGameKeys });
    synced += c.synced;
    pending += c.pending;
    failed += c.failed;
  }

  const message =
    rows.length === 0
      ? '工作室体验名单为空，请先添加体验成员'
      : synced > 0
        ? `已同步 ${rows.length} 位成员：生效 ${synced} 项，待授权 ${pending} 项${failed ? `，失败 ${failed} 项` : ''}`
        : `已检查 ${rows.length} 位成员：${pending} 项等待第三方平台授权后一键生效${failed ? `，失败 ${failed} 项` : ''}`;

  return {
    ok: true,
    total_testers: rows.length,
    synced_games: synced,
    pending_games: pending,
    failed_games: failed,
    message,
  };
}

export async function deleteTesterAndUnbind(id: number): Promise<TesterActionResponse> {
  const existing = await getTesterById(id);
  if (!existing) throw new Error('体验成员不存在');

  let unbound = 0;
  let failed = 0;
  const syncedBindings = existing.bindings.filter((b) => b.status === 'synced');
  await runWithConcurrency(syncedBindings, 4, async (b) => {
    const res = await callWechatUnbindTester(b.game_key, {
      wechatId: existing.wechat_id,
      userstr: b.userstr,
    });
    if (res.ok) unbound++;
    else if (res.executed_via === 'third_party') failed++;
  });

  const pool = await getMysqlPool();
  await pool.query(`DELETE FROM game_experiencer_bindings WHERE experiencer_id = ?`, [id]);
  await pool.query(`DELETE FROM game_experiencers WHERE id = ?`, [id]);

  return {
    ok: true,
    unbound_games: unbound,
    failed_games: failed,
    message:
      unbound > 0
        ? `已将 ${existing.label || existing.wechat_id} 从工作室名单移除，并同步解绑 ${unbound} 款小游戏`
        : `已将 ${existing.label || existing.wechat_id} 从工作室体验名单移除`,
  };
}
