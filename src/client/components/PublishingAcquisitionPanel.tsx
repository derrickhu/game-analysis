import { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CloudUploadOutlined,
  CompassOutlined,
  DeleteOutlined,
  PlusOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { ALL_GAMES } from '../../shared/games';
import {
  CHANNEL_GROUP_META,
  type ChannelCostRecord,
  type ChannelGroup,
  type GiftCodeAttributionRecord,
  type OcpxPaybackDraft,
  type PublishingCodeBackfillRow,
  type PublishingDigestResponse,
  type PublishingGamePulse48hRow,
  type PublishingGranularSourceRow,
  type PublishingPortfolioChannelRow,
  type PublishingPortfolioResponse,
  type StudioAutopilotBriefResponse,
  type WxCpsOverviewResponse,
} from '../../shared/publishing';
import {
  evaluatePaidUaReadiness,
  type PublishingPillarKey,
} from '../../shared/publishing-executive-summary';
import { GameIcon } from './GameIcon';
import { PublishingCpsPanel } from './PublishingCpsPanel';
import { StudioMatrixConsolePanel } from './PublishingMatrixAndCardsPanel';

const { Text, Title } = Typography;

export type AcquisitionSubTab = 'ua_readiness' | 'sources' | 'cps' | 'matrix';

const COST_TYPE_LABELS: Record<string, string> = {
  video_boost: '视频号加热金',
  kol_fee: '达人/主播坑位费',
  koc_fee: '小红书/B站 KOC 稿费',
  cps_payable: 'CPS 联运应付分成',
  ad_spend: '其他付费买量消耗',
  other: '其他推广费用',
};

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtCny(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(2)}`;
}

interface Props {
  activeSubTab: AcquisitionSubTab;
  onChangeSubTab: (tab: AcquisitionSubTab) => void;
  gameKey: string;
  onSelectGame: (gk: string) => void;
  windowDays: number;
  portfolio: PublishingPortfolioResponse | null;
  brief: StudioAutopilotBriefResponse | null;
  digest: PublishingDigestResponse | null;
  cpsOverview: WxCpsOverviewResponse | null;
  costs: ChannelCostRecord[];
  giftCodes: GiftCodeAttributionRecord[];
  loading: boolean;
  backfilling: boolean;
  onRunBackfill: (recomputeAttr: boolean) => void;
  onOpenCostModal: () => void;
  onDeleteCost: (id: number) => void;
  onOpenCodeModal: () => void;
  onOpenCodeImport: () => void;
  onDeleteGiftCode: (code: string) => void;
  onDrillGame: (gameKey: string, targetTab?: string) => void;
  onNavigatePillar: (pillar: PublishingPillarKey, opts?: { subTab?: string; gameKey?: string }) => void;
}

/**
 * 「渠道与买量」中心：
 * 集中回答老板两个最关键的获客问题：
 * 1) 我们的买量现在 OK 不 OK？（oCPX 三绿门禁 + 回本 CPI 红线 + 真实花费/ROAS + 成本台账）
 * 2) 各渠道来源到底怎么样？（7大渠道 + 10维细分来源 + 48h分游戏实时转化 + 口令码染色 + 达人CPS + 跨游矩阵）
 */
export function PublishingAcquisitionPanel({
  activeSubTab,
  onChangeSubTab,
  gameKey,
  onSelectGame,
  windowDays,
  portfolio,
  brief,
  digest,
  cpsOverview,
  costs,
  giftCodes,
  loading,
  backfilling,
  onRunBackfill,
  onOpenCostModal,
  onDeleteCost,
  onOpenCodeModal,
  onOpenCodeImport,
  onDeleteGiftCode,
  onDrillGame,
  onNavigatePillar,
}: Props) {
  const [sourceTableMode, setSourceTableMode] = useState<'group' | 'granular'>('group');
  const ua = useMemo(() => evaluatePaidUaReadiness(portfolio, brief), [portfolio, brief]);
  const pulse = portfolio?.realtime_pulse;
  const gameName = ALL_GAMES.find((g) => g.gameKey === gameKey)?.displayName || gameKey;

  const ocpxCols: ColumnsType<OcpxPaybackDraft> = [
    {
      title: '游戏',
      key: 'game',
      width: 160,
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <Space direction="vertical" size={0}>
            <Text strong>{r.display_name}</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              7日新客 {r.sample_new_users_7d} 人
            </Text>
          </Space>
        </Space>
      ),
    },
    {
      title: 'oCPX 三绿门禁',
      key: 'gates',
      width: 245,
      render: (_, r) => (
        <Space direction="vertical" size={4}>
          <Space size={4} wrap>
            <Tag color={r.ready_for_live ? 'success' : 'error'} style={{ margin: 0 }}>
              {r.passed_gate_count}/{r.total_gate_count} 绿
            </Tag>
            {r.checks.map((ck) => (
              <Tooltip key={ck.key} title={`${ck.label}：${ck.detail}（门槛 ${ck.threshold_label}）`}>
                <Tag
                  color={ck.passed ? 'success' : 'default'}
                  icon={ck.passed ? <CheckCircleFilled /> : <CloseCircleFilled />}
                  style={{ margin: 0, fontSize: 11, cursor: 'help' }}
                >
                  {ck.key === 'click_id_coverage' ? '回传' : ck.key === 'level1_clear_rate' ? '首关' : '曝光'}
                </Tag>
              </Tooltip>
            ))}
          </Space>
          {r.blocking_reasons.length > 0 && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              卡点：{r.blocking_reasons[0]}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: 'D1 / eCPM',
      key: 'd1',
      align: 'right',
      width: 110,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{fmtPct(r.d1_retention_rate)}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            eCPM ¥{r.est_ecpm_cny.toFixed(0)}
          </Text>
        </Space>
      ),
    },
    {
      title: '估算 D7 LTV (纯现金)',
      dataIndex: 'est_d7_ltv_cash_cny',
      align: 'right',
      width: 130,
      render: (v: number | null) => fmtCny(v),
    },
    {
      title: '含 180 天激励回本 CPI',
      dataIndex: 'breakeven_cpi_incentive_cny',
      align: 'right',
      width: 155,
      render: (v: number | null) => (
        <Text strong style={{ color: v !== null && v > 0 ? '#10b981' : undefined }}>
          {v !== null ? `≤ ¥${v.toFixed(2)}` : '—'}
        </Text>
      ),
    },
    {
      title: '买量结论（Draft-Only）',
      key: 'verdict',
      width: 230,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={r.verdict === 'ready_draft_only' ? 'gold' : 'default'} style={{ margin: 0 }}>
            {r.verdict === 'ready_draft_only'
              ? '✅ 可测投 ¥300/天（需老板手开）'
              : '🔒 暂不建议盲目买量'}
          </Tag>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.stop_loss_48h_rule}
          </Text>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'act',
      width: 90,
      render: (_, r) => (
        <Button
          type="link"
          size="small"
          style={{ padding: 0 }}
          onClick={() => onDrillGame(r.game_key, 'traffic_ledger')}
        >
          单游账 <ArrowRightOutlined />
        </Button>
      ),
    },
  ];

  const studioChannelCols: ColumnsType<PublishingPortfolioChannelRow> = [
    {
      title: '渠道大类',
      key: 'label',
      width: 250,
      render: (_, r) => {
        const meta = CHANNEL_GROUP_META[r.channel_group];
        return (
          <Space direction="vertical" size={0}>
            <Tag color={r.color || meta?.color} style={{ margin: 0, width: 'fit-content' }}>
              {r.label}
            </Tag>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {meta?.description || ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '全公司新增',
      dataIndex: 'new_users',
      align: 'right',
      width: 115,
      sorter: (a, b) => a.new_users - b.new_users,
      render: (v: number) => <Text strong>{v.toLocaleString()} 人</Text>,
    },
    {
      title: '新增占比',
      dataIndex: 'share_pct',
      align: 'right',
      width: 100,
      render: (v: number) => `${(v * 100).toFixed(1)}%`,
    },
    {
      title: '推广投入',
      dataIndex: 'cost_cny',
      align: 'right',
      width: 110,
      render: (v: number) => fmtCny(v),
    },
    {
      title: '渠道 CPI',
      key: 'cpi',
      align: 'right',
      width: 100,
      render: (_, r) => (r.cost_cny > 0 && r.new_users > 0 ? fmtCny(r.cost_cny / r.new_users) : '¥0.00'),
    },
  ];

  const granularCols: ColumnsType<PublishingGranularSourceRow> = [
    {
      title: '细分流量入口',
      key: 'label',
      width: 230,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Space size={6}>
            <span
              style={{
                display: 'inline-block',
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: r.color || '#38bdf8',
              }}
            />
            <Text strong>{r.label}</Text>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.description}
          </Text>
        </Space>
      ),
    },
    {
      title: '新增玩家',
      dataIndex: 'new_users',
      align: 'right',
      width: 110,
      sorter: (a, b) => a.new_users - b.new_users,
      render: (v: number) => <Text strong>{v.toLocaleString()} 人</Text>,
    },
    {
      title: '占比',
      dataIndex: 'share_pct',
      align: 'right',
      width: 88,
      render: (v: number) => `${(v * 100).toFixed(1)}%`,
    },
    {
      title: '主要流入游戏',
      key: 'top_games',
      render: (_, r) =>
        r.top_games.length > 0 ? (
          <Space size={6} wrap>
            {r.top_games.map((g) => (
              <Tag
                key={g.game_key}
                color="geekblue"
                style={{ margin: 0, cursor: 'pointer' }}
                onClick={() => onDrillGame(g.game_key)}
              >
                {g.display_name} {g.users}人
              </Tag>
            ))}
          </Space>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  const pulseGameCols: ColumnsType<PublishingGamePulse48hRow> = [
    {
      title: '游戏',
      dataIndex: 'display_name',
      width: 155,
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
      title: '主动搜一搜(今/昨)',
      key: 'wx_search',
      width: 145,
      align: 'right',
      render: (_, r) => (
        <Text strong style={{ color: r.today_wx_search + r.yesterday_wx_search > 0 ? '#10b981' : undefined }}>
          今 {r.today_wx_search} / 昨 {r.yesterday_wx_search}
        </Text>
      ),
    },
    {
      title: '48h 口令 / CPS / 矩阵',
      key: 'channels_48h',
      width: 175,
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
      title: '48h 最大来源',
      dataIndex: 'top_source_label',
      width: 136,
      render: (v: string) => <Text style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: '今估收 / 昨实结',
      key: 'rev_48h',
      width: 148,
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

  const costCols: ColumnsType<ChannelCostRecord> = [
    { title: '日期', dataIndex: 'date_key', width: 110 },
    {
      title: '渠道组',
      dataIndex: 'channel_group',
      width: 165,
      render: (g: ChannelGroup) => (
        <Tag color={CHANNEL_GROUP_META[g]?.color}>{CHANNEL_GROUP_META[g]?.label || g}</Tag>
      ),
    },
    { title: '具体渠道 / 达人', dataIndex: 'channel', width: 140, render: (v: string) => v || '—' },
    {
      title: '费用类型',
      dataIndex: 'cost_type',
      width: 130,
      render: (t: string) => COST_TYPE_LABELS[t] || t,
    },
    {
      title: '金额 (¥)',
      dataIndex: 'cost_cny',
      align: 'right',
      width: 105,
      render: (v: number) => <Text strong>{fmtCny(v)}</Text>,
    },
    { title: '备注', dataIndex: 'note', ellipsis: true },
    {
      title: '操作',
      key: 'act',
      width: 68,
      render: (_, r) => (
        <Popconfirm title="删除该成本记录？" onConfirm={() => onDeleteCost(r.id)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  const backfillCols: ColumnsType<PublishingCodeBackfillRow> = [
    {
      title: '口令码',
      dataIndex: 'gift_code',
      width: 135,
      render: (v: string) => (
        <Text code strong>
          {v}
        </Text>
      ),
    },
    {
      title: '归属渠道',
      key: 'channel',
      width: 200,
      render: (_, r) => (
        <Space size={4} wrap>
          <Tag color={CHANNEL_GROUP_META[r.channel_group]?.color}>
            {CHANNEL_GROUP_META[r.channel_group]?.shortLabel}
          </Tag>
          <Text>{r.channel}</Text>
        </Space>
      ),
    },
    {
      title: '达人 / 活动 / 创意',
      key: 'creator',
      width: 200,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text>{r.creator_id || r.campaign_id || '—'}</Text>
          {r.creative_id && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.creative_id}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '7 天染色新增',
      dataIndex: 'backfilled_users',
      align: 'right',
      width: 110,
      render: (v: number) => <Text strong>{v.toLocaleString()}</Text>,
    },
    { title: '合作费用', dataIndex: 'cost_cny', align: 'right', width: 95, render: fmtCny },
    { title: 'D1 留存', dataIndex: 'd1_retention_rate', align: 'right', width: 88, render: fmtPct },
    { title: '估算 LTV', dataIndex: 'avg_ltv_estimated_cny', align: 'right', width: 95, render: fmtCny },
    {
      title: '操作',
      key: 'act',
      width: 68,
      render: (_, r) => (
        <Popconfirm title={`删除口令码 ${r.gift_code}？`} onConfirm={() => onDeleteGiftCode(r.gift_code)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  const gameSelectNode = (
    <Select
      size="small"
      value={gameKey}
      onChange={onSelectGame}
      style={{ width: 175 }}
      showSearch
      optionFilterProp="label"
      options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
    />
  );

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 单层子切换栏：清晰 4 块，无二次嵌套 */}
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 8]}>
          <Col>
            <Segmented
              value={activeSubTab}
              onChange={(v) => onChangeSubTab(v as AcquisitionSubTab)}
              options={[
                { label: '💰 买量评估与回本', value: 'ua_readiness' },
                { label: '🧭 各渠道来源与实时转化', value: 'sources' },
                {
                  label: `🤝 达人分销 CPS (${cpsOverview?.studio_totals?.total_reg_new ?? 0}人)`,
                  value: 'cps',
                },
                { label: '🌐 15 游矩阵互推', value: 'matrix' },
              ]}
            />
          </Col>
          <Col>
            <Space size={8}>
              <Text type="secondary" style={{ fontSize: 12 }}>
                单游账本 / 互推目标：
              </Text>
              {gameSelectNode}
            </Space>
          </Col>
        </Row>
      </Card>

      {/* 子视图 1：买量评估与回本 */}
      {activeSubTab === 'ua_readiness' && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card
            size="small"
            style={{
              background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.94), rgba(22, 32, 56, 0.90))',
              borderColor:
                ua.tone === 'success'
                  ? 'rgba(16, 185, 129, 0.45)'
                  : ua.tone === 'error'
                    ? 'rgba(239, 68, 68, 0.45)'
                    : 'rgba(56, 189, 248, 0.32)',
            }}
          >
            <Row gutter={[16, 12]} align="middle" justify="space-between">
              <Col xs={24} lg={16}>
                <Space direction="vertical" size={4}>
                  <Space size={8} wrap>
                    <SafetyCertificateOutlined style={{ color: '#a78bfa', fontSize: 16 }} />
                    <Tag color={ua.tone} style={{ margin: 0, fontWeight: 700, fontSize: 13 }}>
                      {ua.badgeLabel}
                    </Tag>
                    <Text strong style={{ fontSize: 15 }}>
                      {ua.headline}
                    </Text>
                  </Space>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    {ua.detail}
                  </Text>
                </Space>
              </Col>
              <Col xs={24} lg={8} style={{ textAlign: 'right' }}>
                <Space wrap>
                  <Button
                    type="primary"
                    ghost
                    onClick={() => onNavigatePillar('content', { subTab: 'assets' })}
                  >
                    去内容管线选买量素材 →
                  </Button>
                  <Button icon={<PlusOutlined />} onClick={onOpenCostModal}>
                    记一笔渠道成本
                  </Button>
                </Space>
              </Col>
            </Row>

            <Row gutter={[12, 12]} style={{ marginTop: 14 }}>
              <Col xs={12} md={6}>
                <Card size="small" style={{ background: 'rgba(10, 16, 30, 0.72)' }}>
                  <Statistic title="窗口推广总花费" value={ua.totalSpendCny} precision={2} prefix="¥" />
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" style={{ background: 'rgba(10, 16, 30, 0.72)' }}>
                  <Statistic
                    title="综合 ROAS（现金 / 含激励）"
                    value={
                      ua.blendedRoas !== null
                        ? `${(ua.blendedRoas * 100).toFixed(0)}% / ${ua.blendedRoasWithIncentive !== null ? `${(ua.blendedRoasWithIncentive * 100).toFixed(0)}%` : '—'}`
                        : '0 花费阶段'
                    }
                  />
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" style={{ background: 'rgba(10, 16, 30, 0.72)' }}>
                  <Statistic
                    title="已过 oCPX 三绿门禁游戏"
                    value={ua.readyGamesCount}
                    suffix={`/ ${ua.totalEvaluatedGames} 款`}
                    valueStyle={{ color: ua.readyGamesCount > 0 ? '#10b981' : '#94a3b8' }}
                  />
                </Card>
              </Col>
              <Col xs={12} md={6}>
                <Card size="small" style={{ background: 'rgba(10, 16, 30, 0.72)' }}>
                  <Statistic
                    title="主力最高回本 CPI 红线"
                    value={ua.bestBreakevenCpi !== null ? `≤ ¥${ua.bestBreakevenCpi.toFixed(2)}` : '待测算'}
                    valueStyle={{ color: '#38bdf8' }}
                  />
                </Card>
              </Col>
            </Row>
          </Card>

          <Card
            size="small"
            title={
              <Space wrap>
                <Title level={5} style={{ margin: 0 }}>
                  全工作室 oCPX 三绿门禁 & ¥300/天 测投回本测算
                </Title>
                <Tag color="purple">严格 Draft-Only · 永不自动花钱</Tag>
              </Space>
            }
          >
            <Alert
              type="info"
              showIcon
              style={{ marginBottom: 12 }}
              message="只有同时满足「click_id 覆盖率 ≥90%」「首关通关率 ≥75%」「广告曝光率 ≥85%」才允许出小额测投草稿；未达标游戏优先走内容管线免费验证。"
            />
            <Table
              rowKey="game_key"
              size="small"
              columns={ocpxCols}
              dataSource={brief?.ocpx_drafts || []}
              loading={loading && !brief}
              pagination={false}
              scroll={{ x: 1020 }}
            />
          </Card>

          <Card
            size="small"
            title={
              <Space wrap>
                <span>{gameName} · 渠道成本与非广告花费台账 ({costs.length})</span>
                <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
                  （腾讯广告消耗已自动汇总，此处补充加热金、达人费、KOC 稿费与 CPS 分成）
                </Text>
              </Space>
            }
            extra={
              <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onOpenCostModal}>
                记一笔成本
              </Button>
            }
          >
            <Table
              rowKey="id"
              columns={costCols}
              dataSource={costs}
              loading={loading}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              size="small"
              scroll={{ x: 820 }}
            />
          </Card>
        </Space>
      )}

      {/* 子视图 2：各渠道来源与实时转化 */}
      {activeSubTab === 'sources' && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card
            size="small"
            title={
              <Space>
                <CompassOutlined style={{ color: '#38bdf8' }} />
                <span>
                  {sourceTableMode === 'group'
                    ? '全公司 7 大渠道来源总账'
                    : '全公司 10 维细分流量入口（含流入游戏）'}
                </span>
              </Space>
            }
            extra={
              <Segmented
                size="small"
                value={sourceTableMode}
                onChange={(v) => setSourceTableMode(v as 'group' | 'granular')}
                options={[
                  { label: '7 大渠道总账', value: 'group' },
                  { label: '10 维细分入口', value: 'granular' },
                ]}
              />
            }
          >
            {sourceTableMode === 'group' ? (
              <Table
                rowKey="channel_group"
                size="small"
                columns={studioChannelCols}
                dataSource={[...(portfolio?.channel_breakdown || [])].sort((a, b) => b.new_users - a.new_users)}
                loading={loading && !portfolio}
                pagination={false}
              />
            ) : (
              <Table
                rowKey="source_key"
                size="small"
                columns={granularCols}
                dataSource={[...(portfolio?.granular_sources || [])]
                  .filter((r) => r.new_users > 0)
                  .sort((a, b) => b.new_users - a.new_users)}
                loading={loading && !portfolio}
                pagination={false}
              />
            )}
          </Card>

          {pulse && (
            <Card
              size="small"
              title={`分游戏今 / 昨 48h 实时新增与来源明细（${pulse.game_pulse_48h.length} 款活跃，点击行深挖单游）`}
            >
              <Table
                rowKey="game_key"
                size="small"
                columns={pulseGameCols}
                dataSource={pulse.game_pulse_48h}
                pagination={false}
                scroll={{ x: 920 }}
                onRow={(record) => ({
                  onClick: () => onDrillGame(record.game_key),
                  style: { cursor: 'pointer' },
                })}
              />
            </Card>
          )}

          <Card
            size="small"
            title={`${gameName} · 跨平台口令码归因染色 (${giftCodes.length})`}
            extra={
              <Space wrap>
                <Button
                  size="small"
                  icon={<SyncOutlined spin={backfilling} />}
                  loading={backfilling}
                  onClick={() => onRunBackfill(false)}
                >
                  立即扫描染色
                </Button>
                <Button size="small" icon={<CloudUploadOutlined />} onClick={onOpenCodeImport}>
                  批量导入
                </Button>
                <Button size="small" type="primary" icon={<PlusOutlined />} onClick={onOpenCodeModal}>
                  登记口令码
                </Button>
              </Space>
            }
          >
            <Table
              rowKey="gift_code"
              columns={backfillCols}
              dataSource={digest?.code_backfills || []}
              loading={loading}
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              size="small"
              scroll={{ x: 900 }}
            />
          </Card>
        </Space>
      )}

      {/* 子视图 3：达人分销 (CPS) */}
      {activeSubTab === 'cps' && (
        <PublishingCpsPanel
          cps={cpsOverview}
          loading={loading}
          selectedGameKey={gameKey}
          onSelectGame={onSelectGame}
        />
      )}

      {/* 子视图 4：跨游矩阵互推 */}
      {activeSubTab === 'matrix' && (
        <StudioMatrixConsolePanel targetGameKey={gameKey} days={Math.max(1, windowDays)} />
      )}
    </Space>
  );
}
