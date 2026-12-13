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
  Row,
  Segmented,
  Select,
  Space,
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
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  TeamOutlined,
  WechatOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  type CreatorEntityType,
  type CreatorOutreachOverviewResponse,
  type CreatorOutreachRecord,
  type CreatorOutreachStatus,
  type DouyinCpsReadinessRow,
  type PublisherPlatform,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const STATUS_META: Record<CreatorOutreachStatus, { label: string; color: string }> = {
  queued: { label: '待破冰', color: 'default' },
  contacted: { label: '已加V/私信', color: 'processing' },
  replied: { label: '对方已回', color: 'cyan' },
  kit_sent: { label: '已发合作页', color: 'purple' },
  published: { label: '已出片挂链', color: 'success' },
  declined: { label: '暂不合作', color: 'error' },
};

const STATUS_OPTIONS = (Object.keys(STATUS_META) as CreatorOutreachStatus[]).map((k) => ({
  value: k,
  label: STATUS_META[k].label,
}));

const SOURCE_LABELS: Record<string, string> = {
  bilibili_scout: 'B站实盘抓取',
  douyin_scout: '抖音实盘抓取',
  xhs_scout: '小红书实盘抓取',
  kuaishou_scout: '快手实盘抓取',
  wx_cps_mcn: '微信CPS已测服务商',
  wx_cps_pool: '微信CPS达人池',
  inbound_kit: '官网合作页报名',
  manual: '手动录入',
};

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
  return `你好，深圳幸运呱游戏，刷到你游戏视频想聊《${row.target_display_name}》顶格${rate}合作`;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '').replace(/\r?\n/g, ' ');
  return `"${s.replace(/"/g, '""')}"`;
}

export function PublishingCreatorOutreachCard({ selectedGameKey }: { selectedGameKey?: string }) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<CreatorOutreachOverviewResponse | null>(null);
  const [segmentTab, setSegmentTab] = useState<'all' | 'mcn' | 'direct' | 'dm' | 'inbound'>('all');
  const [platformFilter, setPlatformFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [gameScope, setGameScope] = useState<'all' | 'current'>('all');
  const [searchText, setSearchText] = useState<string>('');
  const [selectedRowKeys, setSelectedRowKeys] = useState<number[]>([]);
  const [dispatchingDm, setDispatchingDm] = useState(false);
  const [purging, setPurging] = useState(false);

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
      message.error(err instanceof Error ? err.message : '加载达人与 MCN 主动建联台账失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const inboundCount = useMemo(() => {
    return (data?.creators || []).filter(
      (c) =>
        c.source === 'inbound_kit' ||
        String(c.notes || '').includes('自主') ||
        c.status === 'replied',
    ).length;
  }, [data?.creators]);

  const visibleCreators = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return (data?.creators || []).filter((c) => {
      if (segmentTab === 'mcn' && c.entity_type !== 'mcn') return false;
      if (segmentTab === 'direct' && !c.contact_wechat && !c.contact_email && !c.contact_phone) {
        return false;
      }
      if (segmentTab === 'dm' && !c.can_direct_dm) return false;
      if (segmentTab === 'inbound') {
        const isInb =
          c.source === 'inbound_kit' ||
          String(c.notes || '').includes('自主') ||
          c.status === 'replied';
        if (!isInb) return false;
      }
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (gameScope === 'current' && selectedGameKey && c.target_game_key !== selectedGameKey) {
        return false;
      }
      if (q) {
        const hay = [
          c.creator_name,
          c.vertical,
          c.contact_wechat,
          c.contact_email,
          c.contact_phone,
          c.contact_handle,
          c.bio_excerpt,
          c.notes,
          c.target_display_name,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.creators, segmentTab, platformFilter, statusFilter, gameScope, selectedGameKey, searchText]);

  const copyText = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard?.writeText(text);
      message.success(okMsg);
    } catch {
      message.warning('当前浏览器不支持自动复制，请点编辑手动复制');
    }
  };

  const handleStatusChange = async (row: CreatorOutreachRecord, nextStatus: CreatorOutreachStatus) => {
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/cps/outreach/${row.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!res.ok) throw new Error(res.error || '更新失败');
      message.success(`「${row.creator_name}」已更新为：${STATUS_META[nextStatus].label}`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleCopyAndAdvance = async (row: CreatorOutreachRecord, text: string, label: string) => {
    await copyText(text, `已复制「${row.creator_name}」${label}`);
    if (row.status === 'queued') {
      try {
        await fetchJson(`/api/publishing/cps/outreach/${row.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'contacted' }),
        });
        await load();
      } catch {
        // ignore status advance error
      }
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
        `已派发 ${res.queued} 条站内私信至本机执行器（安全限频发送，统一引流加 ${data?.partner_contact?.wechat_id || 'pansy_xy'}）${res.skipped > 0 ? `，跳过 ${res.skipped} 条` : ''}`,
      );
      setSelectedRowKeys([]);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '派发站内私信失败');
    } finally {
      setDispatchingDm(false);
    }
  };

  const handlePurgeTemplates = async () => {
    setPurging(true);
    try {
      const res = await fetchJson<{ ok: boolean; deleted: number }>(
        '/api/publishing/cps/outreach/purge-templates',
        { method: 'POST' },
      );
      message.success(`已清理 ${res.deleted} 条旧假模板记录`);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '清理失败');
    } finally {
      setPurging(false);
    }
  };

  const handleExportCsv = () => {
    if (!visibleCreators.length) {
      message.warning('当前筛选结果为空');
      return;
    }
    const headers = [
      '类型',
      '名称',
      '平台',
      '粉丝数',
      '近期播量',
      '主推游戏',
      '商务微信号',
      '商务邮箱',
      '电话/QQ',
      '主页链接',
      '代表作链接',
      '建联状态',
      '加微信验证语',
      '完整破冰话术',
      '备注',
    ];
    const lines = [
      headers.map(csvEscape).join(','),
      ...visibleCreators.map((r) =>
        [
          r.entity_type === 'mcn' ? 'MCN/服务商机构' : '个人达人',
          r.creator_name,
          PUBLISHER_PLATFORM_META[r.platform]?.shortLabel || r.platform,
          r.follower_count || r.follower_tier,
          r.recent_play_count || '',
          r.target_display_name,
          r.contact_wechat,
          r.contact_email,
          r.contact_phone,
          r.profile_url,
          r.sample_video_url,
          STATUS_META[r.status]?.label || r.status,
          buildShortWechatVerifyNote(r, data?.partner_contact?.wechat_id),
          r.dm_template,
          r.notes,
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `luckygua_real_creators_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    message.success(`已导出 ${visibleCreators.length} 条真实建联清单 CSV`);
  };

  const handleSave = async () => {
    const vals = await form.validateFields();
    setSaving(true);
    try {
      const url = editing
        ? `/api/publishing/cps/outreach/${editing.id}`
        : '/api/publishing/cps/outreach';
      const method = editing ? 'PATCH' : 'POST';
      const res = await fetchJson<{ ok: boolean; error?: string }>(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success(editing ? '已更新建联记录' : '已新增真实达人/机构');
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
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        '/api/publishing/cps/partner-contact',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(vals),
        },
      );
      if (!res.ok) throw new Error(res.error || '保存商务联系方式失败');
      message.success('商务对接信息已实时同步到公开合作页');
      setBdModalOpen(false);
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存商务联系方式失败');
    } finally {
      setSavingBd(false);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await fetchJson(`/api/publishing/cps/outreach/${id}`, { method: 'DELETE' });
      message.success('已删除记录');
      await load();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const partnerContact = data?.partner_contact;
  const dual = data?.dual_platform_cps;
  const stats = data?.summary_by_status;
  const commissionRadar = data?.commission_radar || [];
  const needsRaiseCount = commissionRadar.filter((r) => r.needs_raise).length;
  const realCreatorsCount = data?.real_creators_count ?? 0;
  const templateSlotsCount = data?.template_slots_count ?? 0;
  const mcnCount = data?.mcn_count ?? 0;
  const directContactCount = data?.direct_contact_count ?? 0;
  const dmReadyCount = data?.dm_ready_count ?? 0;
  const dmQueuedCount = data?.dm_queued_count ?? 0;
  const dmSentCount = data?.dm_sent_count ?? 0;
  const bdWechat = partnerContact?.wechat_id || 'pansy_xy';

  const douyinCols: ColumnsType<DouyinCpsReadinessRow> = [
    {
      title: '抖音已建小游戏',
      key: 'game',
      width: 170,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.display_name}</Text>
          <Text type="secondary" style={{ fontSize: 11 }}>{r.douyin_app_id}</Text>
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 125,
      render: (s: DouyinCpsReadinessRow['status']) => {
        if (s === 'live_monetizing') return <Tag color="success">变现跑通</Tag>;
        if (s === 'configured_ready') return <Tag color="processing">流量主已通</Tag>;
        return <Tag color="default">待配置</Tag>;
      },
    },
    {
      title: '7日实结',
      dataIndex: 'rev_7d_cny',
      align: 'right',
      width: 95,
      render: (v: number) => <Text strong style={{ color: v > 0 ? '#10b981' : undefined }}>¥{v.toFixed(2)}</Text>,
    },
    {
      title: '30日实结',
      dataIndex: 'rev_30d_cny',
      align: 'right',
      width: 100,
      render: (v: number) => `¥${v.toFixed(2)}`,
    },
    {
      title: '建议动作',
      dataIndex: 'next_action',
      render: (v: string) => <Text style={{ fontSize: 12 }}>{v}</Text>,
    },
  ];

  const creatorCols: ColumnsType<CreatorOutreachRecord> = [
    {
      title: '达人 / 机构 & 真实主页',
      key: 'creator',
      width: 245,
      render: (_, r) => {
        const pm = PUBLISHER_PLATFORM_META[r.platform];
        const fansText = formatCompactCount(r.follower_count);
        const playText = formatCompactCount(r.recent_play_count);
        return (
          <Space direction="vertical" size={3} style={{ width: '100%' }}>
            <Space size={5} wrap>
              {r.entity_type === 'mcn' ? (
                <Tag color="gold" style={{ margin: 0, fontWeight: 600 }}>MCN/服务商</Tag>
              ) : (
                <Tag color={pm?.tagColor || 'blue'} style={{ margin: 0 }}>
                  {pm?.shortLabel || r.platform}
                </Tag>
              )}
              <Text strong style={{ fontSize: 13 }}>{r.creator_name}</Text>
            </Space>
            <Space size={6} wrap style={{ fontSize: 11 }}>
              {fansText ? (
                <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>{fansText}粉</Tag>
              ) : r.follower_tier ? (
                <Text type="secondary">{r.follower_tier}</Text>
              ) : null}
              {r.vertical && <Text type="secondary">{r.vertical}</Text>}
              {r.source && SOURCE_LABELS[r.source] && (
                <Text type="secondary">· {SOURCE_LABELS[r.source]}</Text>
              )}
            </Space>
            <Space size={8} wrap style={{ fontSize: 11 }}>
              {r.profile_url && (
                <a href={r.profile_url} target="_blank" rel="noopener noreferrer">
                  <LinkOutlined /> 打开主页
                </a>
              )}
              {r.sample_video_url && (
                <a href={r.sample_video_url} target="_blank" rel="noopener noreferrer" style={{ color: '#38bdf8' }}>
                  代表作{playText ? ` (${playText}播)` : ''}
                </a>
              )}
              {r.published_url && (
                <a href={r.published_url} target="_blank" rel="noopener noreferrer" style={{ color: '#10b981' }}>
                  已出片链接
                </a>
              )}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '真实可触达方式（微信 / 邮箱 / 站内私信）',
      key: 'contact',
      width: 245,
      render: (_, r) => {
        const hasDirect = Boolean(r.contact_wechat || r.contact_email || r.contact_phone);
        const mailSubject = encodeURIComponent(`【游戏CPS合作】深圳幸运呱《${r.target_display_name}》顶格分成邀请`);
        const mailBody = encodeURIComponent(r.dm_template);
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            {r.contact_wechat && (
              <Space size={4} wrap>
                <Tag
                  color="green"
                  icon={<WechatOutlined />}
                  style={{ margin: 0, cursor: 'pointer', fontFamily: 'monospace' }}
                  onClick={() => void handleCopyAndAdvance(r, r.contact_wechat, `商务微信：${r.contact_wechat}`)}
                >
                  微信: {r.contact_wechat}
                </Tag>
                <Tooltip title="复制 35 字真人加好友验证语">
                  <Button
                    size="small"
                    type="link"
                    style={{ padding: 0, height: 'auto', fontSize: 11 }}
                    onClick={() =>
                      void copyText(buildShortWechatVerifyNote(r, bdWechat), '已复制加好友验证语')
                    }
                  >
                    复制验证语
                  </Button>
                </Tooltip>
              </Space>
            )}
            {r.contact_email && (
              <Space size={4} wrap>
                <Tag
                  color="blue"
                  icon={<MailOutlined />}
                  style={{ margin: 0, cursor: 'pointer' }}
                  onClick={() => void handleCopyAndAdvance(r, r.contact_email, `邮箱：${r.contact_email}`)}
                >
                  {r.contact_email}
                </Tag>
                <a
                  href={`mailto:${r.contact_email}?subject=${mailSubject}&body=${mailBody}`}
                  style={{ fontSize: 11 }}
                >
                  直发邮件
                </a>
              </Space>
            )}
            {r.contact_phone && (
              <Tag
                color="purple"
                style={{ margin: 0, cursor: 'pointer' }}
                onClick={() => void handleCopyAndAdvance(r, r.contact_phone, `联系号：${r.contact_phone}`)}
              >
                电话/QQ: {r.contact_phone}
              </Tag>
            )}
            {!hasDirect && r.contact_handle && (
              <Text type="secondary" style={{ fontSize: 11 }}>
                {r.contact_handle}
              </Text>
            )}
            {r.can_direct_dm && (
              <Space size={4} wrap>
                {r.dm_job_status === 'queued' && <Tag color="gold" style={{ margin: 0, fontSize: 11 }}>站内私信排队中</Tag>}
                {r.dm_job_status === 'sending' && <Tag color="processing" style={{ margin: 0, fontSize: 11 }}>本机发送中…</Tag>}
                {r.dm_job_status === 'sent' && <Tag color="success" style={{ margin: 0, fontSize: 11 }}>本机已发站内私信</Tag>}
                {r.dm_job_status === 'failed' && (
                  <Tooltip title={r.dm_last_error || '发送失败'}>
                    <Tag color="error" style={{ margin: 0, fontSize: 11 }}>私信失败（可重试）</Tag>
                  </Tooltip>
                )}
                {!r.dm_job_status && (
                  <Tag color="default" style={{ margin: 0, fontSize: 11 }}>支持本机站内私信</Tag>
                )}
              </Space>
            )}
            {r.bio_excerpt && (
              <Tooltip title={r.bio_excerpt}>
                <Text type="secondary" style={{ fontSize: 11 }} ellipsis>
                  简介：{r.bio_excerpt}
                </Text>
              </Tooltip>
            )}
          </Space>
        );
      },
    },
    {
      title: '主推游戏 & 破冰话术',
      key: 'dm',
      render: (_, r) => (
        <Space direction="vertical" size={4} style={{ width: '100%' }}>
          <Space size={6} wrap>
            <Tag color="geekblue" style={{ margin: 0 }}>{r.target_display_name}</Tag>
            <a href={r.kit_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 11 }}>
              <ExportOutlined /> 合作页
            </a>
          </Space>
          <Text style={{ fontSize: 12, lineHeight: 1.5 }}>{r.dm_template}</Text>
          {r.notes && (
            <Text type="secondary" style={{ fontSize: 11 }}>
              备注：{r.notes}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '跟进状态',
      key: 'status',
      width: 132,
      render: (_, r) => (
        <Select
          size="small"
          value={r.status}
          style={{ width: 116 }}
          options={STATUS_OPTIONS}
          onChange={(v) => void handleStatusChange(r, v as CreatorOutreachStatus)}
        />
      ),
    },
    {
      title: '主动触达操作',
      key: 'ops',
      width: 196,
      render: (_, r) => (
        <Space direction="vertical" size={4}>
          <Space size={4} wrap>
            {r.can_direct_dm && r.dm_job_status !== 'sent' && r.dm_job_status !== 'sending' && (
              <Popconfirm
                title={`确认用本机在线账号向「${r.creator_name}」发送站内破冰私信？`}
                onConfirm={() => void handleQueueDirectDm([r.id])}
              >
                <Button
                  size="small"
                  type="primary"
                  icon={<SendOutlined />}
                  loading={dispatchingDm}
                >
                  发私信
                </Button>
              </Popconfirm>
            )}
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyAndAdvance(r, r.dm_template, '破冰话术')}
            >
              复制话术
            </Button>
          </Space>
          <Space size={4}>
            <Button
              size="small"
              icon={<EditOutlined />}
              onClick={() => {
                setEditing(r);
                form.setFieldsValue(r);
                setModalOpen(true);
              }}
            >
              编辑
            </Button>
            <Popconfirm title="删除该条记录？" onConfirm={() => void handleDelete(r.id)}>
              <Button size="small" type="text" danger icon={<DeleteOutlined />} />
            </Popconfirm>
          </Space>
        </Space>
      ),
    },
  ];

  const selectedDmEligibleIds = useMemo(() => {
    const idSet = new Set(selectedRowKeys);
    return visibleCreators
      .filter((c) => idSet.has(c.id) && c.can_direct_dm && c.dm_job_status !== 'sending')
      .map((c) => c.id);
  }, [selectedRowKeys, visibleCreators]);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 1. 主动获客总览 KPI + 商务直联快捷配置 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(14, 34, 46, 0.94), rgba(15, 23, 42, 0.96))',
          borderColor: 'rgba(56, 189, 248, 0.32)',
        }}
        title={
          <Space wrap size={8}>
            <TeamOutlined />
            <span>外部达人与 MCN 主动建联作战室（全真数据 · 主动出击）</span>
            <Tag color={needsRaiseCount === 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
              {needsRaiseCount === 0 ? '8 款主力微信 CPS 已全部达标' : `${needsRaiseCount} 款待调佣`}
            </Tag>
            {templateSlotsCount > 0 && (
              <Popconfirm
                title={`彻底删除 ${templateSlotsCount} 条旧假模板记录？`}
                onConfirm={() => void handlePurgeTemplates()}
              >
                <Button size="small" danger loading={purging}>
                  清理 {templateSlotsCount} 条旧假模板
                </Button>
              </Popconfirm>
            )}
          </Space>
        }
        extra={
          <Space wrap size={6}>
            <Button
              size="small"
              onClick={() => {
                bdForm.setFieldsValue(partnerContact || {});
                setBdModalOpen(true);
              }}
            >
              商务微信：{bdWechat}（修改）
            </Button>
            <Button
              size="small"
              icon={<ExportOutlined />}
              href="https://www.luckygua.cn/game-analysis/creator-kit"
              target="_blank"
            >
              预览公开合作页
            </Button>
            <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void load()}>
              刷新
            </Button>
          </Space>
        }
      >
        <Row gutter={[10, 10]}>
          <Col xs={12} md={6}>
            <Card size="small" style={{ background: 'rgba(9, 15, 28, 0.72)' }}>
              <Statistic
                title="已建档真实达人 / 机构"
                value={realCreatorsCount}
                suffix={`位（含 ${mcnCount} 家 MCN）`}
                valueStyle={{ color: '#f8fafc', fontSize: 20 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ background: 'rgba(9, 15, 28, 0.72)' }}>
              <Statistic
                title="已提取真实微信 / 邮箱直联"
                value={directContactCount}
                suffix="位（今天就能加）"
                valueStyle={{ color: '#10b981', fontSize: 20 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ background: 'rgba(9, 15, 28, 0.72)' }}>
              <Statistic
                title="支持本机自动发站内私信"
                value={dmReadyCount}
                suffix={`位（排队 ${dmQueuedCount} / 已发 ${dmSentCount}）`}
                valueStyle={{ color: '#38bdf8', fontSize: 20 }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small" style={{ background: 'rgba(9, 15, 28, 0.72)' }}>
              <Statistic
                title="建联漏斗（已触达 / 已回复 / 已出片）"
                value={`${(stats?.contacted ?? 0) + (stats?.replied ?? 0) + (stats?.kit_sent ?? 0) + (stats?.published ?? 0)} / ${stats?.replied ?? 0} / ${stats?.published ?? 0}`}
                valueStyle={{ color: '#f59e0b', fontSize: 20 }}
              />
            </Card>
          </Col>
        </Row>
      </Card>

      {/* 2. 主战场：真实达人 & MCN 机构主动建联 CRM */}
      <Card
        size="small"
        title={
          <Space wrap size={8}>
            <span>真实达人与 MCN 主动建联清单</span>
            <Segmented
              size="small"
              value={segmentTab}
              onChange={(v) => setSegmentTab(v as typeof segmentTab)}
              options={[
                { label: `全部 (${data?.total_creators ?? 0})`, value: 'all' },
                { label: `MCN/服务商 (${mcnCount})`, value: 'mcn' },
                { label: `有微信/邮箱直联 (${directContactCount})`, value: 'direct' },
                { label: `可自动发私信 (${dmReadyCount})`, value: 'dm' },
                { label: `官网报名 (${inboundCount})`, value: 'inbound' },
              ]}
            />
          </Space>
        }
        extra={
          <Space wrap size={6}>
            <Input.Search
              size="small"
              allowClear
              placeholder="搜昵称/微信/邮箱/简介"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              style={{ width: 175 }}
            />
            <Select
              size="small"
              value={platformFilter}
              onChange={setPlatformFilter}
              style={{ width: 96 }}
              options={[
                { value: 'all', label: '全平台' },
                { value: 'bilibili', label: 'B 站' },
                { value: 'douyin', label: '抖音' },
                { value: 'xiaohongshu', label: '小红书' },
                { value: 'kuaishou', label: '快手' },
                { value: 'wx_channels', label: '视频号' },
              ]}
            />
            <Select
              size="small"
              value={statusFilter}
              onChange={setStatusFilter}
              style={{ width: 102 }}
              options={[{ value: 'all', label: '全部进度' }, ...STATUS_OPTIONS]}
            />
            <Select
              size="small"
              value={gameScope}
              onChange={(v) => setGameScope(v as 'all' | 'current')}
              style={{ width: 96 }}
              options={[
                { value: 'all', label: '全部游戏' },
                { value: 'current', label: '当前游戏' },
              ]}
            />
            <Button size="small" icon={<DownloadOutlined />} onClick={handleExportCsv}>
              导出 CSV
            </Button>
            {selectedDmEligibleIds.length > 0 && (
              <Popconfirm
                title={`派发本机执行器向选中的 ${selectedDmEligibleIds.length} 位达人发送站内破冰私信？（安全限频，每日每平台上限 15 条）`}
                onConfirm={() => void handleQueueDirectDm(selectedDmEligibleIds)}
              >
                <Button size="small" type="primary" icon={<SendOutlined />} loading={dispatchingDm}>
                  批量发私信 ({selectedDmEligibleIds.length})
                </Button>
              </Popconfirm>
            )}
            <Button
              size="small"
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                setEditing(null);
                form.resetFields();
                form.setFieldsValue({
                  entity_type: 'creator',
                  platform: 'bilibili',
                  target_game_key: selectedGameKey || 'biehuang',
                  status: 'queued',
                });
                setModalOpen(true);
              }}
            >
              录入达人/机构
            </Button>
          </Space>
        }
      >
        <Table
          rowKey="id"
          size="small"
          rowSelection={{
            selectedRowKeys,
            onChange: (keys) => setSelectedRowKeys(keys.map((k) => Number(k))),
          }}
          columns={creatorCols}
          dataSource={visibleCreators}
          loading={loading}
          pagination={{ pageSize: 15, showSizeChanger: true }}
          scroll={{ x: 1080 }}
        />
      </Card>

      {/* 3. Top 8 游戏微信 CPS 实设比例雷达 */}
      <Card
        size="small"
        title={
          <Space wrap size={8}>
            <span>Top {commissionRadar.length || 8} 游戏微信短视频 CPS 实时分成对照</span>
            <Tag color={needsRaiseCount === 0 ? 'success' : 'warning'} style={{ margin: 0 }}>
              {needsRaiseCount === 0 ? '全部达到目标分成' : `${needsRaiseCount} 款低于目标`}
            </Tag>
          </Space>
        }
        extra={
          <Button size="small" icon={<ExportOutlined />} href="https://mp.weixin.qq.com/" target="_blank">
            打开微信 MP 后台
          </Button>
        }
      >
        <Row gutter={[8, 8]}>
          {commissionRadar.map((item) => {
            const revLabel =
              item.rev_per_100_new_cny !== null ? `百新 ¥${item.rev_per_100_new_cny.toFixed(1)}` : '主力产品';
            return (
              <Col xs={24} md={12} xl={6} key={item.game_key}>
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 10,
                    background: 'rgba(15, 23, 42, 0.78)',
                    border: `1px solid ${item.needs_raise ? 'rgba(251, 191, 36, 0.45)' : 'rgba(52, 211, 153, 0.45)'}`,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <Text strong style={{ color: '#f8fafc' }}>《{item.display_name}》</Text>
                    <Tag color={item.needs_raise ? 'error' : 'success'} style={{ margin: 0, fontSize: 11 }}>
                      线上 {item.live_shortvideo_pct}%
                    </Tag>
                  </div>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {revLabel} · 服务商 {item.live_fuwu_pct}% · 30日短视频作者 {item.sv_authors_30d}
                  </Text>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                    <a href={item.kit_url} target="_blank" rel="noopener noreferrer" style={{ color: '#7dd3fc' }}>
                      打开合作页
                    </a>
                    <Button
                      size="small"
                      type="link"
                      style={{ padding: 0, height: 'auto', fontSize: 11 }}
                      onClick={() =>
                        void copyText(
                          `《${item.display_name}》微信视频号 CPS 线上实设 ${item.live_shortvideo_pct}%（0 押金自动结算），合作与干净实机素材页：${item.kit_url} ，商务微信：${bdWechat}`,
                          `已复制《${item.display_name}》简洁合作介绍`,
                        )
                      }
                    >
                      复制简介
                    </Button>
                  </div>
                </div>
              </Col>
            );
          })}
        </Row>
      </Card>

      {/* 4. 微信 + 抖音双平台 CPS 实时营收概览 */}
      <Card
        size="small"
        title={
          <Space>
            <Badge status="processing" />
            <span>微信 + 抖音双平台 CPS 实结概览</span>
          </Space>
        }
      >
        <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="微信 CPS 已开 / 7日有产出"
                value={`${dual?.wechat_enabled_games ?? 0} / ${dual?.wechat_active_games ?? 0}`}
                suffix="款"
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="微信 CPS 近7日流水"
                value={dual?.wechat_rev_7d_cny ?? 0}
                precision={2}
                prefix="¥"
                valueStyle={{ color: '#10b981' }}
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="抖音小游戏已建 / 流量主已通"
                value={`${dual?.douyin_total_apps ?? 0} / ${dual?.douyin_configured_games ?? 0}`}
                suffix="款"
              />
            </Card>
          </Col>
          <Col xs={12} md={6}>
            <Card size="small">
              <Statistic
                title="抖音近30日广告实结"
                value={dual?.douyin_rev_30d_cny ?? 0}
                precision={2}
                prefix="¥"
                valueStyle={{ color: '#38bdf8' }}
              />
            </Card>
          </Col>
        </Row>
        <Table
          rowKey="game_key"
          size="small"
          columns={douyinCols}
          dataSource={dual?.douyin_games || []}
          loading={loading}
          pagination={false}
          scroll={{ x: 720 }}
        />
      </Card>

      {/* 编辑 / 新增真实达人或机构弹窗 */}
      <Modal
        open={modalOpen}
        title={editing ? `编辑：${editing.creator_name}` : '录入真实达人或 MCN 机构'}
        onCancel={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onOk={() => void handleSave()}
        confirmLoading={saving}
        width={680}
      >
        <Form form={form} layout="vertical">
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="entity_type" label="类型" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'creator' as CreatorEntityType, label: '个人达人' },
                    { value: 'mcn' as CreatorEntityType, label: 'MCN / 服务商机构' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="creator_name" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
                <Input placeholder="达人昵称或公司名称" />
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
              <Form.Item name="contact_wechat" label="商务微信号">
                <Input placeholder="真实微信号" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_email" label="商务邮箱">
                <Input placeholder="真实邮箱" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_phone" label="电话 / QQ">
                <Input placeholder="真实手机号或 QQ" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="profile_url" label="真实主页 / 官网链接">
                <Input placeholder="https://space.bilibili.com/..." />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="follower_count" label="真实粉丝数">
                <InputNumber min={0} style={{ width: '100%' }} placeholder="如 35000" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="vertical" label="内容方向">
                <Input placeholder="塔防/解压/MCN" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="target_game_key" label="推荐主推游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({
                    value: g.gameKey,
                    label: `${g.displayName} (${g.gameKey})`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="status" label="跟进状态">
                <Select options={STATUS_OPTIONS} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="dm_template" label="破冰话术（留空自动生成人话模板）">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="published_url" label="已上线合作视频链接（可选）">
                <Input placeholder="https://..." />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="notes" label="跟进备注">
                <Input placeholder="记录沟通进展" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
      </Modal>

      {/* 商务对接人配置弹窗 */}
      <Modal
        open={bdModalOpen}
        title="配置公开合作页商务联系方式"
        onCancel={() => setBdModalOpen(false)}
        onOk={() => void handleSaveBdContact()}
        confirmLoading={savingBd}
        width={560}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="保存后会实时同步到 /creator-kit 全部 8 款游戏的顶部商务直联条与底部对接卡片。"
        />
        <Form form={bdForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="studio_name" label="对外公司名" rules={[{ required: true }]}>
                <Input placeholder="深圳幸运呱科技有限公司" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_name" label="对接人称呼" rules={[{ required: true }]}>
                <Input placeholder="幸运呱发行商务" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="wechat_id" label="商务微信号">
                <Input placeholder="pansy_xy" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="contact_email" label="商务邮箱">
                <Input placeholder="364629673@qq.com" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="contact_phone" label="联系电话（可选）">
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="response_sla" label="回复时效">
                <Input placeholder="工作日 2 小时内回复" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="cooperate_note" label="合作说明">
            <Input.TextArea rows={3} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
