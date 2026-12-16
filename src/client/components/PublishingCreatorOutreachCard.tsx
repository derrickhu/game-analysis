import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  ExportOutlined,
  LinkOutlined,
  MailOutlined,
  MessageOutlined,
  PauseCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  RocketOutlined,
  SendOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  type CreatorAiIntent,
  type CreatorBatchBlastResponse,
  type CreatorEntityType,
  type CreatorOutreachOverviewResponse,
  type CreatorOutreachRecord,
  type CreatorOutreachStatus,
  type DouyinCpsReadinessRow,
  type PublisherPlatform,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';
import { PublishingCreatorInboxPane } from './PublishingCreatorInboxPane';

const { Text } = Typography;

const STATUS_META: Record<CreatorOutreachStatus, { label: string; color: string; hint: string }> = {
  queued: { label: '待破冰', color: 'default', hint: '尚未联系；点群发或单发后自动流转' },
  contacted: { label: '已发私信', color: 'processing', hint: '系统已送达首轮私信或已复制直联话术' },
  replied: { label: '对方已回', color: 'cyan', hint: '自动拉回对方真人回复，点「回消息」一键跟进' },
  kit_sent: { label: '已发资料', color: 'purple', hint: '已发出合作页素材链接或商务微信，跟进上线中' },
  published: { label: '已出片', color: 'success', hint: '已挂链接或微信 CPS 后台检测到跑量' },
  declined: { label: '暂不合作', color: 'error', hint: 'AI 自动识别对方婉拒，免再打扰' },
};

const INTENT_MINI: Record<Exclude<CreatorAiIntent, ''>, { label: string; color: string }> = {
  high_intent: { label: '高意向', color: 'green' },
  asking_fee: { label: '问报价', color: 'gold' },
  declined: { label: '婉拒', color: 'red' },
  auto_reply: { label: '自动回复', color: 'default' },
  neutral: { label: '待跟进', color: 'blue' },
};

const STATUS_OPTIONS = (Object.keys(STATUS_META) as CreatorOutreachStatus[]).map((k) => ({
  value: k,
  label: STATUS_META[k].label,
}));

const PLATFORM_CAPABILITY: Array<{
  key: PublisherPlatform;
  label: string;
  mode: string;
  color: string;
}> = [
  { key: 'bilibili', label: 'B 站', mode: '自动发+拉回复', color: 'magenta' },
  { key: 'douyin', label: '抖音', mode: '自动发+拉回复', color: 'cyan' },
  { key: 'wx_channels', label: '视频号/MCN', mode: '官方池+商务直联', color: 'green' },
  { key: 'xiaohongshu', label: '小红书', mode: '邮箱/微信直联', color: 'red' },
  { key: 'kuaishou', label: '快手', mode: '邮箱/微信直联', color: 'orange' },
];

function formatCompactCount(n: number): string {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return '';
  if (num >= 10000) return `${(num / 10000).toFixed(1)}万`;
  return String(num);
}

function buildShortWechatVerifyNote(row: CreatorOutreachRecord, bdWechat?: string): string {
  const rate =
    row.target_game_key === 'jiancai'
      ? '40%+30%回流'
      : row.target_game_key === 'hotpot'
        ? '35%+15%回流'
        : '45%+45%回流';
  if (row.entity_type === 'mcn') {
    return `你好，深圳幸运呱游戏发行，微信CPS顶格${rate}谈机构合作${bdWechat ? `(${bdWechat})` : ''}`;
  }
  return `你好，深圳幸运呱游戏，想聊《${row.target_display_name}》顶格${rate}纯CPS合作`;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

export function PublishingCreatorOutreachCard({ selectedGameKey }: { selectedGameKey?: string }) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<CreatorOutreachOverviewResponse | null>(null);
  const [workspaceTab, setWorkspaceTab] = useState<'inbox' | 'roster' | 'rates'>('roster');
  const [focusedInboxId, setFocusedInboxId] = useState<number | null>(null);

  const [platformFilter, setPlatformFilter] = useState<'all' | PublisherPlatform>('all');
  const [segmentTab, setSegmentTab] = useState<'all' | 'mcn' | 'direct' | 'dm'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState<string>('');
  const [selectedRowKeys, setSelectedRowKeys] = useState<number[]>([]);
  const [dispatchingDm, setDispatchingDm] = useState(false);

  // 一键批量破冰群发弹窗状态（默认 queue_all=true，全部剩余待破冰一键全入队，不再让人手选！）
  const [blastOpen, setBlastOpen] = useState(false);
  const [blastScope, setBlastScope] = useState<'auto' | 'selected'>('auto');
  const [blastPlatform, setBlastPlatform] = useState<'all' | 'bilibili' | 'douyin'>('all');
  const [blastLimit, setBlastLimit] = useState<number>(500);
  const [blastGameKey, setBlastGameKey] = useState<string>('');
  const [blastCopyMode, setBlastCopyMode] = useState<'auto_varied' | 'custom'>('auto_varied');
  const [blastCustomTemplate, setBlastCustomTemplate] = useState<string>(
    '{达人名}你好，刷到你的游戏视频很对胃口。我们是深圳幸运呱自研团队，{游戏名}刚把微信视频号 CPS 拉满到 {比例}（0 押金官方自动结算），素材都在 {合作页} ，有兴趣加微信 {微信} 细聊～',
  );
  const [blastPreview, setBlastPreview] = useState<CreatorBatchBlastResponse | null>(null);
  const [blastPreviewLoading, setBlastPreviewLoading] = useState(false);
  const [blastSubmitting, setBlastSubmitting] = useState(false);
  const [quickQueueingAll, setQuickQueueingAll] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [cancellingQueue, setCancellingQueue] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CreatorOutreachRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const [bdModalOpen, setBdModalOpen] = useState(false);
  const [savingBd, setSavingBd] = useState(false);
  const [bdForm] = Form.useForm();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<CreatorOutreachOverviewResponse>('/api/publishing/cps/outreach');
      setData(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载达人数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 队列正在后台群发时，每 20 秒自动刷新进度，看着状态自己从「排队中」跳到「已发私信」
  const dmQueuedCount = data?.dm_queued_count ?? 0;
  useEffect(() => {
    if (dmQueuedCount <= 0) return;
    const timer = window.setInterval(() => {
      void load();
    }, 20_000);
    return () => window.clearInterval(timer);
  }, [dmQueuedCount, load]);

  // If there are unread messages on first load, default to Inbox!
  const didAutoFocusRef = useState({ done: false })[0];
  useEffect(() => {
    if (!didAutoFocusRef.done && data) {
      didAutoFocusRef.done = true;
      if ((data.total_unread_messages ?? 0) > 0) {
        setWorkspaceTab('inbox');
      }
    }
  }, [data, didAutoFocusRef]);

  const copyText = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      message.success(okMsg);
    } catch {
      message.warning('当前浏览器不支持自动复制，请点编辑手动复制');
    }
  };

  const handleCopyAndAdvance = async (row: CreatorOutreachRecord, text: string, label: string) => {
    await copyText(text, `已复制「${row.creator_name}」${label}`);
    if (row.status === 'queued') {
      await fetchJson(`/api/publishing/cps/outreach/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'contacted' }),
      }).catch(() => {});
      await load();
    }
  };

  const handleQueueDirectDm = async (ids: number[]) => {
    if (!ids.length) return;
    setDispatchingDm(true);
    try {
      const res = await fetchJson<{ ok: boolean; queued: number; skipped: number; error?: string }>(
        '/api/publishing/cps/outreach/queue-dm',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids }),
        },
      );
      if (!res.ok) throw new Error(res.error || '派发私信失败');
      message.success(
        `已派发 ${res.queued} 条站内私信至本机执行器（拟人限频自动发送，发完状态自动更新）`,
      );
      setSelectedRowKeys([]);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '派发站内私信失败');
    } finally {
      setDispatchingDm(false);
    }
  };

  const handleCancelQueuedDms = async () => {
    setCancellingQueue(true);
    try {
      const res = await fetchJson<{ ok: boolean; cancelled: number }>(
        '/api/publishing/cps/outreach/cancel-queued-dm',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) },
      );
      message.success(`已暂停并撤销 ${res.cancelled} 条待发私信（已发出的不受影响）`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '暂停队列失败');
    } finally {
      setCancellingQueue(false);
    }
  };

  const openCreatorInbox = (id: number) => {
    setFocusedInboxId(id);
    setWorkspaceTab('inbox');
  };

  const visibleCreators = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return (data?.creators || []).filter((c) => {
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (segmentTab === 'mcn' && c.entity_type !== 'mcn') return false;
      if (segmentTab === 'direct' && !c.contact_wechat && !c.contact_email && !c.contact_phone) return false;
      if (segmentTab === 'dm' && !c.can_direct_dm) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (q) {
        const hay = [
          c.creator_name,
          c.vertical,
          c.contact_wechat,
          c.contact_email,
          c.contact_phone,
          c.target_display_name,
          c.last_message_preview,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.creators, platformFilter, segmentTab, statusFilter, searchText]);

  const handleExportCsv = () => {
    if (!visibleCreators.length) {
      message.warning('当前筛选结果为空');
      return;
    }
    const headers = ['类型', '名称', '平台', '粉丝数', '主推游戏', '商务微信', '商务邮箱', '电话/QQ', '主页链接', '进度', '加好友验证语'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...visibleCreators.map((r) =>
        [
          r.entity_type === 'mcn' ? 'MCN/服务商' : '个人达人',
          r.creator_name,
          PUBLISHER_PLATFORM_META[r.platform]?.shortLabel || r.platform,
          r.follower_count || r.follower_tier,
          r.target_display_name,
          r.contact_wechat,
          r.contact_email,
          r.contact_phone,
          r.profile_url,
          STATUS_META[r.status]?.label || r.status,
          buildShortWechatVerifyNote(r, data?.partner_contact?.wechat_id),
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `luckygua_creators_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    message.success(`已导出 ${visibleCreators.length} 条达人名单 CSV`);
  };

  const handleSave = async () => {
    const vals = await form.validateFields();
    setSaving(true);
    try {
      const url = editing ? `/api/publishing/cps/outreach/${editing.id}` : '/api/publishing/cps/outreach';
      const method = editing ? 'PATCH' : 'POST';
      const res = await fetchJson<{ ok: boolean; error?: string }>(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success(editing ? '已更新' : '已录入');
      setModalOpen(false);
      setEditing(null);
      form.resetFields();
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveBdContact = async () => {
    const vals = await bdForm.validateFields();
    setSavingBd(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/cps/partner-contact', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success('商务微信与联系方式已同步至公开合作页');
      setBdModalOpen(false);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingBd(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await fetchJson(`/api/publishing/cps/outreach/${id}`, { method: 'DELETE' });
      message.success('已删除');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const partnerContact = data?.partner_contact;
  const dual = data?.dual_platform_cps;
  const stats = data?.summary_by_status;
  const commissionRadar = data?.commission_radar || [];
  const bdWechat = partnerContact?.wechat_id || 'pansy_xy';
  const totalUnread = data?.total_unread_messages ?? 0;
  const repliedCount = data?.replied_threads_count ?? 0;
  const realCount = data?.real_creators_count ?? 0;
  const mcnCount = data?.mcn_count ?? 0;
  const directCount = data?.direct_contact_count ?? 0;
  const dmSentCount = data?.dm_sent_count ?? 0;
  const dmReadyCount = data?.dm_ready_count ?? 0;
  const dmPendingUncontactedCount = data?.dm_pending_uncontacted_count ?? 0;
  const platformCounts = data?.platform_counts || {};
  const dmQuota = data?.dm_quota_today || {};

  const biliCap = dmQuota.bilibili?.cap ?? 50;
  const dyCap = dmQuota.douyin?.cap ?? 35;
  const activeCooldownNote = [dmQuota.bilibili?.cooldown_reason, dmQuota.douyin?.cooldown_reason]
    .filter(Boolean)
    .join('；');

  // 零骚操作：一键把全部剩余待破冰达人直接全量送进自动跨天队列
  const handleQuickQueueAllPending = async () => {
    setQuickQueueingAll(true);
    try {
      const targetPlat =
        platformFilter === 'bilibili' || platformFilter === 'douyin' ? platformFilter : 'all';
      const res = await fetchJson<CreatorBatchBlastResponse>('/api/publishing/cps/outreach/batch-blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dry_run: false,
          queue_all: true,
          platform: targetPlat,
          copy_mode: 'auto_varied',
        }),
      });
      if (res.queued <= 0) {
        message.info('当前所有可私信达人均已入队或已发出，无需重复操作');
      } else {
        const overflow = res.estimated_overflow_next_days ?? 0;
        message.success(
          overflow > 0
            ? `已一键全部入队 ${res.queued} 位达人！今日先并发发出 ${res.estimated_today ?? 0} 位，剩余 ${overflow} 位自动留队明日 09:05 续发`
            : `已一键全部入队 ${res.queued} 位达人！B站与抖音双通道并发自动发出，预计今天全部触达完成`,
        );
      }
      setSelectedRowKeys([]);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '全量入队失败');
    } finally {
      setQuickQueueingAll(false);
    }
  };

  const handleSetSpeedPreset = async (bili: number, dy: number) => {
    setSavingPolicy(true);
    try {
      await fetchJson('/api/publishing/cps/outreach/dm-policy', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bilibili_cap: bili, douyin_cap: dy, clear_cooldown: true }),
      });
      message.success(`已切换自动日发上限：B站 ${bili}/天 · 抖音 ${dy}/天`);
      await load();
      if (blastOpen) {
        await fetchBlastPreview({
          scope: blastScope,
          platform: blastPlatform,
          limit: blastLimit,
          gameKey: blastGameKey,
          copyMode: blastCopyMode,
          customTemplate: blastCustomTemplate,
          ids: selectedDmEligibleIds,
        });
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存日发速度失败');
    } finally {
      setSavingPolicy(false);
    }
  };

  const selectedDmEligibleIds = useMemo(() => {
    const set = new Set(selectedRowKeys);
    return visibleCreators
      .filter(
        (c) =>
          set.has(c.id) &&
          c.can_direct_dm &&
          (c.platform === 'bilibili' || c.platform === 'douyin') &&
          c.dm_job_status !== 'queued' &&
          c.dm_job_status !== 'sending' &&
          c.dm_job_status !== 'sent',
      )
      .map((c) => c.id);
  }, [selectedRowKeys, visibleCreators]);

  const fetchBlastPreview = useCallback(
    async (opts: {
      scope: 'auto' | 'selected';
      platform: 'all' | 'bilibili' | 'douyin';
      limit: number;
      gameKey: string;
      copyMode: 'auto_varied' | 'custom';
      customTemplate: string;
      ids: number[];
    }) => {
      setBlastPreviewLoading(true);
      try {
        const res = await fetchJson<CreatorBatchBlastResponse>('/api/publishing/cps/outreach/batch-blast', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dry_run: true,
            queue_all: opts.scope === 'auto' && opts.limit >= 500,
            ids: opts.scope === 'selected' ? opts.ids : undefined,
            platform: opts.scope === 'auto' ? opts.platform : undefined,
            limit: opts.limit,
            target_game_key: opts.gameKey || undefined,
            copy_mode: opts.copyMode,
            custom_template: opts.copyMode === 'custom' ? opts.customTemplate : undefined,
          }),
        });
        setBlastPreview(res);
      } catch (err) {
        setBlastPreview(null);
        message.error(err instanceof Error ? err.message : '加载群发预览失败');
      } finally {
        setBlastPreviewLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (!blastOpen) return;
    const t = window.setTimeout(() => {
      void fetchBlastPreview({
        scope: blastScope,
        platform: blastPlatform,
        limit: blastLimit,
        gameKey: blastGameKey,
        copyMode: blastCopyMode,
        customTemplate: blastCustomTemplate,
        ids: selectedDmEligibleIds,
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [
    blastOpen,
    blastScope,
    blastPlatform,
    blastLimit,
    blastGameKey,
    blastCopyMode,
    blastCustomTemplate,
    selectedDmEligibleIds,
    fetchBlastPreview,
  ]);

  const openBlastModal = () => {
    const hasSelected = selectedDmEligibleIds.length > 0;
    setBlastScope(hasSelected ? 'selected' : 'auto');
    if (!hasSelected && (platformFilter === 'bilibili' || platformFilter === 'douyin')) {
      setBlastPlatform(platformFilter);
    }
    setBlastOpen(true);
  };

  const handleConfirmBatchBlast = async () => {
    setBlastSubmitting(true);
    try {
      const res = await fetchJson<CreatorBatchBlastResponse>('/api/publishing/cps/outreach/batch-blast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dry_run: false,
          queue_all: blastScope === 'auto' && blastLimit >= 500,
          ids: blastScope === 'selected' ? selectedDmEligibleIds : undefined,
          platform: blastScope === 'auto' ? blastPlatform : undefined,
          limit: blastLimit,
          target_game_key: blastGameKey || undefined,
          copy_mode: blastCopyMode,
          custom_template: blastCopyMode === 'custom' ? blastCustomTemplate : undefined,
        }),
      });
      if (res.queued <= 0) {
        message.warning('当前没有待破冰达人（均已在发送队列或已发送过）');
      } else {
        const overflow = res.estimated_overflow_next_days ?? 0;
        message.success(
          overflow > 0
            ? `已全部入队 ${res.queued} 位达人！今日并发先发 ${res.estimated_today ?? 0} 位，剩余 ${overflow} 位次日 09:05 自动续发`
            : `已全部入队 ${res.queued} 位达人！B站/抖音双通道并发发送中，送达和收到回复后状态自动更新`,
        );
      }
      setBlastOpen(false);
      setSelectedRowKeys([]);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量群发入队失败');
    } finally {
      setBlastSubmitting(false);
    }
  };

  // 极简 4 列：只保留核心信息，一眼扫完
  const rosterCols: ColumnsType<CreatorOutreachRecord> = [
    {
      title: '达人 / 机构',
      key: 'creator',
      width: 280,
      render: (_, r) => {
        const pm = PUBLISHER_PLATFORM_META[r.platform];
        const fans = formatCompactCount(r.follower_count);
        return (
          <Space direction="vertical" size={2}>
            <Space size={5} wrap>
              {r.entity_type === 'mcn' ? (
                <Tag color="gold" style={{ margin: 0, fontSize: 11 }}>MCN</Tag>
              ) : (
                <Tag color={pm?.tagColor || 'blue'} style={{ margin: 0, fontSize: 11 }}>
                  {pm?.shortLabel || r.platform}
                </Tag>
              )}
              <Text strong style={{ fontSize: 13 }}>{r.creator_name}</Text>
              {fans && <Text type="secondary" style={{ fontSize: 11 }}>{fans}粉</Text>}
            </Space>
            <Space size={8} wrap style={{ fontSize: 11 }}>
              <Tag color="geekblue" style={{ margin: 0, fontSize: 10 }}>{r.target_display_name}</Tag>
              {(r.linked_creative_ids || []).slice(0, 2).map((cid) => (
                <Tag key={cid} color="purple" style={{ margin: 0, fontSize: 10 }}>
                  🧱 {cid}
                </Tag>
              ))}
              {(r.linked_creative_ids || []).length > 2 && (
                <Tag color="purple" style={{ margin: 0, fontSize: 10 }}>
                  +{(r.linked_creative_ids || []).length - 2}素材
                </Tag>
              )}
              {r.profile_url && (
                <a href={r.profile_url} target="_blank" rel="noopener noreferrer">
                  <LinkOutlined /> 主页
                </a>
              )}
              {r.sample_video_url && (
                <a href={r.sample_video_url} target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8' }}>
                  代表作
                </a>
              )}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '联系方式 / 最新动态',
      key: 'contact',
      render: (_, r) => {
        const mailSub = encodeURIComponent(`【游戏CPS合作】深圳幸运呱《${r.target_display_name}》合作邀请`);
        const mailBody = encodeURIComponent(r.dm_template);
        return (
          <Space direction="vertical" size={3} style={{ width: '100%' }}>
            <Space size={5} wrap>
              {r.contact_wechat && (
                <Tooltip title="点击复制商务微信号">
                  <Tag
                    color="green"
                    icon={<WechatOutlined />}
                    style={{ margin: 0, cursor: 'pointer', fontFamily: 'monospace' }}
                    onClick={() => void handleCopyAndAdvance(r, r.contact_wechat, `微信 ${r.contact_wechat}`)}
                  >
                    {r.contact_wechat}
                  </Tag>
                </Tooltip>
              )}
              {r.contact_email && (
                <a href={`mailto:${r.contact_email}?subject=${mailSub}&body=${mailBody}`} style={{ fontSize: 12 }}>
                  <MailOutlined /> {r.contact_email}
                </a>
              )}
              {r.contact_phone && !r.contact_wechat && (
                <Tag style={{ margin: 0, fontSize: 11 }}>{r.contact_phone}</Tag>
              )}
              {r.unread_count > 0 && <Tag color="red" style={{ margin: 0, fontSize: 11 }}>未读回复 {r.unread_count}</Tag>}
              {r.dm_job_status === 'queued' && <Tag color="gold" style={{ margin: 0, fontSize: 11 }}>私信排队中</Tag>}
              {r.dm_job_status === 'sent' && !r.unread_count && (
                <Tag color="success" style={{ margin: 0, fontSize: 11 }}>已发站内私信</Tag>
              )}
              {r.dm_job_status === 'failed' && (
                <Tooltip title={r.dm_last_error}>
                  <Tag color="error" style={{ margin: 0, fontSize: 11 }}>私信失败</Tag>
                </Tooltip>
              )}
            </Space>
            {r.last_message_preview ? (
              <Text
                type="secondary"
                ellipsis
                style={{ fontSize: 12, cursor: 'pointer', maxWidth: 420 }}
                onClick={() => openCreatorInbox(r.id)}
              >
                {r.last_message_direction === 'inbound' ? '对方回复：' : '我方已发：'}
                {r.last_message_preview}
              </Text>
            ) : r.bio_excerpt ? (
              <Text type="secondary" ellipsis style={{ fontSize: 11, maxWidth: 420 }}>
                {r.bio_excerpt}
              </Text>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: '自动进度',
      key: 'status',
      width: 126,
      render: (_, r) => {
        const meta = STATUS_META[r.status] || STATUS_META.queued;
        const intentMeta = r.ai_intent ? INTENT_MINI[r.ai_intent] : null;
        return (
          <Space direction="vertical" size={3}>
            <Tooltip title={`${meta.hint}（全自动流转，无需手改）`}>
              {r.dm_job_status === 'sending' ? (
                <Tag color="processing" style={{ margin: 0 }}>正在发送…</Tag>
              ) : r.dm_job_status === 'queued' ? (
                <Tag color="gold" style={{ margin: 0 }}>群发排队中</Tag>
              ) : (
                <Tag color={meta.color} style={{ margin: 0 }}>{meta.label}</Tag>
              )}
            </Tooltip>
            {intentMeta && r.ai_intent !== 'auto_reply' && (
              <Tag color={intentMeta.color} style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>
                AI · {intentMeta.label}
              </Tag>
            )}
          </Space>
        );
      },
    },
    {
      title: '操作',
      key: 'ops',
      width: 175,
      render: (_, r) => {
        const hasChat = Boolean(r.last_message_at || r.dm_job_status === 'sent' || r.unread_count > 0);
        return (
          <Space size={4}>
            {hasChat ? (
              <Button
                size="small"
                type={r.unread_count > 0 ? 'primary' : 'default'}
                icon={<MessageOutlined />}
                onClick={() => openCreatorInbox(r.id)}
              >
                {r.unread_count > 0 ? '回消息' : '看对话'}
              </Button>
            ) : r.can_direct_dm ? (
              <Popconfirm
                title={`用本机账号向「${r.creator_name}」发一条人话破冰私信？`}
                onConfirm={() => void handleQueueDirectDm([r.id])}
              >
                <Button size="small" type="primary" icon={<SendOutlined />} loading={dispatchingDm}>
                  发私信
                </Button>
              </Popconfirm>
            ) : r.contact_wechat ? (
              <Button
                size="small"
                type="primary"
                ghost
                icon={<CopyOutlined />}
                onClick={() =>
                  void handleCopyAndAdvance(r, buildShortWechatVerifyNote(r, bdWechat), '加V验证语')
                }
              >
                加V话术
              </Button>
            ) : (
              <Button
                size="small"
                icon={<CopyOutlined />}
                onClick={() => void handleCopyAndAdvance(r, r.dm_template, '合作话术')}
              >
                复制话术
              </Button>
            )}
            <Button
              size="small"
              type="text"
              icon={<EditOutlined />}
              onClick={() => {
                setEditing(r);
                form.setFieldsValue(r);
                setModalOpen(true);
              }}
            />
            <Popconfirm title="删除记录？" onConfirm={() => void handleDelete(r.id)}>
              <Button size="small" type="text" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  const douyinCols: ColumnsType<DouyinCpsReadinessRow> = [
    {
      title: '抖音小游戏',
      key: 'game',
      render: (_, r) => (
        <Space size={6}>
          <Text strong>{r.display_name}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>{r.douyin_app_id}</Text>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 115,
      render: (s: DouyinCpsReadinessRow['status']) =>
        s === 'live_monetizing' ? (
          <Tag color="success">已出单</Tag>
        ) : s === 'configured_ready' ? (
          <Tag color="processing">就绪</Tag>
        ) : (
          <Tag>待配置</Tag>
        ),
    },
    {
      title: '7日实结',
      dataIndex: 'rev_7d_cny',
      align: 'right',
      width: 90,
      render: (v: number) => `¥${v.toFixed(2)}`,
    },
    {
      title: '30日实结',
      dataIndex: 'rev_30d_cny',
      align: 'right',
      width: 95,
      render: (v: number) => `¥${v.toFixed(2)}`,
    },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 1. 极简核心 4 指标条（一眼看清最重要的数据） */}
      <Row gutter={[12, 12]}>
        <Col xs={12} md={6}>
          <Card
            size="small"
            hoverable
            onClick={() => setWorkspaceTab('inbox')}
            style={{ borderColor: totalUnread > 0 ? 'rgba(248, 113, 113, 0.5)' : undefined }}
          >
            <Statistic
              title="待处理回复（点此进收件箱）"
              value={totalUnread}
              suffix={`条未读 · ${repliedCount} 位已回`}
              valueStyle={{ color: totalUnread > 0 ? '#f87171' : '#38bdf8', fontSize: 22 }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" hoverable onClick={() => { setWorkspaceTab('roster'); setSegmentTab('direct'); }}>
            <Statistic
              title="可直接加微信 / 发邮件"
              value={directCount}
              suffix={`位（含 ${mcnCount} 家 MCN）`}
              valueStyle={{ color: '#10b981', fontSize: 22 }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small" hoverable onClick={() => { setWorkspaceTab('roster'); setSegmentTab('dm'); }}>
            <Statistic
              title="站内自动私信"
              value={`${dmSentCount} / ${dmReadyCount}`}
              suffix="已发/可发"
              valueStyle={{ fontSize: 22 }}
            />
          </Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small">
            <Statistic
              title="建联漏斗（总资产 / 已触达 / 已出片）"
              value={`${realCount} / ${(stats?.contacted ?? 0) + (stats?.replied ?? 0) + (stats?.kit_sent ?? 0) + (stats?.published ?? 0)} / ${stats?.published ?? 0}`}
              valueStyle={{ fontSize: 22 }}
            />
          </Card>
        </Col>
      </Row>

      {/* 2. 各平台通道统一管理条（点击任意平台即时筛选） */}
      <Card size="small" styles={{ body: { padding: '10px 14px' } }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Space wrap size={6}>
            <Button
              size="small"
              type={platformFilter === 'all' ? 'primary' : 'default'}
              onClick={() => setPlatformFilter('all')}
            >
              全部平台 ({realCount})
            </Button>
            {PLATFORM_CAPABILITY.map((p) => {
              const pc = platformCounts[p.key] || { total: 0, unread: 0, dm_ready: 0, direct: 0 };
              const active = platformFilter === p.key;
              return (
                <Badge key={p.key} count={pc.unread} size="small" offset={[-4, 2]}>
                  <Button
                    size="small"
                    type={active ? 'primary' : 'default'}
                    onClick={() => setPlatformFilter(p.key)}
                  >
                    <span>{p.label}</span>
                    <span style={{ opacity: 0.72, marginLeft: 4, fontSize: 11 }}>
                      {pc.total} · {p.mode}
                    </span>
                  </Button>
                </Badge>
              );
            })}
          </Space>

          <Space size={6}>
            <Button
              size="small"
              type="text"
              icon={<WechatOutlined />}
              onClick={() => {
                bdForm.setFieldsValue(partnerContact || {});
                setBdModalOpen(true);
              }}
            >
              商务微信: {bdWechat}
            </Button>
            <Button size="small" type="text" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()} />
          </Space>
        </div>
      </Card>

      {/* 3. 聚焦单工作区（三选一：消息收件箱 / 达人名单 / 分成概况，彻底清爽不堆叠） */}
      <Card
        size="small"
        title={
          <Segmented
            value={workspaceTab}
            onChange={(v) => setWorkspaceTab(v as typeof workspaceTab)}
            options={[
              {
                label: (
                  <Space size={6}>
                    <MessageOutlined />
                    <span>消息收件箱</span>
                    {totalUnread > 0 && <Badge count={totalUnread} size="small" />}
                  </Space>
                ),
                value: 'inbox',
              },
              { label: `达人与 MCN 名单 (${visibleCreators.length})`, value: 'roster' },
              { label: '8 款分成与双端概况', value: 'rates' },
            ]}
          />
        }
        extra={
          workspaceTab === 'roster' ? (
            <Space wrap size={6}>
              <Input.Search
                size="small"
                allowClear
                placeholder="搜昵称/微信/邮箱"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                style={{ width: 155 }}
              />
              <Select
                size="small"
                value={segmentTab}
                onChange={(v) => setSegmentTab(v as typeof segmentTab)}
                style={{ width: 118 }}
                options={[
                  { value: 'all', label: '全部类型' },
                  { value: 'mcn', label: `MCN/服务商 (${mcnCount})` },
                  { value: 'direct', label: `有微信/邮箱 (${directCount})` },
                  { value: 'dm', label: `可自动发私信 (${dmReadyCount})` },
                ]}
              />
              <Select
                size="small"
                value={statusFilter}
                onChange={setStatusFilter}
                style={{ width: 96 }}
                options={[{ value: 'all', label: '全部进度' }, ...STATUS_OPTIONS]}
              />
              {dmPendingUncontactedCount > 0 && selectedDmEligibleIds.length === 0 ? (
                <Popconfirm
                  title={`一键把剩余 ${dmPendingUncontactedCount} 位待破冰达人全部加入自动跨天队列？`}
                  description={`B站（${biliCap}/天）与抖音（${dyCap}/天）双通道并发发送；超当日上限自动次日 09:05 续发，无需再手选`}
                  okText="全部自动入队"
                  cancelText="取消"
                  onConfirm={() => void handleQuickQueueAllPending()}
                >
                  <Button
                    size="small"
                    type="primary"
                    icon={<RocketOutlined />}
                    loading={quickQueueingAll}
                  >
                    一键全部自动破冰 ({dmPendingUncontactedCount})
                  </Button>
                </Popconfirm>
              ) : null}
              <Button
                size="small"
                type={selectedDmEligibleIds.length > 0 ? 'primary' : 'default'}
                icon={selectedDmEligibleIds.length > 0 ? <RocketOutlined /> : undefined}
                onClick={openBlastModal}
              >
                {selectedDmEligibleIds.length > 0
                  ? `群发已选 (${selectedDmEligibleIds.length})`
                  : '群发设置/调速'}
              </Button>
              <Button size="small" icon={<DownloadOutlined />} onClick={handleExportCsv}>
                导出
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => {
                  setEditing(null);
                  form.resetFields();
                  form.setFieldsValue({
                    entity_type: 'creator',
                    platform: platformFilter === 'all' ? 'bilibili' : platformFilter,
                    target_game_key: selectedGameKey || 'biehuang',
                    status: 'queued',
                  });
                  setModalOpen(true);
                }}
              >
                录入
              </Button>
            </Space>
          ) : null
        }
      >
        {(dmQueuedCount > 0 || activeCooldownNote) && (
          <Alert
            type={activeCooldownNote ? 'warning' : 'info'}
            showIcon
            style={{ marginBottom: 12 }}
            message={
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <Space size={10} wrap style={{ fontSize: 12 }}>
                  <span>
                    <strong>全自动队列运行中</strong>（剩 <strong>{dmQueuedCount}</strong> 位排队，B站/抖音双通道并发，超配额自动跨天 09:05 续发）
                  </span>
                  <Tag color="magenta" style={{ margin: 0 }}>
                    B站 今日 {dmQuota.bilibili?.sent ?? 0}/{biliCap} · 排队 {dmQuota.bilibili?.queued ?? 0}
                  </Tag>
                  <Tag color="cyan" style={{ margin: 0 }}>
                    抖音 今日 {dmQuota.douyin?.sent ?? 0}/{dyCap} · 排队 {dmQuota.douyin?.queued ?? 0}
                  </Tag>
                  {activeCooldownNote && <Text type="warning">{activeCooldownNote}</Text>}
                </Space>
                <Space size={6}>
                  <Button size="small" onClick={openBlastModal}>调速/设置</Button>
                  {dmQueuedCount > 0 && (
                    <Popconfirm
                      title="确定暂停并撤销尚未发出的排队私信？（已发出的不会撤回）"
                      onConfirm={() => void handleCancelQueuedDms()}
                    >
                      <Button size="small" danger icon={<PauseCircleOutlined />} loading={cancellingQueue}>
                        暂停未发队列
                      </Button>
                    </Popconfirm>
                  )}
                </Space>
              </div>
            }
          />
        )}

        {workspaceTab === 'inbox' && (
          <PublishingCreatorInboxPane
            creators={
              platformFilter === 'all'
                ? data?.creators || []
                : (data?.creators || []).filter((c) => c.platform === platformFilter)
            }
            bdWechat={bdWechat}
            initialCreatorId={focusedInboxId}
            onRefreshAll={load}
          />
        )}

        {workspaceTab === 'roster' && (
          <Table
            rowKey="id"
            size="small"
            rowSelection={{
              selectedRowKeys,
              onChange: (keys) => setSelectedRowKeys(keys.map((k) => Number(k))),
            }}
            columns={rosterCols}
            dataSource={visibleCreators}
            loading={loading}
            pagination={{ pageSize: 12, showSizeChanger: true }}
            scroll={{ x: 860 }}
          />
        )}

        {workspaceTab === 'rates' && (
          <Space direction="vertical" size={16} style={{ width: '100%' }}>
            <Row gutter={[10, 10]}>
              {commissionRadar.map((item) => (
                <Col xs={24} sm={12} md={6} key={item.game_key}>
                  <Card size="small" style={{ borderColor: item.needs_raise ? 'rgba(251,191,36,0.45)' : 'rgba(16,185,129,0.35)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text strong>《{item.display_name}》</Text>
                      <Tag color={item.needs_raise ? 'warning' : 'success'} style={{ margin: 0 }}>
                        短视频 {item.live_shortvideo_pct}%
                      </Tag>
                    </div>
                    <div style={{ marginTop: 6, fontSize: 11, color: '#94a3b8' }}>
                      服务商 {item.live_fuwu_pct}% · 30日作者 {item.sv_authors_30d} 人
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                      <a href={item.kit_url} target="_blank" rel="noopener noreferrer">
                        <ExportOutlined /> 合作页
                      </a>
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() =>
                          void copyText(
                            `《${item.display_name}》微信视频号 CPS 实设 ${item.live_shortvideo_pct}%（0押金官方自动结算），素材页：${item.kit_url} ，商务微信：${bdWechat}`,
                            `已复制《${item.display_name}》合作简介`,
                          )
                        }
                      >
                        复制简介
                      </Button>
                    </div>
                  </Card>
                </Col>
              ))}
            </Row>

            <Table
              rowKey="game_key"
              size="small"
              columns={douyinCols}
              dataSource={dual?.douyin_games || []}
              pagination={false}
            />
          </Space>
        )}
      </Card>

      {/* 编辑 / 新增弹窗 */}
      <Modal
        open={modalOpen}
        title={editing ? `编辑：${editing.creator_name}` : '录入真实达人或 MCN 机构'}
        onCancel={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onOk={() => void handleSave()}
        confirmLoading={saving}
        width={640}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="entity_type" label="类型" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'creator' as CreatorEntityType, label: '个人达人' },
                    { value: 'mcn' as CreatorEntityType, label: 'MCN/服务商' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="creator_name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="platform" label="主平台" rules={[{ required: true }]}>
                <Select
                  options={(['bilibili', 'douyin', 'xiaohongshu', 'kuaishou', 'wx_channels'] as PublisherPlatform[]).map((p) => ({
                    value: p,
                    label: PUBLISHER_PLATFORM_META[p].label,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="contact_wechat" label="商务微信">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_email" label="商务邮箱">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_phone" label="电话 / QQ">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="profile_url" label="主页 / 官网链接">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="follower_count" label="粉丝数">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="target_game_key" label="推荐游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="dm_template" label="破冰私信（留空自动生成人话模板）">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item name="published_url" label="已上线合作视频链接（填入自动标为已出片）">
                <Input />
              </Form.Item>
            </Col>
            <Col span={7}>
              <Form.Item name="status" label="状态（通常自动流转）">
                <Select options={STATUS_OPTIONS} />
              </Form.Item>
            </Col>
            <Col span={7}>
              <Form.Item name="notes" label="备注">
                <Input />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 一键批量破冰群发弹窗 */}
      <Modal
        open={blastOpen}
        title="🚀 全自动跨天破冰队列（一键全入队 · 双平台并发 · 遇限流自动续发）"
        onCancel={() => setBlastOpen(false)}
        width={700}
        footer={[
          <Button key="cancel" onClick={() => setBlastOpen(false)}>
            关闭
          </Button>,
          <Button
            key="go"
            type="primary"
            icon={<SendOutlined />}
            loading={blastSubmitting}
            disabled={!blastPreview || blastPreview.queued <= 0}
            onClick={() => void handleConfirmBatchBlast()}
          >
            一键入队全部 {blastPreview?.queued ?? 0} 位（跨天自动发完）
          </Button>,
        ]}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {/* 双平台实时配额 & 日发速度切换条（绝不拦截入队！） */}
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 8,
              background: 'rgba(15, 23, 42, 0.45)',
              border: '1px solid rgba(148, 163, 184, 0.2)',
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <Space size={12} wrap>
                <span>
                  <Tag color="magenta" style={{ marginRight: 4 }}>B站</Tag>
                  今日已发 <strong>{dmQuota.bilibili?.sent ?? 0}</strong>/{biliCap} · 排队 <strong>{dmQuota.bilibili?.queued ?? 0}</strong> · 未入队 <strong>{dmQuota.bilibili?.pending_uncontacted ?? 0}</strong>
                </span>
                <span>
                  <Tag color="cyan" style={{ marginRight: 4 }}>抖音</Tag>
                  今日已发 <strong>{dmQuota.douyin?.sent ?? 0}</strong>/{dyCap} · 排队 <strong>{dmQuota.douyin?.queued ?? 0}</strong> · 未入队 <strong>{dmQuota.douyin?.pending_uncontacted ?? 0}</strong>
                </span>
              </Space>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
              <Space size={6} wrap>
                <Text type="secondary" style={{ fontSize: 11 }}>自动日发速度：</Text>
                {[
                  { label: '稳健 (B站30/抖音25)', bili: 30, dy: 25 },
                  { label: '标准推荐 (B站50/抖音35)', bili: 50, dy: 35 },
                  { label: '高速冲刺 (B站80/抖音50)', bili: 80, dy: 50 },
                ].map((preset) => {
                  const active = biliCap === preset.bili && dyCap === preset.dy;
                  return (
                    <Button
                      key={preset.label}
                      size="small"
                      type={active ? 'primary' : 'default'}
                      loading={savingPolicy}
                      onClick={() => void handleSetSpeedPreset(preset.bili, preset.dy)}
                    >
                      {preset.label}
                    </Button>
                  );
                })}
              </Space>
              <Text type="secondary" style={{ fontSize: 11 }}>
                遇真实平台限流自动冷却不丢单 · 超日配额次日 09:05 自动续发
              </Text>
            </div>
          </div>

          {/* 发送范围 */}
          <Row gutter={[12, 10]} align="middle">
            <Col xs={24} sm={12}>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>发送对象</Text>
              <Radio.Group
                size="small"
                optionType="button"
                value={blastScope}
                onChange={(e) => setBlastScope(e.target.value)}
                options={[
                  { value: 'auto', label: '自动全选剩余未联系达人' },
                  {
                    value: 'selected',
                    label: `已勾选 (${selectedDmEligibleIds.length})`,
                    disabled: selectedDmEligibleIds.length === 0,
                  },
                ]}
              />
            </Col>
            <Col xs={24} sm={12}>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>主推游戏</Text>
              <Select
                size="small"
                style={{ width: '100%' }}
                value={blastGameKey}
                onChange={setBlastGameKey}
                options={[
                  { value: '', label: '按达人画像自动匹配（推荐）' },
                  ...ALL_GAMES.map((g) => ({ value: g.gameKey, label: `统一推《${g.displayName}》` })),
                ]}
              />
            </Col>
          </Row>

          {blastScope === 'auto' && (
            <Row gutter={[12, 10]} align="middle">
              <Col xs={24} sm={12}>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>目标平台</Text>
                <Radio.Group
                  size="small"
                  optionType="button"
                  value={blastPlatform}
                  onChange={(e) => setBlastPlatform(e.target.value)}
                  options={[
                    { value: 'all', label: 'B站 + 抖音双端并发' },
                    { value: 'bilibili', label: '仅 B 站' },
                    { value: 'douyin', label: '仅 抖音' },
                  ]}
                />
              </Col>
              <Col xs={24} sm={12}>
                <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>入队数量</Text>
                <Radio.Group
                  size="small"
                  optionType="button"
                  value={blastLimit}
                  onChange={(e) => setBlastLimit(Number(e.target.value))}
                  options={[
                    { value: 500, label: '全部剩余（推荐·跨天自动发）' },
                    { value: 20, label: '20 位' },
                    { value: 10, label: '10 位' },
                  ]}
                />
              </Col>
            </Row>
          )}

          {/* 话术策略 */}
          <div>
            <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>破冰话术模式</Text>
            <Radio.Group
              size="small"
              value={blastCopyMode}
              onChange={(e) => setBlastCopyMode(e.target.value)}
              options={[
                { value: 'auto_varied', label: '自动轮换 6 套真人破冰话术（推荐 · 避免一模一样被限流）' },
                { value: 'custom', label: '自定义统一模板' },
              ]}
            />
            {blastCopyMode === 'custom' && (
              <div style={{ marginTop: 8 }}>
                <Input.TextArea
                  rows={3}
                  value={blastCustomTemplate}
                  onChange={(e) => setBlastCustomTemplate(e.target.value)}
                  placeholder="支持自动替换变量：{达人名} {游戏名} {比例} {合作页} {微信}"
                />
                <Space size={4} wrap style={{ marginTop: 6 }}>
                  <Text type="secondary" style={{ fontSize: 11 }}>点击插入变量：</Text>
                  {['{达人名}', '{游戏名}', '{比例}', '{合作页}', '{微信}'].map((tok) => (
                    <Tag
                      key={tok}
                      style={{ cursor: 'pointer', margin: 0, fontSize: 11 }}
                      onClick={() => setBlastCustomTemplate((prev) => `${prev}${tok}`)}
                    >
                      {tok}
                    </Tag>
                  ))}
                </Space>
              </div>
            )}
          </div>

          {/* 实时发送预览 */}
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 10,
              background: 'rgba(15, 23, 42, 0.55)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <Text strong style={{ fontSize: 12 }}>
                实际发出预览（本次全部入队 {blastPreview?.queued ?? 0} 位
                {(blastPreview?.estimated_overflow_next_days ?? 0) > 0
                  ? ` · 今日先发 ${blastPreview?.estimated_today ?? 0} 位，剩余 ${blastPreview?.estimated_overflow_next_days} 位明日 09:05 自动续发`
                  : ' · 预计今日双通道并发全发完'}）
              </Text>
              {blastPreviewLoading && <Spin size="small" />}
            </div>
            {!blastPreviewLoading && (!blastPreview || blastPreview.preview.length === 0) ? (
              <Text type="secondary" style={{ fontSize: 12 }}>
                暂无符合条件的待破冰达人（可能今日配额已满或所选达人均已发送过）。
              </Text>
            ) : (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                {(blastPreview?.preview || []).slice(0, 3).map((item) => (
                  <div
                    key={item.id}
                    style={{
                      padding: '7px 10px',
                      borderRadius: 8,
                      background: 'rgba(30, 41, 59, 0.7)',
                      fontSize: 12,
                      lineHeight: 1.5,
                    }}
                  >
                    <Space size={6} style={{ marginBottom: 3 }}>
                      <Tag color={PUBLISHER_PLATFORM_META[item.platform]?.tagColor || 'blue'} style={{ margin: 0, fontSize: 10 }}>
                        {PUBLISHER_PLATFORM_META[item.platform]?.shortLabel || item.platform}
                      </Tag>
                      <Text strong style={{ fontSize: 12 }}>{item.creator_name}</Text>
                      <Tag color="geekblue" style={{ margin: 0, fontSize: 10 }}>{item.target_display_name}</Tag>
                    </Space>
                    <div style={{ color: '#cbd5e1' }}>{item.message}</div>
                  </div>
                ))}
                {(blastPreview?.preview.length || 0) > 3 && (
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    … 以及其余 {(blastPreview?.preview.length || 0) - 3} 位达人（每位均按不同开场白自动生成）
                  </Text>
                )}
              </Space>
            )}
          </div>
        </Space>
      </Modal>

      {/* 商务联系配置 */}
      <Modal
        open={bdModalOpen}
        title="配置公开合作页商务微信"
        onCancel={() => setBdModalOpen(false)}
        onOk={() => void handleSaveBdContact()}
        confirmLoading={savingBd}
        width={520}
      >
        <Form form={bdForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="studio_name" label="公司名" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_name" label="对接人" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="wechat_id" label="商务微信号">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_email" label="商务邮箱">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="contact_phone" label="联系电话">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
