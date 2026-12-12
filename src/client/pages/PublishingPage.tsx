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
import {
  CHANNEL_GROUP_META,
  CHANNEL_GROUP_ORDER,
  type ChannelCostRecord,
  type ChannelGroup,
  type GiftCodeAttributionRecord,
  type OcpxGateCheckItem,
  type PromoCreativeRecord,
  type PublishingChannelGroupRow,
  type PublishingCodeBackfillRow,
  type PublishingCreativeRankRow,
  type PublishingDigestResponse,
  type PublishingPortfolioResponse,
  type WxChannelsOverviewResponse,
  type WxCpsOverviewResponse,
} from '../../shared/publishing';
import { GameIcon } from '../components/GameIcon';
import { PublishingChannelsAutoPanel } from '../components/PublishingChannelsAutoPanel';
import { PublishingCpsPanel } from '../components/PublishingCpsPanel';
import { PublishingCreativeReviewPanel } from '../components/PublishingCreativeReviewPanel';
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
  const [viewMode, setViewMode] = useState<'portfolio' | 'autopilot' | 'auto_publish' | 'single'>('portfolio');
  const [gameKey, setGameKey] = useState<string>(() => {
    const preferred = ALL_GAMES.find((g) => g.gameKey === 'biehuang') || ALL_GAMES[0];
    return preferred?.gameKey || 'biehuang';
  });
  const [datePreset, setDatePreset] = useState<DatePresetKey>('48h');
  const [customRange, setCustomRange] = useState<[Dayjs, Dayjs] | null>(null);
  const [loading, setLoading] = useState(false);
  const [portfolioLoading, setPortfolioLoading] = useState(false);
  const [backfilling, setBackfilling] = useState(false);

  const [activeTab, setActiveTab] = useState<string>('cps_hub');
  const [officialSubTab, setOfficialSubTab] = useState<'auto' | 'review'>('auto');
  const [trafficSubTab, setTrafficSubTab] = useState<'channels' | 'codes' | 'costs'>('channels');
  const [matrixSubTab, setMatrixSubTab] = useState<'matrix' | 'creatives' | 'cards'>('matrix');

  const [portfolio, setPortfolio] = useState<PublishingPortfolioResponse | null>(null);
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
      const res = await fetchJson<PublishingPortfolioResponse>(
        `/api/publishing/portfolio?from=${dateQuery.from}&to=${dateQuery.to}`,
      );
      setPortfolio(res);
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

  useEffect(() => {
    if (viewMode === 'portfolio') {
      void loadPortfolio();
    } else if (viewMode === 'single') {
      void loadAll();
    }
  }, [viewMode, loadPortfolio, loadAll]);

  const handleDrillGame = useCallback((targetGameKey: string, targetTab?: string) => {
    setGameKey(targetGameKey);
    if (targetTab === 'official_studio') {
      setViewMode('auto_publish');
      return;
    }
    if (targetTab) setActiveTab(targetTab);
    setViewMode('single');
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

  const summary = digest?.summary;
  const ocpx = digest?.ocpx_gate;

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部控制栏 */}
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col>
            <Space size={12} wrap>
              <Title level={4} style={{ margin: 0 }}>
                全渠道发行中心
              </Title>
              <Segmented
                value={viewMode}
                onChange={(val) => setViewMode(val as 'portfolio' | 'autopilot' | 'auto_publish' | 'single')}
                options={[
                  { label: '🌐 全盘 15 游总览', value: 'portfolio' },
                  { label: '🧠 AI 晨报 & 生态体检', value: 'autopilot' },
                  { label: '🚀 五平台 AI 自动发片', value: 'auto_publish' },
                  { label: '🎮 单款游戏深挖', value: 'single' },
                ]}
              />
              {viewMode !== 'portfolio' && viewMode !== 'autopilot' && (
                <>
                  <Button
                    icon={<ArrowLeftOutlined />}
                    onClick={() => setViewMode('portfolio')}
                  >
                    返回全盘总览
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
              )}
              {viewMode !== 'auto_publish' && viewMode !== 'autopilot' && (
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
                      { label: '今天(实时)', value: 'today' },
                      { label: '昨天', value: 'yesterday' },
                      { label: '近 48h', value: '48h' },
                      { label: '近 7 天', value: '7d' },
                      { label: '近 14 天', value: '14d' },
                      { label: '近 30 天', value: '30d' },
                    ]}
                  />
                  <RangePicker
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
              {viewMode === 'single' && (
                <>
                  <Button
                    type="primary"
                    ghost
                    icon={<ExportOutlined />}
                    href={`https://726f-rosa-env-d7grf78r5dbd37323-1414200063.tcb.qcloud.la/publishing/review/${encodeURIComponent(gameKey)}/index.html`}
                    target="_blank"
                  >
                    高清素材审阅大厅
                  </Button>
                  <Tooltip title="基于最新埋点重新执行四轨归因与 7 天口令码防串账反向染色">
                    <Button
                      icon={<SyncOutlined spin={backfilling} />}
                      loading={backfilling}
                      onClick={() => void handleRunBackfill(true)}
                    >
                      重算归因 & 口令码染色
                    </Button>
                  </Tooltip>
                </>
              )}
              {viewMode !== 'auto_publish' && viewMode !== 'autopilot' && (
                <Button
                  icon={<ReloadOutlined />}
                  loading={viewMode === 'portfolio' ? portfolioLoading : loading}
                  onClick={() => void (viewMode === 'portfolio' ? loadPortfolio() : loadAll())}
                >
                  刷新
                </Button>
              )}
            </Space>
          </Col>
        </Row>
      </Card>

      {viewMode === 'portfolio' ? (
        <PublishingPortfolioPanel
          portfolio={portfolio}
          loading={portfolioLoading}
          onDrillGame={handleDrillGame}
        />
      ) : viewMode === 'autopilot' ? (
        <PublishingAutopilotAndAuditPanel onDrillGame={handleDrillGame} />
      ) : viewMode === 'auto_publish' ? (
        <PublishingChannelsAutoPanel gameKey={gameKey} onSelectGame={setGameKey} />
      ) : (
        <>
          {/* 5 秒看懂发行驾驶舱（AI 体检 + 白话北极星 KPI + 双栏交互图表） */}
          <PublishingExecutiveHero
            gameName={ALL_GAMES.find((g) => g.gameKey === gameKey)?.displayName || gameKey}
            digest={digest}
            cps={cpsOverview}
            channels={channelsOverview}
            loading={loading}
            dateRangeLabel={`${dateQuery.from} ~ ${dateQuery.to}`}
            onJumpTab={(tabKey) => setActiveTab(tabKey)}
          />

          {digest?.meta.data_source === 'analytics_fallback' && (
            <Alert
              type="info"
              showIcon
              message="当前游戏暂无 user_attribution 历史归因记录，已自动按 analytics_user_daily 展示新增大盘"
              description="点击右上角「重算归因 & 口令码染色」即可按四轨协议（gdt_vid / UTM / 微信 scene 语义字典 / 口令码）完成归因拆解。"
            />
          )}

          {/* 四大闭环主工作台 */}
          <Card>
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={[
            {
              key: 'cps_hub',
              label: `🤝 CPS 达人 & 全游表现 (${cpsOverview?.studio_totals?.total_reg_new ?? 0}人)`,
              children: (
                <PublishingCpsPanel
                  cps={cpsOverview}
                  loading={loading}
                  selectedGameKey={gameKey}
                  onSelectGame={(gk) => setGameKey(gk)}
                />
              ),
            },
            {
              key: 'official_studio',
              label: `🚀 五平台自动发片 & 审片 (${previewableCreativeCount})`,
              children: (
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <Segmented
                    value={officialSubTab}
                    onChange={(v) => setOfficialSubTab(v as 'auto' | 'review')}
                    options={[
                      { label: '🚀 五平台 AI 全自动发片中心（视频号/抖音/快手/小红书/B站）', value: 'auto' },
                      { label: `🎬 高清素材审阅台 (${previewableCreativeCount})`, value: 'review' },
                    ]}
                  />
                  {officialSubTab === 'auto' ? (
                    <PublishingChannelsAutoPanel gameKey={gameKey} onSelectGame={setGameKey} onContentChanged={loadAll} />
                  ) : (
                    <PublishingCreativeReviewPanel
                      gameKey={gameKey}
                      creatives={creatives}
                      onUpdated={loadAll}
                    />
                  )}
                </Space>
              ),
            },
            {
              key: 'traffic_ledger',
              label: '🎯 流量来源与回本总账',
              children: (
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <Segmented
                    value={trafficSubTab}
                    onChange={(v) => setTrafficSubTab(v as 'channels' | 'codes' | 'costs')}
                    options={[
                      { label: '📊 七大渠道组总账', value: 'channels' },
                      { label: `🎁 口令码跨平台染色 (${giftCodes.length})`, value: 'codes' },
                      { label: `💰 成本台账 (${costs.length}) & oCPX 门禁`, value: 'costs' },
                    ]}
                  />

                  {trafficSubTab === 'channels' && (
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      <Text type="secondary">
                        大白话汇总全部七大流量来源（付费买量 / 微信官池搜一搜 / 视频号达人 / CPS 联运 / 矩阵互推 / 社交裂变 / 自然复访）的新增、次留与估算回本。
                      </Text>
                      <Table
                        rowKey="channel_group"
                        columns={channelCols}
                        dataSource={digest?.channel_groups || []}
                        loading={loading}
                        pagination={false}
                        size="middle"
                        scroll={{ x: 1020 }}
                      />
                    </Space>
                  )}

                  {trafficSubTab === 'codes' && (
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      <Row justify="space-between" align="middle">
                        <Col>
                          <Text type="secondary">
                            针对小红书、B站、抖音/直播口播等无参数搜一搜场景：玩家兑换口令码上报{' '}
                            <code>redeem_attribution</code> 后，对注册 7 天内非付费点击用户自动反向染色（绝不覆盖付费买量用户）。
                          </Text>
                        </Col>
                        <Col>
                          <Space>
                            <Button
                              icon={<SyncOutlined spin={backfilling} />}
                              loading={backfilling}
                              onClick={() => void handleRunBackfill(false)}
                            >
                              立即扫描染色
                            </Button>
                            <Button icon={<CloudUploadOutlined />} onClick={() => setCodeImportOpen(true)}>
                              批量导入 JSON
                            </Button>
                            <Button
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
                              登记口令码
                            </Button>
                          </Space>
                        </Col>
                      </Row>
                      <Table
                        rowKey="gift_code"
                        columns={backfillCols}
                        dataSource={digest?.code_backfills || []}
                        loading={loading}
                        pagination={{ pageSize: 15 }}
                        size="middle"
                        scroll={{ x: 1000 }}
                      />
                    </Space>
                  )}

                  {trafficSubTab === 'costs' && (
                    <Space direction="vertical" size={16} style={{ width: '100%' }}>
                      <Card
                        size="small"
                        title={
                          <Space>
                            <SafetyCertificateOutlined />
                            <span>广点通 oCPX 转化回传生产切换门禁（近 {ocpx?.window_days ?? 7} 天）</span>
                            <Tag color={ocpx?.mode === 'live' ? 'green' : 'gold'}>
                              当前模式：{ocpx?.mode === 'live' ? 'LIVE 生产回传' : 'DRY_RUN 演练模式'}
                            </Tag>
                            <Tag color={ocpx?.ready_for_live ? 'success' : 'error'}>
                              {ocpx?.ready_for_live ? '三项门禁全绿 · 具备切换条件' : '未达标 · 禁止开启生产回传'}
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
                                  background: ck.passed ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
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

                      <Row justify="space-between" align="middle">
                        <Col>
                          <Text strong>非广告平台渠道成本台账</Text>
                          <Text type="secondary" style={{ marginLeft: 8, fontSize: 12 }}>
                            （腾讯广告消耗已自动从大盘汇总，此处补充视频号加热金、达人费、KOC、CPS 应付分成）
                          </Text>
                        </Col>
                        <Col>
                          <Button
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
                            记一笔渠道成本
                          </Button>
                        </Col>
                      </Row>
                      <Table
                        rowKey="id"
                        columns={costCols}
                        dataSource={costs}
                        loading={loading}
                        pagination={{ pageSize: 15 }}
                        size="middle"
                        scroll={{ x: 960 }}
                      />
                    </Space>
                  )}
                </Space>
              ),
            },
            {
              key: 'matrix_evolution',
              label: '🌐 15 游矩阵 & 创意进化',
              children: (
                <Space direction="vertical" size={14} style={{ width: '100%' }}>
                  <Segmented
                    value={matrixSubTab}
                    onChange={(v) => setMatrixSubTab(v as 'matrix' | 'creatives' | 'cards')}
                    options={[
                      { label: '🌐 15 游矩阵中控台', value: 'matrix' },
                      { label: `🧬 创意基因库 (${creatives.length})`, value: 'creatives' },
                      { label: '🧠 AI 48h 作战决策卡', value: 'cards' },
                    ]}
                  />

                  {matrixSubTab === 'matrix' && (
                    <StudioMatrixConsolePanel
                      targetGameKey={gameKey}
                      days={Math.max(1, dayjs(dateQuery.to).diff(dayjs(dateQuery.from), 'day') + 1)}
                    />
                  )}

                  {matrixSubTab === 'creatives' && (
                    <Space direction="vertical" size={12} style={{ width: '100%' }}>
                      <Row justify="space-between" align="middle">
                        <Col>
                          <Text type="secondary">
                            统一登记短视频、可玩广告、图文与达人脚本基因（<code>creative_id</code> 对齐{' '}
                            <code>utm_content</code>），实时关联进游 D1 与估算 LTV。
                          </Text>
                        </Col>
                        <Col>
                          <Space>
                            <Button icon={<CloudUploadOutlined />} onClick={() => setCreativeImportOpen(true)}>
                              批量导入 creative_registry.json
                            </Button>
                            <Button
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
                        </Col>
                      </Row>
                      <Table
                        rowKey="creative_id"
                        columns={creativeCols}
                        dataSource={digest?.creative_rankings || []}
                        loading={loading}
                        pagination={{ pageSize: 15 }}
                        size="middle"
                        scroll={{ x: 1050 }}
                      />
                    </Space>
                  )}

                  {matrixSubTab === 'cards' && <PublishingDecisionCardsPanel gameKey={gameKey} />}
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
