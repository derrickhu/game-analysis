import { useMemo, useState } from 'react';
import {
  Alert,
  Badge,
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
  BulbOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  FireOutlined,
  InfoCircleOutlined,
  PlayCircleOutlined,
  QuestionCircleOutlined,
  TeamOutlined,
  TrophyOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import type {
  WxCpsGameSummaryRow,
  WxCpsOverviewResponse,
  WxCpsPartnerRecord,
  WxCpsSceneConfig,
  WxCpsSceneType,
} from '../../shared/publishing';
import { AnalyticsChart } from './AnalyticsChart';
import { GameIcon } from './GameIcon';

const { Text, Title } = Typography;

interface Props {
  cps: WxCpsOverviewResponse | null;
  loading: boolean;
  selectedGameKey: string;
  onSelectGame: (gameKey: string) => void;
}

const SCENE_LABELS: Record<WxCpsSceneType, string> = {
  all: '全部场景汇总',
  fuwu: '服务商渠道（360/顺网/虫虫/Soul 等）',
  shortvideo: '短视频达人（视频号任务中心）',
  public_account: '公众号文章挂载',
};

function renderScenePill(label: string, cfg: WxCpsSceneConfig | undefined, todayKey: string) {
  if (!cfg || !cfg.open) {
    return (
      <Tag color="default" style={{ margin: 0, fontSize: 11 }}>
        {label} 关
      </Tag>
    );
  }
  const pendingTomorrow = Boolean(cfg.effective_from && cfg.effective_from > todayKey);
  return (
    <Tooltip
      title={`${label}：注册分佣 ${cfg.reg_pct}% · 30天回流分佣 ${cfg.backflow_pct}%${cfg.effective_from ? ` · 生效日 ${cfg.effective_from}` : ''}`}
    >
      <Tag
        color={pendingTomorrow ? 'processing' : 'success'}
        style={{ margin: 0, fontSize: 11, cursor: 'help' }}
      >
        {label} {cfg.reg_pct}%{pendingTomorrow ? ' (明生效)' : ''}
      </Tag>
    </Tooltip>
  );
}

export function PublishingCpsPanel({ cps, loading, selectedGameKey, onSelectGame }: Props) {
  const [sceneFilter, setSceneFilter] = useState<WxCpsSceneType>('all');
  const [partnerScope, setPartnerScope] = useState<'current' | 'studio'>('studio');

  const todayKey = useMemo(() => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10), []);
  const totals = cps?.studio_totals;
  const current = cps?.current_game;
  const studioGames = cps?.studio_games || [];

  // 1) 全工作室 16 游横向对比图（新增 vs 广告流水，直观识别高变现赢家）
  const studioCompareOption = useMemo(() => {
    const active = studioGames
      .filter((g) => g.reg_new_users > 0 || g.total_revenue_cny > 0)
      .slice(0, 10);
    if (!active.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        formatter: (params: Array<{ dataIndex: number }>) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const g = active[idx];
          if (!g) return '';
          return [
            `<strong>${g.display_name}</strong>`,
            `CPS 新增注册：<b>${g.reg_new_users} 人</b>（回流 ${g.backflow_new_users} 人）`,
            `贡献流水：<b>¥${g.total_revenue_cny.toFixed(2)}</b>（广告 ¥${g.ad_revenue_cny.toFixed(2)}）`,
            `单人产值：<b>¥${g.rev_per_new_user_cny.toFixed(3)}/人</b>`,
            `广告曝光：${g.ad_impressions} 次 · eCPM：<b>¥${g.avg_ecpm_cny.toFixed(1)}</b>`,
          ].join('<br/>');
        },
      },
      legend: { top: 0, data: ['CPS新增注册(人)', '贡献流水(元)'] },
      grid: { left: 48, right: 54, top: 36, bottom: 52 },
      xAxis: {
        type: 'category',
        data: active.map((g) => g.display_name),
        axisLabel: { rotate: 24, fontSize: 11 },
      },
      yAxis: [
        { type: 'value', name: '新增(人)', minInterval: 1 },
        { type: 'value', name: '流水(¥)', axisLabel: { formatter: '¥{value}' } },
      ],
      series: [
        {
          name: 'CPS新增注册(人)',
          type: 'bar',
          barMaxWidth: 26,
          itemStyle: { borderRadius: [6, 6, 0, 0], color: '#3b82f6' },
          data: active.map((g) => ({
            value: g.reg_new_users,
            itemStyle: g.game_key === selectedGameKey ? { color: '#7c3aed' } : undefined,
          })),
        },
        {
          name: '贡献流水(元)',
          type: 'line',
          yAxisIndex: 1,
          smooth: true,
          symbolSize: 8,
          lineStyle: { width: 2.5, color: '#10b981' },
          itemStyle: { color: '#10b981' },
          data: active.map((g) => g.total_revenue_cny),
        },
      ],
    };
  }, [studioGames, selectedGameKey]);

  // 2) 当前选中游戏的 30 天每日 CPS 趋势双轴图
  const dailyTrendOption = useMemo(() => {
    const rows = (cps?.daily_series || []).filter((r) => r.scene === sceneFilter);
    if (!rows.length) return null;
    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
      },
      legend: {
        top: 0,
        data:
          sceneFilter === 'shortvideo'
            ? ['视频播放PV', '组件点击PV', 'CPS新增注册']
            : ['CPS新增注册(人)', 'CPS活跃用户(人)', '贡献流水(元)'],
      },
      grid: { left: 48, right: 54, top: 36, bottom: 32 },
      xAxis: {
        type: 'category',
        data: rows.map((r) => r.date_key.slice(5)),
      },
      yAxis:
        sceneFilter === 'shortvideo'
          ? [
              { type: 'value', name: '播放/点击' },
              { type: 'value', name: '新增(人)', minInterval: 1 },
            ]
          : [
              { type: 'value', name: '人数', minInterval: 1 },
              { type: 'value', name: '流水(¥)', axisLabel: { formatter: '¥{value}' } },
            ],
      series:
        sceneFilter === 'shortvideo'
          ? [
              {
                name: '视频播放PV',
                type: 'bar',
                barMaxWidth: 22,
                itemStyle: { borderRadius: [4, 4, 0, 0], color: '#6366f1' },
                data: rows.map((r) => r.video_plays),
              },
              {
                name: '组件点击PV',
                type: 'line',
                smooth: true,
                itemStyle: { color: '#f59e0b' },
                data: rows.map((r) => r.component_clicks),
              },
              {
                name: 'CPS新增注册',
                type: 'line',
                yAxisIndex: 1,
                smooth: true,
                itemStyle: { color: '#10b981' },
                data: rows.map((r) => r.reg_new_users),
              },
            ]
          : [
              {
                name: 'CPS新增注册(人)',
                type: 'bar',
                barMaxWidth: 20,
                itemStyle: { borderRadius: [4, 4, 0, 0], color: '#3b82f6' },
                data: rows.map((r) => r.reg_new_users),
              },
              {
                name: 'CPS活跃用户(人)',
                type: 'line',
                smooth: true,
                itemStyle: { color: '#8b5cf6' },
                data: rows.map((r) => r.reg_active_users),
              },
              {
                name: '贡献流水(元)',
                type: 'line',
                yAxisIndex: 1,
                smooth: true,
                lineStyle: { width: 2.5, color: '#10b981' },
                itemStyle: { color: '#10b981' },
                data: rows.map((r) => r.total_revenue_cny),
              },
            ],
    };
  }, [cps?.daily_series, sceneFilter]);

  const gameColumns: ColumnsType<WxCpsGameSummaryRow> = [
    {
      title: '游戏（点选可切换聚焦分析）',
      key: 'game',
      width: 195,
      fixed: 'left',
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} size={24} />
          <div>
            <Space size={4}>
              <Text strong={r.game_key === selectedGameKey}>{r.display_name}</Text>
              {r.game_key === selectedGameKey && <Tag color="purple">当前</Tag>}
            </Space>
            {r.partner_count > 0 && (
              <div style={{ fontSize: 11, color: '#64748b' }}>
                {r.partner_count} 家活跃合作方
              </div>
            )}
          </div>
        </Space>
      ),
    },
    {
      title: (
        <Tooltip title="微信 MP「成长 → CPS合作」三大场景当前开关与注册用户分佣比例（0 前置费用，按真实新增流水后付）">
          <span>
            三大场景配置 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      key: 'scenes',
      width: 240,
      render: (_, r) => (
        <Space size={4} wrap>
          {renderScenePill('服务商', r.scenes?.fuwu, todayKey)}
          {renderScenePill('短视频', r.scenes?.shortvideo, todayKey)}
          {renderScenePill('公众号', r.scenes?.public_account, todayKey)}
        </Space>
      ),
    },
    {
      title: 'CPS 新增',
      dataIndex: 'reg_new_users',
      key: 'reg_new_users',
      width: 96,
      align: 'right',
      sorter: (a, b) => a.reg_new_users - b.reg_new_users,
      render: (v: number, r) => (
        <div>
          <Text strong={v > 0}>{v}</Text>
          {r.backflow_new_users > 0 && (
            <div style={{ fontSize: 11, color: '#059669' }}>+{r.backflow_new_users} 回流</div>
          )}
        </div>
      ),
    },
    {
      title: '贡献流水',
      dataIndex: 'total_revenue_cny',
      key: 'total_revenue_cny',
      width: 105,
      align: 'right',
      sorter: (a, b) => a.total_revenue_cny - b.total_revenue_cny,
      render: (v: number, r) => (
        <div>
          <Text strong={v > 0} style={{ color: v >= 1 ? '#059669' : undefined }}>
            ¥{v.toFixed(2)}
          </Text>
          {r.ad_impressions > 0 && (
            <div style={{ fontSize: 11, color: '#64748b' }}>{r.ad_impressions} 次曝光</div>
          )}
        </div>
      ),
    },
    {
      title: (
        <Tooltip title="每个 CPS 新增用户在窗口内贡献的广告+内购产值，用来判断哪款游戏承接 CPS 泛流量变现最强">
          <span>
            单人产值 <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'rev_per_new_user_cny',
      key: 'rev_per_new_user_cny',
      width: 105,
      align: 'right',
      sorter: (a, b) => a.rev_per_new_user_cny - b.rev_per_new_user_cny,
      render: (v: number, r) =>
        r.reg_new_users > 0 ? (
          <Tag color={v >= 0.05 ? 'green' : v >= 0.01 ? 'blue' : 'orange'}>
            ¥{v.toFixed(3)}
          </Tag>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: (
        <Tooltip title="每千次广告曝光收入（eCPM = 广告流水 / 曝光次数 × 1000），越高代表用户变现质量越好">
          <span>
            实算 eCPM <QuestionCircleOutlined />
          </span>
        </Tooltip>
      ),
      dataIndex: 'avg_ecpm_cny',
      key: 'avg_ecpm_cny',
      width: 100,
      align: 'right',
      render: (v: number, r) =>
        r.ad_impressions > 0 ? (
          <Text strong={v >= 60}>¥{v.toFixed(1)}</Text>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
    {
      title: '短视频播放 / 点击',
      key: 'sv',
      width: 125,
      align: 'right',
      render: (_, r) =>
        r.sv_video_plays > 0 ? (
          <span>
            {r.sv_video_plays} / <Text strong>{r.sv_component_clicks}</Text>
          </span>
        ) : (
          <Text type="secondary">0（待冷启）</Text>
        ),
    },
    {
      title: '主要收录合作方',
      key: 'partners',
      ellipsis: true,
      render: (_, r) =>
        r.top_partners.length ? (
          <Space size={4} wrap>
            {r.top_partners.slice(0, 2).map((p) => (
              <Tag key={p} style={{ margin: 0, fontSize: 11 }}>
                {p.replace(/(科技|网络|信息|传媒)?(有限|股份有限)公司$/g, '')}
              </Tag>
            ))}
            {r.partner_count > 2 && <Text type="secondary">+{r.partner_count - 2}</Text>}
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  const visiblePartners = useMemo(() => {
    if (partnerScope === 'current') {
      return (cps?.partners || []).map((p) => ({
        ...p,
        display_name: current?.display_name || p.game_key,
      }));
    }
    return cps?.studio_partners || [];
  }, [partnerScope, cps?.partners, cps?.studio_partners, current?.display_name]);

  const partnerColumns: ColumnsType<WxCpsPartnerRecord & { display_name: string }> = [
    {
      title: '合作方 / 达人名称',
      dataIndex: 'partner_name',
      key: 'partner_name',
      width: 240,
      render: (name: string, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{name}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            ID: {r.partner_id}
          </Text>
        </Space>
      ),
    },
    {
      title: '渠道场景',
      dataIndex: 'scene',
      key: 'scene',
      width: 110,
      render: (s: string) =>
        s === 'shortvideo' ? (
          <Tag color="purple">短视频达人</Tag>
        ) : s === 'public_account' ? (
          <Tag color="cyan">公众号</Tag>
        ) : (
          <Tag color="blue">服务商收录</Tag>
        ),
    },
    {
      title: '收录游戏',
      dataIndex: 'display_name',
      key: 'display_name',
      width: 150,
      render: (name: string, r) => (
        <Space size={6}>
          <GameIcon gameKey={r.game_key} name={name} size={20} />
          <a onClick={() => onSelectGame(r.game_key)}>{name}</a>
        </Space>
      ),
    },
    {
      title: '活跃天数',
      dataIndex: 'active_days',
      key: 'active_days',
      width: 90,
      align: 'right',
      render: (v: number) => `${v} 天`,
    },
    {
      title: '首次 / 最近活跃',
      key: 'dates',
      width: 190,
      render: (_, r) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {r.first_seen_date || '—'} → {r.last_seen_date || '—'}
        </Text>
      ),
    },
    {
      title: '播放 / 新增 / 流水',
      key: 'perf',
      width: 180,
      align: 'right',
      render: (_, r) =>
        r.scene === 'shortvideo' ? (
          <span>
            播放 {r.video_plays} · 新增 {r.reg_new_users} · ¥{r.total_revenue_cny.toFixed(2)}
          </span>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>
            已归集入游戏服务商总盘
          </Text>
        ),
    },
  ];

  const lastSyncLabel = cps?.last_synced_at
    ? new Date(cps.last_synced_at).toLocaleString('zh-CN', { hour12: false })
    : '尚未同步';

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部全盘 16 游 CPS 汇总卡 */}
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6} lg={4}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title={
                <Tooltip title="工作室全盘已开通微信 CPS 零前置费分销的游戏数 / 窗口内实际产生流量的游戏数">
                  <span>
                    已开 / 起量游戏 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={totals?.enabled_games ?? 0}
              suffix={`/ ${totals?.synced_games ?? studioGames.length} 款`}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              已有真实量：{totals?.active_games ?? 0} 款
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6} lg={5}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title="全盘 CPS 零费新增"
              value={totals?.total_reg_new ?? 0}
              suffix="人"
              prefix={<TeamOutlined style={{ color: '#3b82f6' }} />}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              30天回流 +{totals?.total_backflow_new ?? 0} 人 · 活跃人日 {totals?.total_reg_active ?? 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6} lg={5}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title="全盘 CPS 贡献流水"
              value={totals?.total_rev ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#059669' }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              广告 ¥{(totals?.total_ad_rev ?? 0).toFixed(2)} · 内购 ¥{(totals?.total_iap_rev ?? 0).toFixed(2)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} md={6} lg={5}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title={
                <Tooltip title="全盘 CPS 新增玩家广告变现千次曝光单价（eCPM），越高代表用户商业化质量越好">
                  <span>
                    全盘 CPS eCPM <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={totals?.avg_ecpm_cny ?? 0}
              precision={1}
              prefix="¥"
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              广告总曝光 {totals?.total_ad_impressions ?? 0} 次
            </Text>
          </Card>
        </Col>
        <Col xs={24} md={12} lg={5}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title="短视频播放 / 活跃合作方"
              value={totals?.total_sv_plays ?? 0}
              suffix="播"
              prefix={<PlayCircleOutlined style={{ color: '#7c3aed' }} />}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              合作服务商/达人 {totals?.total_partners ?? 0} 条 · 更新 {lastSyncLabel.slice(5, 16)}
            </Text>
          </Card>
        </Col>
      </Row>

      {/* AI 跨游白话深度诊断卡 */}
      {cps?.insights && cps.insights.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <BulbOutlined style={{ color: '#f59e0b' }} />
              <span>跨游 CPS 深度洞察与决策建议（基于全工作室 16 款游戏真实数据）</span>
            </Space>
          }
        >
          <Row gutter={[12, 12]}>
            {cps.insights.map((ins, i) => (
              <Col xs={24} md={12} key={i}>
                <Alert
                  type={ins.level}
                  showIcon
                  message={<Text strong>{ins.title}</Text>}
                  description={
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      <Text style={{ fontSize: 12 }}>{ins.detail}</Text>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        👉 建议动作：{ins.action}
                      </Text>
                    </Space>
                  }
                />
              </Col>
            ))}
          </Row>
        </Card>
      )}

      {/* 全工作室 16 游横向对比表 + 双轴可视化图 */}
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={15}>
          <Card
            size="small"
            title={
              <Space>
                <TrophyOutlined style={{ color: '#d97706' }} />
                <span>全工作室 16 款游戏 CPS 表现对比（点击任意行切换详情）</span>
              </Space>
            }
            extra={
              <Text type="secondary" style={{ fontSize: 12 }}>
                统计窗口：{cps?.from_date} ~ {cps?.to_date}
              </Text>
            }
          >
            <Table
              rowKey="game_key"
              size="small"
              columns={gameColumns}
              dataSource={studioGames}
              loading={loading && !cps}
              pagination={false}
              scroll={{ x: 960, y: 420 }}
              onRow={(record) => ({
                onClick: () => onSelectGame(record.game_key),
                style: {
                  cursor: 'pointer',
                  background:
                    record.game_key === selectedGameKey ? 'rgba(124, 58, 237, 0.06)' : undefined,
                },
              })}
            />
          </Card>
        </Col>

        <Col xs={24} xl={9}>
          <Card
            size="small"
            title={
              <Space>
                <FireOutlined style={{ color: '#ef4444' }} />
                <span>起量游戏对比：新增人数 vs 贡献流水</span>
              </Space>
            }
            style={{ height: '100%' }}
          >
            {studioCompareOption ? (
              <AnalyticsChart option={studioCompareOption} height={390} framed={false} />
            ) : (
              <Empty description="暂无起量游戏的 CPS 对比数据" style={{ padding: '80px 0' }} />
            )}
          </Card>
        </Col>
      </Row>

      {/* 当前聚焦游戏的场景配置 + 每日趋势 */}
      {current && (
        <Card
          size="small"
          title={
            <Space>
              <GameIcon gameKey={current.game_key} name={current.display_name} size={22} />
              <Title level={5} style={{ margin: 0 }}>
                {current.display_name} · CPS 每日漏斗趋势与三大场景状态
              </Title>
            </Space>
          }
          extra={
            <Segmented
              size="small"
              value={sceneFilter}
              onChange={(v) => setSceneFilter(v as WxCpsSceneType)}
              options={[
                { label: '全场景总盘', value: 'all' },
                { label: '服务商渠道', value: 'fuwu' },
                { label: '短视频达人', value: 'shortvideo' },
                { label: '公众号文章', value: 'public_account' },
              ]}
            />
          }
        >
          <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
            {(
              [
                ['服务商场景（360/顺网/Soul/虫虫）', current.scenes.fuwu, `新增 ${current.fuwu_reg_new_users} 人 · ¥${current.fuwu_revenue_cny.toFixed(2)}`],
                ['短视频场景（视频号达人任务）', current.scenes.shortvideo, `播放 ${current.sv_video_plays} · 点击 ${current.sv_component_clicks} · 新增 ${current.sv_reg_new_users} 人`],
                ['公众号场景（文章挂载卡片）', current.scenes.public_account, `阅读 ${current.oa_reads} · 点击 ${current.oa_clicks} · 新增 ${current.oa_reg_new_users} 人`],
              ] as const
            ).map(([title, cfg, perfText]) => {
              const pending = Boolean(cfg.open && cfg.effective_from && cfg.effective_from > todayKey);
              return (
                <Col xs={24} md={8} key={title}>
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 10,
                      border: '1px solid var(--border-subtle, #e5e7eb)',
                      background: 'var(--bg-subtle, rgba(15, 23, 42, 0.02))',
                    }}
                  >
                    <Space style={{ width: '100%', justifyContent: 'space-between' }}>
                      <Text strong style={{ fontSize: 13 }}>
                        {title}
                      </Text>
                      {cfg.open ? (
                        pending ? (
                          <Tag icon={<ClockCircleOutlined />} color="processing">
                            {cfg.effective_from} 生效
                          </Tag>
                        ) : (
                          <Tag icon={<CheckCircleFilled />} color="success">
                            已开启 · {cfg.reg_pct}%
                          </Tag>
                        )
                      ) : (
                        <Tag>未开启</Tag>
                      )}
                    </Space>
                    <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>
                      {perfText}
                      {cfg.open && ` · 回流分佣 ${cfg.backflow_pct}%`}
                    </div>
                  </div>
                </Col>
              );
            })}
          </Row>

          {dailyTrendOption ? (
            <AnalyticsChart option={dailyTrendOption} height={290} framed={false} />
          ) : (
            <Alert
              type="info"
              showIcon
              icon={<InfoCircleOutlined />}
              message={`「${current.display_name}」在「${SCENE_LABELS[sceneFilter]}」暂无日级数据`}
              description={
                current.scenes.fuwu.effective_from && current.scenes.fuwu.effective_from > todayKey
                  ? `该游戏 CPS 刚刚开通，将于 ${current.scenes.fuwu.effective_from} 正式生效；生效后 Runner 每小时会自动把新增、曝光、流水与达人明细拉回此图。`
                  : '点击上方 16 游排行榜中的「墨字防线」「营救宋江」「别捞水果」「一裙又一裙」，可立刻交互查看已有真实流量的 30 天日级曲线。'
              }
            />
          )}
        </Card>
      )}

      {/* 合作服务商 & 短视频达人明细表 */}
      <Card
        size="small"
        title={
          <Space>
            <Badge status="processing" />
            <span>已收录合作服务商 & 达人明细</span>
          </Space>
        }
        extra={
          <Segmented
            size="small"
            value={partnerScope}
            onChange={(v) => setPartnerScope(v as 'current' | 'studio')}
            options={[
              { label: `全工作室 (${cps?.studio_partners?.length ?? 0})`, value: 'studio' },
              { label: `仅 ${current?.display_name || selectedGameKey} (${cps?.partners?.length ?? 0})`, value: 'current' },
            ]}
          />
        }
      >
        <Table
          rowKey={(r) => `${r.game_key}_${r.scene}_${r.partner_id}`}
          size="small"
          columns={partnerColumns}
          dataSource={visiblePartners}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
          scroll={{ x: 860 }}
          locale={{
            emptyText:
              partnerScope === 'current'
                ? '当前游戏暂无独立展示的服务商/达人明细，可切到「全工作室」查看全部 16 款游戏已接入的合作方'
                : '暂无合作方记录',
          }}
        />
      </Card>
    </Space>
  );
}
