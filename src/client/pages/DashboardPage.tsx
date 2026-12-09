import { CheckCircleOutlined, DownOutlined, ExclamationCircleOutlined, SafetyCertificateOutlined, UpOutlined } from '@ant-design/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Card,
  Col,
  Empty,
  Result,
  Row,
  Segmented,
  Skeleton,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import ReactECharts from '../components/AnalyticsChart';

import type {
  CoreDashboardDailyRow,
  CoreDashboardResponse,
} from '../../shared/core-dashboard';
import { getGameDescriptor } from '../../shared/games';
import { appendPlatformQuery, PLATFORM_LABEL } from '../../shared/platforms';
import { useAnalyticsFilter } from '../context/AnalyticsFilterContext';
import { useAppearance } from '../context/AppearanceContext';
import { fetchJson } from '../fetchJson';
import { chartColors } from '../theme/chartPalette';
import { buildWindowQuery, type WindowValue } from '../timeWindow';

const { Text } = Typography;

type TrendView = 'scale' | 'ad_penetration' | 'monetization' | 'publishing';
type TrendSpan = 14 | 30;
type RoasMode = 'cash' | 'incentive';
type LedgerMode = 'all' | 'ad' | 'payback';

function fmtInt(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('zh-CN');
}

function fmtNum(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtMoney(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toLocaleString('zh-CN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function fmtPctRatio(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

function fmtPctVal(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}%`;
}

function computeDelta(
  current: number | null | undefined,
  previous: number | null | undefined,
  label: string,
  options: { reverseGood?: boolean; digits?: number } = {},
): { text: string; tone: 'good' | 'bad' | 'neutral' } {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    !Number.isFinite(current) ||
    !Number.isFinite(previous)
  ) {
    return { text: `${label} —`, tone: 'neutral' };
  }
  if (previous === 0) {
    return {
      text: current === 0 ? `${label} 0.0%` : `${label} 新增`,
      tone: current === 0 ? 'neutral' : options.reverseGood ? 'bad' : 'good',
    };
  }
  const diffPct = ((current - previous) / Math.abs(previous)) * 100;
  const sign = diffPct > 0 ? '+' : '';
  const digits = options.digits ?? 1;
  if (Math.abs(diffPct) < 0.05) {
    return { text: `${label} 0.0%`, tone: 'neutral' };
  }
  const isGood = options.reverseGood ? diffPct < 0 : diffPct > 0;
  return {
    text: `${label} ${sign}${diffPct.toFixed(digits)}%`,
    tone: isGood ? 'good' : 'bad',
  };
}

function healthTone(
  value: number | null | undefined,
  goodMin: number,
  warnMin: number,
): 'good' | 'warn' | 'bad' | 'neutral' {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'neutral';
  if (value >= goodMin) return 'good';
  if (value >= warnMin) return 'warn';
  return 'bad';
}

function retentionBgStyle(rate: number | null, goodMin: number, warnMin: number): React.CSSProperties | undefined {
  if (rate === null || !Number.isFinite(rate)) return undefined;
  if (rate >= goodMin) return { color: 'var(--ga-success)', fontWeight: 600 };
  if (rate >= warnMin) return { color: 'var(--ga-text)', fontWeight: 500 };
  return { color: 'var(--ga-danger)', fontWeight: 500 };
}

function roasStyle(roas: number | null): React.CSSProperties | undefined {
  if (roas === null || !Number.isFinite(roas)) return undefined;
  if (roas >= 1) return { color: 'var(--ga-success)', fontWeight: 650 };
  if (roas >= 0.7) return { color: 'var(--ga-warning)', fontWeight: 600 };
  return { color: 'var(--ga-danger)', fontWeight: 500 };
}

function clockOf(label: string): string {
  return label.includes(' ') ? label.split(' ').pop() || label : label;
}

function onlineAxisInterval(labels: string[]): (index: number) => boolean {
  const last = Math.max(0, labels.length - 1);
  return (index: number) => {
    if (index === 0 || index === last) return true;
    const [hour, minute] = clockOf(labels[index] || '').split(':');
    if (minute !== '00') return false;
    return Number(hour) % 3 === 0;
  };
}

function revenueSourceBadge(
  source: string | undefined,
  settledDays?: number,
  unsettledDays?: number,
): { label: string; color: string } {
  if (source === 'settled') return { label: '官方结算真值', color: 'green' };
  if (source === 'partial_settled') {
    const total = (settledDays || 0) + (unsettledDays || 0);
    return { label: total > 0 ? `已结 ${settledDays}/${total} 天真值` : '部分已结算', color: 'cyan' };
  }
  if (source === 'iap_only') return { label: '仅含内购(广告未出账)', color: 'magenta' };
  if (source === 'pending') return { label: 'T+1 未出账', color: 'default' };
  return { label: '暂无官方账单', color: 'default' };
}

function paybackBadge(row: CoreDashboardDailyRow, mult: number): { label: string; color: string } {
  if (row.spend_cny <= 0) return { label: '自然量', color: 'default' };
  const d0 = row.d0_roas !== null ? row.d0_roas * mult : null;
  const d3 = row.d3_roas !== null ? row.d3_roas * mult : null;
  const d7 = row.d7_roas !== null ? row.d7_roas * mult : null;
  const d30 = row.d30_projected_roas !== null ? row.d30_projected_roas * mult : null;
  if (d0 !== null && d0 >= 1) return { label: '当天回本', color: 'green' };
  if (d3 !== null && d3 >= 1) return { label: '3日回本', color: 'green' };
  if (d7 !== null && d7 >= 1) return { label: '7日回本', color: 'cyan' };
  if (d30 !== null && d30 >= 1) return { label: '30日可回本', color: 'blue' };
  if (d3 === null && d30 === null) return { label: '观察中', color: 'default' };
  return { label: '未回本', color: 'red' };
}

interface CoreMetricCellProps {
  label: string;
  value: string;
  tooltip: string;
  sub?: string;
  delta?: { text: string; tone: 'good' | 'bad' | 'neutral' };
  badge?: { label: string; tone: 'good' | 'warn' | 'bad' | 'neutral' };
  valueTone?: 'good' | 'warn' | 'bad' | 'neutral';
  meter?: { pct: number; tone: 'good' | 'warn' | 'bad' | 'neutral' };
}

function CoreMetricCell({ label, value, tooltip, sub, delta, badge, valueTone, meter }: CoreMetricCellProps) {
  return (
    <Tooltip title={tooltip} mouseEnterDelay={0.2}>
      <div className="cd-metric-cell">
        <div className="cd-metric-head">
          <span className="cd-metric-label">{label}</span>
          {badge && (
            <span className={`cd-health-pill is-${badge.tone}`}>{badge.label}</span>
          )}
        </div>
        <div className={`cd-metric-value mono${valueTone ? ` is-${valueTone}` : ''}`}>
          {value}
        </div>
        {meter && (
          <div className="cd-meter-track" aria-hidden>
            <div
              className={`cd-meter-fill is-${meter.tone}`}
              style={{ width: `${meter.pct <= 0 ? 0 : Math.max(3, Math.min(100, meter.pct))}%` }}
            />
          </div>
        )}
        <div className="cd-metric-foot">
          {delta && (
            <span className={`cd-delta is-${delta.tone}`}>{delta.text}</span>
          )}
          {sub && (
            <span className="cd-metric-sub" title={sub}>{sub}</span>
          )}
        </div>
      </div>
    </Tooltip>
  );
}

function fmtBootMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms <= 0) return '—';
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${Math.round(ms)}ms`;
}

function dauSourceLabel(src: string | undefined): string {
  if (src === 'user_daily_stitched') return '已归并日表';
  if (src === 'hybrid_stitched') return '历史日表+今日实时';
  return '实时归并打点';
}

/**
 * 业务分析唯一视图：发行与运营核心大盘。
 *
 * 严格遵循游戏行业（Supercell / Habby / 微信小游戏 IAA & 混变）核心指标体系：
 * - 四大核心支柱（规模与粘性 / 留存与裂变 / 商业化变现 / 发行与回本）一屏扫清；
 * - 多视角日级经营趋势 + 实时在线脉搏 + 七大渠道流量结构；
 * - 每日 Cohort 留存 × LTV × ROAS 回收总表（支持裸现金 / 微信180天激励双口径）。
 * 其余原始流水、玩法漏斗、玩家快照与明细归因由后端 API 承载，交由外部 AI Agent 深度分析。
 */
export function DashboardPage() {
  const {
    gameKey,
    platform,
    windowSel,
    refreshToken,
    setLoading,
    setLastRefreshedAt,
  } = useAnalyticsFilter();

  const gameDescriptor = getGameDescriptor(gameKey);
  const isIntegrated = gameDescriptor?.hasAnalyticsSdk === true;

  const { palette } = useAppearance();
  const [data, setData] = useState<CoreDashboardResponse | null>(null);
  const [fetching, setFetching] = useState(false);
  const [trendView, setTrendView] = useState<TrendView>('scale');
  const [trendSpan, setTrendSpan] = useState<TrendSpan>(14);
  const [roasMode, setRoasMode] = useState<RoasMode>('cash');
  const [ledgerMode, setLedgerMode] = useState<LedgerMode>('all');
  const [trustExpanded, setTrustExpanded] = useState(false);
  const requestSeqRef = useRef(0);

  const loadAll = useCallback(
    async (nextGameKey: string, nextWindow: WindowValue, nextSpan: TrendSpan) => {
      const desc = getGameDescriptor(nextGameKey);
      if (!desc?.hasAnalyticsSdk) {
        setData(null);
        setLastRefreshedAt(Date.now());
        return;
      }
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setFetching(true);
      try {
        const qs = appendPlatformQuery(buildWindowQuery(nextWindow), platform);
        const res = await fetchJson<CoreDashboardResponse>(
          `/api/realtime/core-dashboard?game=${encodeURIComponent(nextGameKey)}&${qs}&trend_days=${nextSpan}`,
        );
        if (seq !== requestSeqRef.current) return;
        if (!res.ok) {
          message.error(`加载核心大盘失败: ${res.error || res.code}`);
        }
        setData(res);
        setLastRefreshedAt(Date.now());
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        message.error(`加载核心大盘异常: ${String(err)}`);
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setFetching(false);
        }
      }
    },
    [platform, setLoading, setLastRefreshedAt],
  );

  useEffect(() => {
    void loadAll(gameKey, windowSel, trendSpan);
  }, [gameKey, platform, windowSel, trendSpan, refreshToken, loadAll]);

  // 微信支持 180 天长线激励（+35%）对比视角，非微信渠道自动锁定现金口径
  const canUseIncentive = (data?.publishing?.wechat_incentive_multiplier ?? 1) > 1;
  const roasMult = canUseIncentive && roasMode === 'incentive'
    ? (data?.publishing?.wechat_incentive_multiplier ?? 1.35)
    : 1;

  const dailyRows = data?.daily_rows || [];
  const orderedDaily = useMemo(
    () => [...dailyRows].sort((a, b) => a.date_key.localeCompare(b.date_key)),
    [dailyRows],
  );

  // 核心经营趋势图（4 视角单卡切换：规模留存 / 广告渗透 / 商业化 / 发行回收）
  const trendChartOption = useMemo(() => {
    const ct = palette.chart;
    const baseTooltip = {
      trigger: 'axis' as const,
      backgroundColor: ct.tooltipBg,
      borderColor: ct.tooltipBorder,
      borderWidth: 1,
      textStyle: { color: ct.tooltipText, fontSize: 12 },
      extraCssText: 'border-radius:10px;box-shadow:0 10px 28px rgba(15,23,42,0.18);',
    };
    const labels = orderedDaily.map((r) => (r.is_today ? `${r.date_key.slice(5)} 今` : r.date_key.slice(5)));
    if (trendView === 'scale') {
      return {
        tooltip: baseTooltip,
        legend: { top: 4, data: ['DAU 活跃', 'DNU 新增', 'D1 次留(%)'], textStyle: { color: ct.legendText } },
        grid: { left: 16, right: 20, top: 44, bottom: 24, containLabel: true },
        xAxis: { type: 'category' as const, data: labels, axisLabel: { color: ct.axisLabel } },
        yAxis: [
          { type: 'value' as const, name: '人数', minInterval: 1, axisLabel: { color: ct.axisLabel }, splitLine: { lineStyle: { color: ct.splitLine, type: 'dashed' as const } } },
          {
            type: 'value' as const,
            name: '留存 %',
            min: 0,
            max: (val: { max: number }) => Math.max(40, Math.ceil((val.max || 0) / 10) * 10 + 10),
            axisLabel: { color: ct.axisLabel },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: 'DAU 活跃',
            type: 'bar' as const,
            barMaxWidth: 24,
            itemStyle: { color: chartColors.secondary, borderRadius: [5, 5, 1, 1] },
            data: orderedDaily.map((r) => r.dau),
          },
          {
            name: 'DNU 新增',
            type: 'bar' as const,
            barMaxWidth: 18,
            itemStyle: { color: chartColors.primary, borderRadius: [5, 5, 1, 1] },
            data: orderedDaily.map((r) => r.new_users),
          },
          {
            name: 'D1 次留(%)',
            type: 'line' as const,
            yAxisIndex: 1,
            smooth: 0.35,
            symbolSize: 6,
            connectNulls: true,
            itemStyle: { color: '#10b981' },
            lineStyle: { width: 2.5, color: '#10b981' },
            data: orderedDaily.map((r) =>
              r.d1_retention === null ? null : Math.round(r.d1_retention * 1000) / 10,
            ),
          },
        ],
      };
    }

    if (trendView === 'ad_penetration') {
      return {
        tooltip: baseTooltip,
        legend: { top: 4, data: ['DAU 活跃', '看广人数', '广告渗透率(%)', '人均曝光(次)'], textStyle: { color: ct.legendText } },
        grid: { left: 16, right: 64, top: 44, bottom: 24, containLabel: true },
        xAxis: { type: 'category' as const, data: labels, axisLabel: { color: ct.axisLabel } },
        yAxis: [
          { type: 'value' as const, name: '人数', minInterval: 1, axisLabel: { color: ct.axisLabel }, splitLine: { lineStyle: { color: ct.splitLine, type: 'dashed' as const } } },
          {
            type: 'value' as const,
            name: '渗透率 %',
            position: 'right' as const,
            min: 0,
            max: 100,
            axisLabel: { color: ct.axisLabel, formatter: (v: number) => `${v}%` },
            splitLine: { show: false },
          },
          {
            type: 'value' as const,
            name: '人均次',
            position: 'right' as const,
            offset: 54,
            min: 0,
            axisLabel: { color: ct.axisLabel },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: 'DAU 活跃',
            type: 'bar' as const,
            barMaxWidth: 22,
            itemStyle: { color: 'rgba(148, 163, 184, 0.34)', borderRadius: [5, 5, 1, 1] },
            data: orderedDaily.map((r) => r.dau),
          },
          {
            name: '看广人数',
            type: 'bar' as const,
            barMaxWidth: 22,
            barGap: '-100%',
            itemStyle: { color: '#10b981', borderRadius: [5, 5, 1, 1] },
            data: orderedDaily.map((r) => r.ad_users),
          },
          {
            name: '广告渗透率(%)',
            type: 'line' as const,
            yAxisIndex: 1,
            smooth: 0.35,
            symbolSize: 6,
            connectNulls: true,
            itemStyle: { color: '#f59e0b' },
            lineStyle: { width: 2.6, color: '#f59e0b' },
            markLine: {
              silent: true,
              symbol: 'none',
              lineStyle: { type: 'dashed' as const, color: '#10b981', opacity: 0.55 },
              label: { formatter: '60% 健康线', position: 'insideEndTop' as const, fontSize: 10.5 },
              data: [{ yAxis: 60 }],
            },
            data: orderedDaily.map((r) => r.ad_penetration_rate),
          },
          {
            name: '人均曝光(次)',
            type: 'line' as const,
            yAxisIndex: 2,
            smooth: 0.35,
            symbolSize: 5,
            connectNulls: true,
            itemStyle: { color: '#818cf8' },
            lineStyle: { width: 2, type: 'dashed' as const, color: '#818cf8' },
            data: orderedDaily.map((r) => r.imps_per_dau),
          },
        ],
      };
    }

    if (trendView === 'monetization') {
      return {
        tooltip: baseTooltip,
        legend: { top: 4, data: ['结算日收入(元)', 'ARPDAU(元)', '真实eCPM(元)'], textStyle: { color: ct.legendText } },
        grid: { left: 16, right: 64, top: 44, bottom: 24, containLabel: true },
        xAxis: { type: 'category' as const, data: labels, axisLabel: { color: ct.axisLabel } },
        yAxis: [
          { type: 'value' as const, name: '收入(元)', min: 0, axisLabel: { color: ct.axisLabel }, splitLine: { lineStyle: { color: ct.splitLine, type: 'dashed' as const } } },
          {
            type: 'value' as const,
            name: 'ARPDAU',
            position: 'right' as const,
            min: 0,
            splitLine: { show: false },
            axisLabel: { color: ct.axisLabel, formatter: (v: number) => `¥${v.toFixed(2)}` },
          },
          {
            type: 'value' as const,
            name: 'eCPM',
            position: 'right' as const,
            offset: 56,
            min: 0,
            axisLabel: { color: ct.axisLabel },
            splitLine: { show: false },
          },
        ],
        series: [
          {
            name: '结算日收入(元)',
            type: 'bar' as const,
            barMaxWidth: 24,
            itemStyle: { color: '#f59e0b', borderRadius: [5, 5, 1, 1] },
            data: orderedDaily.map((r) => r.revenue_cny),
          },
          {
            name: 'ARPDAU(元)',
            type: 'line' as const,
            yAxisIndex: 1,
            smooth: 0.35,
            symbolSize: 6,
            connectNulls: false,
            itemStyle: { color: '#10b981' },
            lineStyle: { width: 2.5, color: '#10b981' },
            data: orderedDaily.map((r) => (r.arpdau_cny === null ? null : Math.round(r.arpdau_cny * 1000) / 1000)),
          },
          {
            name: '真实eCPM(元)',
            type: 'line' as const,
            yAxisIndex: 2,
            smooth: 0.35,
            symbolSize: 5,
            connectNulls: true,
            itemStyle: { color: chartColors.primary },
            lineStyle: { width: 2, type: 'dashed' as const, color: chartColors.primary },
            data: orderedDaily.map((r) => r.ecpm_cny),
          },
        ],
      };
    }

    // publishing: 消耗 / 结算收入 / D0 ROAS / D7 ROAS
    return {
      tooltip: baseTooltip,
      legend: { top: 4, data: ['投放消耗(元)', '结算收入(元)', 'D0 ROAS(%)', 'D7 ROAS(%)'], textStyle: { color: ct.legendText } },
      grid: { left: 16, right: 20, top: 44, bottom: 24, containLabel: true },
      xAxis: { type: 'category' as const, data: labels, axisLabel: { color: ct.axisLabel } },
      yAxis: [
        { type: 'value' as const, name: '金额(元)', min: 0, axisLabel: { color: ct.axisLabel }, splitLine: { lineStyle: { color: ct.splitLine, type: 'dashed' as const } } },
        {
          type: 'value' as const,
          name: 'ROAS %',
          min: 0,
          splitLine: { show: false },
          axisLabel: { color: ct.axisLabel, formatter: (v: number) => `${v}%` },
        },
      ],
      series: [
        {
          name: '投放消耗(元)',
          type: 'bar' as const,
          barMaxWidth: 20,
          itemStyle: { color: '#fb7185', borderRadius: [5, 5, 1, 1] },
          data: orderedDaily.map((r) => r.spend_cny),
        },
        {
          name: '结算收入(元)',
          type: 'bar' as const,
          barMaxWidth: 20,
          itemStyle: { color: '#34d399', borderRadius: [5, 5, 1, 1] },
          data: orderedDaily.map((r) => r.revenue_cny),
        },
        {
          name: 'D0 ROAS(%)',
          type: 'line' as const,
          yAxisIndex: 1,
          smooth: 0.35,
          symbolSize: 6,
          connectNulls: true,
          itemStyle: { color: '#38bdf8' },
          lineStyle: { width: 2.2, color: '#38bdf8' },
          data: orderedDaily.map((r) =>
            r.d0_roas === null ? null : Math.round(r.d0_roas * roasMult * 1000) / 10,
          ),
        },
        {
          name: 'D7 ROAS(%)',
          type: 'line' as const,
          yAxisIndex: 1,
          smooth: 0.35,
          symbolSize: 6,
          connectNulls: true,
          itemStyle: { color: '#a78bfa' },
          lineStyle: { width: 2.5, color: '#a78bfa' },
          markLine: {
            silent: true,
            symbol: 'none',
            lineStyle: { type: 'dashed' as const, color: '#94a3b8', opacity: 0.7 },
            label: { formatter: '100% 回本线', position: 'insideEndTop' as const, fontSize: 11 },
            data: [{ yAxis: 100 }],
          },
          data: orderedDaily.map((r) =>
            r.d7_roas === null ? null : Math.round(r.d7_roas * roasMult * 1000) / 10,
          ),
        },
      ],
    };
  }, [orderedDaily, trendView, roasMult, palette]);

  // 实时在线脉搏图
  const onlineChartOption = useMemo(() => {
    const curve = data?.online_curve;
    const points = curve?.points || [];
    const labels = points.map((p) => p.label);
    const hasPrev = points.some((p) => p.prev_online !== null);
    const fine = curve?.bucket_minutes === 5;
    return {
      tooltip: { trigger: 'axis' as const },
      legend: {
        top: 0,
        right: 4,
        itemWidth: 14,
        itemHeight: 8,
        textStyle: { fontSize: 11 },
        data: hasPrev ? ['在线', '昨日同期'] : ['在线'],
      },
      grid: { left: 10, right: 12, top: 28, bottom: 10, containLabel: true },
      xAxis: {
        type: 'category' as const,
        data: labels,
        boundaryGap: false,
        axisLabel: {
          fontSize: 10,
          hideOverlap: true,
          interval: fine ? onlineAxisInterval(labels) : 'auto',
        },
      },
      yAxis: {
        type: 'value' as const,
        min: 0,
        minInterval: 1,
        axisLabel: { fontSize: 10 },
      },
      series: [
        {
          name: '在线',
          type: 'line' as const,
          smooth: 0.3,
          showSymbol: points.length <= 36,
          symbolSize: 4,
          itemStyle: { color: chartColors.primary },
          lineStyle: { width: 2.2, color: chartColors.primary },
          areaStyle: { opacity: 0.16 },
          data: points.map((p) => p.online),
        },
        ...(hasPrev
          ? [
              {
                name: '昨日同期',
                type: 'line' as const,
                smooth: 0.3,
                showSymbol: false,
                itemStyle: { color: chartColors.muted },
                lineStyle: { width: 1.4, type: 'dashed' as const, color: chartColors.muted },
                data: points.map((p) => p.prev_online),
              },
            ]
          : []),
      ],
    };
  }, [data?.online_curve]);

  // 汇总行统计（收入/ARPDAU/eCPM/D0 ROAS 严格仅汇总已出账自然日，不与未出账日混算）
  const ledgerSummary = useMemo(() => {
    const count = dailyRows.length || 1;
    const sumDau = dailyRows.reduce((s, r) => s + r.dau, 0);
    const avgDau = sumDau / count;
    const sumAdUsers = dailyRows.reduce((s, r) => s + (r.ad_users || 0), 0);
    const avgAdUsers = sumAdUsers / count;
    const avgAdPen = sumDau > 0 ? (sumAdUsers / sumDau) * 100 : null;
    const sumAdShows = dailyRows.reduce((s, r) => s + (r.ad_show_cnt || 0), 0);
    const avgImpsPerDau = sumDau > 0 ? sumAdShows / sumDau : 0;
    const sumNew = dailyRows.reduce((s, r) => s + r.new_users, 0);
    const sumSpend = dailyRows.reduce((s, r) => s + r.spend_cny, 0);
    const settledRows = dailyRows.filter((r) => r.revenue_cny !== null);
    const sumRev =
      settledRows.length > 0
        ? settledRows.reduce((s, r) => s + (r.revenue_cny || 0), 0)
        : null;
    const settledActiveDays = settledRows.reduce((s, r) => s + r.dau, 0);
    const settledAdShows = settledRows.reduce((s, r) => s + r.ad_show_cnt, 0);
    const settledSpend = settledRows.reduce((s, r) => s + r.spend_cny, 0);

    const wAvg = (sel: (r: CoreDashboardDailyRow) => number | null, weightSel: (r: CoreDashboardDailyRow) => number) => {
      let num = 0;
      let den = 0;
      for (const r of dailyRows) {
        const v = sel(r);
        const w = weightSel(r);
        if (v === null || w <= 0) continue;
        num += v * w;
        den += w;
      }
      return den > 0 ? num / den : null;
    };

    return {
      avgDau,
      avgAdUsers,
      avgAdPen,
      sumAdShows,
      avgImpsPerDau,
      sumNew,
      sumSpend,
      sumRev,
      settledCount: settledRows.length,
      cpi: sumSpend > 0 && sumNew > 0 ? sumSpend / sumNew : null,
      arpdau: sumRev !== null && settledActiveDays > 0 ? sumRev / settledActiveDays : null,
      ecpm: sumRev !== null && settledAdShows > 0 ? (sumRev / settledAdShows) * 1000 : null,
      pubExpAvg: wAvg((r) => r.publisher_exposure_rate, (r) => Math.max(1, r.ad_show_cnt)),
      d1: wAvg((r) => (r.d1_ready ? r.d1_retention : null), (r) => r.new_users),
      d3: wAvg((r) => (r.d3_ready ? r.d3_retention : null), (r) => r.new_users),
      d7: wAvg((r) => (r.d7_ready ? r.d7_retention : null), (r) => r.new_users),
      d0Ltv: wAvg((r) => r.d0_ltv_cny, (r) => r.new_users),
      d7Ltv: wAvg((r) => r.d7_ltv_cny, (r) => r.new_users),
      d30Ltv: wAvg((r) => r.d30_projected_ltv_cny, (r) => r.new_users),
      d0Roas: sumRev !== null && settledSpend > 0 ? sumRev / settledSpend : null,
      d3Roas: wAvg((r) => r.d3_roas, (r) => r.spend_cny),
      d7Roas: wAvg((r) => r.d7_roas, (r) => r.spend_cny),
      d30Roas: wAvg((r) => r.d30_projected_roas, (r) => r.spend_cny),
    };
  }, [dailyRows]);

  const activeLedgerColumns = useMemo<Array<ColumnsType<CoreDashboardDailyRow>[number] & { summaryKey: string }>>(() => {
    const colDate = {
      summaryKey: 'date',
      title: '日期',
      dataIndex: 'date_key',
      fixed: 'left' as const,
      width: 98,
      render: (v: string, row: CoreDashboardDailyRow) => (
        <Space size={4}>
          <span className="mono">{v.slice(5)}</span>
          {row.is_today && <Tag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>今</Tag>}
        </Space>
      ),
    };
    const colDau = { summaryKey: 'dau', title: 'DAU', dataIndex: 'dau', align: 'right' as const, width: 66, render: (v: number) => <span className="mono">{fmtInt(v)}</span> };
    const colNew = { summaryKey: 'new', title: '新增', dataIndex: 'new_users', align: 'right' as const, width: 66, render: (v: number) => <span className="mono">{fmtInt(v)}</span> };
    const colAdUsers = {
      summaryKey: 'ad_users',
      title: '看广人数',
      align: 'right' as const,
      width: 84,
      render: (_: unknown, r: CoreDashboardDailyRow) => (
        <Tooltip title={`看过广告 ${fmtInt(r.ad_users)} 人 · 零广 ${fmtInt(r.zero_ad_users)} 人`}>
          <span className="mono">{fmtInt(r.ad_users)}</span>
        </Tooltip>
      ),
    };
    const colAdPen = {
      summaryKey: 'ad_pen',
      title: '广告渗透',
      align: 'right' as const,
      width: 84,
      render: (_: unknown, r: CoreDashboardDailyRow) =>
        r.ad_penetration_rate !== null ? (
          <span className="mono" style={retentionBgStyle(r.ad_penetration_rate / 100, 0.6, 0.4)}>
            {fmtPctVal(r.ad_penetration_rate)}
          </span>
        ) : (
          <Text type="secondary">—</Text>
        ),
    };
    const colAdShows = {
      summaryKey: 'ad_shows',
      title: '曝光/人均',
      align: 'right' as const,
      width: 102,
      render: (_: unknown, r: CoreDashboardDailyRow) => (
        <Tooltip title={`总曝光 ${fmtInt(r.ad_show_cnt)} 次 · DAU人均 ${fmtNum(r.imps_per_dau, 1)} 次 · 看广人均 ${fmtNum(r.imps_per_ad_user, 1)} 次`}>
          <span className="mono">
            {fmtInt(r.ad_show_cnt)}
            <Text type="secondary" style={{ fontSize: 11, marginLeft: 4 }}>({fmtNum(r.imps_per_dau, 1)})</Text>
          </span>
        </Tooltip>
      ),
    };
    const colPubExp = {
      summaryKey: 'pub_exp',
      title: '流量主曝光率',
      align: 'right' as const,
      width: 102,
      render: (_: unknown, r: CoreDashboardDailyRow) =>
        r.publisher_exposure_rate !== null ? (
          <span className="mono" style={retentionBgStyle(r.publisher_exposure_rate / 100, 0.8, 0.65)}>
            {fmtPctVal(r.publisher_exposure_rate)}
          </span>
        ) : (
          <Text type="secondary">—</Text>
        ),
    };
    const colSpend = {
      summaryKey: 'spend',
      title: '消耗',
      dataIndex: 'spend_cny',
      align: 'right' as const,
      width: 82,
      render: (v: number) => (v > 0 ? <span className="mono">{fmtMoney(v)}</span> : <Text type="secondary">—</Text>),
    };
    const colRev = {
      summaryKey: 'rev',
      title: '结算收入',
      dataIndex: 'revenue_cny',
      align: 'right' as const,
      width: 92,
      render: (v: number | null, row: CoreDashboardDailyRow) => {
        if (row.revenue_source === 'pending' || v === null) {
          return (
            <Tooltip title={row.revenue_source === 'unsupported' ? '该渠道暂无官方流量主账单接口' : '微信/抖音流量主 T+1 出账，当日尚未结算'}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {row.revenue_source === 'unsupported' ? '—' : '未出账'}
              </Text>
            </Tooltip>
          );
        }
        if (row.revenue_source === 'iap_only') {
          return (
            <Tooltip title="广告尚未出账，当前仅计入真实 IAP 内购收入">
              <span className="mono">
                {fmtMoney(v)}
                <Text type="secondary" style={{ fontSize: 10, marginLeft: 3 }}>内购</Text>
              </span>
            </Tooltip>
          );
        }
        return (
          <Tooltip title="官方流量主 T+1 结算真实收入（含真实内购）">
            <span className="mono">{fmtMoney(v)}</span>
          </Tooltip>
        );
      },
    };
    const colCpi = {
      summaryKey: 'cpi',
      title: 'CPI',
      align: 'right' as const,
      width: 74,
      render: (_: unknown, r: CoreDashboardDailyRow) => (r.cpi_cny !== null ? <span className="mono">{fmtMoney(r.cpi_cny, 2)}</span> : <Text type="secondary">—</Text>),
    };
    const colArpdau = {
      summaryKey: 'arpdau',
      title: 'ARPDAU',
      align: 'right' as const,
      width: 82,
      render: (_: unknown, r: CoreDashboardDailyRow) => (r.arpdau_cny !== null ? <span className="mono">{fmtMoney(r.arpdau_cny, 3)}</span> : <Text type="secondary">—</Text>),
    };
    const colEcpm = {
      summaryKey: 'ecpm',
      title: 'eCPM',
      align: 'right' as const,
      width: 72,
      render: (_: unknown, r: CoreDashboardDailyRow) => (r.ecpm_cny !== null ? <span className="mono">{fmtNum(r.ecpm_cny, 1)}</span> : <Text type="secondary">—</Text>),
    };
    const colD1 = {
      summaryKey: 'd1',
      title: 'D1 留存',
      align: 'right' as const,
      width: 80,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        if (r.d1_retention === null) return <Text type="secondary">{r.is_today ? '—' : '未成熟'}</Text>;
        return (
          <span className="mono" style={retentionBgStyle(r.d1_retention, 0.22, 0.14)}>
            {fmtPctRatio(r.d1_retention)}
            {r.d1_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
          </span>
        );
      },
    };
    const colD3 = {
      summaryKey: 'd3',
      title: 'D3 留存',
      align: 'right' as const,
      width: 76,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        if (r.d3_retention === null) return <Text type="secondary">未成熟</Text>;
        return (
          <span className="mono" style={retentionBgStyle(r.d3_retention, 0.12, 0.06)}>
            {fmtPctRatio(r.d3_retention)}
            {r.d3_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
          </span>
        );
      },
    };
    const colD7 = {
      summaryKey: 'd7',
      title: 'D7 留存',
      align: 'right' as const,
      width: 76,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        if (r.d7_retention === null) return <Text type="secondary">未成熟</Text>;
        return (
          <span className="mono" style={retentionBgStyle(r.d7_retention, 0.08, 0.04)}>
            {fmtPctRatio(r.d7_retention)}
            {r.d7_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
          </span>
        );
      },
    };
    const colD0Ltv = { summaryKey: 'd0_ltv', title: 'D0 LTV', align: 'right' as const, width: 76, render: (_: unknown, r: CoreDashboardDailyRow) => (r.d0_ltv_cny !== null ? <span className="mono">{fmtMoney(r.d0_ltv_cny, 3)}</span> : <Text type="secondary">—</Text>) };
    const colD7Ltv = { summaryKey: 'd7_ltv', title: 'D7 LTV', align: 'right' as const, width: 76, render: (_: unknown, r: CoreDashboardDailyRow) => (r.d7_ltv_cny !== null ? <span className="mono">{fmtMoney(r.d7_ltv_cny, 3)}</span> : <Text type="secondary">—</Text>) };
    const colD30Ltv = { summaryKey: 'd30_ltv', title: 'D30预估LTV', align: 'right' as const, width: 92, render: (_: unknown, r: CoreDashboardDailyRow) => (r.d30_projected_ltv_cny !== null ? <span className="mono">{fmtMoney(r.d30_projected_ltv_cny, 3)}</span> : <Text type="secondary">—</Text>) };
    const colD0Roas = {
      summaryKey: 'd0_roas',
      title: 'D0 ROAS',
      align: 'right' as const,
      width: 80,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        const val = r.d0_roas !== null ? r.d0_roas * roasMult : null;
        return val !== null ? <span className="mono" style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
      },
    };
    const colD3Roas = {
      summaryKey: 'd3_roas',
      title: 'D3 ROAS',
      align: 'right' as const,
      width: 80,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        const val = r.d3_roas !== null ? r.d3_roas * roasMult : null;
        return val !== null ? <span className="mono" style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
      },
    };
    const colD7Roas = {
      summaryKey: 'd7_roas',
      title: 'D7 ROAS',
      align: 'right' as const,
      width: 80,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        const val = r.d7_roas !== null ? r.d7_roas * roasMult : null;
        return val !== null ? <span className="mono" style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
      },
    };
    const colD30Roas = {
      summaryKey: 'd30_roas',
      title: 'D30预估ROAS',
      align: 'right' as const,
      width: 100,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        const val = r.d30_projected_roas !== null ? r.d30_projected_roas * roasMult : null;
        return val !== null ? <span className="mono" style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
      },
    };
    const colPayback = {
      summaryKey: 'payback',
      title: '回本状态',
      width: 92,
      render: (_: unknown, r: CoreDashboardDailyRow) => {
        const b = paybackBadge(r, roasMult);
        return <Tag color={b.color} style={{ margin: 0 }}>{b.label}</Tag>;
      },
    };

    if (ledgerMode === 'ad') {
      return [colDate, colDau, colAdUsers, colAdPen, colAdShows, colPubExp, colRev, colArpdau, colEcpm];
    }
    if (ledgerMode === 'payback') {
      return [colDate, colDau, colNew, colSpend, colCpi, colD1, colD3, colD7, colD0Ltv, colD7Ltv, colD30Ltv, colD0Roas, colD7Roas, colD30Roas, colPayback];
    }
    return [colDate, colDau, colNew, colAdUsers, colAdPen, colAdShows, colRev, colArpdau, colEcpm, colSpend, colCpi, colD1, colD3, colD7, colD0Ltv, colD7Ltv, colD30Ltv, colD0Roas, colD3Roas, colD7Roas, colD30Roas, colPayback];
  }, [ledgerMode, roasMult]);

  // 未接入 SDK 拦截
  if (!isIntegrated) {
    return (
      <Result
        status="info"
        title={`${gameDescriptor?.displayName ?? gameKey} 暂未接入打点 SDK`}
        subTitle="该游戏尚未接入标准化打点流水，核心大盘暂无可展示数据。"
      />
    );
  }

  if (!data && fetching) {
    return (
      <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
        <Card><Skeleton active paragraph={{ rows: 5 }} /></Card>
        <Card><Skeleton active paragraph={{ rows: 6 }} /></Card>
      </Space>
    );
  }

  const scale = data?.scale;
  const retention = data?.retention;
  const mon = data?.monetization;
  const pub = data?.publishing;
  const traffic = data?.traffic_mix;
  const dataHealth = data?.data_health;
  const tech = dataHealth?.tech;
  const compareLabel = data?.query?.compare_label || '较昨日同期';
  const revBadge = revenueSourceBadge(mon?.revenue_source, mon?.settled_days, mon?.unsettled_days);
  const revPending = mon?.revenue_source === 'pending';
  const revUnsupported = mon?.revenue_source === 'unsupported';
  const revValueText =
    mon?.revenue_cny !== null && mon?.revenue_cny !== undefined
      ? fmtMoney(mon.revenue_cny)
      : revPending
        ? '未出账'
        : revUnsupported
          ? '无账单'
          : '—';
  const revSubText = (() => {
    if (!mon) return undefined;
    if (mon.revenue_source === 'pending') {
      return mon.latest_settled_date
        ? `最新已结 ${mon.latest_settled_date.slice(5)} ${fmtMoney(mon.latest_settled_revenue_cny)} · 今日曝光 ${fmtInt(mon.ad_show_cnt)}`
        : `流量主 T+1 出账 · 曝光 ${fmtInt(mon.ad_show_cnt)} 次`;
    }
    if (mon.revenue_source === 'unsupported') {
      return `渠道暂无官方账单 · 曝光 ${fmtInt(mon.ad_show_cnt)} 次`;
    }
    if (mon.revenue_source === 'partial_settled') {
      return `截至 ${mon.settled_through_date?.slice(5) || '—'} 真值 · 曝光 ${fmtInt(mon.ad_show_cnt)} 次`;
    }
    if (mon.iap_revenue_cny > 0) {
      return `含内购 ${fmtMoney(mon.iap_revenue_cny)} · ARPPU ${fmtMoney(mon.arppu_cny)}`;
    }
    return `官方结算真值 · 曝光 ${fmtInt(mon.ad_show_cnt)} 次`;
  })();
  const arpdauSubText = (() => {
    if (!mon) return undefined;
    if (mon.revenue_source === 'pending') return '等待流量主 T+1 出账';
    if (mon.revenue_source === 'unsupported') return '该渠道无流量主账单';
    if (mon.revenue_source === 'partial_settled') {
      return `已结 ${mon.settled_days} 天真值 · ARPU ${fmtMoney(mon.arpu_cny, 3)}`;
    }
    return `ARPU ${fmtMoney(mon.arpu_cny, 3)}`;
  })();
  const ecpmSubText = (() => {
    if (!mon) return undefined;
    if (mon.ecpm_source === 'publisher_settled') return '流量主结算真值';
    if (mon.ecpm_source === 'pending') {
      return mon.recent_real_ecpm_cny != null
        ? `近14日真值均 ${fmtMoney(mon.recent_real_ecpm_cny)}`
        : '等待流量主 T+1 出账';
    }
    if (mon.ecpm_source === 'no_impressions') return '当期无结算曝光';
    return '该渠道无流量主账单';
  })();

  const isEmpty =
    data?.ok === true &&
    (scale?.dau ?? 0) === 0 &&
    (scale?.new_users ?? 0) === 0 &&
    (mon?.revenue_cny ?? 0) === 0;

  // D1 留存优先用成熟加权均值，不足时兜底最新锚点日
  const primaryD1 = retention?.d1_weighted ?? retention?.d1_latest ?? null;
  const d1Sub =
    retention?.d1_weighted !== null && retention?.d1_weighted !== undefined
      ? `加权 N=${fmtInt(retention.d1_cohort_size)}${retention.d1_latest !== null ? ` · 锚点 ${fmtPctRatio(retention.d1_latest)}` : ''}`
      : retention?.d1_latest_cohort
        ? `${retention.d1_latest_cohort_date.slice(5)} 新增 ${retention.d1_latest_cohort} → 回访 ${retention.d1_latest_returned}`
        : '暂无成熟样本';

  const zeroAdPct = mon ? Math.max(0, Math.round((100 - mon.ad_penetration_rate) * 10) / 10) : null;
  const pubExpRate = mon?.publisher_exposure_rate;
  const adPenTone = mon ? healthTone(mon.ad_penetration_rate, 60, 40) : 'neutral';
  const adDepthBins = mon?.ad_depth_bins || [];
  const hasDepthData = adDepthBins.some((b) => b.users > 0);
  const anomalies = dataHealth?.anomalies || [];
  const hasUaFunnel = (pub?.ad_impressions ?? 0) > 0 || (pub?.ad_clicks ?? 0) > 0;
  const d0RoasVal = pub?.d0_roas !== null && pub?.d0_roas !== undefined ? pub.d0_roas * roasMult : null;
  const prevD0RoasVal = pub?.prev_d0_roas !== null && pub?.prev_d0_roas !== undefined ? pub.prev_d0_roas * roasMult : null;
  const d3RoasVal = pub?.d3_roas !== null && pub?.d3_roas !== undefined ? pub.d3_roas * roasMult : null;
  const d7RoasVal = pub?.d7_roas !== null && pub?.d7_roas !== undefined ? pub.d7_roas * roasMult : null;
  const d30RoasVal =
    pub?.d30_projected_roas !== null && pub?.d30_projected_roas !== undefined
      ? pub.d30_projected_roas * roasMult
      : null;

  const pubVerdict = (() => {
    if (!pub || (!(pub.spend_cny > 0) && d30RoasVal === null && d0RoasVal === null)) {
      return {
        label: '自然量运行',
        color: 'default' as const,
        desc: '近窗无付费投放消耗，以自然、官方推荐与生态互推变现为主；建议同步拉高广告渗透率夯实基盘 LTV。',
      };
    }
    const target = d30RoasVal ?? d7RoasVal ?? d0RoasVal;
    if (target === null) {
      return { label: '样本累积中', color: 'default' as const, desc: '等待新增队列满 3–7 天以稳定核算 LTV 与 ROAS。' };
    }
    if (target >= 1) {
      return { label: '预计回本', color: 'green' as const, desc: `当前加权预测 ROAS ${fmtPctRatio(target)}，具备阶梯放量空间。` };
    }
    if (target >= 0.75) {
      return { label: '临界观察', color: 'orange' as const, desc: `当前加权 ROAS ${fmtPctRatio(target)}，紧盯次留与 eCPM，小步迭代素材降 CPI。` };
    }
    return { label: '需控成本', color: 'red' as const, desc: `当前加权 ROAS ${fmtPctRatio(target)}，低于回本安全线，优先止损低效计划。` };
  })();

  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {isEmpty && (
        <Alert
          type="warning"
          showIcon
          title={`当前筛选暂无活跃与收入（${gameDescriptor?.displayName ?? gameKey} · ${PLATFORM_LABEL[platform]}），可切换游戏/渠道或点击右上角「拉取最新」`}
        />
      )}

      {/* ================================================================
          第零层：北极星五维速览条 + 数据可信度与技术体检条
         ================================================================ */}
      {data?.ok && (
        <section className="cd-northstar-wrap">
          <div className="cd-northstar-grid">
            <div className="cd-ns-tile is-scale">
              <div className="cd-ns-top">
                <span className="cd-ns-label">活跃 DAU</span>
                <span className={`cd-delta is-${computeDelta(scale?.dau, scale?.prev_dau, compareLabel).tone}`}>
                  {computeDelta(scale?.dau, scale?.prev_dau, compareLabel).text}
                </span>
              </div>
              <div className="cd-ns-val mono">{fmtInt(scale?.dau)}</div>
              <div className="cd-ns-sub mono">
                新客 {fmtInt(scale?.new_users)} · 老客 {fmtInt(scale?.returning_users)} · 在线 {fmtInt(scale?.online_current)}
              </div>
            </div>

            <div className="cd-ns-tile is-ad">
              <div className="cd-ns-top">
                <span className="cd-ns-label">看广人数 · 广告渗透率</span>
                <span className={`cd-health-pill is-${adPenTone}`}>
                  {mon ? (mon.ad_penetration_rate >= 60 ? '健康' : mon.ad_penetration_rate >= 40 ? '可提效' : '零广偏多') : '—'}
                </span>
              </div>
              <div className="cd-ns-val mono">
                <span>{fmtInt(mon?.ad_users_in_dau)}</span>
                <span className="cd-ns-unit">/{fmtInt(scale?.dau)}人</span>
                <span className={`cd-ns-pct is-${adPenTone}`}>{fmtPctVal(mon?.ad_penetration_rate)}</span>
              </div>
              <div className="cd-meter-track cd-ns-meter" aria-hidden>
                <div className={`cd-meter-fill is-${adPenTone}`} style={{ width: `${Math.max(2, Math.min(100, mon?.ad_penetration_rate ?? 0))}%` }} />
              </div>
              <div className="cd-ns-sub mono">
                零广 {fmtInt(mon?.zero_ad_users)} 人 · 总曝光 {fmtInt(mon?.ad_show_cnt)} ({fmtNum(mon?.imps_per_dau, 1)}次/人)
              </div>
            </div>

            <div className="cd-ns-tile is-rev">
              <div className="cd-ns-top">
                <span className="cd-ns-label">结算总收入</span>
                <Tag color={revBadge.color} style={{ margin: 0, fontSize: 10.5, lineHeight: '17px', padding: '0 6px' }}>
                  {revBadge.label}
                </Tag>
              </div>
              <div className={`cd-ns-val mono${mon?.revenue_cny === null ? ' is-muted' : ''}`}>{revValueText}</div>
              <div className="cd-ns-sub mono">{revSubText}</div>
            </div>

            <div className="cd-ns-tile is-arpdau">
              <div className="cd-ns-top">
                <span className="cd-ns-label">ARPDAU / 真实 eCPM</span>
                {pubExpRate !== null && pubExpRate !== undefined && (
                  <span className={`cd-health-pill is-${healthTone(pubExpRate, 80, 65)}`}>
                    曝光率 {pubExpRate.toFixed(0)}%
                  </span>
                )}
              </div>
              <div className="cd-ns-val mono">
                {mon?.arpdau_cny != null ? fmtMoney(mon.arpdau_cny, 3) : '—'}
              </div>
              <div className="cd-ns-sub mono">
                真实 eCPM {mon?.ecpm_cny != null ? fmtMoney(mon.ecpm_cny) : (mon?.recent_real_ecpm_cny != null ? `14日均 ${fmtMoney(mon.recent_real_ecpm_cny)}` : '待出账')}
              </div>
            </div>

            <div className="cd-ns-tile is-ret">
              <div className="cd-ns-top">
                <span className="cd-ns-label">D1 次日留存</span>
                {primaryD1 !== null && (
                  <span className={`cd-health-pill is-${healthTone(primaryD1, 0.25, 0.17)}`}>
                    {primaryD1 >= 0.25 ? '优秀' : primaryD1 >= 0.17 ? '达标' : '预警'}
                  </span>
                )}
              </div>
              <div className="cd-ns-val mono">{fmtPctRatio(primaryD1)}</div>
              <div className="cd-ns-sub mono">
                D3 {fmtPctRatio(retention?.d3_weighted)} · D7 {fmtPctRatio(retention?.d7_weighted)} · 时长 {scale ? `${fmtNum(scale.minutes_per_user, 1)}分` : '—'}
              </div>
            </div>
          </div>

          {/* 数据可信度与技术健康体检条 */}
          {dataHealth && (
            <div className={`cd-trust-bar is-${dataHealth.status}`}>
              <div className="cd-trust-main">
                <div className="cd-trust-left">
                  <span className={`cd-trust-badge is-${dataHealth.status}`}>
                    {dataHealth.status === 'healthy' ? <CheckCircleOutlined /> : <ExclamationCircleOutlined />}
                    <span>{dataHealth.status === 'healthy' ? '数据校验通过' : dataHealth.status === 'critical' ? '数据/技术高危预警' : '数据/技术提醒'}</span>
                  </span>
                  <span className="cd-trust-chip">
                    <SafetyCertificateOutlined />
                    <span>{dauSourceLabel(dataHealth.dau_source)} · 身份归并 · 已剔GM</span>
                  </span>
                  {tech?.boot_p50_ms ? (
                    <Tooltip title={`首屏阶段 ${tech.boot_stage || 'home_ready'} · P50 ${fmtBootMs(tech.boot_p50_ms)} / P90 ${fmtBootMs(tech.boot_p90_ms)}`}>
                      <span className="cd-trust-chip mono">首屏 P50 {fmtBootMs(tech.boot_p50_ms)}</span>
                    </Tooltip>
                  ) : null}
                  {tech?.error_rate !== null && tech?.error_rate !== undefined ? (
                    <span className={`cd-trust-chip mono${tech.error_rate > 0.05 ? ' is-warn' : ''}`}>
                      报错率 {fmtPctRatio(tech.error_rate)} ({fmtInt(tech.error_users)}人)
                    </span>
                  ) : null}
                  {tech?.openid_coverage_rate !== null && tech?.openid_coverage_rate !== undefined ? (
                    <span className={`cd-trust-chip mono${tech.openid_coverage_rate < 60 ? ' is-warn' : ''}`}>
                      OpenID {tech.openid_coverage_rate.toFixed(0)}%
                    </span>
                  ) : null}
                  {tech?.latest_app_version ? (
                    <span className="cd-trust-chip mono">版本 v{tech.latest_app_version}</span>
                  ) : null}
                </div>
                {anomalies.length > 0 ? (
                  <button
                    type="button"
                    className={`cd-trust-toggle is-${dataHealth.status}`}
                    onClick={() => setTrustExpanded((v) => !v)}
                  >
                    <span>
                      {anomalies.length} 项体检提醒
                      {dataHealth.p0_count > 0 ? ` (${dataHealth.p0_count} P0)` : ''}
                    </span>
                    {trustExpanded ? <UpOutlined /> : <DownOutlined />}
                  </button>
                ) : (
                  <span className="cd-trust-ok">0 项异常 · 口径可信</span>
                )}
              </div>
              {trustExpanded && anomalies.length > 0 && (
                <div className="cd-trust-panel">
                  {anomalies.map((a) => (
                    <div key={a.anomaly_key} className="cd-trust-item">
                      <Tag
                        color={a.severity === 'P0' ? 'red' : a.severity === 'P1' ? 'orange' : 'default'}
                        style={{ margin: 0, fontWeight: 700, flexShrink: 0 }}
                      >
                        {a.severity}
                      </Tag>
                      <div className="cd-trust-item-copy">
                        <div className="cd-trust-item-title">{a.title}</div>
                        <div className="cd-trust-item-detail">{a.detail}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ================================================================
          第一层：四大行业核心支柱（2×2 驾驶舱矩阵，一屏扫清全部发行与运营核心 KPI）
         ================================================================ */}
      <div className="cd-pillars-grid">
        {/* Pillar 1: 运营 · 规模与参与 */}
        <section className="cd-pillar cd-pillar-scale">
          <div className="cd-pillar-head">
            <div className="cd-pillar-title-wrap">
              <span className="cd-pillar-dot" />
              <span className="cd-pillar-title">运营 · 规模与参与</span>
              <span className="cd-pillar-tag">Scale &amp; Engagement</span>
            </div>
            <span className="cd-pillar-meta mono">
              {data?.query ? `${data.query.from_date} ~ ${data.query.to_date}` : ''}
            </span>
          </div>
          <div className="cd-metrics-grid">
            <CoreMetricCell
              label="活跃用户 DAU"
              value={fmtInt(scale?.dau)}
              delta={computeDelta(scale?.dau, scale?.prev_dau, compareLabel)}
              sub={`老客回流 ${fmtInt(scale?.returning_users)} 人`}
              tooltip="窗口内有 session_start 的去重活跃用户数（单日即 DAU，多日为窗口去重活跃）。"
            />
            <CoreMetricCell
              label="新增用户 DNU"
              value={fmtInt(scale?.new_users)}
              delta={computeDelta(scale?.new_users, scale?.prev_new_users, compareLabel)}
              sub={`新客占比 ${fmtPctRatio(scale?.new_user_ratio)}`}
              tooltip="全库首次进入游戏落在当前窗口内的去重用户数；新客占比=DNU÷DAU，衡量获客驱动度。"
            />
            <CoreMetricCell
              label="粘性 DAU/MAU"
              value={fmtPctRatio(scale?.stickiness_dau_mau)}
              meter={
                scale?.stickiness_dau_mau !== null && scale?.stickiness_dau_mau !== undefined
                  ? { pct: scale.stickiness_dau_mau * 300, tone: healthTone(scale.stickiness_dau_mau, 0.2, 0.12) }
                  : undefined
              }
              badge={
                scale?.stickiness_dau_mau !== null && scale?.stickiness_dau_mau !== undefined
                  ? {
                      label:
                        scale.stickiness_dau_mau >= 0.2
                          ? '强粘性'
                          : scale.stickiness_dau_mau >= 0.12
                            ? '健康'
                            : '偏弱',
                      tone: healthTone(scale.stickiness_dau_mau, 0.2, 0.12),
                    }
                  : undefined
              }
              sub={`WAU ${fmtInt(scale?.wau)} · MAU ${fmtInt(scale?.mau)}`}
              tooltip="行业核心活跃粘性：近 7 个完整日日均 DAU ÷ 近 30 日去重 MAU（避免凌晨自然日虚低）。休闲/小游戏健康线 12%–20%，头部 ≥20%。"
            />
            <CoreMetricCell
              label="人均在线时长"
              value={scale ? `${fmtNum(scale.minutes_per_user, 1)} 分` : '—'}
              delta={computeDelta(scale?.minutes_per_user, scale?.prev_minutes_per_user, compareLabel)}
              sub={`中位 ${scale && scale.median_session_minutes > 0 ? `${fmtNum(scale.median_session_minutes, 1)} 分` : '—'}`}
              tooltip="全游戏统一会话拼接口径（相邻事件间隔 ≤5 分钟，短于 15 秒不计）。微信 180 天长线激励核心门槛为累计时长 >3 分钟。"
            />
            <CoreMetricCell
              label="人均启动次数"
              value={scale?.sessions_per_dau != null ? `${fmtNum(scale.sessions_per_dau, 2)} 次` : '—'}
              delta={computeDelta(scale?.sessions_per_dau, scale?.prev_sessions_per_dau, compareLabel)}
              sub={`DAU/WAU ${fmtPctRatio(scale?.stickiness_dau_wau)}`}
              tooltip="窗口内 session_start 总次数 ÷ 活跃人日，反映玩家单日回访频次与体力/离线机制拉力。"
            />
            <CoreMetricCell
              label="实时在线 CCU"
              value={fmtInt(scale?.online_current)}
              sub={`峰值 ${fmtInt(scale?.online_peak)}${scale?.online_peak_label ? ` (${clockOf(scale.online_peak_label)})` : ''} · 1h活跃 ${fmtInt(scale?.active_users_1h)}`}
              tooltip="当前 5 分钟内活跃在线人数（CCU）与窗口峰值（PCU），以及窗口末 1 小时去重活跃。"
            />
          </div>
        </section>

        {/* Pillar 2: 运营 · 留存与裂变 */}
        <section className="cd-pillar cd-pillar-retention">
          <div className="cd-pillar-head">
            <div className="cd-pillar-title-wrap">
              <span className="cd-pillar-dot" />
              <span className="cd-pillar-title">运营 · 留存与裂变</span>
              <span className="cd-pillar-tag">Retention &amp; Viral</span>
            </div>
            <span className="cd-pillar-meta mono">
              {retention?.cohort_from_date
                ? `队列 ${retention.cohort_from_date.slice(5)} ~ ${retention.cohort_to_date.slice(5)}`
                : ''}
            </span>
          </div>
          <div className="cd-metrics-grid">
            <CoreMetricCell
              label="D1 次日留存"
              value={fmtPctRatio(primaryD1)}
              meter={
                primaryD1 !== null
                  ? { pct: primaryD1 * 250, tone: healthTone(primaryD1, 0.25, 0.17) }
                  : undefined
              }
              badge={
                primaryD1 !== null
                  ? {
                      label: primaryD1 >= 0.25 ? '优秀' : primaryD1 >= 0.17 ? '达标' : '预警',
                      tone: healthTone(primaryD1, 0.25, 0.17),
                    }
                  : undefined
              }
              delta={
                retention?.d1_latest !== null && retention?.prev_d1_latest !== null
                  ? computeDelta(retention?.d1_latest, retention?.prev_d1_latest, '锚点较前日')
                  : undefined
              }
              sub={d1Sub}
              tooltip="新增用户次日留存（按队列人数加权）。行业基准：小游戏 IAA 达标 ≥17%–22%，头部 ≥25%–30%。"
            />
            <CoreMetricCell
              label="D3 三日留存"
              value={fmtPctRatio(retention?.d3_weighted)}
              meter={
                retention?.d3_weighted !== null && retention?.d3_weighted !== undefined
                  ? { pct: retention.d3_weighted * 400, tone: healthTone(retention.d3_weighted, 0.12, 0.08) }
                  : undefined
              }
              badge={
                retention?.d3_weighted !== null && retention?.d3_weighted !== undefined
                  ? {
                      label:
                        retention.d3_weighted >= 0.12
                          ? '优秀'
                          : retention.d3_weighted >= 0.08
                            ? '达标'
                            : '偏低',
                      tone: healthTone(retention.d3_weighted, 0.12, 0.08),
                    }
                  : undefined
              }
              sub={retention?.d3_cohort_size ? `成熟样本 N=${fmtInt(retention.d3_cohort_size)}` : '等待样本满 3 天'}
              tooltip="新增队列第 3 日回访比例（加权均值），检验黄金 72 小时核心玩法钩子与前期养成深度。行业达标 ≥8%–10%，头部 ≥12%。"
            />
            <CoreMetricCell
              label="D7 七日留存"
              value={fmtPctRatio(retention?.d7_weighted)}
              meter={
                retention?.d7_weighted !== null && retention?.d7_weighted !== undefined
                  ? { pct: retention.d7_weighted * 600, tone: healthTone(retention.d7_weighted, 0.08, 0.05) }
                  : undefined
              }
              badge={
                retention?.d7_weighted !== null && retention?.d7_weighted !== undefined
                  ? {
                      label:
                        retention.d7_weighted >= 0.08
                          ? '优秀'
                          : retention.d7_weighted >= 0.05
                            ? '达标'
                            : '偏低',
                      tone: healthTone(retention.d7_weighted, 0.08, 0.05),
                    }
                  : undefined
              }
              sub={retention?.d7_cohort_size ? `成熟样本 N=${fmtInt(retention.d7_cohort_size)}` : '等待样本满 7 天'}
              tooltip="新增队列第 7 日回访比例（加权均值），决定能否进入长线扩量与 30 日 LTV 爬坡。行业达标 ≥5%–7%，头部 ≥8%–12%。"
            />
            <CoreMetricCell
              label="D14 十四日留存"
              value={fmtPctRatio(retention?.d14_weighted)}
              sub={retention?.d14_cohort_size ? `成熟样本 N=${fmtInt(retention.d14_cohort_size)}` : '等待样本满 14 天'}
              tooltip="中长期内容厚度与活服循环留存指标（近成熟队列按新增人数加权）。"
            />
            <CoreMetricCell
              label="D30 三十日留存"
              value={fmtPctRatio(retention?.d30_weighted)}
              sub={retention?.d30_cohort_size ? `成熟样本 N=${fmtInt(retention.d30_cohort_size)}` : '等待样本满 30 天'}
              tooltip="月留存指标，衡量终局玩法深度与长周期滚服/赛季生态粘性。"
            />
            <CoreMetricCell
              label="分享渗透率"
              value={fmtPctVal(retention?.share_penetration_rate)}
              sub={`分享 ${fmtInt(retention?.share_users)} 人 · ${fmtInt(retention?.share_count)} 次`}
              tooltip="窗口内发起分享（share_app_message）的去重用户 ÷ DAU，反映社交裂变意愿与免费流量潜力。"
            />
          </div>
        </section>

        {/* Pillar 3: 商业化 · 变现效率 */}
        <section className="cd-pillar cd-pillar-monetization">
          <div className="cd-pillar-head">
            <div className="cd-pillar-title-wrap">
              <span className="cd-pillar-dot" />
              <span className="cd-pillar-title">商业化 · 变现效率</span>
              <span className="cd-pillar-tag">Monetization</span>
            </div>
            <Space size={6}>
              <Tag color={revBadge.color} style={{ margin: 0, fontSize: 11 }}>{revBadge.label}</Tag>
              {(mon?.iap_revenue_cny ?? 0) > 0 && (
                <Tag color="magenta" style={{ margin: 0, fontSize: 11 }}>
                  IAP {fmtMoney(mon?.iap_revenue_cny)} · 付费率 {fmtPctRatio(mon?.pay_rate)}
                </Tag>
              )}
            </Space>
          </div>
          <div className="cd-metrics-grid">
            <CoreMetricCell
              label="结算总收入"
              value={revValueText}
              valueTone={mon?.revenue_cny === null ? 'neutral' : undefined}
              delta={
                mon?.revenue_cny !== null && mon?.revenue_cny !== undefined
                  ? computeDelta(mon.revenue_cny, mon.prev_revenue_cny, compareLabel)
                  : undefined
              }
              sub={revSubText}
              tooltip="严格只统计官方流量主 T+1 已结算真实收入 + 真实 IAP 内购；今日及尚未出账自然日老实显示「未出账」，绝不拿曝光估算冒充真实收入。"
            />
            <CoreMetricCell
              label="ARPDAU（人均日收）"
              value={mon?.arpdau_cny != null ? fmtMoney(mon.arpdau_cny, 3) : '—'}
              delta={
                mon?.arpdau_cny != null
                  ? computeDelta(mon.arpdau_cny, mon.prev_arpdau_cny, compareLabel)
                  : undefined
              }
              sub={arpdauSubText}
              tooltip="核心变现北极星：已结算真实收入 ÷ 已结算日活跃人日（未出账自然日不参与混算）。"
            />
            <CoreMetricCell
              label="真实 eCPM"
              value={mon?.ecpm_cny != null ? fmtMoney(mon.ecpm_cny) : '—'}
              delta={
                mon?.ecpm_cny != null
                  ? computeDelta(mon.ecpm_cny, mon.prev_ecpm_cny, compareLabel)
                  : undefined
              }
              sub={ecpmSubText}
              tooltip="千次广告曝光真实结算收益（流量主结算收入 ÷ 流量主结算曝光 × 1000）；未出账或无曝光日显示「—」，副标题展示近 14 日真值均值参考。"
            />
            <CoreMetricCell
              label="广告渗透率"
              value={fmtPctVal(mon?.ad_penetration_rate)}
              badge={
                mon
                  ? {
                      label:
                        mon.ad_penetration_rate >= 60
                          ? '优秀'
                          : mon.ad_penetration_rate >= 40
                            ? '达标'
                            : '零广偏多',
                      tone: healthTone(mon.ad_penetration_rate, 60, 40),
                    }
                  : undefined
              }
              meter={mon ? { pct: mon.ad_penetration_rate, tone: adPenTone } : undefined}
              delta={computeDelta(mon?.ad_penetration_rate, mon?.prev_ad_penetration_rate, compareLabel)}
              sub={
                mon
                  ? `看广 ${fmtInt(mon.ad_users_in_dau)}/${fmtInt(scale?.dau)}人 · 零广 ${fmtInt(mon.zero_ad_users)}人 (${zeroAdPct?.toFixed(0)}%)`
                  : undefined
              }
              tooltip={`当期 DAU 中实际看过 ≥1 次广告的人数 ÷ DAU（已做匿名→实名身份归并并剔除 GM 测试号，分子严格 ≤ 分母）。${mon && mon.ad_uau > mon.ad_users_in_dau ? `另含 ${mon.ad_uau - mon.ad_users_in_dau} 位跨零点会话看广用户。` : ''}行业健康线 ≥55%–65%，头部 ≥70%。`}
            />
            <CoreMetricCell
              label="DAU 人均展示"
              value={mon ? `${fmtNum(mon.imps_per_dau, 2)} 次` : '—'}
              delta={computeDelta(mon?.imps_per_dau, mon?.prev_imps_per_dau, compareLabel)}
              sub={`看广人均 ${fmtNum(mon?.imps_per_ad_user, 2)} 次 · 共 ${fmtInt(mon?.ad_show_cnt)} 次`}
              tooltip="广告总曝光 ÷ 活跃人日（与看广人均展示并看，直接乘以 eCPM/1000 即得 ARPDAU）。若看广人均远高于 DAU 人均，说明少数重度用户撑起主要曝光，应优先拉升广告渗透率。"
            />
            <CoreMetricCell
              label="完播率 / 曝光率"
              value={
                mon
                  ? `${mon.completion_rate !== null ? fmtPctVal(mon.completion_rate) : '—'} / ${
                      pubExpRate !== null && pubExpRate !== undefined
                        ? fmtPctVal(pubExpRate)
                        : mon.client_fill_rate !== null
                          ? fmtPctVal(mon.client_fill_rate)
                          : '—'
                    }`
                  : '—'
              }
              badge={
                pubExpRate !== null && pubExpRate !== undefined && pubExpRate < 65
                  ? { label: '双加载预警', tone: 'bad' }
                  : mon && mon.completion_rate !== null && mon.completion_rate > 0 && mon.completion_rate < 85
                    ? { label: '完播偏低', tone: 'warn' }
                    : undefined
              }
              meter={
                pubExpRate !== null && pubExpRate !== undefined
                  ? { pct: pubExpRate, tone: healthTone(pubExpRate, 80, 65) }
                  : undefined
              }
              sub={
                pubExpRate !== null && pubExpRate !== undefined
                  ? `${mon?.publisher_exposure_scope === 'trailing_7d' ? '7日流量主' : '流量主'} ${pubExpRate.toFixed(1)}% · ${
                      mon?.client_fill_rate != null ? `填充 ${Math.round(mon.client_fill_rate)}%` : '未埋请求'
                    }`
                  : mon?.client_fill_rate != null
                    ? `填充 ${fmtPctVal(mon.client_fill_rate)} (${fmtInt(mon?.ad_request_cnt)}次)`
                    : '未上报 ad_request'
              }
              tooltip="激励视频完播率（健康线 ≥85%–90%）与微信流量主曝光率（健康线 ≥80%–85%，<65% 通常为 SDK 预加载/重复请求浪费）。未埋 ad_request 时如实显示「未埋请求」，绝不误显 0%。"
            />
          </div>

          {/* 广告观看深度分布（0次零广 → 10+次重度，直击零广大多数与鲸鱼偏斜） */}
          {hasDepthData && (
            <div className="cd-depth-box">
              <div className="cd-depth-head">
                <span className="cd-depth-title">广告观看深度分布（按 DAU 人数）</span>
                <span className="cd-depth-meta mono">
                  总活跃 {fmtInt(scale?.dau)} 人 · 看广 {fmtInt(mon?.ad_users_in_dau)} 人 · 零广 {fmtInt(mon?.zero_ad_users)} 人
                </span>
              </div>
              <div className="cd-depth-bar" aria-label="广告观看次数分布">
                {adDepthBins
                  .filter((b) => b.users > 0)
                  .map((b) => (
                    <Tooltip
                      key={b.key}
                      title={`${b.label}：${fmtInt(b.users)} 人（占活跃 ${fmtPctRatio(b.share)}）`}
                    >
                      <div
                        className={`cd-depth-seg is-${b.tone}`}
                        style={{ width: `${Math.max(3, b.share * 100)}%` }}
                      />
                    </Tooltip>
                  ))}
              </div>
              <div className="cd-depth-legend">
                {adDepthBins.map((b) => (
                  <span key={b.key} className={`cd-depth-chip is-${b.tone}${b.users === 0 ? ' is-empty' : ''}`}>
                    <i className={`cd-depth-dot is-${b.tone}`} />
                    <span>{b.label}</span>
                    <strong className="mono">{fmtInt(b.users)}人</strong>
                    <span className="cd-depth-pct mono">{fmtPctRatio(b.share, 0)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Pillar 4: 发行 · 买量与回收 */}
        <section className="cd-pillar cd-pillar-publishing">
          <div className="cd-pillar-head">
            <div className="cd-pillar-title-wrap">
              <span className="cd-pillar-dot" />
              <span className="cd-pillar-title">发行 · 买量与回收</span>
              <span className="cd-pillar-tag">Publishing &amp; ROAS</span>
            </div>
            {canUseIncentive ? (
              <Segmented
                size="small"
                value={roasMode}
                onChange={(v) => setRoasMode(v as RoasMode)}
                options={[
                  { label: '裸现金', value: 'cash' },
                  { label: '含180天激励', value: 'incentive' },
                ]}
              />
            ) : (
              <span className="cd-pillar-meta">现金净口径</span>
            )}
          </div>
          <div className="cd-metrics-grid">
            <CoreMetricCell
              label="投放总消耗"
              value={fmtMoney(pub?.spend_cny)}
              delta={computeDelta(pub?.spend_cny, pub?.prev_spend_cny, compareLabel)}
              sub={
                pub?.net_margin_cny != null
                  ? `净毛利 ${pub.net_margin_cny >= 0 ? '+' : ''}${fmtMoney(pub.net_margin_cny)}`
                  : revPending
                    ? '净毛利 待 T+1 出账'
                    : '净毛利 —'
              }
              tooltip="窗口内腾讯广告消耗 + 渠道成本总账（视频号加热/达人/CPS 等）；净毛利 = 已结算真实收入 - 对应日投放消耗。"
            />
            <CoreMetricCell
              label="综合 CPI"
              value={pub?.blended_cpi_cny != null ? fmtMoney(pub.blended_cpi_cny, 2) : '—'}
              delta={computeDelta(pub?.blended_cpi_cny, pub?.prev_blended_cpi_cny, compareLabel, {
                reverseGood: true,
              })}
              sub={
                pub?.break_even_cpi_cny != null
                  ? `盈亏平衡 CPI ${fmtMoney(pub.break_even_cpi_cny * roasMult, 2)}`
                  : pub?.paid_cpi_cny != null
                    ? `买量 CPI ${fmtMoney(pub.paid_cpi_cny, 2)}`
                    : '暂无投放消耗'
              }
              tooltip="综合获客成本 = 总消耗 ÷ 窗口总新增（越低越好）。盈亏平衡 CPI = 预测 D30 LTV，CPI 低于此线即 30 天可回本。"
            />
            <CoreMetricCell
              label="D0 当日 ROAS"
              value={fmtPctRatio(d0RoasVal)}
              delta={d0RoasVal !== null ? computeDelta(d0RoasVal, prevD0RoasVal, compareLabel) : undefined}
              sub={`D0 LTV ${fmtMoney(pub?.ltv_d0, 3)}`}
              valueTone={d0RoasVal !== null ? healthTone(d0RoasVal, 1.0, 0.35) : undefined}
              tooltip="已结算真实收入 ÷ 对应日消耗（收入未出账时显示 —）。纯 IAA 小游戏行业参考：D0/D1 ROAS ≥30%–40% 为健康起量线。"
            />
            <CoreMetricCell
              label="D7 累计 ROAS"
              value={fmtPctRatio(d7RoasVal)}
              sub={`D7 LTV ${fmtMoney(pub?.ltv_d7, 3)}${d3RoasVal !== null ? ` · D3 ${fmtPctRatio(d3RoasVal)}` : ''}`}
              valueTone={d7RoasVal !== null ? healthTone(d7RoasVal, 0.85, 0.5) : undefined}
              tooltip="成熟满 7 天队列按消耗加权的 D7 LTV ÷ CPI。纯 IAA 放量参考：D7 ROAS ≥75%–90%。"
            />
            <CoreMetricCell
              label="D30 预测 ROAS"
              value={fmtPctRatio(d30RoasVal)}
              badge={
                d30RoasVal !== null
                  ? {
                      label: d30RoasVal >= 1 ? '可回本' : d30RoasVal >= 0.75 ? '临界' : '亏损',
                      tone: healthTone(d30RoasVal, 1.0, 0.75),
                    }
                  : undefined
              }
              sub={`D30 预估 LTV ${fmtMoney(pub?.ltv_d30_projected, 3)}`}
              valueTone={d30RoasVal !== null ? healthTone(d30RoasVal, 1.0, 0.75) : undefined}
              tooltip="成熟队列外推 D30 LTV ÷ CPI（优先实测 D30，其次 D7×1.9 或 D3×3.2）；开启「含180天激励」自动按微信 ×1.35 折算。"
            />
            {hasUaFunnel ? (
              <CoreMetricCell
                label="前端买量 CTR / CPC"
                value={`${fmtPctRatio(pub?.ua_ctr)} / ${pub?.ua_cpc_cny != null ? fmtMoney(pub.ua_cpc_cny, 2) : '—'}`}
                sub={`CPM ${fmtMoney(pub?.ua_cpm_cny)} · 点转新 ${fmtPctRatio(pub?.click_to_new_rate)}`}
                tooltip="广告平台投放前端漏斗：CTR=点击÷曝光，CPC=买量消耗÷点击，CPM=千次展示成本，点击转新增=游戏新增÷广告点击。"
              />
            ) : (
              <CoreMetricCell
                label="全周期 LTV 阶梯"
                value={pub?.ltv_d7 != null ? `D7 ${fmtMoney(pub.ltv_d7, 2)}` : pub?.ltv_d3 != null ? `D3 ${fmtMoney(pub.ltv_d3, 2)}` : fmtMoney(pub?.ltv_d0, 2)}
                sub={`D0 ${fmtMoney(pub?.ltv_d0, 2)} · D3 ${fmtMoney(pub?.ltv_d3, 2)} · D14 ${fmtMoney(pub?.ltv_d14, 2)}`.replace(/ · /g, '/')}
                tooltip="新增队列累计人均贡献（LTV 爬坡）：按队列新增人数加权，优先使用流量主分广告位真实 eCPM 校准。"
              />
            )}
          </div>

          {/* 发行回本与扩量研判条（与左侧广告观看深度对称等高） */}
          <div className="cd-pub-verdict-box">
            <div className="cd-pub-verdict-top">
              <span className="cd-pub-verdict-title">
                <span>投放回本与扩量研判</span>
                <Tag color={pubVerdict.color} style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                  {pubVerdict.label}
                </Tag>
              </span>
              <span className="cd-pub-verdict-meta mono">
                {pub?.break_even_cpi_cny != null
                  ? `盈亏平衡 CPI ${fmtMoney(pub.break_even_cpi_cny * roasMult, 2)}`
                  : `预估 D30 LTV ${fmtMoney(pub?.ltv_d30_projected, 3)}`}
                {canUseIncentive ? ` · ${roasMode === 'incentive' ? '含180天×1.35' : '裸现金'}` : ''}
              </span>
            </div>
            <div className="cd-pub-verdict-desc">{pubVerdict.desc}</div>
          </div>
        </section>
      </div>

      {/* ================================================================
          第二层：多视角日级经营趋势（左 16） + 实时在线脉搏 & 流量结构（右 8）
         ================================================================ */}
      <Row gutter={[14, 14]} align="stretch">
        <Col xs={24} xl={16} style={{ display: 'flex' }}>
          <Card
            style={{ width: '100%' }}
            title="核心经营走势"
            extra={
              <Space size={8} wrap>
                <Segmented
                  size="small"
                  value={trendView}
                  onChange={(v) => setTrendView(v as TrendView)}
                  options={[
                    { label: '规模与留存', value: 'scale' },
                    { label: '广告渗透', value: 'ad_penetration' },
                    { label: '商业化效率', value: 'monetization' },
                    { label: '发行与回收', value: 'publishing' },
                  ]}
                />
                <Segmented
                  size="small"
                  value={trendSpan}
                  onChange={(v) => setTrendSpan(v as TrendSpan)}
                  options={[
                    { label: '14天', value: 14 },
                    { label: '30天', value: 30 },
                  ]}
                />
              </Space>
            }
          >
            {orderedDaily.length > 0 ? (
              <ReactECharts option={trendChartOption} style={{ height: 354 }} notMerge lazyUpdate />
            ) : (
              <Empty description="暂无日级经营数据" />
            )}
          </Card>
        </Col>

        <Col xs={24} xl={8} style={{ display: 'flex' }}>
          <div className="cd-side-stack">
            <Card
              size="small"
              title="实时在线脉搏"
              extra={
                data?.online_curve ? (
                  <Text type="secondary" className="mono" style={{ fontSize: 12 }}>
                    当前 <Text strong>{fmtInt(data.online_curve.current)}</Text> · 峰值{' '}
                    <Text strong>{fmtInt(data.online_curve.peak)}</Text>
                  </Text>
                ) : null
              }
            >
              {(data?.online_curve?.points?.length || 0) > 0 ? (
                <ReactECharts option={onlineChartOption} style={{ height: 158 }} notMerge lazyUpdate />
              ) : (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无在线记录" />
              )}
            </Card>

            <Card
              size="small"
              className="cd-traffic-card"
              title="新增流量结构"
              extra={
                <Text type="secondary" className="mono" style={{ fontSize: 11 }}>
                  {traffic?.from_date ? `${traffic.from_date.slice(5)}~${traffic.to_date.slice(5)}` : ''}
                  {traffic?.total_users ? ` · ${fmtInt(traffic.total_users)}人` : ''}
                </Text>
              }
            >
              {traffic && traffic.items.length > 0 ? (
                <div className="cd-traffic-body">
                  <div className="cd-traffic-bar" aria-label="渠道流量分布条">
                    {traffic.items.map((item) => (
                      <Tooltip
                        key={item.channel_group}
                        title={`${item.label}：${fmtInt(item.users)} 人（${fmtPctRatio(item.share)}）`}
                      >
                        <div
                          className="cd-traffic-seg"
                          style={{
                            width: `${Math.max(2, item.share * 100)}%`,
                            backgroundColor: item.color,
                          }}
                        />
                      </Tooltip>
                    ))}
                  </div>
                  <div className="cd-traffic-list">
                    {traffic.items.slice(0, 5).map((item) => (
                      <div key={item.channel_group} className="cd-traffic-row">
                        <span className="cd-traffic-name">
                          <span className="cd-traffic-dot" style={{ backgroundColor: item.color }} />
                          <span>{item.label}</span>
                        </span>
                        <span className="cd-traffic-vals mono">
                          <span>{fmtInt(item.users)}</span>
                          <span className="cd-traffic-pct">{fmtPctRatio(item.share)}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="cd-traffic-empty">
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    近窗暂无四轨归因样本（需先在发行中心或定时任务回算归因，当前以自然量口径统计）
                  </Text>
                </div>
              )}
            </Card>
          </div>
        </Col>
      </Row>

      {/* ================================================================
          第三层：每日经营 × Cohort 留存与回本核心总表
         ================================================================ */}
      <Card
        title="每日经营与 Cohort 留存回本总表"
        extra={
          <Space size={10} wrap>
            <Segmented
              size="small"
              value={ledgerMode}
              onChange={(v) => setLedgerMode(v as LedgerMode)}
              options={[
                { label: '全量总表', value: 'all' },
                { label: '广告与变现', value: 'ad' },
                { label: '留存与回本', value: 'payback' },
              ]}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              近 {dailyRows.length} 天
              {mon?.settled_through_date ? ` · 结算截至 ${mon.settled_through_date.slice(5)}` : ''} · ROAS：
              {roasMult > 1 ? `含激励×${roasMult}` : '裸现金'}
            </Text>
          </Space>
        }
      >
        <Table<CoreDashboardDailyRow>
          rowKey="date_key"
          size="small"
          loading={fetching}
          dataSource={dailyRows}
          columns={activeLedgerColumns}
          pagination={false}
          scroll={{ x: ledgerMode === 'ad' ? 840 : ledgerMode === 'payback' ? 1240 : 1780 }}
          summary={() =>
            dailyRows.length > 0 ? (
              <Table.Summary fixed>
                <Table.Summary.Row className="cd-summary-row">
                  {activeLedgerColumns.map((col, idx) => {
                    const key = col.summaryKey;
                    if (key === 'date') {
                      return (
                        <Table.Summary.Cell key={key} index={idx}>
                          <Text strong>区间汇总</Text>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'dau') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <Tooltip title="日均 DAU"><span className="mono">{fmtInt(ledgerSummary.avgDau)}</span></Tooltip>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'new') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{fmtInt(ledgerSummary.sumNew)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'ad_users') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <Tooltip title="日均看广人数"><span className="mono">{fmtInt(ledgerSummary.avgAdUsers)}</span></Tooltip>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'ad_pen') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <span className="mono" style={ledgerSummary.avgAdPen !== null ? retentionBgStyle(ledgerSummary.avgAdPen / 100, 0.6, 0.4) : undefined}>
                            {ledgerSummary.avgAdPen !== null ? fmtPctVal(ledgerSummary.avgAdPen) : '—'}
                          </span>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'ad_shows') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <Tooltip title={`区间总曝光 ${fmtInt(ledgerSummary.sumAdShows)} 次 · 均 ${fmtNum(ledgerSummary.avgImpsPerDau, 1)} 次/人日`}>
                            <span className="mono">{fmtInt(ledgerSummary.sumAdShows)} ({fmtNum(ledgerSummary.avgImpsPerDau, 1)})</span>
                          </Tooltip>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'pub_exp') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <span className="mono" style={ledgerSummary.pubExpAvg !== null ? retentionBgStyle(ledgerSummary.pubExpAvg / 100, 0.8, 0.65) : undefined}>
                            {ledgerSummary.pubExpAvg !== null ? fmtPctVal(ledgerSummary.pubExpAvg) : '—'}
                          </span>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'spend') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.sumSpend > 0 ? fmtMoney(ledgerSummary.sumSpend) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'rev') {
                      return (
                        <Table.Summary.Cell key={key} index={idx} align="right">
                          <Tooltip title={ledgerSummary.settledCount > 0 ? `仅汇总已出账 ${ledgerSummary.settledCount} 天真实收入` : '区间内暂无已出账收入'}>
                            <span className="mono">{ledgerSummary.sumRev !== null ? fmtMoney(ledgerSummary.sumRev) : '未出账'}</span>
                          </Tooltip>
                        </Table.Summary.Cell>
                      );
                    }
                    if (key === 'cpi') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.cpi !== null ? fmtMoney(ledgerSummary.cpi) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'arpdau') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.arpdau !== null ? fmtMoney(ledgerSummary.arpdau, 3) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'ecpm') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.ecpm !== null ? fmtNum(ledgerSummary.ecpm, 1) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd1') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={retentionBgStyle(ledgerSummary.d1, 0.22, 0.14)}>{fmtPctRatio(ledgerSummary.d1)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd3') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={retentionBgStyle(ledgerSummary.d3, 0.12, 0.06)}>{fmtPctRatio(ledgerSummary.d3)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd7') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={retentionBgStyle(ledgerSummary.d7, 0.08, 0.04)}>{fmtPctRatio(ledgerSummary.d7)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd0_ltv') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.d0Ltv !== null ? fmtMoney(ledgerSummary.d0Ltv, 3) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd7_ltv') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.d7Ltv !== null ? fmtMoney(ledgerSummary.d7Ltv, 3) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd30_ltv') {
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono">{ledgerSummary.d30Ltv !== null ? fmtMoney(ledgerSummary.d30Ltv, 3) : '—'}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd0_roas') {
                      const v = ledgerSummary.d0Roas !== null ? ledgerSummary.d0Roas * roasMult : null;
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={roasStyle(v)}>{fmtPctRatio(v)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd3_roas') {
                      const v = ledgerSummary.d3Roas !== null ? ledgerSummary.d3Roas * roasMult : null;
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={roasStyle(v)}>{fmtPctRatio(v)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd7_roas') {
                      const v = ledgerSummary.d7Roas !== null ? ledgerSummary.d7Roas * roasMult : null;
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={roasStyle(v)}>{fmtPctRatio(v)}</span></Table.Summary.Cell>;
                    }
                    if (key === 'd30_roas') {
                      const v = ledgerSummary.d30Roas !== null ? ledgerSummary.d30Roas * roasMult : null;
                      return <Table.Summary.Cell key={key} index={idx} align="right"><span className="mono" style={roasStyle(v)}>{fmtPctRatio(v)}</span></Table.Summary.Cell>;
                    }
                    return (
                      <Table.Summary.Cell key={key} index={idx}>
                        <Text type="secondary" style={{ fontSize: 11 }}>加权汇总</Text>
                      </Table.Summary.Cell>
                    );
                  })}
                </Table.Summary.Row>
              </Table.Summary>
            ) : null
          }
        />
      </Card>
    </Space>
  );
}
