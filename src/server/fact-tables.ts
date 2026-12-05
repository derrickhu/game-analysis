import { getMysqlPool, isMysqlMode } from './db';
import {
  PROD_ENV_FILTER_SQL,
  isGmUserKey,
  loadActiveGmAccountNorms,
  loadAnonToUserMap,
  resolveStitchedUserKey,
} from './identity-stitching';
import { buildSlotEcpmCalibration, resolveCalibratedEcpm, toLocalDateKey } from './metrics/ltv';
import { toShanghaiDateKey } from './time';

/**
 * 6 张永久保留的 DWD 通用日事实表（按 game_key × date_key × platform × app_version 聚合）：
 * 1. fact_boot_funnel_daily      —— 首屏启动加载漏斗与 P50/P90 耗时
 * 2. fact_tutorial_funnel_daily  —— 全游通用新手引导每步转化（自动兼容 guide_step）
 * 3. fact_level_progress_daily   —— 全游通用关卡开局/通关/失败/时长（取代仅 hotpot 硬编码）
 * 4. fact_ad_placement_daily     —— 全游分点位 5 步广告漏斗与分广告位精准 eCPM 收益
 * 5. fact_economy_daily          —— 全游核心货币产出/消耗账本（source/sink）
 * 6. fact_tech_health_daily      —— 全游崩溃/异常率、客户端丢包、会话时长（按机型档位×网络）
 *
 * 设计目的：彻底终结 analytics_events 7 天硬删除后的历史数据断崖，
 * 同时为运营/研发/发行及各岗位 AI Agent 提供跨版本、跨月份的统一查询底座。
 */

export type FactTableType = 'boot' | 'tutorial' | 'level' | 'ad' | 'economy' | 'tech';

let tablesReady = false;

export async function ensureFactTables(): Promise<void> {
  if (!isMysqlMode() || tablesReady) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_boot_funnel_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      stage VARCHAR(48) NOT NULL,
      users_cnt INT NOT NULL DEFAULT 0,
      events_cnt INT NOT NULL DEFAULT 0,
      p50_ms INT NOT NULL DEFAULT 0,
      p90_ms INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, stage),
      INDEX idx_boot_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_tutorial_funnel_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      step_id VARCHAR(64) NOT NULL,
      users_cnt INT NOT NULL DEFAULT 0,
      events_cnt INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, step_id),
      INDEX idx_tut_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_level_progress_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      level_id VARCHAR(64) NOT NULL,
      start_users INT NOT NULL DEFAULT 0,
      start_cnt INT NOT NULL DEFAULT 0,
      clear_users INT NOT NULL DEFAULT 0,
      clear_cnt INT NOT NULL DEFAULT 0,
      fail_cnt INT NOT NULL DEFAULT 0,
      clear_rate DOUBLE NULL,
      avg_duration_ms INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, level_id),
      INDEX idx_lvl_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_ad_placement_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      ad_type VARCHAR(32) NOT NULL,
      scene VARCHAR(64) NOT NULL,
      entry_show_cnt INT NOT NULL DEFAULT 0,
      req_cnt INT NOT NULL DEFAULT 0,
      show_cnt INT NOT NULL DEFAULT 0,
      complete_cnt INT NOT NULL DEFAULT 0,
      error_cnt INT NOT NULL DEFAULT 0,
      show_users INT NOT NULL DEFAULT 0,
      fill_rate DOUBLE NULL,
      complete_rate DOUBLE NULL,
      estimated_rev_cny DOUBLE NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, ad_type, scene),
      INDEX idx_adp_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_economy_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      currency VARCHAR(32) NOT NULL,
      direction VARCHAR(12) NOT NULL,
      reason VARCHAR(64) NOT NULL,
      users_cnt INT NOT NULL DEFAULT 0,
      events_cnt INT NOT NULL DEFAULT 0,
      total_delta DOUBLE NOT NULL DEFAULT 0,
      avg_balance_after DOUBLE NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, currency, direction, reason),
      INDEX idx_eco_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS fact_tech_health_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL,
      app_version VARCHAR(32) NOT NULL,
      device_tier VARCHAR(16) NOT NULL,
      device_network VARCHAR(32) NOT NULL,
      active_users INT NOT NULL DEFAULT 0,
      error_cnt INT NOT NULL DEFAULT 0,
      error_users INT NOT NULL DEFAULT 0,
      sdk_dropped_cnt INT NOT NULL DEFAULT 0,
      session_cnt INT NOT NULL DEFAULT 0,
      valid_duration_sessions INT NOT NULL DEFAULT 0,
      avg_session_duration_ms INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, platform, app_version, device_tier, device_network),
      INDEX idx_tech_game_date (game_key, date_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  tablesReady = true;
}

interface RawFactEvent {
  event_name: string;
  event_ts: number;
  platform: string;
  app_version: string;
  user_id: string;
  anonymous_id: string;
  device_network: string;
  params_json: string | Record<string, unknown>;
}

function parseParams(raw: RawFactEvent['params_json']): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function clip(v: unknown, maxLen: number, fallback = ''): string {
  const s = v === undefined || v === null ? '' : String(v).trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Math.round(sorted[idx]);
}

function dateStartMs(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00+08:00`).getTime();
}

function dateEndMs(dateKey: string): number {
  return new Date(`${dateKey}T23:59:59.999+08:00`).getTime();
}

function isAdCompleted(params: Record<string, unknown>): boolean {
  const v = params.completed ?? params.is_ended ?? params.isEnded;
  return v === true || v === 1 || v === 'true' || v === '1';
}

export interface RecomputeFactsResult {
  game_key: string;
  from_date: string;
  to_date: string;
  boot_rows: number;
  tutorial_rows: number;
  level_rows: number;
  ad_rows: number;
  economy_rows: number;
  tech_rows: number;
}

async function replaceTableRows(
  table: string,
  gameKey: string,
  fromDate: string,
  toDate: string,
  cols: string[],
  rows: unknown[][],
): Promise<number> {
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`DELETE FROM ${table} WHERE game_key = ? AND date_key BETWEEN ? AND ?`, [
      gameKey,
      fromDate,
      toDate,
    ]);
    const CHUNK = 300;
    const placeholders = `(${cols.map(() => '?').join(',')})`;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      const flat: unknown[] = [];
      for (const r of slice) flat.push(...r);
      await conn.query(
        `INSERT INTO ${table} (${cols.join(',')}) VALUES ${slice.map(() => placeholders).join(',')}`,
        flat,
      );
    }
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function recomputeFactTablesForGame(
  gameKey: string,
  options: { fromDate?: string; toDate?: string } = {},
): Promise<RecomputeFactsResult> {
  if (!isMysqlMode()) {
    return {
      game_key: gameKey,
      from_date: options.fromDate || '',
      to_date: options.toDate || '',
      boot_rows: 0,
      tutorial_rows: 0,
      level_rows: 0,
      ad_rows: 0,
      economy_rows: 0,
      tech_rows: 0,
    };
  }
  await ensureFactTables();

  const today = toShanghaiDateKey(Date.now());
  const defaultFrom = toShanghaiDateKey(Date.now() - 6 * 86_400_000);
  const fromDate = options.fromDate && options.fromDate >= '2026-01-01' ? options.fromDate : defaultFrom;
  const toDate = options.toDate || today;
  const fromTs = dateStartMs(fromDate);
  const toTs = dateEndMs(toDate);

  const [anonMap, gmNorms, calibration] = await Promise.all([
    loadAnonToUserMap(gameKey),
    loadActiveGmAccountNorms(gameKey),
    buildSlotEcpmCalibration(gameKey, fromDate, toDate),
  ]);

  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT event_name, event_ts, platform, app_version, user_id, anonymous_id, device_network, params_json
       FROM analytics_events
      WHERE game_key = ?
        AND event_ts BETWEEN ? AND ?${PROD_ENV_FILTER_SQL}
      ORDER BY event_ts ASC`,
    [gameKey, fromTs, toTs],
  );
  const rawEvents = rows as RawFactEvent[];

  // 预计算抖音单日曝光数用于真实收入校准
  const douyinShowsByDate = new Map<string, number>();
  for (const ev of rawEvents) {
    if (ev.event_name !== 'ad_show' || ev.platform !== 'douyin') continue;
    const uk = resolveStitchedUserKey(ev.user_id, ev.anonymous_id, anonMap);
    if (!uk || isGmUserKey(uk, gmNorms)) continue;
    const dk = toLocalDateKey(Number(ev.event_ts));
    douyinShowsByDate.set(dk, (douyinShowsByDate.get(dk) || 0) + 1);
  }

  const bootAcc = new Map<string, { users: Set<string>; cnt: number; samples: number[] }>();
  const tutAcc = new Map<string, { users: Set<string>; cnt: number }>();
  const lvlAcc = new Map<
    string,
    {
      startUsers: Set<string>;
      startCnt: number;
      clearUsers: Set<string>;
      clearCnt: number;
      failCnt: number;
      durSum: number;
      durCnt: number;
    }
  >();
  const adAcc = new Map<
    string,
    {
      entryShow: number;
      req: number;
      show: number;
      complete: number;
      error: number;
      showUsers: Set<string>;
      estRev: number;
    }
  >();
  const ecoAcc = new Map<
    string,
    { users: Set<string>; cnt: number; deltaSum: number; balSum: number; balCnt: number }
  >();
  const techAcc = new Map<
    string,
    {
      activeUsers: Set<string>;
      errorCnt: number;
      errorUsers: Set<string>;
      sdkDropped: number;
      sessionCnt: number;
      validDurCnt: number;
      durSum: number;
    }
  >();

  for (const ev of rawEvents) {
    const userKey = resolveStitchedUserKey(ev.user_id, ev.anonymous_id, anonMap);
    if (!userKey || isGmUserKey(userKey, gmNorms)) continue;
    const dateKey = toLocalDateKey(Number(ev.event_ts));
    if (dateKey < fromDate || dateKey > toDate) continue;

    const platform = clip(ev.platform, 16, 'unknown').toLowerCase();
    const appVersion = clip(ev.app_version, 32, '0.0.0');
    const network = clip(ev.device_network, 32, 'unknown').toLowerCase();
    const params = parseParams(ev.params_json);
    const deviceTier = clip(params.device_tier || params._device_tier, 16, 'unknown').toLowerCase();

    // 6. Tech health bucket
    const techKey = `${dateKey}|${platform}|${appVersion}|${deviceTier}|${network}`;
    let tech = techAcc.get(techKey);
    if (!tech) {
      tech = {
        activeUsers: new Set(),
        errorCnt: 0,
        errorUsers: new Set(),
        sdkDropped: 0,
        sessionCnt: 0,
        validDurCnt: 0,
        durSum: 0,
      };
      techAcc.set(techKey, tech);
    }
    if (ev.event_name === 'session_start' || ev.event_name === 'ad_show' || ev.event_name === 'level_start') {
      tech.activeUsers.add(userKey);
    }

    switch (ev.event_name) {
      case 'boot_milestone': {
        const stage = clip(params.stage || params.step || 'unknown', 48);
        const k = `${dateKey}|${platform}|${appVersion}|${stage}`;
        let b = bootAcc.get(k);
        if (!b) {
          b = { users: new Set(), cnt: 0, samples: [] };
          bootAcc.set(k, b);
        }
        b.users.add(userKey);
        b.cnt += 1;
        const ms = num(params.elapsed_ms ?? params.duration_ms);
        if (ms > 0 && ms < 600_000 && b.samples.length < 5000) b.samples.push(ms);
        break;
      }
      case 'tutorial_step':
      case 'guide_step': {
        const stepId = clip(params.step_id ?? params.step ?? params.id ?? 'unknown', 64);
        const k = `${dateKey}|${platform}|${appVersion}|${stepId}`;
        let t = tutAcc.get(k);
        if (!t) {
          t = { users: new Set(), cnt: 0 };
          tutAcc.set(k, t);
        }
        t.users.add(userKey);
        t.cnt += 1;
        break;
      }
      case 'level_start':
      case 'level_clear':
      case 'level_fail': {
        const levelId = clip(params.level_id ?? params.level ?? params.stage_id ?? params.chapter ?? 'unknown', 64);
        const k = `${dateKey}|${platform}|${appVersion}|${levelId}`;
        let l = lvlAcc.get(k);
        if (!l) {
          l = {
            startUsers: new Set(),
            startCnt: 0,
            clearUsers: new Set(),
            clearCnt: 0,
            failCnt: 0,
            durSum: 0,
            durCnt: 0,
          };
          lvlAcc.set(k, l);
        }
        if (ev.event_name === 'level_start') {
          l.startUsers.add(userKey);
          l.startCnt += 1;
        } else if (ev.event_name === 'level_clear') {
          l.clearUsers.add(userKey);
          l.clearCnt += 1;
          const dur = num(params.duration_ms);
          if (dur > 0 && dur < 3_600_000) {
            l.durSum += dur;
            l.durCnt += 1;
          }
        } else {
          l.failCnt += 1;
        }
        break;
      }
      case 'ad_entry_show':
      case 'ad_request':
      case 'ad_show':
      case 'ad_close':
      case 'ad_error': {
        const adType = clip(params.ad_type, 32, 'rewarded').toLowerCase();
        const scene = clip(params.scene, 64, 'unknown');
        const k = `${dateKey}|${platform}|${appVersion}|${adType}|${scene}`;
        let a = adAcc.get(k);
        if (!a) {
          a = { entryShow: 0, req: 0, show: 0, complete: 0, error: 0, showUsers: new Set(), estRev: 0 };
          adAcc.set(k, a);
        }
        if (ev.event_name === 'ad_entry_show') a.entryShow += 1;
        else if (ev.event_name === 'ad_request') a.req += 1;
        else if (ev.event_name === 'ad_show') {
          a.show += 1;
          a.showUsers.add(userKey);
          const ecpm = resolveCalibratedEcpm({
            gameKey,
            platform,
            dateKey,
            adType,
            scene,
            calibration,
            douyinShowsOnDate: douyinShowsByDate.get(dateKey) || 0,
          });
          a.estRev += ecpm / 1000;
        } else if (ev.event_name === 'ad_close') {
          if (isAdCompleted(params)) a.complete += 1;
        } else if (ev.event_name === 'ad_error') {
          a.error += 1;
        }
        break;
      }
      case 'currency_change':
      case 'coin_change':
      case 'diamond_change': {
        const currency = clip(
          params.currency || (ev.event_name === 'coin_change' ? 'coin' : ev.event_name === 'diamond_change' ? 'diamond' : 'unknown'),
          32,
        ).toLowerCase();
        const delta = num(params.delta ?? params.amount);
        if (delta === 0) break;
        const direction = delta > 0 ? 'source' : 'sink';
        const reason = clip(params.reason ?? params.source ?? 'unknown', 64);
        const k = `${dateKey}|${platform}|${appVersion}|${currency}|${direction}|${reason}`;
        let e = ecoAcc.get(k);
        if (!e) {
          e = { users: new Set(), cnt: 0, deltaSum: 0, balSum: 0, balCnt: 0 };
          ecoAcc.set(k, e);
        }
        e.users.add(userKey);
        e.cnt += 1;
        e.deltaSum += delta;
        if (params.balance_after !== undefined) {
          e.balSum += num(params.balance_after);
          e.balCnt += 1;
        }
        break;
      }
      case 'session_start':
        tech.sessionCnt += 1;
        break;
      case 'session_end': {
        const dur = num(params.duration_ms ?? params.session_duration_ms);
        if (dur > 0 && dur <= 86_400_000) {
          tech.validDurCnt += 1;
          tech.durSum += dur;
        }
        break;
      }
      case 'app_error':
        tech.errorCnt += 1;
        tech.errorUsers.add(userKey);
        break;
      case 'sdk_dropped':
        tech.sdkDropped += Math.max(1, Math.trunc(num(params.count ?? params.dropped) || 1));
        break;
    }
  }

  const now = Date.now();

  const bootRows: unknown[][] = [];
  for (const [k, v] of bootAcc.entries()) {
    const [dateKey, platform, appVersion, stage] = k.split('|');
    bootRows.push([gameKey, dateKey, platform, appVersion, stage, v.users.size, v.cnt, percentile(v.samples, 0.5), percentile(v.samples, 0.9), now]);
  }

  const tutRows: unknown[][] = [];
  for (const [k, v] of tutAcc.entries()) {
    const [dateKey, platform, appVersion, stepId] = k.split('|');
    tutRows.push([gameKey, dateKey, platform, appVersion, stepId, v.users.size, v.cnt, now]);
  }

  const lvlRows: unknown[][] = [];
  for (const [k, v] of lvlAcc.entries()) {
    const [dateKey, platform, appVersion, levelId] = k.split('|');
    const clearRate = v.startCnt > 0 ? round4(v.clearCnt / v.startCnt) : null;
    const avgDur = v.durCnt > 0 ? Math.round(v.durSum / v.durCnt) : 0;
    lvlRows.push([gameKey, dateKey, platform, appVersion, levelId, v.startUsers.size, v.startCnt, v.clearUsers.size, v.clearCnt, v.failCnt, clearRate, avgDur, now]);
  }

  const adRows: unknown[][] = [];
  for (const [k, v] of adAcc.entries()) {
    const [dateKey, platform, appVersion, adType, scene] = k.split('|');
    const fillRate = v.req > 0 ? round4(v.show / v.req) : null;
    const completeRate = v.show > 0 ? round4(v.complete / v.show) : null;
    adRows.push([gameKey, dateKey, platform, appVersion, adType, scene, v.entryShow, v.req, v.show, v.complete, v.error, v.showUsers.size, fillRate, completeRate, round4(v.estRev), now]);
  }

  const ecoRows: unknown[][] = [];
  for (const [k, v] of ecoAcc.entries()) {
    const [dateKey, platform, appVersion, currency, direction, reason] = k.split('|');
    const avgBal = v.balCnt > 0 ? round4(v.balSum / v.balCnt) : 0;
    ecoRows.push([gameKey, dateKey, platform, appVersion, currency, direction, reason, v.users.size, v.cnt, round4(v.deltaSum), avgBal, now]);
  }

  const techRows: unknown[][] = [];
  for (const [k, v] of techAcc.entries()) {
    const [dateKey, platform, appVersion, deviceTier, deviceNetwork] = k.split('|');
    const avgDur = v.validDurCnt > 0 ? Math.round(v.durSum / v.validDurCnt) : 0;
    techRows.push([gameKey, dateKey, platform, appVersion, deviceTier, deviceNetwork, v.activeUsers.size, v.errorCnt, v.errorUsers.size, v.sdkDropped, v.sessionCnt, v.validDurCnt, avgDur, now]);
  }

  const [bootCnt, tutCnt, lvlCnt, adCnt, ecoCnt, techCnt] = await Promise.all([
    replaceTableRows('fact_boot_funnel_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'stage', 'users_cnt', 'events_cnt', 'p50_ms', 'p90_ms', 'updated_at'], bootRows),
    replaceTableRows('fact_tutorial_funnel_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'step_id', 'users_cnt', 'events_cnt', 'updated_at'], tutRows),
    replaceTableRows('fact_level_progress_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'level_id', 'start_users', 'start_cnt', 'clear_users', 'clear_cnt', 'fail_cnt', 'clear_rate', 'avg_duration_ms', 'updated_at'], lvlRows),
    replaceTableRows('fact_ad_placement_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'ad_type', 'scene', 'entry_show_cnt', 'req_cnt', 'show_cnt', 'complete_cnt', 'error_cnt', 'show_users', 'fill_rate', 'complete_rate', 'estimated_rev_cny', 'updated_at'], adRows),
    replaceTableRows('fact_economy_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'currency', 'direction', 'reason', 'users_cnt', 'events_cnt', 'total_delta', 'avg_balance_after', 'updated_at'], ecoRows),
    replaceTableRows('fact_tech_health_daily', gameKey, fromDate, toDate, ['game_key', 'date_key', 'platform', 'app_version', 'device_tier', 'device_network', 'active_users', 'error_cnt', 'error_users', 'sdk_dropped_cnt', 'session_cnt', 'valid_duration_sessions', 'avg_session_duration_ms', 'updated_at'], techRows),
  ]);

  return {
    game_key: gameKey,
    from_date: fromDate,
    to_date: toDate,
    boot_rows: bootCnt,
    tutorial_rows: tutCnt,
    level_rows: lvlCnt,
    ad_rows: adCnt,
    economy_rows: ecoCnt,
    tech_rows: techCnt,
  };
}

const FACT_TABLE_MAP: Record<FactTableType, string> = {
  boot: 'fact_boot_funnel_daily',
  tutorial: 'fact_tutorial_funnel_daily',
  level: 'fact_level_progress_daily',
  ad: 'fact_ad_placement_daily',
  economy: 'fact_economy_daily',
  tech: 'fact_tech_health_daily',
};

export async function queryGameFactTable(
  factType: FactTableType,
  opts: {
    gameKey: string;
    fromDate: string;
    toDate: string;
    platform?: string;
    appVersion?: string;
    limit?: number;
  },
): Promise<Array<Record<string, unknown>>> {
  await ensureFactTables();
  const table = FACT_TABLE_MAP[factType];
  if (!table) throw new Error(`unsupported fact table type: ${factType}`);
  const pool = await getMysqlPool();
  const limit = Math.max(1, Math.min(2000, Number(opts.limit) || 500));
  const conds = ['game_key = ?', 'date_key BETWEEN ? AND ?'];
  const params: unknown[] = [opts.gameKey, opts.fromDate, opts.toDate];
  if (opts.platform && opts.platform !== 'all') {
    conds.push('platform = ?');
    params.push(opts.platform);
  }
  if (opts.appVersion) {
    conds.push('app_version = ?');
    params.push(opts.appVersion);
  }
  const [rows] = await pool.query(
    `SELECT * FROM ${table} WHERE ${conds.join(' AND ')} ORDER BY date_key DESC LIMIT ?`,
    [...params, limit],
  );
  return rows as Array<Record<string, unknown>>;
}
