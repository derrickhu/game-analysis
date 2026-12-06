import { getConfig } from '../../config';
import type { WechatPublisherGameMapping } from './config';
import {
  listBusinessDailyInputs,
  listWechatAdposFinalizedDates,
  recordWechatPublisherIngestRun,
  rebuildBusinessMonthlyRevenue,
  replaceWechatPublisherAdDailyRows,
  upsertBusinessDailyInput,
  type BusinessDailyInputRow,
  type WechatPublisherAdDailyRow,
} from '../../ltv-db';
import {
  getWechatPublisherAdposGeneral,
  getWechatPublisherAdunitGeneral,
  type WechatPublisherAdposRow,
  type WechatPublisherAdunitRow,
} from './client';
import { toShanghaiDateKey } from '../../time';
import { resolveCanonicalGameKey } from '../../../shared/games';

export interface WechatPublisherIngestGameSummary {
  game_key: string;
  app_id: string;
  from_date: string;
  to_date: string;
  fetched_rows: number;
  fallback_days: number;
  saved_raw_rows: number;
  saved_business_rows: number;
  skipped: boolean;
  error?: string;
}

export interface WechatPublisherIngestSummary {
  ok: boolean;
  from_date: string;
  to_date: string;
  games: WechatPublisherIngestGameSummary[];
}

type TaggedPublisherAdposRow = WechatPublisherAdposRow & {
  _source: 'adpos' | 'adunit_fallback';
  _unit_count?: number;
};

interface AggregatedPublisherDaily {
  dateKey: string;
  incomeCny: number;
  exposureCount: number;
  clickCount: number;
  reqSuccCount: number;
  source: 'adpos' | 'adunit_fallback';
}

function addDays(dateKey: string, days: number): string {
  const date = new Date(`${dateKey}T00:00:00+08:00`);
  date.setDate(date.getDate() + days);
  return toShanghaiDateKey(date.getTime());
}

function enumerateDateKeys(fromDate: string, toDate: string): string[] {
  const dates: string[] = [];
  let cursor = fromDate;
  let guard = 0;
  while (cursor <= toDate && guard < 120) {
    dates.push(cursor);
    cursor = addDays(cursor, 1);
    guard += 1;
  }
  return dates;
}

function yesterday(): string {
  return toShanghaiDateKey(Date.now() - 86_400_000);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function fenToCny(value: number): number {
  return round2(Number(value || 0) / 100);
}

/**
 * 将按广告位明细接口 (publisher_adunit_general) 的返回聚合成与 publisher_adpos_general 相同粒度的行，
 * 仅用于补齐 adpos_general 延迟/空返的日期。
 */
function aggregateAdunitFallbackRows(
  unitRows: WechatPublisherAdunitRow[],
  targetDates: Set<string>,
): TaggedPublisherAdposRow[] {
  const grouped = new Map<
    string,
    {
      date: string;
      slot_str: string;
      ad_slot: string;
      req_succ_count: number;
      exposure_count: number;
      click_count: number;
      income: number;
      unitCount: number;
    }
  >();

  for (const unit of unitRows) {
    const item = unit.stat_item;
    if (!item?.date || !targetDates.has(item.date)) continue;
    const slotStr = String(item.slot_str || item.slot_id || item.ad_slot || 'unknown');
    const adSlot = String(item.ad_slot || '');
    const key = `${item.date}\t${slotStr}`;
    const current =
      grouped.get(key) || {
        date: item.date,
        slot_str: slotStr,
        ad_slot: adSlot,
        req_succ_count: 0,
        exposure_count: 0,
        click_count: 0,
        income: 0,
        unitCount: 0,
      };
    current.req_succ_count += Math.max(0, Math.trunc(Number(item.req_succ_count || 0)));
    current.exposure_count += Math.max(0, Math.trunc(Number(item.exposure_count || 0)));
    current.click_count += Math.max(0, Math.trunc(Number(item.click_count || 0)));
    current.income += Math.max(0, Number(item.income || 0));
    current.unitCount += 1;
    if (!current.ad_slot && adSlot) current.ad_slot = adSlot;
    grouped.set(key, current);
  }

  return [...grouped.values()]
    .filter((row) => row.exposure_count > 0 || row.income > 0 || row.req_succ_count > 0)
    .map((row) => ({
      date: row.date,
      slot_str: row.slot_str,
      ad_slot: row.ad_slot,
      req_succ_count: row.req_succ_count,
      exposure_count: row.exposure_count,
      exposure_rate: row.req_succ_count > 0 ? round4(row.exposure_count / row.req_succ_count) : 0,
      click_count: row.click_count,
      click_rate: row.exposure_count > 0 ? round4(row.click_count / row.exposure_count) : 0,
      income: Math.round(row.income),
      ecpm: row.exposure_count > 0 ? Math.round((row.income / row.exposure_count) * 1000) : 0,
      _source: 'adunit_fallback' as const,
      _unit_count: row.unitCount,
    }));
}

function buildRawRows(gameKey: string, rows: TaggedPublisherAdposRow[]): WechatPublisherAdDailyRow[] {
  const now = Date.now();
  return rows
    .filter((row) => row.date)
    .map((row) => {
      const exposureCount = Math.max(0, Math.trunc(Number(row.exposure_count || 0)));
      const incomeCny = fenToCny(Number(row.income || 0));
      const ecpmCny = exposureCount > 0 ? round4((incomeCny / exposureCount) * 1000) : 0;
      return {
        game_key: gameKey,
        date_key: row.date,
        slot_id: String(row.slot_str || row.slot_id || row.ad_slot || 'unknown'),
        ad_slot: row.ad_slot || '',
        req_succ_count: Math.max(0, Math.trunc(Number(row.req_succ_count || 0))),
        exposure_count: exposureCount,
        exposure_rate: Number(row.exposure_rate || 0),
        click_count: Math.max(0, Math.trunc(Number(row.click_count || 0))),
        click_rate: Number(row.click_rate || 0),
        income_cny: incomeCny,
        ecpm_cny: ecpmCny,
        raw_json: JSON.stringify(row),
        updated_at: now,
      };
    });
}

function aggregateDaily(rows: TaggedPublisherAdposRow[]): AggregatedPublisherDaily[] {
  const byDate = new Map<string, AggregatedPublisherDaily>();
  for (const row of rows) {
    if (!row.date) continue;
    const current =
      byDate.get(row.date) || {
        dateKey: row.date,
        incomeCny: 0,
        exposureCount: 0,
        clickCount: 0,
        reqSuccCount: 0,
        source: row._source,
      };
    current.incomeCny += Number(row.income || 0) / 100;
    current.exposureCount += Math.max(0, Math.trunc(Number(row.exposure_count || 0)));
    current.clickCount += Math.max(0, Math.trunc(Number(row.click_count || 0)));
    current.reqSuccCount += Math.max(0, Math.trunc(Number(row.req_succ_count || 0)));
    if (row._source === 'adunit_fallback') current.source = 'adunit_fallback';
    byDate.set(row.date, current);
  }
  return [...byDate.values()].map((row) => ({
    ...row,
    incomeCny: round2(row.incomeCny),
  }));
}

function buildAutoNote(row: AggregatedPublisherDaily): string {
  const ecpm = row.exposureCount > 0 ? round4((row.incomeCny / row.exposureCount) * 1000) : 0;
  const prefix =
    row.source === 'adunit_fallback'
      ? '微信流量主自动补录（明细兜底，待汇总校准）：'
      : '微信流量主自动补录：';
  return `${prefix}分成后 ${row.incomeCny.toFixed(2)} 元，曝光 ${row.exposureCount}，点击 ${row.clickCount}，eCPM ${ecpm.toFixed(4)} 元`;
}

function mergeNote(existing: BusinessDailyInputRow | undefined, autoNote: string): string {
  const existingNote = existing?.note?.trim() || '';
  const manualNote = existingNote
    .split('\n')
    .filter(
      (line) =>
        !line.startsWith('微信流量主自动补录：') &&
        !line.startsWith('微信流量主自动补录（明细兜底'),
    )
    .join('\n')
    .trim();
  return manualNote ? `${manualNote}\n${autoNote}` : autoNote;
}

async function ingestMapping(
  mapping: WechatPublisherGameMapping,
  fromDate: string,
  toDate: string,
): Promise<WechatPublisherIngestGameSummary> {
  const gameKey = resolveCanonicalGameKey(mapping.gameKey);
  try {
    const report = await getWechatPublisherAdposGeneral({ mapping, fromDate, toDate });
    const adposRows: TaggedPublisherAdposRow[] = report.rows
      .filter((row) => Boolean(row.date))
      .map((row) => ({ ...row, _source: 'adpos' as const }));
    const adposDates = new Set(adposRows.map((row) => row.date));

    // 双源融合：若近 7 天内存在 adpos_general 尚未出数的日期（且库中尚未被精准 adpos 落盘），
    // 自动补调 publisher_adunit_general 聚合入库；待后续 adpos 出数时下次轮询自动精准覆盖。
    const fallbackWindowStart = addDays(toDate, -6);
    const fallbackFrom = fromDate > fallbackWindowStart ? fromDate : fallbackWindowStart;
    const finalizedAdposDates = await listWechatAdposFinalizedDates(gameKey, fallbackFrom, toDate);
    const missingRecentDates = enumerateDateKeys(fallbackFrom, toDate).filter(
      (date) => !adposDates.has(date) && !finalizedAdposDates.has(date),
    );

    let fallbackRows: TaggedPublisherAdposRow[] = [];
    if (missingRecentDates.length > 0) {
      try {
        const unitReport = await getWechatPublisherAdunitGeneral({
          mapping,
          fromDate: missingRecentDates[0],
          toDate: missingRecentDates[missingRecentDates.length - 1],
        });
        fallbackRows = aggregateAdunitFallbackRows(unitReport.rows, new Set(missingRecentDates));
      } catch (fallbackErr) {
        console.warn(
          `[wechat_publisher] ${gameKey} adunit_general 兜底拉取失败（不影响主源）:`,
          fallbackErr instanceof Error ? fallbackErr.message : fallbackErr,
        );
      }
    }

    const mergedRows: TaggedPublisherAdposRow[] = [...adposRows, ...fallbackRows];
    const fallbackDayCount = new Set(fallbackRows.map((row) => row.date)).size;
    const rawRows = buildRawRows(gameKey, mergedRows);
    const dailyRows = aggregateDaily(mergedRows);
    const existingRows = await listBusinessDailyInputs(gameKey, fromDate, toDate);
    const existingByDate = new Map(existingRows.map((row) => [row.date_key, row]));

    const savedRawRows = await replaceWechatPublisherAdDailyRows(gameKey, fromDate, toDate, rawRows);
    let savedBusinessRows = 0;
    for (const row of dailyRows) {
      const existing = existingByDate.get(row.dateKey);
      const existingRevenue = Number(existing?.wechat_ad_revenue_cny || 0);
      // 保护：接口偶发返回 0 曝光 0 收入时，不覆盖已有正收入
      if (row.incomeCny <= 0 && row.exposureCount <= 0 && existingRevenue > 0) {
        continue;
      }
      // 保护：不用明细兜底反向覆盖已精准入库的汇总行
      if (
        row.source === 'adunit_fallback' &&
        finalizedAdposDates.has(row.dateKey) &&
        existingRevenue > 0
      ) {
        continue;
      }
      await upsertBusinessDailyInput({
        game_key: gameKey,
        date_key: row.dateKey,
        spend_cny: Number(existing?.spend_cny || 0),
        wechat_clicks: Number(existing?.wechat_clicks || 0),
        wechat_ad_revenue_cny: row.incomeCny,
        wechat_ad_impressions: row.exposureCount,
        douyin_ad_revenue_cny: Number(existing?.douyin_ad_revenue_cny || 0),
        acquisition_impressions: Number(existing?.acquisition_impressions || 0),
        acquisition_activations: Number(existing?.acquisition_activations || 0),
        acquisition_source: existing?.acquisition_source || '',
        note: mergeNote(existing, buildAutoNote(row)),
      });
      savedBusinessRows += 1;
    }

    return {
      game_key: gameKey,
      app_id: mapping.appId,
      from_date: fromDate,
      to_date: toDate,
      fetched_rows: report.total,
      fallback_days: fallbackDayCount,
      saved_raw_rows: savedRawRows,
      saved_business_rows: savedBusinessRows,
      skipped: false,
    };
  } catch (error) {
    return {
      game_key: gameKey,
      app_id: mapping.appId,
      from_date: fromDate,
      to_date: toDate,
      fetched_rows: 0,
      fallback_days: 0,
      saved_raw_rows: 0,
      saved_business_rows: 0,
      skipped: true,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function ingestWechatPublisherBusinessInputs(options: {
  fromDate?: string;
  toDate?: string;
  gameKey?: string;
  gameKeys?: string[];
  triggerSource?: 'cron' | 'startup' | 'manual';
} = {}): Promise<WechatPublisherIngestSummary> {
  const startedAt = Date.now();
  const triggerSource = options.triggerSource || 'manual';
  const config = getConfig().wechatPublisher;
  const toDate = options.toDate || yesterday();
  // 日常定时/启动轮询默认只回拉近 7 天（覆盖平台延迟与口径修正）；手动 backfill 仍默认 90 天。
  const defaultLookback =
    triggerSource === 'manual'
      ? Number(process.env.WECHAT_PUBLISHER_INGEST_LOOKBACK_DAYS) || 90
      : Number(process.env.WECHAT_PUBLISHER_ROUTINE_LOOKBACK_DAYS) || 7;
  const lookbackDays = Math.max(1, Math.min(90, defaultLookback));
  const fromDate = options.fromDate || addDays(toDate, -(lookbackDays - 1));
  const recordRun = async (summary: WechatPublisherIngestSummary, errorMessage = '') => {
    try {
      const finishedAt = Date.now();
      await recordWechatPublisherIngestRun({
        trigger_source: triggerSource,
        game_key: options.gameKey || (options.gameKeys?.length === 1 ? options.gameKeys[0] : ''),
        from_date: summary.from_date,
        to_date: summary.to_date,
        ok: summary.ok,
        games_json: JSON.stringify(summary.games),
        error_message: errorMessage,
        started_at: startedAt,
        finished_at: finishedAt,
        duration_ms: finishedAt - startedAt,
      });
    } catch (error) {
      console.warn('[wechat_publisher] 记录拉取日志失败:', error);
    }
  };

  if (!config.enabled) {
    const summary = { ok: true, from_date: fromDate, to_date: toDate, games: [] };
    await recordRun(summary);
    return summary;
  }

  const filterSet =
    options.gameKeys && options.gameKeys.length > 0
      ? new Set(options.gameKeys.map((key) => resolveCanonicalGameKey(key)))
      : null;
  const mappings = config.gameMappings.filter((mapping) => {
    const canonical = resolveCanonicalGameKey(mapping.gameKey);
    if (options.gameKey && canonical !== resolveCanonicalGameKey(options.gameKey)) return false;
    if (filterSet && !filterSet.has(canonical)) return false;
    return true;
  });
  const games: WechatPublisherIngestGameSummary[] = [];
  for (const mapping of mappings) {
    games.push(await ingestMapping(mapping, fromDate, toDate));
  }

  const summary = {
    ok: games.every((game) => !game.error),
    from_date: fromDate,
    to_date: toDate,
    games,
  };
  const rebuiltKeys = games.filter((game) => !game.error && !game.skipped).map((game) => game.game_key);
  if (rebuiltKeys.length > 0) {
    try {
      const monthAgo = new Date(`${toDate}T00:00:00+08:00`);
      monthAgo.setMonth(monthAgo.getMonth() - 11);
      monthAgo.setDate(1);
      const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
      const fromMonthDate = `${monthAgo.getFullYear()}-${pad(monthAgo.getMonth() + 1)}-01`;
      await rebuildBusinessMonthlyRevenue({
        gameKeys: rebuiltKeys,
        fromDate: fromMonthDate,
        toDate,
      });
    } catch (error) {
      console.warn('[wechat_publisher] 月度收益汇总失败:', error);
    }
  }
  await recordRun(summary, games.map((game) => game.error).filter(Boolean).join('\n'));
  return summary;
}
