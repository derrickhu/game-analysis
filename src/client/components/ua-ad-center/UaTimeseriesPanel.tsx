import { useMemo, useState } from 'react';
import { Button, Card, Empty, Segmented, Space, Tag, Tooltip, Typography } from 'antd';
import { ClockCircleOutlined, LineChartOutlined, ReloadOutlined } from '@ant-design/icons';
import type { EChartsOption } from 'echarts';

import type {
  UaDailyGameSeries,
  UaDailySeriesPoint,
  UaLiveGamePulseItem,
  UaLiveHourlyPoint,
  UaLivePulseSnapshot,
} from '../../../shared/ua-ad-center';
import { useAppearance } from '../../context/AppearanceContext';
import { AnalyticsChart } from '../AnalyticsChart';
import { GameIcon } from '../GameIcon';
import { fmtCny, fmtPct } from './format';
import type { UaPlatformFilter } from './useUaAdCenter';

const { Text } = Typography;

type Granularity = 'hourly' | 'daily';
type CompareMode = 'by_game_stack' | 'by_game_line' | 'by_platform';
type HourlyMetricKey = 'spend' | 'impressions' | 'clicks' | 'conversions' | 'ctr';
type DailyMetricKey = 'spend' | 'new_users' | 'cpi' | 'roas' | 'impressions';

const GAME_SERIES_PALETTE = [
  '#38bdf8',
  '#10b981',
  '#a78bfa',
  '#f59e0b',
  '#fb7185',
  '#2dd4bf',
  '#60a5fa',
  '#f97316',
  '#84cc16',
  '#e879f9',
];

const WECHAT_COLOR = '#10b981';
const DOUYIN_COLOR = '#38bdf8';

interface Props {
  windowDays: number;
  livePulse?: UaLivePulseSnapshot;
  dailySeries: UaDailySeriesPoint[];
  dailyByPlatform?: { wechat: UaDailySeriesPoint[]; douyin: UaDailySeriesPoint[] };
  dailyByGame?: UaDailyGameSeries[];
  filterGame: string;
  filterPlatform: UaPlatformFilter;
  loading?: boolean;
  onSelectGameFilter: (gameKey: string) => void;
  onRefresh?: () => void;
}

function fmtShortDate(dateKey: string): string {
  if (!dateKey || dateKey.length < 10) return dateKey;
  return dateKey.slice(5);
}

function fmtCompactInt(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100_000) return `${(n / 10_000).toFixed(1)}万`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)}万`;
  return Math.round(n).toLocaleString();
}

function fmtCpiValue(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(v < 0.1 ? 3 : 2)}`;
}

function getGameHourlyPoints(g: UaLiveGamePulseItem, platform: UaPlatformFilter): UaLiveHourlyPoint[] {
  if (platform === 'wechat') return g.wechat?.hourly_series || [];
  if (platform === 'douyin') return g.douyin?.hourly_series || [];
  return g.hourly_series || [];
}

function getGameDailyPoints(g: UaDailyGameSeries, platform: UaPlatformFilter): UaDailySeriesPoint[] {
  if (platform === 'wechat') return g.by_platform?.wechat || [];
  if (platform === 'douyin') return g.by_platform?.douyin || [];
  return g.series || [];
}

function pickHourlyMetricValue(p: UaLiveHourlyPoint | undefined, metric: HourlyMetricKey): number | null {
  if (!p) return 0;
  if (metric === 'spend') return Number(p.spend_cny || 0);
  if (metric === 'impressions') return Number(p.impressions || 0);
  if (metric === 'clicks') return Number(p.clicks || 0);
  if (metric === 'conversions') return Number(p.conversions || 0);
  return p.impressions > 0 && p.ctr !== null ? Math.round(p.ctr * 10000) / 100 : null;
}

function pickDailyMetricValue(p: UaDailySeriesPoint | undefined, metric: DailyMetricKey): number | null {
  if (!p) return 0;
  if (metric === 'spend') return Number(p.spend_cny || 0);
  if (metric === 'new_users') return Number(p.attributed_new_users || 0);
  if (metric === 'impressions') return Number(p.impressions || 0);
  if (metric === 'cpi') return p.cpi_cny;
  return p.d7_roas !== null ? Math.round(p.d7_roas * 1000) / 10 : p.d1_roas !== null ? Math.round(p.d1_roas * 1000) / 10 : null;
}

function MiniSparkBars({ values, color }: { values: number[]; color: string }) {
  const safe = values.length > 0 ? values : [0];
  const max = Math.max(...safe, 0.0001);
  const hasAny = safe.some((v) => v > 0);
  const w = 128;
  const h = 30;
  const gap = 1.5;
  const barW = Math.max(2, (w - gap * (safe.length - 1)) / safe.length);

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block', flexShrink: 0 }}>
      <line x1={0} y1={h - 0.5} x2={w} y2={h - 0.5} stroke="rgba(148,163,184,0.18)" strokeWidth={1} />
      {safe.map((v, i) => {
        const bh = hasAny && v > 0 ? Math.max(3, Math.round((v / max) * (h - 4))) : 1.5;
        const x = i * (barW + gap);
        const y = h - bh;
        return (
          <rect
            key={i}
            x={x}
            y={y}
            width={barW}
            height={bh}
            rx={1}
            fill={hasAny && v > 0 ? color : 'rgba(148,163,184,0.22)'}
            fillOpacity={hasAny && v > 0 ? 0.88 : 0.45}
          />
        );
      })}
    </svg>
  );
}

export function UaTimeseriesPanel({
  windowDays,
  livePulse,
  dailySeries,
  dailyByPlatform,
  dailyByGame,
  filterGame,
  filterPlatform,
  loading,
  onSelectGameFilter,
  onRefresh,
}: Props) {
  const { palette } = useAppearance();
  const isDark = palette.isDark;
  const surfaceBg = isDark ? 'rgba(15, 23, 42, 0.52)' : 'rgba(248, 250, 252, 0.92)';
  const cardBg = isDark ? 'rgba(15, 23, 42, 0.48)' : 'rgba(255, 255, 255, 0.92)';
  const cardFocusedBg = isDark ? 'rgba(56, 189, 248, 0.12)' : 'rgba(14, 165, 233, 0.08)';
  const borderHairline = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(15, 23, 42, 0.10)';
  const strongInk = isDark ? '#f8fafc' : '#0f172a';
  const bodyInk = isDark ? '#cbd5e1' : '#334155';
  const mutedInk = isDark ? '#94a3b8' : '#64748b';
  const positiveInk = isDark ? '#34d399' : '#059669';
  const markerInk = isDark ? 'rgba(248, 250, 252, 0.72)' : 'rgba(15, 23, 42, 0.65)';

  const [granularity, setGranularity] = useState<Granularity>('hourly');
  const [compareMode, setCompareMode] = useState<CompareMode>('by_game_stack');
  const [hourlyMetric, setHourlyMetric] = useState<HourlyMetricKey>('spend');
  const [dailyMetric, setDailyMetric] = useState<DailyMetricKey>('spend');

  const allLiveGames = useMemo(() => livePulse?.by_game || [], [livePulse?.by_game]);
  const allDailyGames = useMemo(() => dailyByGame || [], [dailyByGame]);

  // 给每款游戏分配稳定颜色（主图、图例、底部多游小轨道卡片颜色完全一致）
  const gameColorMap = useMemo(() => {
    const keys: string[] = [];
    for (const g of allLiveGames) {
      if (!keys.includes(g.game_key)) keys.push(g.game_key);
    }
    for (const g of allDailyGames) {
      if (!keys.includes(g.game_key)) keys.push(g.game_key);
    }
    const map = new Map<string, string>();
    keys.forEach((k, idx) => {
      map.set(k, GAME_SERIES_PALETTE[idx % GAME_SERIES_PALETTE.length]);
    });
    return map;
  }, [allLiveGames, allDailyGames]);

  // 聚焦单游或双端过滤后的有效游戏集合
  const scopedLiveGames = useMemo(() => {
    const list = filterGame !== 'all' ? allLiveGames.filter((g) => g.game_key === filterGame) : allLiveGames;
    return list;
  }, [allLiveGames, filterGame]);

  const scopedDailyGames = useMemo(() => {
    const list = filterGame !== 'all' ? allDailyGames.filter((g) => g.game_key === filterGame) : allDailyGames;
    return list;
  }, [allDailyGames, filterGame]);

  // 今日实时汇总（响应 filterGame + filterPlatform 联动）
  const todayStats = useMemo(() => {
    if (!livePulse) {
      return {
        spend: 0,
        budget: 0,
        burnPct: null as number | null,
        impressions: 0,
        clicks: 0,
        ctr: null as number | null,
        conversions: 0,
        newUsers: 0,
        cpi: null as number | null,
        estRev: 0,
        estD0Roas: null as number | null,
      };
    }
    if (filterGame === 'all' && filterPlatform === 'all') {
      return {
        spend: livePulse.today_spend_cny,
        budget: livePulse.today_daily_budget_cny,
        burnPct: livePulse.today_budget_burn_pct,
        impressions: livePulse.today_impressions,
        clicks: livePulse.today_clicks,
        ctr: livePulse.today_ctr,
        conversions: livePulse.today_platform_conversions,
        newUsers: livePulse.today_attributed_new_users,
        cpi: livePulse.today_cpi_cny,
        estRev: livePulse.today_est_d0_ad_rev_cny,
        estD0Roas: livePulse.today_est_d0_roas,
      };
    }
    if (filterGame === 'all' && filterPlatform !== 'all') {
      const slice = livePulse.by_platform?.[filterPlatform];
      if (slice) {
        return {
          spend: slice.today_spend_cny,
          budget: slice.today_daily_budget_cny,
          burnPct: slice.today_budget_burn_pct,
          impressions: slice.today_impressions,
          clicks: slice.today_clicks,
          ctr: slice.today_ctr,
          conversions: slice.today_platform_conversions,
          newUsers: slice.today_attributed_new_users,
          cpi: slice.today_cpi_cny,
          estRev: slice.today_est_d0_ad_rev_cny,
          estD0Roas: slice.today_est_d0_roas,
        };
      }
    }
    let spend = 0;
    let budget = 0;
    let impressions = 0;
    let clicks = 0;
    let conversions = 0;
    let newUsers = 0;
    let estRev = 0;
    for (const g of scopedLiveGames) {
      if (filterPlatform === 'wechat') {
        spend += g.wechat.today_spend_cny;
        budget += g.wechat.active_count > 0 ? g.wechat.daily_budget_cny : 0;
        impressions += g.wechat.today_impressions;
        clicks += g.wechat.today_clicks;
        conversions += (g.wechat.hourly_series || []).reduce((s, h) => s + (h.conversions || 0), 0);
        newUsers += g.wechat.today_new_users;
        estRev += g.wechat.est_d0_ad_rev_cny;
      } else if (filterPlatform === 'douyin') {
        spend += g.douyin.today_spend_cny;
        budget += g.douyin.active_count > 0 ? g.douyin.daily_budget_cny : 0;
        impressions += g.douyin.today_impressions;
        clicks += g.douyin.today_clicks;
        conversions += (g.douyin.hourly_series || []).reduce((s, h) => s + (h.conversions || 0), 0);
        newUsers += g.douyin.today_new_users;
        estRev += g.douyin.est_d0_ad_rev_cny;
      } else {
        spend += g.today_spend_cny;
        budget += g.today_daily_budget_cny;
        impressions += g.today_impressions;
        clicks += g.today_clicks;
        conversions += (g.hourly_series || []).reduce((s, h) => s + (h.conversions || 0), 0);
        newUsers += g.today_new_users;
        estRev += g.today_est_d0_ad_rev_cny;
      }
    }
    spend = Math.round(spend * 100) / 100;
    estRev = Math.round(estRev * 100) / 100;
    return {
      spend,
      budget,
      burnPct: budget > 0 ? spend / budget : null,
      impressions,
      clicks,
      ctr: impressions > 0 ? clicks / impressions : null,
      conversions,
      newUsers,
      cpi: spend > 0 && newUsers > 0 ? spend / newUsers : null,
      estRev,
      estD0Roas: spend > 0 && estRev > 0 ? estRev / spend : null,
    };
  }, [livePulse, filterGame, filterPlatform, scopedLiveGames]);

  // 有效小时窗口（00时 ~ 当前小时 CST，避免右侧出现大片未来空白）
  const activeHours = useMemo(() => {
    const raw = livePulse?.hourly_series || [];
    if (raw.length === 0) return [];
    const curHr = Math.min(23, Math.max(0, Number(livePulse?.current_hour_cst ?? 23)));
    const maxDataHr = raw.reduce(
      (acc, h) => (h.spend_cny > 0 || h.impressions > 0 || h.clicks > 0 ? Math.max(acc, h.hour) : acc),
      0,
    );
    const endHr = Math.max(curHr, maxDataHr);
    return raw.filter((h) => h.hour <= endHr);
  }, [livePulse]);

  // 预算消耗节奏判定（纯事实对比：当前消耗占比 vs 当日已过去时间占比）
  const pacingInfo = useMemo(() => {
    const curHr = Math.min(23, Math.max(0, Number(livePulse?.current_hour_cst ?? 12)));
    const dayElapsedPct = Math.min(100, Math.round(((curHr + 1) / 24) * 100));
    if (todayStats.budget <= 0) {
      return { dayElapsedPct, burnPctNum: 0, label: '未设在投日预算', color: 'default' as const };
    }
    const burnPctNum = Math.min(100, Math.round((todayStats.spend / todayStats.budget) * 100));
    if (todayStats.spend <= 0) {
      return { dayElapsedPct, burnPctNum: 0, label: '今日暂未起量', color: 'default' as const };
    }
    const ratio = burnPctNum / Math.max(1, dayElapsedPct);
    if (ratio >= 1.35) return { dayElapsedPct, burnPctNum, label: '消耗偏快', color: 'warning' as const };
    if (ratio <= 0.45 && curHr >= 9) return { dayElapsedPct, burnPctNum, label: '跑量偏慢', color: 'processing' as const };
    return { dayElapsedPct, burnPctNum, label: '节奏平稳', color: 'success' as const };
  }, [livePulse?.current_hour_cst, todayStats.budget, todayStats.spend]);

  // 若单游聚焦且用户选的是「多游堆叠/折线」，自动以「微/抖双端」展示更有信息量（或双端过滤时直接展示该端曲线）
  const effectiveCompareMode: CompareMode =
    filterGame !== 'all' && filterPlatform === 'all' && compareMode === 'by_game_stack'
      ? 'by_platform'
      : compareMode;

  // 构建主时序图 ECharts 配置
  const chartOption = useMemo<EChartsOption | null>(() => {
    // ── 分支 A：今日分时（00时 ~ 当前时 CST）─────────────────────────────────
    if (granularity === 'hourly') {
      if (activeHours.length === 0) return null;
      const labels = activeHours.map((h) => h.label);
      const hourSet = activeHours.map((h) => h.hour);

      const isRateMetric = hourlyMetric === 'ctr';
      const yName =
        hourlyMetric === 'spend'
          ? '消耗 (¥)'
          : hourlyMetric === 'impressions'
            ? '曝光'
            : hourlyMetric === 'clicks'
              ? '点击'
              : hourlyMetric === 'conversions'
                ? '平台转化'
                : 'CTR (%)';

      // 计算当前作用域内每小时合计，用于右侧副轴 CTR 或累计消耗参照线
      const scopedHourlyTotals = hourSet.map((hr) => {
        let spend = 0;
        let imp = 0;
        let clk = 0;
        let conv = 0;
        for (const g of scopedLiveGames) {
          const pts = getGameHourlyPoints(g, filterPlatform);
          const p = pts.find((x) => x.hour === hr);
          if (!p) continue;
          spend += p.spend_cny;
          imp += p.impressions;
          clk += p.clicks;
          conv += p.conversions;
        }
        return {
          spend: Math.round(spend * 100) / 100,
          imp,
          clk,
          conv,
          ctrPct: imp > 0 ? Math.round((clk / imp) * 10000) / 100 : null,
        };
      });

      let runningSpend = 0;
      const cumulativeSpend = scopedHourlyTotals.map((t) => {
        runningSpend = Math.round((runningSpend + t.spend) * 100) / 100;
        return runningSpend;
      });

      const series: EChartsOption['series'] = [];

      if (effectiveCompareMode === 'by_platform') {
        const wxData = hourSet.map((hr) => {
          if (filterGame === 'all' && livePulse?.by_platform?.wechat) {
            const p = livePulse.by_platform.wechat.hourly_series.find((x) => x.hour === hr);
            return pickHourlyMetricValue(p, hourlyMetric);
          }
          const g = scopedLiveGames[0];
          const p = g?.wechat?.hourly_series?.find((x) => x.hour === hr);
          return pickHourlyMetricValue(p, hourlyMetric);
        });
        const dyData = hourSet.map((hr) => {
          if (filterGame === 'all' && livePulse?.by_platform?.douyin) {
            const p = livePulse.by_platform.douyin.hourly_series.find((x) => x.hour === hr);
            return pickHourlyMetricValue(p, hourlyMetric);
          }
          const g = scopedLiveGames[0];
          const p = g?.douyin?.hourly_series?.find((x) => x.hour === hr);
          return pickHourlyMetricValue(p, hourlyMetric);
        });

        if (filterPlatform !== 'douyin') {
          series.push({
            name: '微信·腾讯广告',
            type: isRateMetric ? 'line' : 'bar',
            stack: isRateMetric ? undefined : 'plat',
            barMaxWidth: 24,
            smooth: isRateMetric,
            connectNulls: true,
            itemStyle: { color: WECHAT_COLOR, borderRadius: isRateMetric ? 0 : [3, 3, 0, 0] },
            data: wxData,
          });
        }
        if (filterPlatform !== 'wechat') {
          series.push({
            name: '抖音·巨量引擎',
            type: isRateMetric ? 'line' : 'bar',
            stack: isRateMetric ? undefined : 'plat',
            barMaxWidth: 24,
            smooth: isRateMetric,
            connectNulls: true,
            itemStyle: { color: DOUYIN_COLOR, borderRadius: isRateMetric ? 0 : [3, 3, 0, 0] },
            data: dyData,
          });
        }
      } else {
        const useLine = isRateMetric || effectiveCompareMode === 'by_game_line';
        const visibleGames = scopedLiveGames.slice(0, 10);
        for (const g of visibleGames) {
          const pts = getGameHourlyPoints(g, filterPlatform);
          const color = gameColorMap.get(g.game_key) || '#38bdf8';
          const data = hourSet.map((hr) => {
            const p = pts.find((x) => x.hour === hr);
            return pickHourlyMetricValue(p, hourlyMetric);
          });
          series.push({
            name: g.display_name,
            type: useLine ? 'line' : 'bar',
            stack: useLine ? undefined : 'games',
            barMaxWidth: 24,
            smooth: useLine,
            connectNulls: true,
            symbolSize: useLine ? 6 : 4,
            itemStyle: { color, borderRadius: useLine ? 0 : [3, 3, 0, 0] },
            lineStyle: useLine ? { width: 2.2, color } : undefined,
            data,
          });
        }
      }

      // 右侧副轴：消耗图叠「累计消耗」，曝光/点击/转化图叠「综合 CTR %」
      const showRightAxis = !isRateMetric && effectiveCompareMode !== 'by_game_line';
      if (showRightAxis) {
        if (hourlyMetric === 'spend') {
          series.push({
            name: '今日累计消耗',
            type: 'line',
            yAxisIndex: 1,
            smooth: true,
            symbolSize: 5,
            itemStyle: { color: '#f59e0b' },
            lineStyle: { width: 2, type: 'dashed', color: '#f59e0b' },
            data: cumulativeSpend,
          });
        } else {
          series.push({
            name: '综合 CTR',
            type: 'line',
            yAxisIndex: 1,
            smooth: true,
            connectNulls: true,
            symbolSize: 5,
            itemStyle: { color: '#f59e0b' },
            lineStyle: { width: 2, color: '#f59e0b' },
            data: scopedHourlyTotals.map((t) => t.ctrPct),
          });
        }
      }

      return {
        tooltip: {
          trigger: 'axis',
          axisPointer: { type: isRateMetric ? 'line' : 'shadow' },
          formatter: (raw: unknown) => {
            const list = Array.isArray(raw) ? raw : [raw];
            if (list.length === 0) return '';
            const first = list[0] as { axisValueLabel?: string; dataIndex?: number };
            const idx = Number(first.dataIndex ?? 0);
            const tot = scopedHourlyTotals[idx];
            const lines: string[] = [
              `<div style="font-weight:700;margin-bottom:6px;">${livePulse?.date_key || ''} ${first.axisValueLabel || ''}</div>`,
            ];
            for (const item of list as Array<{ seriesName?: string; marker?: string; value?: number | null }>) {
              const v = item.value;
              if (v === null || v === undefined) continue;
              const isOverlay = item.seriesName === '今日累计消耗' || item.seriesName === '综合 CTR';
              if (!isOverlay && list.length > 3 && Number(v) === 0) continue;
              const formatted =
                item.seriesName === '今日累计消耗' || hourlyMetric === 'spend'
                  ? `¥${Number(v).toFixed(2)}`
                  : item.seriesName === '综合 CTR' || hourlyMetric === 'ctr'
                    ? `${Number(v).toFixed(2)}%`
                    : Math.round(Number(v)).toLocaleString();
              lines.push(
                `<div style="display:flex;justify-content:space-between;gap:14px;font-variant-numeric:tabular-nums;"><span>${item.marker || ''}${item.seriesName}</span><b>${formatted}</b></div>`,
              );
            }
            if (tot) {
              lines.push(
                `<div style="margin-top:6px;padding-top:5px;border-top:1px solid rgba(148,163,184,0.22);font-size:11px;color:#94a3b8;font-variant-numeric:tabular-nums;">该时段合计：耗 ¥${tot.spend.toFixed(2)} · ${tot.imp.toLocaleString()}曝 · ${tot.clk}点 · ${tot.conv}转${tot.ctrPct !== null ? ` · CTR ${tot.ctrPct.toFixed(2)}%` : ''}</div>`,
              );
            }
            return lines.join('');
          },
        },
        legend: { top: 0, type: 'scroll' },
        grid: { left: 52, right: showRightAxis ? 56 : 20, top: 34, bottom: 26 },
        xAxis: { type: 'category', data: labels },
        yAxis: showRightAxis
          ? [
              {
                type: 'value',
                name: yName,
                axisLabel: {
                  formatter: (v: number) => (hourlyMetric === 'spend' ? `¥${v}` : fmtCompactInt(v)),
                },
              },
              {
                type: 'value',
                name: hourlyMetric === 'spend' ? '累计 (¥)' : 'CTR (%)',
                splitLine: { show: false },
                axisLabel: {
                  formatter: (v: number) => (hourlyMetric === 'spend' ? `¥${v}` : `${v}%`),
                },
              },
            ]
          : [
              {
                type: 'value',
                name: yName,
                axisLabel: {
                  formatter: (v: number) =>
                    hourlyMetric === 'spend' ? `¥${v}` : hourlyMetric === 'ctr' ? `${v}%` : fmtCompactInt(v),
                },
              },
            ],
        series,
      };
    }

    // ── 分支 B：近 N 天日趋势（多游戏 × 双端）────────────────────────────────
    if (dailySeries.length === 0) return null;
    const dates = dailySeries.map((d) => d.date);
    const labels = dates.map(fmtShortDate);
    const isLineOnlyMetric = dailyMetric === 'cpi' || dailyMetric === 'roas';
    const yName =
      dailyMetric === 'spend'
        ? '日消耗 (¥)'
        : dailyMetric === 'new_users'
          ? '归因新增 (人)'
          : dailyMetric === 'impressions'
            ? '日曝光'
            : dailyMetric === 'cpi'
              ? 'CPI (¥)'
              : 'ROAS (%)';

    // 当前筛选口径下的每日总计，供副轴 CPI / CTR 与 Tooltip 展示
    const scopedDailyTotals = dates.map((date, idx) => {
      if (scopedDailyGames.length > 0) {
        let spend = 0;
        let cash = 0;
        let inc = 0;
        let imp = 0;
        let clk = 0;
        let newU = 0;
        let d1Rev = 0;
        let d7Rev = 0;
        for (const g of scopedDailyGames) {
          const p = getGameDailyPoints(g, filterPlatform)[idx];
          if (!p) continue;
          spend += p.spend_cny;
          cash += p.cash_spend_cny;
          inc += p.incentive_spend_cny;
          imp += p.impressions;
          clk += p.clicks;
          newU += p.attributed_new_users;
          d1Rev += p.d1_revenue_cny;
          d7Rev += p.d7_revenue_cny;
        }
        spend = Math.round(spend * 100) / 100;
        return {
          date,
          spend,
          cash: Math.round(cash * 100) / 100,
          inc: Math.round(inc * 100) / 100,
          imp,
          clk,
          newU,
          cpi: spend > 0 && newU > 0 ? Math.round((spend / newU) * 100) / 100 : null,
          ctrPct: imp > 0 ? Math.round((clk / imp) * 10000) / 100 : null,
          d1RoasPct: spend > 0 && d1Rev > 0 ? Math.round((d1Rev / spend) * 1000) / 10 : null,
          d7RoasPct: spend > 0 && d7Rev > 0 ? Math.round((d7Rev / spend) * 1000) / 10 : null,
        };
      }
      const p = dailySeries[idx];
      const spend = Number(p?.spend_cny ?? (p?.cash_spend_cny || 0) + (p?.incentive_spend_cny || 0));
      const newU = Number(p?.attributed_new_users || 0);
      const imp = Number(p?.impressions || 0);
      const clk = Number(p?.clicks || 0);
      return {
        date,
        spend,
        cash: Number(p?.cash_spend_cny || 0),
        inc: Number(p?.incentive_spend_cny || 0),
        imp,
        clk,
        newU,
        cpi: spend > 0 && newU > 0 ? Math.round((spend / newU) * 100) / 100 : null,
        ctrPct: imp > 0 ? Math.round((clk / imp) * 10000) / 100 : null,
        d1RoasPct: spend > 0 && p?.d1_revenue_cny ? Math.round((p.d1_revenue_cny / spend) * 1000) / 10 : null,
        d7RoasPct: spend > 0 && p?.d7_revenue_cny ? Math.round((p.d7_revenue_cny / spend) * 1000) / 10 : null,
      };
    });

    const series: EChartsOption['series'] = [];

    if (effectiveCompareMode === 'by_platform') {
      const wxPts =
        filterGame === 'all' && dailyByPlatform?.wechat
          ? dailyByPlatform.wechat
          : scopedDailyGames[0]?.by_platform?.wechat || [];
      const dyPts =
        filterGame === 'all' && dailyByPlatform?.douyin
          ? dailyByPlatform.douyin
          : scopedDailyGames[0]?.by_platform?.douyin || [];

      if (filterPlatform !== 'douyin') {
        series.push({
          name: '微信·腾讯广告',
          type: isLineOnlyMetric ? 'line' : 'bar',
          stack: isLineOnlyMetric ? undefined : 'plat',
          barMaxWidth: 26,
          smooth: isLineOnlyMetric,
          connectNulls: true,
          itemStyle: { color: WECHAT_COLOR, borderRadius: isLineOnlyMetric ? 0 : [3, 3, 0, 0] },
          data: dates.map((_, idx) => pickDailyMetricValue(wxPts[idx], dailyMetric)),
        });
      }
      if (filterPlatform !== 'wechat') {
        series.push({
          name: '抖音·巨量引擎',
          type: isLineOnlyMetric ? 'line' : 'bar',
          stack: isLineOnlyMetric ? undefined : 'plat',
          barMaxWidth: 26,
          smooth: isLineOnlyMetric,
          connectNulls: true,
          itemStyle: { color: DOUYIN_COLOR, borderRadius: isLineOnlyMetric ? 0 : [3, 3, 0, 0] },
          data: dates.map((_, idx) => pickDailyMetricValue(dyPts[idx], dailyMetric)),
        });
      }
    } else if (scopedDailyGames.length > 0) {
      const useLine = isLineOnlyMetric || effectiveCompareMode === 'by_game_line';
      for (const g of scopedDailyGames.slice(0, 10)) {
        const pts = getGameDailyPoints(g, filterPlatform);
        const color = gameColorMap.get(g.game_key) || '#38bdf8';
        series.push({
          name: g.display_name,
          type: useLine ? 'line' : 'bar',
          stack: useLine ? undefined : 'games',
          barMaxWidth: 26,
          smooth: useLine,
          connectNulls: true,
          symbolSize: useLine ? 6 : 4,
          itemStyle: { color, borderRadius: useLine ? 0 : [3, 3, 0, 0] },
          lineStyle: useLine ? { width: 2.2, color } : undefined,
          data: dates.map((_, idx) => pickDailyMetricValue(pts[idx], dailyMetric)),
        });
      }
    } else {
      series.push({
        name: '总盘',
        type: isLineOnlyMetric ? 'line' : 'bar',
        barMaxWidth: 26,
        itemStyle: { color: '#38bdf8', borderRadius: [3, 3, 0, 0] },
        data: dates.map((_, idx) => pickDailyMetricValue(dailySeries[idx], dailyMetric)),
      });
    }

    const showRightAxis = !isLineOnlyMetric && effectiveCompareMode !== 'by_game_line';
    if (showRightAxis) {
      if (dailyMetric === 'impressions') {
        series.push({
          name: '综合 CTR',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          connectNulls: true,
          symbolSize: 5,
          itemStyle: { color: '#f59e0b' },
          lineStyle: { width: 2, color: '#f59e0b' },
          data: scopedDailyTotals.map((t) => t.ctrPct),
        });
      } else {
        series.push({
          name: '均价 CPI',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          connectNulls: true,
          symbolSize: 5,
          itemStyle: { color: '#f59e0b' },
          lineStyle: { width: 2, color: '#f59e0b' },
          data: scopedDailyTotals.map((t) => t.cpi),
        });
      }
    }

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: isLineOnlyMetric ? 'line' : 'shadow' },
        formatter: (raw: unknown) => {
          const list = Array.isArray(raw) ? raw : [raw];
          if (list.length === 0) return '';
          const first = list[0] as { dataIndex?: number };
          const idx = Number(first.dataIndex ?? 0);
          const tot = scopedDailyTotals[idx];
          const lines: string[] = [
            `<div style="font-weight:700;margin-bottom:6px;">${tot?.date || ''}</div>`,
          ];
          for (const item of list as Array<{ seriesName?: string; marker?: string; value?: number | null }>) {
            const v = item.value;
            if (v === null || v === undefined) continue;
            const isOverlay = item.seriesName === '均价 CPI' || item.seriesName === '综合 CTR';
            if (!isOverlay && list.length > 3 && Number(v) === 0) continue;
            const formatted =
              item.seriesName === '均价 CPI' || dailyMetric === 'cpi'
                ? fmtCpiValue(Number(v))
                : dailyMetric === 'spend'
                  ? `¥${Number(v).toFixed(2)}`
                  : item.seriesName === '综合 CTR' || dailyMetric === 'roas'
                    ? `${Number(v).toFixed(1)}%`
                    : Math.round(Number(v)).toLocaleString();
            lines.push(
              `<div style="display:flex;justify-content:space-between;gap:14px;font-variant-numeric:tabular-nums;"><span>${item.marker || ''}${item.seriesName}</span><b>${formatted}</b></div>`,
            );
          }
          if (tot) {
            lines.push(
              `<div style="margin-top:6px;padding-top:5px;border-top:1px solid rgba(148,163,184,0.22);font-size:11px;color:#94a3b8;font-variant-numeric:tabular-nums;">当日合计：耗 ¥${tot.spend.toFixed(2)}（现 ¥${tot.cash.toFixed(2)} / 金 ¥${tot.inc.toFixed(2)}）· 新增 ${tot.newU} 人 · CPI ${fmtCpiValue(tot.cpi)}</div>`,
            );
          }
          return lines.join('');
        },
      },
      legend: { top: 0, type: 'scroll' },
      grid: { left: 52, right: showRightAxis ? 56 : 20, top: 34, bottom: 26 },
      xAxis: { type: 'category', data: labels },
      yAxis: showRightAxis
        ? [
            {
              type: 'value',
              name: yName,
              axisLabel: {
                formatter: (v: number) => (dailyMetric === 'spend' ? `¥${v}` : fmtCompactInt(v)),
              },
            },
            {
              type: 'value',
              name: dailyMetric === 'impressions' ? 'CTR (%)' : 'CPI (¥)',
              splitLine: { show: false },
              axisLabel: {
                formatter: (v: number) => (dailyMetric === 'impressions' ? `${v}%` : `¥${v}`),
              },
            },
          ]
        : [
            {
              type: 'value',
              name: yName,
              axisLabel: {
                formatter: (v: number) =>
                  dailyMetric === 'spend' || dailyMetric === 'cpi'
                    ? `¥${v}`
                    : dailyMetric === 'roas'
                      ? `${v}%`
                      : fmtCompactInt(v),
              },
            },
          ],
      series,
    };
  }, [
    granularity,
    activeHours,
    hourlyMetric,
    dailyMetric,
    effectiveCompareMode,
    filterGame,
    filterPlatform,
    livePulse,
    scopedLiveGames,
    scopedDailyGames,
    dailySeries,
    dailyByPlatform,
    gameColorMap,
  ]);

  // 底部「多游戏并行时序轨道」数据（即使同时开投 5~10 款游戏，也能一屏扫清每款游戏自己的节奏曲线）
  const gameTrackCards = useMemo(() => {
    const keys: string[] = [];
    for (const g of allLiveGames) {
      if (!keys.includes(g.game_key)) keys.push(g.game_key);
    }
    for (const g of allDailyGames) {
      if (!keys.includes(g.game_key)) keys.push(g.game_key);
    }
    return keys.map((gk) => {
      const liveG = allLiveGames.find((x) => x.game_key === gk);
      const dailyG = allDailyGames.find((x) => x.game_key === gk);
      const color = gameColorMap.get(gk) || '#38bdf8';

      const sparkValues =
        granularity === 'hourly'
          ? activeHours.map((h) => {
              const p = liveG ? getGameHourlyPoints(liveG, filterPlatform).find((x) => x.hour === h.hour) : undefined;
              return Number(pickHourlyMetricValue(p, hourlyMetric) || 0);
            })
          : (dailyG ? getGameDailyPoints(dailyG, filterPlatform) : []).map((p) =>
              Number(pickDailyMetricValue(p, dailyMetric) || 0),
            );

      const spendVal =
        granularity === 'hourly'
          ? filterPlatform === 'wechat'
            ? liveG?.wechat.today_spend_cny || 0
            : filterPlatform === 'douyin'
              ? liveG?.douyin.today_spend_cny || 0
              : liveG?.today_spend_cny || 0
          : (dailyG ? getGameDailyPoints(dailyG, filterPlatform) : []).reduce((s, x) => s + x.spend_cny, 0);

      const budgetVal =
        filterPlatform === 'wechat'
          ? liveG?.wechat.active_count
            ? liveG.wechat.daily_budget_cny
            : 0
          : filterPlatform === 'douyin'
            ? liveG?.douyin.active_count
              ? liveG.douyin.daily_budget_cny
              : 0
            : liveG?.today_daily_budget_cny || 0;

      const newVal =
        granularity === 'hourly'
          ? filterPlatform === 'wechat'
            ? liveG?.wechat.today_new_users || 0
            : filterPlatform === 'douyin'
              ? liveG?.douyin.today_new_users || 0
              : liveG?.today_new_users || 0
          : (dailyG ? getGameDailyPoints(dailyG, filterPlatform) : []).reduce((s, x) => s + x.attributed_new_users, 0);

      const cpiVal = spendVal > 0 && newVal > 0 ? spendVal / newVal : null;
      const revVal =
        filterPlatform === 'wechat'
          ? liveG?.wechat.est_d0_ad_rev_cny || 0
          : filterPlatform === 'douyin'
            ? liveG?.douyin.est_d0_ad_rev_cny || 0
            : liveG?.today_est_d0_ad_rev_cny || 0;

      const dailyPts = dailyG ? getGameDailyPoints(dailyG, filterPlatform) : [];
      const dailyD1Rev = dailyPts.reduce((s, x) => s + x.d1_revenue_cny, 0);
      const dailyD7Rev = dailyPts.reduce((s, x) => s + x.d7_revenue_cny, 0);
      const dailyRoas =
        spendVal > 0 && dailyD7Rev > 0
          ? { label: 'D7 ROAS', val: dailyD7Rev / spendVal }
          : spendVal > 0 && dailyD1Rev > 0
            ? { label: 'D1 ROAS', val: dailyD1Rev / spendVal }
            : null;

      const wxBid = liveG?.wechat.active_bid_summary || '';
      const dyBid = liveG?.douyin.active_bid_summary || '';
      const bidHint =
        filterPlatform === 'wechat'
          ? wxBid
          : filterPlatform === 'douyin'
            ? dyBid
            : wxBid && dyBid
              ? `微 ${wxBid} · 抖 ${dyBid}`
              : wxBid
                ? `微 ${wxBid}`
                : dyBid
                  ? `抖 ${dyBid}`
                  : '';

      return {
        gameKey: gk,
        displayName: liveG?.display_name || dailyG?.display_name || gk,
        color,
        alertTone: liveG?.alert_tone || 'muted',
        alertText: liveG?.alert_text || '历史记录',
        wxActive: Boolean(liveG?.wechat.active_count || (liveG?.wechat.today_spend_cny || 0) > 0),
        dyActive: Boolean(liveG?.douyin.active_count || (liveG?.douyin.today_spend_cny || 0) > 0),
        spendVal: Math.round(spendVal * 100) / 100,
        budgetVal,
        newVal,
        cpiVal,
        revVal,
        dailyRoas,
        bidHint,
        sparkValues,
      };
    });
  }, [allLiveGames, allDailyGames, gameColorMap, granularity, activeHours, filterPlatform, hourlyMetric, dailyMetric]);

  const scopeTitle = useMemo(() => {
    const gLabel =
      filterGame === 'all'
        ? `全部游戏 (${Math.max(gameTrackCards.length, 1)}款)`
        : gameTrackCards.find((g) => g.gameKey === filterGame)?.displayName || filterGame;
    const pLabel = filterPlatform === 'wechat' ? '微信·腾讯' : filterPlatform === 'douyin' ? '抖音·巨量' : '微+抖双端';
    return `${gLabel} · ${pLabel}`;
  }, [filterGame, filterPlatform, gameTrackCards]);

  const syncedTimeLabel = livePulse?.fetched_at
    ? new Date(livePulse.fetched_at).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    : '';

  return (
    <Card
      size="small"
      title={
        <Space wrap size={8}>
          <LineChartOutlined style={{ color: '#38bdf8' }} />
          <span style={{ fontWeight: 700, fontSize: 14 }}>投放实时时序与多游趋势</span>
          <Tag style={{ margin: 0, fontSize: 11 }}>{scopeTitle}</Tag>
          {syncedTimeLabel && (
            <Text type="secondary" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
              <ClockCircleOutlined style={{ marginRight: 4 }} />
              实测 {syncedTimeLabel}
            </Text>
          )}
        </Space>
      }
      extra={
        <Space wrap size={8}>
          <Segmented
            size="small"
            value={granularity}
            onChange={(v) => setGranularity(v as Granularity)}
            options={[
              { label: '今日分时 (00–23h)', value: 'hourly' },
              { label: `近 ${windowDays} 天趋势`, value: 'daily' },
            ]}
          />
          {filterGame !== 'all' && (
            <Button size="small" onClick={() => onSelectGameFilter('all')}>
              返回全游对比
            </Button>
          )}
          {onRefresh && (
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={onRefresh} />
          )}
        </Space>
      }
    >
      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {/* 1) 今日消耗节奏条 + 关键实时指标（仅在今日分时模式展示） */}
        {granularity === 'hourly' && livePulse && (
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: surfaceBg,
              border: `1px solid ${borderHairline}`,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 10,
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <Space size={8} wrap align="center">
                <Text type="secondary" style={{ fontSize: 12 }}>
                  今日实耗
                </Text>
                <Text strong style={{ fontSize: 16, color: strongInk }}>
                  {fmtCny(todayStats.spend)}
                </Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  / {todayStats.budget > 0 ? `日预算 ¥${todayStats.budget.toFixed(0)} (${pacingInfo.burnPctNum}%)` : '未设日顶'}
                </Text>
                <Tag color={pacingInfo.color} style={{ margin: 0, fontSize: 11 }}>
                  {pacingInfo.label}
                </Tag>
              </Space>

              <Space size={14} wrap style={{ fontSize: 12, color: bodyInk }}>
                <span>
                  曝光 <strong>{fmtCompactInt(todayStats.impressions)}</strong>
                </span>
                <span>
                  点击 <strong>{fmtCompactInt(todayStats.clicks)}</strong>
                  <span style={{ color: '#0284c7', marginLeft: 4 }}>CTR {fmtPct(todayStats.ctr)}</span>
                </span>
                <span>
                  转化 <strong>{fmtCompactInt(todayStats.conversions)}</strong>
                </span>
                <span>
                  归因新客 <strong>{fmtCompactInt(todayStats.newUsers)}</strong>
                  <span style={{ color: mutedInk, marginLeft: 4 }}>CPI {fmtCpiValue(todayStats.cpi)}</span>
                </span>
                <span>
                  今日回血 <strong style={{ color: positiveInk }}>{fmtCny(todayStats.estRev)}</strong>
                  {todayStats.estD0Roas !== null && (
                    <span style={{ color: positiveInk, marginLeft: 4 }}>({fmtPct(todayStats.estD0Roas)})</span>
                  )}
                </span>
              </Space>
            </div>

            {todayStats.budget > 0 && (
              <Tooltip
                title={`今日已过去 ${pacingInfo.dayElapsedPct}% 时间，预算已消耗 ${pacingInfo.burnPctNum}%（竖线为当前时间进度）`}
              >
                <div
                  style={{
                    position: 'relative',
                    height: 6,
                    borderRadius: 999,
                    background: borderHairline,
                    overflow: 'visible',
                  }}
                >
                  <div
                    style={{
                      width: `${pacingInfo.burnPctNum}%`,
                      height: '100%',
                      borderRadius: 999,
                      background:
                        pacingInfo.color === 'warning'
                          ? '#f59e0b'
                          : pacingInfo.color === 'processing'
                            ? '#38bdf8'
                            : '#10b981',
                      transition: 'width 0.3s ease',
                    }}
                  />
                  <div
                    style={{
                      position: 'absolute',
                      left: `${pacingInfo.dayElapsedPct}%`,
                      top: -2,
                      width: 2,
                      height: 10,
                      borderRadius: 1,
                      background: markerInk,
                    }}
                  />
                </div>
              </Tooltip>
            )}
          </div>
        )}

        {/* 2) 视图拆分模式 + 指标切换条 */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Segmented
            size="small"
            value={effectiveCompareMode}
            onChange={(v) => setCompareMode(v as CompareMode)}
            options={[
              ...(filterGame === 'all'
                ? [
                    { label: '多游堆叠', value: 'by_game_stack' },
                    { label: '多游同轴折线', value: 'by_game_line' },
                  ]
                : [{ label: '单游曲线', value: 'by_game_line' }]),
              { label: '微信 vs 抖音', value: 'by_platform' },
            ]}
          />

          {granularity === 'hourly' ? (
            <Segmented
              size="small"
              value={hourlyMetric}
              onChange={(v) => setHourlyMetric(v as HourlyMetricKey)}
              options={[
                { label: '消耗 (¥)', value: 'spend' },
                { label: '曝光', value: 'impressions' },
                { label: '点击', value: 'clicks' },
                { label: '转化', value: 'conversions' },
                { label: 'CTR (%)', value: 'ctr' },
              ]}
            />
          ) : (
            <Segmented
              size="small"
              value={dailyMetric}
              onChange={(v) => setDailyMetric(v as DailyMetricKey)}
              options={[
                { label: '消耗 (¥)', value: 'spend' },
                { label: '归因新增', value: 'new_users' },
                { label: 'CPI (¥)', value: 'cpi' },
                { label: 'ROAS (%)', value: 'roas' },
                { label: '曝光 / CTR', value: 'impressions' },
              ]}
            />
          )}
        </div>

        {/* 3) 主 ECharts 时序图 */}
        {chartOption ? (
          <AnalyticsChart option={chartOption} height={272} framed={false} />
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              granularity === 'hourly'
                ? '今日暂无投放分时数据，开启计划或点击「同步实耗与归因」后自动绘制'
                : '当前窗口暂无日级投放记录'
            }
          />
        )}

        {/* 4) 多游戏并行迷你时序轨道（每款开投游戏各自一条微缩走势，点击即聚焦） */}
        {gameTrackCards.length > 0 && (
          <div>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 8,
              }}
            >
              <Text type="secondary" style={{ fontSize: 12 }}>
                多游戏并行轨道（共 {gameTrackCards.length} 款 · 点击任意游戏卡片切换聚焦）
              </Text>
              {filterGame !== 'all' && (
                <Button size="small" type="link" style={{ padding: 0 }} onClick={() => onSelectGameFilter('all')}>
                  查看全部游戏
                </Button>
              )}
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(275px, 1fr))',
                gap: 10,
              }}
            >
              {gameTrackCards.map((card) => {
                const isFocused = filterGame === card.gameKey;
                return (
                  <div
                    key={card.gameKey}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectGameFilter(isFocused ? 'all' : card.gameKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectGameFilter(isFocused ? 'all' : card.gameKey);
                      }
                    }}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 10,
                      cursor: 'pointer',
                      background: isFocused ? cardFocusedBg : cardBg,
                      border: isFocused ? `1px solid ${card.color}` : `1px solid ${borderHairline}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      transition: 'border-color 0.2s ease, background 0.2s ease',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Space size={6} style={{ minWidth: 0 }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: card.color,
                            flexShrink: 0,
                          }}
                        />
                        <GameIcon gameKey={card.gameKey} name={card.displayName} size={18} />
                        <Text strong style={{ fontSize: 13 }} ellipsis>
                          {card.displayName}
                        </Text>
                      </Space>
                      <Space size={4}>
                        {card.wxActive && (
                          <Tag color="success" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>
                            微
                          </Tag>
                        )}
                        {card.dyActive && (
                          <Tag color="processing" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>
                            抖
                          </Tag>
                        )}
                        <Tag
                          color={
                            card.alertTone === 'red'
                              ? 'error'
                              : card.alertTone === 'amber'
                                ? 'warning'
                                : card.alertTone === 'green'
                                  ? 'success'
                                  : 'default'
                          }
                          style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}
                        >
                          {card.alertText}
                        </Tag>
                      </Space>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-end',
                        gap: 10,
                        fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 11 }}>
                        <div style={{ color: strongInk, fontSize: 13, fontWeight: 700 }}>
                          {fmtCny(card.spendVal)}
                          {granularity === 'hourly' && card.budgetVal > 0 && (
                            <span style={{ color: mutedInk, fontSize: 11, fontWeight: 400 }}>
                              {' '}
                              / ¥{card.budgetVal.toFixed(0)}
                            </span>
                          )}
                        </div>
                        <div style={{ color: mutedInk }}>
                          新增 {card.newVal} · CPI {fmtCpiValue(card.cpiVal)}
                        </div>
                        {card.bidHint && (
                          <div style={{ color: '#0284c7', fontWeight: 600 }}>出价：{card.bidHint}</div>
                        )}
                        {granularity === 'hourly' ? (
                          <div style={{ color: positiveInk }}>今日回血 {fmtCny(card.revVal)}</div>
                        ) : card.dailyRoas ? (
                          <div style={{ color: positiveInk }}>
                            {card.dailyRoas.label} {fmtPct(card.dailyRoas.val)}
                          </div>
                        ) : null}
                      </div>
                      <MiniSparkBars values={card.sparkValues} color={card.color} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Space>
    </Card>
  );
}
