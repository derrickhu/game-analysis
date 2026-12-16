import { Button, Card, Col, Empty, Popconfirm, Row, Space, Table, Tag, Typography } from 'antd';
import {
  AuditOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  RobotOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { ALL_GAMES } from '../../../shared/games';
import {
  UA_PLATFORM_META,
  type UaAuditLogRecord,
  type UaCampaignRecord,
  type UaDecisionRecord,
} from '../../../shared/ua-ad-center';
import { GameIcon } from '../GameIcon';
import { CAMPAIGN_STATUS_TAG, DECISION_TAG, HEALTH_TAG, fmtCny, fmtPct } from './format';

const { Text } = Typography;

interface Props {
  loading: boolean;
  campaigns: UaCampaignRecord[];
  activeCount: number;
  draftCount: number;
  pendingDecisions: UaDecisionRecord[];
  auditLogs: UaAuditLogRecord[];
  onReviewDecision: (dec: UaDecisionRecord, decision: 'approve' | 'reject') => void;
  onTransitionCampaign: (camp: UaCampaignRecord, action: 'approve_launch' | 'pause' | 'kill') => void;
  onOpenScaleModal: (camp: UaCampaignRecord) => void;
}

export function UaCampaignsTab({
  loading,
  campaigns,
  activeCount,
  draftCount,
  pendingDecisions,
  auditLogs,
  onReviewDecision,
  onTransitionCampaign,
  onOpenScaleModal,
}: Props) {
  const campaignCols: ColumnsType<UaCampaignRecord> = [
    {
      title: '计划 / 游戏 / 池位',
      key: 'name',
      width: 260,
      render: (_, r) => {
        const g = ALL_GAMES.find((x) => x.gameKey === r.game_key);
        const pm = UA_PLATFORM_META[r.platform];
        return (
          <Space direction="vertical" size={3}>
            <Space size={6} wrap>
              <GameIcon gameKey={r.game_key} name={g?.displayName || r.game_key} className="pub-game-icon" />
              <Text strong style={{ fontSize: 13 }}>
                {r.campaign_name}
              </Text>
            </Space>
            <Space size={4} wrap>
              <Tag color={pm?.color} style={{ margin: 0, fontSize: 11 }}>
                {pm?.shortLabel || r.platform}
              </Tag>
              <Tag color={r.pool_type === 'scale_pool' ? 'green' : 'blue'} style={{ margin: 0, fontSize: 11 }}>
                {r.pool_type === 'scale_pool' ? '放量池 70%' : '测款池 30%'}
              </Tag>
              <Tag color={r.funding_source === 'incentive_credit' ? 'gold' : 'default'} style={{ margin: 0, fontSize: 11 }}>
                {r.funding_source === 'incentive_credit' ? '微信180天广告金' : r.funding_source === 'mixed' ? '混合资金' : '现金'}
              </Tag>
            </Space>
          </Space>
        );
      },
    },
    {
      title: '状态 / 健康度',
      key: 'status',
      width: 135,
      render: (_, r) => {
        const st = CAMPAIGN_STATUS_TAG[r.status] || { label: r.status, color: 'default' };
        const ht = r.metrics ? HEALTH_TAG[r.metrics.health_tag] : null;
        return (
          <Space direction="vertical" size={4}>
            <Tag color={st.color} style={{ margin: 0 }}>
              {st.label}
            </Tag>
            {r.status === 'active' && ht && (
              <Tag color={ht.color} style={{ margin: 0, fontSize: 11 }}>
                {ht.label}
              </Tag>
            )}
          </Space>
        );
      },
    },
    {
      title: '日预算 / 目标线',
      key: 'budget',
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>¥{r.daily_budget_cny.toFixed(0)} / 天</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            CPI ≤ ¥{r.target_cpi_cny.toFixed(2)} · D1 ≥ {(r.target_d1_roas * 100).toFixed(0)}%
          </Text>
        </Space>
      ),
    },
    {
      title: '实耗 / 归因新增 / D1次留',
      key: 'spend',
      width: 175,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">尚无实耗</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text strong>{fmtCny(m.spend_cny)}</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              新增 {m.attributed_new_users} · CPI {m.cpi_cny !== null ? `¥${m.cpi_cny.toFixed(2)}` : '—'}
              {m.d1_retention_rate !== null ? ` · D1 ${fmtPct(m.d1_retention_rate)}` : ''}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '裸现金 / 含激励 ROAS',
      key: 'roas',
      width: 165,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">—</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>
              裸现金 D7：<b>{fmtPct(m.naked_d7_roas)}</b>
            </Text>
            <Text style={{ fontSize: 11, color: '#10b981' }}>
              含激励：{fmtPct(m.blended_d7_roas_with_incentive)}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '人工审批操作',
      key: 'actions',
      width: 215,
      render: (_, r) => (
        <Space size={4} wrap>
          {(r.status === 'draft' || r.status === 'approved_paused' || r.status === 'paused') && (
            <Popconfirm
              title={`确认审批并启动计划「${r.campaign_name}」（日预算 ¥${r.daily_budget_cny}）？`}
              onConfirm={() => onTransitionCampaign(r, 'approve_launch')}
            >
              <Button size="small" type="primary" icon={<PlayCircleOutlined />}>
                批复启动
              </Button>
            </Popconfirm>
          )}
          {r.status === 'active' && (
            <>
              <Button size="small" icon={<ThunderboltOutlined />} onClick={() => onOpenScaleModal(r)}>
                调预算
              </Button>
              <Button size="small" icon={<PauseCircleOutlined />} onClick={() => onTransitionCampaign(r, 'pause')}>
                暂停
              </Button>
            </>
          )}
          {r.status !== 'killed' && (
            <Popconfirm
              title="确认止损关停该计划？（关停后不可重启）"
              onConfirm={() => onTransitionCampaign(r, 'kill')}
            >
              <Button size="small" danger icon={<StopOutlined />}>
                关停
              </Button>
            </Popconfirm>
          )}
        </Space>
      ),
    },
  ];

  const auditCols: ColumnsType<UaAuditLogRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 145,
      render: (ts: number) => new Date(ts).toLocaleString('zh-CN', { hour12: false }),
    },
    { title: '操作人', dataIndex: 'actor', width: 90 },
    {
      title: '动作',
      key: 'act',
      width: 140,
      render: (_, r) => <Tag color="geekblue">{`${r.entity_type}:${r.action}`}</Tag>,
    },
    { title: '审计说明', dataIndex: 'note', ellipsis: true },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {pendingDecisions.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <RobotOutlined style={{ color: '#a78bfa' }} />
              <span>AI 盯盘待审批决策流（Draft-Only · 批复后生效）</span>
              <Tag color="purple">{pendingDecisions.length} 条待你拍板</Tag>
            </Space>
          }
        >
          <Row gutter={[12, 12]}>
            {pendingDecisions.map((dec) => {
              const dt = DECISION_TAG[dec.decision_type] || { label: dec.decision_type, color: 'blue' };
              return (
                <Col xs={24} md={12} key={dec.id}>
                  <Card
                    size="small"
                    style={{
                      borderColor:
                        dec.severity === 'p0' ? 'rgba(239, 68, 68, 0.55)' : 'rgba(139, 92, 246, 0.35)',
                    }}
                  >
                    <Space direction="vertical" size={8} style={{ width: '100%' }}>
                      <Space size={6} wrap>
                        <Tag color={dt.color} style={{ margin: 0 }}>
                          {dt.label}
                        </Tag>
                        <Tag color={UA_PLATFORM_META[dec.platform]?.color} style={{ margin: 0 }}>
                          {UA_PLATFORM_META[dec.platform]?.shortLabel}
                        </Tag>
                        <Text strong>{dec.title}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {dec.reason}
                      </Text>
                      <Space>
                        <Button
                          size="small"
                          type="primary"
                          icon={<CheckCircleOutlined />}
                          onClick={() => onReviewDecision(dec, 'approve')}
                        >
                          批准执行
                        </Button>
                        <Button
                          size="small"
                          icon={<CloseCircleOutlined />}
                          onClick={() => onReviewDecision(dec, 'reject')}
                        >
                          暂不执行
                        </Button>
                      </Space>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        </Card>
      )}

      <Card
        size="small"
        title={
          <Space>
            <span>全渠道投放计划台账</span>
            <Tag color="blue">在投 {activeCount}</Tag>
            <Tag color="gold">草稿/待启 {draftCount}</Tag>
          </Space>
        }
      >
        <Table<UaCampaignRecord>
          size="small"
          rowKey="id"
          loading={loading}
          columns={campaignCols}
          dataSource={campaigns}
          pagination={{ pageSize: 10 }}
          locale={{
            emptyText: (
              <Empty description="暂无投放计划：可点击右上角「AI 一键建单（草稿）」或从「🔥 素材晋升池」一键将 V11/V10 爆款送入测款池" />
            ),
          }}
        />
      </Card>

      {auditLogs.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <AuditOutlined style={{ color: '#38bdf8' }} />
              <span>财务与审批操作审计流水（最近 {auditLogs.length} 条）</span>
            </Space>
          }
        >
          <Table<UaAuditLogRecord>
            size="small"
            rowKey="id"
            columns={auditCols}
            dataSource={auditLogs}
            pagination={{ pageSize: 5 }}
          />
        </Card>
      )}
    </Space>
  );
}
