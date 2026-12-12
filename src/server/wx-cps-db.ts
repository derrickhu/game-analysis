import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import type {
  WxCpsDailyMetricRecord,
  WxCpsGameScenesStatus,
  WxCpsGameSummaryRow,
  WxCpsInsightItem,
  WxCpsOverviewResponse,
  WxCpsPartnerRecord,
  WxCpsSceneConfig,
  WxCpsSceneType,
} from '../shared/publishing';
import { getMysqlPool, isMysqlMode } from './db';
import { toShanghaiDateKey } from './time';

const VALID_SCENES = new Set<WxCpsSceneType>(['all', 'fuwu', 'shortvideo', 'public_account']);

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('微信 CPS 表现模块仅支持 MySQL 模式');
  }
}

function cleanStr(v: unknown, maxLen = 191): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function emptySceneCfg(): WxCpsSceneConfig {
  return { open: false, reg_pct: 0, backflow_pct: 0, last_update_time: 0, effective_from: '' };
}

function parseScenesJson(raw: unknown): WxCpsGameScenesStatus {
  const fallback: WxCpsGameScenesStatus = {
    fuwu: emptySceneCfg(),
    shortvideo: emptySceneCfg(),
    public_account: emptySceneCfg(),
  };
  if (!raw) return fallback;
  let parsed: Record<string, unknown> | null = null;
  if (typeof raw === 'object') {
    parsed = raw as Record<string, unknown>;
  } else if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return fallback;
    }
  }
  if (!parsed) return fallback;
  const pick = (k: 'fuwu' | 'shortvideo' | 'public_account'): WxCpsSceneConfig => {
    const o = parsed?.[k] as Record<string, unknown> | undefined;
    if (!o || typeof o !== 'object') return emptySceneCfg();
    return {
      open: Boolean(o.open),
      reg_pct: num(o.reg_pct),
      backflow_pct: num(o.backflow_pct),
      last_update_time: num(o.last_update_time),
      effective_from: cleanStr(o.effective_from, 32),
    };
  };
  return {
    fuwu: pick('fuwu'),
    shortvideo: pick('shortvideo'),
    public_account: pick('public_account'),
  };
}

export async function ensureWxCpsTables(): Promise<void> {
  assertMysql();
  if (tablesReady) return;
  if (tablesPromise) return tablesPromise;
  tablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_cps_game_configs (
        game_key VARCHAR(32) NOT NULL PRIMARY KEY,
        app_id VARCHAR(64) NOT NULL DEFAULT '',
        display_name VARCHAR(96) NOT NULL DEFAULT '',
        scenes_json TEXT NULL,
        sync_status VARCHAR(24) NOT NULL DEFAULT 'ok',
        last_error VARCHAR(512) NOT NULL DEFAULT '',
        last_synced_at BIGINT NOT NULL DEFAULT 0,
        updated_at BIGINT NOT NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_cps_daily_metrics (
        game_key VARCHAR(32) NOT NULL,
        date_key VARCHAR(10) NOT NULL,
        scene VARCHAR(24) NOT NULL DEFAULT 'all',
        active_users INT NOT NULL DEFAULT 0,
        reg_active_users INT NOT NULL DEFAULT 0,
        reg_new_users INT NOT NULL DEFAULT 0,
        backflow_active_users INT NOT NULL DEFAULT 0,
        backflow_new_users INT NOT NULL DEFAULT 0,
        iap_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        ad_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        ad_impressions INT NOT NULL DEFAULT 0,
        ad_ecpm_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        total_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        ltv1_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        ltv7_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        video_authors INT NOT NULL DEFAULT 0,
        video_count INT NOT NULL DEFAULT 0,
        video_plays INT NOT NULL DEFAULT 0,
        video_likes INT NOT NULL DEFAULT 0,
        video_shares INT NOT NULL DEFAULT 0,
        video_completes INT NOT NULL DEFAULT 0,
        component_exposures INT NOT NULL DEFAULT 0,
        component_clicks INT NOT NULL DEFAULT 0,
        half_layer_exposures INT NOT NULL DEFAULT 0,
        half_layer_clicks INT NOT NULL DEFAULT 0,
        article_reads INT NOT NULL DEFAULT 0,
        article_clicks INT NOT NULL DEFAULT 0,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (game_key, date_key, scene),
        KEY idx_wx_cps_daily_date (date_key, scene)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS wx_cps_partners (
        game_key VARCHAR(32) NOT NULL,
        scene VARCHAR(24) NOT NULL DEFAULT 'fuwu',
        partner_id VARCHAR(128) NOT NULL,
        partner_name VARCHAR(160) NOT NULL DEFAULT '',
        first_seen_date VARCHAR(10) NOT NULL DEFAULT '',
        last_seen_date VARCHAR(10) NOT NULL DEFAULT '',
        active_days INT NOT NULL DEFAULT 0,
        video_count INT NOT NULL DEFAULT 0,
        video_plays INT NOT NULL DEFAULT 0,
        component_clicks INT NOT NULL DEFAULT 0,
        reg_new_users INT NOT NULL DEFAULT 0,
        ad_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        iap_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        total_revenue_cny DECIMAL(12,4) NOT NULL DEFAULT 0,
        updated_at BIGINT NOT NULL,
        PRIMARY KEY (game_key, scene, partner_id),
        KEY idx_wx_cps_partner_game (game_key, scene)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    tablesReady = true;
  })().catch((err) => {
    tablesPromise = null;
    throw err;
  });
  return tablesPromise;
}

export interface WxCpsSyncGamePayload {
  game_key: string;
  app_id?: string;
  display_name?: string;
  scenes?: Partial<WxCpsGameScenesStatus>;
  sync_status?: string;
  last_error?: string;
  daily_rows?: Array<Partial<WxCpsDailyMetricRecord> & { date_key: string; scene?: WxCpsSceneType }>;
  partners?: Array<
    Partial<WxCpsPartnerRecord> & {
      scene: 'fuwu' | 'shortvideo' | 'public_account';
      partner_id: string;
      partner_name?: string;
    }
  >;
}

export async function upsertWxCpsSyncBatch(games: WxCpsSyncGamePayload[]): Promise<{
  games_upserted: number;
  daily_rows_upserted: number;
  partners_upserted: number;
}> {
  await ensureWxCpsTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  let gamesUpserted = 0;
  let dailyUpserted = 0;
  let partnersUpserted = 0;

  for (const g of games) {
    if (!g?.game_key) continue;
    const gameKey = resolveCanonicalGameKey(g.game_key);
    const desc = getGameDescriptor(gameKey);
    const appId = cleanStr(g.app_id || desc?.wechatAppId || '', 64);
    const displayName = cleanStr(g.display_name || desc?.displayName || gameKey, 96);
    const scenes = parseScenesJson(g.scenes);

    await pool.query(
      `INSERT INTO wx_cps_game_configs (
         game_key, app_id, display_name, scenes_json, sync_status, last_error, last_synced_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         app_id = VALUES(app_id),
         display_name = VALUES(display_name),
         scenes_json = VALUES(scenes_json),
         sync_status = VALUES(sync_status),
         last_error = VALUES(last_error),
         last_synced_at = VALUES(last_synced_at),
         updated_at = VALUES(updated_at)`,
      [
        gameKey,
        appId,
        displayName,
        JSON.stringify(scenes),
        cleanStr(g.sync_status || 'ok', 24),
        cleanStr(g.last_error || '', 512),
        now,
        now,
      ],
    );
    gamesUpserted += 1;

    for (const row of g.daily_rows || []) {
      const dateKey = cleanStr(row.date_key, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;
      const scene: WxCpsSceneType = VALID_SCENES.has(row.scene as WxCpsSceneType)
        ? (row.scene as WxCpsSceneType)
        : 'all';
      const iapRev = round4(num(row.iap_revenue_cny));
      const adRev = round4(num(row.ad_revenue_cny));
      const totalRev = round4(num(row.total_revenue_cny) || iapRev + adRev);

      await pool.query(
        `INSERT INTO wx_cps_daily_metrics (
           game_key, date_key, scene,
           active_users, reg_active_users, reg_new_users, backflow_active_users, backflow_new_users,
           iap_revenue_cny, ad_revenue_cny, ad_impressions, ad_ecpm_cny, total_revenue_cny,
           ltv1_cny, ltv7_cny,
           video_authors, video_count, video_plays, video_likes, video_shares, video_completes,
           component_exposures, component_clicks, half_layer_exposures, half_layer_clicks,
           article_reads, article_clicks, updated_at
         ) VALUES (
           ?, ?, ?,
           ?, ?, ?, ?, ?,
           ?, ?, ?, ?, ?,
           ?, ?,
           ?, ?, ?, ?, ?, ?,
           ?, ?, ?, ?,
           ?, ?, ?
         )
         ON DUPLICATE KEY UPDATE
           active_users = VALUES(active_users),
           reg_active_users = VALUES(reg_active_users),
           reg_new_users = VALUES(reg_new_users),
           backflow_active_users = VALUES(backflow_active_users),
           backflow_new_users = VALUES(backflow_new_users),
           iap_revenue_cny = VALUES(iap_revenue_cny),
           ad_revenue_cny = VALUES(ad_revenue_cny),
           ad_impressions = VALUES(ad_impressions),
           ad_ecpm_cny = VALUES(ad_ecpm_cny),
           total_revenue_cny = VALUES(total_revenue_cny),
           ltv1_cny = VALUES(ltv1_cny),
           ltv7_cny = VALUES(ltv7_cny),
           video_authors = VALUES(video_authors),
           video_count = VALUES(video_count),
           video_plays = VALUES(video_plays),
           video_likes = VALUES(video_likes),
           video_shares = VALUES(video_shares),
           video_completes = VALUES(video_completes),
           component_exposures = VALUES(component_exposures),
           component_clicks = VALUES(component_clicks),
           half_layer_exposures = VALUES(half_layer_exposures),
           half_layer_clicks = VALUES(half_layer_clicks),
           article_reads = VALUES(article_reads),
           article_clicks = VALUES(article_clicks),
           updated_at = VALUES(updated_at)`,
        [
          gameKey,
          dateKey,
          scene,
          Math.round(num(row.active_users)),
          Math.round(num(row.reg_active_users)),
          Math.round(num(row.reg_new_users)),
          Math.round(num(row.backflow_active_users)),
          Math.round(num(row.backflow_new_users)),
          iapRev,
          adRev,
          Math.round(num(row.ad_impressions)),
          round4(num(row.ad_ecpm_cny)),
          totalRev,
          round4(num(row.ltv1_cny)),
          round4(num(row.ltv7_cny)),
          Math.round(num(row.video_authors)),
          Math.round(num(row.video_count)),
          Math.round(num(row.video_plays)),
          Math.round(num(row.video_likes)),
          Math.round(num(row.video_shares)),
          Math.round(num(row.video_completes)),
          Math.round(num(row.component_exposures)),
          Math.round(num(row.component_clicks)),
          Math.round(num(row.half_layer_exposures)),
          Math.round(num(row.half_layer_clicks)),
          Math.round(num(row.article_reads)),
          Math.round(num(row.article_clicks)),
          now,
        ],
      );
      dailyUpserted += 1;
    }

    for (const p of g.partners || []) {
      const partnerId = cleanStr(p.partner_id, 128);
      if (!partnerId) continue;
      const scene =
        p.scene === 'shortvideo' || p.scene === 'public_account' ? p.scene : 'fuwu';
      const partnerName = cleanStr(p.partner_name || partnerId, 160);
      const iapRev = round4(num(p.iap_revenue_cny));
      const adRev = round4(num(p.ad_revenue_cny));
      const totalRev = round4(num(p.total_revenue_cny) || iapRev + adRev);

      await pool.query(
        `INSERT INTO wx_cps_partners (
           game_key, scene, partner_id, partner_name,
           first_seen_date, last_seen_date, active_days,
           video_count, video_plays, component_clicks,
           reg_new_users, ad_revenue_cny, iap_revenue_cny, total_revenue_cny, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           partner_name = VALUES(partner_name),
           first_seen_date = CASE
             WHEN first_seen_date = '' THEN VALUES(first_seen_date)
             WHEN VALUES(first_seen_date) = '' THEN first_seen_date
             ELSE LEAST(first_seen_date, VALUES(first_seen_date))
           END,
           last_seen_date = GREATEST(last_seen_date, VALUES(last_seen_date)),
           active_days = GREATEST(active_days, VALUES(active_days)),
           video_count = GREATEST(video_count, VALUES(video_count)),
           video_plays = GREATEST(video_plays, VALUES(video_plays)),
           component_clicks = GREATEST(component_clicks, VALUES(component_clicks)),
           reg_new_users = GREATEST(reg_new_users, VALUES(reg_new_users)),
           ad_revenue_cny = GREATEST(ad_revenue_cny, VALUES(ad_revenue_cny)),
           iap_revenue_cny = GREATEST(iap_revenue_cny, VALUES(iap_revenue_cny)),
           total_revenue_cny = GREATEST(total_revenue_cny, VALUES(total_revenue_cny)),
           updated_at = VALUES(updated_at)`,
        [
          gameKey,
          scene,
          partnerId,
          partnerName,
          cleanStr(p.first_seen_date, 10),
          cleanStr(p.last_seen_date, 10),
          Math.max(1, Math.round(num(p.active_days))),
          Math.round(num(p.video_count)),
          Math.round(num(p.video_plays)),
          Math.round(num(p.component_clicks)),
          Math.round(num(p.reg_new_users)),
          adRev,
          iapRev,
          totalRev,
          now,
        ],
      );
      partnersUpserted += 1;
    }
  }

  return {
    games_upserted: gamesUpserted,
    daily_rows_upserted: dailyUpserted,
    partners_upserted: partnersUpserted,
  };
}

function buildInsights(
  currentGame: WxCpsGameSummaryRow | null,
  studioGames: WxCpsGameSummaryRow[],
  studioTotals: WxCpsOverviewResponse['studio_totals'],
): WxCpsInsightItem[] {
  const insights: WxCpsInsightItem[] = [];

  if (studioTotals.synced_games === 0) {
    insights.push({
      level: 'info',
      title: '尚未同步微信 CPS 后台数据',
      detail: '本机 Release Runner 会自动复用微信 MP 免登会话拉取全部 15 款游戏的 CPS 场景与达人表现。',
      action: '等待定时巡检或执行 `node scripts/release-runner/runner.mjs --wx-cps` 立即拉取。',
    });
    return insights;
  }

  // 1) 服务商 vs 短视频结构性规律
  if (studioTotals.total_fuwu_reg_new > 0 && studioTotals.total_sv_reg_new === 0) {
    insights.push({
      level: 'warning',
      title: `全盘 ${studioTotals.total_reg_new} 名 CPS 新增几乎全来自「服务商」，短视频达人自然起量仍是 0`,
      detail: `微信 CPS 短视频任务池里虽然有 15,000+ 达人，但仅靠被动开启 30% 分佣，达人很难在海量游戏里主动刷到我们的新游；目前实际跑出自然新增的全是 360 / 顺网 / 虫虫 / Soul 等服务商自动收录。`,
      action: '短视频起量不能只靠被动挂池：一方面用认证后的「幸运呱呱哒」官号自产高燃爆款打样，另一方面定向招募 10–20 个腰部游戏达人做首波样板间，视频有播放后才能被任务广场算法推荐。',
    });
  }

  // 2) 全盘单用户变现价值分化（找高 eCPM/ARPU 赢家基因）
  const activeGames = studioGames.filter((g) => g.reg_new_users >= 10);
  if (activeGames.length >= 2) {
    const byArpu = [...activeGames].sort((a, b) => b.rev_per_new_user_cny - a.rev_per_new_user_cny);
    const top = byArpu[0];
    const bottom = byArpu[byArpu.length - 1];
    if (top.rev_per_new_user_cny > 0 && top.rev_per_new_user_cny >= bottom.rev_per_new_user_cny * 3) {
      const ratio =
        bottom.rev_per_new_user_cny > 0
          ? `${(top.rev_per_new_user_cny / bottom.rev_per_new_user_cny).toFixed(1)} 倍`
          : '显著高于';
      insights.push({
        level: 'success',
        title: `跨游变现对比：「${top.display_name}」CPS 单人创收是「${bottom.display_name}」的 ${ratio}`,
        detail: `「${top.display_name}」带来 ${top.reg_new_users} 名 CPS 新增即产出 ¥${top.total_revenue_cny.toFixed(2)}（单人 ¥${top.rev_per_new_user_cny.toFixed(3)}，广告 eCPM ¥${top.avg_ecpm_cny.toFixed(1)}）；而「${bottom.display_name}」带来 ${bottom.reg_new_users} 名 CPS 新增仅产出 ¥${bottom.total_revenue_cny.toFixed(2)}（单人 ¥${bottom.rev_per_new_user_cny.toFixed(3)}，广告曝光明显偏低）。`,
        action: `CPS 渠道买来的是“高商业化意愿/免费试玩”泛流量：优先把 CPS 推量资源压在首日广告触发率高、eCPM 高的游戏（如「${top.display_name}」及升级版《宋江别慌张》），并对低转化游戏检查前 3 分钟激励视频入口是否过深。`,
      });
    }
  }

  // 3) 当前聚焦游戏专属诊断
  if (currentGame) {
    const svOpen = currentGame.scenes.shortvideo.open;
    const eff = currentGame.scenes.shortvideo.effective_from || currentGame.scenes.fuwu.effective_from;
    const todayKey = toShanghaiDateKey(Date.now());
    if (eff && eff > todayKey && currentGame.reg_new_users === 0) {
      insights.push({
        level: 'info',
        title: `「${currentGame.display_name}」CPS 合作刚开通，将于明日（${eff}）正式生效`,
        detail: `服务商 (${currentGame.scenes.fuwu.reg_pct}%) / 短视频 (${currentGame.scenes.shortvideo.reg_pct}%) / 公众号 (${currentGame.scenes.public_account.reg_pct}%) 已全部打开，微信次日生效，预计 T+1（次日后）开始出现第一批服务商收录与达人数据。`,
        action: '无需重复调整比例，同时盯紧「幸运呱呱哒」企业认证过审后立刻挂小游戏直链发 3 条主力片打样。',
      });
    } else if (!svOpen && !currentGame.scenes.fuwu.open) {
      insights.push({
        level: 'warning',
        title: `「${currentGame.display_name}」尚未开启微信 CPS 合作`,
        detail: '开启 CPS 为 0 前置费用（纯按真实新增流水后付分佣），其他已开启游戏已免费获得服务商自然分发新增。',
        action: '建议前往微信 MP 后台「成长 → CPS合作」一键开启服务商 / 短视频 / 公众号（30% 注册分佣）。',
      });
    } else if (currentGame.reg_new_users > 0) {
      insights.push({
        level: 'success',
        title: `「${currentGame.display_name}」窗口期已获 ${currentGame.reg_new_users} 名 0 前置费 CPS 新增`,
        detail: `窗口期累计贡献流水 ¥${currentGame.total_revenue_cny.toFixed(2)}（广告 ¥${currentGame.ad_revenue_cny.toFixed(2)} + 内购 ¥${currentGame.iap_revenue_cny.toFixed(2)}，曝光 ${currentGame.ad_impressions} 次，eCPM ¥${currentGame.avg_ecpm_cny.toFixed(1)}），活跃合作方 ${currentGame.partner_count} 家。`,
        action:
          currentGame.sv_video_plays === 0
            ? '当前全部为服务商自然量，短视频达人侧仍有巨大空白增量，可直接复用 10 套防查重短视频脚本做样板片。'
            : '持续观察高转化达人与爆款视频钩子，把高点击题材沉淀到创意基因库批量复制。',
      });
    }
  }

  // 4) 未开启 CPS 的游戏机会点
  const disabledGames = studioGames.filter(
    (g) => !g.scenes.fuwu.open && !g.scenes.shortvideo.open && !g.scenes.public_account.open,
  );
  if (disabledGames.length > 0 && disabledGames.length < studioGames.length) {
    insights.push({
      level: 'info',
      title: `工作室还有 ${disabledGames.length} 款游戏未开启 CPS 零成本分销`,
      detail: `未开启列表：${disabledGames.map((g) => g.display_name).slice(0, 8).join('、')}${disabledGames.length > 8 ? ' 等' : ''}。`,
      action: '已验证开启服务商 CPS 后无需任何买量预算即可自动获得 360/顺网/虫虫/Soul 等渠道分发，建议对已上线的游戏统一补开。',
    });
  }

  return insights;
}

export async function getWxCpsOverview(opts: {
  gameKey?: string;
  fromDate?: string;
  toDate?: string;
  days?: number;
}): Promise<WxCpsOverviewResponse> {
  await ensureWxCpsTables();
  const pool = await getMysqlPool();
  const canonical = resolveCanonicalGameKey(opts.gameKey || ALL_GAMES[0]?.gameKey || 'biehuang');

  const today = toShanghaiDateKey(Date.now());
  const days = Math.max(1, Math.min(90, Number(opts.days) || 30));
  const toDate = cleanStr(opts.toDate, 10) || today;
  const fromDate =
    cleanStr(opts.fromDate, 10) ||
    toShanghaiDateKey(new Date(`${toDate}T00:00:00+08:00`).getTime() - (days - 1) * 86_400_000);

  const [cfgRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_cps_game_configs ORDER BY game_key ASC`,
  );
  const [dailyRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_cps_daily_metrics
      WHERE date_key >= ? AND date_key <= ?
      ORDER BY date_key ASC`,
    [fromDate, toDate],
  );
  const [partnerRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM wx_cps_partners
      ORDER BY total_revenue_cny DESC, reg_new_users DESC, active_days DESC, last_seen_date DESC`,
  );

  const cfgMap = new Map<string, mysql.RowDataPacket>();
  let globalLastSynced = 0;
  for (const r of cfgRows) {
    const gk = resolveCanonicalGameKey(String(r.game_key));
    cfgMap.set(gk, r);
    globalLastSynced = Math.max(globalLastSynced, num(r.last_synced_at));
  }

  const allDaily: WxCpsDailyMetricRecord[] = dailyRows.map((r) => ({
    game_key: resolveCanonicalGameKey(String(r.game_key)),
    date_key: String(r.date_key),
    scene: (VALID_SCENES.has(r.scene) ? r.scene : 'all') as WxCpsSceneType,
    active_users: num(r.active_users),
    reg_active_users: num(r.reg_active_users),
    reg_new_users: num(r.reg_new_users),
    backflow_active_users: num(r.backflow_active_users),
    backflow_new_users: num(r.backflow_new_users),
    iap_revenue_cny: round2(num(r.iap_revenue_cny)),
    ad_revenue_cny: round2(num(r.ad_revenue_cny)),
    ad_impressions: num(r.ad_impressions),
    ad_ecpm_cny: round2(num(r.ad_ecpm_cny)),
    total_revenue_cny: round2(num(r.total_revenue_cny)),
    ltv1_cny: round4(num(r.ltv1_cny)),
    ltv7_cny: round4(num(r.ltv7_cny)),
    video_authors: num(r.video_authors),
    video_count: num(r.video_count),
    video_plays: num(r.video_plays),
    video_likes: num(r.video_likes),
    video_shares: num(r.video_shares),
    video_completes: num(r.video_completes),
    component_exposures: num(r.component_exposures),
    component_clicks: num(r.component_clicks),
    half_layer_exposures: num(r.half_layer_exposures),
    half_layer_clicks: num(r.half_layer_clicks),
    article_reads: num(r.article_reads),
    article_clicks: num(r.article_clicks),
  }));

  const allPartners: WxCpsPartnerRecord[] = partnerRows.map((r) => ({
    game_key: resolveCanonicalGameKey(String(r.game_key)),
    scene: (r.scene === 'shortvideo' || r.scene === 'public_account' ? r.scene : 'fuwu') as
      | 'fuwu'
      | 'shortvideo'
      | 'public_account',
    partner_id: String(r.partner_id || ''),
    partner_name: String(r.partner_name || ''),
    first_seen_date: String(r.first_seen_date || ''),
    last_seen_date: String(r.last_seen_date || ''),
    active_days: num(r.active_days),
    video_count: num(r.video_count),
    video_plays: num(r.video_plays),
    component_clicks: num(r.component_clicks),
    reg_new_users: num(r.reg_new_users),
    ad_revenue_cny: round2(num(r.ad_revenue_cny)),
    iap_revenue_cny: round2(num(r.iap_revenue_cny)),
    total_revenue_cny: round2(num(r.total_revenue_cny)),
  }));

  const gameKeys = new Set<string>([
    ...ALL_GAMES.map((g) => g.gameKey),
    ...Array.from(cfgMap.keys()),
  ]);

  const studioGames: WxCpsGameSummaryRow[] = [];
  for (const gk of gameKeys) {
    const desc = getGameDescriptor(gk);
    const cfg = cfgMap.get(gk);
    const scenes = parseScenesJson(cfg?.scenes_json);
    const gDaily = allDaily.filter((d) => d.game_key === gk);
    const gAll = gDaily.filter((d) => d.scene === 'all');
    const gFuwu = gDaily.filter((d) => d.scene === 'fuwu');
    const gSv = gDaily.filter((d) => d.scene === 'shortvideo');
    const gOa = gDaily.filter((d) => d.scene === 'public_account');
    const gPartners = allPartners.filter((p) => p.game_key === gk);

    const sum = <K extends keyof WxCpsDailyMetricRecord>(
      arr: WxCpsDailyMetricRecord[],
      field: K,
    ): number => arr.reduce((a, r) => a + num(r[field]), 0);
    const max = <K extends keyof WxCpsDailyMetricRecord>(
      arr: WxCpsDailyMetricRecord[],
      field: K,
    ): number => arr.reduce((a, r) => Math.max(a, num(r[field])), 0);

    const regNew = Math.round(sum(gAll, 'reg_new_users'));
    const regActive = Math.round(sum(gAll, 'reg_active_users'));
    const backNew = Math.round(sum(gAll, 'backflow_new_users'));
    const iapRev = round2(sum(gAll, 'iap_revenue_cny'));
    const adRev = round2(sum(gAll, 'ad_revenue_cny'));
    const totalRev = round2(sum(gAll, 'total_revenue_cny') || iapRev + adRev);
    const adImp = Math.round(sum(gAll, 'ad_impressions'));
    const avgEcpm = adImp > 0 ? round2((adRev / adImp) * 1000) : 0;
    const revPerNew = regNew > 0 ? round4(totalRev / regNew) : 0;

    const svRegNew = Math.round(sum(gSv, 'reg_new_users'));
    const fuwuRegNew = Math.round(sum(gFuwu, 'reg_new_users'));
    const fuwuRev = round2(sum(gFuwu, 'total_revenue_cny'));
    const oaRegNew = Math.round(sum(gOa, 'reg_new_users'));

    let dominant: WxCpsSceneType | 'none' = 'none';
    if (fuwuRegNew > 0 || svRegNew > 0 || oaRegNew > 0) {
      if (svRegNew >= fuwuRegNew && svRegNew >= oaRegNew && svRegNew > 0) dominant = 'shortvideo';
      else if (fuwuRegNew >= oaRegNew && fuwuRegNew > 0) dominant = 'fuwu';
      else if (oaRegNew > 0) dominant = 'public_account';
    } else if (regNew > 0) {
      dominant = 'all';
    }

    studioGames.push({
      game_key: gk,
      display_name: cleanStr(cfg?.display_name || desc?.displayName || gk, 96),
      app_id: cleanStr(cfg?.app_id || desc?.wechatAppId || '', 64),
      scenes,
      last_synced_at: num(cfg?.last_synced_at),
      sync_status: cleanStr(cfg?.sync_status || (cfg ? 'ok' : 'unsynced'), 24),
      reg_new_users: regNew,
      reg_active_users: regActive,
      backflow_new_users: backNew,
      iap_revenue_cny: iapRev,
      ad_revenue_cny: adRev,
      total_revenue_cny: totalRev,
      ad_impressions: adImp,
      avg_ecpm_cny: avgEcpm,
      rev_per_new_user_cny: revPerNew,
      sv_video_authors: Math.round(max(gSv, 'video_authors')),
      sv_video_count: Math.round(max(gSv, 'video_count')),
      sv_video_plays: Math.round(sum(gSv, 'video_plays')),
      sv_component_clicks: Math.round(sum(gSv, 'component_clicks')),
      sv_half_layer_clicks: Math.round(sum(gSv, 'half_layer_clicks')),
      sv_reg_new_users: svRegNew,
      fuwu_reg_new_users: fuwuRegNew,
      fuwu_revenue_cny: fuwuRev,
      oa_reads: Math.round(sum(gOa, 'article_reads')),
      oa_clicks: Math.round(sum(gOa, 'article_clicks')),
      oa_reg_new_users: oaRegNew,
      partner_count: gPartners.length,
      top_partners: gPartners.slice(0, 5).map((p) => p.partner_name),
      dominant_scene: dominant,
    });
  }

  studioGames.sort(
    (a, b) =>
      b.total_revenue_cny - a.total_revenue_cny ||
      b.reg_new_users - a.reg_new_users ||
      b.partner_count - a.partner_count ||
      a.display_name.localeCompare(b.display_name, 'zh'),
  );

  const totalAdRev = round2(studioGames.reduce((a, g) => a + g.ad_revenue_cny, 0));
  const totalIapRev = round2(studioGames.reduce((a, g) => a + g.iap_revenue_cny, 0));
  const totalImp = studioGames.reduce((a, g) => a + g.ad_impressions, 0);
  const studioTotals = {
    synced_games: studioGames.filter((g) => g.last_synced_at > 0).length,
    enabled_games: studioGames.filter(
      (g) => g.scenes.fuwu.open || g.scenes.shortvideo.open || g.scenes.public_account.open,
    ).length,
    active_games: studioGames.filter((g) => g.reg_new_users > 0 || g.total_revenue_cny > 0).length,
    total_reg_new: studioGames.reduce((a, g) => a + g.reg_new_users, 0),
    total_reg_active: studioGames.reduce((a, g) => a + g.reg_active_users, 0),
    total_backflow_new: studioGames.reduce((a, g) => a + g.backflow_new_users, 0),
    total_ad_rev: totalAdRev,
    total_iap_rev: totalIapRev,
    total_rev: round2(studioGames.reduce((a, g) => a + g.total_revenue_cny, 0)),
    total_ad_impressions: totalImp,
    avg_ecpm_cny: totalImp > 0 ? round2((totalAdRev / totalImp) * 1000) : 0,
    total_sv_plays: studioGames.reduce((a, g) => a + g.sv_video_plays, 0),
    total_sv_clicks: studioGames.reduce((a, g) => a + g.sv_component_clicks, 0),
    total_sv_reg_new: studioGames.reduce((a, g) => a + g.sv_reg_new_users, 0),
    total_fuwu_reg_new: studioGames.reduce((a, g) => a + g.fuwu_reg_new_users, 0),
    total_oa_reads: studioGames.reduce((a, g) => a + g.oa_reads, 0),
    total_partners: allPartners.length,
  };

  const currentGame = studioGames.find((g) => g.game_key === canonical) || null;
  const gameNameMap = new Map(studioGames.map((g) => [g.game_key, g.display_name]));

  return {
    ok: true,
    game_key: canonical,
    from_date: fromDate,
    to_date: toDate,
    last_synced_at: globalLastSynced,
    current_game: currentGame,
    daily_series: allDaily.filter((d) => d.game_key === canonical),
    partners: allPartners.filter((p) => p.game_key === canonical),
    studio_partners: allPartners.map((p) => ({
      ...p,
      display_name: gameNameMap.get(p.game_key) || p.game_key,
    })),
    studio_games: studioGames,
    studio_totals: studioTotals,
    insights: buildInsights(currentGame, studioGames, studioTotals),
  };
}

/**
 * 仅读取全司各游戏公开的 CPS 场景开关与分佣比例（不含任何流水、曝光、新增或合作方信息），
 * 专供公开免登录的「达人自助领料站」展示当前实时分佣政策。
 */
export async function listWxCpsSceneConfigsMap(): Promise<Map<string, WxCpsGameScenesStatus>> {
  const result = new Map<string, WxCpsGameScenesStatus>();
  if (!isMysqlMode()) return result;
  try {
    await ensureWxCpsTables();
    const pool = await getMysqlPool();
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, scenes_json FROM wx_cps_game_configs`,
    );
    for (const row of rows) {
      const gk = resolveCanonicalGameKey(String(row.game_key || ''));
      if (!gk) continue;
      result.set(gk, parseScenesJson(row.scenes_json));
    }
  } catch {
    // 非阻塞降级：数据库不可达时由领料站展示默认推荐分佣政策
  }
  return result;
}
