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
import { fetchJson } from '../fetchJson';
import { chartColors } from '../theme/chartPalette';
import { buildWindowQuery, type WindowValue } from '../timeWindow';

const { Text } = Typography;

type TrendView = 'scale' | 'monetization' | 'publishing';
type TrendSpan = 14 | 30;
type RoasMode = 'cash' | 'incentive';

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
}

function CoreMetricCell({ label, value, tooltip, sub, delta, badge, valueTone }: CoreMetricCellProps) {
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

  const [data, setData] = useState<CoreDashboardResponse | null>(null);
  const [fetching, setFetching] = useState(false);
  const [trendView, setTrendView] = useState<TrendView>('scale');
  const [trendSpan, setTrendSpan] = useState<TrendSpan>(14);
  const [roasMode, setRoasMode] = useState<RoasMode>('cash');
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

  // 核心经营趋势图（3 视角单卡切换）
  const trendChartOption = useMemo(() => {
    const labels = orderedDaily.map((r) => (r.is_today ? `${r.date_key.slice(5)} 今` : r.date_key.slice(5)));
    if (trendView === 'scale') {
      return {
        tooltip: { trigger: 'axis' as const },
        legend: { top: 4, data: ['DAU 活跃', 'DNU 新增', 'D1 次留(%)'] },
        grid: { left: 16, right: 20, top: 44, bottom: 24, containLabel: true },
        xAxis: { type: 'category' as const, data: labels },
        yAxis: [
          { type: 'value' as const, name: '人数', minInterval: 1 },
          {
            type: 'value' as const,
            name: '留存 %',
            min: 0,
            max: (val: { max: number }) => Math.max(40, Math.ceil((val.max || 0) / 10) * 10 + 10),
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

    if (trendView === 'monetization') {
      return {
        tooltip: { trigger: 'axis' as const },
        legend: { top: 4, data: ['结算日收入(元)', 'ARPDAU(元)', '真实eCPM(元)'] },
        grid: { left: 16, right: 64, top: 44, bottom: 24, containLabel: true },
        xAxis: { type: 'category' as const, data: labels },
        yAxis: [
          { type: 'value' as const, name: '收入(元)', min: 0 },
          {
            type: 'value' as const,
            name: 'ARPDAU',
            position: 'right' as const,
            min: 0,
            splitLine: { show: false },
            axisLabel: { formatter: (v: number) => `¥${v.toFixed(2)}` },
          },
          {
            type: 'value' as const,
            name: 'eCPM',
            position: 'right' as const,
            offset: 56,
            min: 0,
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
      tooltip: { trigger: 'axis' as const },
      legend: { top: 4, data: ['投放消耗(元)', '结算收入(元)', 'D0 ROAS(%)', 'D7 ROAS(%)'] },
      grid: { left: 16, right: 20, top: 44, bottom: 24, containLabel: true },
      xAxis: { type: 'category' as const, data: labels },
      yAxis: [
        { type: 'value' as const, name: '金额(元)', min: 0 },
        {
          type: 'value' as const,
          name: 'ROAS %',
          min: 0,
          splitLine: { show: false },
          axisLabel: { formatter: (v: number) => `${v}%` },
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
  }, [orderedDaily, trendView, roasMult]);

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
    const avgDau = dailyRows.reduce((s, r) => s + r.dau, 0) / count;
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
      sumNew,
      sumSpend,
      sumRev,
      settledCount: settledRows.length,
      cpi: sumSpend > 0 && sumNew > 0 ? sumSpend / sumNew : null,
      arpdau: sumRev !== null && settledActiveDays > 0 ? sumRev / settledActiveDays : null,
      ecpm: sumRev !== null && settledAdShows > 0 ? (sumRev / settledAdShows) * 1000 : null,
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

  const ledgerColumns: ColumnsType<CoreDashboardDailyRow> = useMemo(
    () => [
      {
        title: '日期',
        dataIndex: 'date_key',
        fixed: 'left',
        width: 102,
        render: (v: string, row) => (
          <Space size={4}>
            <span className="mono">{v.slice(5)}</span>
            {row.is_today && <Tag color="blue" style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 4px' }}>今</Tag>}
          </Space>
        ),
      },
      { title: 'DAU', dataIndex: 'dau', align: 'right', width: 68, render: (v: number) => fmtInt(v) },
      { title: '新增', dataIndex: 'new_users', align: 'right', width: 68, render: (v: number) => fmtInt(v) },
      {
        title: '消耗',
        dataIndex: 'spend_cny',
        align: 'right',
        width: 82,
        render: (v: number) => (v > 0 ? fmtMoney(v) : <Text type="secondary">—</Text>),
      },
      {
        title: '结算收入',
        dataIndex: 'revenue_cny',
        align: 'right',
        width: 92,
        render: (v: number | null, row) => {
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
                <span>
                  {fmtMoney(v)}
                  <Text type="secondary" style={{ fontSize: 10, marginLeft: 3 }}>内购</Text>
                </span>
              </Tooltip>
            );
          }
          return (
            <Tooltip title="官方流量主 T+1 结算真实收入（含真实内购）">
              <span>{fmtMoney(v)}</span>
            </Tooltip>
          );
        },
      },
      {
        title: 'CPI',
        align: 'right',
        width: 74,
        render: (_, r) => (r.cpi_cny !== null ? fmtMoney(r.cpi_cny, 2) : <Text type="secondary">—</Text>),
      },
      {
        title: 'ARPDAU',
        align: 'right',
        width: 82,
        render: (_, r) => (r.arpdau_cny !== null ? fmtMoney(r.arpdau_cny, 3) : <Text type="secondary">—</Text>),
      },
      {
        title: 'eCPM',
        align: 'right',
        width: 72,
        render: (_, r) => (r.ecpm_cny !== null ? fmtNum(r.ecpm_cny, 1) : <Text type="secondary">—</Text>),
      },
      {
        title: 'D1 留存',
        align: 'right',
        width: 82,
        render: (_, r) => {
          if (r.d1_retention === null) return <Text type="secondary">{r.is_today ? '—' : '未成熟'}</Text>;
          return (
            <span style={retentionBgStyle(r.d1_retention, 0.22, 0.14)}>
              {fmtPctRatio(r.d1_retention)}
              {r.d1_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
            </span>
          );
        },
      },
      {
        title: 'D3 留存',
        align: 'right',
        width: 78,
        render: (_, r) => {
          if (r.d3_retention === null) return <Text type="secondary">未成熟</Text>;
          return (
            <span style={retentionBgStyle(r.d3_retention, 0.12, 0.06)}>
              {fmtPctRatio(r.d3_retention)}
              {r.d3_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
            </span>
          );
        },
      },
      {
        title: 'D7 留存',
        align: 'right',
        width: 78,
        render: (_, r) => {
          if (r.d7_retention === null) return <Text type="secondary">未成熟</Text>;
          return (
            <span style={retentionBgStyle(r.d7_retention, 0.08, 0.04)}>
              {fmtPctRatio(r.d7_retention)}
              {r.d7_live && <Text type="secondary" style={{ fontSize: 10, marginLeft: 2 }}>实</Text>}
            </span>
          );
        },
      },
      {
        title: 'D0 LTV',
        align: 'right',
        width: 76,
        render: (_, r) => (r.d0_ltv_cny !== null ? fmtMoney(r.d0_ltv_cny, 3) : <Text type="secondary">—</Text>),
      },
      {
        title: 'D7 LTV',
        align: 'right',
        width: 76,
        render: (_, r) => (r.d7_ltv_cny !== null ? fmtMoney(r.d7_ltv_cny, 3) : <Text type="secondary">—</Text>),
      },
      {
        title: 'D30预估LTV',
        align: 'right',
        width: 92,
        render: (_, r) =>
          r.d30_projected_ltv_cny !== null ? fmtMoney(r.d30_projected_ltv_cny, 3) : <Text type="secondary">—</Text>,
      },
      {
        title: 'D0 ROAS',
        align: 'right',
        width: 82,
        render: (_, r) => {
          const val = r.d0_roas !== null ? r.d0_roas * roasMult : null;
          return val !== null ? <span style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
        },
      },
      {
        title: 'D3 ROAS',
        align: 'right',
        width: 82,
        render: (_, r) => {
          const val = r.d3_roas !== null ? r.d3_roas * roasMult : null;
          return val !== null ? <span style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
        },
      },
      {
        title: 'D7 ROAS',
        align: 'right',
        width: 82,
        render: (_, r) => {
          const val = r.d7_roas !== null ? r.d7_roas * roasMult : null;
          return val !== null ? <span style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
        },
      },
      {
        title: 'D30预估ROAS',
        align: 'right',
        width: 102,
        render: (_, r) => {
          const val = r.d30_projected_roas !== null ? r.d30_projected_roas * roasMult : null;
          return val !== null ? <span style={roasStyle(val)}>{fmtPctRatio(val)}</span> : <Text type="secondary">—</Text>;
        },
      },
      {
        title: '回本状态',
        width: 96,
        render: (_, r) => {
          const b = paybackBadge(r, roasMult);
          return <Tag color={b.color} style={{ margin: 0 }}>{b.label}</Tag>;
        },
      },
    ],
    [roasMult],
  );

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
  const hasUaFunnel = (pub?.ad_impressions ?? 0) > 0 || (pub?.ad_clicks ?? 0) > 0;
  const d0RoasVal = pub?.d0_roas !== null && pub?.d0_roas !== undefined ? pub.d0_roas * roasMult : null;
  const prevD0RoasVal = pub?.prev_d0_roas !== null && pub?.prev_d0_roas !== undefined ? pub.prev_d0_roas * roasMult : null;
  const d3RoasVal = pub?.d3_roas !== null && pub?.d3_roas !== undefined ? pub.d3_roas * roasMult : null;
  const d7RoasVal = pub?.d7_roas !== null && pub?.d7_roas !== undefined ? pub.d7_roas * roasMult : null;
  const d30RoasVal =
    pub?.d30_projected_roas !== null && pub?.d30_projected_roas !== undefined
      ? pub.d30_projected_roas * roasMult
      : null;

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
                        mon.ad_penetration_rate >= 65
                          ? '优秀'
                          : mon.ad_penetration_rate >= 45
                            ? '达标'
                            : '零广偏多',
                      tone: healthTone(mon.ad_penetration_rate, 65, 45),
                    }
                  : undefined
              }
              delta={computeDelta(mon?.ad_penetration_rate, mon?.prev_ad_penetration_rate, compareLabel)}
              sub={zeroAdPct !== null ? `零广告占比 ${zeroAdPct.toFixed(1)}%` : undefined}
              tooltip="看过 ≥1 次广告的日活人数 ÷ DAU。行业达标 ≥55%–65%，头部 ≥70%；若零广告占比 >50%，优先补充低门槛激励点位（倍速/里程碑/离线翻倍）。"
            />
            <CoreMetricCell
              label="DAU 人均展示"
              value={mon ? `${fmtNum(mon.imps_per_dau, 2)} 次` : '—'}
              delta={computeDelta(mon?.imps_per_dau, mon?.prev_imps_per_dau, compareLabel)}
              sub={`看广人均 ${fmtNum(mon?.imps_per_ad_user, 2)} 次`}
              tooltip="广告总曝光 ÷ 活跃人日（与看广人均展示并看，直接乘以 eCPM/1000 即得 ARPDAU）。"
            />
            <CoreMetricCell
              label="完播率 / 曝光率"
              value={mon ? `${fmtPctVal(mon.completion_rate)} / ${fmtPctVal(pubExpRate ?? mon.client_fill_rate)}` : '—'}
              badge={
                pubExpRate !== null && pubExpRate !== undefined && pubExpRate < 65
                  ? { label: '双加载预警', tone: 'bad' }
                  : mon && mon.completion_rate > 0 && mon.completion_rate < 85
                    ? { label: '完播偏低', tone: 'warn' }
                    : undefined
              }
              sub={
                pubExpRate !== null && pubExpRate !== undefined
                  ? `流量主 ${pubExpRate.toFixed(1)}% · 端填充 ${fmtPctVal(mon?.client_fill_rate)}`
                  : `端填充 ${fmtPctVal(mon?.client_fill_rate)} (${fmtInt(mon?.ad_request_cnt)} 请求)`
              }
              tooltip="激励视频完播率（健康线 ≥85%–90%）与流量主曝光率（健康线 ≥80%–85%，<65% 通常为 SDK 重复请求浪费）。"
            />
          </div>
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
                sub={`D0 ${fmtMoney(pub?.ltv_d0, 2)} · D3 ${fmtMoney(pub?.ltv_d3, 2)} · D14 ${fmtMoney(pub?.ltv_d14, 2)}`}
                tooltip="新增队列累计人均贡献（LTV 爬坡）：按队列新增人数加权，优先使用流量主分广告位真实 eCPM 校准。"
              />
            )}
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
          <Space size={8} wrap>
            <Text type="secondary" style={{ fontSize: 12 }}>
              近 {dailyRows.length} 天
              {mon?.settled_through_date ? ` · 结算截至 ${mon.settled_through_date.slice(5)}` : ''} · ROAS 口径：
              {roasMult > 1 ? `含微信 180 天激励 ×${roasMult}` : '裸现金'}
            </Text>
          </Space>
        }
      >
        <Table<CoreDashboardDailyRow>
          rowKey="date_key"
          size="small"
          loading={fetching}
          dataSource={dailyRows}
          columns={ledgerColumns}
          pagination={false}
          scroll={{ x: 1520 }}
          summary={() =>
            dailyRows.length > 0 ? (
              <Table.Summary fixed>
                <Table.Summary.Row className="cd-summary-row">
                  <Table.Summary.Cell index={0}>
                    <Text strong>区间汇总</Text>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={1} align="right">
                    <Tooltip title="日均 DAU">
                      <span className="mono">{fmtInt(ledgerSummary.avgDau)}</span>
                    </Tooltip>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={2} align="right">
                    <span className="mono">{fmtInt(ledgerSummary.sumNew)}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={3} align="right">
                    <span className="mono">{ledgerSummary.sumSpend > 0 ? fmtMoney(ledgerSummary.sumSpend) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={4} align="right">
                    <Tooltip title={ledgerSummary.settledCount > 0 ? `仅汇总已出账 ${ledgerSummary.settledCount} 天真实收入` : '区间内暂无已出账收入'}>
                      <span className="mono">{ledgerSummary.sumRev !== null ? fmtMoney(ledgerSummary.sumRev) : '未出账'}</span>
                    </Tooltip>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={5} align="right">
                    <span className="mono">{ledgerSummary.cpi !== null ? fmtMoney(ledgerSummary.cpi) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={6} align="right">
                    <span className="mono">{ledgerSummary.arpdau !== null ? fmtMoney(ledgerSummary.arpdau, 3) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={7} align="right">
                    <span className="mono">{ledgerSummary.ecpm !== null ? fmtNum(ledgerSummary.ecpm, 1) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={8} align="right">
                    <span className="mono" style={retentionBgStyle(ledgerSummary.d1, 0.22, 0.14)}>
                      {fmtPctRatio(ledgerSummary.d1)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={9} align="right">
                    <span className="mono" style={retentionBgStyle(ledgerSummary.d3, 0.12, 0.06)}>
                      {fmtPctRatio(ledgerSummary.d3)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={10} align="right">
                    <span className="mono" style={retentionBgStyle(ledgerSummary.d7, 0.08, 0.04)}>
                      {fmtPctRatio(ledgerSummary.d7)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={11} align="right">
                    <span className="mono">{ledgerSummary.d0Ltv !== null ? fmtMoney(ledgerSummary.d0Ltv, 3) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={12} align="right">
                    <span className="mono">{ledgerSummary.d7Ltv !== null ? fmtMoney(ledgerSummary.d7Ltv, 3) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={13} align="right">
                    <span className="mono">{ledgerSummary.d30Ltv !== null ? fmtMoney(ledgerSummary.d30Ltv, 3) : '—'}</span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={14} align="right">
                    <span className="mono" style={roasStyle(ledgerSummary.d0Roas !== null ? ledgerSummary.d0Roas * roasMult : null)}>
                      {fmtPctRatio(ledgerSummary.d0Roas !== null ? ledgerSummary.d0Roas * roasMult : null)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={15} align="right">
                    <span className="mono" style={roasStyle(ledgerSummary.d3Roas !== null ? ledgerSummary.d3Roas * roasMult : null)}>
                      {fmtPctRatio(ledgerSummary.d3Roas !== null ? ledgerSummary.d3Roas * roasMult : null)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={16} align="right">
                    <span className="mono" style={roasStyle(ledgerSummary.d7Roas !== null ? ledgerSummary.d7Roas * roasMult : null)}>
                      {fmtPctRatio(ledgerSummary.d7Roas !== null ? ledgerSummary.d7Roas * roasMult : null)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={17} align="right">
                    <span className="mono" style={roasStyle(ledgerSummary.d30Roas !== null ? ledgerSummary.d30Roas * roasMult : null)}>
                      {fmtPctRatio(ledgerSummary.d30Roas !== null ? ledgerSummary.d30Roas * roasMult : null)}
                    </span>
                  </Table.Summary.Cell>
                  <Table.Summary.Cell index={18}>
                    <Text type="secondary" style={{ fontSize: 11 }}>加权汇总</Text>
                  </Table.Summary.Cell>
                </Table.Summary.Row>
              </Table.Summary>
            ) : null
          }
        />
      </Card>
    </Space>
  );
}
