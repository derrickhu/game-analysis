/**
 * 微信公众平台（MP）全权限项目成员批量授权后台服务。
 *
 * 闭环流程：
 *   1. 在经分站点「成员管理」填写微信号 + 权限（默认全选：运营者+开发者+数据分析者 = 7）+ 目标游戏（默认全 16 款微信小游戏）；
 *   2. 后端按「已有保活 MP 会话的游戏优先」入队 `wx_mp_member_jobs`；
 *   3. 本机受托执行器（luckygua-release-runner）依次认领任务，打开官方 `mp.weixin.qq.com/wxamp/user/managev2`，
 *      自动搜索微信号、勾选全部权限、推送官方微信确认二维码到前端连续扫码台，确认后自动点击绑定并复核回执；
 *   4. 若该微信号已是某款游戏的超级管理员或全权限项目成员，自动免扫码直接标绿通过并无缝切入下一款游戏。
 */

import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import {
  WX_MP_FULL_AUTHORITY_MASK,
  WX_MP_FUNC_FULL_MASK,
  isActiveMpMemberJobStatus,
  isMemberJobFullySatisfied,
  normalizeAuthorityMask,
  normalizeFuncPermissionMask,
  normalizeMemberWechatId,
  summarizeMemberJobs,
  type WxMpMemberJobRecord,
  type WxMpMemberJobStatus,
  type WxMpMemberOverviewResponse,
  type WxMpMemberScanPhase,
  type WxMpMemberScopeMode,
  type WxMpProjectMemberRecord,
} from '../shared/wx-mp-members';
import { getMysqlPool } from './db';
import { getRunnerStatusSummary, listWechatMpSessionSnapshots } from './release-runner';

const JOB_STALE_TIMEOUT_MS = 12 * 60_000;

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

async function ensureColumn(
  pool: Awaited<ReturnType<typeof getMysqlPool>>,
  table: string,
  column: string,
  definition: string,
): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(`SHOW COLUMNS FROM ${table} LIKE ?`, [column]);
  if (rows.length === 0) {
    await pool.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export async function ensureWxMpMemberTables(): Promise<void> {
  if (tablesReady) return;
  if (tablesPromise) return tablesPromise;
  tablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_mp_project_members (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        wechat_id VARCHAR(128) NOT NULL,
        wechat_id_norm VARCHAR(128) NOT NULL,
        label VARCHAR(128) NOT NULL DEFAULT '',
        authority_mask INT NOT NULL DEFAULT 7,
        func_permission_mask INT NOT NULL DEFAULT 31,
        scope_mode VARCHAR(16) NOT NULL DEFAULT 'all',
        target_games_json TEXT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        UNIQUE KEY uniq_wx_mp_member (wechat_id_norm)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_mp_member_jobs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        member_id BIGINT UNSIGNED NOT NULL,
        wechat_id VARCHAR(128) NOT NULL,
        label VARCHAR(128) NOT NULL DEFAULT '',
        game_key VARCHAR(64) NOT NULL,
        display_name VARCHAR(128) NOT NULL DEFAULT '',
        app_id VARCHAR(64) NOT NULL DEFAULT '',
        target_authority INT NOT NULL DEFAULT 7,
        granted_authority INT NOT NULL DEFAULT 0,
        target_func_permission INT NOT NULL DEFAULT 31,
        granted_func_permission INT NOT NULL DEFAULT 0,
        func_permission_note VARCHAR(256) NOT NULL DEFAULT '',
        status VARCHAR(24) NOT NULL DEFAULT 'pending',
        scan_phase VARCHAR(24) NOT NULL DEFAULT '',
        runner_id VARCHAR(96) NOT NULL DEFAULT '',
        step_text VARCHAR(256) NOT NULL DEFAULT '',
        scan_hint VARCHAR(512) NOT NULL DEFAULT '',
        qr_image_data_url MEDIUMTEXT NULL,
        result_screenshot_data_url MEDIUMTEXT NULL,
        member_nickname VARCHAR(128) NOT NULL DEFAULT '',
        member_openid VARCHAR(128) NOT NULL DEFAULT '',
        already_bound_role VARCHAR(16) NOT NULL DEFAULT '',
        error_message VARCHAR(1000) NOT NULL DEFAULT '',
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        finished_at BIGINT NULL,
        KEY idx_wmj_status_created (status, created_at),
        KEY idx_wmj_member_game (member_id, game_key, id)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    // 存量表向后兼容自动补列（线上升级零停机）
    await ensureColumn(pool, 'wx_mp_project_members', 'func_permission_mask', 'INT NOT NULL DEFAULT 31 AFTER authority_mask');
    await ensureColumn(pool, 'wx_mp_member_jobs', 'target_func_permission', 'INT NOT NULL DEFAULT 31 AFTER granted_authority');
    await ensureColumn(pool, 'wx_mp_member_jobs', 'granted_func_permission', 'INT NOT NULL DEFAULT 0 AFTER target_func_permission');
    await ensureColumn(pool, 'wx_mp_member_jobs', 'func_permission_note', "VARCHAR(256) NOT NULL DEFAULT '' AFTER granted_func_permission");
    tablesReady = true;
  })().finally(() => {
    tablesPromise = null;
  });
  return tablesPromise;
}

function allWechatGameKeys(): string[] {
  return ALL_GAMES.filter((g) => Boolean(g.wechatAppId)).map((g) => g.gameKey);
}

function normalizeScope(scopeMode?: string, gameKeys?: string[]): {
  scope_mode: WxMpMemberScopeMode;
  target_games: string[];
} {
  const allKeys = allWechatGameKeys();
  const mode: WxMpMemberScopeMode = scopeMode === 'selected' ? 'selected' : 'all';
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

function mapJobRow(row: RowDataPacket, opts?: { omitLargeImages?: boolean }): WxMpMemberJobRecord {
  const omit = Boolean(opts?.omitLargeImages);
  const rawStatus = String(row.status || 'pending');
  const status: WxMpMemberJobStatus =
    rawStatus === 'running' ||
    rawStatus === 'awaiting_scan' ||
    rawStatus === 'succeeded' ||
    rawStatus === 'failed' ||
    rawStatus === 'cancelled'
      ? rawStatus
      : 'pending';
  const rawPhase = String(row.scan_phase || '');
  const scanPhase: WxMpMemberScanPhase = rawPhase === 'login' || rawPhase === 'confirm' ? rawPhase : '';
  const rawBound = String(row.already_bound_role || '');
  const alreadyBound: '' | 'admin' | 'member' =
    rawBound === 'admin' || rawBound === 'member' ? rawBound : '';

  return {
    id: Number(row.id),
    member_id: Number(row.member_id),
    wechat_id: String(row.wechat_id || ''),
    label: String(row.label || ''),
    game_key: resolveCanonicalGameKey(String(row.game_key || '')),
    display_name: String(row.display_name || row.game_key || ''),
    app_id: String(row.app_id || ''),
    target_authority: Number(row.target_authority || WX_MP_FULL_AUTHORITY_MASK),
    granted_authority: Number(row.granted_authority || 0),
    target_func_permission:
      row.target_func_permission !== undefined && row.target_func_permission !== null
        ? Number(row.target_func_permission)
        : WX_MP_FUNC_FULL_MASK,
    granted_func_permission: Number(row.granted_func_permission || 0),
    func_permission_note: String(row.func_permission_note || ''),
    status,
    scan_phase: scanPhase,
    runner_id: String(row.runner_id || ''),
    step_text: String(row.step_text || ''),
    scan_hint: String(row.scan_hint || ''),
    qr_image_data_url: omit ? '' : String(row.qr_image_data_url || ''),
    result_screenshot_data_url: omit ? '' : String(row.result_screenshot_data_url || ''),
    member_nickname: String(row.member_nickname || ''),
    member_openid: String(row.member_openid || ''),
    already_bound_role: alreadyBound,
    error_message: String(row.error_message || ''),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    finished_at: row.finished_at != null ? Number(row.finished_at) : null,
  };
}

async function expireStaleMpMemberJobs(): Promise<void> {
  const pool = await getMysqlPool();
  const now = Date.now();
  const cutoff = now - JOB_STALE_TIMEOUT_MS;
  await pool.query(
    `UPDATE wx_mp_member_jobs
        SET status = 'failed',
            step_text = '等待扫码或执行器超时，可一键重试',
            error_message = '任务超过 12 分钟未收到响应，已自动释放，可点击重试继续',
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE status IN ('pending', 'running', 'awaiting_scan')
        AND updated_at < ?`,
    [now, now, cutoff],
  );
}

/**
 * 优先排列已有保活 MP 会话的游戏，让老板前几款直接扫授权确认码，无需先扫登录码。
 */
async function orderGamesAliveFirst(gameKeys: string[]): Promise<{
  ordered: string[];
  aliveSet: Set<string>;
}> {
  const mpMap = await listWechatMpSessionSnapshots().catch(() => new Map());
  const aliveSet = new Set<string>();
  for (const [k, snap] of mpMap.entries()) {
    if (snap?.session_alive) aliveSet.add(resolveCanonicalGameKey(k));
  }
  const alive: string[] = [];
  const rest: string[] = [];
  for (const gk of gameKeys) {
    if (aliveSet.has(gk)) alive.push(gk);
    else rest.push(gk);
  }
  return { ordered: [...alive, ...rest], aliveSet };
}

function hydrateMember(
  row: RowDataPacket,
  allJobs: WxMpMemberJobRecord[],
): WxMpProjectMemberRecord {
  const allKeys = allWechatGameKeys();
  const scopeMode: WxMpMemberScopeMode = row.scope_mode === 'selected' ? 'selected' : 'all';
  let targetGames = allKeys;
  if (scopeMode === 'selected' && row.target_games_json) {
    try {
      const parsed = JSON.parse(String(row.target_games_json));
      if (Array.isArray(parsed) && parsed.length > 0) {
        targetGames = parsed
          .map((k) => resolveCanonicalGameKey(String(k)))
          .filter((k) => allKeys.includes(k));
      }
    } catch {
      targetGames = allKeys;
    }
  }

  const authorityMask = Number(row.authority_mask || WX_MP_FULL_AUTHORITY_MASK);
  const funcPermissionMask =
    row.func_permission_mask !== undefined && row.func_permission_mask !== null
      ? Number(row.func_permission_mask)
      : WX_MP_FUNC_FULL_MASK;

  const summary = summarizeMemberJobs(targetGames, allJobs, {
    targetAuthority: authorityMask,
    targetFuncPermission: funcPermissionMask,
  });
  const latestPerGame: WxMpMemberJobRecord[] = targetGames.map((gk) => {
    const existing = summary.latestByGame.get(gk);
    if (existing) return existing;
    const desc = getGameDescriptor(gk);
    return {
      id: 0,
      member_id: Number(row.id),
      wechat_id: String(row.wechat_id),
      label: String(row.label || ''),
      game_key: gk,
      display_name: desc?.displayName || gk,
      app_id: desc?.wechatAppId || '',
      target_authority: authorityMask,
      granted_authority: 0,
      target_func_permission: funcPermissionMask,
      granted_func_permission: 0,
      func_permission_note: '',
      status: 'pending',
      scan_phase: '',
      runner_id: '',
      step_text: '未发起授权',
      scan_hint: '',
      qr_image_data_url: '',
      result_screenshot_data_url: '',
      member_nickname: '',
      member_openid: '',
      already_bound_role: '',
      error_message: '',
      created_at: 0,
      updated_at: 0,
      finished_at: null,
    };
  });

  return {
    id: Number(row.id),
    wechat_id: String(row.wechat_id),
    label: String(row.label || ''),
    authority_mask: authorityMask,
    func_permission_mask: funcPermissionMask,
    scope_mode: scopeMode,
    target_games: targetGames,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    jobs: latestPerGame,
    succeeded_count: summary.succeeded_count,
    func_pending_count: summary.func_pending_count,
    active_count: summary.active_count,
    awaiting_scan_count: summary.awaiting_scan_count,
    failed_count: summary.failed_count,
    pending_count: summary.pending_count,
    target_count: targetGames.length,
  };
}

export async function getWxMpMembersOverview(): Promise<WxMpMemberOverviewResponse> {
  await ensureWxMpMemberTables();
  await expireStaleMpMemberJobs().catch(() => {});
  const pool = await getMysqlPool();

  const [runnerSummary, mpSnapMap, memberRes, jobRes] = await Promise.all([
    getRunnerStatusSummary(),
    listWechatMpSessionSnapshots().catch(() => new Map()),
    pool.query<RowDataPacket[]>(`SELECT * FROM wx_mp_project_members ORDER BY updated_at DESC, id DESC`),
    pool.query<RowDataPacket[]>(`SELECT * FROM wx_mp_member_jobs ORDER BY id DESC LIMIT 600`),
  ]);

  const aliveSessionGames: string[] = [];
  for (const [k, snap] of mpSnapMap.entries()) {
    if (snap?.session_alive) aliveSessionGames.push(resolveCanonicalGameKey(k));
  }

  const jobsByMember = new Map<number, WxMpMemberJobRecord[]>();
  const activeJobs: WxMpMemberJobRecord[] = [];
  for (const jr of jobRes[0]) {
    const isActive = isActiveMpMemberJobStatus(String(jr.status || ''));
    // 活跃任务保留实时二维码（供连续扫码台直接渲染），历史任务省略大图减轻响应体积
    const mapped = mapJobRow(jr, { omitLargeImages: !isActive });
    const list = jobsByMember.get(mapped.member_id) || [];
    list.push(mapped);
    jobsByMember.set(mapped.member_id, list);
    if (isActive) {
      activeJobs.push(mapped);
    }
  }
  activeJobs.sort((a, b) => a.id - b.id);

  const members = memberRes[0].map((mr) => hydrateMember(mr, jobsByMember.get(Number(mr.id)) || []));

  return {
    ok: true,
    runner_online: runnerSummary.online,
    wechat_runner_online: runnerSummary.wechat_online,
    alive_session_games: aliveSessionGames,
    members,
    active_jobs: activeJobs,
  };
}

export async function getWxMpMemberJobById(jobId: number): Promise<WxMpMemberJobRecord | null> {
  await ensureWxMpMemberTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM wx_mp_member_jobs WHERE id = ? LIMIT 1`,
    [jobId],
  );
  if (!rows.length) return null;
  return mapJobRow(rows[0], { omitLargeImages: false });
}

async function enqueueGamesForMember(
  memberId: number,
  wechatId: string,
  label: string,
  authorityMask: number,
  funcPermissionMask: number,
  targetGames: string[],
  opts?: { forceResync?: boolean },
): Promise<{ queued: WxMpMemberJobRecord[]; skippedCount: number }> {
  const pool = await getMysqlPool();
  const [existingRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM wx_mp_member_jobs WHERE member_id = ? ORDER BY id DESC`,
    [memberId],
  );
  const existingJobs = existingRows.map((r) => mapJobRow(r, { omitLargeImages: true }));
  const latestByGame = new Map<string, WxMpMemberJobRecord>();
  for (const j of existingJobs) {
    if (!latestByGame.has(j.game_key)) latestByGame.set(j.game_key, j);
  }

  const { ordered, aliveSet } = await orderGamesAliveFirst(targetGames);
  const queued: WxMpMemberJobRecord[] = [];
  let skippedCount = 0;
  const now = Date.now();

  for (const gk of ordered) {
    const prev = latestByGame.get(gk);
    if (prev && isActiveMpMemberJobStatus(prev.status)) {
      skippedCount += 1;
      continue;
    }
    if (
      !opts?.forceResync &&
      prev &&
      isMemberJobFullySatisfied(prev, authorityMask, funcPermissionMask)
    ) {
      skippedCount += 1;
      continue;
    }

    const desc = getGameDescriptor(gk);
    const displayName = desc?.displayName || gk;
    const appId = desc?.wechatAppId || '';
    const hasAliveSession = aliveSet.has(gk);
    const basicDoneOnly =
      prev?.status === 'succeeded' && (prev.granted_authority & authorityMask) === authorityMask;
    const initialStep = basicDoneOnly && hasAliveSession
      ? `已排队（基础角色已绑，将免扫码直达「${displayName}」功能权限管理补授全权限）`
      : hasAliveSession
        ? `已排队（命中「${displayName}」保活会话，轮到后自动授权基础角色+功能权限）`
        : `已排队（轮到后先扫码登录「${displayName}」再一键授满全部权限）`;

    const [ins] = await pool.query<ResultSetHeader>(
      `INSERT INTO wx_mp_member_jobs (
         member_id, wechat_id, label, game_key, display_name, app_id,
         target_authority, target_func_permission, status, step_text, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
      [
        memberId,
        wechatId,
        label,
        gk,
        displayName,
        appId,
        authorityMask,
        funcPermissionMask,
        initialStep,
        now,
        now,
      ],
    );
    const insertedId = Number(ins.insertId);
    const created = await getWxMpMemberJobById(insertedId);
    if (created) queued.push(created);
  }

  return { queued, skippedCount };
}

export async function createOrGrantWxMpMember(input: {
  wechat_id: string;
  label?: string;
  authority_mask?: number | number[];
  func_permission_mask?: number | number[];
  scope_mode?: string;
  game_keys?: string[];
  force_resync?: boolean;
}): Promise<{
  ok: true;
  member_id: number;
  queued_count: number;
  skipped_count: number;
  jobs: WxMpMemberJobRecord[];
  message: string;
}> {
  await ensureWxMpMemberTables();
  const wechatId = normalizeMemberWechatId(input.wechat_id);
  const wechatIdNorm = wechatId.toLowerCase();
  const label = String(input.label || '').trim().slice(0, 128);
  const authorityMask = normalizeAuthorityMask(input.authority_mask);
  const funcPermissionMask = normalizeFuncPermissionMask(input.func_permission_mask);
  const { scope_mode, target_games } = normalizeScope(input.scope_mode, input.game_keys);

  const runnerSummary = await getRunnerStatusSummary();
  if (!runnerSummary.wechat_online) {
    throw new Error('本机微信发版执行器（luckygua-release-runner）当前离线，请先保持本机执行器在线再发起全游扫码授权');
  }

  const pool = await getMysqlPool();
  const now = Date.now();
  await pool.query(
    `INSERT INTO wx_mp_project_members (
       wechat_id, wechat_id_norm, label, authority_mask, func_permission_mask, scope_mode, target_games_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       wechat_id = VALUES(wechat_id),
       label = IF(VALUES(label) <> '', VALUES(label), label),
       authority_mask = VALUES(authority_mask),
       func_permission_mask = VALUES(func_permission_mask),
       scope_mode = VALUES(scope_mode),
       target_games_json = VALUES(target_games_json),
       updated_at = VALUES(updated_at)`,
    [wechatId, wechatIdNorm, label, authorityMask, funcPermissionMask, scope_mode, JSON.stringify(target_games), now, now],
  );

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM wx_mp_project_members WHERE wechat_id_norm = ? LIMIT 1`,
    [wechatIdNorm],
  );
  const memberRow = rows[0];
  const memberId = Number(memberRow.id);
  const resolvedLabel = String(memberRow.label || label || '');

  const { queued, skippedCount } = await enqueueGamesForMember(
    memberId,
    wechatId,
    resolvedLabel,
    authorityMask,
    funcPermissionMask,
    target_games,
    { forceResync: input.force_resync },
  );

  const msg =
    queued.length > 0
      ? `已为「${resolvedLabel || wechatId}」入队 ${queued.length} 款游戏全权限授权任务（含功能权限管理）${skippedCount > 0 ? `，跳过 ${skippedCount} 款已完成/进行中游戏` : ''}`
      : `「${resolvedLabel || wechatId}」选中的 ${target_games.length} 款游戏均已完成全权限授权或正在执行中`;

  return {
    ok: true,
    member_id: memberId,
    queued_count: queued.length,
    skipped_count: skippedCount,
    jobs: queued,
    message: msg,
  };
}

export async function retryWxMpMemberGrants(
  memberId: number,
  opts?: {
    game_keys?: string[];
    force_resync?: boolean;
    authority_mask?: number | number[];
    func_permission_mask?: number | number[];
  },
): Promise<{
  ok: true;
  queued_count: number;
  skipped_count: number;
  jobs: WxMpMemberJobRecord[];
  message: string;
}> {
  await ensureWxMpMemberTables();
  const runnerSummary = await getRunnerStatusSummary();
  if (!runnerSummary.wechat_online) {
    throw new Error('本机微信发版执行器当前离线，无法重试授权任务');
  }
  const pool = await getMysqlPool();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM wx_mp_project_members WHERE id = ? LIMIT 1`,
    [memberId],
  );
  if (!rows.length) throw new Error('未找到该 MP 项目成员记录');
  const m = rows[0];
  const allKeys = allWechatGameKeys();
  let targetGames = allKeys;
  if (Array.isArray(opts?.game_keys) && opts.game_keys.length > 0) {
    targetGames = opts.game_keys
      .map((k) => resolveCanonicalGameKey(k))
      .filter((k) => allKeys.includes(k));
  } else if (m.scope_mode === 'selected' && m.target_games_json) {
    try {
      const parsed = JSON.parse(String(m.target_games_json));
      if (Array.isArray(parsed) && parsed.length > 0) {
        targetGames = parsed.map((k) => resolveCanonicalGameKey(String(k))).filter((k) => allKeys.includes(k));
      }
    } catch {
      targetGames = allKeys;
    }
  }

  const authorityMask =
    opts?.authority_mask !== undefined
      ? normalizeAuthorityMask(opts.authority_mask)
      : Number(m.authority_mask || WX_MP_FULL_AUTHORITY_MASK);
  const funcPermissionMask =
    opts?.func_permission_mask !== undefined
      ? normalizeFuncPermissionMask(opts.func_permission_mask)
      : m.func_permission_mask !== undefined && m.func_permission_mask !== null
        ? Number(m.func_permission_mask)
        : WX_MP_FUNC_FULL_MASK;

  const { queued, skippedCount } = await enqueueGamesForMember(
    memberId,
    String(m.wechat_id),
    String(m.label || ''),
    authorityMask,
    funcPermissionMask,
    targetGames,
    { forceResync: opts?.force_resync },
  );

  await pool.query(
    `UPDATE wx_mp_project_members SET authority_mask = ?, func_permission_mask = ?, updated_at = ? WHERE id = ?`,
    [authorityMask, funcPermissionMask, Date.now(), memberId],
  );

  return {
    ok: true,
    queued_count: queued.length,
    skipped_count: skippedCount,
    jobs: queued,
    message:
      queued.length > 0
        ? `已重新入队 ${queued.length} 款待授权/补授功能权限的游戏`
        : '目标游戏均已生效全权限（含功能权限管理）或正在执行中，无需重复入队',
  };
}

export async function cancelWxMpMemberJobs(memberId: number): Promise<{ ok: true; cancelled_count: number }> {
  await ensureWxMpMemberTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [res] = await pool.query<ResultSetHeader>(
    `UPDATE wx_mp_member_jobs
        SET status = 'cancelled',
            step_text = '已手动取消',
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE member_id = ?
        AND status IN ('pending', 'running', 'awaiting_scan')`,
    [now, now, memberId],
  );
  return { ok: true, cancelled_count: Number(res.affectedRows || 0) };
}

export async function cancelSingleWxMpMemberJob(jobId: number): Promise<{ ok: true; cancelled: boolean }> {
  await ensureWxMpMemberTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [res] = await pool.query<ResultSetHeader>(
    `UPDATE wx_mp_member_jobs
        SET status = 'cancelled',
            step_text = '已跳过该游戏',
            qr_image_data_url = NULL,
            finished_at = ?,
            updated_at = ?
      WHERE id = ?
        AND status IN ('pending', 'running', 'awaiting_scan')`,
    [now, now, jobId],
  );
  return { ok: true, cancelled: Number(res.affectedRows || 0) > 0 };
}

export async function deleteWxMpMemberRecord(memberId: number): Promise<{ ok: true }> {
  await ensureWxMpMemberTables();
  const pool = await getMysqlPool();
  await cancelWxMpMemberJobs(memberId);
  await pool.query(`DELETE FROM wx_mp_member_jobs WHERE member_id = ?`, [memberId]);
  await pool.query(`DELETE FROM wx_mp_project_members WHERE id = ?`, [memberId]);
  return { ok: true };
}

/** 本机执行器认领下一条待处理的微信 MP 成员授权任务（串行一次认领 1 款，配合连续扫码台流畅切换）。 */
export async function claimNextWxMpMemberJob(runnerId: string): Promise<WxMpMemberJobRecord | null> {
  await ensureWxMpMemberTables();
  await expireStaleMpMemberJobs().catch(() => {});
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // 严格串行：若已有 running / awaiting_scan 任务，不再同时抢占下一款，避免扫码弹窗互相覆盖
    const [activeRows] = await conn.query<RowDataPacket[]>(
      `SELECT id FROM wx_mp_member_jobs WHERE status IN ('running', 'awaiting_scan') LIMIT 1 FOR UPDATE`,
    );
    if (activeRows.length > 0) {
      await conn.commit();
      return null;
    }

    const [rows] = await conn.query<RowDataPacket[]>(
      `SELECT * FROM wx_mp_member_jobs WHERE status = 'pending' ORDER BY id ASC LIMIT 1 FOR UPDATE`,
    );
    if (!rows.length) {
      await conn.commit();
      return null;
    }

    const row = rows[0];
    const now = Date.now();
    await conn.query(
      `UPDATE wx_mp_member_jobs
          SET status = 'running',
              runner_id = ?,
              step_text = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        String(runnerId || '').slice(0, 96),
        `本机执行器已接单，正在连接「${String(row.display_name || row.game_key)}」微信公众平台…`,
        now,
        row.id,
      ],
    );
    await conn.commit();
    return getWxMpMemberJobById(Number(row.id));
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

export async function updateWxMpMemberJobProgress(
  jobId: number,
  patch: {
    status?: WxMpMemberJobStatus;
    scan_phase?: WxMpMemberScanPhase;
    step_text?: string;
    scan_hint?: string;
    qr_image_data_url?: string | null;
    result_screenshot_data_url?: string | null;
    granted_authority?: number;
    granted_func_permission?: number;
    func_permission_note?: string;
    member_nickname?: string;
    member_openid?: string;
    already_bound_role?: '' | 'admin' | 'member';
    error_message?: string;
  },
): Promise<WxMpMemberJobRecord | null> {
  await ensureWxMpMemberTables();
  const pool = await getMysqlPool();
  const current = await getWxMpMemberJobById(jobId);
  if (!current) return null;
  // 若已被用户在前端手动跳过/取消，忽略迟到的中间状态上报（不覆写 cancelled）
  if (current.status === 'cancelled') return current;

  const sets: string[] = [];
  const params: unknown[] = [];
  const now = Date.now();

  if (patch.status) {
    sets.push('status = ?');
    params.push(patch.status);
    if (patch.status === 'succeeded' || patch.status === 'failed' || patch.status === 'cancelled') {
      sets.push('finished_at = ?');
      params.push(now);
    }
  }
  if (patch.scan_phase !== undefined) {
    sets.push('scan_phase = ?');
    params.push(String(patch.scan_phase || '').slice(0, 24));
  }
  if (patch.step_text !== undefined) {
    sets.push('step_text = ?');
    params.push(String(patch.step_text || '').slice(0, 256));
  }
  if (patch.scan_hint !== undefined) {
    sets.push('scan_hint = ?');
    params.push(String(patch.scan_hint || '').slice(0, 512));
  }
  if (patch.qr_image_data_url !== undefined) {
    sets.push('qr_image_data_url = ?');
    params.push(patch.qr_image_data_url || null);
  }
  if (patch.result_screenshot_data_url !== undefined) {
    sets.push('result_screenshot_data_url = ?');
    params.push(patch.result_screenshot_data_url || null);
  }
  if (patch.granted_authority !== undefined) {
    sets.push('granted_authority = ?');
    params.push(Number(patch.granted_authority || 0));
  }
  if (patch.granted_func_permission !== undefined) {
    sets.push('granted_func_permission = ?');
    params.push(Number(patch.granted_func_permission || 0));
  }
  if (patch.func_permission_note !== undefined) {
    sets.push('func_permission_note = ?');
    params.push(String(patch.func_permission_note || '').slice(0, 256));
  }
  if (patch.member_nickname !== undefined) {
    sets.push('member_nickname = ?');
    params.push(String(patch.member_nickname || '').slice(0, 128));
  }
  if (patch.member_openid !== undefined) {
    sets.push('member_openid = ?');
    params.push(String(patch.member_openid || '').slice(0, 128));
  }
  if (patch.already_bound_role !== undefined) {
    sets.push('already_bound_role = ?');
    params.push(String(patch.already_bound_role || '').slice(0, 16));
  }
  if (patch.error_message !== undefined) {
    sets.push('error_message = ?');
    params.push(String(patch.error_message || '').slice(0, 1000));
  }

  sets.push('updated_at = ?');
  params.push(now);
  params.push(jobId);

  await pool.query(`UPDATE wx_mp_member_jobs SET ${sets.join(', ')} WHERE id = ?`, params);
  return getWxMpMemberJobById(jobId);
}
