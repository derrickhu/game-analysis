import { getMysqlPool, isMysqlMode } from './db';

/**
 * 生产流量隔离与匿名→实名身份归并工具（P0 数据真实性底座）。
 *
 * 解决两大核心失真：
 * 1. 同一玩家在登录前发了匿名事件、登录后切换 OpenID，原先拆成 2 个 user_key（虚增 DAU/新增，拉低次留）；
 * 2. devtools / editor / 内部 GM 账号事件混入正式指标。
 */

export const NON_PROD_PLATFORMS = new Set(['devtools', 'dev', 'editor']);
export const NON_PROD_ENVS = new Set(['devtools', 'develop', 'editor']);

/** SQL 片段：过滤 devtools/editor 非生产平台与环境 */
export const PROD_ENV_FILTER_SQL =
  " AND LOWER(IFNULL(platform, '')) NOT IN ('devtools', 'dev', 'editor')" +
  " AND LOWER(IFNULL(env, '')) NOT IN ('devtools', 'develop', 'editor')";

export function inferEnvFromRaw(rawEnv: unknown, platform: unknown, params?: Record<string, unknown> | null): string {
  const fromField = String(rawEnv || (params && params._env) || '').trim().toLowerCase();
  if (fromField) return fromField.slice(0, 16);
  const plat = String(platform || '').trim().toLowerCase();
  if (plat === 'devtools') return 'devtools';
  if (plat === 'dev' || plat === 'editor') return 'develop';
  return '';
}

export function isNonProdEvent(platform: string, env: string): boolean {
  const p = String(platform || '').trim().toLowerCase();
  const e = String(env || '').trim().toLowerCase();
  return NON_PROD_PLATFORMS.has(p) || NON_PROD_ENVS.has(e);
}

/**
 * 归一化 GM 账号 ID（去掉 wx:/dy:/tap: 等前缀），用于从生产指标中剔除内部测试/GM 账号。
 */
export function normalizeIdentityForGmMatch(raw: string): string {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  const idx = s.indexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function isGmUserKey(userKey: string, gmAccountNorms: ReadonlySet<string>): boolean {
  if (gmAccountNorms.size === 0 || !userKey) return false;
  const raw = userKey.trim().toLowerCase();
  if (gmAccountNorms.has(raw)) return true;
  const stripped = normalizeIdentityForGmMatch(raw);
  return stripped.length > 0 && gmAccountNorms.has(stripped);
}

/**
 * 加载某游戏在 analytics_events + analytics_user_first_seen 中已建立的 anonymous_id -> user_id 映射。
 * 同一设备若先后产生匿名与实名事件，统一归并到实名 user_id（优先按最早绑定实名）。
 */
export async function loadAnonToUserMap(gameKey: string, platform?: string): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (!isMysqlMode()) return map;
  const pool = await getMysqlPool();
  const plat = String(platform || '').trim().toLowerCase();

  try {
    const [fsRows] = await pool.query(
      `SELECT anonymous_id, user_id
         FROM analytics_user_first_seen
        WHERE game_key = ?
          AND (? = '' OR platform = ?)
          AND anonymous_id <> ''
          AND user_id <> ''`,
      [gameKey, plat, plat],
    );
    for (const row of fsRows as Array<{ anonymous_id: string; user_id: string }>) {
      if (row.anonymous_id && row.user_id && !map.has(row.anonymous_id)) {
        map.set(row.anonymous_id, row.user_id);
      }
    }
  } catch {
    // first_seen 表未就绪时忽略
  }

  try {
    const [evRows] = await pool.query(
      `SELECT anonymous_id,
              SUBSTRING_INDEX(GROUP_CONCAT(user_id ORDER BY event_ts ASC SEPARATOR ','), ',', 1) AS user_id
         FROM analytics_events
        WHERE game_key = ?
          AND (? = '' OR platform = ?)
          AND anonymous_id <> ''
          AND user_id <> ''
        GROUP BY anonymous_id`,
      [gameKey, plat, plat],
    );
    for (const row of evRows as Array<{ anonymous_id: string; user_id: string }>) {
      if (row.anonymous_id && row.user_id) {
        map.set(row.anonymous_id, row.user_id);
      }
    }
  } catch {
    // events 表异常时不阻断主流程
  }

  return map;
}

export function resolveStitchedUserKey(
  userId: string | null | undefined,
  anonymousId: string | null | undefined,
  anonMap: ReadonlyMap<string, string>,
): string {
  const uid = String(userId || '').trim();
  if (uid) return uid;
  const aid = String(anonymousId || '').trim();
  if (!aid) return '';
  return anonMap.get(aid) || aid;
}

/**
 * 加载某游戏生效中的 GM 账号集合（含通配 game_key='*'），用于在经营指标中排除内部 GM/测试号噪声。
 */
export async function loadActiveGmAccountNorms(gameKey: string): Promise<Set<string>> {
  const out = new Set<string>();
  if (!isMysqlMode()) return out;
  const pool = await getMysqlPool();
  const now = Date.now();
  try {
    const [rows] = await pool.query(
      `SELECT account_id_norm, account_id
         FROM game_gm_accounts
        WHERE enabled = 1
          AND (game_key = '*' OR game_key = ?)
          AND (expires_at IS NULL OR expires_at = 0 OR expires_at > ?)`,
      [gameKey, now],
    );
    for (const row of rows as Array<{ account_id_norm?: string; account_id?: string }>) {
      const a = normalizeIdentityForGmMatch(String(row.account_id_norm || ''));
      const b = normalizeIdentityForGmMatch(String(row.account_id || ''));
      if (a) out.add(a);
      if (b) out.add(b);
    }
  } catch {
    // 表未创建时返回空集
  }
  return out;
}
