import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Progress,
  Row,
  Space,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleFilled,
  CheckCircleOutlined,
  CloseCircleFilled,
  CloseCircleOutlined,
  CompassOutlined,
  ReloadOutlined,
  RobotOutlined,
  SafetyCertificateOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';

import type {
  CreativeGeneEvolutionAction,
  EcosystemAuditDimension,
  EcosystemAuditGameRow,
  OcpxPaybackDraft,
  PublishingDecisionAction,
  StudioAutopilotBriefResponse,
  StudioEcosystemAuditResponse,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { Text, Title } = Typography;

const PRIORITY_COLOR: Record<string, string> = {
  P0: 'red',
  P1: 'orange',
  P2: 'blue',
  GUARD: 'purple',
};

const GRADE_COLOR: Record<'S' | 'A' | 'B' | 'C', string> = {
  S: 'success',
  A: 'processing',
  B: 'warning',
  C: 'error',
};

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtCny(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(2)}`;
}

export function PublishingAutopilotAndAuditPanel({
  onDrillGame,
  hideOcpxSection = false,
}: {
  onDrillGame: (gameKey: string, targetTab?: string) => void;
  hideOcpxSection?: boolean;
}) {
  const [loading, setLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [brief, setBrief] = useState<StudioAutopilotBriefResponse | null>(null);
  const [audit, setAudit] = useState<StudioEcosystemAuditResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [briefRes, auditRes] = await Promise.all([
        fetchJson<StudioAutopilotBriefResponse>('/api/publishing/autopilot/latest').catch(() => null),
        fetchJson<StudioEcosystemAuditResponse>('/api/publishing/ecosystem-audit').catch(() => null),
      ]);
      if (briefRes?.ok) setBrief(briefRes);
      if (auditRes?.ok && auditRes?.grade_counts) setAudit(auditRes);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载 AI 发行晨报与生态体检失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRunAutopilot = async (sendWebhook: boolean) => {
    setRunning(true);
    try {
      const res = await fetchJson<StudioAutopilotBriefResponse>('/api/publishing/autopilot/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ send_webhook: sendWebhook }),
      });
      setBrief(res);
      message.success(
        `已完成今日 AI 晨报与 48h 基因进化巡检（评估 ${res.gene_evolution.evaluated} 条，赢家 +${res.gene_evolution.promoted_winning} / 衰减 +${res.gene_evolution.flagged_fatiguing}）`,
      );
      const auditRes = await fetchJson<StudioEcosystemAuditResponse>('/api/publishing/ecosystem-audit');
      setAudit(auditRes);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '执行 AI 晨报巡检失败');
    } finally {
      setRunning(false);
    }
  };

  const handleReviewCard = async (id: number, status: 'approved' | 'rejected') => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/decision-cards/${id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            status,
            actor: 'producer',
            note: status === 'approved' ? '老板晨报一键批准执行' : '老板晨报退回调整',
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '审批失败');
      message.success(status === 'approved' ? '已拍板批准今日 AI 晨报建议' : '已标记退回调整');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '审批操作失败');
    }
  };

  const ocpxCols: ColumnsType<OcpxPaybackDraft> = [
    {
      title: '候选游戏',
      key: 'game',
      width: 155,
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
                  {ck.key === 'click_id_coverage'
                    ? '回传'
                    : ck.key === 'level1_clear_rate'
                      ? '首关'
                      : '曝光'}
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
      width: 135,
      render: (v: number | null) => fmtCny(v),
    },
    {
      title: '含 180 天激励回本 CPI (×1.35)',
      dataIndex: 'breakeven_cpi_incentive_cny',
      align: 'right',
      width: 175,
      render: (v: number | null) => (
        <Text strong style={{ color: v !== null && v > 0 ? '#10b981' : undefined }}>
          {v !== null ? `≤ ¥${v.toFixed(2)}` : '—'}
        </Text>
      ),
    },
    {
      title: '¥300/天 Draft-Only 结论',
      key: 'verdict',
      width: 240,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Tag color={r.verdict === 'ready_draft_only' ? 'gold' : 'default'} style={{ margin: 0 }}>
            {r.verdict === 'ready_draft_only'
              ? '✅ 可提交 ¥300/天草稿（需老板手开）'
              : '🔒 未满三绿 · 锁定零买量'}
          </Tag>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.stop_loss_48h_rule}
          </Text>
        </Space>
      ),
    },
  ];

  const ecoCols: ColumnsType<EcosystemAuditGameRow> = [
    {
      title: '游戏 / 星系',
      key: 'game',
      width: 175,
      render: (_, r) => (
        <Space size={8}>
          <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
          <Space direction="vertical" size={0}>
            <Text strong>{r.display_name}</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.galaxy_label} · 7日WAU {r.wau_7d}
            </Text>
          </Space>
        </Space>
      ),
    },
    {
      title: '生态就绪总分',
      key: 'score',
      width: 150,
      render: (_, r) => (
        <Space size={8}>
          <Tag color={GRADE_COLOR[r.grade]} style={{ margin: 0, fontWeight: 700 }}>
            {r.grade} 级
          </Tag>
          <Progress
            percent={r.score}
            size="small"
            style={{ width: 78, margin: 0 }}
            status={r.score >= 85 ? 'success' : r.score >= 50 ? 'active' : 'exception'}
          />
        </Space>
      ),
    },
    {
      title: '6 大真实维度体检（悬停看明细）',
      key: 'dims',
      width: 390,
      render: (_, r) => (
        <Space size={4} wrap>
          {r.checks.map((ck: EcosystemAuditDimension) => (
            <Tooltip key={ck.key} title={`${ck.label} (${ck.score}/${ck.max_score}分)：${ck.detail}`}>
              <Tag
                color={ck.status === 'pass' ? 'success' : ck.status === 'partial' ? 'warning' : 'default'}
                style={{ margin: 0, fontSize: 11, cursor: 'help' }}
              >
                {ck.label.replace('微信 ', '').replace('15游', '')} {ck.score}/{ck.max_score}
              </Tag>
            </Tooltip>
          ))}
        </Space>
      ),
    },
    {
      title: '首要短板',
      dataIndex: 'top_gap',
      render: (v: string) => <Text style={{ fontSize: 12 }}>{v}</Text>,
    },
    {
      title: '一键直达',
      key: 'act',
      width: 128,
      render: (_, r) => (
        <Button
          size="small"
          type={r.score < 70 ? 'primary' : 'default'}
          ghost={r.score < 70}
          icon={<ArrowRightOutlined />}
          onClick={() => onDrillGame(r.game_key, r.target_tab)}
        >
          {r.action_label}
        </Button>
      ),
    },
  ];

  const geneCols: ColumnsType<CreativeGeneEvolutionAction> = [
    {
      title: '游戏 / 创意',
      key: 'c',
      width: 240,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>
            {r.display_name} · {r.title}
          </Text>
          <Text code style={{ fontSize: 11 }}>
            {r.creative_id}
          </Text>
        </Space>
      ),
    },
    {
      title: '状态跃迁',
      key: 'tr',
      width: 170,
      render: (_, r) => (
        <Space size={4}>
          <Tag>{r.prev_status}</Tag>
          <span>→</span>
          <Tag color={r.next_status === 'winning' ? 'success' : 'orange'}>
            {r.next_status === 'winning' ? '赢家基因' : '衰减预警'}
          </Tag>
        </Space>
      ),
    },
    {
      title: '7日样本 / D1 / LTV',
      key: 'm',
      width: 180,
      render: (_, r) => (
        <Text style={{ fontSize: 12 }}>
          {r.new_users_7d}人 · D1 {fmtPct(r.d1_retention_rate)} · {fmtCny(r.avg_ltv_estimated_cny)}
        </Text>
      ),
    },
    { title: '判定依据（零删除原则）', dataIndex: 'reason' },
  ];

  const card = brief?.card;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* M4.1 每日 09:00 无人值守 AI 发行晨报 + 48h 基因进化 */}
      <Card
        size="small"
        title={
          <Space wrap>
            <RobotOutlined />
            <Title level={5} style={{ margin: 0 }}>
              每日 09:00 无人值守 AI 发行晨报 & 48h 创意基因进化
            </Title>
            <Tag color="processing">Cron: {brief?.cron_expression || '0 9 * * *'} (Asia/Shanghai)</Tag>
            <Tag color={brief?.webhook_configured ? 'success' : 'default'}>
              {brief?.webhook_configured ? '群 Webhook 已配置' : 'Webhook 未配（可设 PUBLISHING_BRIEF_WEBHOOK_URL）'}
            </Tag>
          </Space>
        }
        extra={
          <Space>
            <Button
              type="primary"
              icon={<ThunderboltOutlined />}
              loading={running}
              onClick={() => void handleRunAutopilot(false)}
            >
              立即跑一遍晨报 & 48h 进化
            </Button>
            {brief?.webhook_configured && (
              <Button loading={running} onClick={() => void handleRunAutopilot(true)}>
                重跑并推送群聊
              </Button>
            )}
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        }
      >
        {card ? (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Row justify="space-between" align="middle" gutter={[12, 12]}>
              <Col>
                <Space wrap>
                  <Tag color="geekblue">{card.date_key}</Tag>
                  <Tag
                    color={
                      card.approval_status === 'approved'
                        ? 'success'
                        : card.approval_status === 'rejected'
                          ? 'error'
                          : 'gold'
                    }
                  >
                    {card.approval_status === 'approved'
                      ? '老板已拍板批准'
                      : card.approval_status === 'rejected'
                        ? '已退回调整'
                        : '待老板一键拍板'}
                  </Tag>
                  <Text strong style={{ fontSize: 15 }}>
                    {card.headline}
                  </Text>
                </Space>
              </Col>
              <Col>
                {card.approval_status === 'pending' ? (
                  <Space>
                    <Button
                      size="small"
                      type="primary"
                      icon={<CheckCircleOutlined />}
                      onClick={() => void handleReviewCard(card.id, 'approved')}
                    >
                      一键批准今日晨报
                    </Button>
                    <Button
                      size="small"
                      danger
                      icon={<CloseCircleOutlined />}
                      onClick={() => void handleReviewCard(card.id, 'rejected')}
                    >
                      退回调整
                    </Button>
                  </Space>
                ) : (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    审批人：{card.approved_by || 'producer'} ·{' '}
                    {card.approved_at ? dayjs(card.approved_at).format('MM-DD HH:mm') : ''}
                  </Text>
                )}
              </Col>
            </Row>

            <Row gutter={[12, 12]}>
              {(card.actions || []).map((act: PublishingDecisionAction) => (
                <Col xs={24} md={12} key={act.id}>
                  <Card size="small" style={{ height: '100%' }}>
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      <Space wrap>
                        <Tag color={PRIORITY_COLOR[act.priority] || 'default'} style={{ margin: 0 }}>
                          {act.priority}
                        </Tag>
                        <Text strong>{act.title}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {act.rationale}
                      </Text>
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        责任方：{act.owner}
                      </Text>
                    </Space>
                  </Card>
                </Col>
              ))}
            </Row>

            <Card
              size="small"
              title={
                <Space>
                  <Badge status="processing" />
                  <span>48h 创意基因自动打标记录（只标 winning / fatiguing，绝不删除任何已发平台作品）</span>
                  <Tag color="blue">已评估 {brief?.gene_evolution.evaluated ?? 0} 条</Tag>
                  <Tag color="success">晋升赢家 {brief?.gene_evolution.promoted_winning ?? 0}</Tag>
                  <Tag color="orange">衰减预警 {brief?.gene_evolution.flagged_fatiguing ?? 0}</Tag>
                </Space>
              }
            >
              {(brief?.gene_evolution.actions || []).length > 0 ? (
                <Table
                  rowKey={(r) => `${r.game_key}_${r.creative_id}`}
                  size="small"
                  columns={geneCols}
                  dataSource={brief?.gene_evolution.actions || []}
                  pagination={false}
                />
              ) : (
                <Text type="secondary" style={{ fontSize: 12 }}>
                  本轮已巡检 {brief?.gene_evolution.evaluated ?? 0} 条登记创意：尚无满足「满 48h + 归因样本 ≥15 人」的状态跃迁项（低样本不误判，继续自然放量观察）。
                </Text>
              )}
            </Card>
          </Space>
        ) : (
          <Alert type="info" showIcon message="正在加载或首次生成今日 AI 发行晨报..." />
        )}
      </Card>

      {/* M4.2 oCPX 三绿门禁追踪 & ¥300/天 Draft-Only 回本测算器（默认在「渠道与买量」展示，此处按需隐藏避免重复） */}
      {!hideOcpxSection && (
      <Card
        size="small"
        title={
          <Space wrap>
            <SafetyCertificateOutlined />
            <Title level={5} style={{ margin: 0 }}>
              oCPX 三绿门禁追踪 & ¥300/天 Draft-Only 小额买量回本测算器
            </Title>
            <Tag color="purple">严格 Draft-Only · 永不自动激活付费投放</Tag>
          </Space>
        }
      >
        <Alert
          type="warning"
          showIcon
          style={{ marginBottom: 12 }}
          message="财务红线守护：必须同时满足「click_id 覆盖率 ≥90%」「首关通关率 ≥75%」「广告曝光率 ≥85%」三绿门禁，才允许产出 ¥300/天 × 2天演练草稿"
          description="测算已同步计入微信 180 天新游激励（×1.35）与 48h 止损规则；未满三绿的游戏继续锁定零现金免费放量（内容管线传播 + 达人纯 CPS + 15 游矩阵互推）。"
        />
        <Table
          rowKey="game_key"
          size="small"
          columns={ocpxCols}
          dataSource={brief?.ocpx_drafts || []}
          loading={loading}
          pagination={false}
          scroll={{ x: 1020 }}
        />
      </Card>
      )}

      {/* M3.3 全工作室 15 游官方生态与 ASO 就绪度体检中心 */}
      <Card
        size="small"
        title={
          <Space wrap>
            <CompassOutlined />
            <Title level={5} style={{ margin: 0 }}>
              全工作室 15 游官方生态 & ASO 就绪度体检中心（6 维度实数打分）
            </Title>
            {audit?.grade_counts && (
              <>
                <Tag color="blue">全司均分 {audit.avg_score}/100</Tag>
                <Tag color="success">S级 {audit.grade_counts.S ?? 0}</Tag>
                <Tag color="processing">A级 {audit.grade_counts.A ?? 0}</Tag>
                <Tag color="warning">B级 {audit.grade_counts.B ?? 0}</Tag>
                <Tag color="error">C级 {audit.grade_counts.C ?? 0}</Tag>
              </>
            )}
          </Space>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic title="15 游平均生态就绪分" value={audit?.avg_score ?? 0} suffix="/ 100" />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="高就绪主力梯队（S + A 级）"
                value={audit?.ready_count ?? 0}
                suffix={`/ ${audit?.total_games ?? 15} 款`}
                valueStyle={{ color: '#10b981' }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="待补齐短板（B 级）"
                value={audit?.grade_counts?.B ?? 0}
                suffix="款"
                valueStyle={{ color: '#f59e0b' }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="冷启未武装（C 级）"
                value={audit?.grade_counts?.C ?? 0}
                suffix="款"
                valueStyle={{ color: '#ef4444' }}
              />
            </Card>
          </Col>
        </Row>

        <Table
          rowKey="game_key"
          size="small"
          columns={ecoCols}
          dataSource={audit?.games || []}
          loading={loading}
          pagination={false}
          scroll={{ x: 1040 }}
        />
      </Card>
    </Space>
  );
}
