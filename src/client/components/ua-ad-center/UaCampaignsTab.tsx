import { Alert, Button, Card, Col, Empty, Row, Space, Table, Tag, Typography } from 'antd';
import {
  ArrowRightOutlined,
  AuditOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudUploadOutlined,
  FireOutlined,
  IdcardOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  RobotOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { ALL_GAMES } from '../../../shared/games';
import {
  UA_PLATFORM_META,
  type UaAuditLogRecord,
  type UaCampaignRecord,
  type UaCreativeRaceItem,
  type UaCreativeRaceVerdict,
  type UaDecisionRecord,
  type UaOperatorSessionRecord,
} from '../../../shared/ua-ad-center';
import { GameIcon } from '../GameIcon';
import { CAMPAIGN_STATUS_TAG, DECISION_TAG, HEALTH_TAG, fmtCny, fmtPct } from './format';

const { Text } = Typography;

const CREATIVE_VERDICT_TAG: Record<UaCreativeRaceVerdict, { label: string; color: string }> = {
  winner: { label: '🏆 赢家基因', color: 'success' },
  loser: { label: '✂️ 止损淘汰', color: 'error' },
  fatigue: { label: '🎬 素材衰退', color: 'warning' },
  learning: { label: '⏳ 样本采集中', color: 'processing' },
};

interface Props {
  loading: boolean;
  campaigns: UaCampaignRecord[];
  activeCount: number;
  draftCount: number;
  pendingDecisions: UaDecisionRecord[];
  auditLogs: UaAuditLogRecord[];
  operators: UaOperatorSessionRecord[];
  creativeRace: UaCreativeRaceItem[];
  onReviewDecision: (dec: UaDecisionRecord, decision: 'approve' | 'reject') => void;
  onTransitionCampaign: (camp: UaCampaignRecord, action: 'approve_launch' | 'pause' | 'kill') => void;
  onOpenScaleModal: (camp: UaCampaignRecord) => void;
  onPushRemoteTencent: (camp: UaCampaignRecord) => void;
}

export function UaCampaignsTab({
  loading,
  campaigns,
  activeCount,
  draftCount,
  pendingDecisions,
  auditLogs,
  operators,
  creativeRace,
  onReviewDecision,
  onTransitionCampaign,
  onOpenScaleModal,
  onPushRemoteTencent,
}: Props) {
  const navigate = useNavigate();
  const validTencentOp = operators.find((o) => o.is_valid);
  const hasUnpushedTencentDraft = campaigns.some(
    (c) => c.platform === 'tencent_ads' && !c.remote_campaign_id && c.status !== 'killed',
  );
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
      title: '全消耗 / 实付现金 D7 ROAS',
      key: 'roas',
      width: 175,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">—</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 12 }}>
              全消耗 D7：<b>{fmtPct(m.naked_d7_roas)}</b>
            </Text>
            <Text style={{ fontSize: 11, color: '#10b981' }}>
              实付现金 D7：{fmtPct(m.blended_d7_roas_with_incentive)}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '人工审批操作',
      key: 'actions',
      width: 245,
      render: (_, r) => (
        <Space size={4} wrap>
          {r.platform === 'tencent_ads' && !r.remote_campaign_id && r.status !== 'killed' && (
            <Button
              size="small"
              type="primary"
              ghost
              icon={<CloudUploadOutlined />}
              onClick={() => onPushRemoteTencent(r)}
            >
              推腾讯建组
            </Button>
          )}
          {(r.status === 'draft' || r.status === 'approved_paused' || r.status === 'paused') && (
            <Button
              size="small"
              type="primary"
              icon={<PlayCircleOutlined />}
              onClick={() => onTransitionCampaign(r, 'approve_launch')}
            >
              批复启动
            </Button>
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
            <Button size="small" danger icon={<StopOutlined />} onClick={() => onTransitionCampaign(r, 'kill')}>
              关停
            </Button>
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

  const creativeRaceCols: ColumnsType<UaCreativeRaceItem> = [
    {
      title: '创意素材 / 游戏',
      key: 'cr',
      width: 260,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6}>
            <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
            <Text strong style={{ fontSize: 12 }}>
              {r.title}
            </Text>
          </Space>
          <Space size={4} wrap>
            <Tag style={{ margin: 0, fontSize: 11 }}>{r.display_name}</Tag>
            <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>
              {r.creative_id}
            </Tag>
            {r.preview_url && (
              <a href={r.preview_url} target="_blank" rel="noreferrer" style={{ fontSize: 11 }}>
                ▶ 预览
              </a>
            )}
          </Space>
        </Space>
      ),
    },
    {
      title: '曝光 / 点击 / CTR',
      key: 'ctr',
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{fmtPct(r.ctr)}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.impressions.toLocaleString()} 曝 / {r.clicks.toLocaleString()} 点
          </Text>
        </Space>
      ),
    },
    {
      title: '实耗 / 转化 / CPA',
      key: 'spend',
      width: 150,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{fmtCny(r.spend_cny)}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            转化 {r.conversions} · CPA {r.cpa_cny !== null ? `¥${r.cpa_cny.toFixed(2)}` : '—'}
          </Text>
        </Space>
      ),
    },
    {
      title: 'AI 赛马裁决与迭代建议',
      key: 'verdict',
      render: (_, r) => {
        const vt = CREATIVE_VERDICT_TAG[r.ai_verdict];
        return (
          <Space direction="vertical" size={2}>
            <Tag color={vt.color} style={{ margin: 0 }}>
              {vt.label}
            </Tag>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.ai_suggestion}
            </Text>
          </Space>
        );
      },
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {!validTencentOp && hasUnpushedTencentDraft && (
        <Alert
          type="warning"
          showIcon
          message="腾讯闭环一键建组就绪差最后一步：在「账号与密钥中心」让投手微信扫一次实名认证码（扫一次管 15 天）"
          description="扫码完成后，下方计划点「🚀 推腾讯建组」即可全自动在 GameOS 内完成传片、建广告组、挂动态创意与后续 AI 数据优化，无需再跳去 ad.qq.com。"
          action={
            <Button
              type="primary"
              size="small"
              icon={<IdcardOutlined />}
              onClick={() => navigate('/accounts?tab=operators')}
            >
              前往账号中心登记投手 / 扫码 <ArrowRightOutlined />
            </Button>
          }
        />
      )}
      {validTencentOp && (
        <Alert
          type="success"
          showIcon
          message={`✅ 腾讯广告闭环投手「${validTencentOp?.operator_name || '已实名投手'}」实名已生效（剩 ${validTencentOp?.days_remaining ?? 15} 天）`}
          description="现在可直接在下方对草稿计划点「🚀 推腾讯建组」，全自动在 GameOS 内传片建组并接入 48h 单素材级 AI 赛马优化。"
          action={
            <Button size="small" icon={<IdcardOutlined />} onClick={() => navigate('/accounts?tab=operators')}>
              去账号中心管理 / 续期 <ArrowRightOutlined />
            </Button>
          }
        />
      )}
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

      <Card
        size="small"
        title={
          <Space>
            <FireOutlined style={{ color: '#f97316' }} />
            <span>单素材级真实数据赛马 & AI 迭代建议（动态创意粒度自动回写）</span>
            <Tag color="volcano">{creativeRace.length} 条已归因创意</Tag>
          </Space>
        }
      >
        <Table<UaCreativeRaceItem>
          size="small"
          rowKey={(r) => `${r.advertiser_id}:${r.remote_dynamic_creative_id || r.creative_id}`}
          loading={loading}
          columns={creativeRaceCols}
          dataSource={creativeRace}
          pagination={{ pageSize: 8 }}
          locale={{
            emptyText: (
              <Empty description="开跑投放并点击「拉取线上实时消耗」后，这里会自动展示每条视频的真实 CTR / CPA 与 AI 赢家基因/止损淘汰建议" />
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
