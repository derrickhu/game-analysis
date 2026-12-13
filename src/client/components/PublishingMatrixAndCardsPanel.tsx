import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Statistic,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ApartmentOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';

import { ALL_GAMES } from '../../shared/games';
import {
  type CannibalizationStatus,
  type MatrixFunnelRuleRow,
  type PublishingDecisionAction,
  type PublishingDecisionCardRecord,
  type StudioMatrixOverviewResponse,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text, Title } = Typography;

const SLOT_OPTIONS = [
  { value: 'lobby_float', label: '大厅右侧浮窗 (lobby_float)' },
  { value: 'settle_card', label: '战后结算推荐卡 (settle_card)' },
  { value: 'welfare_wall', label: '福利试玩墙 (welfare_wall)' },
  { value: 'banner_bar', label: '顶部/底部横幅 (banner_bar)' },
];

const PRIORITY_COLOR: Record<string, string> = {
  P0: 'red',
  P1: 'orange',
  P2: 'blue',
  GUARD: 'purple',
};

const CATEGORY_LABEL: Record<string, string> = {
  channel_dispatch: '渠道直发',
  matrix_scale: '矩阵扩量',
  product_fix: '产品止血',
  creative_evolve: '创意进化',
  paid_gate: '付费闸门',
};

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

export function StudioMatrixConsolePanel({
  targetGameKey,
  days,
}: {
  targetGameKey: string;
  days: number;
}) {
  const [loading, setLoading] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [data, setData] = useState<StudioMatrixOverviewResponse | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<StudioMatrixOverviewResponse>(
        `/api/publishing/matrix?target_game_key=${encodeURIComponent(targetGameKey)}&days=${days}`,
      );
      setData(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载矩阵中控台失败');
    } finally {
      setLoading(false);
    }
  }, [targetGameKey, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleEnabled = async (row: MatrixFunnelRuleRow, checked: boolean) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/matrix/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: row.id,
          source_game_key: row.source_game_key,
          target_game_key: row.target_game_key,
          target_app_id: row.target_app_id,
          slot: row.slot,
          title: row.title,
          subtitle: row.subtitle,
          badge_text: row.badge_text,
          gift_code: row.gift_code,
          creative_id: row.creative_id,
          campaign_id: row.campaign_id,
          utm_query: row.utm_query,
          weight: row.weight,
          min_cleared_stage: row.min_cleared_stage,
          enabled: checked,
        }),
      });
      if (!res.ok) throw new Error(res.error || '切换失败');
      message.success(checked ? `已开启 ${row.source_display_name} → ${row.target_display_name} 互推` : '已暂停该互推规则');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '更新规则失败');
    }
  };

  const handleSeedPilot = async () => {
    setSeeding(true);
    try {
      const res = await fetchJson<{ ok: boolean; seeded?: number; error?: string }>(
        '/api/publishing/matrix/seed-pilot',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target_game_key: targetGameKey }),
        },
      );
      if (!res.ok) throw new Error(res.error || '初始化失败');
      message.success(`已初始化 Top ${res.seeded ?? 5} 兄弟游戏互推规则（默认先开营救宋江，其余可随时一键开启）`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '初始化矩阵规则失败');
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveRule = async () => {
    const vals = await form.validateFields();
    setSaving(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/matrix/rules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('跨游互推规则已保存并实时同步至 /api/client/v1/game-config');
      setModalOpen(false);
      form.resetFields();
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存规则失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRule = async (id: number) => {
    try {
      await fetchJson(`/api/publishing/matrix/rules/${id}`, { method: 'DELETE' });
      message.success('规则已删除');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const gameOptions = ALL_GAMES.map((g) => ({
    value: g.gameKey,
    label: `${g.displayName} (${g.gameKey})`,
  }));

  const ruleCols: ColumnsType<MatrixFunnelRuleRow> = [
    {
      title: '状态',
      dataIndex: 'enabled',
      width: 90,
      render: (enabled: boolean, row) => (
        <Switch
          checked={enabled}
          checkedChildren="开"
          unCheckedChildren="关"
          onChange={(c) => void handleToggleEnabled(row, c)}
        />
      ),
    },
    {
      title: '互推连线（源游 → 目标游）',
      key: 'pair',
      width: 240,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={4}>
            <Text strong>{r.source_display_name}</Text>
            <Text type="secondary">→</Text>
            <Tag color="blue">{r.target_display_name}</Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>
            位次: {r.slot} · 权重 {r.weight} · 通第{r.min_cleared_stage}关后展示
          </Text>
        </Space>
      ),
    },
    {
      title: '专属口令 / 创意',
      key: 'code',
      width: 170,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={4}>
            {r.gift_code ? <Tag color="gold">{r.gift_code}</Tag> : <Text type="secondary">—</Text>}
            <Tooltip title={`复制标准跳转参数: ${r.utm_query}`}>
              <Button
                size="small"
                type="text"
                icon={<CopyOutlined />}
                onClick={() => {
                  void navigator.clipboard?.writeText(r.utm_query);
                  message.success('已复制标准 UTM 参数');
                }}
              />
            </Tooltip>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.creative_id}
          </Text>
        </Space>
      ),
    },
    {
      title: `源游 ${days}日 WAU`,
      dataIndex: 'source_wau',
      align: 'right',
      width: 110,
      render: (v: number) => <Text strong>{v}</Text>,
    },
    {
      title: '出站点击',
      dataIndex: 'clicks',
      align: 'right',
      width: 95,
    },
    {
      title: '矩阵归因激活',
      dataIndex: 'attributed_installs',
      align: 'right',
      width: 115,
      render: (v: number) => <Text strong style={{ color: v > 0 ? '#16a34a' : undefined }}>{v}</Text>,
    },
    {
      title: '点击→激活',
      dataIndex: 'click_to_install_rate',
      align: 'right',
      width: 100,
      render: (v: number | null) => fmtPct(v),
    },
    {
      title: 'D1 留存',
      dataIndex: 'd1_retention_rate',
      align: 'right',
      width: 90,
      render: (v: number | null) => fmtPct(v),
    },
    {
      title: '源游 D1 防自噬（近7d vs 前7d）',
      key: 'cannibalization',
      width: 195,
      render: (_, r) => {
        const badgeMap: Record<CannibalizationStatus, { color: string; label: string }> = {
          safe: { color: 'success', label: '安全' },
          watch: { color: 'warning', label: '观察' },
          alert: { color: 'error', label: '自噬红警' },
          no_data: { color: 'default', label: '样本积累' },
        };
        const m = badgeMap[r.cannibalization_status] || badgeMap.no_data;
        const deltaText =
          typeof r.source_d1_delta_pp === 'number' && Number.isFinite(r.source_d1_delta_pp)
            ? `${r.source_d1_delta_pp >= 0 ? '+' : ''}${r.source_d1_delta_pp.toFixed(1)}pp`
            : '—';
        return (
          <Tooltip
            title={`近7日已成熟队列：${fmtPct(r.source_d1_recent)}（样本 ${r.source_d1_recent_sample} 人） vs 前7日基线：${fmtPct(r.source_d1_baseline)}（样本 ${r.source_d1_baseline_sample} 人）；双方 ≥10 人且下滑 ≥2.0pp 触发红警`}
          >
            <Space direction="vertical" size={2} style={{ cursor: 'help' }}>
              <Space size={4}>
                <Tag color={m.color} style={{ margin: 0 }}>
                  {m.label}
                </Tag>
                <Text
                  strong
                  style={{
                    fontSize: 12,
                    color:
                      r.cannibalization_status === 'alert'
                        ? '#ef4444'
                        : r.cannibalization_status === 'watch'
                          ? '#f59e0b'
                          : r.cannibalization_status === 'safe'
                            ? '#10b981'
                            : undefined,
                  }}
                >
                  {deltaText}
                </Text>
              </Space>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {fmtPct(r.source_d1_recent)} / 基线 {fmtPct(r.source_d1_baseline)}
              </Text>
            </Space>
          </Tooltip>
        );
      },
    },
    {
      title: '操作',
      key: 'ops',
      width: 72,
      render: (_, r) => (
        <Popconfirm title="确认删除这条跨游互推规则？" onConfirm={() => void handleDeleteRule(r.id)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        icon={<ApartmentOutlined />}
        message="工作室 15 游共享 UnionID 跨游矩阵中控台（远程热配 · 零现金获客引擎）"
        description="开启后的规则会实时通过 /api/client/v1/game-config 的 cross_promo 字段下发至源游戏，无需重新发版即可一键切换导流目标、权重与口令码。"
      />

      <Row gutter={[12, 12]}>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic title={`工作室 15 游近 ${days} 日总 WAU`} value={data?.total_studio_wau ?? 0} />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic
              title="可导流兄弟游戏免费池 WAU"
              value={data?.non_target_wau ?? 0}
              valueStyle={{ color: '#0d9488' }}
            />
          </Card>
        </Col>
        <Col xs={24} md={8}>
          <Card size="small">
            <Statistic
              title="当前生效跨游互推连线"
              value={data?.active_rule_count ?? 0}
              suffix={`条（待挖掘高活源游 ${data?.opportunities?.length ?? 0} 款）`}
            />
          </Card>
        </Col>
      </Row>

      {/* 老游 D1 防自噬对比告警（M3.1 护栏） */}
      {(() => {
        const alerts = data?.cannibalization_alerts || [];
        const red = alerts.filter((a) => a.status === 'alert');
        const watch = alerts.filter((a) => a.status === 'watch');
        if (red.length > 0) {
          return (
            <Alert
              type="error"
              showIcon
              message={`🚨 老游 D1 防自噬告警：${red.map((a) => `${a.source_display_name}(${a.delta_pp?.toFixed(1)}pp)`).join('、')} 近 7 日 D1 较前 7 日基线下滑超 2.0pp`}
              description={
                <Space direction="vertical" size={4}>
                  {red.map((a) => (
                    <Text key={a.source_game_key} style={{ fontSize: 12 }}>
                      • <b>{a.source_display_name}</b>：{a.advice}（近7日 {fmtPct(a.recent_d1)} / 样本 {a.recent_sample} vs 基线 {fmtPct(a.baseline_d1)} / 样本 {a.baseline_sample}）
                    </Text>
                  ))}
                </Space>
              }
            />
          );
        }
        if (watch.length > 0) {
          return (
            <Alert
              type="warning"
              showIcon
              message={`⚠️ 源游 D1 观察提醒：${watch.map((a) => `${a.source_display_name}(${a.delta_pp?.toFixed(1)}pp)`).join('、')} 轻微回落（-1.0pp ~ -2.0pp），未触及 -2.0pp 止损红线`}
              description={watch.map((a) => `${a.source_display_name}：${a.advice}`).join('；')}
            />
          );
        }
        if (alerts.length > 0) {
          return (
            <Alert
              type="success"
              showIcon
              message={`✅ 老游 D1 防自噬监控正常：已监控 ${alerts.length} 款在投源游（${alerts.filter((a) => a.status === 'safe').length} 款稳健 / ${alerts.filter((a) => a.status === 'no_data').length} 款待满 10 人样本），零自噬红警`}
            />
          );
        }
        return null;
      })()}

      {/* 3 大题材星系卡片 */}
      <Row gutter={[12, 12]}>
        {(data?.galaxies || []).map((gal) => (
          <Col xs={24} lg={8} key={gal.id}>
            <Card
              size="small"
              title={
                <Space>
                  <Badge color={gal.color} />
                  <span>{gal.label}</span>
                </Space>
              }
              extra={<Tag color="blue">{gal.total_wau} WAU</Tag>}
            >
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
                {gal.audience}
              </Text>
              <Space wrap size={[6, 6]}>
                {gal.games.map((g) => (
                  <Tag
                    key={g.game_key}
                    color={g.game_key === targetGameKey ? 'gold' : g.active_outbound_rules > 0 ? 'green' : 'default'}
                  >
                    {g.display_name} · {g.wau}
                  </Tag>
                ))}
              </Space>
            </Card>
          </Col>
        ))}
      </Row>

      {/* 跨游互推规则表 */}
      <Row justify="space-between" align="middle">
        <Col>
          <Text strong>跨游互推规则与实时转化漏斗</Text>
        </Col>
        <Col>
          <Space>
            <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
              刷新
            </Button>
            <Button icon={<ThunderboltOutlined />} onClick={() => void handleSeedPilot()} loading={seeding}>
              一键初始化 Top 5 矩阵规则
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                form.setFieldsValue({
                  target_game_key: targetGameKey,
                  slot: 'lobby_float',
                  badge_text: '同厂新作',
                  weight: 100,
                  min_cleared_stage: 1,
                  enabled: false,
                });
                setModalOpen(true);
              }}
            >
              新增互推连线
            </Button>
          </Space>
        </Col>
      </Row>

      <Table
        rowKey="id"
        columns={ruleCols}
        dataSource={data?.rules || []}
        loading={loading}
        pagination={false}
        size="middle"
        scroll={{ x: 1020 }}
      />

      <Modal
        title="配置跨游矩阵互推规则"
        open={modalOpen}
        confirmLoading={saving}
        onCancel={() => setModalOpen(false)}
        onOk={() => void handleSaveRule()}
        width={560}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="source_game_key" label="源游戏（导流方）" rules={[{ required: true }]}>
                <Select options={gameOptions} showSearch optionFilterProp="label" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="target_game_key" label="目标游戏（承接方）" rules={[{ required: true }]}>
                <Select options={gameOptions} showSearch optionFilterProp="label" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="slot" label="展示位次">
                <Select options={SLOT_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="gift_code" label="专属口令码（如 MAT02）">
                <Input placeholder="MAT02" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="title" label="推荐卡片标题">
            <Input placeholder="例如：《宋江别慌张》· 水泊割草新作" />
          </Form.Item>
          <Form.Item name="subtitle" label="推荐卡片卖点副标题">
            <Input placeholder="例如：复制口令 MAT02 立领招募令与元宝" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="badge_text" label="入口角标">
                <Input placeholder="同厂新作" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="weight" label="权重">
                <InputNumber min={1} max={1000} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="min_cleared_stage" label="最低通关解锁">
                <InputNumber min={0} max={50} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="enabled" label="立即启用" valuePropName="checked">
            <Switch checkedChildren="启用" unCheckedChildren="暂存草稿" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}

export function PublishingDecisionCardsPanel({ gameKey }: { gameKey: string }) {
  const [loading, setLoading] = useState(false);
  const [cards, setCards] = useState<PublishingDecisionCardRecord[]>([]);
  const [actingId, setActingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<{ ok: boolean; cards: PublishingDecisionCardRecord[] }>(
        `/api/publishing/decision-cards?game_key=${encodeURIComponent(gameKey)}&limit=10`,
      );
      setCards(res.cards || []);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载 48h 作战决策卡失败');
    } finally {
      setLoading(false);
    }
  }, [gameKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReview = async (id: number, status: 'approved' | 'rejected') => {
    setActingId(id);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(`/api/publishing/decision-cards/${id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status,
          actor: 'producer',
          note: status === 'approved' ? '确认按草案推进下一轮 AI 发行与矩阵动作' : '暂缓本轮建议',
        }),
      });
      if (!res.ok) throw new Error(res.error || '审签失败');
      message.success(status === 'approved' ? '已批准该轮 48h 作战决策卡' : '已标记暂缓');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setActingId(null);
    }
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Row justify="space-between" align="middle">
        <Col>
          <Space>
            <RobotOutlined style={{ color: '#2563eb' }} />
            <Text strong>AI Growth Analyst 每 48h 自动生成的老板作战决策卡（Draft-Only）</Text>
          </Space>
        </Col>
        <Col>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>
            刷新决策卡
          </Button>
        </Col>
      </Row>

      {cards.length === 0 ? (
        <Empty
          description={
            <span>
              暂无 48h 作战决策卡，请运行 <code>evolve_publishing_loop.mjs --game {gameKey} --push-gameos</code> 自动生成并推送。
            </span>
          }
        />
      ) : (
        cards.map((card) => {
          const statusMeta =
            card.approval_status === 'approved'
              ? { color: 'success', text: '已批准执行' }
              : card.approval_status === 'rejected'
                ? { color: 'default', text: '已暂缓' }
                : { color: 'processing', text: '待负责人拍板' };
          const levelTag =
            card.verdict_level === 'scale_ready'
              ? { color: 'green', text: '可放量' }
              : card.verdict_level === 'growing'
                ? { color: 'blue', text: '增长期' }
                : { color: 'gold', text: '冷启蓄水' };

          return (
            <Card
              key={card.id}
              size="small"
              title={
                <Space wrap>
                  <Tag color={levelTag.color}>{levelTag.text}</Tag>
                  <Title level={5} style={{ margin: 0 }}>
                    {card.date_key} · {card.headline}
                  </Title>
                </Space>
              }
              extra={
                <Space>
                  <Tag color={statusMeta.color}>{statusMeta.text}</Tag>
                  <Button
                    size="small"
                    type="primary"
                    icon={<CheckCircleOutlined />}
                    loading={actingId === card.id}
                    disabled={card.approval_status === 'approved'}
                    onClick={() => void handleReview(card.id, 'approved')}
                  >
                    批准执行
                  </Button>
                  <Button
                    size="small"
                    icon={<CloseCircleOutlined />}
                    loading={actingId === card.id}
                    disabled={card.approval_status === 'rejected'}
                    onClick={() => void handleReview(card.id, 'rejected')}
                  >
                    暂缓
                  </Button>
                </Space>
              }
            >
              <Space direction="vertical" size={10} style={{ width: '100%' }}>
                <Space wrap size={16}>
                  <Text type="secondary">窗口：近 {card.window_days} 天</Text>
                  <Text type="secondary">
                    总新增：<Text strong>{String(card.summary?.total_new_users ?? 0)}</Text>
                  </Text>
                  <Text type="secondary">
                    非官方新增：<Text strong>{String(card.summary?.non_official_new_users ?? 0)}</Text>
                  </Text>
                  <Text type="secondary">
                    oCPX 门禁：
                    <Text strong>
                      {String(card.summary?.ocpx_passed ?? 0)}/{String(card.summary?.ocpx_total ?? 3)}
                    </Text>
                  </Text>
                  {card.approved_at ? (
                    <Text type="secondary">
                      审签时间：{dayjs(card.approved_at).format('YYYY-MM-DD HH:mm')} ({card.approved_by})
                    </Text>
                  ) : null}
                </Space>

                {(card.actions || []).map((act: PublishingDecisionAction, idx: number) => (
                  <Card key={act.id || idx} size="small" style={{ background: 'rgba(148,163,184,0.06)' }}>
                    <Space direction="vertical" size={2} style={{ width: '100%' }}>
                      <Space wrap>
                        <Tag color={PRIORITY_COLOR[act.priority] || 'blue'}>{act.priority}</Tag>
                        <Tag>{CATEGORY_LABEL[act.category] || act.category}</Tag>
                        <Text strong>{act.title}</Text>
                      </Space>
                      <Text type="secondary" style={{ fontSize: 13 }}>
                        {act.rationale}
                      </Text>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        人机分工：{act.owner}
                      </Text>
                    </Space>
                  </Card>
                ))}
              </Space>
            </Card>
          );
        })
      )}
    </Space>
  );
}
