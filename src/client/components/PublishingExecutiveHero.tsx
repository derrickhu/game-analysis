import { useMemo } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Empty,
  Row,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowRightOutlined,
  FundOutlined,
  QuestionCircleOutlined,
  RocketOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';

import {
  CHANNEL_GROUP_META,
  type PublishingDigestResponse,
  type WxChannelsOverviewResponse,
  type WxCpsOverviewResponse,
} from '../../shared/publishing';
import { AnalyticsChart } from './AnalyticsChart';

const { Text } = Typography;

interface Props {
  gameName: string;
  digest: PublishingDigestResponse | null;
  cps: WxCpsOverviewResponse | null;
  channels: WxChannelsOverviewResponse | null;
  loading: boolean;
  dateRangeLabel: string;
  onJumpTab: (tabKey: string) => void;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

/**
 * 发行中心顶部「5 秒看懂驾驶舱」：
 * - 用老板一秒能看懂的白话指标 + 悬浮达标线替代晦涩工程术语；
 * - 左侧交互式七大渠道新增结构图，右侧 CPS/内容趋势与一句话发行诊断。
 */
export function PublishingExecutiveHero({
  gameName,
  digest,
  cps,
  channels,
  loading,
  dateRangeLabel,
  onJumpTab,
}: Props) {
  const summary = digest?.summary;
  const curCps = cps?.current_game;
  const studioCps = cps?.studio_totals;

  // 仅统计当前游戏关联的官号视频播放/互动，绝不把全公司其他游戏视频混入单游 KPI
  const officialStats = useMemo(() => {
    const accounts = channels?.accounts || [];
    const targetGameKey = digest?.game_key || '';
    const relatedCreativeIds = new Set(
      (channels?.jobs || [])
        .filter((j) => (!targetGameKey || j.game_key === targetGameKey) && j.creative_id)
        .map((j) => j.creative_id),
    );
    let feeds = 0;
    let plays = 0;
    let likes = 0;
    let fans = 0;
    let alive = false;
    for (const a of accounts) {
      fans += a.fans_count || 0;
      if (a.session_alive) alive = true;
      for (const p of a.recent_posts || []) {
        const matchesGame =
          !targetGameKey ||
          (p.linked_creative_id && relatedCreativeIds.has(p.linked_creative_id)) ||
          (gameName && (p.title || '').includes(gameName));
        if (!matchesGame) continue;
        feeds += 1;
        plays += p.play_count || 0;
        likes += p.like_count || 0;
      }
    }
    const pendingJobs = (channels?.jobs || []).filter(
      (j) =>
        j.action === 'publish_video' &&
        j.status === 'pending_review' &&
        (!targetGameKey || j.game_key === targetGameKey),
    ).length;
    return { fans, feeds, plays, likes, alive, pendingJobs };
  }, [channels, digest?.game_key, gameName]);

  const totalCost = summary?.total_cost_cny ?? 0;
  const isPureFree = totalCost <= 0;

  // 左图：七大渠道新增来源横向条形图（大白话，零缩写）
  const channelChartOption = useMemo(() => {
    const rows = (digest?.channel_groups || [])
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
            `新增玩家：<b>${r.new_users} 人</b>`,
            `次留 D1：<b>${fmtPct(r.d1_retention_rate)}</b>`,
            `估算变现：<b>¥${r.revenue_estimated_cny.toFixed(2)}</b>（人均 ¥${(r.avg_ltv_estimated_cny ?? 0).toFixed(2)}）`,
            `推广投入：¥${r.cost_cny.toFixed(2)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 118, right: 34, top: 14, bottom: 26 },
      xAxis: { type: 'value', minInterval: 1 },
      yAxis: {
        type: 'category',
        data: rows.map((r) => CHANNEL_GROUP_META[r.channel_group]?.shortLabel || r.label),
        axisLabel: { fontSize: 12 },
      },
      series: [
        {
          name: '新增玩家',
          type: 'bar',
          barMaxWidth: 22,
          label: { show: true, position: 'right', formatter: '{c} 人', fontSize: 11 },
          data: rows.map((r) => ({
            value: r.new_users,
            itemStyle: {
              borderRadius: [0, 6, 6, 0],
              color: CHANNEL_GROUP_META[r.channel_group]?.color || '#3b82f6',
            },
          })),
        },
      ],
    };
  }, [digest?.channel_groups]);

  // 右图：当前游戏 CPS 30 天曲线；若当前游戏暂无数据则自动展示全工作室起量游戏排行，永不空屏
  const rightChartData = useMemo(() => {
    const curRows = (cps?.daily_series || []).filter((r) => r.scene === 'all');
    if (curRows.length > 0) {
      return {
        title: `${gameName} · CPS 每日新增与创收趋势`,
        option: {
          tooltip: { trigger: 'axis' },
          legend: { top: 0, data: ['CPS新增(人)', '贡献流水(¥)'] },
          grid: { left: 42, right: 48, top: 32, bottom: 26 },
          xAxis: { type: 'category', data: curRows.map((r) => r.date_key.slice(5)) },
          yAxis: [
            { type: 'value', minInterval: 1 },
            { type: 'value', axisLabel: { formatter: '¥{value}' } },
          ],
          series: [
            {
              name: 'CPS新增(人)',
              type: 'bar',
              barMaxWidth: 18,
              itemStyle: { borderRadius: [4, 4, 0, 0], color: '#7c3aed' },
              data: curRows.map((r) => r.reg_new_users),
            },
            {
              name: '贡献流水(¥)',
              type: 'line',
              yAxisIndex: 1,
              smooth: true,
              lineStyle: { width: 2.5, color: '#10b981' },
              itemStyle: { color: '#10b981' },
              data: curRows.map((r) => r.total_revenue_cny),
            },
          ],
        },
      };
    }

    const activeStudio = (cps?.studio_games || [])
      .filter((g) => g.reg_new_users > 0 || g.total_revenue_cny > 0)
      .slice(0, 7);
    if (!activeStudio.length) return null;
    return {
      title: `全工作室 CPS 起量游戏参照（${gameName} 暂无 CPS 流水，点下方看全盘）`,
      option: {
        tooltip: { trigger: 'axis' },
        legend: { top: 0, data: ['CPS新增(人)', '贡献流水(¥)'] },
        grid: { left: 42, right: 48, top: 32, bottom: 42 },
        xAxis: {
          type: 'category',
          data: activeStudio.map((g) => g.display_name),
          axisLabel: { rotate: 20, fontSize: 11 },
        },
        yAxis: [
          { type: 'value', minInterval: 1 },
          { type: 'value', axisLabel: { formatter: '¥{value}' } },
        ],
        series: [
          {
            name: 'CPS新增(人)',
            type: 'bar',
            barMaxWidth: 22,
            itemStyle: { borderRadius: [5, 5, 0, 0], color: '#3b82f6' },
            data: activeStudio.map((g) => g.reg_new_users),
          },
          {
            name: '贡献流水(¥)',
            type: 'line',
            yAxisIndex: 1,
            smooth: true,
            lineStyle: { width: 2.5, color: '#10b981' },
            itemStyle: { color: '#10b981' },
            data: activeStudio.map((g) => g.total_revenue_cny),
          },
        ],
      },
    };
  }, [cps, gameName]);

  // 一句话 AI 白话发行体检
  const diagnosis = useMemo(() => {
    const todayKey = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const eff = curCps?.scenes?.shortvideo?.effective_from || curCps?.scenes?.fuwu?.effective_from;
    if (eff && eff > todayKey && (curCps?.reg_new_users ?? 0) === 0) {
      return {
        type: 'info' as const,
        headline: `${gameName} CPS 将于 ${eff} 生效，当前待审视频 ${officialStats.pendingJobs} 条`,
        detail: `其余游戏近 30 天 CPS 累计新增 ${studioCps?.total_reg_new ?? 0} 人（¥${(studioCps?.total_rev ?? 0).toFixed(2)}），主要来自服务商收录；短视频达人播放为 0，待视频号挂小游戏链接后可开始测试短视频带量。`,
      };
    }
    if ((curCps?.reg_new_users ?? 0) > 0 && (curCps?.sv_video_plays ?? 0) === 0) {
      return {
        type: 'success' as const,
        headline: `${gameName} CPS 新增 ${curCps?.reg_new_users} 人（收入 ¥${curCps?.total_revenue_cny.toFixed(2)} · eCPM ¥${curCps?.avg_ecpm_cny.toFixed(1)}）`,
        detail: `目前新增来自服务商收录（单人产值 ¥${curCps?.rev_per_new_user_cny.toFixed(3)}），短视频达人播放仍为 0，可同步推进官号发片和达人合作测试。`,
      };
    }
    if ((summary?.total_new_users ?? 0) === 0) {
      return {
        type: 'warning' as const,
        headline: `${gameName} 当前窗口尚无归因新增，建议先从「CPS 零费分销 + 视频号官号直链」启动冷启`,
        detail: `视频号待审核视频 ${officialStats.pendingJobs} 条，全工作室已有 ${studioCps?.active_games ?? 0} 款游戏通过 CPS 服务商拿到零成本新增。`,
      };
    }
    return {
      type: 'success' as const,
      headline: `${gameName} 窗口新增 ${summary?.total_new_users ?? 0} 人，变现 ¥${(summary?.total_revenue_cny ?? 0).toFixed(2)}${isPureFree ? '（0 付费买量纯免费阶段）' : `，综合现金 ROAS ${fmtPct(summary?.blended_roas)}`}`,
      detail: `其中已知渠道 ${summary?.known_channel_users ?? 0} 人、口令跨平台染色 ${summary?.code_backfill_users ?? 0} 人、自然流量 ${summary?.organic_users ?? 0} 人；点左侧任意渠道可核查留存与回本质量。`,
    };
  }, [gameName, curCps, studioCps, officialStats, summary, isPureFree]);

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 1) 一句话白话发行诊断 */}
      <Alert
        type={diagnosis.type}
        showIcon
        icon={<ThunderboltOutlined />}
        message={<Text strong>{diagnosis.headline}</Text>}
        description={diagnosis.detail}
        action={
          <Space wrap>
            <Button size="small" type="primary" ghost onClick={() => onJumpTab('cps_hub')}>
              看全游 CPS 表现 <ArrowRightOutlined />
            </Button>
            {officialStats.pendingJobs > 0 && (
              <Button size="small" onClick={() => onJumpTab('official_studio')}>
                审片发视频 ({officialStats.pendingJobs})
              </Button>
            )}
          </Space>
        }
      />

      {/* 2) 5 张白话北极星核心 KPI 卡 */}
      <Row gutter={[12, 12]}>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !digest}>
            <Statistic
              title={
                <Tooltip title="所选日期窗口内，游戏新增玩家总数（含各渠道直接归因 + 跨平台口令染色 + 自然量）">
                  <span>
                    窗口新增玩家 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={summary?.total_new_users ?? 0}
              suffix="人"
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              渠道 {summary?.known_channel_users ?? 0} · 口令 {summary?.code_backfill_users ?? 0} · 自然 {summary?.organic_users ?? 0}
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !cps}>
            <Statistic
              title={
                <Tooltip title="微信 MP CPS 合作带来的 0 前置费用新增（上为当前游戏，下为全工作室 16 游合计）">
                  <span>
                    CPS 零费新增 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={curCps?.reg_new_users ?? 0}
              suffix="人"
              valueStyle={{ color: (curCps?.reg_new_users ?? 0) > 0 ? '#7c3aed' : undefined }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              全盘 16 游累计 <Text strong>{studioCps?.total_reg_new ?? 0}</Text> 人 · ¥{(studioCps?.total_rev ?? 0).toFixed(2)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={5}>
          <Card size="small" loading={loading && !channels}>
            <Statistic
              title={
                <Tooltip title="官方视频号账号已发布作品的播放量 + CPS 短视频达人总播放量">
                  <span>
                    内容总播放量 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={officialStats.plays + (curCps?.sv_video_plays ?? 0)}
              suffix="播"
              prefix={<RocketOutlined style={{ color: '#2563eb' }} />}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              官号作品 {officialStats.feeds} 条 · 待审 {officialStats.pendingJobs} 条
            </Text>
          </Card>
        </Col>
        <Col xs={12} sm={12} lg={4}>
          <Card size="small" loading={loading && !digest}>
            <Statistic
              title={
                <Tooltip title="窗口期内流量主广告真值变现（若无真值则用估算值），加上当前游戏 CPS 贡献流水对比">
                  <span>
                    窗口变现收入 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={summary?.total_revenue_cny ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#059669' }}
            />
            <Text type="secondary" style={{ fontSize: 12 }}>
              真值 ¥{(summary?.real_publisher_revenue_cny ?? 0).toFixed(2)} · {dateRangeLabel}
            </Text>
          </Card>
        </Col>
        <Col xs={24} sm={12} lg={5}>
          <Card size="small" loading={loading && !digest}>
            <Statistic
              title={
                <Tooltip title="综合回本率 = 窗口变现收入 ÷ 全渠道推广总成本（≥100% 即现金回本；0 成本纯免费阶段不计算付费 ROAS）">
                  <span>
                    投入成本 & 回本率 <QuestionCircleOutlined />
                  </span>
                </Tooltip>
              }
              value={
                isPureFree
                  ? '纯免费推广'
                  : summary?.blended_roas !== null && summary?.blended_roas !== undefined
                    ? `${(summary.blended_roas * 100).toFixed(1)}%`
                    : '—'
              }
              valueStyle={{
                fontSize: isPureFree ? 20 : 24,
                color: isPureFree
                  ? '#059669'
                  : (summary?.blended_roas ?? 0) >= 1
                    ? '#059669'
                    : '#d97706',
              }}
            />
            <Space size={6}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                投入 ¥{totalCost.toFixed(2)}
              </Text>
              {isPureFree ? (
                <Tag color="green" style={{ margin: 0, fontSize: 11 }}>
                  0 买量消耗
                </Tag>
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  含激励 {fmtPct(summary?.blended_roas_with_incentive)}
                </Text>
              )}
            </Space>
          </Card>
        </Col>
      </Row>

      {/* 3) 双栏交互可视化图表（左：流量来源结构 / 右：CPS 趋势或全游参照） */}
      <Row gutter={[14, 14]}>
        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={
              <Space>
                <FundOutlined style={{ color: '#2563eb' }} />
                <span>{gameName} · 玩家从哪来（七大流量来源新增拆解）</span>
              </Space>
            }
            extra={
              <Button size="small" type="link" onClick={() => onJumpTab('traffic_ledger')}>
                查明细与回本 →
              </Button>
            }
          >
            {channelChartOption ? (
              <AnalyticsChart option={channelChartOption} height={240} framed={false} />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="当前窗口暂无新增归因，可切换「近 30 天」或点右上角「重算归因」"
                style={{ padding: '44px 0' }}
              />
            )}
          </Card>
        </Col>

        <Col xs={24} lg={12}>
          <Card
            size="small"
            title={
              <Space>
                <RocketOutlined style={{ color: '#7c3aed' }} />
                <span>{rightChartData?.title || 'CPS 零前置费渠道趋势'}</span>
              </Space>
            }
            extra={
              <Button size="small" type="link" onClick={() => onJumpTab('cps_hub')}>
                进 CPS 达人中心 →
              </Button>
            }
          >
            {rightChartData ? (
              <AnalyticsChart option={rightChartData.option} height={240} framed={false} />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="等待首次同步全工作室 16 款游戏 CPS 表现数据"
                style={{ padding: '44px 0' }}
              />
            )}
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
