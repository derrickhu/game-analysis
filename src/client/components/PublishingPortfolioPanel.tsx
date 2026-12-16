import { useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowDownOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  ClockCircleOutlined,
  CompassOutlined,
  FireOutlined,
  FundOutlined,
  QuestionCircleOutlined,
  SafetyCertificateOutlined,
  SearchOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';

import {
  CHANNEL_GROUP_META,
  type PortfolioExposureVerdict,
  type PublishingPortfolioGameRow,
  type PublishingPortfolioResponse,
  type StudioAutopilotBriefResponse,
} from '../../shared/publishing';
import {
  buildPublishingNextSteps,
  evaluatePaidUaReadiness,
  pickDefaultTrendView,
  type PublishingPillarKey,
} from '../../shared/publishing-executive-summary';
import { AnalyticsChart } from './AnalyticsChart';
import { GameIcon } from './GameIcon';
import { PublishingExposureFunnelCard } from './PublishingExposureFunnelCard';

const { Text, Title } = Typography;

interface Props {
  portfolio: PublishingPortfolioResponse | null;
  brief: StudioAutopilotBriefResponse | null;
  loading: boolean;
  onDrillGame: (gameKey: string, targetTab?: string) => void;
  onNavigatePillar: (pillar: PublishingPillarKey, opts?: { subTab?: string; gameKey?: string }) => void;
}

const VERDICT_STYLE: Record<PortfolioExposureVerdict, { color: string }> = {
  scale_now: { color: 'success' },
  fix_monetization: { color: 'warning' },
  cold_start: { color: 'processing' },
  watch: { color: 'default' },
};

const STEP_ACCENT: Record<string, string> = {
  success: '#10b981',
  warning: '#f59e0b',
  processing: '#38bdf8',
  error: '#ef4444',
};

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtDelta(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) {
    return (
      <Text type="secondary" style={{ fontSize: 11 }}>
        环比 —
      </Text>
    );
  }
  if (v > 5) {
    return (
      <Text style={{ fontSize: 11, color: '#10b981', fontWeight: 600 }}>
        <ArrowUpOutlined /> 起量
      </Text>
    );
  }
  const pct = (Math.abs(v) * 100).toFixed(0);
  if (v > 0.01) {
    return (
      <Text style={{ fontSize: 11, color: '#10b981', fontWeight: 600 }}>
        <ArrowUpOutlined /> {pct}%
      </Text>
    );
  }
  if (v < -0.01) {
    return (
      <Text style={{ fontSize: 11, color: '#f87171', fontWeight: 600 }}>
        <ArrowDownOutlined /> {pct}%
      </Text>
    );
  }
  return (
    <Text type="secondary" style={{ fontSize: 11 }}>
      持平
    </Text>
  );
}

/**
 * 发行总览（老板 5 秒指挥舱）：
 * 1. 下一步去哪做：一句全局结论 + 最多 3 张去重后的优先行动卡（一键直达目标板块）；
 * 2. 4 张不重复北极星卡：新增（含今日实时）/ 最大渠道与搜一搜 / 实结收入与百人产值 / 买量 OK 与否；
 * 3. 2 张统一主图：趋势图（按日 / 48h 脉冲一键切换，不堆两张图）+ 唯一渠道来源分布图；
 * 4. 15 游发行优先级总表：一眼分出主力放大、先调变现、冷启待点火。
 */
export function PublishingPortfolioPanel({
  portfolio,
  brief,
  loading,
  onDrillGame,
  onNavigatePillar,
}: Props) {
  const [verdictFilter, setVerdictFilter] = useState<'all' | PortfolioExposureVerdict>('all');
  const [trendView, setTrendView] = useState<'daily' | 'hourly'>(() =>
    pickDefaultTrendView(portfolio?.window_days),
  );
  const [sourceViewMode, setSourceViewMode] = useState<'group' | 'granular'>('group');

  useEffect(() => {
    setTrendView(pickDefaultTrendView(portfolio?.window_days));
  }, [portfolio?.window_days]);

  const s = portfolio?.summary;
  const pulse = portfolio?.realtime_pulse;
  const games = portfolio?.games || [];

  const uaVerdict = useMemo(() => evaluatePaidUaReadiness(portfolio, brief), [portfolio, brief]);
  const nextSteps = useMemo(() => buildPublishingNextSteps(portfolio, brief), [portfolio, brief]);

  const todayPulseByGame = useMemo(() => {
    const map = new Map<string, { todayNew: number; todaySearch: number }>();
    for (const row of pulse?.game_pulse_48h || []) {
      map.set(row.game_key, { todayNew: row.today_new, todaySearch: row.today_wx_search });
    }
    return map;
  }, [pulse?.game_pulse_48h]);

  const topChannel = useMemo(() => {
    const list = [...(portfolio?.channel_breakdown || [])]
      .filter((r) => r.new_users > 0)
      .sort((a, b) => b.new_users - a.new_users);
    return list[0] || null;
  }, [portfolio?.channel_breakdown]);

  const filteredGames = useMemo(() => {
    if (verdictFilter === 'all') return games;
    return games.filter((g) => g.exposure_verdict === verdictFilter);
  }, [games, verdictFilter]);

  // 趋势视角 A：按日新增 vs 每日实结收入（7/14/30天默认）
  const dailyTrendOption = useMemo(() => {
    const rows = portfolio?.daily_series || [];
    if (!rows.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const r = rows[params?.[0]?.dataIndex ?? 0];
          if (!r) return '';
          return [
            `<strong>${r.date_key}</strong>`,
            `新增玩家：<b>${r.new_users.toLocaleString()} 人</b>（活跃 ${r.active_users.toLocaleString()} 人）`,
            `实结收入：<b>¥${r.real_revenue_cny.toFixed(2)}</b>（微信 ¥${r.wechat_revenue_cny.toFixed(2)} · 抖音 ¥${r.douyin_revenue_cny.toFixed(2)}）`,
            r.total_cost_cny > 0 ? `当日推广花费：¥${r.total_cost_cny.toFixed(2)}` : '当日买量花费：¥0',
          ].join('<br/>');
        },
      },
      legend: { top: 0, data: ['每日新增(人)', '实结收入(¥)'] },
      grid: { left: 44, right: 50, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.date_key.slice(5)),
        axisLabel: { fontSize: 11 },
      },
      yAxis: [
        { type: 'value', minInterval: 1 },
        { type: 'value', axisLabel: { formatter: '¥{value}' } },
      ],
      series: [
        {
          name: '每日新增(人)',
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { borderRadius: [5, 5, 0, 0], color: '#3b82f6' },
          data: rows.map((r) => r.new_users),
        },
        {
          name: '实结收入(¥)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          areaStyle: { color: 'rgba(16, 185, 129, 0.10)' },
          data: rows.map((r) => r.real_revenue_cny),
        },
      ],
    };
  }, [portfolio?.daily_series]);

  // 趋势视角 B：近 48h 按小时实时新增 & 主动搜一搜脉冲（清晰仅保留 2 条核心曲线）
  const hourlyPulseOption = useMemo(() => {
    const rows = pulse?.hourly_series || [];
    if (!rows.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const r = rows[params?.[0]?.dataIndex ?? 0];
          if (!r) return '';
          return [
            `<strong>${r.label} (${r.hour_key})</strong>`,
            `全游新增：<b>${r.new_users} 人</b>`,
            `主动搜一搜：<b>${r.wx_search_users} 人</b>`,
            r.creator_or_code_users > 0 ? `视频号/口令精准：<b>${r.creator_or_code_users} 人</b>` : '',
            r.cps_matrix_users > 0 ? `CPS/矩阵互推：<b>${r.cps_matrix_users} 人</b>` : '',
          ]
            .filter(Boolean)
            .join('<br/>');
        },
      },
      legend: { top: 0, data: ['每小时新增(人)', '主动搜一搜(人)'] },
      grid: { left: 40, right: 20, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.label),
        axisLabel: { fontSize: 10, interval: Math.max(1, Math.floor(rows.length / 8)) },
      },
      yAxis: { type: 'value', minInterval: 1 },
      series: [
        {
          name: '每小时新增(人)',
          type: 'bar',
          barMaxWidth: 14,
          itemStyle: { borderRadius: [4, 4, 0, 0], color: 'rgba(59, 130, 246, 0.72)' },
          data: rows.map((r) => r.new_users),
        },
        {
          name: '主动搜一搜(人)',
          type: 'line',
          smooth: true,
          symbolSize: 5,
          lineStyle: { width: 2.5, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          data: rows.map((r) => r.wx_search_users),
        },
      ],
    };
  }, [pulse?.hourly_series]);

  // 右图：唯一渠道来源分布图（7大渠道 / 细分10源一键切换）
  const channelGroupOption = useMemo(() => {
    const rows = [...(portfolio?.channel_breakdown || [])]
      .filter((r) => r.new_users > 0 || r.cost_cny > 0)
      .sort((a, b) => a.new_users - b.new_users);
    if (!rows.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const r = rows[params?.[0]?.dataIndex ?? 0];
          if (!r) return '';
          const meta = CHANNEL_GROUP_META[r.channel_group];
          return [
            `<strong>${r.label}</strong>`,
            `<span style="color:#94a3b8">${meta?.description || ''}</span>`,
            `新增玩家：<b>${r.new_users.toLocaleString()} 人</b>（占比 ${(r.share_pct * 100).toFixed(1)}%）`,
            `渠道投入：¥${r.cost_cny.toFixed(2)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 96, right: 86, top: 10, bottom: 22 },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: rows.map((r) => r.short_label),
        axisLabel: { fontSize: 12 },
      },
      series: [
        {
          name: '新增玩家',
          type: 'bar',
          barMaxWidth: 20,
          label: {
            show: true,
            position: 'right',
            fontSize: 11,
            formatter: (p: { dataIndex: number }) => {
              const row = rows[p.dataIndex];
              if (!row) return '';
              return `${row.new_users.toLocaleString()}人 (${(row.share_pct * 100).toFixed(0)}%)`;
            },
          },
          data: rows.map((r) => ({
            value: r.new_users,
            itemStyle: { borderRadius: [0, 6, 6, 0], color: r.color || '#3b82f6' },
          })),
        },
      ],
    };
  }, [portfolio?.channel_breakdown]);

  const granularSourceOption = useMemo(() => {
    const rows = [...(portfolio?.granular_sources || [])]
      .filter((r) => r.new_users > 0)
      .sort((a, b) => a.new_users - b.new_users);
    if (!rows.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const r = rows[params?.[0]?.dataIndex ?? 0];
          if (!r) return '';
          const topHtml = r.top_games.length
            ? `<div style="margin-top:4px;color:#94a3b8">主要流入：${r.top_games
                .map((g) => `${g.display_name}(${g.users}人)`)
                .join('、')}</div>`
            : '';
          return [
            `<strong>${r.label}</strong>`,
            `<span style="color:#94a3b8">${r.description}</span>`,
            `新增玩家：<b>${r.new_users.toLocaleString()} 人</b>（占比 ${(r.share_pct * 100).toFixed(1)}%）`,
            topHtml,
          ].join('<br/>');
        },
      },
      grid: { left: 104, right: 86, top: 10, bottom: 22 },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: rows.map((r) => r.short_label),
        axisLabel: { fontSize: 12 },
      },
      series: [
        {
          name: '细分来源新增',
          type: 'bar',
          barMaxWidth: 18,
          label: {
            show: true,
            position: 'right',
            fontSize: 11,
            formatter: (p: { dataIndex: number }) => {
              const row = rows[p.dataIndex];
              if (!row) return '';
              return `${row.new_users.toLocaleString()}人 (${(row.share_pct * 100).toFixed(0)}%)`;
            },
          },
          data: rows.map((r) => ({
            value: r.new_users,
            itemStyle: { borderRadius: [0, 6, 6, 0], color: r.color || '#3b82f6' },
          })),
        },
      ],
    };
  }, [portfolio?.granular_sources]);

  const tableCols: ColumnsType<PublishingPortfolioGameRow> = [
    {
      title: '游戏',
      dataIndex: 'display_name',
      width: 195,
      fixed: 'left',
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <div>
            <div style={{ fontWeight: 600, lineHeight: 1.3 }}>{r.display_name}</div>
            <Space size={4} wrap>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.galaxy_label}
              </Text>
              {r.pending_video_reviews > 0 && (
                <Tag color="gold" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                  {r.pending_video_reviews}待审
                </Tag>
              )}
            </Space>
          </div>
        </Space>
      ),
    },
    {
      title: '发行阶段',
      dataIndex: 'exposure_verdict',
      width: 122,
      render: (_, r) => {
        const st = VERDICT_STYLE[r.exposure_verdict];
        return (
          <Tooltip title={r.verdict_reason}>
            <Tag color={st.color} style={{ margin: 0, fontWeight: 600, cursor: 'help' }}>
              {r.verdict_label}
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '新增（窗口 / 今日）',
      dataIndex: 'new_users',
      width: 145,
      align: 'right',
      sorter: (a, b) => a.new_users - b.new_users,
      render: (_, r) => {
        const tp = todayPulseByGame.get(r.game_key);
        return (
          <div>
            <Space size={6}>
              <Text strong>{r.new_users.toLocaleString()} 人</Text>
              {tp && tp.todayNew > 0 && (
                <Tag color="cyan" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                  今+{tp.todayNew}
                </Tag>
              )}
            </Space>
            <div>
              <Text type="secondary" style={{ fontSize: 11 }}>
                日均 {r.avg_daily_new} ·{' '}
              </Text>
              {fmtDelta(r.new_users_delta_pct)}
            </div>
          </div>
        );
      },
    },
    {
      title: '次留 D1',
      dataIndex: 'd1_retention_rate',
      width: 88,
      align: 'right',
      sorter: (a, b) => (a.d1_retention_rate ?? -1) - (b.d1_retention_rate ?? -1),
      render: (v: number | null) => {
        if (v === null) return <Text type="secondary">—</Text>;
        const color = v >= 0.25 ? '#10b981' : v >= 0.15 ? '#f59e0b' : '#f87171';
        return (
          <Text strong style={{ color }}>
            {fmtPct(v)}
          </Text>
        );
      },
    },
    {
      title: (
        <Tooltip title="优先展示微信+抖音真实结算广告收入（绿色）；尚无结算数据时以灰字「估」标示基于广告曝光的估算参考值">
          <span>
            实结收入 / 百人产值 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'total_revenue_cny',
      width: 158,
      align: 'right',
      sorter: (a, b) => (a.rev_per_100_new_cny ?? -1) - (b.rev_per_100_new_cny ?? -1),
      render: (_, r) => (
        <div>
          {r.revenue_source === 'real' ? (
            <Text strong style={{ color: '#10b981' }}>
              ¥{r.real_revenue_cny.toFixed(2)}
            </Text>
          ) : r.revenue_source === 'estimated' ? (
            <Text type="secondary">估 ¥{r.estimated_revenue_cny.toFixed(2)}</Text>
          ) : (
            <Text type="secondary">¥0.00</Text>
          )}
          <div>
            {r.rev_per_100_new_cny !== null ? (
              <Text
                style={{
                  fontSize: 11,
                  color:
                    r.rev_per_100_new_cny >= 8
                      ? '#10b981'
                      : r.rev_per_100_new_cny >= 5
                        ? '#38bdf8'
                        : '#f59e0b',
                }}
              >
                ¥{r.rev_per_100_new_cny.toFixed(1)} / 百人
              </Text>
            ) : (
              <Text type="secondary" style={{ fontSize: 11 }}>
                样本不足
              </Text>
            )}
          </div>
        </div>
      ),
    },
    {
      title: '最大渠道来源',
      dataIndex: 'dominant_channel_label',
      width: 150,
      render: (_, r) => {
        if (r.new_users === 0 && r.dominant_channel_share === null) {
          return <Text type="secondary">—</Text>;
        }
        const color = CHANNEL_GROUP_META[r.dominant_channel_group]?.color || '#64748b';
        return (
          <Space size={6}>
            <span
              style={{
                display: 'inline-block',
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: color,
              }}
            />
            <Text style={{ fontSize: 12 }}>
              {r.dominant_channel_label}
              {r.dominant_channel_share !== null ? ` ${(r.dominant_channel_share * 100).toFixed(0)}%` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 148,
      fixed: 'right',
      render: (_, r) => (
        <Space size={4}>
          <Button
            type="link"
            size="small"
            style={{ padding: '0 4px' }}
            onClick={(e) => {
              e.stopPropagation();
              onNavigatePillar('content', { subTab: 'dispatch', gameKey: r.game_key });
            }}
          >
            内容
          </Button>
          <Button
            type="link"
            size="small"
            style={{ padding: '0 4px', fontWeight: 600 }}
            onClick={(e) => {
              e.stopPropagation();
              onDrillGame(r.game_key);
            }}
          >
            深挖 <ArrowRightOutlined />
          </Button>
        </Space>
      ),
    },
  ];

  const lastSyncLabel = pulse?.last_event_ts
    ? dayjs(pulse.last_event_ts).format('MM-DD HH:mm')
    : '同步中';
  const todaySameHourDelta =
    pulse && pulse.yesterday_same_hour_new_users >= 3
      ? (pulse.today_new_users - pulse.yesterday_same_hour_new_users) /
        pulse.yesterday_same_hour_new_users
      : null;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 1) 下一步行动指令条：一句全局判断 + 最多 3 张清晰行动卡 */}
      <Card
        size="small"
        loading={loading && !portfolio}
        style={{
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.94), rgba(22, 34, 58, 0.88))',
          borderColor: 'rgba(56, 189, 248, 0.28)',
        }}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col xs={24} lg={17}>
              <Space size={8} wrap>
                <ThunderboltOutlined style={{ color: '#38bdf8', fontSize: 16 }} />
                <Text strong style={{ fontSize: 15 }}>
                  {portfolio?.headline?.title || '正在汇总全公司发行状态与下一步建议…'}
                </Text>
              </Space>
              {portfolio?.headline?.detail && (
                <div style={{ marginTop: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {portfolio.headline.detail}
                  </Text>
                </div>
              )}
            </Col>
            <Col xs={24} lg={7} style={{ textAlign: 'right' }}>
              <Space size={6} wrap>
                <Tag color="green" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>
                  实时 {lastSyncLabel}
                </Tag>
                {pulse?.scene_coverage_48h !== null && pulse?.scene_coverage_48h !== undefined && (
                  <Tooltip title={`近 48h 场景识别覆盖率（缺失 ${pulse.missing_scene_users_48h} 人）`}>
                    <Tag color={pulse.scene_coverage_48h >= 0.85 ? 'cyan' : 'orange'} style={{ margin: 0 }}>
                      来源识别 {(pulse.scene_coverage_48h * 100).toFixed(0)}%
                    </Tag>
                  </Tooltip>
                )}
              </Space>
            </Col>
          </Row>

          {nextSteps.length > 0 && (
            <Row gutter={[12, 12]}>
              {nextSteps.map((step, idx) => {
                const accent = STEP_ACCENT[step.tone] || '#38bdf8';
                return (
                  <Col xs={24} md={8} key={step.id}>
                    <div
                      style={{
                        height: '100%',
                        padding: '12px 14px',
                        borderRadius: 10,
                        background: 'rgba(10, 16, 30, 0.72)',
                        border: '1px solid rgba(148, 163, 184, 0.18)',
                        borderLeft: `3px solid ${accent}`,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        <Row justify="space-between" align="middle">
                          <Space size={6}>
                            <Tag
                              color={step.priority === 'P0' ? 'red' : step.priority === 'P1' ? 'gold' : 'blue'}
                              style={{ margin: 0, fontWeight: 700, fontSize: 11 }}
                            >
                              下一步 {idx + 1}
                            </Tag>
                            <Tag color={step.tone} style={{ margin: 0, fontSize: 11 }}>
                              {step.tag}
                            </Tag>
                          </Space>
                          <Button
                            type="link"
                            size="small"
                            style={{ padding: 0, fontWeight: 600, fontSize: 12 }}
                            onClick={() =>
                              step.targetPillar === 'single' && step.targetGameKey
                                ? onDrillGame(step.targetGameKey)
                                : onNavigatePillar(step.targetPillar, {
                                    subTab: step.targetSubTab,
                                    gameKey: step.targetGameKey,
                                  })
                            }
                          >
                            {step.ctaLabel} <ArrowRightOutlined />
                          </Button>
                        </Row>
                        <Text strong style={{ fontSize: 13 }}>
                          {step.title}
                        </Text>
                        <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.5 }}>
                          {step.detail}
                        </Text>
                      </Space>
                    </div>
                  </Col>
                );
              })}
            </Row>
          )}
        </Space>
      </Card>

      {/* 2) 4 张唯一核心北极星卡（窗口 + 今日实时合一，不重复堆砌） */}
      <Row gutter={[12, 12]}>
        <Col xs={24} sm={12} lg={6}>
          <Card size="small" loading={loading && !portfolio} style={{ height: '100%' }}>
            <Statistic
              title={
                <Space size={6}>
                  <span>窗口新增玩家</span>
                  {fmtDelta(s?.new_users_delta_pct)}
                </Space>
              }
              value={s?.total_new_users ?? 0}
              suffix="人"
              valueStyle={{ color: '#38bdf8' }}
            />
            <div style={{ marginTop: 6, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                今日实时 <Text strong style={{ color: '#e2e8f0' }}>{pulse?.today_new_users ?? 0}</Text> 人（昨同时段 {pulse?.yesterday_same_hour_new_users ?? 0}）
              </Text>
              {fmtDelta(todaySameHourDelta)}
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" loading={loading && !portfolio} style={{ height: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Text type="secondary" style={{ fontSize: 13 }}>
                主力来源 & 主动搜一搜
              </Text>
              <Button
                type="link"
                size="small"
                style={{ padding: 0, fontSize: 12 }}
                onClick={() => onNavigatePillar('acquisition', { subTab: 'sources' })}
              >
                渠道明细 →
              </Button>
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.35, color: '#10b981' }}>
              {topChannel
                ? `${topChannel.short_label} ${(topChannel.share_pct * 100).toFixed(0)}%`
                : '等待归因数据'}
            </div>
            <div style={{ marginTop: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                <SearchOutlined style={{ color: '#10b981', marginRight: 4 }} />
                今日搜一搜 <Text strong style={{ color: '#e2e8f0' }}>{pulse?.today_wx_search_users ?? 0}</Text> 人 / 昨{' '}
                {pulse?.yesterday_wx_search_users ?? 0} 人
              </Text>
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card size="small" loading={loading && !portfolio} style={{ height: '100%' }}>
            <Statistic
              title={
                <Tooltip title="所选窗口内全公司微信+抖音真实结算广告收入；右侧显示每拉 100 名新客的平均变现效率">
                  <span>
                    全公司实结收入 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={s?.real_revenue_cny ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#10b981' }}
            />
            <div style={{ marginTop: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {s?.avg_rev_per_100_new_cny !== null && s?.avg_rev_per_100_new_cny !== undefined
                  ? `均 ¥${s.avg_rev_per_100_new_cny.toFixed(1)}/百新客 · `
                  : ''}
                今日估收 ¥{(pulse?.today_estimated_rev_cny ?? 0).toFixed(2)}
              </Text>
            </div>
          </Card>
        </Col>

        <Col xs={24} sm={12} lg={6}>
          <Card
            size="small"
            loading={loading && !portfolio}
            style={{
              height: '100%',
              borderColor:
                uaVerdict.tone === 'success'
                  ? 'rgba(16, 185, 129, 0.45)'
                  : uaVerdict.tone === 'error'
                    ? 'rgba(239, 68, 68, 0.45)'
                    : uaVerdict.tone === 'processing'
                      ? 'rgba(56, 189, 248, 0.45)'
                      : undefined,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <Space size={4}>
                <SafetyCertificateOutlined style={{ color: '#a78bfa' }} />
                <Text type="secondary" style={{ fontSize: 13 }}>
                  内容买量状态
                </Text>
              </Space>
              <Button
                type="link"
                size="small"
                style={{ padding: 0, fontSize: 12 }}
                onClick={() => onNavigatePillar('acquisition', { subTab: 'ua_readiness' })}
              >
                买量评估 →
              </Button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4, flexWrap: 'wrap' }}>
              <Tag
                color={uaVerdict.tone}
                style={{ margin: 0, fontSize: 13, fontWeight: 700, padding: '2px 8px' }}
              >
                {uaVerdict.badgeLabel}
              </Tag>
              {uaVerdict.totalSpendCny > 0 && (
                <Text strong style={{ fontSize: 15 }}>
                  ¥{uaVerdict.totalSpendCny.toFixed(0)}
                </Text>
              )}
            </div>
            <div style={{ marginTop: 6 }}>
              <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: uaVerdict.detail }}>
                {uaVerdict.totalSpendCny > 0
                  ? uaVerdict.headline
                  : uaVerdict.readyGamesCount > 0 && uaVerdict.bestBreakevenCpi !== null
                    ? `${uaVerdict.topCandidateName} 回本 CPI ≤ ¥${uaVerdict.bestBreakevenCpi.toFixed(2)}`
                    : `待审内容 ${s?.pending_video_reviews ?? 0} 条 · 累计内容播 ${((s?.official_video_plays ?? 0) + (s?.cps_sv_plays ?? 0)).toLocaleString()}`}
              </Text>
            </div>
          </Card>
        </Col>
      </Row>

      {/* 3) 统一双栏主图：趋势（日 / 48h 脉冲单图切换）+ 渠道来源分布（大类 / 细分单图切换） */}
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={14}>
          <Card
            size="small"
            loading={loading && !portfolio}
            title={
              <Space size={8} wrap>
                <FundOutlined style={{ color: '#38bdf8' }} />
                <span>{trendView === 'daily' ? '新增与实结收入日趋势' : '近 48h 按小时实时脉冲'}</span>
                <Tag color="blue" style={{ margin: 0 }}>
                  {trendView === 'daily'
                    ? portfolio
                      ? `${portfolio.from_date} ~ ${portfolio.to_date}`
                      : '加载中'
                    : '今天 + 昨天'}
                </Tag>
              </Space>
            }
            extra={
              <Segmented
                size="small"
                value={trendView}
                onChange={(v) => setTrendView(v as 'daily' | 'hourly')}
                options={[
                  { label: '按日趋势', value: 'daily' },
                  { label: '48h 实时', value: 'hourly' },
                ]}
              />
            }
          >
            <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>
              {trendView === 'daily'
                ? '怎么看：蓝柱看获客量级，绿线看 T+1 财务实结收入；两条线同步抬升说明渠道质量健康。'
                : '怎么看：蓝柱为每小时新增，绿线为微信主动搜一搜；发完短视频/投放后 15 分钟看绿线是否抬头。'}
            </Text>
            {trendView === 'daily' ? (
              dailyTrendOption ? (
                <AnalyticsChart option={dailyTrendOption} height={240} />
              ) : (
                <Empty description="所选窗口暂无按日趋势数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )
            ) : hourlyPulseOption ? (
              <AnalyticsChart option={hourlyPulseOption} height={240} />
            ) : (
              <Empty description="近 48h 暂无按小时实时数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>

        <Col xs={24} lg={10}>
          <Card
            size="small"
            loading={loading && !portfolio}
            title={
              <Space size={8}>
                <CompassOutlined style={{ color: '#10b981' }} />
                <span>各渠道新客来源分布</span>
              </Space>
            }
            extra={
              <Segmented
                size="small"
                value={sourceViewMode}
                onChange={(v) => setSourceViewMode(v as 'group' | 'granular')}
                options={[
                  { label: '7 大渠道', value: 'group' },
                  { label: '细分 10 源', value: 'granular' },
                ]}
              />
            }
          >
            <Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>
              怎么看：占比越长代表当前主力进量口；悬停可看流入哪款游戏及对应渠道花费。
            </Text>
            {sourceViewMode === 'group' ? (
              channelGroupOption ? (
                <AnalyticsChart option={channelGroupOption} height={240} />
              ) : (
                <Empty description="所选窗口暂无渠道来源数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
              )
            ) : granularSourceOption ? (
              <AnalyticsChart option={granularSourceOption} height={240} />
            ) : (
              <Empty description="所选窗口暂无细分来源数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>
      </Row>

      {/* 3.5) M8.3 五平台曝光 → 48h 搜一搜进游脉冲 × 6 大爆款基因赛马榜 */}
      <PublishingExposureFunnelCard
        onDrillGame={onDrillGame}
        onNavigatePillar={onNavigatePillar}
      />

      {/* 4) 全公司 15 游发行优先级总表 */}
      <Card
        size="small"
        title={
          <Space wrap size={8}>
            <FireOutlined style={{ color: '#f97316' }} />
            <Title level={5} style={{ margin: 0 }}>
              全公司 {games.length} 游发行优先级名单
            </Title>
            <Badge
              count={`主力 ${s?.scale_now_count ?? 0}`}
              style={{ backgroundColor: '#10b981', fontSize: 11 }}
            />
            <Badge
              count={`调变现 ${s?.fix_monetization_count ?? 0}`}
              style={{ backgroundColor: '#f59e0b', fontSize: 11 }}
            />
            <Badge
              count={`冷启 ${s?.cold_start_count ?? 0}`}
              style={{ backgroundColor: '#3b82f6', fontSize: 11 }}
            />
          </Space>
        }
        extra={
          <Segmented
            size="small"
            value={verdictFilter}
            onChange={(v) => setVerdictFilter(v as 'all' | PortfolioExposureVerdict)}
            options={[
              { label: `全部 (${games.length})`, value: 'all' },
              { label: `🔥 主力 (${s?.scale_now_count ?? 0})`, value: 'scale_now' },
              { label: `🧪 调变现 (${s?.fix_monetization_count ?? 0})`, value: 'fix_monetization' },
              { label: `🌱 冷启 (${s?.cold_start_count ?? 0})`, value: 'cold_start' },
            ]}
          />
        }
      >
        <Table
          rowKey="game_key"
          columns={tableCols}
          dataSource={filteredGames}
          loading={loading}
          pagination={false}
          size="middle"
          scroll={{ x: 960 }}
          onRow={(record) => ({
            onClick: () => onDrillGame(record.game_key),
            style: { cursor: 'pointer' },
          })}
        />
      </Card>
    </Space>
  );
}
