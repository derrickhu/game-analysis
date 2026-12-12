/**
 * 微信小游戏 CPS 合作（计划概况 + 服务商场景 + 短视频场景 + 公众号场景 + 合作方/作者明细）
 * 全工作室 16 游免扫码纯 HTTP 自动采集器。
 *
 * 实证机制：
 *   1. 复用任意 1 份存活的微信 MP 会话（~/.config/luckygua-release-runner/wx-mp-sessions/*.json），
 *      通过 `POST mp.weixin.qq.com/wxamp/cgi/switchAccount` 顺序切换至工作室名下全部小游戏；
 *   2. 每切一款游戏，经 `plugin_redirect(1029) -> gamemp/mpadminlogin` 换取该游戏的 gamemp 会话，
 *      并发拉取：
 *      - `getcpsbizinfo` (cps_biz_type=1 服务商 / 2 短视频 / 4 公众号) + `getcpspercentagelist`（生效时间）
 *      - `getwxagstatmp`：计划总览 30 天日级趋势、服务商/短视频/公众号三场景 30 天日级趋势与合作方/作者明细表
 *   3. 扫描完毕后自动切回原锚点游戏并落盘刷新后的 token/Cookie，绝不破坏既有保活会话。
 */

import { DEFAULT_MAC_CHROME_UA, loadMpSession, listSavedMpSessions, saveMpSession } from './wx-mp-session.mjs';
import { STUDIO_WX_GAMES } from './wx-helper-registry.mjs';

function buildCookieJar(storageState) {
  const map = new Map();
  for (const c of storageState?.cookies || []) {
    if (/weixin\.qq\.com$/i.test(c.domain || '')) {
      map.set(c.name, c.value);
    }
  }
  return {
    map,
    header() {
      return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    absorb(res) {
      const list = typeof res.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of list) {
        const kv = String(line || '').split(';')[0];
        const eq = kv.indexOf('=');
        if (eq > 0) map.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
      }
    },
  };
}

async function fetchJsonSafe(url, opts = {}, jar = null) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs || 18_000);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: ctrl.signal,
    });
    if (jar) jar.absorb(res);
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, json: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/** 计算东八区昨日 00:00 往前推 days 天的起止 Unix 秒（对齐微信 MP 近30天窗口） */
export function buildCpsTimeWindow(days = 30, nowMs = Date.now()) {
  const shanghaiOffsetMs = 8 * 3600 * 1000;
  const localDayIndex = Math.floor((nowMs + shanghaiOffsetMs) / 86_400_000);
  const yesterdayStartUtcMs = (localDayIndex - 1) * 86_400_000 - shanghaiOffsetMs;
  const boundedDays = Math.max(1, Math.min(30, Number(days) || 30));
  const startUtcMs = yesterdayStartUtcMs - (boundedDays - 1) * 86_400_000;
  return {
    start_time: Math.floor(startUtcMs / 1000),
    duration_seconds: boundedDays * 86400,
    yesterday_start_time: Math.floor(yesterdayStartUtcMs / 1000),
  };
}

export function formatUnixToDateKey(unixSec) {
  const n = Number(unixSec || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n * 1000 + 8 * 3600 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function buildPlanStatBody(tp) {
  const seq = (stat_type, data_field_id) => ({
    size_type: 24,
    stat_type,
    data_field_id,
    time_period: tp,
    requestType: 'sequence',
  });
  return {
    need_app_info: true,
    appid: '',
    sequence_index_list: [
      seq(1000317, 3), // 活跃用户
      seq(1000310, 3), // 当天活跃 CPS 注册用户
      seq(1000310, 6), // 内购流水
      seq(1000310, 8), // 新增 CPS 注册用户
      seq(1000311, 3), // 当天活跃 CPS 回流用户
      seq(1000311, 6), // 回流内购流水
      seq(1000311, 8), // 新增 CPS 回流用户
      seq(1000315, 6), // 广告流水
      seq(1000315, 7), // 广告曝光次数
      seq(1000315, 8), // 广告 ECPM
      seq(1000316, 3), // 广告首日 LTV
      seq(1000316, 4), // 广告 7 日 LTV
      seq(1000321, 4), // CPS 注册总贡献流水
    ],
    group_index_list: [],
    rank_index_list: [],
    table_index_list: [],
    version: 0,
  };
}

function buildFuwuStatBody(tp) {
  const seq = (stat_type, data_field_id, filter_list) => ({
    size_type: 24,
    stat_type,
    data_field_id,
    time_period: tp,
    filter_list,
    requestType: 'sequence',
  });
  return {
    need_app_info: true,
    appid: '',
    stat_page: 'mp_cps_co_fuwu',
    sequence_index_list: [
      seq(1000380, 3, [{ field_id: 17, value: '注册' }]),
      seq(1000380, 6, [{ field_id: 17, value: '注册' }]),
      seq(1000380, 8, [{ field_id: 17, value: '注册' }]),
      seq(1000381, 6, [{ field_id: 15, value: '注册' }]),
      seq(1000381, 7, [{ field_id: 15, value: '注册' }]),
      seq(1000381, 8, [{ field_id: 15, value: '注册' }]),
      seq(1000383, 3, [{ field_id: 5, value: '注册' }]),
      seq(1000383, 4, [{ field_id: 5, value: '注册' }]),
      seq(1000380, 8, [{ field_id: 17, value: '回流' }]),
    ],
    group_index_list: [],
    rank_index_list: [],
    table_index_list: [],
    version: 0,
  };
}

function buildShortVideoStatBody(tp) {
  const seq = (stat_type, data_field_id, filter_list = undefined) => ({
    size_type: 24,
    stat_type,
    data_field_id,
    time_period: tp,
    ...(filter_list ? { filter_list } : {}),
    requestType: 'sequence',
  });
  return {
    need_app_info: true,
    appid: '',
    stat_page: 'mp_cps_co_shortvideo',
    sequence_index_list: [
      seq(1000391, 4), // 参与作者数
      seq(1000391, 5), // 参与视频个数
      seq(1000388, 6), // 视频播放 pv
      seq(1000388, 7), // 视频点赞 pv
      seq(1000388, 8), // 视频分享 pv
      seq(1000388, 9), // 完播视频 pv
      seq(1000388, 10), // 组件曝光 pv
      seq(1000388, 11), // 组件点击 pv
      seq(1000388, 12), // 半层曝光 pv
      seq(1000388, 13), // 半层点击 pv
      seq(1000380, 3, [{ field_id: 17, value: '注册' }, { field_id: 19, value: '3000' }]),
      seq(1000380, 6, [{ field_id: 17, value: '注册' }, { field_id: 19, value: '3000' }]),
      seq(1000380, 8, [{ field_id: 17, value: '注册' }, { field_id: 19, value: '3000' }]),
      seq(1000381, 6, [{ field_id: 15, value: '注册' }, { field_id: 17, value: '3000' }]),
      seq(1000381, 7, [{ field_id: 15, value: '注册' }, { field_id: 17, value: '3000' }]),
      seq(1000381, 8, [{ field_id: 15, value: '注册' }, { field_id: 17, value: '3000' }]),
      seq(1000383, 3, [{ field_id: 5, value: '注册' }, { field_id: 7, value: '3000' }]),
      seq(1000383, 4, [{ field_id: 5, value: '注册' }, { field_id: 7, value: '3000' }]),
    ],
    group_index_list: [],
    rank_index_list: [],
    table_index_list: [],
    version: 0,
  };
}

function buildPublicAccountStatBody(tp) {
  const seq = (stat_type, data_field_id, filter_list = undefined) => ({
    size_type: 24,
    stat_type,
    data_field_id,
    time_period: tp,
    ...(filter_list ? { filter_list } : {}),
    requestType: 'sequence',
  });
  return {
    need_app_info: true,
    appid: '',
    stat_page: 'mp_cps_co_public_account',
    sequence_index_list: [
      seq(1000408, 7), // 文章阅读量
      seq(1000408, 6), // 组件点击 pv
      seq(1000380, 3, [{ field_id: 17, value: '注册' }, { field_id: 19, value: '4000' }]),
      seq(1000380, 8, [{ field_id: 17, value: '注册' }, { field_id: 19, value: '4000' }]),
      seq(1000381, 6, [{ field_id: 15, value: '注册' }, { field_id: 17, value: '4000' }]),
    ],
    group_index_list: [],
    rank_index_list: [],
    table_index_list: [],
    version: 0,
  };
}

/**
 * 解析微信 getwxagstatmp 返回的 sequence_data_list 为按自然日聚合的日级记录列表
 */
export function parseCpsDailyRows(gameKey, scene, statJson, fieldMap) {
  const seqList = statJson?.data?.sequence_data_list || [];
  const byDate = new Map();

  for (const seq of seqList) {
    const st = seq?.index?.stat_type;
    const df = seq?.index?.data_field_id;
    const filters = seq?.index?.filter_list || [];
    const matched = fieldMap.find((m) => {
      if (m.stat_type !== st || m.data_field_id !== df) return false;
      if (m.filterVal && !filters.some((f) => String(f.value) === m.filterVal)) return false;
      return true;
    });
    if (!matched) continue;

    for (const pt of seq.point_list || []) {
      const dateKey = String(pt.label || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      const val = Number(pt.value || 0);
      if (!Number.isFinite(val)) continue;
      let row = byDate.get(dateKey);
      if (!row) {
        row = { game_key: gameKey, date_key: dateKey, scene };
        byDate.set(dateKey, row);
      }
      row[matched.field] = val;
    }
  }

  return [...byDate.values()].filter((r) => {
    for (const [k, v] of Object.entries(r)) {
      if (k === 'game_key' || k === 'date_key' || k === 'scene') continue;
      if (Number(v) > 0) return true;
    }
    return false;
  });
}

/**
 * 解析服务商 (1000500) 或短视频作者 (1000384) 明细表
 */
export function parseCpsPartnerTable(tableJson, scene) {
  const rows = tableJson?.data?.table_data_list?.[0]?.row_list || [];
  const map = new Map();

  for (const r of rows) {
    const keys = r.key_field_list || [];
    let partnerId = '';
    let partnerName = '';
    if (scene === 'fuwu') {
      partnerId = String(keys[0]?.value || '').trim();
      partnerName = String(keys[1]?.value || keys[1]?.label || partnerId).trim();
    } else {
      partnerId = String(keys[0]?.value || keys[0]?.label || '').trim();
      partnerName = String(keys[0]?.label || keys[0]?.value || partnerId).trim();
    }
    if (!partnerId || partnerId === '-9999') continue;
    const dateKey = String(r.time_label || '').trim();
    const ptVal = Number(r.point_list?.[0]?.value || 0);

    const existing = map.get(partnerId) || {
      scene,
      partner_id: partnerId,
      partner_name: partnerName,
      first_seen_date: dateKey,
      last_seen_date: dateKey,
      dates: new Set(),
      reg_new_users: 0,
      video_plays: 0,
      component_clicks: 0,
      ad_revenue_cny: 0,
      iap_revenue_cny: 0,
      total_revenue_cny: 0,
    };
    if (dateKey) {
      existing.dates.add(dateKey);
      if (!existing.first_seen_date || dateKey < existing.first_seen_date) existing.first_seen_date = dateKey;
      if (!existing.last_seen_date || dateKey > existing.last_seen_date) existing.last_seen_date = dateKey;
    }
    if (scene === 'shortvideo' && ptVal > 0) {
      existing.video_plays += ptVal;
    }
    map.set(partnerId, existing);
  }

  return [...map.values()].map((p) => ({
    scene: p.scene,
    partner_id: p.partner_id,
    partner_name: p.partner_name,
    first_seen_date: p.first_seen_date,
    last_seen_date: p.last_seen_date,
    active_days: Math.max(1, p.dates.size),
    video_plays: Math.round(p.video_plays),
    reg_new_users: Math.round(p.reg_new_users),
    ad_revenue_cny: p.ad_revenue_cny,
    iap_revenue_cny: p.iap_revenue_cny,
    total_revenue_cny: p.total_revenue_cny,
  }));
}

const PLAN_FIELD_MAP = [
  { stat_type: 1000317, data_field_id: 3, field: 'active_users' },
  { stat_type: 1000310, data_field_id: 3, field: 'reg_active_users' },
  { stat_type: 1000310, data_field_id: 6, field: 'iap_revenue_cny' },
  { stat_type: 1000310, data_field_id: 8, field: 'reg_new_users' },
  { stat_type: 1000311, data_field_id: 3, field: 'backflow_active_users' },
  { stat_type: 1000311, data_field_id: 8, field: 'backflow_new_users' },
  { stat_type: 1000315, data_field_id: 6, field: 'ad_revenue_cny' },
  { stat_type: 1000315, data_field_id: 7, field: 'ad_impressions' },
  { stat_type: 1000315, data_field_id: 8, field: 'ad_ecpm_cny' },
  { stat_type: 1000316, data_field_id: 3, field: 'ltv1_cny' },
  { stat_type: 1000316, data_field_id: 4, field: 'ltv7_cny' },
  { stat_type: 1000321, data_field_id: 4, field: 'total_revenue_cny' },
];

const FUWU_FIELD_MAP = [
  { stat_type: 1000380, data_field_id: 3, filterVal: '注册', field: 'reg_active_users' },
  { stat_type: 1000380, data_field_id: 6, filterVal: '注册', field: 'iap_revenue_cny' },
  { stat_type: 1000380, data_field_id: 8, filterVal: '注册', field: 'reg_new_users' },
  { stat_type: 1000380, data_field_id: 8, filterVal: '回流', field: 'backflow_new_users' },
  { stat_type: 1000381, data_field_id: 6, filterVal: '注册', field: 'ad_revenue_cny' },
  { stat_type: 1000381, data_field_id: 7, filterVal: '注册', field: 'ad_impressions' },
  { stat_type: 1000381, data_field_id: 8, filterVal: '注册', field: 'ad_ecpm_cny' },
  { stat_type: 1000383, data_field_id: 3, filterVal: '注册', field: 'ltv1_cny' },
  { stat_type: 1000383, data_field_id: 4, filterVal: '注册', field: 'ltv7_cny' },
];

const SV_FIELD_MAP = [
  { stat_type: 1000391, data_field_id: 4, field: 'video_authors' },
  { stat_type: 1000391, data_field_id: 5, field: 'video_count' },
  { stat_type: 1000388, data_field_id: 6, field: 'video_plays' },
  { stat_type: 1000388, data_field_id: 7, field: 'video_likes' },
  { stat_type: 1000388, data_field_id: 8, field: 'video_shares' },
  { stat_type: 1000388, data_field_id: 9, field: 'video_completes' },
  { stat_type: 1000388, data_field_id: 10, field: 'component_exposures' },
  { stat_type: 1000388, data_field_id: 11, field: 'component_clicks' },
  { stat_type: 1000388, data_field_id: 12, field: 'half_layer_exposures' },
  { stat_type: 1000388, data_field_id: 13, field: 'half_layer_clicks' },
  { stat_type: 1000380, data_field_id: 3, filterVal: '注册', field: 'reg_active_users' },
  { stat_type: 1000380, data_field_id: 6, filterVal: '注册', field: 'iap_revenue_cny' },
  { stat_type: 1000380, data_field_id: 8, filterVal: '注册', field: 'reg_new_users' },
  { stat_type: 1000381, data_field_id: 6, filterVal: '注册', field: 'ad_revenue_cny' },
  { stat_type: 1000381, data_field_id: 7, filterVal: '注册', field: 'ad_impressions' },
  { stat_type: 1000381, data_field_id: 8, filterVal: '注册', field: 'ad_ecpm_cny' },
  { stat_type: 1000383, data_field_id: 3, filterVal: '注册', field: 'ltv1_cny' },
  { stat_type: 1000383, data_field_id: 4, filterVal: '注册', field: 'ltv7_cny' },
];

const OA_FIELD_MAP = [
  { stat_type: 1000408, data_field_id: 7, field: 'article_reads' },
  { stat_type: 1000408, data_field_id: 6, field: 'article_clicks' },
  { stat_type: 1000380, data_field_id: 3, filterVal: '注册', field: 'reg_active_users' },
  { stat_type: 1000380, data_field_id: 8, filterVal: '注册', field: 'reg_new_users' },
  { stat_type: 1000381, data_field_id: 6, filterVal: '注册', field: 'ad_revenue_cny' },
];

/**
 * 采集全工作室微信小游戏 CPS 数据（默认 30 天）并返回可直接 POST /api/publishing/cps/sync 的批量载荷。
 */
export async function collectAllGamesWxCps({ days = 30, verbose = false } = {}) {
  const savedList = listSavedMpSessions().filter((s) => s.alive && s.token);
  const preferredOrder = ['cunkou', 'songjiang', 'biehuang', 'hotpot', 'petTower'];
  let masterMeta = null;
  for (const key of preferredOrder) {
    masterMeta = savedList.find((s) => s.gameKey === key);
    if (masterMeta) break;
  }
  masterMeta = masterMeta || savedList[0];
  if (!masterMeta) {
    return { ok: false, error: '未找到存活的微信 MP 会话，请先在管理小程序或经分中扫码绑定任意一款微信小游戏', games: [] };
  }

  const master = loadMpSession(masterMeta.gameKey);
  if (!master?.token || !master?.storageState?.cookies?.length) {
    return { ok: false, error: `会话 ${masterMeta.gameKey} 缺少 token/cookies`, games: [] };
  }

  const ua = master.userAgent || DEFAULT_MAC_CHROME_UA;
  const jar = buildCookieJar(master.storageState);
  let mpToken = String(master.token);
  const tp = buildCpsTimeWindow(days);
  const statTp = { start_time: tp.start_time, duration_seconds: tp.duration_seconds };

  async function switchTo(username, appid) {
    const r = await fetchJsonSafe(
      `https://mp.weixin.qq.com/wxamp/cgi/switchAccount?token=${encodeURIComponent(mpToken)}&lang=zh_CN`,
      {
        method: 'POST',
        headers: {
          Cookie: jar.header(),
          Referer: 'https://mp.weixin.qq.com/',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': ua,
        },
        body: `username=${encodeURIComponent(username)}&appid=${encodeURIComponent(appid)}`,
      },
      jar,
    );
    if (r.json?.ret === 0 && r.json?.token) {
      mpToken = String(r.json.token);
      return true;
    }
    return false;
  }

  async function loginGamemp() {
    const pPath = encodeURIComponent(
      `/wxopen/frame?action=plugin_redirect&plugin_uin=1029&f=json&token=${mpToken}&lang=zh_CN`,
    );
    const r1 = await fetchJsonSafe(
      `https://mp.weixin.qq.com/wxamp/cgi/route?path=${pPath}&token=${encodeURIComponent(mpToken)}&lang=zh_CN`,
      { headers: { Cookie: jar.header(), Referer: 'https://mp.weixin.qq.com/', 'User-Agent': ua } },
      jar,
    );
    const thirdUrl = r1.json?.plugin_login_info?.third_url;
    if (!thirdUrl) return false;
    const u = new URL(thirdUrl);
    const r2 = await fetchJsonSafe(
      'https://gamemp.weixin.qq.com/cgi-bin/gamewxagdatawap/mpadminlogin',
      {
        method: 'POST',
        headers: {
          Cookie: jar.header(),
          Referer: 'https://gamemp.weixin.qq.com/',
          Origin: 'https://gamemp.weixin.qq.com',
          'Content-Type': 'application/json',
          'User-Agent': ua,
        },
        body: JSON.stringify({
          appid: u.searchParams.get('appid'),
          openid: u.searchParams.get('openid'),
          plugin_token: u.searchParams.get('plugin_token'),
        }),
      },
      jar,
    );
    return !r2.json?.errcode || r2.json.errcode === 0;
  }

  async function postStat(bodyObj) {
    const r = await fetchJsonSafe(
      'https://gamemp.weixin.qq.com/cgi-bin/gamewxagbdatawap/getwxagstatmp',
      {
        method: 'POST',
        headers: {
          Cookie: jar.header(),
          Referer: 'https://gamemp.weixin.qq.com/',
          Origin: 'https://gamemp.weixin.qq.com',
          'Content-Type': 'application/json',
          'User-Agent': ua,
        },
        body: JSON.stringify(bodyObj),
      },
      jar,
    );
    return r.json;
  }

  async function fetchSceneCfg(cpsBizType) {
    const [rBiz, rPct] = await Promise.all([
      fetchJsonSafe(
        `https://gamemp.weixin.qq.com/cgi-bin/gamewxagsettingwap/getcpsbizinfo?cps_biz_type=${cpsBizType}`,
        { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
      ),
      fetchJsonSafe(
        `https://gamemp.weixin.qq.com/cgi-bin/gamewxagsettingwap/getcpspercentagelist?cur_page=0&per_page=3&cps_biz_type=${cpsBizType}`,
        { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
      ),
    ]);
    const d = rBiz.json?.data || {};
    const firstPct = rPct.json?.data?.cps_percent_list?.[0];
    return {
      open: Boolean(d.is_open),
      reg_pct: Number(d.reg_user_cps_percent || 0),
      backflow_pct: Number(d.backflow_user_cps_percent || 0),
      last_update_time: Number(d.last_update_time || 0),
      effective_from: formatUnixToDateKey(firstPct?.begin_time),
    };
  }

  const gamesOut = [];
  const masterGameDesc = STUDIO_WX_GAMES.find((g) => g.gameKey === masterMeta.gameKey);

  try {
    for (const g of STUDIO_WX_GAMES) {
      if (!g.originalId || !g.appId) continue;
      const switched = await switchTo(g.originalId, g.appId);
      if (!switched) {
        gamesOut.push({
          game_key: g.gameKey,
          app_id: g.appId,
          display_name: g.displayName,
          sync_status: 'switch_failed',
          last_error: 'MP 账号切换失败（可能该账号无管理员权限）',
          daily_rows: [],
          partners: [],
        });
        continue;
      }

      const loggedIn = await loginGamemp();
      if (!loggedIn) {
        gamesOut.push({
          game_key: g.gameKey,
          app_id: g.appId,
          display_name: g.displayName,
          sync_status: 'gamemp_error',
          last_error: 'gamemp 插件登录失败',
          daily_rows: [],
          partners: [],
        });
        continue;
      }

      const [fuwuCfg, svCfg, oaCfg] = await Promise.all([
        fetchSceneCfg(1),
        fetchSceneCfg(2),
        fetchSceneCfg(4),
      ]);

      const anyOpen = fuwuCfg.open || svCfg.open || oaCfg.open;
      let dailyRows = [];
      let partners = [];

      if (anyOpen) {
        const [planJ, fuwuJ, svJ, oaJ, fwTableJ, svTableJ] = await Promise.all([
          postStat(buildPlanStatBody(statTp)),
          postStat(buildFuwuStatBody(statTp)),
          postStat(buildShortVideoStatBody(statTp)),
          postStat(buildPublicAccountStatBody(statTp)),
          postStat({
            appid: g.appId,
            table_index_list: [
              {
                size_type: 24,
                time_period: statTp,
                index_list: [{ stat_type: 1000500, data_field_id: 3, key_field_id_list: [4, 5] }],
              },
            ],
            stat_page: 'mp_cps_co_fuwu',
          }),
          postStat({
            appid: g.appId,
            table_index_list: [
              {
                size_type: 24,
                time_period: statTp,
                index_list: [{ stat_type: 1000384, data_field_id: 4, key_field_id_list: [3] }],
              },
            ],
            stat_page: 'mp_cps_co_shortvideo',
          }),
        ]);

        dailyRows = [
          ...parseCpsDailyRows(g.gameKey, 'all', planJ, PLAN_FIELD_MAP),
          ...parseCpsDailyRows(g.gameKey, 'fuwu', fuwuJ, FUWU_FIELD_MAP),
          ...parseCpsDailyRows(g.gameKey, 'shortvideo', svJ, SV_FIELD_MAP),
          ...parseCpsDailyRows(g.gameKey, 'public_account', oaJ, OA_FIELD_MAP),
        ];
        partners = [
          ...parseCpsPartnerTable(fwTableJ, 'fuwu'),
          ...parseCpsPartnerTable(svTableJ, 'shortvideo'),
        ];
      }

      gamesOut.push({
        game_key: g.gameKey,
        app_id: g.appId,
        display_name: g.displayName,
        scenes: { fuwu: fuwuCfg, shortvideo: svCfg, public_account: oaCfg },
        sync_status: 'ok',
        last_error: '',
        daily_rows: dailyRows,
        partners,
      });

      if (verbose) {
        const totNew = dailyRows
          .filter((r) => r.scene === 'all')
          .reduce((a, r) => a + Number(r.reg_new_users || 0), 0);
        const totAd = dailyRows
          .filter((r) => r.scene === 'all')
          .reduce((a, r) => a + Number(r.ad_revenue_cny || 0), 0);
        console.log(
          `[wx-cps] ${g.displayName}(${g.gameKey}) | 开关=${anyOpen ? '开' : '关'} | 新增=${totNew} | 广告=¥${totAd.toFixed(2)} | 合作方=${partners.length}`,
        );
      }
    }
  } finally {
    // 严格切回原锚点游戏并落盘刷新后的 token / cookies，防止破坏既有会话保活
    if (masterGameDesc?.originalId) {
      await switchTo(masterGameDesc.originalId, masterGameDesc.appId).catch(() => {});
    }
    const updatedCookies = (master.storageState.cookies || []).map((c) =>
      jar.map.has(c.name) ? { ...c, value: jar.map.get(c.name) } : c,
    );
    saveMpSession(masterMeta.gameKey, {
      token: mpToken,
      storageState: { ...master.storageState, cookies: updatedCookies },
      lastAliveAt: Date.now(),
    });
  }

  return {
    ok: true,
    master_game: masterMeta.gameKey,
    games: gamesOut,
  };
}
