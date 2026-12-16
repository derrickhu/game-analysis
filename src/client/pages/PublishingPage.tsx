import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  CloseCircleFilled,
  CloudUploadOutlined,
  DeleteOutlined,
  ExportOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';

import { ALL_GAMES } from '../../shared/games';
import { evaluateChannelSessionHealth } from '../../shared/channel-session-health';
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type ChannelCostRecord,
  type ChannelGroup,
  type GiftCodeAttributionRecord,
  type OcpxGateCheckItem,
  type PromoCreativeRecord,
  type PublisherPlatform,
  type PublishingChannelGroupRow,
  type PublishingCodeBackfillRow,
  type PublishingCreativeRankRow,
  type PublishingDigestResponse,
  type PublishingPortfolioResponse,
  type PublishingRecentPostRow,
  type StudioAutopilotBriefResponse,
  type WxChannelsOverviewResponse,
  type WxCpsOverviewResponse,
} from '../../shared/publishing';
import type { PublishingPillarKey } from '../../shared/publishing-executive-summary';
import { GameIcon } from '../components/GameIcon';
import { PublishingAcquisitionPanel, type AcquisitionSubTab } from '../components/PublishingAcquisitionPanel';
import { PublishingUaAdCenterPanel } from '../components/PublishingUaAdCenterPanel';
import { PublishingChannelsAutoPanel } from '../components/PublishingChannelsAutoPanel';
import { PublishingQueuePanel } from '../components/PublishingQueuePanel';
import { PublishingCpsPanel } from '../components/PublishingCpsPanel';
import { PublishingCreativeReviewPanel } from '../components/PublishingCreativeReviewPanel';
import { CreativeAssetHubPanel } from '../components/creative-hub/CreativeAssetHubPanel';
import { PublishingExecutiveHero } from '../components/PublishingExecutiveHero';
import { PublishingPortfolioPanel } from '../components/PublishingPortfolioPanel';
import { PublishingAutopilotAndAuditPanel } from '../components/PublishingAutopilotAndAuditPanel';
import {
  PublishingDecisionCardsPanel,
  StudioMatrixConsolePanel,
} from '../components/PublishingMatrixAndCardsPanel';
import { fetchJson } from '../fetchJson';

const { Text, Title } = Typography;
const { RangePicker } = DatePicker;

const FORMAT_OPTIONS = [
  { value: 'video_9x16', label: '竖屏短视频 (9:16)' },
  { value: 'video_16x9', label: '横屏视频 (16:9)' },
  { value: 'playable', label: '可玩广告 (Playable)' },
  { value: 'image_card', label: '图文/信息流图' },
  { value: 'kol_script', label: '达人口播脚本' },
  { value: 'other', label: '其他' },
];

const STATUS_META: Record<string, { label: string; color: string }> = {
  fresh: { label: '测试期', color: 'blue' },
  winning: { label: '赢家基因', color: 'green' },
  fatiguing: { label: '衰减预警', color: 'orange' },
  retired: { label: '已停用', color: 'default' },
};

const COST_TYPE_OPTIONS = [
  { value: 'video_boost', label: '视频号加热金' },
  { value: 'kol_fee', label: '达人/主播坑位费' },
  { value: 'koc_fee', label: '小红书/B站 KOC 稿费' },
  { value: 'cps_payable', label: 'CPS 联运应付分成' },
  { value: 'ad_spend', label: '其他付费买量消耗' },
  { value: 'other', label: '其他推广费用' },
];

const CHANNEL_GROUP_OPTIONS = CHANNEL_GROUP_ORDER.map((g) => ({
  value: g,
  label: `${CHANNEL_GROUP_META[g].label} (${g})`,
}));

function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

function fmtCny(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(2)}`;
}

type DatePresetKey = 'today' | 'yesterday' | '48h' | '7d' | '14d' | '30d';

export function PublishingPage() {
  const [pillar, setPillar] = useState<PublishingPillarKey>('overview');
  const [acquisitionSubTab, setAcquisitionSubTab] = useState<AcquisitionSubTab>('ua_readiness');
  const [contentSubTab, setContentSubTab] = useState<'dispatch' | 'queue' | 'assets' | 'posts'>('dispatch');
  const [singleTab, setSingleTab] = useState<'overview_ledger' | 'content_pipe' | 'cps_matrix'>('overview_ledger');
  const [renewPlatform, setRenewPlatform] = useState<PublisherPlatform | null>(null);
  const [gameKey, setGameKey] = useState<string>(() => {
    const preferred = ALL_GAMES.find((g) => g.gameKey === 'biehuang') || ALL_GAMES[0];
    return preferred?.gameKey || 'biehuang';
  });
  // 默认看「近 7 天」清晰日趋势（今天实时与 48h 脉冲随时 1 键切换）
  const [datePreset, setDatePreset] = useState<DatePresetKey>('7d');
  const [customRange, setCustomRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [loading, setLoading] = useState(false);
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);

  const [portfolio, setPortfolio] = useState<PublishingPortfolioResponse | null>(null);
  const [autopilotBrief, setAutopilotBrief] = useState<StudioAutopilotBriefResponse | null>(null);
  const [digest, setDigest] = useState<PublishingDigestResponse | null>(null);
  const [cpsOverview, setCpsOverview] = useState<WxCpsOverviewResponse | null>(null);
  const [channelsOverview, setChannelsOverview] = useState<WxChannelsOverviewResponse | null>(null);
  const [creatives, setCreatives] = useState<PromoCreativeRecord[]>([]);
  const [costs, setCosts] = useState<ChannelCostRecord[]>([]);
  const [giftCodes, setGiftCodes] = useState<GiftCodeAttributionRecord[]>([]);

  // Modals
  const [creativeModalOpen, setCreativeModalOpen] = useState(false);
  const [creativeImportOpen, setCreativeImportOpen] = useState(false);
  const [creativeJsonText, setCreativeJsonText] = useState('');
  const [codeModalOpen, setCodeModalOpen] = useState(false);
  const [codeImportOpen, setCodeImportOpen] = useState(false);
  const [codeJsonText, setCodeJsonText] = useState('');
  const [costModalOpen, setCostModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [creativeForm] = Form.useForm();
  const [codeForm] = Form.useForm();
  const [costForm] = Form.useForm();

  const dateQuery = useMemo(() => {
    if (customRange) {
      return {
        from: customRange[0].format('YYYY-MM-DD'),
        to: customRange[1].format('YYYY-MM-DD'),
      };
    }
    const today = dayjs();
    if (datePreset === 'today') {
      const d = today.format('YYYY-MM-DD');
      return { from: d, to: d };
    }
    if (datePreset === 'yesterday') {
      const y = today.subtract(1, 'day').format('YYYY-MM-DD');
      return { from: y, to: y };
    }
    const daysMap: Record<Exclude<DatePresetKey, 'today' | 'yesterday'>, number> = {
      '48h': 2,
      '7d': 7,
      '14d': 14,
      '30d': 30,
    };
    const days = daysMap[datePreset];
    return {
      from: today.subtract(Math.max(0, days - 1), 'day').format('YYYY-MM-DD'),
      to: today.format('YYYY-MM-DD'),
    };
  }, [datePreset, customRange]);

  const loadPortfolio = useCallback(async () => {
    setPortfolioLoading(true);
    try {
      const [res, briefRes] = await Promise.all([
        fetchJson<PublishingPortfolioResponse>(
          `/api/publishing/portfolio?from=${dateQuery.from}&to=${dateQuery.to}`,
        ),
        fetchJson<StudioAutopilotBriefResponse>('/api/publishing/autopilot/latest').catch(() => null),
      ]);
      setPortfolio(res);
      if (briefRes?.ok) setAutopilotBrief(briefRes);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载全公司发行总览失败');
    } finally {
      setPortfolioLoading(false);
    }
  }, [dateQuery.from, dateQuery.to]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const qs = `game_key=${encodeURIComponent(gameKey)}&from=${dateQuery.from}&to=${dateQuery.to}`;
      const [digestRes, creativeRes, costRes, codeRes, cpsRes, chRes] = await Promise.all([
        fetchJson<PublishingDigestResponse>(`/api/publishing/digest?${qs}`),
        fetchJson<{ ok: boolean; creatives: PromoCreativeRecord[] }>(
          `/api/publishing/creatives?game_key=${encodeURIComponent(gameKey)}`,
        ),
        fetchJson<{ ok: boolean; costs: ChannelCostRecord[] }>(`/api/publishing/costs?${qs}`),
        fetchJson<{ ok: boolean; gift_codes: GiftCodeAttributionRecord[] }>(
          `/api/publishing/gift-codes?game_key=${encodeURIComponent(gameKey)}`,
        ),
        fetchJson<WxCpsOverviewResponse>(`/api/publishing/cps/overview?${qs}`).catch(() => null),
        fetchJson<WxChannelsOverviewResponse>(
          `/api/publishing/channels/overview?game_key=${encodeURIComponent(gameKey)}`,
        ).catch(() => null),
      ]);
      setDigest(digestRes);
      setCreatives(creativeRes.creatives || []);
      setCosts(costRes.costs || []);
      setGiftCodes(codeRes.gift_codes || []);
      if (cpsRes) setCpsOverview(cpsRes);
      if (chRes) setChannelsOverview(chRes);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载发行数据失败');
    } finally {
      setLoading(false);
    }
  }, [gameKey, dateQuery.from, dateQuery.to]);

  const loadGlobalChannelsStatus = useCallback(async () => {
    try {
      const chRes = await fetchJson<WxChannelsOverviewResponse>('/api/publishing/channels/overview');
      if (chRes?.ok) setChannelsOverview(chRes);
    } catch {
      // ignore background status fetch failure
    }
  }, []);

  useEffect(() => {
    void loadGlobalChannelsStatus();
  }, [loadGlobalChannelsStatus]);

  useEffect(() => {
    if (pillar === 'overview' || pillar === 'acquisition' || (pillar === 'content' && contentSubTab === 'posts')) {
      void loadPortfolio();
    }
  }, [pillar, contentSubTab, loadPortfolio]);

  useEffect(() => {
    if (
      pillar === 'single' ||
      pillar === 'acquisition' ||
      pillar === 'creators' ||
      (pillar === 'content' && contentSubTab === 'assets')
    ) {
      void loadAll();
    }
  }, [pillar, contentSubTab, loadAll]);

  const handleNavigatePillar = useCallback(
    (target: PublishingPillarKey, opts?: { subTab?: string; gameKey?: string }) => {
      if (opts?.gameKey) setGameKey(opts.gameKey);
      if (target === 'acquisition' && opts?.subTab === 'cps') {
        setPillar('creators');
        return;
      }
      if (target === 'content' && opts?.subTab === 'assets') {
        setPillar('creatives');
        return;
      }
      if (target === 'acquisition' && opts?.subTab) {
        setAcquisitionSubTab(opts.subTab as AcquisitionSubTab);
      }
      if (target === 'content' && opts?.subTab) {
        setContentSubTab(opts.subTab as 'dispatch' | 'queue' | 'assets' | 'posts');
      }
      setPillar(target);
    },
    [],
  );

  const handleQuickRenewPlatform = useCallback((plat: PublisherPlatform) => {
    setContentSubTab('dispatch');
    setRenewPlatform(plat);
    setPillar('content');
  }, []);

  const handleDrillGame = useCallback((targetGameKey: string, targetTab?: string) => {
    setGameKey(targetGameKey);
    if (targetTab === 'official_studio') {
      setContentSubTab('dispatch');
      setPillar('content');
      return;
    }
    if (targetTab === 'cps_hub' || targetTab === 'matrix_evolution') {
      setSingleTab('cps_matrix');
    } else if (targetTab === 'content_pipe') {
      setSingleTab('content_pipe');
    } else {
      setSingleTab('overview_ledger');
    }
    setPillar('single');
  }, []);

  const handleRunBackfill = async (recomputeAttr: boolean) => {
    setBackfilling(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        error?: string;
        backfill?: { scanned_events: number; backfilled_users: number; skipped_paid_users: number };
      }>('/api/publishing/backfill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: gameKey,
          recompute_attribution: recomputeAttr,
          from: dateQuery.from,
          to: dateQuery.to,
        }),
      });
      if (!res.ok) throw new Error(res.error || '染色失败');
      const bf = res.backfill;
      message.success(
        `已完成扫描：口令码事件 ${bf?.scanned_events ?? 0} 条，新染色 ${bf?.backfilled_users ?? 0} 人（防串账跳过付费用户 ${bf?.skipped_paid_users ?? 0} 人）`,
      );
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '归因扫描失败');
    } finally {
      setBackfilling(false);
    }
  };

  // ── 创意基因库 CRUD ────────────────────────────────────────────────────────
  const handleSaveCreative = async () => {
    const vals = await creativeForm.validateFields();
    setSaving(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/creatives', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...vals, game_key: gameKey }),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('创意基因已登记');
      setCreativeModalOpen(false);
      creativeForm.resetFields();
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleBatchImportCreatives = async () => {
    setSaving(true);
    try {
      const parsed = JSON.parse(creativeJsonText);
      const payload = Array.isArray(parsed)
        ? { game_key: gameKey, creatives: parsed }
        : { game_key: gameKey, ...(parsed as Record<string, unknown>) };
      const res = await fetchJson<{ ok: boolean; upserted?: number; error?: string }>(
        '/api/publishing/creatives',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) throw new Error(res.error || '导入失败');
      message.success(`成功导入 ${res.upserted ?? 0} 条创意基因`);
      setCreativeImportOpen(false);
      setCreativeJsonText('');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'JSON 格式有误或导入失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCreative = async (creativeId: string) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/creatives/${encodeURIComponent(gameKey)}/${encodeURIComponent(creativeId)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(res.error || '删除失败');
      message.success('已删除创意记录');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  // ── 口令码映射 CRUD ────────────────────────────────────────────────────────
  const handleSaveGiftCode = async () => {
    const vals = await codeForm.validateFields();
    setSaving(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/gift-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...vals, game_key: gameKey }),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('口令码映射已保存');
      setCodeModalOpen(false);
      codeForm.resetFields();
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleBatchImportCodes = async () => {
    setSaving(true);
    try {
      const parsed = JSON.parse(codeJsonText);
      const payload = Array.isArray(parsed)
        ? { game_key: gameKey, codes: parsed }
        : { game_key: gameKey, ...(parsed as Record<string, unknown>) };
      const res = await fetchJson<{ ok: boolean; upserted?: number; error?: string }>(
        '/api/publishing/gift-codes',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) throw new Error(res.error || '导入失败');
      message.success(`成功导入 ${res.upserted ?? 0} 条口令码映射`);
      setCodeImportOpen(false);
      setCodeJsonText('');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'JSON 格式有误或导入失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteGiftCode = async (code: string) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/gift-codes/${encodeURIComponent(gameKey)}/${encodeURIComponent(code)}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(res.error || '删除失败');
      message.success('已删除口令码映射');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  // ── 渠道成本总账 CRUD ──────────────────────────────────────────────────────
  const handleSaveCost = async () => {
    const vals = await costForm.validateFields();
    setSaving(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/costs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...vals,
          game_key: gameKey,
          date_key: vals.date ? (vals.date as Dayjs).format('YYYY-MM-DD') : dayjs().format('YYYY-MM-DD'),
        }),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('渠道成本已记账');
      setCostModalOpen(false);
      costForm.resetFields();
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCost = async (id: number) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(`/api/publishing/costs/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(res.error || '删除失败');
      message.success('已删除成本记录');
      await loadAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const creativesById = useMemo(() => {
    const map = new Map<string, PromoCreativeRecord>();
    for (const c of creatives) map.set(c.creative_id, c);
    return map;
  }, [creatives]);

  const previewableCreativeCount = useMemo(
    () => creatives.filter((c) => Boolean(c.preview_url && c.preview_url.trim())).length,
    [creatives],
  );

  // ── 表格列定义 ─────────────────────────────────────────────────────────────
  const channelCols: ColumnsType<PublishingChannelGroupRow> = [
    {
      title: '渠道组',
      key: 'channel_group',
      width: 230,
      render: (_, r) => {
        const meta = CHANNEL_GROUP_META[r.channel_group];
        return (
          <Space direction="vertical" size={0}>
            <Space size={6}>
              <Tag color={meta.color} style={{ margin: 0 }}>
                {r.label}
              </Tag>
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.channel_group}
              </Text>
            </Space>
            <Text type="secondary" style={{ fontSize: 11 }}>
              {meta.description}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '新增用户',
      dataIndex: 'new_users',
      align: 'right',
      width: 100,
      render: (v: number) => <Text strong>{v.toLocaleString()}</Text>,
    },
    {
      title: '渠道成本',
      dataIndex: 'cost_cny',
      align: 'right',
      width: 110,
      render: (v: number) => fmtCny(v),
    },
    {
      title: 'CPI',
      dataIndex: 'cpi_cny',
      align: 'right',
      width: 90,
      render: (v: number | null) => fmtCny(v),
    },
    {
      title: 'D1 留存',
      dataIndex: 'd1_retention_rate',
      align: 'right',
      width: 95,
      render: (v: number | null) => (
        <Text strong style={{ color: v !== null && v >= 0.22 ? '#059669' : undefined }}>
          {fmtPct(v)}
        </Text>
      ),
    },
    {
      title: '人均广告',
      dataIndex: 'avg_ad_show_per_user',
      align: 'right',
      width: 95,
      render: (v: number | null) => (v !== null ? v.toFixed(2) : '—'),
    },
    {
      title: '估算 LTV',
      dataIndex: 'avg_ltv_estimated_cny',
      align: 'right',
      width: 100,
      render: (v: number | null) => fmtCny(v),
    },
    {
      title: '现金 ROAS',
      dataIndex: 'estimated_roas',
      align: 'right',
      width: 105,
      render: (v: number | null) => (
        <Text strong style={{ color: v !== null ? (v >= 1 ? '#059669' : '#d97706') : undefined }}>
          {fmtPct(v)}
        </Text>
      ),
    },
    {
      title: '含 180 天激励 ROAS',
      dataIndex: 'estimated_roas_with_incentive',
      align: 'right',
      width: 145,
      render: (v: number | null) => fmtPct(v),
    },
  ];

  const creativeCols: ColumnsType<PublishingCreativeRankRow> = [
    {
      title: 'Creative ID / 标题',
      key: 'creative_id',
      width: 260,
      render: (_, r) => {
        const previewUrl = creativesById.get(r.creative_id)?.preview_url;
        return (
          <Space direction="vertical" size={0}>
            <Space size={6} wrap>
              <Text strong>{r.title}</Text>
              {previewUrl && (
                <a href={previewUrl} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                  <PlayCircleOutlined /> 播放直链
                </a>
              )}
            </Space>
            <Text code style={{ fontSize: 11 }}>
              {r.creative_id}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '渠道 & 形式',
      key: 'meta',
      width: 170,
      render: (_, r) => (
        <Space size={4} wrap>
          <Tag color={CHANNEL_GROUP_META[r.channel_group]?.color}>
            {CHANNEL_GROUP_META[r.channel_group]?.shortLabel || r.channel_group}
          </Tag>
          <Tag>{r.format}</Tag>
        </Space>
      ),
    },
    {
      title: '钩子基因',
      key: 'hook',
      width: 160,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text>{r.hook_type || 'untagged'}</Text>
          {r.visual_style && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              {r.visual_style}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 90,
      render: (s: string) => {
        const m = STATUS_META[s] || STATUS_META.fresh;
        return <Tag color={m.color}>{m.label}</Tag>;
      },
    },
    { title: '新增用户', dataIndex: 'new_users', align: 'right', width: 95 },
    { title: 'D1 留存', dataIndex: 'd1_retention_rate', align: 'right', width: 90, render: fmtPct },
    { title: '估算 LTV', dataIndex: 'avg_ltv_estimated_cny', align: 'right', width: 95, render: fmtCny },
    { title: '渠道成本', dataIndex: 'cost_cny', align: 'right', width: 95, render: fmtCny },
    { title: 'ROAS', dataIndex: 'estimated_roas', align: 'right', width: 85, render: fmtPct },
    {
      title: '操作',
      key: 'act',
      width: 72,
      render: (_, r) => (
        <Popconfirm title={`删除创意 ${r.creative_id}？`} onConfirm={() => void handleDeleteCreative(r.creative_id)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  const backfillCols: ColumnsType<PublishingCodeBackfillRow> = [
    {
      title: '口令码',
      dataIndex: 'gift_code',
      width: 140,
      render: (v: string) => <Text code strong>{v}</Text>,
    },
    {
      title: '归属渠道',
      key: 'channel',
      width: 210,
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
      width: 210,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text>{r.creator_id || r.campaign_id || '—'}</Text>
          {r.creative_id && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              creative: {r.creative_id}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '7 天染色新增',
      dataIndex: 'backfilled_users',
      align: 'right',
      width: 115,
      render: (v: number) => <Text strong>{v.toLocaleString()}</Text>,
    },
    { title: '合作费用', dataIndex: 'cost_cny', align: 'right', width: 100, render: fmtCny },
    { title: '染色 CPI', dataIndex: 'cpi_cny', align: 'right', width: 95, render: fmtCny },
    { title: 'D1 留存', dataIndex: 'd1_retention_rate', align: 'right', width: 90, render: fmtPct },
    { title: '估算 LTV', dataIndex: 'avg_ltv_estimated_cny', align: 'right', width: 95, render: fmtCny },
    {
      title: '操作',
      key: 'act',
      width: 72,
      render: (_, r) => (
        <Popconfirm title={`删除口令码 ${r.gift_code}？`} onConfirm={() => void handleDeleteGiftCode(r.gift_code)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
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
      render: (t: string) => COST_TYPE_OPTIONS.find((o) => o.value === t)?.label || t,
    },
    {
      title: '关联活动 / 创意',
      key: 'rel',
      width: 180,
      render: (_, r) => (
        <Text type="secondary" style={{ fontSize: 12 }}>
          {[r.campaign_id, r.creative_id].filter(Boolean).join(' · ') || '—'}
        </Text>
      ),
    },
    {
      title: '金额 (¥)',
      dataIndex: 'cost_cny',
      align: 'right',
      width: 110,
      render: (v: number) => <Text strong>{fmtCny(v)}</Text>,
    },
    { title: '备注', dataIndex: 'note', ellipsis: true },
    {
      title: '操作',
      key: 'act',
      width: 70,
      render: (_, r) => (
        <Popconfirm title="删除该成本记录？" onConfirm={() => void handleDeleteCost(r.id)}>
          <Button size="small" type="text" danger icon={<DeleteOutlined />} />
        </Popconfirm>
      ),
    },
  ];

  const ocpx = digest?.ocpx_gate;
  const windowDays = Math.max(1, dayjs(dateQuery.to).diff(dayjs(dateQuery.from), 'day') + 1);
  const currentGameDisplayName = ALL_GAMES.find((g) => g.gameKey === gameKey)?.displayName || gameKey;

  const recentPostCols: ColumnsType<PublishingRecentPostRow> = [
    {
      title: '渠道与账号',
      key: 'plat',
      width: 155,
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
      title: '已发作品',
      dataIndex: 'title',
      ellipsis: true,
      render: (t: string, r) => (
        <div>
          <Text strong style={{ fontSize: 12 }}>
            {t || r.feed_id}
          </Text>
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
            onClick={() => handleDrillGame(r.inferred_game_key)}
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
      width: 170,
      align: 'right',
      render: (_, r) =>
        r.inferred_game_key ? (
          <Text style={{ fontSize: 12 }}>
            搜一搜 <b style={{ color: '#10b981' }}>{r.game_wx_search_48h}</b> / 总 <b>{r.game_new_48h}</b> 人
          </Text>
        ) : (
          <Text type="secondary">—</Text>
        ),
    },
  ];

  const showDateFilter =
    pillar === 'overview' || pillar === 'creatives' || pillar === 'acquisition' || pillar === 'single';

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部清爽 4 栏发行导航（总览 → 渠道与买量 → 内容管线 → 决策与体检） */}
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col>
            <Space size={12} wrap>
              {pillar === 'single' ? (
                <>
                  <Button icon={<ArrowLeftOutlined />} onClick={() => setPillar('overview')}>
                    返回发行总览
                  </Button>
                  <Select
                    value={gameKey}
                    onChange={setGameKey}
                    style={{ width: 220 }}
                    showSearch
                    optionFilterProp="label"
                    options={ALL_GAMES.map((g) => ({
                      value: g.gameKey,
                      label: `${g.displayName} (${g.gameKey})`,
                    }))}
                    optionRender={(opt) => {
                      const gk = String(opt.value);
                      const g = ALL_GAMES.find((item) => item.gameKey === gk);
                      return (
                        <Space size={8}>
                          <GameIcon gameKey={gk} name={g?.displayName || gk} className="pub-game-icon" />
                          <span>{g?.displayName || gk}</span>
                          <Text type="secondary" style={{ fontSize: 11 }}>
                            {gk}
                          </Text>
                        </Space>
                      );
                    }}
                  />
                </>
              ) : (
                <>
                  <Title level={4} style={{ margin: 0 }}>
                    发行中心
                  </Title>
                  <Segmented
                    value={pillar}
                    onChange={(val) => setPillar(val as PublishingPillarKey)}
                    options={[
                      { label: '📊 发行指挥舱', value: 'overview' },
                      { label: '🧱 素材母库', value: 'creatives' },
                      { label: '🎬 官号分发', value: 'content' },
                      { label: '🤝 达人/CPS', value: 'creators' },
                      { label: '🎯 AI 投放', value: 'acquisition' },
                      { label: '🧭 AI 晨报', value: 'strategy' },
                    ]}
                  />
                </>
              )}

              {showDateFilter && (
                <>
                  <Segmented
                    value={customRange ? 'custom' : datePreset}
                    onChange={(val) => {
                      if (typeof val === 'string' && val !== 'custom') {
                        setCustomRange(null);
                        setDatePreset(val as DatePresetKey);
                      }
                    }}
                    options={[
                      { label: '今天', value: 'today' },
                      { label: '近 48h', value: '48h' },
                      { label: '近 7 天', value: '7d' },
                      { label: '近 14 天', value: '14d' },
                      { label: '近 30 天', value: '30d' },
                    ]}
                  />
                  <RangePicker
                    size="small"
                    value={customRange}
                    onChange={(vals) => {
                      if (vals && vals[0] && vals[1]) setCustomRange([vals[0], vals[1]]);
                      else setCustomRange(null);
                    }}
                    allowClear
                  />
                </>
              )}
            </Space>
          </Col>
          <Col>
            <Space wrap>
              {pillar === 'single' && (
                <>
                  <Button
                    type="primary"
                    ghost
                    size="small"
                    icon={<ExportOutlined />}
                    href={`https://726f-rosa-env-d7grf78r5dbd37323-1414200063.tcb.qcloud.la/publishing/review/${encodeURIComponent(gameKey)}/index.html`}
                    target="_blank"
                  >
                    高清素材审阅大厅
                  </Button>
                  <Tooltip title="基于最新埋点重新执行四轨归因与 7 天口令码防串账反向染色">
                    <Button
                      size="small"
                      icon={<SyncOutlined spin={backfilling} />}
                      loading={backfilling}
                      onClick={() => void handleRunBackfill(true)}
                    >
                      重算归因 & 染色
                    </Button>
                  </Tooltip>
                </>
              )}
              {showDateFilter && (
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={pillar === 'overview' ? portfolioLoading : loading}
                  onClick={() => {
                    void loadPortfolio();
                    if (pillar !== 'overview') void loadAll();
                  }}
                >
                  刷新
                </Button>
              )}
            </Space>
          </Col>
        </Row>

        {/* 全局实时发行状态雷达条（跨 5 大板块常驻：一眼看执行器、5 平台剩余有效期与临期/失效一键续期） */}
        {channelsOverview && (
          <div
            style={{
              marginTop: 10,
              paddingTop: 10,
              borderTop: '1px solid rgba(148, 163, 184, 0.16)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Space wrap size={6}>
              <Tag color={channelsOverview.runner_online ? 'success' : 'error'} style={{ margin: 0 }}>
                {channelsOverview.runner_online ? '● 本机执行器在线' : '● 本机执行器离线'}
              </Tag>
              {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                const meta = PUBLISHER_PLATFORM_META[plat];
                const acc = channelsOverview.accounts.find((a) => a.platform === plat);
                const health =
                  acc?.session_health ||
                  evaluateChannelSessionHealth({
                    platform: plat,
                    session_alive: Boolean(acc?.session_alive),
                    cookie_ttl_summary: acc?.cookie_ttl_summary,
                    last_login_at: acc?.last_login_at,
                    last_synced_at: acc?.last_synced_at,
                    last_error: acc?.last_error,
                    next_scheduled_job_at: acc?.next_scheduled_job_at,
                    queued_jobs_count: acc?.queued_jobs_count,
                  });
                const tagColor =
                  health.status === 'healthy'
                    ? 'success'
                    : health.status === 'expiring_soon'
                      ? 'warning'
                      : health.status === 'expired'
                        ? 'error'
                        : 'default';
                const label =
                  health.status === 'expired'
                    ? `${meta.shortLabel} 已失效 · 点此续期`
                    : health.status === 'expiring_soon'
                      ? `${meta.shortLabel} ${health.countdown_text} · 提前续期`
                      : `${meta.shortLabel} ${health.countdown_text}`;
                return (
                  <Tooltip
                    key={plat}
                    title={`${health.renew_advice}（点击直达扫码续期）`}
                  >
                    <Tag
                      color={tagColor}
                      style={{ margin: 0, cursor: 'pointer', fontSize: 11 }}
                      onClick={() => handleQuickRenewPlatform(plat)}
                    >
                      {health.status === 'expired' ? '⚠️ ' : health.status === 'expiring_soon' ? '⏳ ' : ''}
                      {label}
                    </Tag>
                  </Tooltip>
                );
              })}
            </Space>
            <Space wrap size={8}>
              {(() => {
                const pendingCnt = channelsOverview.jobs.filter(
                  (j) => j.action === 'publish_video' && j.status === 'pending_review',
                ).length;
                const queuedCnt = channelsOverview.jobs.filter(
                  (j) => j.action === 'publish_video' && (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_scan'),
                ).length;
                const failedCnt = channelsOverview.jobs.filter(
                  (j) => j.action === 'publish_video' && j.status === 'failed',
                ).length;
                return (
                  <Tag
                    color={failedCnt > 0 ? 'error' : 'processing'}
                    style={{ margin: 0, cursor: 'pointer', fontSize: 11 }}
                    onClick={() => {
                      setContentSubTab('queue');
                      setPillar('content');
                    }}
                  >
                    📋 发布队列：排期中 {queuedCnt}{failedCnt > 0 ? ` · 失败 ${failedCnt}` : ''} · 待审 {pendingCnt}
                  </Tag>
                );
              })()}
              <Button
                size="small"
                type="link"
                icon={<ExportOutlined />}
                href="https://www.luckygua.cn/game-analysis/creator-kit"
                target="_blank"
                style={{ padding: 0, height: 'auto', fontSize: 12 }}
              >
                公开达人总站
              </Button>
            </Space>
          </div>
        )}
      </Card>

      {/* 支柱 1：发行指挥舱（5 秒看懂全局、曝光-归因脉冲、6 基因赛马、15 游变现-曝光优先级） */}
      {pillar === 'overview' && (
        <PublishingPortfolioPanel
          portfolio={portfolio}
          brief={autopilotBrief}
          loading={portfolioLoading}
          onDrillGame={handleDrillGame}
          onNavigatePillar={handleNavigatePillar}
        />
      )}

      {/* 支柱 2：🧱 统一素材资产母库（底层唯一事实源 SSOT：驱动官号 × 达人领料站 × AI 投放演化） */}
      {pillar === 'creatives' && (
        <CreativeAssetHubPanel
          windowDays={windowDays}
          selectedGameKey={gameKey}
          onRefreshParent={() => {
            void loadPortfolio();
            void loadAll();
            void loadGlobalChannelsStatus();
          }}
          onNavigatePillar={handleNavigatePillar}
        />
      )}

      {/* 支柱 3：达人与 CPS 放量（一级主航道：高佣调价雷达 + 商务直联配置 + 公开总站 + 双平台实结 + 实名建联 CRM） */}
      {pillar === 'creators' && (
        <PublishingCpsPanel
          cps={cpsOverview}
          loading={loading}
          selectedGameKey={gameKey}
          onSelectGame={setGameKey}
        />
      )}

      {/* 支柱 2：原生 AI 投放中心（AI 建单/48h盯盘/素材晋升/oCPX回传/账户护栏 + 平滑衔接旧渠道总账） */}
      {pillar === 'acquisition' && (
        <PublishingUaAdCenterPanel
          windowDays={windowDays}
          selectedGameKey={gameKey}
          portfolio={portfolio}
          brief={autopilotBrief}
          onRefreshParent={() => {
            void loadPortfolio();
            void loadAll();
          }}
          legacyAcquisitionNode={
            <PublishingAcquisitionPanel
              activeSubTab={acquisitionSubTab}
              onChangeSubTab={setAcquisitionSubTab}
              gameKey={gameKey}
              onSelectGame={setGameKey}
              windowDays={windowDays}
              portfolio={portfolio}
              brief={autopilotBrief}
              digest={digest}
              cpsOverview={cpsOverview}
              costs={costs}
              giftCodes={giftCodes}
              loading={loading || portfolioLoading}
              backfilling={backfilling}
              onRunBackfill={(recompute) => void handleRunBackfill(recompute)}
              onOpenCostModal={() => {
                costForm.setFieldsValue({
                  date: dayjs(),
                  channel_group: 'creator_content',
                  cost_type: 'kol_fee',
                  cost_cny: 0,
                });
                setCostModalOpen(true);
              }}
              onDeleteCost={(id) => void handleDeleteCost(id)}
              onOpenCodeModal={() => {
                codeForm.setFieldsValue({
                  channel_group: 'creator_content',
                  provider: 'xiaohongshu',
                  channel: 'xhs_koc',
                  cost_cny: 0,
                });
                setCodeModalOpen(true);
              }}
              onOpenCodeImport={() => setCodeImportOpen(true)}
              onDeleteGiftCode={(code) => void handleDeleteGiftCode(code)}
              onDrillGame={handleDrillGame}
              onNavigatePillar={handleNavigatePillar}
            />
          }
        />
      )}

      {/* 支柱 3：内容管线（统一的内容资产 → 多渠道传播 → 数据复盘 → 买量与达人复用） */}
      {pillar === 'content' && (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Card size="small">
            <Row justify="space-between" align="middle" gutter={[12, 8]}>
              <Col>
                <Segmented
                  value={contentSubTab}
                  onChange={(v) => setContentSubTab(v as 'dispatch' | 'queue' | 'assets' | 'posts')}
                  options={[
                    { label: '🎬 内容传播工作台', value: 'dispatch' },
                    {
                      label: `📋 发布队列 (${
                        (channelsOverview?.jobs || []).filter(
                          (j) =>
                            j.action === 'publish_video' &&
                            ['queued', 'running', 'awaiting_scan', 'failed'].includes(j.status),
                        ).length
                      })`,
                      value: 'queue',
                    },
                    { label: `🧬 素材审阅与创意基因 (${creatives.length})`, value: 'assets' },
                    {
                      label: `📺 作品播放 ↔ 搜一搜对照 (${portfolio?.realtime_pulse?.recent_posts_48h?.length ?? 0})`,
                      value: 'posts',
                    },
                  ]}
                />
              </Col>
              <Col>
                <Space size={8}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    本页为「素材母库」的上层官号分发轨
                  </Text>
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0, fontSize: 12 }}
                    onClick={() => setPillar('creatives')}
                  >
                    进入 🧱 统一素材母库 →
                  </Button>
                </Space>
              </Col>
            </Row>
          </Card>

          {contentSubTab === 'dispatch' && (
            <PublishingChannelsAutoPanel
              gameKey={gameKey}
              onSelectGame={setGameKey}
              onContentChanged={async () => {
                await Promise.all([loadAll(), loadGlobalChannelsStatus()]);
              }}
              initialRenewPlatform={renewPlatform}
              onHandledRenewPlatform={() => setRenewPlatform(null)}
              onOpenQueue={() => setContentSubTab('queue')}
            />
          )}

          {contentSubTab === 'queue' && (
            <PublishingQueuePanel
              onRenewPlatform={handleQuickRenewPlatform}
              onQueueChanged={() => {
                void loadGlobalChannelsStatus();
              }}
            />
          )}

          {contentSubTab === 'assets' && (
            <Space direction="vertical" size={16} style={{ width: '100%' }}>
              <Card
                size="small"
                title={`🎬 ${currentGameDisplayName} · 高清素材审阅台 (${previewableCreativeCount} 条可预览)`}
                extra={
                  <Space wrap>
                    <Select
                      size="small"
                      value={gameKey}
                      onChange={setGameKey}
                      style={{ width: 168 }}
                      showSearch
                      optionFilterProp="label"
                      options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                    />
                    <Button
                      size="small"
                      icon={<ExportOutlined />}
                      href={`https://726f-rosa-env-d7grf78r5dbd37323-1414200063.tcb.qcloud.la/publishing/review/${encodeURIComponent(gameKey)}/index.html`}
                      target="_blank"
                    >
                      审阅大厅
                    </Button>
                  </Space>
                }
              >
                <PublishingCreativeReviewPanel gameKey={gameKey} creatives={creatives} onUpdated={loadAll} />
              </Card>

              <Card
                size="small"
                title={`🧬 ${currentGameDisplayName} · 创意基因与买量表现库 (${creatives.length})`}
                extra={
                  <Space wrap>
                    <Button size="small" icon={<CloudUploadOutlined />} onClick={() => setCreativeImportOpen(true)}>
                      批量导入 JSON
                    </Button>
                    <Button
                      size="small"
                      type="primary"
                      icon={<PlusOutlined />}
                      onClick={() => {
                        creativeForm.setFieldsValue({
                          channel_group: 'paid_ua',
                          format: 'video_9x16',
                          status: 'fresh',
                        });
                        setCreativeModalOpen(true);
                      }}
                    >
                      登记创意基因
                    </Button>
                  </Space>
                }
              >
                <Text type="secondary" style={{ display: 'block', marginBottom: 10, fontSize: 12 }}>
                  同一支素材的 <code>creative_id</code> 同时对齐自然传播与付费买量（<code>utm_content</code>），跑赢的基因可直接标记为「赢家基因」用于买量放量。
                </Text>
                <Table
                  rowKey="creative_id"
                  columns={creativeCols}
                  dataSource={digest?.creative_rankings || []}
                  loading={loading}
                  pagination={{ pageSize: 12, hideOnSinglePage: true }}
                  size="small"
                  scroll={{ x: 1020 }}
                />
              </Card>
            </Space>
          )}

          {contentSubTab === 'posts' && (
            <Card
              size="small"
              title="近期各渠道已发作品播放 ↔ 同期微信主动搜一搜新增对照"
              extra={
                <Button size="small" icon={<ReloadOutlined />} loading={portfolioLoading} onClick={() => void loadPortfolio()}>
                  刷新回流
                </Button>
              }
            >
              <Table
                rowKey={(r) => `${r.platform}_${r.feed_id || r.title}`}
                size="small"
                columns={recentPostCols}
                dataSource={portfolio?.realtime_pulse?.recent_posts_48h || []}
                loading={portfolioLoading}
                pagination={{ pageSize: 12, hideOnSinglePage: true }}
                scroll={{ x: 840 }}
              />
            </Card>
          )}
        </Space>
      )}

      {/* 支柱 4：决策与体检（每日 09:00 AI 晨报拍板 + 15 游发行就绪度体检；oCPX 买量评估已移至「渠道与买量」） */}
      {pillar === 'strategy' && (
        <PublishingAutopilotAndAuditPanel onDrillGame={handleDrillGame} hideOcpxSection />
      )}

      {/* 上下文单游深挖视图（点击任意游戏行进入，仅 3 个清晰标签，零嵌套套娃） */}
      {pillar === 'single' && (
        <>
          <PublishingExecutiveHero
            gameName={currentGameDisplayName}
            digest={digest}
            cps={cpsOverview}
            channels={channelsOverview}
            loading={loading}
            dateRangeLabel={`${dateQuery.from} ~ ${dateQuery.to}`}
            onJumpTab={(tabKey) => {
              if (tabKey === 'official_studio') setSingleTab('content_pipe');
              else if (tabKey === 'cps_hub' || tabKey === 'matrix_evolution') setSingleTab('cps_matrix');
              else setSingleTab('overview_ledger');
            }}
          />

          {digest?.meta.data_source === 'analytics_fallback' && (
            <Alert
              type="info"
              showIcon
              message="当前游戏暂无 user_attribution 历史归因记录，已自动按 analytics_user_daily 展示新增大盘"
              description="点击右上角「重算归因 & 染色」即可按四轨协议完成渠道归因拆解。"
            />
          )}

          <Card>
            <Tabs
              activeKey={singleTab}
              onChange={(k) => setSingleTab(k as typeof singleTab)}
              items={[
                {
                  key: 'overview_ledger',
                  label: '🎯 渠道来源与买量回本账',
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card size="small" title="七大渠道来源与回本质量">
                        <Table
                          rowKey="channel_group"
                          columns={channelCols}
                          dataSource={digest?.channel_groups || []}
                          loading={loading}
                          pagination={false}
                          size="small"
                          scroll={{ x: 1000 }}
                        />
                      </Card>

                      <Card
                        size="small"
                        title={
                          <Space wrap>
                            <SafetyCertificateOutlined />
                            <span>广点通 oCPX 转化回传门禁（近 {ocpx?.window_days ?? 7} 天）</span>
                            <Tag color={ocpx?.ready_for_live ? 'success' : 'error'}>
                              {ocpx?.ready_for_live ? '三绿达标 · 可小额测投' : '未达标 · 锁定零买量'}
                            </Tag>
                          </Space>
                        }
                      >
                        <Row gutter={[12, 12]}>
                          {(ocpx?.checks || []).map((ck: OcpxGateCheckItem) => (
                            <Col xs={24} md={8} key={ck.key}>
                              <Card
                                size="small"
                                style={{
                                  borderColor: ck.passed ? 'rgba(52, 211, 153, 0.45)' : 'rgba(248, 113, 113, 0.45)',
                                  background: ck.passed ? 'rgba(16, 185, 129, 0.10)' : 'rgba(239, 68, 68, 0.10)',
                                }}
                              >
                                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                  <Space>
                                    {ck.passed ? (
                                      <CheckCircleFilled style={{ color: '#16a34a' }} />
                                    ) : (
                                      <CloseCircleFilled style={{ color: '#dc2626' }} />
                                    )}
                                    <Text strong>{ck.label}</Text>
                                  </Space>
                                  <Space>
                                    <Text strong style={{ fontSize: 18 }}>
                                      {fmtPct(ck.actual_value)}
                                    </Text>
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                      门槛 {ck.threshold_label}
                                    </Text>
                                  </Space>
                                  <Text type="secondary" style={{ fontSize: 12 }}>
                                    {ck.detail}
                                  </Text>
                                </Space>
                              </Card>
                            </Col>
                          ))}
                        </Row>
                      </Card>

                      <Row gutter={[12, 12]}>
                        <Col xs={24} xl={12}>
                          <Card
                            size="small"
                            title={`🎁 口令码染色 (${giftCodes.length})`}
                            extra={
                              <Space size={6}>
                                <Button
                                  size="small"
                                  icon={<SyncOutlined spin={backfilling} />}
                                  loading={backfilling}
                                  onClick={() => void handleRunBackfill(false)}
                                >
                                  扫描染色
                                </Button>
                                <Button
                                  size="small"
                                  type="primary"
                                  icon={<PlusOutlined />}
                                  onClick={() => {
                                    codeForm.setFieldsValue({
                                      channel_group: 'creator_content',
                                      provider: 'xiaohongshu',
                                      channel: 'xhs_koc',
                                      cost_cny: 0,
                                    });
                                    setCodeModalOpen(true);
                                  }}
                                >
                                  登记
                                </Button>
                              </Space>
                            }
                          >
                            <Table
                              rowKey="gift_code"
                              columns={backfillCols}
                              dataSource={digest?.code_backfills || []}
                              loading={loading}
                              pagination={{ pageSize: 8, hideOnSinglePage: true }}
                              size="small"
                              scroll={{ x: 760 }}
                            />
                          </Card>
                        </Col>
                        <Col xs={24} xl={12}>
                          <Card
                            size="small"
                            title={`💰 渠道成本台账 (${costs.length})`}
                            extra={
                              <Button
                                size="small"
                                type="primary"
                                icon={<PlusOutlined />}
                                onClick={() => {
                                  costForm.setFieldsValue({
                                    date: dayjs(),
                                    channel_group: 'creator_content',
                                    cost_type: 'kol_fee',
                                    cost_cny: 0,
                                  });
                                  setCostModalOpen(true);
                                }}
                              >
                                记一笔
                              </Button>
                            }
                          >
                            <Table
                              rowKey="id"
                              columns={costCols}
                              dataSource={costs}
                              loading={loading}
                              pagination={{ pageSize: 8, hideOnSinglePage: true }}
                              size="small"
                              scroll={{ x: 760 }}
                            />
                          </Card>
                        </Col>
                      </Row>
                    </Space>
                  ),
                },
                {
                  key: 'content_pipe',
                  label: `🎬 内容管线与素材 (${previewableCreativeCount})`,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <PublishingChannelsAutoPanel
                        gameKey={gameKey}
                        onSelectGame={setGameKey}
                        onContentChanged={loadAll}
                        onOpenQueue={() => {
                          setContentSubTab('queue');
                          setPillar('content');
                        }}
                      />
                      <Card size="small" title={`高清素材审阅 (${previewableCreativeCount})`}>
                        <PublishingCreativeReviewPanel gameKey={gameKey} creatives={creatives} onUpdated={loadAll} />
                      </Card>
                    </Space>
                  ),
                },
                {
                  key: 'cps_matrix',
                  label: `🤝 达人 CPS · 矩阵 · 决策卡`,
                  children: (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <PublishingCpsPanel
                        cps={cpsOverview}
                        loading={loading}
                        selectedGameKey={gameKey}
                        onSelectGame={(gk) => setGameKey(gk)}
                      />
                      <StudioMatrixConsolePanel targetGameKey={gameKey} days={windowDays} />
                      <PublishingDecisionCardsPanel gameKey={gameKey} />
                    </Space>
                  ),
                },
              ]}
            />
          </Card>
        </>
      )}

      {/* Modal 1: 登记单条创意基因 */}
      <Modal
        title="登记创意基因（promo_creatives）"
        open={creativeModalOpen}
        confirmLoading={saving}
        onCancel={() => setCreativeModalOpen(false)}
        onOk={() => void handleSaveCreative()}
      >
        <Form form={creativeForm} layout="vertical">
          <Form.Item name="creative_id" label="Creative ID（须对齐 utm_content）" rules={[{ required: true }]}>
            <Input placeholder="例如：bh_202612_h1_v1" />
          </Form.Item>
          <Form.Item name="title" label="创意标题">
            <Input placeholder="例如：前3秒失败反转+大招清屏" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="channel_group" label="主投放渠道组">
                <Select options={CHANNEL_GROUP_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="format" label="素材形式">
                <Select options={FORMAT_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="hook_type" label="前 3 秒钩子类型">
                <Input placeholder="例如：fail_reversal / boss_wipe / asmr" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="visual_style" label="画面风格">
                <Input placeholder="例如：实机竖屏 / 对比双屏 / 真人口播" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="core_mechanic_tag" label="对应游戏核心机制">
                <Input placeholder="例如：合成升阶 / 技能连击" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="status" label="状态">
                <Select
                  options={Object.entries(STATUS_META).map(([value, m]) => ({ value, label: m.label }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="preview_url" label="在线预览直链（HTTPS MP4/JPG，可选）">
            <Input placeholder="https://...tcb.qcloud.la/publishing/review/.../video.mp4" />
          </Form.Item>
          <Form.Item name="asset_source_path" label="本地/CDN 素材路径（可选）">
            <Input placeholder="例如：promo_output/ua_videos/bh_h1_v1.mp4" />
          </Form.Item>
          <Form.Item name="script_summary" label="脚本摘要 / CTA（可选）">
            <Input.TextArea rows={2} placeholder="记录关键钩子台词或镜头结构" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal 2: 批量导入 creative_registry.json */}
      <Modal
        title="批量导入 creative_registry.json"
        open={creativeImportOpen}
        confirmLoading={saving}
        onCancel={() => setCreativeImportOpen(false)}
        onOk={() => void handleBatchImportCreatives()}
        width={640}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Text type="secondary">
            直接粘贴 <code>batch_remix_ua_videos.py</code> 产出的 JSON 数组或含 <code>creatives</code> 字段的对象，未写{' '}
            <code>game_key</code> 时自动归属当前游戏 <code>{gameKey}</code>。
          </Text>
          <Input.TextArea
            rows={10}
            value={creativeJsonText}
            onChange={(e) => setCreativeJsonText(e.target.value)}
            placeholder='[{"creative_id":"cr_01","title":"失败反转","hook_type":"fail_reversal","format":"video_9x16"}]'
          />
        </Space>
      </Modal>

      {/* Modal 3: 登记口令码 */}
      <Modal
        title="登记域外口令码反向归因映射"
        open={codeModalOpen}
        confirmLoading={saving}
        onCancel={() => setCodeModalOpen(false)}
        onOk={() => void handleSaveGiftCode()}
      >
        <Form form={codeForm} layout="vertical">
          <Form.Item
            name="gift_code"
            label="口令码（4-32 位大写字母/数字/_/-）"
            rules={[{ required: true, message: '请输入口令码，如 XHS01' }]}
          >
            <Input placeholder="例如：XHS01 / BILI_UP03 / WXC_L01" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="channel_group" label="归属渠道组">
                <Select options={CHANNEL_GROUP_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="channel" label="细分渠道">
                <Input placeholder="例如：xhs_koc / bilibili_up / wx_channels_live" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="creator_id" label="达人 / UP 主 ID">
                <Input placeholder="例如：kol_wang01" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="campaign_id" label="活动批次">
                <Input placeholder="例如：202612_xhs_batch1" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="creative_id" label="关联 Creative ID（可选）">
                <Input placeholder="对齐 promo_creatives" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="cost_cny" label="合作成本 (¥)">
                <InputNumber min={0} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="note" label="备注">
            <Input placeholder="达人昵称或排期说明" />
          </Form.Item>
        </Form>
      </Modal>

      {/* Modal 4: 批量导入 gift_code_attribution_map.json */}
      <Modal
        title="批量导入 gift_code_attribution_map.json"
        open={codeImportOpen}
        confirmLoading={saving}
        onCancel={() => setCodeImportOpen(false)}
        onOk={() => void handleBatchImportCodes()}
        width={640}
      >
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Text type="secondary">
            直接粘贴 <code>gen_creator_brief_pack.py</code> 产出的 JSON 数组或含 <code>codes</code> 字段的对象。
          </Text>
          <Input.TextArea
            rows={10}
            value={codeJsonText}
            onChange={(e) => setCodeJsonText(e.target.value)}
            placeholder='[{"code":"XHS01","channel_group":"creator_content","channel":"xhs_koc","creator_id":"koc_01","cost_cny":200}]'
          />
        </Space>
      </Modal>

      {/* Modal 5: 记一笔渠道成本 */}
      <Modal
        title="登记渠道成本总账"
        open={costModalOpen}
        confirmLoading={saving}
        onCancel={() => setCostModalOpen(false)}
        onOk={() => void handleSaveCost()}
      >
        <Form form={costForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="date" label="发生日期" rules={[{ required: true }]}>
                <DatePicker style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="cost_cny" label="金额 (¥)" rules={[{ required: true }]}>
                <InputNumber min={0} precision={2} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="channel_group" label="渠道组" rules={[{ required: true }]}>
                <Select options={CHANNEL_GROUP_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="cost_type" label="费用类型" rules={[{ required: true }]}>
                <Select options={COST_TYPE_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="channel" label="细分渠道 / 合作方">
            <Input placeholder="例如：wx_channels_boost / kol_01 / cps_partner_a" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="campaign_id" label="活动批次（可选）">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_id" label="关联 Creative ID（可选）">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="note" label="备注">
            <Input placeholder="结算单号或用途说明" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
