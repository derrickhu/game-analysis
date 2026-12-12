import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  DatePicker,
  Empty,
  Form,
  Input,
  Modal,
  Row,
  Segmented,
  Space,
  Spin,
  Statistic,
  Table,
  Tag,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  ExportOutlined,
  EyeOutlined,
  LinkOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';

import { ALL_GAMES } from '../../shared/games';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsJobStatus,
  type WxChannelsOverviewResponse,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text, Paragraph } = Typography;

const JOB_STATUS_META: Record<WxChannelsJobStatus, { label: string; color: string }> = {
  pending_review: { label: '待老板审核', color: 'gold' },
  queued: { label: '已批准 · 排队中', color: 'processing' },
  running: { label: '自动上传/发表中', color: 'blue' },
  awaiting_scan: { label: '等待微信扫码确认', color: 'purple' },
  succeeded: { label: '已自动完成', color: 'success' },
  failed: { label: '执行失败', color: 'error' },
  rejected: { label: '已退回重做', color: 'orange' },
  cancelled: { label: '已取消', color: 'default' },
};

const MODE_LABELS: Record<WxChannelsPublishMode, string> = {
  draft: '📝 仅传草稿箱（首跑验通推荐）',
  publish_now: '🚀 立即自动发表',
  schedule: '🕒 定时自动发表',
};

interface DraftEditState {
  short_title: string;
  description: string;
  tagsText: string;
  publish_mode: WxChannelsPublishMode;
  scheduled_at: string;
  mount_minigame_name: string;
  require_minigame_mount: boolean;
  declare_original: boolean;
}

interface Props {
  gameKey: string;
}

export function PublishingChannelsAutoPanel({ gameKey }: Props) {
  const [overview, setOverview] = useState<WxChannelsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [platformFilter, setPlatformFilter] = useState<'all' | PublisherPlatform>('all');
  const [statusFilter, setStatusFilter] = useState<'pending_review' | 'active' | 'done' | 'all'>('pending_review');
  const [batchMode, setBatchMode] = useState<'draft' | 'publish_now'>('draft');
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [editsById, setEditsById] = useState<Record<number, DraftEditState>>({});
  const [submittingId, setSubmittingId] = useState<number | null>(null);

  // 实时执行 / 扫码弹窗
  const [activeModalJobId, setActiveModalJobId] = useState<number | null>(null);
  const [activeModalJob, setActiveModalJob] = useState<WxChannelsPublishJobRecord | null>(null);
  const [modalLoading, setModalLoading] = useState(false);

  // 手动新建发布单弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createForm] = Form.useForm();

  const currentGame = useMemo(
    () => ALL_GAMES.find((g) => g.gameKey === gameKey),
    [gameKey],
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<WxChannelsOverviewResponse>(
        `/api/publishing/channels/overview?game_key=${encodeURIComponent(gameKey)}`,
      );
      setOverview(res);
      setEditsById((prev) => {
        const next = { ...prev };
        for (const j of res.jobs || []) {
          if (j.action !== 'publish_video') continue;
          if (!next[j.id]) {
            next[j.id] = {
              short_title: j.short_title,
              description: j.description,
              tagsText: (j.tags || []).join(' '),
              publish_mode: j.publish_mode || 'draft',
              scheduled_at: j.scheduled_at || dayjs().add(2, 'hour').startOf('hour').format('YYYY-MM-DD HH:mm'),
              mount_minigame_name: j.mount_minigame_name || currentGame?.displayName || '',
              require_minigame_mount: Boolean(j.require_minigame_mount),
              declare_original: Boolean(j.declare_original),
            };
          }
        }
        return next;
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载视频号自动发行管线失败');
    } finally {
      setLoading(false);
    }
  }, [gameKey, currentGame?.displayName]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // 轮询弹窗中正在运行的任务（含实时二维码与步骤回执）
  useEffect(() => {
    if (!activeModalJobId) {
      setActiveModalJob(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      try {
        const res = await fetchJson<{ ok: boolean; job: WxChannelsPublishJobRecord }>(
          `/api/publishing/channels/jobs/${activeModalJobId}`,
        );
        if (cancelled) return;
        setActiveModalJob(res.job);
        setModalLoading(false);
        const st = res.job?.status;
        if (st === 'queued' || st === 'running' || st === 'awaiting_scan') {
          timer = setTimeout(() => void poll(), 2000);
        } else {
          void loadOverview();
        }
      } catch {
        if (!cancelled) {
          setModalLoading(false);
          timer = setTimeout(() => void poll(), 3000);
        }
      }
    };

    setModalLoading(true);
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [activeModalJobId, loadOverview]);

  const accountByPlatform = useMemo(() => {
    const map = new Map<PublisherPlatform, WxChannelsAccountRecord>();
    for (const a of overview?.accounts || []) {
      const p = (a.platform || 'wx_channels') as PublisherPlatform;
      if (!map.has(p)) map.set(p, a);
    }
    return map;
  }, [overview?.accounts]);

  const primaryAccount = accountByPlatform.get('wx_channels') || overview?.accounts?.[0] || null;
  const videoJobs = useMemo(
    () => (overview?.jobs || []).filter((j) => j.action === 'publish_video'),
    [overview],
  );
  const activeSystemJob = useMemo(
    () =>
      (overview?.jobs || []).find(
        (j) =>
          (j.action === 'bind_login' || j.action === 'sync_account') &&
          (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_scan'),
      ) || null,
    [overview],
  );

  const pendingJobs = useMemo(
    () => videoJobs.filter((j) => j.status === 'pending_review'),
    [videoJobs],
  );
  const pendingCount = pendingJobs.length;
  const activeCount = useMemo(
    () => videoJobs.filter((j) => ['queued', 'running', 'awaiting_scan'].includes(j.status)).length,
    [videoJobs],
  );
  const doneCount = useMemo(
    () => videoJobs.filter((j) => ['succeeded', 'failed', 'rejected', 'cancelled'].includes(j.status)).length,
    [videoJobs],
  );

  const visibleVideoJobs = useMemo(() => {
    return videoJobs.filter((j) => {
      const p = (j.platform || 'wx_channels') as PublisherPlatform;
      if (platformFilter !== 'all' && p !== platformFilter) return false;
      if (statusFilter === 'pending_review') return j.status === 'pending_review';
      if (statusFilter === 'active') return ['queued', 'running', 'awaiting_scan'].includes(j.status);
      if (statusFilter === 'done') return ['succeeded', 'failed', 'rejected', 'cancelled'].includes(j.status);
      return true;
    });
  }, [videoJobs, platformFilter, statusFilter]);

  // 若待审核为空且存在其他任务，自动切到全部避免空白感
  useEffect(() => {
    if (statusFilter === 'pending_review' && pendingCount === 0 && videoJobs.length > 0) {
      setStatusFilter('all');
    }
  }, [statusFilter, pendingCount, videoJobs.length]);

  const handleTriggerAccountAction = async (
    platform: PublisherPlatform,
    action: 'bind_login' | 'sync_account',
  ) => {
    const acc = accountByPlatform.get(platform);
    const meta = PUBLISHER_PLATFORM_META[platform];
    try {
      const res = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        '/api/publishing/channels/jobs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform,
            game_key: gameKey,
            account_key: acc?.account_key || meta.defaultAccountKey,
            action,
          }),
        },
      );
      if (!res.ok || !res.job) throw new Error(res.error || '下发任务失败');
      setActiveModalJobId(res.job.id);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : `发起${meta.label}任务失败`);
    }
  };

  const handleBatchApprovePending = async () => {
    const targetJobs = pendingJobs.filter(
      (j) => platformFilter === 'all' || (j.platform || 'wx_channels') === platformFilter,
    );
    if (!targetJobs.length) {
      message.info('当前没有待审核的发片单');
      return;
    }
    setBatchSubmitting(true);
    try {
      const res = await fetchJson<{ ok: boolean; approved?: number; jobs?: WxChannelsPublishJobRecord[]; error?: string }>(
        '/api/publishing/channels/jobs/approve-batch',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job_ids: targetJobs.map((j) => j.id),
            publish_mode: batchMode,
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '批量批准失败');
      message.success(
        `已一键批准 ${res.approved ?? targetJobs.length} 条发片单！本机 Runner 将按队列自动上传并${batchMode === 'draft' ? '存入各平台草稿箱' : '全平台自动发表'}`,
      );
      if (res.jobs?.[0]) setActiveModalJobId(res.jobs[0].id);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量批准失败');
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleReviewJob = async (
    job: WxChannelsPublishJobRecord,
    decision: 'approve' | 'reject' | 'cancel' | 'retry',
  ) => {
    const edit = editsById[job.id];
    setSubmittingId(job.id);
    try {
      const parsedTags = edit
        ? edit.tagsText
            .split(/[\s,，#]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : job.tags;
      const res = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        `/api/publishing/channels/jobs/${job.id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            publish_mode: edit?.publish_mode || job.publish_mode,
            scheduled_at: edit?.scheduled_at || job.scheduled_at,
            short_title: edit?.short_title ?? job.short_title,
            description: edit?.description ?? job.description,
            tags: parsedTags,
            mount_minigame_name: edit?.mount_minigame_name ?? job.mount_minigame_name,
            require_minigame_mount: edit?.require_minigame_mount ?? job.require_minigame_mount,
            declare_original: edit?.declare_original ?? job.declare_original,
            account_key:
              accountByPlatform.get((job.platform || 'wx_channels') as PublisherPlatform)?.account_key ||
              job.account_key ||
              PUBLISHER_PLATFORM_META[(job.platform || 'wx_channels') as PublisherPlatform]?.defaultAccountKey,
          }),
        },
      );
      if (!res.ok || !res.job) throw new Error(res.error || '操作失败');
      if (decision === 'approve' || decision === 'retry') {
        const pMeta = PUBLISHER_PLATFORM_META[(job.platform || 'wx_channels') as PublisherPlatform];
        message.success(`审核通过！已派发给本机 Runner 自动上传${pMeta?.label || '平台'}`);
        setActiveModalJobId(res.job.id);
      } else if (decision === 'reject') {
        message.info('已退回该素材，待 AI 重做');
      } else {
        message.info('已取消任务');
      }
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleCreateManualJob = async () => {
    const vals = await createForm.validateFields();
    setCreateSaving(true);
    try {
      const tags = String(vals.tagsText || '')
        .split(/[\s,，#]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/channels/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: gameKey,
          account_key: primaryAccount?.account_key || 'luckygua_official',
          action: 'publish_video',
          creative_id: vals.creative_id || '',
          video_url: vals.video_url,
          cover_url: vals.cover_url || '',
          short_title: vals.short_title || '',
          description: vals.description || '',
          tags,
          gift_code: vals.gift_code || '',
          pinned_comment: vals.pinned_comment || '',
          mount_minigame_name: vals.mount_minigame_name || currentGame?.displayName || '',
          mount_minigame_appid: currentGame?.wechatAppId || '',
          publish_mode: vals.publish_mode || 'draft',
        }),
      });
      if (!res.ok) throw new Error(res.error || '入队失败');
      message.success('已加入待审核发片队列');
      setCreateOpen(false);
      createForm.resetFields();
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '入队失败');
    } finally {
      setCreateSaving(false);
    }
  };

  const updateEdit = (jobId: number, patch: Partial<DraftEditState>) => {
    setEditsById((prev) => {
      const cur = prev[jobId] || {
        short_title: '',
        description: '',
        tagsText: '',
        publish_mode: 'draft' as WxChannelsPublishMode,
        scheduled_at: dayjs().add(2, 'hour').startOf('hour').format('YYYY-MM-DD HH:mm'),
        mount_minigame_name: currentGame?.displayName || '',
        require_minigame_mount: false,
        declare_original: false,
      };
      return { ...prev, [jobId]: { ...cur, ...patch } };
    });
  };

  const copyText = async (txt: string, label: string) => {
    try {
      await navigator.clipboard.writeText(txt);
      message.success(`已复制${label}`);
    } catch {
      message.info(txt);
    }
  };

  const allRecentPosts = useMemo(() => {
    const rows: Array<WxChannelsPostSummary & { platform: PublisherPlatform; account_name: string }> = [];
    for (const acc of overview?.accounts || []) {
      const p = (acc.platform || 'wx_channels') as PublisherPlatform;
      for (const post of acc.recent_posts || []) {
        rows.push({ ...post, platform: p, account_name: acc.nickname || acc.account_key });
      }
    }
    return rows.sort((a, b) => (b.create_time || 0) - (a.create_time || 0));
  }, [overview?.accounts]);

  const activeModalPlatformMeta = useMemo(() => {
    const p = (activeModalJob?.platform || 'wx_channels') as PublisherPlatform;
    return PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
  }, [activeModalJob?.platform]);

  const postCols: ColumnsType<WxChannelsPostSummary & { platform: PublisherPlatform; account_name: string }> = [
    {
      title: '平台',
      dataIndex: 'platform',
      width: 105,
      render: (p: PublisherPlatform) => {
        const m = PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
        return <Tag color={m.tagColor}>{m.shortLabel}</Tag>;
      },
    },
    {
      title: '作品标题 / 描述',
      key: 'title',
      width: 300,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          <Text strong>{r.title}</Text>
          {r.description && (
            <Text type="secondary" ellipsis style={{ maxWidth: 280, fontSize: 12 }}>
              {r.description}
            </Text>
          )}
        </Space>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status_label',
      width: 90,
      render: (v: string) => <Tag color="green">{v || '已发表'}</Tag>,
    },
    { title: '播放', dataIndex: 'play_count', align: 'right', width: 85, render: (v: number) => <Text strong>{v.toLocaleString()}</Text> },
    { title: '点赞', dataIndex: 'like_count', align: 'right', width: 75 },
    { title: '评论', dataIndex: 'comment_count', align: 'right', width: 75 },
    { title: '转发', dataIndex: 'forward_count', align: 'right', width: 75 },
    { title: '收藏', dataIndex: 'fav_count', align: 'right', width: 75 },
    {
      title: '发表时间',
      dataIndex: 'create_time',
      width: 155,
      render: (ts: number) => (ts ? dayjs(ts).format('YYYY-MM-DD HH:mm') : '—'),
    },
  ];

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {/* 顶部：四平台 AI 原生全流程自动发片总控与账号绑定区 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.88), rgba(23, 33, 58, 0.86))',
          borderColor: overview?.runner_online ? 'rgba(56, 189, 248, 0.35)' : 'rgba(248, 113, 113, 0.5)',
        }}
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 12]}>
            <Col xs={24} lg={17}>
              <Space wrap size={10}>
                <Tag color="geekblue" icon={<RocketOutlined />} style={{ fontSize: 12, padding: '2px 10px' }}>
                  四平台 AI 全流程自动发行引擎
                </Tag>
                {overview?.runner_online ? (
                  <Badge
                    status="success"
                    text={
                      <Text strong style={{ color: '#34d399', fontSize: 13 }}>
                        本机 AI 执行器在线（{overview.online_runners[0]?.hostname || 'Mac'}）
                      </Text>
                    }
                  />
                ) : (
                  <Badge
                    status="error"
                    text={<Text type="danger">本机执行器离线（请检查 cn.luckygua.release-runner）</Text>}
                  />
                )}
              </Space>
              <div style={{ marginTop: 6, color: '#cbd5e1', fontSize: 13 }}>
                第 1 步：下方 4 个平台<strong>各扫一次码绑定</strong>（后台每 10 分钟自动保活） → 第 2 步：点下面<strong>「一键批准全部待审」</strong>，AI 自动上传并发布！
              </div>
            </Col>
            <Col xs={24} lg={7} style={{ textAlign: 'right' }}>
              <Space wrap>
                <Button
                  icon={<PlusOutlined />}
                  onClick={() => {
                    createForm.setFieldsValue({
                      publish_mode: 'draft',
                      mount_minigame_name: currentGame?.displayName || '',
                    });
                    setCreateOpen(true);
                  }}
                >
                  新建发片单
                </Button>
                <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadOverview()}>
                  刷新
                </Button>
              </Space>
            </Col>
          </Row>

          {/* 四平台官方账号一键扫码授权卡片（深色高对比度玻璃态） */}
          <Row gutter={[12, 12]}>
            {PUBLISHER_PLATFORM_ORDER.map((plat) => {
              const meta = PUBLISHER_PLATFORM_META[plat];
              const acc = accountByPlatform.get(plat);
              const alive = Boolean(acc?.session_alive);
              const totalPlays = (acc?.recent_posts || []).reduce((s, p) => s + (p.play_count || 0), 0);
              const accentColor =
                plat === 'wx_channels'
                  ? '#22c55e'
                  : plat === 'douyin'
                    ? '#a855f7'
                    : plat === 'xiaohongshu'
                      ? '#fb7185'
                      : '#38bdf8';
              return (
                <Col xs={24} sm={12} lg={6} key={plat}>
                  <div
                    style={{
                      height: '100%',
                      padding: '14px 16px',
                      borderRadius: 12,
                      background: 'linear-gradient(155deg, rgba(22, 32, 56, 0.96), rgba(13, 20, 38, 0.96))',
                      border: `1px solid ${alive ? 'rgba(52, 211, 153, 0.45)' : 'rgba(148, 163, 184, 0.24)'}`,
                      borderTop: `3px solid ${accentColor}`,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 700,
                          color: accentColor,
                          letterSpacing: 0.3,
                        }}
                      >
                        {meta.label}
                      </span>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 600,
                          padding: '2px 8px',
                          borderRadius: 999,
                          background: alive ? 'rgba(16, 185, 129, 0.18)' : 'rgba(251, 191, 36, 0.16)',
                          color: alive ? '#34d399' : '#fbbf24',
                          border: `1px solid ${alive ? 'rgba(52, 211, 153, 0.4)' : 'rgba(251, 191, 36, 0.35)'}`,
                        }}
                      >
                        {alive ? '● 在线保活' : acc ? '● 需扫码续期' : '○ 未绑定'}
                      </span>
                    </div>

                    <div>
                      <div
                        style={{
                          fontSize: 15,
                          fontWeight: 700,
                          color: '#f8fafc',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                        title={acc?.nickname || `待绑定（用${meta.scanAppName}扫码）`}
                      >
                        {acc?.nickname || `待绑定（${meta.scanAppName}扫码）`}
                      </div>
                      <div style={{ marginTop: 4, fontSize: 12, color: '#94a3b8' }}>
                        粉丝 <strong style={{ color: '#e2e8f0' }}>{acc?.fans_count ?? 0}</strong> · 作品{' '}
                        <strong style={{ color: '#e2e8f0' }}>{acc?.feeds_count ?? 0}</strong> · 播放{' '}
                        <strong style={{ color: '#e2e8f0' }}>{totalPlays.toLocaleString()}</strong>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: 8 }}>
                      <Button
                        size="small"
                        type={alive ? 'default' : 'primary'}
                        icon={<QrcodeOutlined />}
                        disabled={!overview?.runner_online}
                        onClick={() => void handleTriggerAccountAction(plat, 'bind_login')}
                        style={{ flex: 1, fontWeight: 600 }}
                      >
                        {alive ? '重绑账号' : '扫码绑定'}
                      </Button>
                      <Button
                        size="small"
                        icon={<SyncOutlined />}
                        disabled={!overview?.runner_online || !alive}
                        onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                      >
                        同步
                      </Button>
                    </div>
                  </div>
                </Col>
              );
            })}
          </Row>
        </Space>
      </Card>

      {activeSystemJob && (
        <Alert
          type={activeSystemJob.status === 'awaiting_scan' ? 'warning' : 'info'}
          showIcon
          message={`当前有账号操作正在执行：${activeSystemJob.step_text}`}
          action={
            <Button size="small" type="primary" onClick={() => setActiveModalJobId(activeSystemJob.id)}>
              {activeSystemJob.status === 'awaiting_scan' ? '打开二维码扫码' : '查看实时进度'}
            </Button>
          }
        />
      )}

      {/* 队列筛选栏 + 一键批量全平台自动发布 */}
      <Row justify="space-between" align="middle" gutter={[12, 12]}>
        <Col>
          <Space wrap size={10}>
            <Segmented
              value={platformFilter}
              onChange={(v) => setPlatformFilter(v as typeof platformFilter)}
              options={[
                { label: `全部平台 (${videoJobs.length})`, value: 'all' },
                ...PUBLISHER_PLATFORM_ORDER.map((p) => ({
                  label: `${PUBLISHER_PLATFORM_META[p].shortLabel} (${videoJobs.filter((j) => (j.platform || 'wx_channels') === p).length})`,
                  value: p,
                })),
              ]}
            />
            <Segmented
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as typeof statusFilter)}
              options={[
                { label: `待审核 (${pendingCount})`, value: 'pending_review' },
                { label: `自动执行中 (${activeCount})`, value: 'active' },
                { label: `已完结 (${doneCount})`, value: 'done' },
                { label: `全部 (${videoJobs.length})`, value: 'all' },
              ]}
            />
          </Space>
        </Col>
        <Col>
          {pendingCount > 0 && (
            <Space wrap>
              <Segmented
                size="small"
                value={batchMode}
                onChange={(v) => setBatchMode(v as 'draft' | 'publish_now')}
                options={[
                  { label: '📝 先存草稿箱', value: 'draft' },
                  { label: '🚀 直接全发表', value: 'publish_now' },
                ]}
              />
              <Button
                type="primary"
                icon={<RocketOutlined />}
                loading={batchSubmitting}
                disabled={!overview?.runner_online}
                onClick={() => void handleBatchApprovePending()}
              >
                一键批准全部待审（{pendingCount} 条 · AI 自动发）
              </Button>
            </Space>
          )}
        </Col>
      </Row>

      {/* 待审核 & 自动发片卡片列表 */}
      {visibleVideoJobs.length === 0 ? (
        <Card>
          <Empty description="当前筛选条件下暂无视频号发布单（可在「🎬 素材审阅台」点「送入视频号队列」或由 AI 工坊自动推送）" />
        </Card>
      ) : (
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {visibleVideoJobs.map((job) => {
            const st = JOB_STATUS_META[job.status] || JOB_STATUS_META.pending_review;
            const edit = editsById[job.id];
            const isEditable = ['pending_review', 'failed', 'rejected', 'cancelled'].includes(job.status);
            const isActive = ['queued', 'running', 'awaiting_scan'].includes(job.status);
            const busy = submittingId === job.id;

            return (
              <Card
                key={job.id}
                size="small"
                style={{
                  borderColor:
                    job.status === 'pending_review'
                      ? '#fcd34d'
                      : job.status === 'succeeded'
                        ? '#86efac'
                        : job.status === 'failed'
                          ? '#fca5a5'
                          : undefined,
                }}
                title={
                  <Space wrap size={8}>
                    <Tag
                      color={PUBLISHER_PLATFORM_META[(job.platform || 'wx_channels') as PublisherPlatform]?.tagColor || 'green'}
                      style={{ margin: 0, fontWeight: 600 }}
                    >
                      {PUBLISHER_PLATFORM_META[(job.platform || 'wx_channels') as PublisherPlatform]?.label || '微信视频号'}
                      {job.media_type === 'images' ? ` · ${job.image_urls?.length || 0}图` : ''}
                    </Tag>
                    <Tag color={st.color} style={{ margin: 0 }}>
                      {st.label}
                    </Tag>
                    <Text strong>
                      #{job.id} · {job.short_title || job.creative_id || '待发单'}
                    </Text>
                    {job.gift_code && <Tag color="volcano">口令：{job.gift_code}</Tag>}
                    {job.creative_id && (
                      <Text code style={{ fontSize: 11 }}>
                        {job.creative_id}
                      </Text>
                    )}
                  </Space>
                }
                extra={
                  <Space size={8}>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      {dayjs(job.updated_at).format('MM-DD HH:mm')}
                    </Text>
                    {job.video_url && (
                      <Button
                        size="small"
                        type="link"
                        icon={<ExportOutlined />}
                        href={job.video_url}
                        target="_blank"
                      >
                        1080p 直链
                      </Button>
                    )}
                  </Space>
                }
              >
                <Row gutter={[18, 16]}>
                  {/* 左侧 9:16 成片播放器 或 4图精排预览 */}
                  <Col xs={24} md={8} lg={6}>
                    {job.media_type === 'images' && (job.image_urls?.length || 0) > 0 ? (
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(2, 1fr)',
                          gap: 6,
                          background: '#0b0c10',
                          padding: 6,
                          borderRadius: 12,
                        }}
                      >
                        {job.image_urls.slice(0, 4).map((u, idx) => (
                          <a key={idx} href={u} target="_blank" rel="noreferrer">
                            <img
                              src={u}
                              alt={`图${idx + 1}`}
                              style={{
                                width: '100%',
                                aspectRatio: '3 / 4',
                                objectFit: 'cover',
                                borderRadius: 6,
                                display: 'block',
                              }}
                            />
                          </a>
                        ))}
                      </div>
                    ) : (
                      <div
                        style={{
                          width: '100%',
                          background: '#0b0c10',
                          borderRadius: 12,
                          overflow: 'hidden',
                          display: 'flex',
                          justifyContent: 'center',
                          alignItems: 'center',
                          aspectRatio: '9 / 16',
                          maxHeight: 420,
                        }}
                      >
                        <video
                          controls
                          playsInline
                          preload="metadata"
                          poster={job.cover_url || undefined}
                          src={job.video_url}
                          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                        />
                      </div>
                    )}
                  </Col>

                  {/* 右侧：文案微调 + 发布模式 + 老板一键拍板 */}
                  <Col xs={24} md={16} lg={18}>
                    <Space direction="vertical" size={10} style={{ width: '100%' }}>
                      {job.step_text && (
                        <Alert
                          type={
                            job.status === 'succeeded'
                              ? 'success'
                              : job.status === 'failed'
                                ? 'error'
                                : job.status === 'awaiting_scan'
                                  ? 'warning'
                                  : 'info'
                          }
                          showIcon
                          message={job.step_text}
                          description={job.error_message || undefined}
                        />
                      )}

                      <Row gutter={[12, 8]}>
                        <Col xs={24} sm={(job.platform || 'wx_channels') === 'wx_channels' ? 12 : 24}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {(job.platform || 'wx_channels') === 'wx_channels'
                              ? '视频号短标题（6–16 字，自动过滤非法符号）'
                              : job.platform === 'xiaohongshu'
                                ? '小红书笔记标题（≤ 20 字）'
                                : job.platform === 'douyin'
                                  ? '抖音作品标题（≤ 30 字）'
                                  : 'B 站稿件标题（≤ 80 字）'}
                          </Text>
                          <Input
                            value={edit?.short_title ?? job.short_title}
                            disabled={!isEditable}
                            maxLength={
                              (job.platform || 'wx_channels') === 'wx_channels'
                                ? 20
                                : job.platform === 'xiaohongshu'
                                  ? 24
                                  : job.platform === 'douyin'
                                    ? 36
                                    : 80
                            }
                            onChange={(e) => updateEdit(job.id, { short_title: e.target.value })}
                            placeholder="输入作品标题"
                          />
                        </Col>
                        {(job.platform || 'wx_channels') === 'wx_channels' && (
                          <Col xs={24} sm={12}>
                            <Text type="secondary" style={{ fontSize: 12 }}>
                              自动挂载小游戏名称（留空则不挂载）
                            </Text>
                            <Input
                              prefix={<LinkOutlined />}
                              value={edit?.mount_minigame_name ?? job.mount_minigame_name}
                              disabled={!isEditable}
                              onChange={(e) => updateEdit(job.id, { mount_minigame_name: e.target.value })}
                              placeholder="例如：宋江别慌张"
                            />
                          </Col>
                        )}
                      </Row>

                      <div>
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {job.media_type === 'images' ? '图文正文描述' : '视频描述正文'}
                        </Text>
                        <Input.TextArea
                          rows={3}
                          value={edit?.description ?? job.description}
                          disabled={!isEditable}
                          onChange={(e) => updateEdit(job.id, { description: e.target.value })}
                        />
                      </div>

                      <Row gutter={[12, 8]} align="middle">
                        <Col xs={24} sm={(job.platform || 'wx_channels') === 'wx_channels' ? 14 : 24}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            #话题标签（空格分隔）
                          </Text>
                          <Input
                            value={edit?.tagsText ?? job.tags.join(' ')}
                            disabled={!isEditable}
                            onChange={(e) => updateEdit(job.id, { tagsText: e.target.value })}
                            placeholder="微信小游戏 宋江别慌张 水浒塔防 解压小游戏"
                          />
                        </Col>
                        {(job.platform || 'wx_channels') === 'wx_channels' && (
                          <Col xs={24} sm={10}>
                            <Space direction="vertical" size={4} style={{ marginTop: 14 }}>
                              <Checkbox
                                checked={edit?.require_minigame_mount ?? job.require_minigame_mount}
                                disabled={!isEditable}
                                onChange={(e) => updateEdit(job.id, { require_minigame_mount: e.target.checked })}
                              >
                                未挂上小游戏时强拦截报错
                              </Checkbox>
                              <Checkbox
                                checked={edit?.declare_original ?? job.declare_original}
                                disabled={!isEditable}
                                onChange={(e) => updateEdit(job.id, { declare_original: e.target.checked })}
                              >
                                勾选「声明原创」
                              </Checkbox>
                            </Space>
                          </Col>
                        )}
                      </Row>

                      {job.pinned_comment && (
                        <div
                          style={{
                            padding: '10px 14px',
                            background: 'rgba(15, 23, 42, 0.72)',
                            border: '1px dashed rgba(148, 163, 184, 0.36)',
                            borderRadius: 10,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 12,
                          }}
                        >
                          <Paragraph
                            style={{ margin: 0, fontSize: 12, color: '#e2e8f0' }}
                            ellipsis={{ rows: 2 }}
                          >
                            <span style={{ color: '#fbbf24', fontWeight: 700 }}>📌 置顶口令首评：</span>
                            {job.pinned_comment}
                          </Paragraph>
                          <Button
                            size="small"
                            icon={<CopyOutlined />}
                            onClick={() => void copyText(job.pinned_comment, '置顶口令评论')}
                          >
                            复制
                          </Button>
                        </div>
                      )}

                      {/* 发布模式选择 + 一键拍板按钮 */}
                      <Row justify="space-between" align="middle" gutter={[12, 12]} style={{ paddingTop: 4 }}>
                        <Col>
                          <Space wrap>
                            <Segmented
                              disabled={!isEditable}
                              value={edit?.publish_mode ?? job.publish_mode}
                              onChange={(v) => updateEdit(job.id, { publish_mode: v as WxChannelsPublishMode })}
                              options={[
                                { label: '📝 仅传草稿箱', value: 'draft' },
                                { label: '🚀 立即自动发表', value: 'publish_now' },
                                { label: '🕒 定时发表', value: 'schedule' },
                              ]}
                            />
                            {(edit?.publish_mode ?? job.publish_mode) === 'schedule' && (
                              <DatePicker
                                showTime={{ format: 'HH:mm' }}
                                format="YYYY-MM-DD HH:mm"
                                disabled={!isEditable}
                                value={
                                  (edit?.scheduled_at || job.scheduled_at)
                                    ? dayjs(edit?.scheduled_at || job.scheduled_at)
                                    : null
                                }
                                onChange={(d: Dayjs | null) =>
                                  updateEdit(job.id, {
                                    scheduled_at: d ? d.format('YYYY-MM-DD HH:mm') : '',
                                  })
                                }
                              />
                            )}
                          </Space>
                        </Col>

                        <Col>
                          <Space wrap>
                            {isEditable && (
                              <>
                                <Button
                                  type="primary"
                                  icon={<CheckCircleOutlined />}
                                  loading={busy}
                                  disabled={!overview?.runner_online}
                                  onClick={() =>
                                    void handleReviewJob(
                                      job,
                                      job.status === 'failed' ? 'retry' : 'approve',
                                    )
                                  }
                                >
                                  {job.status === 'failed'
                                    ? `🔁 重试自动发${PUBLISHER_PLATFORM_META[(job.platform || 'wx_channels') as PublisherPlatform]?.shortLabel || ''}`
                                    : (edit?.publish_mode ?? job.publish_mode) === 'draft'
                                      ? '✅ 审核通过 · 自动传草稿箱'
                                      : (edit?.publish_mode ?? job.publish_mode) === 'schedule'
                                        ? '✅ 审核通过 · 定时自动发表'
                                        : '✅ 审核通过 · 立即自动发表'}
                                </Button>
                                {job.status === 'pending_review' && (
                                  <Button
                                    danger
                                    icon={<RollbackOutlined />}
                                    loading={busy}
                                    onClick={() => void handleReviewJob(job, 'reject')}
                                  >
                                    退回重做
                                  </Button>
                                )}
                              </>
                            )}

                            {isActive && (
                              <>
                                <Button
                                  type="primary"
                                  icon={job.status === 'awaiting_scan' ? <QrcodeOutlined /> : <ClockCircleOutlined />}
                                  onClick={() => setActiveModalJobId(job.id)}
                                >
                                  {job.status === 'awaiting_scan' ? '立即扫码确认' : '查看实时进度'}
                                </Button>
                                <Button
                                  danger
                                  icon={<StopOutlined />}
                                  loading={busy}
                                  onClick={() => void handleReviewJob(job, 'cancel')}
                                >
                                  取消
                                </Button>
                              </>
                            )}

                            {job.status === 'succeeded' && (
                              <>
                                <Button icon={<EyeOutlined />} onClick={() => setActiveModalJobId(job.id)}>
                                  查看回执截图
                                </Button>
                                <Button
                                  size="small"
                                  onClick={() => void handleReviewJob(job, 'retry')}
                                  disabled={!overview?.runner_online}
                                >
                                  重新发一版
                                </Button>
                              </>
                            )}
                          </Space>
                        </Col>
                      </Row>
                    </Space>
                  </Col>
                </Row>
              </Card>
            );
          })}
        </Space>
      )}

      {/* 最近已发作品与播放/互动数据回流（四平台合并） */}
      {allRecentPosts.length > 0 && (
        <Card
          size="small"
          title={`📈 四平台已发作品实时数据（共 ${allRecentPosts.length} 条 · 每 10 分钟自动回流）`}
        >
          <Table
            rowKey={(r) => `${r.platform}_${r.feed_id || r.title}_${r.create_time}`}
            columns={postCols}
            dataSource={allRecentPosts}
            pagination={{ pageSize: 8 }}
            size="small"
            scroll={{ x: 920 }}
          />
        </Card>
      )}

      {/* 实时执行进度 + 官方扫码中继 + 完成回执截图弹窗 */}
      <Modal
        open={activeModalJobId !== null}
        title={
          <Space>
            <RocketOutlined />
            <span>
              {activeModalPlatformMeta.label}自动执行实况 {activeModalJob ? `#${activeModalJob.id}` : ''}
            </span>
            {activeModalJob && (
              <Tag color={(JOB_STATUS_META[activeModalJob.status] || JOB_STATUS_META.queued).color}>
                {(JOB_STATUS_META[activeModalJob.status] || JOB_STATUS_META.queued).label}
              </Tag>
            )}
          </Space>
        }
        width={680}
        onCancel={() => setActiveModalJobId(null)}
        footer={[
          activeModalJob && ['queued', 'running', 'awaiting_scan'].includes(activeModalJob.status) ? (
            <Button
              key="cancel-job"
              danger
              onClick={() => void handleReviewJob(activeModalJob, 'cancel')}
            >
              中止任务
            </Button>
          ) : null,
          <Button key="close" type="primary" onClick={() => setActiveModalJobId(null)}>
            关闭
          </Button>,
        ]}
      >
        {modalLoading && !activeModalJob ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin tip="正在连接本机 Runner…" />
          </div>
        ) : activeModalJob ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            <Alert
              type={
                activeModalJob.status === 'succeeded'
                  ? 'success'
                  : activeModalJob.status === 'failed'
                    ? 'error'
                    : activeModalJob.status === 'awaiting_scan'
                      ? 'warning'
                      : 'info'
              }
              showIcon
              message={activeModalJob.step_text || '正在执行…'}
              description={activeModalJob.error_message || activeModalJob.scan_hint || undefined}
            />

            {activeModalJob.status === 'awaiting_scan' && activeModalJob.qr_image_data_url && (
              <div
                style={{
                  textAlign: 'center',
                  padding: 20,
                  background: 'rgba(15, 23, 42, 0.85)',
                  borderRadius: 14,
                  border: '1px solid rgba(148, 163, 184, 0.32)',
                }}
              >
                <div style={{ marginBottom: 12, fontWeight: 700, fontSize: 15, color: '#f8fafc' }}>
                  📱 请用【{activeModalPlatformMeta.scanAppName}】扫一扫下方官方二维码
                </div>
                <img
                  src={activeModalJob.qr_image_data_url}
                  alt={`${activeModalPlatformMeta.label}官方二维码`}
                  style={{
                    maxWidth: 420,
                    maxHeight: 360,
                    borderRadius: 10,
                    padding: 6,
                    border: '1px solid rgba(148, 163, 184, 0.4)',
                    background: '#fff',
                  }}
                />
                <div style={{ marginTop: 12, color: '#94a3b8', fontSize: 12 }}>
                  手机扫码并点确认后，本页自动保存登录态并继续全流程（无需刷新）
                </div>
              </div>
            )}

            {activeModalJob.result_screenshot_data_url && (
              <div>
                <Text strong style={{ display: 'block', marginBottom: 8 }}>
                  📸 {activeModalPlatformMeta.label}后台现场回执截图：
                </Text>
                <img
                  src={activeModalJob.result_screenshot_data_url}
                  alt="执行回执"
                  style={{
                    width: '100%',
                    borderRadius: 10,
                    border: '1px solid rgba(148, 163, 184, 0.3)',
                  }}
                />
              </div>
            )}

            {['queued', 'running'].includes(activeModalJob.status) && (
              <div style={{ textAlign: 'center', padding: '12px 0' }}>
                <Spin /> <Text type="secondary" style={{ marginLeft: 8 }}>本机 Runner 正在全自动执行中，每 2 秒自动同步状态…</Text>
              </div>
            )}
          </Space>
        ) : null}
      </Modal>

      {/* 手动新建视频号发布单 Modal */}
      <Modal
        title="新建微信视频号自动发片单（进入待审核队列）"
        open={createOpen}
        confirmLoading={createSaving}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreateManualJob()}
        width={620}
      >
        <Form form={createForm} layout="vertical">
          <Form.Item
            name="video_url"
            label="1080p MP4 视频 HTTPS 直链"
            rules={[{ required: true, message: '请粘贴 COS MP4 直链' }]}
          >
            <Input placeholder="https://...tcb.qcloud.la/publishing/review/.../video.mp4" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="short_title" label="短标题（6–16 字）" rules={[{ required: true }]}>
                <Input placeholder="满星武松一拳清屏 宋江别慌张" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="gift_code" label="归因口令码（如 WXC01）">
                <Input placeholder="WXC01" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="视频描述文案" rules={[{ required: true }]}>
            <Input.TextArea rows={3} placeholder="免下载微信秒开！点左下角直接进游戏…" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="tagsText" label="#话题标签（空格分隔）">
                <Input placeholder="微信小游戏 宋江别慌张 水浒塔防" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="mount_minigame_name" label="自动挂载小游戏名称">
                <Input placeholder="宋江别慌张" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="pinned_comment" label="置顶口令首评（备忘）">
            <Input placeholder="左下角进游戏 → 左上角头像 → 口令兑换输 WXC01" />
          </Form.Item>
          <Form.Item name="publish_mode" label="默认发布模式">
            <Segmented
              options={[
                { label: MODE_LABELS.draft, value: 'draft' },
                { label: MODE_LABELS.publish_now, value: 'publish_now' },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
