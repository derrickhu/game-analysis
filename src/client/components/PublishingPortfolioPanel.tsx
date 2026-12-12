import { useMemo, useState } from 'react';
import {
  Alert,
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
  Tabs,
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
  RocketOutlined,
  SearchOutlined,
  TeamOutlined,
  ThunderboltOutlined,
  VideoCameraOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';

import {
  CHANNEL_GROUP_META,
  PUBLISHER_PLATFORM_META,
  type PortfolioExposureVerdict,
  type PublishingGamePulse48hRow,
  type PublishingPortfolioGameRow,
  type PublishingPortfolioResponse,
  type PublishingRecentPostRow,
} from '../../shared/publishing';
import { AnalyticsChart } from './AnalyticsChart';
import { GameIcon } from './GameIcon';

const { Text, Title } = Typography;

interface Props {
  portfolio: PublishingPortfolioResponse | null;
  loading: boolean;
  onDrillGame: (gameKey: string, targetTab?: string) => void;
}

const VERDICT_STYLE: Record<
  PortfolioExposureVerdict,
  { color: string; bg: string; border: string }
> = {
  scale_now: { color: 'success', bg: 'rgba(16, 185, 129, 0.14)', border: 'rgba(52, 211, 153, 0.45)' },
  fix_monetization: { color: 'warning', bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(251, 191, 36, 0.45)' },
  cold_start: { color: 'processing', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.45)' },
  watch: { color: 'default', bg: 'rgba(148, 163, 184, 0.10)', border: 'rgba(148, 163, 184, 0.25)' },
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
      <Text style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>
        <ArrowUpOutlined /> 新游放量
      </Text>
    );
  }
  const pct = (Math.abs(v) * 100).toFixed(0);
  if (v > 0.01) {
    return (
      <Text style={{ fontSize: 11, color: '#16a34a', fontWeight: 600 }}>
        <ArrowUpOutlined /> {pct}%
      </Text>
    );
  }
  if (v < -0.01) {
    return (
      <Text style={{ fontSize: 11, color: '#dc2626', fontWeight: 600 }}>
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
 * 全公司 15 游发行大盘总览（老板视角默认首页）：
 * - 3 秒回答：全公司现在每天进多少人、赚多少钱、曝光在哪卡住、哪几款该主力放大、哪几款先别浪费曝光；
 * - 零晦涩行话：用「每100名新客赚多少钱」替代裸 ARPU，点任意游戏行一秒进入单游深挖与发片工作台。
 */
export function PublishingPortfolioPanel({ portfolio, loading, onDrillGame }: Props) {
  const [verdictFilter, setVerdictFilter] = useState<'all' | PortfolioExposureVerdict>('all');
  const [sourceViewMode, setSourceViewMode] = useState<'granular' | 'group'>('granular');

  const s = portfolio?.summary;
  const pulse = portfolio?.realtime_pulse;
  const games = portfolio?.games || [];

  const filteredGames = useMemo(() => {
    if (verdictFilter === 'all') return games;
    return games.filter((g) => g.exposure_verdict === verdictFilter);
  }, [games, verdictFilter]);

  const totalContentPlays = (s?.official_video_plays ?? 0) + (s?.cps_sv_plays ?? 0);
  const isPureFree = (s?.total_cost_cny ?? 0) <= 0;

  // 近 48h 按小时新增 & 微信主动搜一搜转化脉冲图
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
            `🔍 主动搜一搜：<b>${r.wx_search_users} 人</b>`,
            `🎬 视频号/口令：<b>${r.creator_or_code_users} 人</b>`,
            `🤝 CPS/矩阵：<b>${r.cps_matrix_users} 人</b>`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, data: ['每小时全游新增', '🔍 主动搜一搜', '🎬 视频号/口令'] },
      grid: { left: 42, right: 24, top: 34, bottom: 28 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.label),
        axisLabel: { fontSize: 10, interval: Math.max(1, Math.floor(rows.length / 10)) },
      },
      yAxis: { type: 'value', minInterval: 1 },
      series: [
        {
          name: '每小时全游新增',
          type: 'bar',
          barMaxWidth: 16,
          itemStyle: { borderRadius: [4, 4, 0, 0], color: 'rgba(59, 130, 246, 0.72)' },
          data: rows.map((r) => r.new_users),
        },
        {
          name: '🔍 主动搜一搜',
          type: 'line',
          smooth: true,
          symbolSize: 6,
          lineStyle: { width: 2.5, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          data: rows.map((r) => r.wx_search_users),
        },
        {
          name: '🎬 视频号/口令',
          type: 'line',
          smooth: true,
          symbolSize: 5,
          lineStyle: { width: 2, color: '#8b5cf6' },
          itemStyle: { color: '#8b5cf6' },
          data: rows.map((r) => r.creator_or_code_users),
        },
      ],
    };
  }, [pulse?.hourly_series]);

  // 右图：所选窗口 10 维细分新客来源（独立拆出「主动搜一搜」「视频号/口令」「扫码」「缺scene」）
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
            `<span style="color:#64748b">${r.description}</span>`,
            `新增玩家：<b>${r.new_users.toLocaleString()} 人</b>（占比 ${(r.share_pct * 100).toFixed(1)}%）`,
            topHtml,
          ].join('<br/>');
        },
      },
      grid: { left: 112, right: 86, top: 10, bottom: 22 },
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
  }, [portfolio?.granular_sources]);

  const pulseGameCols: ColumnsType<PublishingGamePulse48hRow> = [
    {
      title: '游戏',
      dataIndex: 'display_name',
      width: 150,
      render: (_, r) => (
        <Space size={6}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <Text strong>{r.display_name}</Text>
        </Space>
      ),
    },
    {
      title: '今日新增(实时)',
      dataIndex: 'today_new',
      width: 115,
      align: 'right',
      sorter: (a, b) => a.today_new - b.today_new,
      render: (v: number) => (
        <Text strong style={{ color: v > 0 ? '#38bdf8' : undefined }}>
          {v} 人
        </Text>
      ),
    },
    {
      title: '昨日新增',
      dataIndex: 'yesterday_new',
      width: 92,
      align: 'right',
      sorter: (a, b) => a.yesterday_new - b.yesterday_new,
      render: (v: number) => `${v} 人`,
    },
    {
      title: '🔍 主动搜一搜(今/昨)',
      key: 'wx_search',
      width: 150,
      align: 'right',
      sorter: (a, b) => a.today_wx_search + a.yesterday_wx_search - (b.today_wx_search + b.yesterday_wx_search),
      render: (_, r) => (
        <Text strong style={{ color: r.today_wx_search + r.yesterday_wx_search > 0 ? '#10b981' : undefined }}>
          今 {r.today_wx_search} / 昨 {r.yesterday_wx_search}
        </Text>
      ),
    },
    {
      title: '48h 口令/CPS/矩阵',
      key: 'channels_48h',
      width: 168,
      render: (_, r) => (
        <Space size={4} wrap>
          {r.code_or_creator_48h > 0 && <Tag color="purple">口令/视频号 {r.code_or_creator_48h}</Tag>}
          {r.cps_48h > 0 && <Tag color="gold">CPS {r.cps_48h}</Tag>}
          {r.matrix_48h > 0 && <Tag color="cyan">矩阵 {r.matrix_48h}</Tag>}
          {r.code_or_creator_48h === 0 && r.cps_48h === 0 && r.matrix_48h === 0 && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              —
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '48h 最大细分来源',
      dataIndex: 'top_source_label',
      width: 136,
      render: (v: string, r) => (
        <Space size={4}>
          <Text style={{ fontSize: 12 }}>{v}</Text>
          {r.missing_scene_48h > 0 && (
            <Tooltip title={`近 48h 有 ${r.missing_scene_48h} 名新客未上报 launch_scene`}>
              <Tag color="default" style={{ fontSize: 10, margin: 0 }}>
                缺scene {r.missing_scene_48h}
              </Tag>
            </Tooltip>
          )}
        </Space>
      ),
    },
    {
      title: '今估收 / 昨实结(T+1)',
      key: 'rev_48h',
      width: 152,
      align: 'right',
      render: (_, r) => (
        <Text style={{ fontSize: 12 }}>
          估 ¥{r.est_rev_today_cny.toFixed(2)} /{' '}
          <Text strong style={{ color: r.real_rev_yesterday_cny > 0 ? '#10b981' : undefined }}>
            实 ¥{r.real_rev_yesterday_cny.toFixed(2)}
          </Text>
        </Text>
      ),
    },
  ];

  const recentPostCols: ColumnsType<PublishingRecentPostRow> = [
    {
      title: '平台与账号',
      key: 'plat',
      width: 150,
      render: (_, r) => {
        const meta = PUBLISHER_PLATFORM_META[r.platform];
        return (
          <Space size={6}>
            <Tag color={meta?.tagColor || 'blue'} style={{ margin: 0 }}>
              {meta?.shortLabel || r.platform}
            </Tag>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {r.account_nickname}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '近期已发作品',
      dataIndex: 'title',
      ellipsis: true,
      render: (t: string, r) => (
        <div>
          <Text strong style={{ fontSize: 12 }}>{t || r.feed_id}</Text>
          <div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.create_time > 0 ? dayjs(r.create_time).format('MM-DD HH:mm') : '—'} · {r.status_label}
            </Text>
          </div>
        </div>
      ),
    },
    {
      title: '播放 / 赞 / 评',
      key: 'stats',
      width: 135,
      align: 'right',
      render: (_, r) => (
        <Text style={{ fontSize: 12 }}>
          <b>{r.play_count.toLocaleString()}</b> / {r.like_count} / {r.comment_count}
        </Text>
      ),
    },
    {
      title: '关联游戏',
      dataIndex: 'inferred_game_name',
      width: 125,
      render: (name: string, r) =>
        r.inferred_game_key ? (
          <Button
            type="link"
            size="small"
            style={{ padding: 0 }}
            onClick={() => onDrillGame(r.inferred_game_key)}
          >
            {name}
          </Button>
        ) : (
          <Text type="secondary">待识别</Text>
        ),
    },
    {
      title: '该游 48h 搜一搜 / 总新增',
      key: 'conv',
      width: 165,
      align: 'right',
      render: (_, r) =>
        r.inferred_game_key ? (
          <Text style={{ fontSize: 12 }}>
            🔍 <b style={{ color: '#10b981' }}>{r.game_wx_search_48h}</b> / 总{' '}
            <b>{r.game_new_48h}</b> 人
          </Text>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  // 左图：全公司 15 游每日新增玩家 vs 每日实结收入（双轴趋势）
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
            `全公司新增：<b>${r.new_users.toLocaleString()} 人</b>`,
            `全公司活跃：<b>${r.active_users.toLocaleString()} 人</b>`,
            `实结收入：<b>¥${r.real_revenue_cny.toFixed(2)}</b>（微信 ¥${r.wechat_revenue_cny.toFixed(2)} · 抖音 ¥${r.douyin_revenue_cny.toFixed(2)}）`,
            r.total_cost_cny > 0 ? `当日推广花费：¥${r.total_cost_cny.toFixed(2)}` : '当日推广花费：¥0（纯免费）',
          ].join('<br/>');
        },
      },
      legend: { top: 0, data: ['全公司每日新增(人)', '全公司每日实结收入(¥)'] },
      grid: { left: 46, right: 54, top: 36, bottom: 28 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.date_key.slice(5)),
        axisLabel: { fontSize: 11 },
      },
      yAxis: [
        { type: 'value', name: '新增(人)', minInterval: 1 },
        { type: 'value', name: '收入(¥)', axisLabel: { formatter: '¥{value}' } },
      ],
      series: [
        {
          name: '全公司每日新增(人)',
          type: 'bar',
          barMaxWidth: 20,
          itemStyle: { borderRadius: [5, 5, 0, 0], color: '#3b82f6' },
          data: rows.map((r) => r.new_users),
        },
        {
          name: '全公司每日实结收入(¥)',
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

  // 右图：全公司新玩家从哪来？（七大来源汇总横向柱状图）
  const channelChartOption = useMemo(() => {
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
            `<span style="color:#64748b">${meta?.description || ''}</span>`,
            `全公司新增：<b>${r.new_users.toLocaleString()} 人</b>（占比 ${(r.share_pct * 100).toFixed(1)}%）`,
            `推广投入：¥${r.cost_cny.toFixed(2)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 102, right: 86, top: 12, bottom: 24 },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: rows.map((r) => r.short_label),
        axisLabel: { fontSize: 12 },
      },
      series: [
        {
          name: '全公司新增',
          type: 'bar',
          barMaxWidth: 22,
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

  const tableCols: ColumnsType<PublishingPortfolioGameRow> = [
    {
      title: '游戏',
      dataIndex: 'display_name',
      width: 190,
      fixed: 'left',
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <div>
            <div style={{ fontWeight: 600, lineHeight: 1.25 }}>{r.display_name}</div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.galaxy_label}
              {r.pending_video_reviews > 0 ? ` · ${r.pending_video_reviews}条待审` : ''}
            </Text>
          </div>
        </Space>
      ),
    },
    {
      title: (
        <Tooltip title="系统根据「每100名新客赚多少钱 + 次留 D1 + 活跃盘子」自动给出老板操作建议">
          <span>
            发行建议 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'exposure_verdict',
      width: 128,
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
      title: '窗口新增',
      dataIndex: 'new_users',
      width: 126,
      align: 'right',
      sorter: (a, b) => a.new_users - b.new_users,
      render: (_, r) => (
        <div>
          <Text strong>{r.new_users.toLocaleString()} 人</Text>
          <div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              日均 {r.avg_daily_new} ·{' '}
            </Text>
            {fmtDelta(r.new_users_delta_pct)}
          </div>
        </div>
      ),
    },
    {
      title: '活跃底盘',
      dataIndex: 'active_users',
      width: 112,
      align: 'right',
      sorter: (a, b) => a.active_users - b.active_users,
      render: (_, r) => (
        <div>
          <Text>{r.active_users.toLocaleString()} 人</Text>
          <div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.active_outbound_matrix_rules > 0 || r.active_inbound_matrix_rules > 0
                ? `互推 出${r.active_outbound_matrix_rules}/入${r.active_inbound_matrix_rules}`
                : '暂未挂互推'}
            </Text>
          </div>
        </div>
      ),
    },
    {
      title: '次留 D1',
      dataIndex: 'd1_retention_rate',
      width: 90,
      align: 'right',
      sorter: (a, b) => (a.d1_retention_rate ?? -1) - (b.d1_retention_rate ?? -1),
      render: (v: number | null) => {
        if (v === null) return <Text type="secondary">—</Text>;
        const color = v >= 0.25 ? '#16a34a' : v >= 0.15 ? '#d97706' : '#dc2626';
        return (
          <Text strong style={{ color }}>
            {fmtPct(v)}
          </Text>
        );
      },
    },
    {
      title: (
        <Tooltip title="窗口内微信+抖音真实结算广告收入；若暂无实结数据则显示估算广告产值">
          <span>
            真实收入 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'real_revenue_cny',
      width: 120,
      align: 'right',
      sorter: (a, b) => a.total_revenue_cny - b.total_revenue_cny,
      render: (_, r) => {
        if (r.revenue_source === 'real') {
          return (
            <Tooltip
              title={`微信实结 ¥${r.wechat_revenue_cny.toFixed(2)} · 抖音实结 ¥${r.douyin_revenue_cny.toFixed(2)}`}
            >
              <Text strong style={{ color: '#059669' }}>
                ¥{r.real_revenue_cny.toFixed(2)}
              </Text>
            </Tooltip>
          );
        }
        if (r.revenue_source === 'estimated') {
          return (
            <Tooltip title="暂无平台财务实结，以下为按曝光估算的广告产值">
              <Text type="secondary">估 ¥{r.estimated_revenue_cny.toFixed(2)}</Text>
            </Tooltip>
          );
        }
        return <Text type="secondary">¥0.00</Text>;
      },
    },
    {
      title: (
        <Tooltip title="大白话赚钱效率 = 窗口总收入 ÷ 窗口新增玩家 × 100。同样拉来 100 个新玩家，这个数字越高越值得把免费曝光砸给它！（样本不足 5 人不计算）">
          <span>
            每100名新客赚 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'rev_per_100_new_cny',
      width: 148,
      align: 'right',
      sorter: (a, b) => (a.rev_per_100_new_cny ?? -1) - (b.rev_per_100_new_cny ?? -1),
      render: (_, r) => {
        if (r.rev_per_100_new_cny === null) {
          return (
            <Text type="secondary" style={{ fontSize: 12 }}>
              样本不足
            </Text>
          );
        }
        const v = r.rev_per_100_new_cny;
        const color = v >= 8 ? '#059669' : v >= 5 ? '#2563eb' : '#ea580c';
        return (
          <Tooltip
            title={
              r.cohort_est_per_100_new_cny !== null
                ? `全盘窗口口径：每100新客对应 ¥${v.toFixed(1)}（纯新客群组估算约 ¥${r.cohort_est_per_100_new_cny.toFixed(1)} / 百人）`
                : `窗口总收入 ÷ 窗口新增 × 100 = ¥${v.toFixed(1)} / 百人`
            }
          >
            <Text strong style={{ color, fontSize: 13 }}>
              ¥{v.toFixed(1)}{' '}
              <Text type="secondary" style={{ fontSize: 11, fontWeight: 400 }}>
                /百人
              </Text>
            </Text>
          </Tooltip>
        );
      },
    },
    {
      title: 'CPS 零费分销',
      dataIndex: 'cps_new_users',
      width: 126,
      sorter: (a, b) => a.cps_new_users - b.cps_new_users,
      render: (_, r) => {
        if (!r.cps_enabled) {
          return <Tag color="default">未开通</Tag>;
        }
        if (r.cps_pending_tomorrow && r.cps_new_users === 0) {
          return (
            <Tooltip title={`生效日期：${r.cps_effective_from}`}>
              <Tag color="processing">明日生效</Tag>
            </Tooltip>
          );
        }
        return (
          <Tooltip title={`CPS 贡献流水 ¥${r.cps_revenue_cny.toFixed(2)} · 短视频播放 ${r.cps_sv_plays}`}>
            <Tag color={r.cps_new_users > 0 ? 'purple' : 'blue'}>
              已开 · +{r.cps_new_users}人
            </Tag>
          </Tooltip>
        );
      },
    },
    {
      title: '最大流量来源',
      dataIndex: 'dominant_channel_label',
      width: 140,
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
              {r.dominant_channel_share !== null
                ? ` ${(r.dominant_channel_share * 100).toFixed(0)}%`
                : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 118,
      fixed: 'right',
      render: (_, r) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0, fontWeight: 600 }}
          onClick={(e) => {
            e.stopPropagation();
            onDrillGame(r.game_key);
          }}
        >
          深挖 & 发片 <ArrowRightOutlined />
        </Button>
      ),
    },
  ];

  const topScaleGame = games.find((g) => g.exposure_verdict === 'scale_now') || games[0];
  const lastSyncLabel = pulse?.last_event_ts
    ? dayjs(pulse.last_event_ts).format('MM-DD HH:mm')
    : '等待同步';
  const todaySameHourDelta =
    pulse && pulse.yesterday_same_hour_new_users >= 3
      ? (pulse.today_new_users - pulse.yesterday_same_hour_new_users) /
        pulse.yesterday_same_hour_new_users
      : null;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 0) ⚡ 准实时发片转化脉搏驾驶舱（永远锚定今天 + 昨天 48h，不受 30 天均值稀释） */}
      {pulse && (
        <Card
          size="small"
          style={{
            borderColor: 'rgba(16, 185, 129, 0.35)',
            background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.08), rgba(15, 23, 42, 0.92))',
          }}
          title={
            <Space wrap>
              <ThunderboltOutlined style={{ color: '#10b981' }} />
              <Title level={5} style={{ margin: 0 }}>
                今日 / 近 48h 实时新客与发片转化脉搏
              </Title>
              <Tag color="green" icon={<ClockCircleOutlined />}>
                最新事件 {lastSyncLabel}（5分钟拉取 · 15分钟归因）
              </Tag>
              {pulse.scene_coverage_48h !== null && (
                <Tooltip title={`近 48h 共 ${pulse.total_users_48h} 名新客，其中 ${pulse.missing_scene_users_48h} 人缺少 launch_scene`}>
                  <Tag color={pulse.scene_coverage_48h >= 0.85 ? 'cyan' : 'orange'}>
                    场景识别率 {(pulse.scene_coverage_48h * 100).toFixed(0)}%
                  </Tag>
                </Tooltip>
              )}
            </Space>
          }
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              发片后 15 分钟看「搜一搜/口令」脉冲 · 次日 09:00 看流量主实结
            </Text>
          }
        >
          <Row gutter={[12, 12]}>
            <Col xs={12} sm={12} lg={6}>
              <Card size="small" style={{ background: 'rgba(17, 25, 45, 0.78)' }}>
                <Statistic
                  title={`今日全游新增（${pulse.today_date.slice(5)} 00:00~${String(pulse.current_hour_cst).padStart(2, '0')}:59）`}
                  value={pulse.today_new_users}
                  suffix="人"
                  valueStyle={{ color: '#38bdf8' }}
                />
                <Space size={8} style={{ marginTop: 4 }} wrap>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    昨同时段 {pulse.yesterday_same_hour_new_users} 人 · 昨全天 {pulse.yesterday_full_new_users} 人
                  </Text>
                  {fmtDelta(todaySameHourDelta)}
                </Space>
              </Card>
            </Col>
            <Col xs={12} sm={12} lg={6}>
              <Card size="small" style={{ background: 'rgba(17, 25, 45, 0.78)', borderColor: 'rgba(16, 185, 129, 0.35)' }}>
                <Statistic
                  title={
                    <Tooltip title="发完抖音/小红书/B站/快手视频后，玩家去微信主动搜索游戏名进入的人数（scene 1005/1006/1042/1053/1106），是最直接的实时转化风向标">
                      <span>
                        🔍 微信主动搜一搜（今 / 昨） <QuestionCircleOutlined />
                      </span>
                    </Tooltip>
                  }
                  value={pulse.today_wx_search_users}
                  prefix={<SearchOutlined style={{ color: '#10b981' }} />}
                  suffix={`/ 昨 ${pulse.yesterday_wx_search_users} 人`}
                  valueStyle={{ color: '#10b981' }}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  发完短视频后直接看此项是否拉升
                </Text>
              </Card>
            </Col>
            <Col xs={12} sm={12} lg={6}>
              <Card size="small" style={{ background: 'rgba(17, 25, 45, 0.78)' }}>
                <Statistic
                  title="🎬 视频号/口令精准染色（今 / 昨）"
                  value={pulse.today_creator_or_code_users}
                  suffix={`/ 昨 ${pulse.yesterday_creator_or_code_users} 人`}
                  valueStyle={{ color: '#a78bfa' }}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  今日活跃 {pulse.today_active_users} 人 · 昨日活跃 {pulse.yesterday_active_users} 人
                </Text>
              </Card>
            </Col>
            <Col xs={12} sm={12} lg={6}>
              <Card size="small" style={{ background: 'rgba(17, 25, 45, 0.78)' }}>
                <Statistic
                  title="💰 昨日实结(T+1) / 今日实时估收"
                  value={pulse.yesterday_real_rev_cny}
                  precision={2}
                  prefix="¥"
                  valueStyle={{ color: '#10b981' }}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  今日实时估算广告 ¥{pulse.today_estimated_rev_cny.toFixed(2)}
                </Text>
              </Card>
            </Col>
          </Row>

          <Row gutter={[12, 12]} style={{ marginTop: 12 }}>
            <Col xs={24} lg={14}>
              <Card
                size="small"
                title="⏱️ 近 48 小时按小时新增 & 微信主动搜一搜脉冲（发片后几点起量一眼可见）"
                style={{ background: 'rgba(15, 23, 42, 0.65)' }}
              >
                {hourlyPulseOption ? (
                  <AnalyticsChart option={hourlyPulseOption} height={220} />
                ) : (
                  <Empty description="近 48h 暂无按小时新增数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                )}
              </Card>
            </Col>
            <Col xs={24} lg={10}>
              <Card
                size="small"
                title={
                  <Space size={6}>
                    <CompassOutlined />
                    <span>新客从哪来（{portfolio?.from_date} ~ {portfolio?.to_date}）</span>
                  </Space>
                }
                extra={
                  <Segmented
                    size="small"
                    value={sourceViewMode}
                    onChange={(v) => setSourceViewMode(v as 'granular' | 'group')}
                    options={[
                      { label: '细分10源', value: 'granular' },
                      { label: '7大渠道', value: 'group' },
                    ]}
                  />
                }
                style={{ background: 'rgba(15, 23, 42, 0.65)' }}
              >
                {sourceViewMode === 'granular' ? (
                  granularSourceOption ? (
                    <AnalyticsChart option={granularSourceOption} height={220} />
                  ) : (
                    <Empty description="所选窗口暂无细分来源数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                  )
                ) : channelChartOption ? (
                  <AnalyticsChart option={channelChartOption} height={220} />
                ) : (
                  <Empty description="所选窗口暂无渠道来源数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                )}
              </Card>
            </Col>
          </Row>

          <Tabs
            size="small"
            style={{ marginTop: 10 }}
            items={[
              {
                key: 'games_48h',
                label: `🎮 分游戏今/昨实时转化明细 (${pulse.game_pulse_48h.length}款活跃)`,
                children: (
                  <Table
                    rowKey="game_key"
                    size="small"
                    columns={pulseGameCols}
                    dataSource={pulse.game_pulse_48h}
                    pagination={false}
                    scroll={{ x: 960 }}
                    onRow={(record) => ({
                      onClick: () => onDrillGame(record.game_key),
                      style: { cursor: 'pointer' },
                    })}
                  />
                ),
              },
              {
                key: 'posts_48h',
                label: `📺 近 7 天五平台发片播放 ↔ 同期搜一搜转化 (${pulse.recent_posts_48h.length}条)`,
                children: (
                  <Table
                    rowKey={(r) => `${r.platform}_${r.feed_id || r.title}`}
                    size="small"
                    columns={recentPostCols}
                    dataSource={pulse.recent_posts_48h}
                    pagination={{ pageSize: 8, hideOnSinglePage: true }}
                    scroll={{ x: 820 }}
                  />
                ),
              },
            ]}
          />
        </Card>
      )}

      {/* 1) 全公司一句话白话诊断 + 今日最该干的 3 件获曝光动作 */}
      {portfolio?.headline && (
        <Alert
          type={portfolio.headline.type}
          showIcon
          icon={<ThunderboltOutlined />}
          message={<Text strong style={{ fontSize: 15 }}>{portfolio.headline.title}</Text>}
          description={portfolio.headline.detail}
        />
      )}

      {(portfolio?.executive_actions?.length ?? 0) > 0 && (
        <Row gutter={[12, 12]}>
          {(portfolio?.executive_actions || []).map((act, idx) => {
            const accent =
              act.level === 'success' ? '#10b981' : act.level === 'warning' ? '#f59e0b' : '#3b82f6';
            return (
              <Col xs={24} md={8} key={`${act.tag}_${idx}`}>
                <Card
                  size="small"
                  style={{
                    height: '100%',
                    borderLeft: `4px solid ${accent}`,
                    background: 'rgba(17, 25, 45, 0.85)',
                    borderColor: 'rgba(148, 163, 184, 0.22)',
                  }}
                >
                  <Space direction="vertical" size={6} style={{ width: '100%' }}>
                    <Row justify="space-between" align="middle">
                      <Tag
                        color={
                          act.level === 'success'
                            ? 'success'
                            : act.level === 'warning'
                              ? 'warning'
                              : 'processing'
                        }
                        style={{ margin: 0 }}
                      >
                        {act.tag}
                      </Tag>
                      {act.target_game_key && (
                        <Button
                          type="link"
                          size="small"
                          style={{ padding: 0 }}
                          onClick={() => onDrillGame(act.target_game_key!, act.target_tab)}
                        >
                          立即去处理 <ArrowRightOutlined />
                        </Button>
                      )}
                    </Row>
                    <Text strong style={{ fontSize: 13 }}>
                      {act.title}
                    </Text>
                    <Text type="secondary" style={{ fontSize: 12, lineHeight: 1.5 }}>
                      {act.detail}
                    </Text>
                  </Space>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      {/* 2) 全公司 5 张白话汇总北极星 KPI 卡 */}
      <Row gutter={[12, 12]}>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !portfolio}>
            <Statistic
              title={
                <Tooltip title="所选日期窗口内，全公司 15 款游戏合并新增玩家总数">
                  <span>
                    全公司窗口新增 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={s?.total_new_users ?? 0}
              suffix="人"
            />
            <Space size={8} style={{ marginTop: 4 }} wrap>
              <Text type="secondary" style={{ fontSize: 12 }}>
                日均 {s?.avg_daily_new ?? 0} 人
              </Text>
              {fmtDelta(s?.new_users_delta_pct)}
            </Space>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !portfolio}>
            <Statistic
              title={
                <Tooltip title="窗口内全公司所有游戏活跃玩家合计——这就是我们手里现成、0 元可互相导流的自有流量池">
                  <span>
                    全公司活跃底盘 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={s?.total_active_users ?? 0}
              suffix="人"
              prefix={<TeamOutlined style={{ color: '#0d9488' }} />}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              活跃 {s?.active_games ?? 0}/{s?.total_games ?? 15} 游 · 加权次留 {fmtPct(s?.weighted_d1_retention)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !portfolio}>
            <Statistic
              title={
                <Tooltip title="视频号官号近期播放 + 微信 CPS 短视频达人播放总计；数字越接近 0，说明外部短视频免费曝光越空缺">
                  <span>
                    短视频曝光播放 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={totalContentPlays}
              suffix="次"
              prefix={<VideoCameraOutlined style={{ color: '#7c3aed' }} />}
            />
            <Space size={6} style={{ marginTop: 4 }} wrap>
              <Text type="secondary" style={{ fontSize: 12 }}>
                CPS 零费 +{s?.cps_new_users ?? 0}人
              </Text>
              {(s?.pending_video_reviews ?? 0) > 0 && (
                <Badge
                  count={`${s?.pending_video_reviews}条待审`}
                  style={{ backgroundColor: '#f59e0b', fontSize: 10 }}
                />
              )}
            </Space>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !portfolio}>
            <Statistic
              title={
                <Tooltip title="窗口内全公司微信+抖音真实结算广告收入；下方「每100名新客均赚」反映整体变现效率">
                  <span>
                    全公司实结收入 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={s?.real_revenue_cny ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#059669' }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              微信 ¥{(s?.wechat_revenue_cny ?? 0).toFixed(1)} · 抖音 ¥{(s?.douyin_revenue_cny ?? 0).toFixed(1)}
              {s?.avg_rev_per_100_new_cny !== null && s?.avg_rev_per_100_new_cny !== undefined
                ? ` · 均 ¥${s.avg_rev_per_100_new_cny.toFixed(1)}/百人`
                : ''}
            </Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={4}>
          <Card size="small" loading={loading && !portfolio}>
            <Statistic
              title={
                <Tooltip title="窗口内全公司所有买量消耗与达人/加热费总和；0 元代表当前处于纯免费获客阶段">
                  <span>
                    推广花费与回本 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={s?.total_cost_cny ?? 0}
              precision={2}
              prefix="¥"
            />
            {isPureFree ? (
              <Tag color="success" style={{ marginTop: 4 }}>
                0 买量 · 纯免费阶段
              </Tag>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>
                回本 {fmtPct(s?.blended_roas)}（含激励 {fmtPct(s?.blended_roas_with_incentive)}）
              </Text>
            )}
          </Card>
        </Col>
      </Row>

      {/* 3) 双栏全公司交互大盘图 */}
      <Row gutter={[12, 12]}>
        <Col xs={24} lg={14}>
          <Card
            size="small"
            loading={loading && !portfolio}
            title={
              <Space>
                <FundOutlined />
                <span>全公司 15 游每日新增玩家 vs 每日实结收入</span>
                <Tag color="blue">{portfolio ? `${portfolio.from_date} ~ ${portfolio.to_date}` : '加载中'}</Tag>
              </Space>
            }
          >
            {dailyTrendOption ? (
              <AnalyticsChart option={dailyTrendOption} height={260} />
            ) : (
              <Empty description="所选窗口暂无全公司每日趋势数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>
        <Col xs={24} lg={10}>
          <Card
            size="small"
            loading={loading && !portfolio}
            title={
              <Space>
                <CompassOutlined />
                <span>全公司新玩家从哪来？（七大来源汇总）</span>
              </Space>
            }
          >
            {channelChartOption ? (
              <AnalyticsChart option={channelChartOption} height={260} />
            ) : (
              <Empty description="所选窗口暂无渠道来源归因数据" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            )}
          </Card>
        </Col>
      </Row>

      {/* 4) 核心资产：全公司 15 游发行战力总表（点击任意一行直接下钻单游） */}
      <Card
        size="small"
        title={
          <Space wrap>
            <FireOutlined style={{ color: '#ea580c' }} />
            <Title level={5} style={{ margin: 0 }}>
              全公司 15 游发行战力总表
            </Title>
            <Tag color="green">🔥 主力放大 {s?.scale_now_count ?? 0}</Tag>
            <Tag color="orange">🧪 先调变现 {s?.fix_monetization_count ?? 0}</Tag>
            <Tag color="blue">🌱 冷启待点火 {s?.cold_start_count ?? 0}</Tag>
          </Space>
        }
        extra={
          <Space wrap>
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
          </Space>
        }
      >
        <Text type="secondary" style={{ display: 'block', marginBottom: 10, fontSize: 12 }}>
          💡 老板不用再逐个切游戏看数据：按「每100名新客赚多少钱」一眼分出赚钱主力与漏水盘；点击任意一行即可进入该游戏的单游发片、CPS 与归因深挖。
        </Text>
        <Table
          rowKey="game_key"
          columns={tableCols}
          dataSource={filteredGames}
          loading={loading}
          pagination={false}
          size="middle"
          scroll={{ x: 1260 }}
          onRow={(record) => ({
            onClick: () => onDrillGame(record.game_key),
            style: { cursor: 'pointer' },
          })}
        />
      </Card>

      {/* 5) 免费获曝光 · 4 张王牌进度卡 */}
      <Card
        size="small"
        title={
          <Space>
            <RocketOutlined style={{ color: '#2563eb' }} />
            <span>顶级免费发行 · 4 张免费获曝光王牌进度</span>
            <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
              （不花买量钱，靠系统化免费曝光把主力游打爆）
            </Text>
          </Space>
        }
      >
        <Row gutter={[12, 12]}>
          <Col xs={24} sm={12} lg={6}>
            <Card size="small" style={{ height: '100%', background: 'rgba(17, 25, 45, 0.82)', borderColor: 'rgba(56, 189, 248, 0.25)' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Tag color="cyan" style={{ width: 'fit-content' }}>王牌 1 · 老客内循环</Tag>
                <Text strong>15 游矩阵互推 + 局内分享</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  自有活跃底盘 <b>{(s?.total_active_users ?? 0).toLocaleString()} 人</b>，当前生效互推{' '}
                  <b>{s?.active_matrix_rules ?? 0} 条</b>，玩家主动分享 <b>{(s?.total_share_cnt ?? 0).toLocaleString()} 次</b>。
                </Text>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  onClick={() => onDrillGame(topScaleGame?.game_key || 'biehuang', 'matrix_evolution')}
                >
                  去矩阵中控台挂互推 →
                </Button>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card size="small" style={{ height: '100%', background: 'rgba(17, 25, 45, 0.82)', borderColor: 'rgba(168, 85, 247, 0.28)' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Tag color="purple" style={{ width: 'fit-content' }}>王牌 2 · 短视频赛马</Tag>
                <Text strong>一鱼五吃（视频号/抖音/快手/小红书/B站）</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  官号已发 <b>{s?.official_feeds_count ?? 0} 条</b>（播放 <b>{(s?.official_video_plays ?? 0).toLocaleString()}</b>），待审核成片{' '}
                  <b>{s?.pending_video_reviews ?? 0} 条</b>；同片 5 平台分发 + 挂直链/口令码。
                </Text>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  onClick={() => onDrillGame(topScaleGame?.game_key || 'biehuang', 'official_studio')}
                >
                  去五平台自动发片 →
                </Button>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card size="small" style={{ height: '100%', background: 'rgba(17, 25, 45, 0.82)', borderColor: 'rgba(251, 191, 36, 0.28)' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Tag color="gold" style={{ width: 'fit-content' }}>王牌 3 · 达人点火</Tag>
                <Text strong>主动招募腰尾部达人 + CPS 分佣</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  已开 CPS <b>{s?.cps_enabled_games ?? 0} 款</b>，服务商零费带来 <b>{s?.cps_new_users ?? 0} 人</b>，但短视频达人播放{' '}
                  <b>{s?.cps_sv_plays ?? 0} 次</b>；配 AI 脚本包主动建联达人。
                </Text>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  onClick={() => onDrillGame(topScaleGame?.game_key || 'biehuang', 'cps_hub')}
                >
                  去查全游 CPS 表现 →
                </Button>
              </Space>
            </Card>
          </Col>
          <Col xs={24} sm={12} lg={6}>
            <Card size="small" style={{ height: '100%', background: 'rgba(17, 25, 45, 0.82)', borderColor: 'rgba(52, 211, 153, 0.28)' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Tag color="green" style={{ width: 'fit-content' }}>王牌 4 · 聚焦主力</Tag>
                <Text strong>80% 精力只打高赚钱 Top 3</Text>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  当前 <b>{s?.scale_now_count ?? 0} 款</b>「主力放大」，<b>{s?.fix_monetization_count ?? 0} 款</b>「先调变现」；先打爆单款赚钱机器，再反哺其余冷启游。
                </Text>
                <Button
                  size="small"
                  type="link"
                  style={{ padding: 0 }}
                  onClick={() => onDrillGame(topScaleGame?.game_key || 'biehuang', 'traffic_ledger')}
                >
                  看头名主力回本账 →
                </Button>
              </Space>
            </Card>
          </Col>
        </Row>
      </Card>
    </Space>
  );
}
