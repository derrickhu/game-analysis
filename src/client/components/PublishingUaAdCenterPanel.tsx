import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Divider,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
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
  ApiOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudUploadOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  FireOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  RobotOutlined,
  RocketOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { ALL_GAMES } from '../../shared/games';
import type { OcpxPaybackDraft, PublishingPortfolioResponse, StudioAutopilotBriefResponse } from '../../shared/publishing';
import {
  UA_PLATFORM_META,
  UA_PLATFORM_ORDER,
  type AiCampaignDraftSpec,
  type UaAccountRecord,
  type UaCampaignRecord,
  type UaCenterOverviewResponse,
  type UaDecisionRecord,
  type UaFundingSource,
  type UaPlatform,
  type UaPoolType,
  type UaPostbackEventType,
  type UaPostbackRecord,
  type UaPromotableCreativeItem,
} from '../../shared/ua-ad-center';
import { fetchJson } from '../fetchJson';
import { GameIcon } from './GameIcon';

const { Text, Title } = Typography;
const { TextArea } = Input;

export type UaCenterTabKey = 'campaigns' | 'creatives' | 'ocpx' | 'accounts' | 'legacy_sources';

interface Props {
  windowDays: number;
  selectedGameKey: string;
  portfolio: PublishingPortfolioResponse | null;
  brief: StudioAutopilotBriefResponse | null;
  legacyAcquisitionNode: ReactNode;
  onRefreshParent?: () => void;
}

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtCny(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(2)}`;
}

const CAMPAIGN_STATUS_TAG: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿 PAUSED', color: 'gold' },
  approved_paused: { label: '已批待启', color: 'cyan' },
  active: { label: '投放中', color: 'success' },
  paused: { label: '已暂停', color: 'default' },
  killed: { label: '已止损关停', color: 'error' },
};

const HEALTH_TAG: Record<string, { label: string; color: string }> = {
  cold_start: { label: '冷启保护', color: 'blue' },
  scaling: { label: '可安全扩量', color: 'success' },
  healthy: { label: '平稳运行', color: 'cyan' },
  watch: { label: '持续观察', color: 'default' },
  kill_alert: { label: '触达止损线', color: 'error' },
  fatigue: { label: '素材衰减', color: 'warning' },
};

const DECISION_TAG: Record<string, { label: string; color: string }> = {
  emergency_pause: { label: '异常熔断', color: 'error' },
  kill: { label: '48h 止损', color: 'error' },
  scale_budget: { label: '安全扩量', color: 'success' },
  refresh_creative: { label: '素材换代', color: 'warning' },
  promote_creative: { label: '素材晋升', color: 'purple' },
};

export function PublishingUaAdCenterPanel({
  windowDays,
  selectedGameKey,
  brief,
  legacyAcquisitionNode,
  onRefreshParent,
}: Props) {
  const [subTab, setSubTab] = useState<UaCenterTabKey>('campaigns');
  const [filterGame, setFilterGame] = useState<string>('all');
  const [overview, setOverview] = useState<UaCenterOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Modals
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiCampaignDraftSpec | null>(null);
  const [aiPreviewLoading, setAiPreviewLoading] = useState(false);
  const [draftForm] = Form.useForm();

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<UaAccountRecord | null>(null);
  const [accountForm] = Form.useForm();

  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvForm] = Form.useForm();

  const [scaleModalCamp, setScaleModalCamp] = useState<UaCampaignRecord | null>(null);
  const [scaleNextBudget, setScaleNextBudget] = useState<number>(250);

  const [postbackModalOpen, setPostbackModalOpen] = useState(false);
  const [postbackForm] = Form.useForm();

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ days: String(windowDays) });
      if (filterGame && filterGame !== 'all') qs.set('game_key', filterGame);
      const data = await fetchJson<UaCenterOverviewResponse>(`/api/ua/overview?${qs.toString()}`);
      setOverview(data);
    } catch (err) {
      message.error(`加载 AI 投放中心失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [windowDays, filterGame]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunScan = async () => {
    setScanning(true);
    try {
      const res = await fetchJson<{ ok: boolean; scanned_campaigns: number; created_decisions: number }>(
        '/api/ua/autopilot/scan',
        { method: 'POST', body: JSON.stringify({}) },
      );
      message.success(
        `AI 盯盘巡检完成：扫描 ${res.scanned_campaigns} 条在投计划，新生成 ${res.created_decisions} 条待审批建议`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const handlePreviewAiDraft = async () => {
    const vals = draftForm.getFieldsValue();
    setAiPreviewLoading(true);
    try {
      const res = await fetchJson<{ ok: boolean; draft: AiCampaignDraftSpec }>('/api/ua/campaigns/ai-draft', {
        method: 'POST',
        body: JSON.stringify({
          game_key: vals.game_key || selectedGameKey || 'songjiang',
          platform: vals.platform || 'tencent_ads',
          pool_type: vals.pool_type || 'test_pool',
          funding_source: vals.funding_source || 'incentive_credit',
          daily_budget_cny: vals.daily_budget_cny || 200,
          creative_ids: vals.creative_ids || [],
        }),
      });
      setAiPreview(res.draft);
      draftForm.setFieldsValue({
        campaign_name: res.draft.campaign_name,
        bid_strategy: res.draft.bid_strategy,
        target_cpi_cny: res.draft.target_cpi_cny,
        target_d1_roas: res.draft.target_d1_roas,
        daily_budget_cny: res.draft.daily_budget_cny,
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAiPreviewLoading(false);
    }
  };

  const handleSaveCampaignDraft = async () => {
    try {
      const vals = await draftForm.validateFields();
      setSubmitting(true);
      await fetchJson('/api/ua/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          ...vals,
          targeting: aiPreview?.targeting || {},
          notes: aiPreview?.rationale || vals.notes || '',
        }),
      });
      message.success('已生成 PAUSED 投放计划草案（Draft-Only，未经审批不会产生任何消耗）');
      setDraftModalOpen(false);
      setAiPreview(null);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionCampaign = async (
    camp: UaCampaignRecord,
    action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget',
    nextBudget?: number,
  ) => {
    try {
      const res = await fetchJson<{ ok: boolean; remote_sync?: { note: string } }>(
        `/api/ua/campaigns/${camp.id}/transition`,
        {
          method: 'POST',
          body: JSON.stringify({ action, next_budget_cny: nextBudget, actor: '负责人' }),
        },
      );
      message.success(res.remote_sync?.note || '计划状态已更新');
      setScaleModalCamp(null);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReviewDecision = async (dec: UaDecisionRecord, decision: 'approve' | 'reject') => {
    try {
      const res = await fetchJson<{ ok: boolean; execution_note: string }>(
        `/api/ua/decisions/${dec.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, actor: '负责人' }),
        },
      );
      message.success(res.execution_note || '已处理决策单');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePromoteCreative = async (item: UaPromotableCreativeItem) => {
    try {
      await fetchJson('/api/ua/creatives/promote', {
        method: 'POST',
        body: JSON.stringify({
          game_key: item.game_key,
          creative_id: item.creative_id,
          platform: item.recommended_platform,
          funding_source: item.recommended_platform === 'tencent_ads' ? 'incentive_credit' : 'cash',
          daily_budget_cny: 200,
        }),
      });
      message.success(`已将《${item.display_name}》素材晋升至测款池（PAUSED 草稿态），请到「AI 盯盘与计划台」复核`);
      setSubTab('campaigns');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveAccount = async () => {
    try {
      const vals = await accountForm.validateFields();
      setSubmitting(true);
      const credentials: Record<string, string> = {};
      for (const k of ['client_id', 'client_secret', 'app_id', 'app_secret', 'access_token', 'refresh_token', 'user_action_set_id', 'asset_id']) {
        if (vals[k]) credentials[k] = String(vals[k]).trim();
      }
      await fetchJson('/api/ua/accounts', {
        method: 'POST',
        body: JSON.stringify({
          id: editingAccount?.id,
          platform: vals.platform,
          account_name: vals.account_name,
          advertiser_id: vals.advertiser_id,
          auth_mode: vals.auth_mode,
          cash_balance_cny: vals.cash_balance_cny,
          incentive_credit_cny: vals.incentive_credit_cny,
          daily_budget_cap_cny: vals.daily_budget_cap_cny,
          auto_emergency_pause: vals.auto_emergency_pause,
          notes: vals.notes,
          credentials,
        }),
      });
      message.success(editingAccount ? '投放账户配置已更新' : '投放账户已绑定入库');
      setAccountModalOpen(false);
      setEditingAccount(null);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async (id: number) => {
    try {
      await fetchJson(`/api/ua/accounts/${id}`, { method: 'DELETE' });
      message.success('已删除投放账户');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncAccountLive = async (acc: UaAccountRecord) => {
    try {
      const res = await fetchJson<{ ok: boolean; probe?: { ok: boolean; message: string } }>(
        `/api/ua/accounts/${acc.id}/sync`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (res.probe?.ok) message.success(res.probe.message);
      else message.warning(res.probe?.message || '同步完成（请检查 Token 有效性）');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportCsv = async () => {
    try {
      const vals = await csvForm.validateFields();
      setSubmitting(true);
      const res = await fetchJson<{ ok: boolean; imported: number; skipped: number; total_spend_cny: number; synced_cost_rows: number; errors: string[] }>(
        '/api/ua/metrics/import-csv',
        {
          method: 'POST',
          body: JSON.stringify({
            platform: vals.platform,
            game_key: vals.game_key,
            account_id: vals.account_id || null,
            csv_text: vals.csv_text,
            sync_cost_ledger: vals.sync_cost_ledger !== false,
          }),
        },
      );
      if (res.imported === 0 && res.errors.length > 0) {
        message.error(`CSV 解析失败：${res.errors.join('；')}`);
      } else {
        message.success(
          `成功导入 ${res.imported} 行投放报表（总消耗 ¥${res.total_spend_cny.toFixed(2)}，已同步 ${res.synced_cost_rows} 条至全司成本总账）`,
        );
        setCsvModalOpen(false);
        csvForm.resetFields();
        await loadOverview();
        onRefreshParent?.();
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDispatchTestPostback = async () => {
    try {
      const vals = await postbackForm.validateFields();
      setSubmitting(true);
      const res = await fetchJson<{ ok: boolean; postback: UaPostbackRecord }>('/api/ua/postbacks/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          platform: vals.platform,
          game_key: vals.game_key,
          event_type: vals.event_type,
          event_value_cny: vals.event_value_cny || 0,
          gdt_vid: vals.gdt_vid,
          click_id: vals.click_id,
          force_dry_run: vals.force_dry_run !== false,
        }),
      });
      message.success(`oCPX 回传已记录（状态：${res.postback.status}）`);
      setPostbackModalOpen(false);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyAccountChecklist = () => {
    const specs = overview?.onboarding_specs || [];
    const lines = [
      '【GameOS 原生 AI 投放中心 · 所需广告账户与授权清单】',
      '',
      ...specs.flatMap((s) => [
        `[${s.priority}] ${s.title}`,
        `入口：${s.portalUrl}`,
        ...s.fields.map((f) => `  - ${f.label}${f.requiredForApi ? '（API直连必填）' : '（可选/推荐）'}：${f.whereToFind}`),
        `  过渡说明：${s.readyWithoutApiNote}`,
        '',
      ]),
    ];
    void navigator.clipboard.writeText(lines.join('\n'));
    message.success('已复制完整投放账户准备清单到剪贴板');
  };

  const sum = overview?.summary;
  const pendingDecisions = useMemo(
    () => (overview?.decisions || []).filter((d) => d.status === 'pending'),
    [overview?.decisions],
  );
  const ocpxDrafts: OcpxPaybackDraft[] = brief?.ocpx_drafts || [];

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
      title: '实耗 / 归因新增',
      key: 'spend',
      width: 155,
      align: 'right',
      render: (_, r) => {
        const m = r.metrics;
        if (!m || m.spend_cny <= 0) return <Text type="secondary">尚无实耗</Text>;
        return (
          <Space direction="vertical" size={0}>
            <Text strong>{fmtCny(m.spend_cny)}</Text>
            <Text type="secondary" style={{ fontSize: 11 }}>
              新增 {m.attributed_new_users} 人 · CPI {m.cpi_cny !== null ? `¥${m.cpi_cny.toFixed(2)}` : '—'}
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
              onConfirm={() => void handleTransitionCampaign(r, 'approve_launch')}
            >
              <Button size="small" type="primary" icon={<PlayCircleOutlined />}>
                批复启动
              </Button>
            </Popconfirm>
          )}
          {r.status === 'active' && (
            <>
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                onClick={() => {
                  setScaleModalCamp(r);
                  setScaleNextBudget(Math.round(r.daily_budget_cny * 1.25));
                }}
              >
                调预算
              </Button>
              <Button size="small" icon={<PauseCircleOutlined />} onClick={() => void handleTransitionCampaign(r, 'pause')}>
                暂停
              </Button>
            </>
          )}
          {r.status !== 'killed' && (
            <Popconfirm
              title="确认止损关停该计划？（关停后不可重启）"
              onConfirm={() => void handleTransitionCampaign(r, 'kill')}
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

  const creativeCols: ColumnsType<UaPromotableCreativeItem> = [
    {
      title: '自然流素材 / 基因',
      key: 'creative',
      width: 290,
      render: (_, r) => (
        <Space direction="vertical" size={3}>
          <Space size={6}>
            <GameIcon gameKey={r.game_key} name={r.display_name} className="pub-game-icon" />
            <Text strong>{r.title}</Text>
          </Space>
          <Space size={4} wrap>
            <Tag style={{ margin: 0, fontSize: 11 }}>{r.display_name}</Tag>
            <Tag color="purple" style={{ margin: 0, fontSize: 11 }}>
              {r.creative_id}
            </Tag>
            {r.preview_url && (
              <a href={r.preview_url} target="_blank" rel="noreferrer" style={{ fontSize: 11 }}>
                ▶ 预览成片
              </a>
            )}
          </Space>
        </Space>
      ),
    },
    {
      title: '晋升评分 & 推荐依据',
      key: 'score',
      width: 250,
      render: (_, r) => (
        <Space direction="vertical" size={2}>
          <Space size={6}>
            <Tag color={r.promotion_score >= 75 ? 'volcano' : r.promotion_score >= 60 ? 'gold' : 'blue'} style={{ margin: 0 }}>
              <FireOutlined /> {r.promotion_score} 分
            </Tag>
            <Tag color={UA_PLATFORM_META[r.recommended_platform]?.color} style={{ margin: 0, fontSize: 11 }}>
              推荐投：{UA_PLATFORM_META[r.recommended_platform]?.shortLabel}
            </Tag>
          </Space>
          <Text type="secondary" style={{ fontSize: 11 }}>
            {r.promotion_reason}
          </Text>
        </Space>
      ),
    },
    {
      title: '自然流实测',
      key: 'org',
      width: 140,
      align: 'right',
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.organic_plays.toLocaleString()} 播</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>
            互动 {r.organic_engagements}（{fmtPct(r.organic_engagement_rate)}）
          </Text>
        </Space>
      ),
    },
    {
      title: '操作',
      key: 'act',
      width: 165,
      render: (_, r) =>
        r.already_in_ua ? (
          <Tag color="success">✅ 已入投放测款池</Tag>
        ) : (
          <Button size="small" type="primary" icon={<RocketOutlined />} onClick={() => void handlePromoteCreative(r)}>
            一键建测款草稿
          </Button>
        ),
    },
  ];

  const postbackCols: ColumnsType<UaPostbackRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 145,
      render: (ts: number) => new Date(ts).toLocaleString('zh-CN', { hour12: false }),
    },
    {
      title: '渠道 / 游戏',
      key: 'pg',
      width: 170,
      render: (_, r) => (
        <Space size={4}>
          <Tag color={UA_PLATFORM_META[r.platform]?.color} style={{ margin: 0 }}>
            {UA_PLATFORM_META[r.platform]?.shortLabel}
          </Tag>
          <Text>{ALL_GAMES.find((g) => g.gameKey === r.game_key)?.displayName || r.game_key}</Text>
        </Space>
      ),
    },
    {
      title: '价值事件',
      dataIndex: 'event_type',
      width: 130,
      render: (e: string, r) => (
        <Tag color="geekblue">
          {e}
          {r.event_value_cny > 0 ? ` ¥${r.event_value_cny.toFixed(2)}` : ''}
        </Tag>
      ),
    },
    {
      title: 'Click ID / gdt_vid',
      key: 'cid',
      width: 180,
      ellipsis: true,
      render: (_, r) => <Text code style={{ fontSize: 11 }}>{r.gdt_vid || r.click_id || '—'}</Text>,
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 105,
      render: (st: string) => (
        <Tag color={st === 'sent' ? 'success' : st === 'dry_run' ? 'processing' : 'error'}>
          {st === 'sent' ? '已实发' : st === 'dry_run' ? 'Dry-Run 验签' : '失败'}
        </Tag>
      ),
    },
    {
      title: '平台回执',
      dataIndex: 'response_snippet',
      ellipsis: true,
      render: (v: string) => <Text type="secondary" style={{ fontSize: 12 }}>{v || '—'}</Text>,
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部原生 AI 投放中枢横幅（财务护栏 + 一键高频操作） */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.96), rgba(30, 27, 75, 0.90))',
          borderColor: 'rgba(139, 92, 246, 0.42)',
        }}
      >
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col xs={24} lg={13}>
            <Space direction="vertical" size={4}>
              <Space size={8} wrap>
                <RobotOutlined style={{ color: '#a78bfa', fontSize: 18 }} />
                <Title level={5} style={{ margin: 0 }}>
                  GameOS 原生 AI 投放中心（AI UA Hub）
                </Title>
                <Tag color="purple" icon={<SafetyCertificateOutlined />} style={{ margin: 0 }}>
                  Draft-Only 财务护栏开启
                </Tag>
                <Tag color={(sum?.connected_accounts_count || 0) > 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
                  已接账户 {sum?.connected_accounts_count ?? 0} 个
                </Tag>
              </Space>
              <Text type="secondary" style={{ fontSize: 12 }}>
                所有买量计划统一从此走：自然流爆款一键晋升 → AI 生成 PAUSED 草案 → 双口径核算裸现金 / 微信 180 天激励 ROAS → 48h 自动止损 / 扩量审批（单次 ≤ +30%、间隔 ≥ 24h）。
              </Text>
            </Space>
          </Col>
          <Col xs={24} lg={11} style={{ textAlign: 'right' }}>
            <Space wrap>
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  draftForm.setFieldsValue({
                    game_key: selectedGameKey || 'songjiang',
                    platform: 'tencent_ads',
                    pool_type: 'test_pool',
                    funding_source: 'incentive_credit',
                    daily_budget_cny: 200,
                    creative_ids: [],
                  });
                  setAiPreview(null);
                  setDraftModalOpen(true);
                }}
              >
                AI 一键建单（草稿）
              </Button>
              <Button icon={<RobotOutlined />} loading={scanning} onClick={() => void handleRunScan()}>
                执行 48h 盯盘巡检
              </Button>
              <Button icon={<CloudUploadOutlined />} onClick={() => setCsvModalOpen(true)}>
                导入腾讯/巨量 CSV
              </Button>
              <Button
                icon={<ApiOutlined />}
                onClick={() => {
                  setEditingAccount(null);
                  accountForm.resetFields();
                  accountForm.setFieldsValue({
                    platform: 'tencent_ads',
                    auth_mode: 'api_oauth',
                    daily_budget_cap_cny: 300,
                    auto_emergency_pause: true,
                    cash_balance_cny: 0,
                    incentive_credit_cny: 0,
                  });
                  setAccountModalOpen(true);
                }}
              >
                绑定投放账户
              </Button>
              <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadOverview()} />
            </Space>
          </Col>
        </Row>
      </Card>

      {/* 4 枚老板北极星 KPI 卡（裸现金与激励金严格双账本分列） */}
      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title={`近 ${windowDays} 天总实耗（现金 + 激励金）`}
              value={sum?.total_spend_cny ?? 0}
              precision={2}
              prefix="¥"
              valueStyle={{ color: '#f8fafc', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              现金 {fmtCny(sum?.cash_spend_cny)} · 微信180天广告金 {fmtCny(sum?.incentive_spend_cny)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="买量归因新增 & 均价 CPI"
              value={sum?.attributed_new_users ?? 0}
              suffix="人"
              valueStyle={{ color: '#38bdf8', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              实测 CPI：{sum?.avg_cpi_cny !== null && sum?.avg_cpi_cny !== undefined ? `¥${sum.avg_cpi_cny.toFixed(2)}` : '待首笔导入/实耗'} · CTR {fmtPct(sum?.avg_ctr)}
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="双口径 D7 ROAS（裸现金 / 含激励）"
              value={
                sum?.naked_cash_d7_roas !== null && sum?.naked_cash_d7_roas !== undefined
                  ? `${(sum.naked_cash_d7_roas * 100).toFixed(1)}%`
                  : '待开投'
              }
              valueStyle={{
                color: (sum?.naked_cash_d7_roas || 0) >= 0.75 ? '#10b981' : '#f59e0b',
                fontSize: 22,
              }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              含微信180天激励综合 ROAS：{fmtPct(sum?.blended_d7_roas_with_incentive)}（实收 {fmtCny(sum?.d7_revenue_cny)}）
            </Text>
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="AI 盯盘待审批单 / 账户余额"
              value={sum?.pending_decisions_count ?? 0}
              suffix="条待批"
              valueStyle={{ color: (sum?.p0_alerts_count || 0) > 0 ? '#ef4444' : '#a78bfa', fontSize: 22 }}
            />
            <Text type="secondary" style={{ fontSize: 11 }}>
              激励金余 {fmtCny(sum?.total_incentive_balance_cny)} · 现金余 {fmtCny(sum?.total_cash_balance_cny)}
            </Text>
          </Card>
        </Col>
      </Row>

      {/* 单层子导航：5 大模块清晰直达 */}
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 8]}>
          <Col>
            <Segmented
              value={subTab}
              onChange={(v) => setSubTab(v as UaCenterTabKey)}
              options={[
                {
                  label: (
                    <Space size={4}>
                      <span>🤖 AI 盯盘与计划台</span>
                      {(sum?.pending_decisions_count || 0) > 0 && (
                        <Badge count={sum?.pending_decisions_count} size="small" />
                      )}
                    </Space>
                  ),
                  value: 'campaigns',
                },
                {
                  label: `🔥 素材晋升池 (${overview?.promotable_creatives?.length ?? 0})`,
                  value: 'creatives',
                },
                {
                  label: `📡 oCPX 门禁与回传`,
                  value: 'ocpx',
                },
                {
                  label: `🔑 投放账户与清单 (${overview?.accounts?.length ?? 0})`,
                  value: 'accounts',
                },
                {
                  label: '📊 渠道来源 / 口令 / 总账',
                  value: 'legacy_sources',
                },
              ]}
            />
          </Col>
          {subTab !== 'legacy_sources' && (
            <Col>
              <Space size={8}>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  按游戏筛选：
                </Text>
                <Select
                  size="small"
                  value={filterGame}
                  onChange={setFilterGame}
                  style={{ width: 170 }}
                  options={[
                    { value: 'all', label: '全工作室全部游戏' },
                    ...ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName })),
                  ]}
                />
              </Space>
            </Col>
          )}
        </Row>
      </Card>

      {/* Tab 1：AI 盯盘决策流 + 投放计划损益台 */}
      {subTab === 'campaigns' && (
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
                              onClick={() => void handleReviewDecision(dec, 'approve')}
                            >
                              批准执行
                            </Button>
                            <Button
                              size="small"
                              icon={<CloseCircleOutlined />}
                              onClick={() => void handleReviewDecision(dec, 'reject')}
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
                <Tag color="blue">在投 {sum?.active_campaigns_count ?? 0}</Tag>
                <Tag color="gold">草稿/待启 {sum?.draft_campaigns_count ?? 0}</Tag>
              </Space>
            }
          >
            <Table<UaCampaignRecord>
              size="small"
              rowKey="id"
              loading={loading}
              columns={campaignCols}
              dataSource={overview?.campaigns || []}
              pagination={{ pageSize: 10 }}
              locale={{
                emptyText: (
                  <Empty
                    description="暂无投放计划：可点击右上角「AI 一键建单（草稿）」或从「🔥 素材晋升池」一键将 V11/V10 爆款送入测款池"
                  />
                ),
              }}
            />
          </Card>
        </Space>
      )}

      {/* Tab 2：素材晋升池（自然流 → 买量测款一键打通） */}
      {subTab === 'creatives' && (
        <Card
          size="small"
          title="🔥 内容管线 → 买量素材晋升池（自然流跑赢基因一键进测款池）"
          extra={
            <Text type="secondary" style={{ fontSize: 12 }}>
              自动优先标注 V11 实拍反转 / V10 标杆片与自然流高播素材，抖音已上线游戏直推巨量引擎，微信主力直推腾讯广告
            </Text>
          }
        >
          <Table<UaPromotableCreativeItem>
            size="small"
            rowKey={(r) => `${r.game_key}:${r.creative_id}`}
            loading={loading}
            columns={creativeCols}
            dataSource={overview?.promotable_creatives || []}
            pagination={{ pageSize: 12 }}
          />
        </Card>
      )}

      {/* Tab 3：oCPX 三绿门禁与服务端价值回传中枢 */}
      {subTab === 'ocpx' && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card
            size="small"
            title="📡 服务端 oCPX 转化回传中枢（gdt_vid / click_id 价值回传监控）"
            extra={
              <Button
                size="small"
                type="primary"
                icon={<ThunderboltOutlined />}
                onClick={() => {
                  postbackForm.setFieldsValue({
                    platform: 'tencent_ads',
                    game_key: selectedGameKey || 'songjiang',
                    event_type: 'ad_revenue',
                    event_value_cny: 0.12,
                    force_dry_run: true,
                  });
                  setPostbackModalOpen(true);
                }}
              >
                发送一次回传自检 (Dry-Run)
              </Button>
            }
          >
            <Row gutter={[12, 12]} style={{ marginBottom: 14 }}>
              <Col xs={12} md={6}>
                <Statistic title="近 24h 回传总次" value={overview?.postback_health.total_24h ?? 0} />
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title="实发成功 / Dry-Run"
                  value={`${overview?.postback_health.sent_24h ?? 0} / ${overview?.postback_health.dry_run_24h ?? 0}`}
                />
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title="回传失败数"
                  value={overview?.postback_health.failed_24h ?? 0}
                  valueStyle={{ color: (overview?.postback_health.failed_24h || 0) > 0 ? '#ef4444' : '#10b981' }}
                />
              </Col>
              <Col xs={12} md={6}>
                <Statistic
                  title="回传成功率（红线 ≥ 80%）"
                  value={fmtPct(overview?.postback_health.success_rate)}
                  valueStyle={{ color: '#10b981' }}
                />
              </Col>
            </Row>
            <Table<UaPostbackRecord>
              size="small"
              rowKey="id"
              columns={postbackCols}
              dataSource={overview?.recent_postbacks || []}
              pagination={{ pageSize: 8 }}
              locale={{ emptyText: '暂无回传记录：点击右上角「发送一次回传自检」可立即验证腾讯/巨量回传签名协议' }}
            />
          </Card>

          {ocpxDrafts.length > 0 && (
            <Card size="small" title="全司游戏 oCPX 三绿门禁与含 180 天激励回本 CPI 红线">
              <Table<OcpxPaybackDraft>
                size="small"
                rowKey="game_key"
                dataSource={ocpxDrafts}
                pagination={false}
                columns={[
                  { title: '游戏', dataIndex: 'display_name', width: 130 },
                  {
                    title: '三绿门禁',
                    key: 'g',
                    width: 110,
                    render: (_, r) => (
                      <Tag color={r.ready_for_live ? 'success' : 'error'}>
                        {r.passed_gate_count}/{r.total_gate_count} 绿
                      </Tag>
                    ),
                  },
                  { title: 'D1 次留', dataIndex: 'd1_retention_rate', align: 'right', render: fmtPct },
                  { title: '估算 D7 LTV(现金)', dataIndex: 'est_d7_ltv_cash_cny', align: 'right', render: fmtCny },
                  {
                    title: '含180天激励回本 CPI',
                    dataIndex: 'breakeven_cpi_incentive_cny',
                    align: 'right',
                    render: (v: number | null) => (v !== null ? `≤ ¥${v.toFixed(2)}` : '—'),
                  },
                  {
                    title: '卡点与止损建议',
                    key: 'b',
                    render: (_, r) => (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {r.blocking_reasons[0] || r.stop_loss_48h_rule}
                      </Text>
                    ),
                  },
                ]}
              />
            </Card>
          )}
        </Space>
      )}

      {/* Tab 4：投放账户管理 + 所需账号清单 */}
      {subTab === 'accounts' && (
        <Space direction="vertical" size={16} style={{ width: '100%' }}>
          <Card
            size="small"
            title="已配置投放账户与单账户财务硬顶"
            extra={
              <Space>
                <Button size="small" icon={<CopyOutlined />} onClick={handleCopyAccountChecklist}>
                  复制所需账号清单
                </Button>
                <Button
                  size="small"
                  type="primary"
                  icon={<PlusOutlined />}
                  onClick={() => {
                    setEditingAccount(null);
                    accountForm.resetFields();
                    accountForm.setFieldsValue({
                      platform: 'tencent_ads',
                      auth_mode: 'api_oauth',
                      daily_budget_cap_cny: 300,
                      auto_emergency_pause: true,
                    });
                    setAccountModalOpen(true);
                  }}
                >
                  新增/绑定账户
                </Button>
              </Space>
            }
          >
            {(overview?.accounts || []).length === 0 ? (
              <Empty description="尚未绑定任何广告投放账户：拿到下表所需账号信息后点「新增/绑定账户」填入即可（未拿 API 前也可先建 CSV 过渡账户）" />
            ) : (
              <Row gutter={[12, 12]}>
                {(overview?.accounts || []).map((acc) => {
                  const pm = UA_PLATFORM_META[acc.platform];
                  return (
                    <Col xs={24} md={12} key={acc.id}>
                      <Card size="small" style={{ borderColor: 'rgba(148,163,184,0.22)' }}>
                        <Space direction="vertical" size={6} style={{ width: '100%' }}>
                          <Row justify="space-between" align="middle">
                            <Space>
                              <Tag color={pm?.color} style={{ margin: 0 }}>
                                {pm?.shortLabel}
                              </Tag>
                              <Text strong>{acc.account_name}</Text>
                              <Tag color={acc.status === 'connected' ? 'success' : 'warning'} style={{ margin: 0 }}>
                                {acc.credentials_configured ? 'API 已接通' : acc.auth_mode === 'csv_import' ? 'CSV 过渡态' : '待授权'}
                              </Tag>
                            </Space>
                            <Space size={4}>
                              <Tooltip title="调用平台接口实时校验 Token 并同步现金/激励广告金余额">
                                <Button
                                  size="small"
                                  type="text"
                                  icon={<ReloadOutlined />}
                                  onClick={() => void handleSyncAccountLive(acc)}
                                />
                              </Tooltip>
                              <Button
                                size="small"
                                type="text"
                                icon={<EditOutlined />}
                                onClick={() => {
                                  setEditingAccount(acc);
                                  accountForm.setFieldsValue({
                                    ...acc,
                                    ...acc.credentials_masked,
                                  });
                                  setAccountModalOpen(true);
                                }}
                              />
                              <Popconfirm title="删除该投放账户？" onConfirm={() => void handleDeleteAccount(acc.id)}>
                                <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                              </Popconfirm>
                            </Space>
                          </Row>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            广告主 ID：{acc.advertiser_id || '未填'} · 日预算硬顶：<b>¥{acc.daily_budget_cap_cny}</b> ·
                            超速异常自动熔断：{acc.auto_emergency_pause ? '✅ 开启' : '仅告警'}
                          </Text>
                          <Text style={{ fontSize: 12 }}>
                            现金余 <b>{fmtCny(acc.cash_balance_cny)}</b> ｜ 微信 180 天激励广告金余{' '}
                            <b style={{ color: '#10b981' }}>{fmtCny(acc.incentive_credit_cny)}</b>
                          </Text>
                        </Space>
                      </Card>
                    </Col>
                  );
                })}
              </Row>
            )}
          </Card>

          <Card
            size="small"
            title="📋 接入全平台所需广告账号与权限清单（发给账号管理员按项准备）"
            extra={
              <Button size="small" icon={<CopyOutlined />} onClick={handleCopyAccountChecklist}>
                一键复制纯文本清单
              </Button>
            }
          >
            <Row gutter={[12, 12]}>
              {(overview?.onboarding_specs || []).map((spec) => (
                <Col xs={24} md={12} key={spec.platform}>
                  <Card
                    size="small"
                    title={
                      <Space>
                        <Tag color={spec.priority === 'P0' ? 'error' : spec.priority === 'P1' ? 'gold' : 'default'}>
                          {spec.priority}
                        </Tag>
                        <Text strong style={{ fontSize: 13 }}>
                          {spec.title}
                        </Text>
                      </Space>
                    }
                    extra={
                      <Button
                        size="small"
                        type="link"
                        onClick={() => {
                          setEditingAccount(null);
                          accountForm.resetFields();
                          accountForm.setFieldsValue({
                            platform: spec.platform,
                            account_name: `${UA_PLATFORM_META[spec.platform].shortLabel}主账户`,
                            auth_mode: spec.platform === 'wx_mp_boost' ? 'runner_bridge' : 'api_oauth',
                            daily_budget_cap_cny: 300,
                            auto_emergency_pause: true,
                          });
                          setAccountModalOpen(true);
                        }}
                      >
                        立即填入
                      </Button>
                    }
                  >
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Text type="secondary" style={{ fontSize: 11 }}>
                        官方入口：{spec.portalUrl}
                      </Text>
                      {spec.fields.map((f) => (
                        <div key={f.key} style={{ fontSize: 12 }}>
                          <Text strong>{f.label}</Text>{' '}
                          <Tag color={f.requiredForApi ? 'red' : 'blue'} style={{ fontSize: 10, margin: 0 }}>
                            {f.requiredForApi ? 'API 直连必填' : '推荐/回传用'}
                          </Tag>
                          <div style={{ color: '#94a3b8', fontSize: 11 }}>{f.whereToFind}</div>
                        </div>
                      ))}
                      <Alert type="info" showIcon message={spec.readyWithoutApiNote} style={{ marginTop: 4 }} />
                    </Space>
                  </Card>
                </Col>
              ))}
            </Row>
          </Card>
        </Space>
      )}

      {/* Tab 5：平滑保留原有 7 大渠道来源 / 10 维明细 / 口令码 / 成本总账 / 矩阵 */}
      {subTab === 'legacy_sources' && legacyAcquisitionNode}

      {/* Modal 1：AI 一键建单向导（Draft-Only） */}
      <Modal
        title="🤖 AI 智能投放建单工坊（严格 Draft-Only · 生成 PAUSED 草稿）"
        open={draftModalOpen}
        width={680}
        onCancel={() => setDraftModalOpen(false)}
        footer={[
          <Button key="cancel" onClick={() => setDraftModalOpen(false)}>
            取消
          </Button>,
          <Button key="preview" icon={<RobotOutlined />} loading={aiPreviewLoading} onClick={() => void handlePreviewAiDraft()}>
            AI 按实时 LTV/门禁测算草案
          </Button>,
          <Button key="save" type="primary" loading={submitting} onClick={() => void handleSaveCampaignDraft()}>
            保存为 PAUSED 草稿
          </Button>,
        ]}
      >
        <Form form={draftForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="game_key" label="投放游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: `${g.displayName} (${g.gameKey})` }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="platform" label="投放渠道" rules={[{ required: true }]}>
                <Select
                  options={UA_PLATFORM_ORDER.map((k) => ({
                    value: k,
                    label: UA_PLATFORM_META[k].label,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="pool_type" label="预算池分层" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'test_pool', label: '测款池 30%（单素材防抢量）' },
                    { value: 'scale_pool', label: '放量池 70%（稳态跑 ROI）' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="funding_source" label="资金来源" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'incentive_credit', label: '微信 180 天激励广告金' },
                    { value: 'cash', label: '纯现金预算' },
                    { value: 'mixed', label: '激励金 + 现金混合' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="daily_budget_cny" label="计划日预算 (¥)" rules={[{ required: true }]}>
                <InputNumber min={50} max={50000} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="account_id" label="关联投放账户（可选）">
                <Select
                  allowClear
                  placeholder="未绑账户可先留空建草案"
                  options={(overview?.accounts || []).map((a) => ({
                    value: a.id,
                    label: `[${UA_PLATFORM_META[a.platform].shortLabel}] ${a.account_name}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_ids" label="绑定素材创意 ID">
                <Select
                  mode="tags"
                  placeholder="从素材晋升池多选或输入 creative_id"
                  options={(overview?.promotable_creatives || []).map((c) => ({
                    value: c.creative_id,
                    label: `${c.display_name} · ${c.creative_id}`,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="campaign_name" label="计划名称（可由 AI 自动命名）">
                <Input placeholder="点下方「AI 测算草案」自动生成" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="target_cpi_cny" label="目标 CPI (¥)">
                <InputNumber min={0.2} max={20} step={0.1} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="target_d1_roas" label="目标 D1 ROAS">
                <InputNumber min={0.05} max={5} step={0.05} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        {aiPreview && (
          <>
            <Divider style={{ margin: '10px 0' }} />
            <Alert
              type={aiPreview.gate_blocked ? 'error' : aiPreview.safety_warnings.length > 0 ? 'warning' : 'success'}
              showIcon
              message={aiPreview.rationale}
              description={
                <Space direction="vertical" size={4} style={{ marginTop: 4 }}>
                  {aiPreview.safety_warnings.map((w, idx) => (
                    <div key={idx}>⚠️ {w}</div>
                  ))}
                  <div>🛑 止损规则：{aiPreview.stop_loss_rule}</div>
                  <div>📈 放量规则：{aiPreview.scale_rule}</div>
                </Space>
              }
            />
          </>
        )}
      </Modal>

      {/* Modal 2：绑定 / 编辑投放账户 */}
      <Modal
        title={editingAccount ? `编辑投放账户 · ${editingAccount.account_name}` : '🔑 绑定投放账户（服务端加密脱敏保存）'}
        open={accountModalOpen}
        width={640}
        onCancel={() => {
          setAccountModalOpen(false);
          setEditingAccount(null);
        }}
        onOk={() => void handleSaveAccount()}
        confirmLoading={submitting}
        okText="保存账户配置"
      >
        <Form form={accountForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="广告平台" rules={[{ required: true }]}>
                <Select
                  options={UA_PLATFORM_ORDER.map((k) => ({ value: k, label: UA_PLATFORM_META[k].label }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="account_name" label="账户备注名" rules={[{ required: true }]}>
                <Input placeholder="例如：腾讯广告-幸运呱主账户" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="advertiser_id" label="广告主 ID (account_id / advertiser_id)">
                <Input placeholder="腾讯广告 account_id 或巨量 advertiser_id" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="auth_mode" label="接入方式">
                <Select
                  options={[
                    { value: 'api_oauth', label: '官方 Marketing API 直连' },
                    { value: 'csv_import', label: 'CSV 报表导入过渡态（Day 1 可用）' },
                    { value: 'runner_bridge', label: '微信 MP 广告金台账联动' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="cash_balance_cny" label="现金余额 (¥)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="incentive_credit_cny" label="微信180天广告金余额 (¥)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="daily_budget_cap_cny" label="单账户日预算硬顶 (¥)" rules={[{ required: true }]}>
                <InputNumber min={50} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="auto_emergency_pause"
            label="异常超速消耗自动熔断暂停（1h 消耗 > 40% 日预算或回传率 < 80% 先暂停保本金）"
            valuePropName="checked"
          >
            <Switch checkedChildren="自动熔断" unCheckedChildren="仅发告警" />
          </Form.Item>
          <Divider style={{ margin: '8px 0' }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              官方 API 凭证（选填；拿齐后填入即自动切为直连）
            </Text>
          </Divider>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="client_id" label="腾讯 Client ID / 巨量 App ID">
                <Input placeholder="开放平台应用 ID" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="client_secret" label="Client Secret / App Secret">
                <Input.Password placeholder="留空表示保持原有密钥不变" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="access_token" label="OAuth Access Token">
                <Input.Password placeholder="授权后填入（服务端脱敏存储）" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="user_action_set_id" label="oCPX 数据源 ID / 资产 ID">
                <Input placeholder="腾讯 user_action_set_id 或巨量 asset_id" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="notes" label="备注">
            <Input placeholder="例如：仅用于《灵宠消消塔》《花花妙屋》小额测款" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal 3：一键导入腾讯广告 / 巨量引擎 CSV 报表 */}
      <Modal
        title="📥 一键导入腾讯广告 / 巨量引擎 CSV 报表"
        open={csvModalOpen}
        width={660}
        onCancel={() => setCsvModalOpen(false)}
        onOk={() => void handleImportCsv()}
        confirmLoading={submitting}
        okText="解析并入库（同步成本总账）"
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="支持直接粘贴腾讯广告或巨量引擎导出的中英文 CSV 表头（自动识别：日期、广告计划名称、创意ID、总消耗、广告金消耗、曝光量、点击量、小游戏注册、首日/7日变现金额）。"
        />
        <Form form={csvForm} layout="vertical" size="small" initialValues={{ platform: 'tencent_ads', game_key: selectedGameKey || 'songjiang', sync_cost_ledger: true }}>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="来源平台" rules={[{ required: true }]}>
                <Select options={UA_PLATFORM_ORDER.map((k) => ({ value: k, label: UA_PLATFORM_META[k].label }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="game_key" label="归属游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="csv_text" label="粘贴 CSV 原文（含表头）" rules={[{ required: true, message: '请粘贴至少 2 行 CSV 数据' }]}>
            <TextArea
              rows={8}
              placeholder={`日期,广告计划名称,创意ID,总消耗,广告金消耗,曝光量,点击量,小游戏注册,首日变现金额,7日变现金额\n2026-12-16,营救宋江_腾讯广告_测款池30%_20261216,songjiang_v10_tenpai_gamble_03,200,200,18500,560,210,85.5,192.0`}
            />
          </Form.Item>
          <Form.Item name="sync_cost_ledger" label="同时同步消耗至 GameOS 全司成本总账（保持 Blended ROAS 一致）" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal 4：安全调预算（强制校验 ≤ +30% 且 ≥ 24h） */}
      <Modal
        title={`📈 安全调预算 · ${scaleModalCamp?.campaign_name || ''}`}
        open={Boolean(scaleModalCamp)}
        onCancel={() => setScaleModalCamp(null)}
        onOk={() => {
          if (scaleModalCamp) void handleTransitionCampaign(scaleModalCamp, 'scale_budget', scaleNextBudget);
        }}
        okText="确认调整日预算"
      >
        {scaleModalCamp && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message={`财务防崩盘护栏：当前日预算 ¥${scaleModalCamp.daily_budget_cny}，单次最高仅允许上调 +30%（即 ≤ ¥${Math.round(scaleModalCamp.daily_budget_cny * 1.3)}）且距上次加预算需满 24h；下调预算止损随时放行。`}
            />
            <div>
              <Text>新日预算（¥ / 天）：</Text>
              <InputNumber
                min={50}
                max={50000}
                value={scaleNextBudget}
                onChange={(v) => setScaleNextBudget(Number(v || 50))}
                style={{ width: 180, marginLeft: 8 }}
              />
            </div>
          </Space>
        )}
      </Modal>

      {/* Modal 5：oCPX 回传自检 */}
      <Modal
        title="📡 发送一次 oCPX 转化回传自检"
        open={postbackModalOpen}
        onCancel={() => setPostbackModalOpen(false)}
        onOk={() => void handleDispatchTestPostback()}
        confirmLoading={submitting}
        okText="发送回传"
      >
        <Form form={postbackForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="目标广告平台" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'tencent_ads', label: '腾讯广告 (gdt_vid)' },
                    { value: 'ocean_engine', label: '巨量引擎 (click_id)' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="game_key" label="游戏" rules={[{ required: true }]}>
                <Select options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="event_type" label="回传价值事件" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'register', label: '注册激活 (REGISTER)' },
                    { value: 'level1_clear', label: '首关通关 (过滤垃圾量)' },
                    { value: 'ad_view_3', label: '核心看广告行为 (≥3次)' },
                    { value: 'ad_revenue', label: '广告变现价值金额 (AD_REVENUE)' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="event_value_cny" label="价值金额 (¥，变现事件填)">
                <InputNumber min={0} step={0.05} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="force_dry_run" label="Dry-Run 安全验签模式（不打真实远端接口）" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
