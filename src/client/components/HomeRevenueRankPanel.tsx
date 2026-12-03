import { CalendarOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import { DatePicker, Popover, Tooltip } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { RangePicker } = DatePicker;

export type RankChannel = 'total' | 'wechat' | 'douyin';
type RankMode = 'day' | 'week' | 'month' | 'year' | 'all' | 'custom';

export interface RankTrendGameSeries {
  game_key: string;
  display_name: string;
  revenue: number[];
}

export interface RankChannelTrend {
  games: RankTrendGameSeries[];
  total: number[];
}

export interface RankDailyTrendInput {
  days: string[];
  games: RankTrendGameSeries[];
  total: number[];
  wechat: RankChannelTrend;
  douyin: RankChannelTrend;
}

export interface RankMonthlyTrendInput {
  months: string[];
  games: RankTrendGameSeries[];
  total: number[];
  wechat: RankChannelTrend;
  douyin: RankChannelTrend;
}

export interface RankGameMeta {
  game_key: string;
  display_name: string;
}

interface RevenueTripleRow {
  game_key: string;
  display_name: string;
  total_cny: number;
  wechat_cny: number;
  douyin_cny: number;
}

interface RemoteRankResponse {
  ok: boolean;
  from_date?: string;
  to_date?: string;
  earliest_date?: string | null;
  latest_date?: string;
  total_cny?: number;
  wechat_cny?: number;
  douyin_cny?: number;
  rows?: RevenueTripleRow[];
  error?: string;
}

interface RankScope {
  mode: RankMode;
  /**
   * day: YYYY-MM-DD
   * week: 结束日期 YYYY-MM-DD（含前 6 天共 7 天）
   * month: YYYY-MM
   * year: YYYY
   * custom: 起始日期 YYYY-MM-DD
   * all: ''
   */
  anchor: string;
  customTo?: string;
}

interface HomeRevenueRankPanelProps {
  dateKey: string;
  monthFromDate: string;
  monthT1Date: string;
  earliestRevenueDate: string | null;
  dailyTrend: RankDailyTrendInput | null;
  monthlyTrend: RankMonthlyTrendInput | null;
  games: RankGameMeta[];
  refreshTick: number;
  onSelectGame: (gameKey: string) => void;
}

const STORAGE_MODE_KEY = 'ga_home_rank_mode_v1';
const STORAGE_CHANNEL_KEY = 'ga_home_rank_channel_v1';

const MODE_TABS: Array<{ key: Exclude<RankMode, 'custom'>; label: string }> = [
  { key: 'day', label: '日' },
  { key: 'week', label: '7日' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
  { key: 'all', label: '累计' },
];

const CHANNEL_TABS: Array<{ key: RankChannel; label: string; title: string }> = [
  { key: 'total', label: '全', title: '全部渠道（微信 + 抖音）' },
  { key: 'wechat', label: '微信', title: '仅微信小游戏' },
  { key: 'douyin', label: '抖音', title: '仅抖音小游戏' },
];

function roundMoney(v: number): number {
  return Math.round((Number.isFinite(v) ? v : 0) * 100) / 100;
}

function formatYuan(n: number): string {
  if (n >= 10_000) {
    const v = n / 10_000;
    return `${v >= 10 ? v.toFixed(1) : v.toFixed(2)}万`;
  }
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function monthEndDate(monthKey: string): string {
  return dayjs(`${monthKey}-01`).endOf('month').format('YYYY-MM-DD');
}

function enumerateMonths(fromMonth: string, toMonth: string): string[] {
  const out: string[] = [];
  let cursor = dayjs(`${fromMonth}-01`);
  const end = dayjs(`${toMonth}-01`);
  let guard = 0;
  while (!cursor.isAfter(end, 'month') && guard < 120) {
    out.push(cursor.format('YYYY-MM'));
    cursor = cursor.add(1, 'month');
    guard += 1;
  }
  return out;
}

function formatShortRange(fromDate: string, toDate: string, currentYear: string): string {
  if (!fromDate || !toDate) return '—';
  const sameYear = fromDate.slice(0, 4) === currentYear && toDate.slice(0, 4) === currentYear;
  const fmt = (d: string) =>
    sameYear ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : `${d.slice(2, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}`;
  return fromDate === toDate ? fmt(fromDate) : `${fmt(fromDate)}~${fmt(toDate)}`;
}

function readStoredMode(): Exclude<RankMode, 'custom'> {
  try {
    const raw = window.localStorage.getItem(STORAGE_MODE_KEY);
    if (raw === 'day' || raw === 'week' || raw === 'month' || raw === 'year' || raw === 'all') {
      return raw;
    }
  } catch {
    // 忽略隐私模式 storage 异常
  }
  return 'month';
}

function readStoredChannel(): RankChannel {
  try {
    const raw = window.localStorage.getItem(STORAGE_CHANNEL_KEY);
    if (raw === 'total' || raw === 'wechat' || raw === 'douyin') return raw;
  } catch {
    // 忽略隐私模式 storage 异常
  }
  return 'total';
}

function buildDefaultScope(
  mode: Exclude<RankMode, 'custom'>,
  latestDate: string,
  currentMonth: string,
  currentYear: string,
): RankScope {
  switch (mode) {
    case 'day':
      return { mode: 'day', anchor: latestDate };
    case 'week':
      return { mode: 'week', anchor: latestDate };
    case 'month':
      return { mode: 'month', anchor: currentMonth };
    case 'year':
      return { mode: 'year', anchor: currentYear };
    case 'all':
      return { mode: 'all', anchor: '' };
  }
}

/**
 * 尝试用 home-dau 已有日/月趋势本地瞬时计算，避免切换常用区间时闪动或发多余请求。
 * 只有完整覆盖所选日期区间才命中；跨年、历史月份、累计、非整月跨月自定义区间回退到后端接口。
 */
function tryComputeLocalRows(input: {
  allTime: boolean;
  fromDate: string;
  toDate: string;
  latestDate: string;
  currentMonth: string;
  dailyTrend: RankDailyTrendInput | null;
  monthlyTrend: RankMonthlyTrendInput | null;
  games: RankGameMeta[];
}): RevenueTripleRow[] | null {
  const { allTime, fromDate, toDate, latestDate, currentMonth, dailyTrend, monthlyTrend, games } = input;
  if (allTime || !fromDate || !toDate) return null;

  // 例如每月 1 号查看本月：fromDate > latestDate，此时当月还没有 T-1 数据，直接返回 0
  if (fromDate > toDate) {
    return games.map((g) => ({
      game_key: g.game_key,
      display_name: g.display_name,
      total_cny: 0,
      wechat_cny: 0,
      douyin_cny: 0,
    }));
  }

  // 1) 命中近 30 天日趋势（单日或连续多日）
  const days = dailyTrend?.days || [];
  if (days.length > 0 && fromDate >= days[0] && toDate <= days[days.length - 1]) {
    const startIdx = days.indexOf(fromDate);
    const endIdx = days.indexOf(toDate);
    if (startIdx >= 0 && endIdx >= startIdx) {
      const totalMap = new Map<string, number>();
      const wechatMap = new Map<string, number>();
      const douyinMap = new Map<string, number>();
      const sumSeries = (series: RankTrendGameSeries[] | undefined, target: Map<string, number>) => {
        for (const item of series || []) {
          let acc = 0;
          for (let i = startIdx; i <= endIdx; i += 1) {
            acc += Number(item.revenue?.[i] || 0);
          }
          target.set(item.game_key, roundMoney(acc));
        }
      };
      sumSeries(dailyTrend?.games, totalMap);
      sumSeries(dailyTrend?.wechat.games, wechatMap);
      sumSeries(dailyTrend?.douyin.games, douyinMap);

      const baseGames =
        games.length > 0
          ? games
          : (dailyTrend?.games || []).map((g) => ({ game_key: g.game_key, display_name: g.display_name }));
      return baseGames.map((g) => ({
        game_key: g.game_key,
        display_name: g.display_name,
        total_cny: totalMap.get(g.game_key) || 0,
        wechat_cny: wechatMap.get(g.game_key) || 0,
        douyin_cny: douyinMap.get(g.game_key) || 0,
      }));
    }
  }

  // 2) 命中近 12 个月月趋势（要求起日为 1 号，止日为月末或当前月的 T-1）
  const months = monthlyTrend?.months || [];
  if (months.length > 0 && fromDate.endsWith('-01')) {
    const fromMonth = fromDate.slice(0, 7);
    const toMonth = toDate.slice(0, 7);
    const toIsMonthEnd = toDate === monthEndDate(toMonth);
    const toIsCurrentT1 = toMonth === currentMonth && toDate === latestDate;
    if (toIsMonthEnd || toIsCurrentT1) {
      const neededMonths = enumerateMonths(fromMonth, toMonth);
      const monthIndexMap = new Map(months.map((m, idx) => [m, idx]));
      const indices: number[] = [];
      let allCovered = neededMonths.length > 0;
      for (const m of neededMonths) {
        const idx = monthIndexMap.get(m);
        if (idx === undefined) {
          allCovered = false;
          break;
        }
        indices.push(idx);
      }
      if (allCovered) {
        const totalMap = new Map<string, number>();
        const wechatMap = new Map<string, number>();
        const douyinMap = new Map<string, number>();
        const sumSeries = (series: RankTrendGameSeries[] | undefined, target: Map<string, number>) => {
          for (const item of series || []) {
            let acc = 0;
            for (const idx of indices) {
              acc += Number(item.revenue?.[idx] || 0);
            }
            target.set(item.game_key, roundMoney(acc));
          }
        };
        sumSeries(monthlyTrend?.games, totalMap);
        sumSeries(monthlyTrend?.wechat.games, wechatMap);
        sumSeries(monthlyTrend?.douyin.games, douyinMap);

        const baseGames =
          games.length > 0
            ? games
            : (monthlyTrend?.games || []).map((g) => ({ game_key: g.game_key, display_name: g.display_name }));
        return baseGames.map((g) => ({
          game_key: g.game_key,
          display_name: g.display_name,
          total_cny: totalMap.get(g.game_key) || 0,
          wechat_cny: wechatMap.get(g.game_key) || 0,
          douyin_cny: douyinMap.get(g.game_key) || 0,
        }));
      }
    }
  }

  return null;
}

export function HomeRevenueRankPanel({
  dateKey,
  monthFromDate,
  monthT1Date,
  earliestRevenueDate,
  dailyTrend,
  monthlyTrend,
  games,
  refreshTick,
  onSelectGame,
}: HomeRevenueRankPanelProps) {
  const latestDate =
    monthT1Date ||
    dailyTrend?.days?.[dailyTrend.days.length - 1] ||
    dayjs().subtract(1, 'day').format('YYYY-MM-DD');
  const todayDate = dateKey || dayjs().format('YYYY-MM-DD');
  const currentMonth = (monthFromDate || todayDate).slice(0, 7);
  const currentYear = (monthFromDate || todayDate).slice(0, 4);

  const [channel, setChannel] = useState<RankChannel>(readStoredChannel);
  const [scope, setScope] = useState<RankScope>(() =>
    buildDefaultScope(readStoredMode(), latestDate, currentMonth, currentYear),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const [remoteState, setRemoteState] = useState<{
    key: string;
    loading: boolean;
    error: string | null;
    data: RemoteRankResponse | null;
  }>({ key: '', loading: false, error: null, data: null });

  const remoteCacheRef = useRef<Map<string, RemoteRankResponse>>(new Map());
  const initializedRef = useRef(false);

  // 当 home-dau 首次返回真实日期时，把初始 anchor 校准到服务端日期（避免客户端时钟偏差）
  useEffect(() => {
    if (!monthT1Date && !monthFromDate) return;
    if (initializedRef.current) return;
    initializedRef.current = true;
    setScope((prev) => {
      if (prev.mode === 'custom') return prev;
      return buildDefaultScope(prev.mode, latestDate, currentMonth, currentYear);
    });
  }, [currentMonth, currentYear, latestDate, monthFromDate, monthT1Date]);

  // 主页点「刷新」时清空远程区间缓存
  useEffect(() => {
    if (refreshTick > 0) {
      remoteCacheRef.current.clear();
    }
  }, [refreshTick]);

  const changeChannel = useCallback((next: RankChannel) => {
    setChannel(next);
    try {
      window.localStorage.setItem(STORAGE_CHANNEL_KEY, next);
    } catch {
      // ignore
    }
  }, []);

  const switchMode = useCallback(
    (mode: Exclude<RankMode, 'custom'>) => {
      setScope(buildDefaultScope(mode, latestDate, currentMonth, currentYear));
      try {
        window.localStorage.setItem(STORAGE_MODE_KEY, mode);
      } catch {
        // ignore
      }
    },
    [currentMonth, currentYear, latestDate],
  );

  // 计算当前 scope 对应的查询区间、标题和翻页边界
  const resolved = useMemo(() => {
    const prevDay = dayjs(latestDate).subtract(1, 'day').format('YYYY-MM-DD');
    const prevMonth = dayjs(`${currentMonth}-01`).subtract(1, 'month').format('YYYY-MM');
    const prevYear = String(Number(currentYear) - 1);
    const earliest = remoteState.data?.earliest_date || earliestRevenueDate;

    if (scope.mode === 'all') {
      const rangeText = earliest ? `${earliest.slice(2, 7).replace('-', '/')}~${latestDate.slice(5).replace('-', '/')}` : '全部历史';
      return {
        allTime: true,
        fromDate: earliest || latestDate,
        toDate: latestDate,
        label: '历史累计',
        subLabel: rangeText,
        canStepPrev: false,
        canStepNext: false,
        cacheKey: 'ALL',
      };
    }

    if (scope.mode === 'day') {
      const target = scope.anchor || latestDate;
      const d = dayjs(target);
      const short = target.slice(0, 4) === currentYear ? `${d.month() + 1}/${d.date()}` : d.format('YY/MM/DD');
      const label =
        target === latestDate ? `昨日 · ${short}` : target === prevDay ? `前日 · ${short}` : d.format('YYYY-MM-DD');
      return {
        allTime: false,
        fromDate: target,
        toDate: target,
        label,
        subLabel: target,
        canStepPrev: !earliest || target > earliest,
        canStepNext: target < latestDate,
        cacheKey: `${target}~${target}`,
      };
    }

    if (scope.mode === 'week') {
      const end = scope.anchor || latestDate;
      const start = dayjs(end).subtract(6, 'day').format('YYYY-MM-DD');
      const shortRange = formatShortRange(start, end, currentYear);
      const label = end === latestDate ? `近7天 · ${shortRange}` : shortRange;
      return {
        allTime: false,
        fromDate: start,
        toDate: end,
        label,
        subLabel: `${start} ~ ${end}`,
        canStepPrev: !earliest || start > earliest,
        canStepNext: end < latestDate,
        cacheKey: `${start}~${end}`,
      };
    }

    if (scope.mode === 'month') {
      const m = scope.anchor || currentMonth;
      const [y, mm] = m.split('-');
      const monthNum = Number(mm);
      const rawEnd = monthEndDate(m);
      const toDate = rawEnd > latestDate ? latestDate : rawEnd;
      const fromDate = `${m}-01`;
      let label: string;
      if (m === currentMonth) {
        label = `本月 · ${monthNum}月`;
      } else if (m === prevMonth) {
        label = `上月 · ${monthNum}月`;
      } else if (y === currentYear) {
        label = `${y}年${monthNum}月`;
      } else {
        label = `${y}年${monthNum}月`;
      }
      const earliestMonth = earliest ? earliest.slice(0, 7) : null;
      return {
        allTime: false,
        fromDate,
        toDate,
        label,
        subLabel: fromDate > toDate ? `${m} 暂无T-1` : `${fromDate} ~ ${toDate}`,
        canStepPrev: !earliestMonth || m > earliestMonth,
        canStepNext: m < currentMonth,
        cacheKey: `${fromDate}~${toDate}`,
      };
    }

    if (scope.mode === 'year') {
      const y = scope.anchor || currentYear;
      const fromDate = `${y}-01-01`;
      const rawEnd = `${y}-12-31`;
      const toDate = rawEnd > latestDate ? latestDate : rawEnd;
      const label =
        y === currentYear ? `本年 · ${y}年` : y === prevYear ? `去年 · ${y}年` : `${y}年`;
      const earliestYear = earliest ? earliest.slice(0, 4) : null;
      return {
        allTime: false,
        fromDate,
        toDate,
        label,
        subLabel: fromDate > toDate ? `${y} 暂无T-1` : `${fromDate} ~ ${toDate}`,
        canStepPrev: !earliestYear || y > earliestYear,
        canStepNext: y < currentYear,
        cacheKey: `${fromDate}~${toDate}`,
      };
    }

    // custom
    const fromDate = scope.anchor || latestDate;
    const rawTo = scope.customTo || latestDate;
    const toDate = rawTo > latestDate ? latestDate : rawTo;
    const shortRange = formatShortRange(fromDate, toDate, currentYear);
    return {
      allTime: false,
      fromDate,
      toDate,
      label: `自选 · ${shortRange}`,
      subLabel: `${fromDate} ~ ${toDate}`,
      canStepPrev: false,
      canStepNext: false,
      cacheKey: `${fromDate}~${toDate}`,
    };
  }, [currentMonth, currentYear, earliestRevenueDate, latestDate, remoteState.data?.earliest_date, scope]);

  const stepPeriod = useCallback(
    (delta: -1 | 1) => {
      setScope((prev) => {
        if (prev.mode === 'day') {
          const next = dayjs(prev.anchor || latestDate).add(delta, 'day').format('YYYY-MM-DD');
          return { mode: 'day', anchor: next > latestDate ? latestDate : next };
        }
        if (prev.mode === 'week') {
          const next = dayjs(prev.anchor || latestDate).add(delta * 7, 'day').format('YYYY-MM-DD');
          return { mode: 'week', anchor: next > latestDate ? latestDate : next };
        }
        if (prev.mode === 'month') {
          const next = dayjs(`${prev.anchor || currentMonth}-01`).add(delta, 'month').format('YYYY-MM');
          return { mode: 'month', anchor: next > currentMonth ? currentMonth : next };
        }
        if (prev.mode === 'year') {
          const nextNum = Number(prev.anchor || currentYear) + delta;
          const capped = Math.min(Number(currentYear), nextNum);
          return { mode: 'year', anchor: String(capped) };
        }
        return prev;
      });
    },
    [currentMonth, currentYear, latestDate],
  );

  // 先尝试用 home-dau 现有日/月趋势本地瞬时计算
  const localRows = useMemo(
    () =>
      tryComputeLocalRows({
        allTime: resolved.allTime,
        fromDate: resolved.fromDate,
        toDate: resolved.toDate,
        latestDate,
        currentMonth,
        dailyTrend,
        monthlyTrend,
        games,
      }),
    [currentMonth, dailyTrend, games, latestDate, monthlyTrend, resolved.allTime, resolved.fromDate, resolved.toDate],
  );

  // 本地未完整覆盖时，向后端轻量接口拉取真实历史汇总
  useEffect(() => {
    if (localRows !== null) return;
    const reqKey = resolved.cacheKey;
    const cached = remoteCacheRef.current.get(reqKey);
    if (cached) {
      setRemoteState({ key: reqKey, loading: false, error: null, data: cached });
      return;
    }

    let cancelled = false;
    setRemoteState((prev) => ({ ...prev, key: reqKey, loading: true, error: null }));

    const url = resolved.allTime
      ? '/api/realtime/home-revenue-rank?all=1'
      : `/api/realtime/home-revenue-rank?from=${encodeURIComponent(resolved.fromDate)}&to=${encodeURIComponent(resolved.toDate)}`;

    void fetchJson<RemoteRankResponse>(url)
      .then((res) => {
        if (cancelled) return;
        if (!res.ok) {
          throw new Error(res.error || '加载收入排行失败');
        }
        remoteCacheRef.current.set(reqKey, res);
        setRemoteState({ key: reqKey, loading: false, error: null, data: res });
      })
      .catch((err) => {
        if (cancelled) return;
        setRemoteState((prev) => ({
          ...prev,
          key: reqKey,
          loading: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [localRows, refreshTick, resolved.allTime, resolved.cacheKey, resolved.fromDate, resolved.toDate]);

  const effectiveTripleRows: RevenueTripleRow[] = useMemo(() => {
    if (localRows !== null) return localRows;
    if (remoteState.data?.rows && remoteState.key === resolved.cacheKey) {
      return remoteState.data.rows;
    }
    return remoteState.data?.rows || [];
  }, [localRows, remoteState.data, remoteState.key, resolved.cacheKey]);

  const ranked = useMemo(() => {
    const pickValue = (row: RevenueTripleRow) =>
      channel === 'wechat' ? row.wechat_cny : channel === 'douyin' ? row.douyin_cny : row.total_cny;

    const rows = effectiveTripleRows.map((row) => ({
      game_key: row.game_key,
      display_name: row.display_name,
      value: pickValue(row),
      total_cny: row.total_cny,
      wechat_cny: row.wechat_cny,
      douyin_cny: row.douyin_cny,
    }));

    rows.sort(
      (a, b) =>
        b.value - a.value ||
        b.total_cny - a.total_cny ||
        a.display_name.localeCompare(b.display_name, 'zh-CN'),
    );

    const maxValue = Math.max(0, ...rows.map((r) => r.value));
    const total = roundMoney(rows.reduce((sum, r) => sum + r.value, 0));
    return { rows, maxValue, total };
  }, [channel, effectiveTripleRows]);

  const isFetching = localRows === null && remoteState.loading;

  // 快捷预设列表
  const quickPresets = useMemo(() => {
    const prevDay = dayjs(latestDate).subtract(1, 'day').format('YYYY-MM-DD');
    const last30From = dayjs(latestDate).subtract(29, 'day').format('YYYY-MM-DD');
    const prevMonth = dayjs(`${currentMonth}-01`).subtract(1, 'month').format('YYYY-MM');
    const qStartMonth = Math.floor((Number(currentMonth.slice(5, 7)) - 1) / 3) * 3 + 1;
    const quarterFrom = `${currentYear}-${String(qStartMonth).padStart(2, '0')}-01`;
    const prevYear = String(Number(currentYear) - 1);

    return [
      {
        id: 'yesterday',
        label: '昨日',
        active: scope.mode === 'day' && scope.anchor === latestDate,
        apply: () => setScope({ mode: 'day', anchor: latestDate }),
      },
      {
        id: 'before_yesterday',
        label: '前日',
        active: scope.mode === 'day' && scope.anchor === prevDay,
        apply: () => setScope({ mode: 'day', anchor: prevDay }),
      },
      {
        id: 'last_7d',
        label: '近7天',
        active: scope.mode === 'week' && scope.anchor === latestDate,
        apply: () => setScope({ mode: 'week', anchor: latestDate }),
      },
      {
        id: 'last_30d',
        label: '近30天',
        active: scope.mode === 'custom' && scope.anchor === last30From && scope.customTo === latestDate,
        apply: () => setScope({ mode: 'custom', anchor: last30From, customTo: latestDate }),
      },
      {
        id: 'this_month',
        label: '本月',
        active: scope.mode === 'month' && scope.anchor === currentMonth,
        apply: () => setScope({ mode: 'month', anchor: currentMonth }),
      },
      {
        id: 'last_month',
        label: '上月',
        active: scope.mode === 'month' && scope.anchor === prevMonth,
        apply: () => setScope({ mode: 'month', anchor: prevMonth }),
      },
      {
        id: 'this_quarter',
        label: '本季度',
        active: scope.mode === 'custom' && scope.anchor === quarterFrom && scope.customTo === latestDate,
        apply: () => setScope({ mode: 'custom', anchor: quarterFrom, customTo: latestDate }),
      },
      {
        id: 'this_year',
        label: '本年',
        active: scope.mode === 'year' && scope.anchor === currentYear,
        apply: () => setScope({ mode: 'year', anchor: currentYear }),
      },
      {
        id: 'last_year',
        label: '去年',
        active: scope.mode === 'year' && scope.anchor === prevYear,
        apply: () => setScope({ mode: 'year', anchor: prevYear }),
      },
      {
        id: 'all_time',
        label: '历史累计',
        active: scope.mode === 'all',
        apply: () => setScope({ mode: 'all', anchor: '' }),
      },
    ];
  }, [currentMonth, currentYear, latestDate, scope]);

  const pickerValue = useMemo<[Dayjs, Dayjs] | null>(() => {
    if (!resolved.fromDate || !resolved.toDate || resolved.fromDate > resolved.toDate) return null;
    return [dayjs(resolved.fromDate), dayjs(resolved.toDate)];
  }, [resolved.fromDate, resolved.toDate]);

  const totalLabel =
    channel === 'wechat' ? '微信合计' : channel === 'douyin' ? '抖音合计' : '合计';

  const popoverContent = (
    <div className="home-rank-popover">
      <div className="home-rank-popover-title">快捷周期</div>
      <div className="home-rank-preset-grid">
        {quickPresets.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`home-rank-preset-btn${preset.active ? ' is-active' : ''}`}
            onClick={() => {
              preset.apply();
              setPickerOpen(false);
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>
      <div className="home-rank-popover-divider" />
      <div className="home-rank-popover-title">自定义起止日期（T-1口径）</div>
      <RangePicker
        size="small"
        allowClear={false}
        value={pickerValue}
        className="home-rank-range-picker"
        disabledDate={(current) => Boolean(current && current.format('YYYY-MM-DD') > latestDate)}
        onChange={(dates) => {
          if (!dates || !dates[0] || !dates[1]) return;
          const nextFrom = dates[0].format('YYYY-MM-DD');
          const nextTo = dates[1].format('YYYY-MM-DD');
          setScope({ mode: 'custom', anchor: nextFrom, customTo: nextTo });
          setPickerOpen(false);
        }}
      />
    </div>
  );

  return (
    <aside
      className={`home-rank-panel home-rank-channel-${channel}`}
      aria-label={`收入排行 ${resolved.label}`}
    >
      <div className="home-rank-head">
        <span className="home-rank-title">收入排行</span>
        <div className="home-rank-channels" role="group" aria-label="收入渠道">
          {CHANNEL_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`home-rank-ch-btn is-${tab.key}${channel === tab.key ? ' is-active' : ''}`}
              title={tab.title}
              onClick={() => changeChannel(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="home-rank-modes" role="tablist" aria-label="排行周期">
        {MODE_TABS.map((tab) => {
          const active = scope.mode === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              className={`home-rank-mode-btn${active ? ' is-active' : ''}`}
              onClick={() => switchMode(tab.key)}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div className="home-rank-nav">
        <button
          type="button"
          className="home-rank-step-btn"
          disabled={!resolved.canStepPrev}
          title="上一个周期"
          aria-label="上一个周期"
          onClick={() => stepPeriod(-1)}
        >
          <LeftOutlined />
        </button>

        <Popover
          trigger="click"
          placement="bottomRight"
          open={pickerOpen}
          onOpenChange={setPickerOpen}
          content={popoverContent}
        >
          <button
            type="button"
            className={`home-rank-period-btn${scope.mode === 'custom' ? ' is-custom' : ''}`}
            title={`统计区间：${resolved.subLabel}（点击切换快捷周期或自选日期）`}
          >
            <CalendarOutlined className="home-rank-period-icon" />
            <span className="home-rank-period-text mono">{resolved.label}</span>
          </button>
        </Popover>

        <button
          type="button"
          className="home-rank-step-btn"
          disabled={!resolved.canStepNext}
          title="下一个周期"
          aria-label="下一个周期"
          onClick={() => stepPeriod(1)}
        >
          <RightOutlined />
        </button>
      </div>

      <div className="home-rank-total">
        <span>{totalLabel}</span>
        <span className="mono">{isFetching ? '加载中…' : `¥${formatYuan(ranked.total)}`}</span>
      </div>

      {remoteState.error && localRows === null ? (
        <div className="home-rank-empty">{remoteState.error}</div>
      ) : (
        <div className={`home-rank-list${isFetching ? ' is-loading' : ''}`}>
          {ranked.rows.length === 0 ? (
            <div className="home-rank-empty">暂无收入</div>
          ) : (
            ranked.rows.map((row, index) => {
              const pct = ranked.maxValue > 0 ? Math.round((row.value / ranked.maxValue) * 100) : 0;
              const sharePct = ranked.total > 0 ? (row.value / ranked.total) * 100 : 0;
              const place = index + 1;
              const activeLabel =
                channel === 'wechat' ? '微信' : channel === 'douyin' ? '抖音' : '合计';
              const tooltipContent = (
                <div className="home-rank-tip">
                  <div className="home-rank-tip-head">
                    <span>{row.display_name}</span>
                    <span className="mono">{resolved.subLabel}</span>
                  </div>
                  <div className="home-rank-tip-line">
                    <span>{activeLabel}</span>
                    <span className="mono">
                      ¥{formatYuan(row.value)}
                      {ranked.total > 0 ? `（${sharePct.toFixed(1)}%）` : ''}
                    </span>
                  </div>
                  <div className="home-rank-tip-line">
                    <span>微信 / 抖音</span>
                    <span className="mono">
                      ¥{formatYuan(row.wechat_cny)} / ¥{formatYuan(row.douyin_cny)}
                    </span>
                  </div>
                </div>
              );

              return (
                <Tooltip
                  key={row.game_key}
                  placement="left"
                  mouseEnterDelay={0.25}
                  title={tooltipContent}
                >
                  <button
                    type="button"
                    className={`home-rank-row${row.value > 0 ? ' has-revenue' : ' is-zero'}${
                      place <= 3 && row.value > 0 ? ` is-top-${place}` : ''
                    }`}
                    style={{ ['--rank-pct' as string]: `${pct}%` }}
                    onClick={() => onSelectGame(row.game_key)}
                  >
                    <span className="home-rank-place mono">{place}</span>
                    <GameIcon gameKey={row.game_key} name={row.display_name} className="home-rank-icon" />
                    <span className="home-rank-name">{row.display_name}</span>
                    <span className="home-rank-value mono">{formatYuan(row.value)}</span>
                  </button>
                </Tooltip>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}
