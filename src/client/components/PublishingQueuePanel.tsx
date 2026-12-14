import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FileTextOutlined,
  PauseCircleOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';

import { evaluateChannelSessionHealth } from '../../shared/channel-session-health';
import { ALL_GAMES } from '../../shared/games';
import { hasXiaohongshuComplianceRisk } from '../../shared/publishing-copy-lint';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsOverviewResponse,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text, Paragraph } = Typography;

type QueueFilterTab = 'active' | 'queued' | 'running' | 'failed' | 'succeeded' | 'all';

const PLATFORM_ACCENT: Record<PublisherPlatform, string> = {
  wx_channels: '#22c55e',
  douyin: '#a855f7',
  kuaishou: '#ff4906',
  xiaohongshu: '#fb7185',
  bilibili: '#38bdf8',
};

const GAME_NAME_MAP = new Map<string, string>(ALL_GAMES.map((g) => [g.gameKey, g.displayName]));

function parseCstMs(sched: string): number | null {
  const m = String(sched || '')
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]) - 8, Number(m[5]), 0, 0);
}

function formatCountdown(targetMs: number, nowMs: number): { text: string; overdue: boolean } {
  const diff = targetMs - nowMs;
  if (diff <= 0) {
    const pastMin = Math.floor(Math.abs(diff) / 60_000);
    if (pastMin < 2) return { text: '已到点·待认领', overdue: false };
    if (pastMin < 60) return { text: `已过点 ${pastMin}m`, overdue: true };
    const h = Math.floor(pastMin / 60);
    const m = pastMin % 60;
    return { text: `已过点 ${h}h${m}m`, overdue: true };
  }
  const totalMin = Math.ceil(diff / 60_000);
  if (totalMin < 60) return { text: `${totalMin} 分钟后`, overdue: false };
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return { text: m > 0 ? `${h}h ${m}m 后` : `${h} 小时后`, overdue: false };
  const d = Math.floor(h / 24);
  const remH = h % 24;
  return { text: remH > 0 ? `${d}天 ${remH}h 后` : `${d} 天后`, overdue: false };
}

function isPostFlaggedViolation(post: WxChannelsPostSummary): boolean {
  const label = String(post.status_label || '');
  return /未通过|违规|仅自己可见|限流|驳回|屏蔽|自嗨|异常/i.test(label);
}

export interface PublishingQueuePanelProps {
  onRenewPlatform?: (platform: PublisherPlatform) => void;
  onQueueChanged?: () => void;
}

export function PublishingQueuePanel({ onRenewPlatform, onQueueChanged }: PublishingQueuePanelProps) {
  const [overview, setOverview] = useState<WxChannelsOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [statusTab, setStatusTab] = useState<QueueFilterTab>('active');
  const [platformFilter, setPlatformFilter] = useState<PublisherPlatform | 'all'>('all');
  const [gameFilter, setGameFilter] = useState<string>('all');
  const [keyword, setKeyword] = useState('');
  const [busyJobId, setBusyJobId] = useState<number | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [sanitizingMode, setSanitizingMode] = useState<'draft' | 'stagger_safe' | null>(null);
  const [inspectJob, setInspectJob] = useState<WxChannelsPublishJobRecord | null>(null);
  const [inspectViolationsPlat, setInspectViolationsPlat] = useState<PublisherPlatform | null>(null);

  const loadQueue = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchJson<WxChannelsOverviewResponse>('/api/publishing/channels/overview?limit=240');
      setOverview(res);
      setNowMs(Date.now());
    } catch (err) {
      if (!silent) {
        message.error(err instanceof Error ? err.message : '加载发布队列失败');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadQueue(false);
  }, [loadQueue]);

  // 每 10 秒自动刷新队列实况，并每 30 秒推进倒计时
  useEffect(() => {
    const poll = window.setInterval(() => {
      void loadQueue(true);
    }, 10_000);
    const tick = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [loadQueue]);

  const accountByPlat = useMemo(() => {
    const map = new Map<PublisherPlatform, WxChannelsAccountRecord>();
    for (const acc of overview?.accounts || []) {
      map.set(acc.platform, acc);
    }
    return map;
  }, [overview]);

  const publishJobs = useMemo(
    () => (overview?.jobs || []).filter((j) => j.action === 'publish_video'),
    [overview],
  );

  // 各平台车道实时统计 + 违规作品检测
  const platformLanes = useMemo(() => {
    return PUBLISHER_PLATFORM_ORDER.map((plat) => {
      const acc = accountByPlat.get(plat);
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
      const platJobs = publishJobs.filter((j) => j.platform === plat);
      const running = platJobs.filter((j) => j.status === 'running' || j.status === 'awaiting_scan');
      const queued = platJobs.filter((j) => j.status === 'queued');
      const failed = platJobs.filter((j) => j.status === 'failed');
      const pendingReview = platJobs.filter((j) => j.status === 'pending_review');
      const succeeded = platJobs.filter((j) => j.status === 'succeeded');

      // 下一条排期发射时间
      const nextQueued = queued
        .slice()
        .sort((a, b) => {
          const ta = a.scheduled_at ? (parseCstMs(a.scheduled_at) ?? Number.MAX_SAFE_INTEGER) : 0;
          const tb = b.scheduled_at ? (parseCstMs(b.scheduled_at) ?? Number.MAX_SAFE_INTEGER) : 0;
          return ta - tb || a.id - b.id;
        })[0];

      const flaggedPosts = (acc?.recent_posts || []).filter(isPostFlaggedViolation);

      return {
        platform: plat,
        meta: PUBLISHER_PLATFORM_META[plat],
        accent: PLATFORM_ACCENT[plat],
        account: acc,
        health,
        runningCount: running.length,
        queuedCount: queued.length,
        failedCount: failed.length,
        pendingReviewCount: pendingReview.length,
        succeededCount: succeeded.length,
        nextQueued,
        flaggedPosts,
      };
    });
  }, [accountByPlat, publishJobs]);

  // 统计顶部指标
  const summary = useMemo(() => {
    let running = 0;
    let queued = 0;
    let failed = 0;
    let succeeded = 0;
    let xhsRiskyQueued = 0;
    for (const j of publishJobs) {
      if (j.status === 'running' || j.status === 'awaiting_scan') running += 1;
      else if (j.status === 'queued') queued += 1;
      else if (j.status === 'failed') failed += 1;
      else if (j.status === 'succeeded') succeeded += 1;
      if (
        j.platform === 'xiaohongshu' &&
        (j.status === 'queued' || j.status === 'pending_review') &&
        j.publish_mode !== 'draft' &&
        hasXiaohongshuComplianceRisk(j).risky
      ) {
        xhsRiskyQueued += 1;
      }
    }
    return {
      active: running + queued + failed,
      running,
      queued,
      failed,
      succeeded,
      xhsRiskyQueued,
    };
  }, [publishJobs]);

  const filteredJobs = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    const list = publishJobs.filter((j) => {
      if (platformFilter !== 'all' && j.platform !== platformFilter) return false;
      if (gameFilter !== 'all' && j.game_key !== gameFilter) return false;
      if (statusTab === 'active') {
        if (!['running', 'awaiting_scan', 'queued', 'failed'].includes(j.status)) return false;
      } else if (statusTab === 'running') {
        if (!['running', 'awaiting_scan'].includes(j.status)) return false;
      } else if (statusTab === 'queued') {
        if (j.status !== 'queued') return false;
      } else if (statusTab === 'failed') {
        if (j.status !== 'failed') return false;
      } else if (statusTab === 'succeeded') {
        if (j.status !== 'succeeded') return false;
      }
      if (kw) {
        const hay = `${j.id} ${j.short_title} ${j.game_key} ${GAME_NAME_MAP.get(j.game_key) || ''} ${j.step_text} ${j.error_message}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    // 智能排序：执行中/待扫码 > 失败待处理 > 定时排队按发射时间升序 > 其余按更新时间降序
    const rank = (s: string) => {
      if (s === 'awaiting_scan') return 0;
      if (s === 'running') return 1;
      if (s === 'failed') return 2;
      if (s === 'queued') return 3;
      if (s === 'pending_review') return 4;
      if (s === 'succeeded') return 5;
      return 6;
    };
    list.sort((a, b) => {
      const ra = rank(a.status);
      const rb = rank(b.status);
      if (ra !== rb) return ra - rb;
      if (a.status === 'queued' && b.status === 'queued') {
        const ta = a.scheduled_at ? (parseCstMs(a.scheduled_at) ?? Number.MAX_SAFE_INTEGER) : 0;
        const tb = b.scheduled_at ? (parseCstMs(b.scheduled_at) ?? Number.MAX_SAFE_INTEGER) : 0;
        if (ta !== tb) return ta - tb;
        return a.id - b.id;
      }
      return (b.updated_at || 0) - (a.updated_at || 0);
    });

    if (statusTab === 'succeeded') return list.slice(0, 40);
    return list;
  }, [publishJobs, platformFilter, gameFilter, statusTab, keyword]);

  const handleJobAction = useCallback(
    async (
      job: WxChannelsPublishJobRecord,
      decision: 'approve' | 'retry' | 'cancel' | 'to_draft',
      label: string,
    ) => {
      setBusyJobId(job.id);
      try {
        await fetchJson(`/api/publishing/channels/jobs/${job.id}/review`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            publish_mode: decision === 'to_draft' ? 'draft' : decision === 'approve' ? 'publish_now' : undefined,
            actor: '发布队列总控',
          }),
        });
        message.success(`#${job.id} ${label}成功`);
        await loadQueue(true);
        onQueueChanged?.();
      } catch (err) {
        message.error(err instanceof Error ? err.message : `${label}失败`);
      } finally {
        setBusyJobId(null);
      }
    },
    [loadQueue, onQueueChanged],
  );

  const handleRecoverOverdue = useCallback(async () => {
    setRecovering(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        total_recovered_failed: number;
        total_restaggered_overdue: number;
        total_skipped_duplicates: number;
      }>('/api/publishing/channels/recover-overdue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const total = (res.total_recovered_failed || 0) + (res.total_restaggered_overdue || 0);
      if (total > 0) {
        message.success(
          `已自动捞回 ${res.total_recovered_failed} 条掉线失败单、重排 ${res.total_restaggered_overdue} 条积压单（防重跳过 ${res.total_skipped_duplicates} 条）`,
        );
      } else {
        message.info('当前 5 平台在线车道均无漏发或积压排期，队列健康！');
      }
      await loadQueue(true);
      onQueueChanged?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '断线补发巡检失败');
    } finally {
      setRecovering(false);
    }
  }, [loadQueue, onQueueChanged]);

  const handleSanitizeXhsQueue = useCallback(
    async (mode: 'draft' | 'stagger_safe') => {
      setSanitizingMode(mode);
      try {
        const res = await fetchJson<{
          ok: boolean;
          scanned: number;
          sanitized_copy_count: number;
          updated_count: number;
        }>('/api/publishing/channels/xhs/sanitize-queue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode }),
        });
        message.success(
          mode === 'draft'
            ? `已净化 ${res.updated_count} 条小红书队列（清洗站外词 ${res.sanitized_copy_count} 条），已切换为安全草稿箱模式！`
            : `已净化 ${res.updated_count} 条小红书队列（清洗站外词 ${res.sanitized_copy_count} 条），已重排为 ≥8h 拟人低频槽位！`,
        );
        await loadQueue(true);
        onQueueChanged?.();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '净化小红书队列失败');
      } finally {
        setSanitizingMode(null);
      }
    },
    [loadQueue, onQueueChanged],
  );

  const columns: ColumnsType<WxChannelsPublishJobRecord> = useMemo(
    () => [
      {
        title: '单号 · 平台',
        key: 'platform',
        width: 158,
        render: (_, r) => {
          const meta = PUBLISHER_PLATFORM_META[r.platform];
          const accent = PLATFORM_ACCENT[r.platform];
          return (
            <Space direction="vertical" size={2}>
              <Space size={6}>
                <Text code style={{ fontSize: 11 }}>
                  #{r.id}
                </Text>
                <Tag
                  style={{
                    margin: 0,
                    fontSize: 11,
                    borderColor: `${accent}66`,
                    color: accent,
                    background: `${accent}16`,
                  }}
                >
                  {meta?.shortLabel || r.platform}
                </Tag>
              </Space>
              <Space size={4}>
                <Tag style={{ margin: 0, fontSize: 10 }} color="default">
                  {r.media_type === 'images' ? '图文' : '视频'}
                </Tag>
                <Tag style={{ margin: 0, fontSize: 10 }} color={r.publish_mode === 'draft' ? 'cyan' : 'blue'}>
                  {r.publish_mode === 'draft' ? '存草稿箱' : r.publish_mode === 'schedule' ? '平台定时' : '直发'}
                </Tag>
              </Space>
            </Space>
          );
        },
      },
      {
        title: '游戏 · 内容标题',
        key: 'title',
        minWidth: 260,
        render: (_, r) => {
          const gName = GAME_NAME_MAP.get(r.game_key) || r.game_key;
          const xhsRisk =
            r.platform === 'xiaohongshu' && r.status !== 'succeeded' && r.status !== 'cancelled'
              ? hasXiaohongshuComplianceRisk(r)
              : { risky: false, matches: [] };
          return (
            <Space direction="vertical" size={2} style={{ maxWidth: 360 }}>
              <Space size={6} wrap>
                <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
                  {gName}
                </Tag>
                <Text strong style={{ fontSize: 13 }} ellipsis={{ tooltip: r.short_title }}>
                  {r.short_title || '（未填标题）'}
                </Text>
              </Space>
              {xhsRisk.risky && (
                <Tag color="error" icon={<SafetyCertificateOutlined />} style={{ margin: 0, fontSize: 11, width: 'fit-content' }}>
                  含站外词（{xhsRisk.matches.slice(0, 2).join('、')}）· 发前自动拦截防违规
                </Tag>
              )}
            </Space>
          );
        },
      },
      {
        title: '队列状态',
        key: 'status',
        width: 138,
        render: (_, r) => {
          const acc = accountByPlat.get(r.platform);
          const isOfflineFrozen =
            r.status === 'queued' &&
            Boolean(r.scheduled_at) &&
            acc !== undefined &&
            !acc.session_alive;

          if (r.status === 'running') {
            return (
              <Tag color="processing" icon={<SyncOutlined spin />} style={{ margin: 0 }}>
                AI 上传中
              </Tag>
            );
          }
          if (r.status === 'awaiting_scan') {
            return (
              <Tag color="purple" icon={<ExclamationCircleOutlined />} style={{ margin: 0 }}>
                待扫码验证
              </Tag>
            );
          }
          if (isOfflineFrozen) {
            return (
              <Tooltip title="该平台登录态已失效，定时单已自动冻结保护；扫码续期后将自动错峰补发">
                <Tag color="warning" icon={<PauseCircleOutlined />} style={{ margin: 0 }}>
                  断线已冻结
                </Tag>
              </Tooltip>
            );
          }
          if (r.status === 'queued') {
            return (
              <Tag color="cyan" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>
                {r.scheduled_at ? '错峰排队中' : '即将认领'}
              </Tag>
            );
          }
          if (r.status === 'failed') {
            return (
              <Tag color="error" icon={<WarningOutlined />} style={{ margin: 0 }}>
                执行失败
              </Tag>
            );
          }
          if (r.status === 'succeeded') {
            return (
              <Tag color="success" icon={<CheckCircleOutlined />} style={{ margin: 0 }}>
                {r.publish_mode === 'draft' ? '已存草稿' : '已发布'}
              </Tag>
            );
          }
          if (r.status === 'pending_review') {
            return (
              <Tag color="gold" style={{ margin: 0 }}>
                待审 / 拦截
              </Tag>
            );
          }
          return <Tag style={{ margin: 0 }}>{r.status}</Tag>;
        },
      },
      {
        title: '计划发射 / 完成时间',
        key: 'timing',
        width: 175,
        render: (_, r) => {
          if (r.status === 'queued') {
            if (!r.scheduled_at) {
              return (
                <Text style={{ color: '#38bdf8', fontSize: 12, fontWeight: 600 }}>
                  ⚡ 立即发射（等待车道空闲）
                </Text>
              );
            }
            const tMs = parseCstMs(r.scheduled_at);
            const cd = tMs ? formatCountdown(tMs, nowMs) : null;
            return (
              <Space direction="vertical" size={1}>
                <Text style={{ fontSize: 12, fontFamily: 'monospace' }}>{r.scheduled_at}</Text>
                {cd && (
                  <Text style={{ fontSize: 11, color: cd.overdue ? '#fb923c' : '#94a3b8' }}>
                    {cd.text}
                  </Text>
                )}
              </Space>
            );
          }
          const ts = r.finished_at || r.updated_at;
          return (
            <Space direction="vertical" size={1}>
              <Text style={{ fontSize: 12, fontFamily: 'monospace' }}>
                {ts ? dayjs(ts).format('MM-DD HH:mm') : '—'}
              </Text>
              {r.scheduled_at && (
                <Text type="secondary" style={{ fontSize: 11 }}>
                  原排期 {r.scheduled_at.slice(5)}
                </Text>
              )}
            </Space>
          );
        },
      },
      {
        title: '执行进度 / 原因',
        key: 'progress',
        minWidth: 230,
        render: (_, r) => {
          const text = r.status === 'failed' ? r.error_message || r.step_text : r.step_text;
          return (
            <Tooltip title={text || '—'}>
              <Text
                style={{
                  fontSize: 12,
                  color: r.status === 'failed' ? '#fda4af' : '#cbd5e1',
                  display: 'inline-block',
                  maxWidth: 290,
                }}
                ellipsis
              >
                {text || '—'}
              </Text>
            </Tooltip>
          );
        },
      },
      {
        title: '操作',
        key: 'actions',
        width: 215,
        fixed: 'right',
        render: (_, r) => {
          const isBusy = busyJobId === r.id;
          return (
            <Space size={4} wrap>
              <Button size="small" icon={<EyeOutlined />} onClick={() => setInspectJob(r)}>
                详情
              </Button>
              {r.status === 'queued' && r.scheduled_at && (
                <Popconfirm
                  title="确认提前立即发布这条排期任务？"
                  onConfirm={() => void handleJobAction(r, 'approve', '提前立即发射')}
                >
                  <Button size="small" type="primary" ghost icon={<ThunderboltOutlined />} loading={isBusy}>
                    立即发
                  </Button>
                </Popconfirm>
              )}
              {(r.status === 'queued' || r.status === 'failed' || r.status === 'pending_review') &&
                r.platform === 'xiaohongshu' &&
                r.publish_mode !== 'draft' && (
                  <Tooltip title="自动去除微信/搜一搜站外词，上传到小红书草稿箱，手机 3 秒真机点发布（彻底规避 AI 托管风控）">
                    <Button
                      size="small"
                      icon={<FileTextOutlined />}
                      loading={isBusy}
                      onClick={() => void handleJobAction(r, 'to_draft', '去词转草稿箱')}
                    >
                      转草稿
                    </Button>
                  </Tooltip>
                )}
              {r.status === 'failed' && (
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<PlayCircleOutlined />}
                  loading={isBusy}
                  onClick={() => void handleJobAction(r, 'retry', '重新入队重试')}
                >
                  重试
                </Button>
              )}
              {(r.status === 'queued' || r.status === 'running' || r.status === 'awaiting_scan') && (
                <Popconfirm
                  title={r.status === 'queued' ? '确认取消这条排队任务？' : '确认中止正在执行的任务？'}
                  onConfirm={() => void handleJobAction(r, 'cancel', '取消任务')}
                >
                  <Button size="small" danger ghost icon={<StopOutlined />} loading={isBusy}>
                    {r.status === 'queued' ? '取消' : '中止'}
                  </Button>
                </Popconfirm>
              )}
            </Space>
          );
        },
      },
    ],
    [accountByPlat, busyJobId, handleJobAction, nowMs],
  );

  const inspectedLane = useMemo(
    () => (inspectViolationsPlat ? platformLanes.find((l) => l.platform === inspectViolationsPlat) || null : null),
    [inspectViolationsPlat, platformLanes],
  );

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      {/* 1. 顶部全局队列健康条 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.92), rgba(30, 41, 59, 0.85))',
          border: '1px solid rgba(56, 189, 248, 0.22)',
        }}
      >
        <Row justify="space-between" align="middle" gutter={[12, 10]}>
          <Col>
            <Space wrap size={10}>
              <Text strong style={{ fontSize: 15 }}>
                📋 五平台智能发布队列总控
              </Text>
              <Tag color={overview?.runner_online ? 'success' : 'error'} style={{ margin: 0 }}>
                {overview?.runner_online ? '● 本机执行器在线 · 5 车道并行' : '● 本机执行器离线'}
              </Tag>
              <Tag color="processing" style={{ margin: 0 }}>
                ⚡ 执行中 {summary.running}
              </Tag>
              <Tag color="cyan" style={{ margin: 0 }}>
                ⏰ 排期待发 {summary.queued}
              </Tag>
              <Tag color={summary.failed > 0 ? 'error' : 'default'} style={{ margin: 0 }}>
                ❌ 失败 {summary.failed}
              </Tag>
              <Tag color="success" style={{ margin: 0 }}>
                ✅ 已完成 {summary.succeeded}
              </Tag>
            </Space>
          </Col>
          <Col>
            <Space wrap size={8}>
              <Tooltip title="自动扫描所有在线平台近 7 天掉线失败单与过期积压排期，经防重校验后按黄金时段自动错峰补排">
                <Button
                  size="small"
                  icon={<SyncOutlined />}
                  loading={recovering}
                  onClick={() => void handleRecoverOverdue()}
                >
                  巡检补发断线遗漏
                </Button>
              </Tooltip>
              <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadQueue(false)}>
                刷新队列
              </Button>
            </Space>
          </Col>
        </Row>
      </Card>

      {/* 2. 五平台实时车道卡片（点击任意平台一键筛选下方队列；自动亮灯展示小红书违规作品数） */}
      <Row gutter={[10, 10]}>
        {platformLanes.map((lane) => {
          const selected = platformFilter === lane.platform;
          const nextMs = lane.nextQueued?.scheduled_at ? parseCstMs(lane.nextQueued.scheduled_at) : null;
          const nextCd = nextMs ? formatCountdown(nextMs, nowMs) : null;
          const statusDot =
            lane.health.status === 'healthy'
              ? 'success'
              : lane.health.status === 'expiring_soon'
                ? 'warning'
                : 'error';
          return (
            <Col key={lane.platform} xs={24} sm={12} md={8} lg={8} xl={4} style={{ flex: '1 1 200px', minWidth: 205 }}>
              <Card
                size="small"
                hoverable
                onClick={() => setPlatformFilter((prev) => (prev === lane.platform ? 'all' : lane.platform))}
                style={{
                  borderColor: selected ? lane.accent : `${lane.accent}3d`,
                  background: selected
                    ? `linear-gradient(160deg, ${lane.accent}22, rgba(15, 23, 42, 0.94))`
                    : 'rgba(15, 23, 42, 0.78)',
                  height: '100%',
                  transition: 'all 0.2s ease',
                }}
                styles={{ body: { padding: '10px 12px' } }}
              >
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  <Row justify="space-between" align="middle" wrap={false}>
                    <Space size={6}>
                      <Badge status={statusDot} />
                      <Text strong style={{ color: lane.accent, fontSize: 13 }}>
                        {lane.meta.shortLabel}
                      </Text>
                    </Space>
                    <Text type="secondary" style={{ fontSize: 11 }} ellipsis>
                      {lane.account?.nickname || '未绑定'}
                    </Text>
                  </Row>

                  <Row gutter={6}>
                    <Col span={8}>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>执行中</div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: lane.runningCount > 0 ? '#38bdf8' : '#e2e8f0' }}>
                        {lane.runningCount}
                      </div>
                    </Col>
                    <Col span={8}>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>排期待发</div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: lane.queuedCount > 0 ? '#22d3ee' : '#e2e8f0' }}>
                        {lane.queuedCount}
                      </div>
                    </Col>
                    <Col span={8}>
                      <div style={{ fontSize: 11, color: '#94a3b8' }}>失败</div>
                      <div style={{ fontSize: 16, fontWeight: 700, color: lane.failedCount > 0 ? '#fb7185' : '#64748b' }}>
                        {lane.failedCount}
                      </div>
                    </Col>
                  </Row>

                  <div style={{ fontSize: 11, color: '#94a3b8', minHeight: 18 }}>
                    {lane.nextQueued ? (
                      lane.health.status === 'expired' ? (
                        <Text style={{ color: '#fbbf24', fontSize: 11 }}>
                          ❄️ 离线已冻结 · 待续期补发
                        </Text>
                      ) : lane.nextQueued.scheduled_at ? (
                        <span>
                          下条 <Text style={{ color: '#e2e8f0', fontSize: 11 }}>{lane.nextQueued.scheduled_at.slice(5)}</Text>
                          {nextCd ? ` (${nextCd.text})` : ''}
                        </span>
                      ) : (
                        <Text style={{ color: '#38bdf8', fontSize: 11 }}>⚡ 下一条立即发射</Text>
                      )
                    ) : (
                      <span>当前无待发排期</span>
                    )}
                  </div>

                  <Space size={4} wrap>
                    {lane.flaggedPosts.length > 0 && (
                      <Tag
                        color="error"
                        icon={<WarningOutlined />}
                        style={{ margin: 0, fontSize: 11, cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectViolationsPlat(lane.platform);
                        }}
                      >
                        违规/未通过 {lane.flaggedPosts.length} 篇
                      </Tag>
                    )}
                    {lane.health.status === 'expired' && onRenewPlatform && (
                      <Tag
                        color="warning"
                        style={{ margin: 0, fontSize: 11, cursor: 'pointer' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRenewPlatform(lane.platform);
                        }}
                      >
                        去续期 →
                      </Tag>
                    )}
                  </Space>
                </Space>
              </Card>
            </Col>
          );
        })}
      </Row>

      {/* 3. 小红书合规熔断预警条（仅当队列中仍存在含微信/搜一搜站外引流词的小红书任务时展示） */}
      {summary.xhsRiskyQueued > 0 && (
        <Alert
          type="warning"
          showIcon
          icon={<SafetyCertificateOutlined />}
          message={`🛡️ 小红书合规防护：当前队列中有 ${summary.xhsRiskyQueued} 条小红书任务含「微信/搜一搜/小程序」站外词（服务端已自动熔断保护，不会违规发出）`}
          description={
            <Space direction="vertical" size={8} style={{ width: '100%' }}>
              <Text style={{ fontSize: 12 }}>
                小红书严禁正文/标签/首评出现站外引流词，同时严格检测自动化高频发片与自动抢首评（AI托管笔记）。已默认关闭小红书机器自动首评，推荐一键净化当前队列：
              </Text>
              <Space wrap size={8}>
                <Button
                  size="small"
                  type="primary"
                  icon={<FileTextOutlined />}
                  loading={sanitizingMode === 'draft'}
                  onClick={() => void handleSanitizeXhsQueue('draft')}
                >
                  一键去站外词并转安全草稿箱（推荐·手机3秒点发布）
                </Button>
                <Button
                  size="small"
                  icon={<ClockCircleOutlined />}
                  loading={sanitizingMode === 'stagger_safe'}
                  onClick={() => void handleSanitizeXhsQueue('stagger_safe')}
                >
                  一键去站外词并重排为 ≥8h 低频拟人直发
                </Button>
              </Space>
            </Space>
          }
        />
      )}

      {/* 4. 筛选条 + 实时队列明细表 */}
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[10, 10]} style={{ marginBottom: 12 }}>
          <Col>
            <Segmented
              value={statusTab}
              onChange={(v) => setStatusTab(v as QueueFilterTab)}
              options={[
                { label: `🔥 活跃队列 (${summary.active})`, value: 'active' },
                { label: `⏰ 定时排队 (${summary.queued})`, value: 'queued' },
                { label: `⚡ 执行中 (${summary.running})`, value: 'running' },
                { label: `❌ 失败 (${summary.failed})`, value: 'failed' },
                { label: `✅ 近期已发 (${Math.min(40, summary.succeeded)})`, value: 'succeeded' },
                { label: `📋 全部`, value: 'all' },
              ]}
            />
          </Col>
          <Col>
            <Space wrap size={8}>
              <Select
                size="small"
                style={{ width: 120 }}
                value={platformFilter}
                onChange={(v) => setPlatformFilter(v)}
                options={[
                  { label: '全部平台', value: 'all' },
                  ...PUBLISHER_PLATFORM_ORDER.map((p) => ({
                    label: PUBLISHER_PLATFORM_META[p].shortLabel,
                    value: p,
                  })),
                ]}
              />
              <Select
                size="small"
                style={{ width: 140 }}
                value={gameFilter}
                onChange={setGameFilter}
                showSearch
                optionFilterProp="label"
                options={[
                  { label: '全部游戏', value: 'all' },
                  ...ALL_GAMES.map((g) => ({ label: g.displayName, value: g.gameKey })),
                ]}
              />
              <Input.Search
                size="small"
                allowClear
                placeholder="搜单号/标题/报错"
                style={{ width: 170 }}
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            </Space>
          </Col>
        </Row>

        <Table
          rowKey="id"
          size="small"
          loading={loading}
          columns={columns}
          dataSource={filteredJobs}
          pagination={{ pageSize: 20, showSizeChanger: false, hideOnSinglePage: true }}
          scroll={{ x: 1080 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={statusTab === 'active' ? '当前没有正在执行、排队或失败的发布任务' : '当前筛选下暂无任务'}
              />
            ),
          }}
        />
      </Card>

      {/* 5. 单条任务详情 & 报错排查弹窗 */}
      <Modal
        open={Boolean(inspectJob)}
        onCancel={() => setInspectJob(null)}
        title={
          inspectJob
            ? `发布任务 #${inspectJob.id} · ${PUBLISHER_PLATFORM_META[inspectJob.platform]?.shortLabel} · ${GAME_NAME_MAP.get(inspectJob.game_key) || inspectJob.game_key}`
            : '任务详情'
        }
        footer={
          <Button onClick={() => setInspectJob(null)}>关闭</Button>
        }
        width={680}
      >
        {inspectJob && (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Space wrap>
              <Tag color="blue">状态：{inspectJob.status}</Tag>
              <Tag color="cyan">模式：{inspectJob.publish_mode}</Tag>
              <Tag>排期：{inspectJob.scheduled_at || '立即'}</Tag>
              {inspectJob.published_feed_id && <Tag color="success">作品 ID：{inspectJob.published_feed_id}</Tag>}
            </Space>
            {inspectJob.error_message && (
              <Alert type="error" showIcon message="执行报错" description={inspectJob.error_message} />
            )}
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>当前状态说明：</Text>
              <div>{inspectJob.step_text || '—'}</div>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>标题：</Text>
              <div style={{ fontWeight: 600 }}>{inspectJob.short_title}</div>
            </div>
            <div>
              <Text type="secondary" style={{ fontSize: 12 }}>正文：</Text>
              <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0, maxHeight: 160, overflow: 'auto', fontSize: 12 }}>
                {inspectJob.description || '—'}
              </Paragraph>
            </div>
            {inspectJob.pinned_comment && (
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>首评文案：</Text>
                <div style={{ fontSize: 12 }}>{inspectJob.pinned_comment}</div>
              </div>
            )}
          </Space>
        )}
      </Modal>

      {/* 6. 平台违规 / 未通过作品明细排查弹窗 */}
      <Modal
        open={Boolean(inspectedLane)}
        onCancel={() => setInspectViolationsPlat(null)}
        title={
          inspectedLane
            ? `⚠️ ${inspectedLane.meta.shortLabel}（${inspectedLane.account?.nickname || ''}）异常 / 未通过笔记明细 (${inspectedLane.flaggedPosts.length} 篇)`
            : '违规明细'
        }
        footer={<Button onClick={() => setInspectViolationsPlat(null)}>我知道了</Button>}
        width={760}
      >
        {inspectedLane && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message="小红书合规治理建议（防二次限流）"
              description="切忌 1 分钟内批量删光全部违规笔记！① 提示「推广其他平台」的笔记可点「修改笔记」删除微信/搜一搜后重审恢复推荐；② 提示「AI托管笔记 / 永久仅自己可见」的笔记建议每天慢慢清理 2–3 条；③ 后续小红书队列建议切「安全草稿箱模式」由手机 3 秒点发布。"
            />
            <Table
              rowKey={(r) => r.feed_id || r.title}
              size="small"
              pagination={{ pageSize: 10, hideOnSinglePage: true }}
              dataSource={inspectedLane.flaggedPosts}
              columns={[
                {
                  title: '状态',
                  dataIndex: 'status_label',
                  width: 125,
                  render: (v: string) => <Tag color="error">{v}</Tag>,
                },
                {
                  title: '标题',
                  dataIndex: 'title',
                  render: (v: string, r) => (
                    <div>
                      <div style={{ fontWeight: 500 }}>{v || '（无标题）'}</div>
                      {r.description && (
                        <Text type="secondary" style={{ fontSize: 11 }}>
                          {r.description}
                        </Text>
                      )}
                    </div>
                  ),
                },
                {
                  title: '曝光/播放',
                  dataIndex: 'play_count',
                  width: 90,
                  align: 'right',
                  render: (v: number) => (v || 0).toLocaleString(),
                },
                {
                  title: '发布时间',
                  dataIndex: 'create_time',
                  width: 120,
                  render: (v: number) => (v ? dayjs(v).format('MM-DD HH:mm') : '—'),
                },
              ]}
            />
          </Space>
        )}
      </Modal>
    </Space>
  );
}
