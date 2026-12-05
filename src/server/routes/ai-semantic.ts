import type { FastifyInstance } from 'fastify';

import { ALL_GAMES, resolveCanonicalGameKey } from '../../shared/games';
import { getEnabledAnalyticsGames } from '../config/analytics-games';
import { getMysqlPool } from '../db';
import {
  createStudioAnnotation,
  listMetricCatalog,
  listOpenAnomalies,
  listStudioAnnotations,
  runStudioDataQualityAudit,
} from '../data-governance';
import {
  queryGameFactTable,
  recomputeFactTablesForGame,
  type FactTableType,
} from '../fact-tables';
import { toShanghaiDateKey } from '../time';

const VALID_FACT_TYPES = new Set<FactTableType>(['boot', 'tutorial', 'level', 'ad', 'economy', 'tech']);

function defaultRange(days = 7): { fromDate: string; toDate: string } {
  const now = Date.now();
  return {
    fromDate: toShanghaiDateKey(now - Math.max(0, days - 1) * 86_400_000),
    toDate: toShanghaiDateKey(now),
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * AI Agent 与老板经营决策统一语义接口（/api/ai/v1/*）：
 * - 固定遵循口径三要素（时间窗、样本量、数据质量警示）；
 * - 自动过滤历史脏 Key（xiaochu_merged_dup）与 2009/2017 异常时钟行；
 * - 为运营/发行/研发/老板的 AI Agent 及未来只读 MCP Server 提供零歧义数据源。
 */
export async function registerAiSemanticRoutes(app: FastifyInstance): Promise<void> {
  // 1) 全工作室老板视角经营总览 + 数据健康度
  app.get('/api/ai/v1/studio-summary', async (request) => {
    const query = (request.query || {}) as { days?: string };
    const days = Math.max(1, Math.min(90, Number(query.days) || 30));
    const { fromDate, toDate } = defaultRange(days);
    const canonicalKeys = ALL_GAMES.map((g) => g.gameKey);
    const placeholders = canonicalKeys.map(() => '?').join(', ');
    const pool = await getMysqlPool();

    const [[bizRows], [dauRows], anomalies] = await Promise.all([
      pool.query(
        `SELECT game_key,
                ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_revenue_cny,
                ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_revenue_cny,
                ROUND(SUM(spend_cny), 2) AS spend_cny,
                SUM(wechat_ad_impressions) AS wechat_impressions,
                COUNT(*) AS recorded_days
           FROM business_daily_inputs
          WHERE game_key IN (${placeholders})
            AND date_key BETWEEN ? AND ?
          GROUP BY game_key`,
        [...canonicalKeys, fromDate, toDate],
      ),
      pool.query(
        `SELECT game_key,
                COUNT(DISTINCT CASE WHEN is_active = 1 THEN CONCAT(date_key, '|', user_key) END) AS active_user_days,
                COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS unique_active_users,
                COUNT(DISTINCT CASE WHEN is_new_user = 1 THEN user_key END) AS new_users,
                SUM(ad_show_cnt) AS ad_show_cnt,
                ROUND(SUM(ad_revenue_estimated_cny), 2) AS estimated_ad_rev_cny,
                ROUND(SUM(IFNULL(iap_revenue_cny, 0)), 2) AS iap_rev_cny
           FROM analytics_user_daily
          WHERE game_key IN (${placeholders})
            AND date_key BETWEEN ? AND ?
          GROUP BY game_key`,
        [...canonicalKeys, fromDate, toDate],
      ),
      listOpenAnomalies(),
    ]);

    const bizMap = new Map<string, Record<string, number>>();
    for (const r of bizRows as Array<Record<string, unknown>>) {
      bizMap.set(String(r.game_key), {
        wechat_revenue_cny: Number(r.wechat_revenue_cny || 0),
        douyin_revenue_cny: Number(r.douyin_revenue_cny || 0),
        spend_cny: Number(r.spend_cny || 0),
        wechat_impressions: Number(r.wechat_impressions || 0),
        recorded_days: Number(r.recorded_days || 0),
      });
    }
    const dauMap = new Map<string, Record<string, number>>();
    for (const r of dauRows as Array<Record<string, unknown>>) {
      dauMap.set(String(r.game_key), {
        active_user_days: Number(r.active_user_days || 0),
        unique_active_users: Number(r.unique_active_users || 0),
        new_users: Number(r.new_users || 0),
        ad_show_cnt: Number(r.ad_show_cnt || 0),
        estimated_ad_rev_cny: Number(r.estimated_ad_rev_cny || 0),
        iap_rev_cny: Number(r.iap_rev_cny || 0),
      });
    }

    const anomByGame = new Map<string, { p0: number; p1: number; p2: number }>();
    for (const a of anomalies) {
      const cur = anomByGame.get(a.game_key) || { p0: 0, p1: 0, p2: 0 };
      if (a.severity === 'P0') cur.p0 += 1;
      else if (a.severity === 'P1') cur.p1 += 1;
      else cur.p2 += 1;
      anomByGame.set(a.game_key, cur);
    }

    let studioWechatRev = 0;
    let studioDouyinRev = 0;
    let studioSpend = 0;
    let studioIap = 0;
    let studioNewUsers = 0;
    let studioActiveUserDays = 0;

    const games = ALL_GAMES.map((g) => {
      const b = bizMap.get(g.gameKey) || { wechat_revenue_cny: 0, douyin_revenue_cny: 0, spend_cny: 0, wechat_impressions: 0, recorded_days: 0 };
      const d = dauMap.get(g.gameKey) || { active_user_days: 0, unique_active_users: 0, new_users: 0, ad_show_cnt: 0, estimated_ad_rev_cny: 0, iap_rev_cny: 0 };
      const grossRev = round2(b.wechat_revenue_cny + b.douyin_revenue_cny + d.iap_rev_cny);
      const netBeforeIncentive = round2(grossRev - b.spend_cny);
      studioWechatRev += b.wechat_revenue_cny;
      studioDouyinRev += b.douyin_revenue_cny;
      studioSpend += b.spend_cny;
      studioIap += d.iap_rev_cny;
      studioNewUsers += d.new_users;
      studioActiveUserDays += d.active_user_days;

      return {
        game_key: g.gameKey,
        display_name: g.displayName,
        wechat_revenue_cny: round2(b.wechat_revenue_cny),
        douyin_revenue_cny: round2(b.douyin_revenue_cny),
        iap_revenue_cny: round2(d.iap_rev_cny),
        gross_revenue_cny: grossRev,
        spend_cny: round2(b.spend_cny),
        net_margin_cny: netBeforeIncentive,
        blended_roas: b.spend_cny > 0 ? Math.round((grossRev / b.spend_cny) * 10000) / 10000 : null,
        avg_dau: round2(d.active_user_days / days),
        unique_active_users: d.unique_active_users,
        new_users: d.new_users,
        ad_show_cnt: d.ad_show_cnt,
        arpdau_cny: d.active_user_days > 0 ? Math.round((grossRev / d.active_user_days) * 10000) / 10000 : null,
        open_anomalies: anomByGame.get(g.gameKey) || { p0: 0, p1: 0, p2: 0 },
      };
    }).sort((a, b) => b.gross_revenue_cny - a.gross_revenue_cny);

    const totalGross = round2(studioWechatRev + studioDouyinRev + studioIap);
    return {
      ok: true,
      meta: {
        generated_at: Date.now(),
        window: { from_date: fromDate, to_date: toDate, days },
        games_count: ALL_GAMES.length,
        data_quality_warnings: anomalies
          .filter((a) => a.severity === 'P0')
          .map((a) => `[P0][${a.game_key}] ${a.title}`),
      },
      studio_totals: {
        gross_revenue_cny: totalGross,
        wechat_revenue_cny: round2(studioWechatRev),
        douyin_revenue_cny: round2(studioDouyinRev),
        iap_revenue_cny: round2(studioIap),
        spend_cny: round2(studioSpend),
        net_margin_before_incentive_cny: round2(totalGross - studioSpend),
        blended_roas: studioSpend > 0 ? Math.round((totalGross / studioSpend) * 10000) / 10000 : null,
        avg_total_dau: round2(studioActiveUserDays / days),
        total_new_users: studioNewUsers,
      },
      anomalies_summary: {
        open_total: anomalies.length,
        p0: anomalies.filter((a) => a.severity === 'P0').length,
        p1: anomalies.filter((a) => a.severity === 'P1').length,
        p2: anomalies.filter((a) => a.severity === 'P2').length,
      },
      games,
    };
  });

  // 2) 数据质量体检与异常清单
  app.get('/api/ai/v1/data-quality', async (request) => {
    const query = (request.query || {}) as { game?: string; refresh?: string };
    if (query.refresh === '1' || query.refresh === 'true') {
      const summary = await runStudioDataQualityAudit();
      return { ok: true, ...summary };
    }
    const gameKey = query.game ? resolveCanonicalGameKey(query.game) : undefined;
    const anomalies = await listOpenAnomalies(gameKey);
    return {
      ok: true,
      generated_at: Date.now(),
      game_key: gameKey || 'all',
      open_anomalies: anomalies.length,
      p0_count: anomalies.filter((a) => a.severity === 'P0').length,
      p1_count: anomalies.filter((a) => a.severity === 'P1').length,
      p2_count: anomalies.filter((a) => a.severity === 'P2').length,
      anomalies,
    };
  });

  // 手动触发全量数据质量巡检 + 可选 6 张 DWD 事实表回算
  app.post('/api/ai/v1/data-quality/run', async (request) => {
    const body = (request.body || {}) as { recompute_facts?: boolean; game?: string; days?: number };
    const factResults = [];
    if (body.recompute_facts) {
      const { fromDate, toDate } = defaultRange(Math.max(1, Math.min(14, Number(body.days) || 7)));
      const targets = body.game
        ? [{ gameKey: resolveCanonicalGameKey(body.game) }]
        : getEnabledAnalyticsGames();
      for (const g of targets) {
        factResults.push(await recomputeFactTablesForGame(g.gameKey, { fromDate, toDate }));
      }
    }
    const audit = await runStudioDataQualityAudit();
    return { ok: true, audit, facts_recomputed: factResults };
  });

  // 3) 查询 6 张永久保留的 DWD 通用日事实表
  app.get('/api/ai/v1/game-facts', async (request, reply) => {
    const query = (request.query || {}) as {
      type?: string;
      game?: string;
      from?: string;
      to?: string;
      platform?: string;
      app_version?: string;
      limit?: string;
    };
    const factType = String(query.type || '') as FactTableType;
    if (!VALID_FACT_TYPES.has(factType)) {
      return reply.code(400).send({
        ok: false,
        error: `invalid type, expected one of: ${Array.from(VALID_FACT_TYPES).join(', ')}`,
      });
    }
    if (!query.game) {
      return reply.code(400).send({ ok: false, error: 'missing required query param: game' });
    }
    const gameKey = resolveCanonicalGameKey(query.game);
    const def = defaultRange(14);
    const fromDate = query.from || def.fromDate;
    const toDate = query.to || def.toDate;
    const [rows, anomalies] = await Promise.all([
      queryGameFactTable(factType, {
        gameKey,
        fromDate,
        toDate,
        platform: query.platform,
        appVersion: query.app_version,
        limit: Number(query.limit) || 500,
      }),
      listOpenAnomalies(gameKey),
    ]);
    return {
      ok: true,
      meta: {
        game_key: gameKey,
        fact_type: factType,
        window: { from_date: fromDate, to_date: toDate },
        row_count: rows.length,
        data_quality_warnings: anomalies.map((a) => `[${a.severity}] ${a.title}`),
      },
      rows,
    };
  });

  // 4) 统一指标语义字典与 SQL 防踩坑指南
  app.get('/api/ai/v1/metric-catalog', async () => {
    const metrics = await listMetricCatalog();
    return { ok: true, count: metrics.length, metrics };
  });

  // 5) 发版/活动/买量变更标注时间轴
  app.get('/api/ai/v1/annotations', async (request) => {
    const query = (request.query || {}) as { game?: string; from?: string; to?: string; limit?: string };
    const annotations = await listStudioAnnotations({
      gameKey: query.game ? resolveCanonicalGameKey(query.game) : undefined,
      fromDate: query.from,
      toDate: query.to,
      limit: Number(query.limit) || 100,
    });
    return { ok: true, count: annotations.length, annotations };
  });

  app.post('/api/ai/v1/annotations', async (request, reply) => {
    const body = (request.body || {}) as {
      game_key?: string;
      event_date?: string;
      category?: 'release' | 'liveops' | 'ua' | 'balance' | 'incident' | 'other';
      title?: string;
      app_version?: string;
      detail?: string;
      author?: string;
    };
    if (!body.title || !body.event_date) {
      return reply.code(400).send({ ok: false, error: 'missing required fields: title, event_date (YYYY-MM-DD)' });
    }
    const created = await createStudioAnnotation({
      game_key: body.game_key && body.game_key !== '*' ? resolveCanonicalGameKey(body.game_key) : '*',
      event_date: body.event_date,
      category: body.category || 'release',
      title: body.title,
      app_version: body.app_version || '',
      detail: body.detail || '',
      author: body.author || 'api',
    });
    return { ok: true, annotation: created };
  });
}
