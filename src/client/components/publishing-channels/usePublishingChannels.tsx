/**
 * 发布通道控制台核心状态与业务操作 Hook（账号轮询、母片矩阵聚合、AI 改写、错峰发射、审阅与删除）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Form, Space, Tag, Typography, message, notification } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../../shared/channel-session-health';
import { ALL_GAMES } from '../../../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  type CopyAngle,
  type CopyLintResult,
} from '../../../shared/publishing-copy-lint';
import { evaluateContentUaSuitability } from '../../../shared/publishing-executive-summary';
import {
  PUBLISHER_PLATFORM_META,
  PUBLISHER_PLATFORM_ORDER,
  type PromoCreativeRecord,
  type PublisherMediaType,
  type PublisherPlatform,
  type PublishingDigestResponse,
  type WxChannelsAccountRecord,
  type WxChannelsJobStatus,
  type WxChannelsOverviewResponse,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../../shared/publishing';
import {
  diffJobTransitions,
  isActivePublishStatus,
} from '../../../shared/publishing-async-state';
import {
  computeContentPipelineAnalytics,
  pickPreferredPlatformJob,
  type ContentPerfTier,
  type PiecePlatformPerf,
} from '../../../shared/publishing-content-analytics';
import { fetchJson } from '../../fetchJson';
import {
  buildTier0PlatformDraft,
  JOB_STATUS_META,
  type ContentPieceRow,
  type DraftEditState,
  type GeneratedCopyResponse,
  type PublishingChannelsAutoPanelProps,
  type StaggerPreviewResponse,
} from './helpers';

const { Text } = Typography;

export function usePublishingChannels({
  gameKey,
  onSelectGame,
  onContentChanged,
  initialRenewPlatform,
  onHandledRenewPlatform,
  onOpenQueue,
}: PublishingChannelsAutoPanelProps) {
  const [notifyApi, notifyContextHolder] = notification.useNotification();
  const [overview, setOverview] = useState<WxChannelsOverviewResponse | null>(null);
  const [creatives, setCreatives] = useState<PromoCreativeRecord[]>([]);
  const [digest, setDigest] = useState<PublishingDigestResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const [pieceFilter, setPieceFilter] = useState<'all' | 'pending' | 'missing' | 'published' | 'warning'>('all');
  const [pieceSort, setPieceSort] = useState<'effect' | 'plays' | 'engagement' | 'default'>('effect');
  const [directionFilter, setDirectionFilter] = useState<string | null>(null);
  const [accountsExpanded, setAccountsExpanded] = useState(false);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [editsById, setEditsById] = useState<Record<number, DraftEditState>>({});

  // 异步并行发片体验：待确认自动弹窗开关 + 本会话已完成回执列表 + 状态变更追踪
  const [autoPopOnVerify, setAutoPopOnVerify] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('ga_pub_auto_pop_verify');
      return saved === null ? true : saved !== '0';
    } catch {
      return true;
    }
  });
  const [recentSessionResults, setRecentSessionResults] = useState<WxChannelsPublishJobRecord[]>([]);
  const [pollingKick, setPollingKick] = useState(0);
  const prevJobStatusesRef = useRef<Map<number, WxChannelsJobStatus> | null>(null);
  const autoPoppedIdsRef = useRef<Set<number>>(new Set());
  const recentDispatchUntilRef = useRef<number>(0);

  // 右侧清爽单平台编辑/审核抽屉
  const [drawerJobId, setDrawerJobId] = useState<number | null>(null);
  const [copyAngle, setCopyAngle] = useState<CopyAngle>('auto');
  const [copyRationaleById, setCopyRationaleById] = useState<Record<number, string>>({});
  const [rewritingJobId, setRewritingJobId] = useState<number | null>(null);
  const [savingDraftJobId, setSavingDraftJobId] = useState<number | null>(null);
  const [rewritingAll, setRewritingAll] = useState(false);
  // 全屏视频/图集快速预览弹窗
  const [previewPiece, setPreviewPiece] = useState<ContentPieceRow | null>(null);
  // 实时执行 / 高清二维码扫码 / 回执截图弹窗
  const [activeModalJobId, setActiveModalJobId] = useState<number | null>(null);
  const [activeModalJob, setActiveModalJob] = useState<WxChannelsPublishJobRecord | null>(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [smsCodeInput, setSmsCodeInput] = useState('');
  const [smsSending, setSmsSending] = useState(false);
  const [smsSubmitting, setSmsSubmitting] = useState(false);

  // 手动新建发布单弹窗
  const [createOpen, setCreateOpen] = useState(false);
  const [createSaving, setCreateSaving] = useState(false);
  const [createForm] = Form.useForm();

  // 智能错峰排期预演与发射台弹窗（支持当前游戏 / 全工作室跨游戏穿插 + 2h/4h/6h 间隔）
  const [staggerModalOpen, setStaggerModalOpen] = useState(false);
  const [staggerScope, setStaggerScope] = useState<'current_game' | 'all_pending'>('all_pending');
  const [staggerHoursChoice, setStaggerHoursChoice] = useState<2 | 4 | 6>(4);
  const [staggerPreviewLoading, setStaggerPreviewLoading] = useState(false);
  const [staggerPreview, setStaggerPreview] = useState<StaggerPreviewResponse | null>(null);
  const [staggerPreviewError, setStaggerPreviewError] = useState<string | null>(null);

  const uiFocusRef = useRef({
    activeModalJobId: null as number | null,
    drawerJobId: null as number | null,
    createOpen: false,
    autoPopOnVerify: true,
  });
  uiFocusRef.current = { activeModalJobId, drawerJobId, createOpen, autoPopOnVerify };

  const handleToggleAutoPop = (checked: boolean) => {
    setAutoPopOnVerify(checked);
    try {
      window.localStorage.setItem('ga_pub_auto_pop_verify', checked ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => {
    prevJobStatusesRef.current = null;
    autoPoppedIdsRef.current.clear();
    setRecentSessionResults([]);
  }, [gameKey]);

  const currentGame = useMemo(
    () => ALL_GAMES.find((g) => g.gameKey === gameKey),
    [gameKey],
  );
  const gameDisplayName = currentGame?.displayName || gameKey;

  const loadOverview = useCallback(async (opts?: { silent?: boolean }) => {
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const [ovRes, crRes, digestRes] = await Promise.all([
        fetchJson<WxChannelsOverviewResponse>(
          `/api/publishing/channels/overview?game_key=${encodeURIComponent(gameKey)}`,
        ),
        fetchJson<{ ok: boolean; creatives: PromoCreativeRecord[] }>(
          `/api/publishing/creatives?game_key=${encodeURIComponent(gameKey)}&limit=100`,
        ).catch(() => ({ ok: true, creatives: [] as PromoCreativeRecord[] })),
        silent
          ? Promise.resolve(undefined)
          : fetchJson<PublishingDigestResponse>(
              `/api/publishing/digest?game_key=${encodeURIComponent(gameKey)}&days=30`,
            ).catch(() => null),
      ]);
      const jobs = ovRes.jobs || [];

      // 对比状态跃迁：自动提醒完成/失败，并在遇到扫码或短信确认时非侵入式弹出确认队列
      if (prevJobStatusesRef.current === null) {
        prevJobStatusesRef.current = new Map(jobs.map((j) => [j.id, j.status]));
      } else {
        const transitions = diffJobTransitions(prevJobStatusesRef.current, jobs);
        const nextMap = new Map(prevJobStatusesRef.current);
        for (const j of jobs) {
          nextMap.set(j.id, j.status);
          if (j.status !== 'awaiting_scan') {
            autoPoppedIdsRef.current.delete(j.id);
            notifyApi.destroy(`verify_${j.id}`);
          }
        }
        prevJobStatusesRef.current = nextMap;

        for (const job of transitions.newlyAwaitingScan) {
          const plat = (job.platform || 'wx_channels') as PublisherPlatform;
          const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
          const isSms =
            Boolean(job.scan_hint?.includes('[SMS]')) ||
            /短信验证|获取验证码/.test(`${job.step_text || ''} ${job.scan_hint || ''}`);
          notifyApi.warning({
            key: `verify_${job.id}`,
            message: `📱 ${meta.label} 需要${isSms ? '短信验证码' : '扫码确认'} (#${job.id})`,
            description: job.scan_hint || job.step_text || '确认后将继续在后台自动发布，其余平台不受影响。',
            duration: 0,
            btn: (
              <Button
                type="primary"
                size="small"
                onClick={() => {
                  notifyApi.destroy(`verify_${job.id}`);
                  setActiveModalJobId(job.id);
                }}
              >
                立即确认
              </Button>
            ),
          });
          const focus = uiFocusRef.current;
          if (
            focus.autoPopOnVerify &&
            focus.activeModalJobId === null &&
            focus.drawerJobId === null &&
            !focus.createOpen &&
            !autoPoppedIdsRef.current.has(job.id)
          ) {
            autoPoppedIdsRef.current.add(job.id);
            setActiveModalJobId(job.id);
          }
        }

        if (transitions.newlySucceeded.length > 0 || transitions.newlyFailed.length > 0) {
          const finished = [...transitions.newlySucceeded, ...transitions.newlyFailed];
          setRecentSessionResults((prev) => {
            const seen = new Set(finished.map((j) => j.id));
            return [...finished, ...prev.filter((p) => !seen.has(p.id))].slice(0, 8);
          });
        }

        for (const job of transitions.newlySucceeded) {
          const plat = (job.platform || 'wx_channels') as PublisherPlatform;
          const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
          notifyApi.success({
            message: `✅ ${meta.label} 发表成功 (#${job.id})`,
            description: job.short_title || job.step_text || '已自动完成发布',
            duration: 8,
            btn: (
              <Button size="small" type="link" onClick={() => setActiveModalJobId(job.id)}>
                查看后台回执
              </Button>
            ),
          });
        }

        for (const job of transitions.newlyFailed) {
          const plat = (job.platform || 'wx_channels') as PublisherPlatform;
          const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
          notifyApi.error({
            message: `❌ ${meta.label} 执行失败 (#${job.id})`,
            description: job.error_message || job.step_text || '请查看现场截图并重试',
            duration: 12,
            btn: (
              <Button size="small" danger onClick={() => setActiveModalJobId(job.id)}>
                查看现场
              </Button>
            ),
          });
        }
      }

      setOverview(ovRes);
      setCreatives(crRes.creatives || []);
      if (digestRes !== undefined) {
        setDigest(digestRes);
      }
      setEditsById((prev) => {
        const next = { ...prev };
        for (const j of jobs) {
          if (j.action !== 'publish_video') continue;
          if (!next[j.id]) {
            next[j.id] = {
              short_title: j.short_title,
              description: j.description,
              tagsText: (j.tags || []).join(' '),
              pinned_comment: j.pinned_comment || '',
              publish_mode: j.publish_mode === 'schedule' ? 'schedule' : 'publish_now',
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
      if (!silent) {
        message.error(err instanceof Error ? err.message : '加载内容传播管线失败');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [gameKey, currentGame?.displayName, notifyApi]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const hasActiveBackgroundJobs = useMemo(
    () => (overview?.jobs || []).some((j) => isActivePublishStatus(j.status)),
    [overview?.jobs],
  );

  // 只要存在排队中 / 并行上传中 / 待人工确认的后台任务，自动静默 3s 轮询刷新矩阵与推送通知（绝不打断编辑态）
  useEffect(() => {
    const shouldPoll = hasActiveBackgroundJobs || Date.now() < recentDispatchUntilRef.current;
    if (!shouldPoll) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = async () => {
      if (cancelled) return;
      await loadOverview({ silent: true });
      if (!cancelled) {
        timer = setTimeout(() => void tick(), 3000);
      }
    };

    timer = setTimeout(() => void tick(), 2500);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [hasActiveBackgroundJobs, pollingKick, loadOverview]);

  // 轮询弹窗中正在运行的任务（含实时无损 PNG 二维码与步骤回执）
  useEffect(() => {
    setSmsCodeInput('');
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
          void loadOverview({ silent: true });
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

  const videoJobs = useMemo(
    () => (overview?.jobs || []).filter((j) => j.action === 'publish_video'),
    [overview],
  );

  // ── 核心：把散落任务 + 创意资产按「每一支母片」聚合成「母片 × 四平台矩阵」──────
  const contentPieces = useMemo<ContentPieceRow[]>(() => {
    const map = new Map<string, ContentPieceRow>();

    // 1) 先用 promo_creatives 中具备可预览直链的成片/图集初始化母片行
    for (const c of creatives) {
      if (!c.preview_url || !c.preview_url.trim()) continue;
      const isImages = c.format === 'image_card';
      const key = c.creative_id;
      map.set(key, {
        piece_key: key,
        creative_id: c.creative_id,
        raw_creative_id: c.creative_id,
        has_creative_record: true,
        title: c.title || c.creative_id,
        summary: c.script_summary || '',
        hook_type: c.hook_type || '',
        media_type: isImages ? 'images' : 'video',
        video_url: isImages ? '' : c.preview_url,
        cover_url: isImages ? c.preview_url : '',
        image_urls: isImages ? [c.preview_url] : [],
        creative_status: c.status || 'fresh',
        applicable_platforms: isImages ? ['xiaohongshu'] : PUBLISHER_PLATFORM_ORDER,
        jobs_by_platform: {},
        all_job_ids: [],
        active_job_ids: [],
        latest_updated_at: c.updated_at || c.created_at || 0,
      });
    }

    // 2) 将所有发片单按 creative_id 合并挂载到对应母片的各平台槽位（按执行中 > 已发 > 待批准 > 失败优先级选取，绝不被误建草稿覆盖已发状态）
    const sortedJobs = [...videoJobs].sort((a, b) => b.id - a.id);
    for (const j of sortedJobs) {
      const p = (j.platform || 'wx_channels') as PublisherPlatform;
      const key = j.creative_id || `job_${j.id}`;
      let piece = map.get(key);
      if (!piece) {
        const isImages = j.media_type === 'images';
        piece = {
          piece_key: key,
          creative_id: j.creative_id || key,
          raw_creative_id: j.creative_id || '',
          has_creative_record: false,
          title: j.short_title || j.creative_id || `内容 #${j.id}`,
          summary: j.description || '',
          hook_type: '',
          media_type: isImages ? 'images' : 'video',
          video_url: j.video_url || '',
          cover_url: j.cover_url || j.image_urls?.[0] || '',
          image_urls: j.image_urls || [],
          creative_status: 'fresh',
          applicable_platforms: isImages ? ['xiaohongshu'] : PUBLISHER_PLATFORM_ORDER,
          jobs_by_platform: {},
          all_job_ids: [],
          active_job_ids: [],
          latest_updated_at: j.updated_at || j.created_at || 0,
        };
        map.set(key, piece);
      } else {
        if (!piece.video_url && j.video_url) piece.video_url = j.video_url;
        if (!piece.cover_url && j.cover_url) piece.cover_url = j.cover_url;
        if (j.image_urls?.length > piece.image_urls.length) piece.image_urls = j.image_urls;
        if (j.updated_at > piece.latest_updated_at) piece.latest_updated_at = j.updated_at;
      }

      piece.all_job_ids.push(j.id);
      if (j.status === 'running' || j.status === 'awaiting_scan') {
        piece.active_job_ids.push(j.id);
      }
      piece.jobs_by_platform[p] = pickPreferredPlatformJob(piece.jobs_by_platform[p], j);
    }

    // 按优先级排序：赢家母片 / 视频优先 / 最新更新优先
    return Array.from(map.values()).sort((a, b) => {
      if (a.media_type !== b.media_type) return a.media_type === 'video' ? -1 : 1;
      const aWin = a.creative_status === 'winning' ? 1 : 0;
      const bWin = b.creative_status === 'winning' ? 1 : 0;
      if (aWin !== bWin) return bWin - aWin;
      return b.latest_updated_at - a.latest_updated_at;
    });
  }, [creatives, videoJobs]);

  // 统计全局分发汇总数
  const matrixStats = useMemo(() => {
    let publishedSlots = 0;
    let pendingSlots = 0;
    let runningSlots = 0;
    let missingSlots = 0;
    const allPendingJobIds: number[] = [];

    for (const piece of contentPieces) {
      for (const plat of piece.applicable_platforms) {
        const j = piece.jobs_by_platform[plat];
        if (!j) {
          missingSlots += 1;
        } else if (j.status === 'succeeded') {
          publishedSlots += 1;
        } else if (j.status === 'pending_review') {
          pendingSlots += 1;
          allPendingJobIds.push(j.id);
        } else if (['queued', 'running', 'awaiting_scan'].includes(j.status)) {
          runningSlots += 1;
        } else {
          missingSlots += 1;
        }
      }
    }
    return {
      totalPieces: contentPieces.length,
      publishedSlots,
      pendingSlots,
      runningSlots,
      missingSlots,
      allPendingJobIds,
    };
  }, [contentPieces]);

  const pipelineAnalytics = useMemo(
    () =>
      computeContentPipelineAnalytics({
        pieces: contentPieces,
        accounts: overview?.accounts || [],
        codeBackfills: digest?.code_backfills || [],
        creativeRankings: digest?.creative_rankings || [],
        creatives,
      }),
    [contentPieces, overview?.accounts, digest, creatives],
  );

  const visiblePieces = useMemo(() => {
    const filtered = contentPieces.filter((piece) => {
      const perf = pipelineAnalytics.piecePerfByKey[piece.piece_key];
      if (directionFilter && perf?.direction_key !== directionFilter) return false;
      const jobs = piece.applicable_platforms.map((p) => piece.jobs_by_platform[p]);
      if (pieceFilter === 'pending') return jobs.some((j) => j?.status === 'pending_review');
      if (pieceFilter === 'missing') return jobs.some((j) => !j || j.status === 'failed' || j.status === 'cancelled');
      if (pieceFilter === 'published') return jobs.some((j) => j?.status === 'succeeded');
      if (pieceFilter === 'warning') return (perf?.warnings.length || 0) > 0;
      return true;
    });
    if (pieceSort === 'effect') {
      return [...filtered].sort((a, b) => {
        const pa = pipelineAnalytics.piecePerfByKey[a.piece_key];
        const pb = pipelineAnalytics.piecePerfByKey[b.piece_key];
        if ((pb?.total_attributed_users || 0) !== (pa?.total_attributed_users || 0)) {
          return (pb?.total_attributed_users || 0) - (pa?.total_attributed_users || 0);
        }
        if ((pb?.composite_score || 0) !== (pa?.composite_score || 0)) {
          return (pb?.composite_score || 0) - (pa?.composite_score || 0);
        }
        if ((pb?.total_plays || 0) !== (pa?.total_plays || 0)) {
          return (pb?.total_plays || 0) - (pa?.total_plays || 0);
        }
        return (b.latest_updated_at || 0) - (a.latest_updated_at || 0);
      });
    }
    if (pieceSort === 'plays') {
      return [...filtered].sort((a, b) => {
        const pa = pipelineAnalytics.piecePerfByKey[a.piece_key];
        const pb = pipelineAnalytics.piecePerfByKey[b.piece_key];
        if ((pb?.total_plays || 0) !== (pa?.total_plays || 0)) {
          return (pb?.total_plays || 0) - (pa?.total_plays || 0);
        }
        if ((pb?.total_engagements || 0) !== (pa?.total_engagements || 0)) {
          return (pb?.total_engagements || 0) - (pa?.total_engagements || 0);
        }
        return (b.latest_updated_at || 0) - (a.latest_updated_at || 0);
      });
    }
    if (pieceSort === 'engagement') {
      return [...filtered].sort((a, b) => {
        const pa = pipelineAnalytics.piecePerfByKey[a.piece_key];
        const pb = pipelineAnalytics.piecePerfByKey[b.piece_key];
        const ra = pa?.engagement_rate ?? -1;
        const rb = pb?.engagement_rate ?? -1;
        if (rb !== ra) return rb - ra;
        if ((pb?.total_engagements || 0) !== (pa?.total_engagements || 0)) {
          return (pb?.total_engagements || 0) - (pa?.total_engagements || 0);
        }
        return (pb?.total_plays || 0) - (pa?.total_plays || 0);
      });
    }
    return filtered;
  }, [contentPieces, pieceFilter, pieceSort, directionFilter, pipelineAnalytics]);

  const drawerJob = useMemo(
    () => videoJobs.find((j) => j.id === drawerJobId) || null,
    [videoJobs, drawerJobId],
  );

  const drawerJobPerf = useMemo<PiecePlatformPerf | null>(() => {
    if (!drawerJob) return null;
    const plat = (drawerJob.platform || 'wx_channels') as PublisherPlatform;
    for (const piece of contentPieces) {
      if (piece.jobs_by_platform[plat]?.id === drawerJob.id) {
        return pipelineAnalytics.piecePerfByKey[piece.piece_key]?.platforms[plat] || null;
      }
    }
    return null;
  }, [drawerJob, contentPieces, pipelineAnalytics]);

  const activePreviewPiece = useMemo(
    () =>
      previewPiece
        ? contentPieces.find((p) => p.piece_key === previewPiece.piece_key) || previewPiece
        : null,
    [previewPiece, contentPieces],
  );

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

  const awaitingScanJobs = useMemo(
    () => (overview?.jobs || []).filter((j) => j.status === 'awaiting_scan'),
    [overview?.jobs],
  );

  const activeModalPlatformMeta = useMemo(() => {
    const p = (activeModalJob?.platform || 'wx_channels') as PublisherPlatform;
    return PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
  }, [activeModalJob?.platform]);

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
      recentDispatchUntilRef.current = Date.now() + 20_000;
      setPollingKick((n) => n + 1);
      if (action === 'bind_login') {
        // 扫码绑定由用户主动等待二维码，保留立即弹窗
        setActiveModalJobId(res.job.id);
      } else {
        message.success(`已提交后台同步 ${meta.label} 账号数据，完成后自动刷新`);
      }
      await loadOverview({ silent: true });
    } catch (err) {
      message.error(err instanceof Error ? err.message : `发起${meta.label}任务失败`);
    }
  };

  // 支持从全局顶部健康栏一键跳转到指定平台发起「主动扫码续期」
  const handledRenewRef = useRef<string | null>(null);
  useEffect(() => {
    if (!initialRenewPlatform || !overview) return;
    const token = `${initialRenewPlatform}_${overview.runner_online}`;
    if (handledRenewRef.current === token) return;
    handledRenewRef.current = token;
    setAccountsExpanded(true);
    if (overview.runner_online) {
      void handleTriggerAccountAction(initialRenewPlatform, 'bind_login');
    } else {
      message.warning('本机执行器暂未在线，请确认 Mac 端 cn.luckygua.release-runner 运行后再扫码续期');
    }
    onHandledRenewPlatform?.();
  }, [initialRenewPlatform, overview]);

  /** 点击空白平台格子 → 1 秒按该平台原生算法生成顶级文案、标题与口令码并打开右侧抽屉 */
  const handleScheduleSinglePlatform = async (piece: ContentPieceRow, platform: PublisherPlatform) => {
    const key = `${piece.piece_key}::${platform}`;
    setBusyKey(key);
    try {
      const payload = await buildTier0PlatformDraft(
        piece,
        platform,
        gameDisplayName,
        gameKey,
        currentGame?.wechatAppId || '',
        { preferFast: true },
      );
      const res = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        '/api/publishing/channels/jobs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok || !res.job) throw new Error(res.error || '排入平台失败');
      if (res.job.status === 'succeeded') {
        message.info(`「${PUBLISHER_PLATFORM_META[platform].shortLabel}」已有已发记录（#${res.job.id}），已为你同步最新已发状态`);
      } else {
        message.success(`已为「${PUBLISHER_PLATFORM_META[platform].shortLabel}」生成标题、正文与首评`);
      }
      await loadOverview();
      setDrawerJobId(res.job.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '排入平台失败');
    } finally {
      setBusyKey(null);
    }
  };

  /** 统一计算一条母片在全平台的发片计划：区分「已正式发布（防重受保护）」「执行/排队中」「本次一键可派发（含未排期+待批准+失败+已存草稿）」 */
  const computePiecePublishPlan = (piece: ContentPieceRow) => {
    const publishedPlats: PublisherPlatform[] = [];
    const activePlats: PublisherPlatform[] = [];
    const publishablePlats: PublisherPlatform[] = [];
    const missingPlats: PublisherPlatform[] = [];
    const failedPlats: PublisherPlatform[] = [];

    for (const plat of piece.applicable_platforms) {
      const job = piece.jobs_by_platform[plat];
      if (!job) {
        missingPlats.push(plat);
        publishablePlats.push(plat);
      } else if (job.status === 'succeeded' && job.publish_mode !== 'draft') {
        publishedPlats.push(plat);
      } else if (['queued', 'running', 'awaiting_scan'].includes(job.status)) {
        activePlats.push(plat);
      } else {
        if (job.status === 'failed') failedPlats.push(plat);
        publishablePlats.push(plat);
      }
    }

    return {
      publishedPlats,
      activePlats,
      publishablePlats,
      missingPlats,
      failedPlats,
      totalApp: piece.applicable_platforms.length,
    };
  };

  /** 一键全平台发（单次原子调用）：后端 4 层防重闸门自动跳过已发/官方库已存在/执行中平台，自动为缺失平台生成 S 级原生文案并并行派发剩余全部平台 */
  const handlePublishAllForPiece = async (
    piece: ContentPieceRow,
    opts?: { closePreviewModal?: boolean },
  ) => {
    setBusyKey(`publish_all_${piece.piece_key}`);
    try {
      const res = await fetchJson<{
        ok: boolean;
        launched_count?: number;
        skipped_published_count?: number;
        skipped_active_count?: number;
        launched?: Array<{ platform: PublisherPlatform; platform_label: string; job_id: number; created_new: boolean }>;
        skipped_published?: Array<{ platform: PublisherPlatform; platform_label: string; reason: string }>;
        skipped_active?: Array<{ platform: PublisherPlatform; platform_label: string; reason: string }>;
        failed_platforms?: Array<{ platform: PublisherPlatform; platform_label: string; error: string }>;
        summary_text?: string;
        error?: string;
      }>('/api/publishing/channels/pieces/publish-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: gameKey,
          creative_id: piece.raw_creative_id || piece.creative_id,
          media_type: piece.media_type,
          video_url: piece.video_url,
          cover_url: piece.cover_url,
          image_urls: piece.image_urls,
          title: piece.title,
          summary: piece.summary,
        }),
      });
      if (!res.ok) throw new Error(res.error || '一键全平台发失败');
      if ((res.launched_count || 0) > 0) {
        recentDispatchUntilRef.current = Date.now() + 25_000;
        setPollingKick((n) => n + 1);
        message.success(res.summary_text || `🚀 已一键派发 ${res.launched_count} 个未发平台进入并行队列`);
        if (opts?.closePreviewModal) {
          setPreviewPiece(null);
        }
      } else {
        message.info(res.summary_text || '🛡️ 所有平台均已发布或正在执行，防重保护已自动拦截');
      }
      await loadOverview({ silent: true });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '一键全平台发失败');
    } finally {
      setBusyKey(null);
    }
  };

  /** 在右侧抽屉内调用 DeepSeek AI 顶配发行文案引擎实时重写单条任务并自动保存 */
  const handleAiRewriteJob = async (
    job: WxChannelsPublishJobRecord,
    angle: CopyAngle = copyAngle,
    preferFast = false,
  ) => {
    const plat = (job.platform || 'wx_channels') as PublisherPlatform;
    const matchedPiece = contentPieces.find(
      (p) => p.creative_id === job.creative_id || p.jobs_by_platform[plat]?.id === job.id,
    );
    setRewritingJobId(job.id);
    try {
      const gen = await fetchJson<GeneratedCopyResponse>('/api/publishing/channels/copy/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          game_key: gameKey,
          platform: plat,
          creative_id: job.creative_id,
          media_type: job.media_type,
          piece_title: matchedPiece?.title || job.short_title,
          piece_summary: matchedPiece?.summary || '',
          current_title: editsById[job.id]?.short_title ?? job.short_title,
          current_description: editsById[job.id]?.description ?? job.description,
          gift_code: job.gift_code,
          angle,
          prefer_fast: preferFast,
        }),
      });
      if (!gen.ok) throw new Error(gen.error || 'AI 文案生成失败');

      const nextEdit: DraftEditState = {
        short_title: gen.short_title,
        description: gen.description,
        tagsText: (gen.tags || []).join(' '),
        pinned_comment: gen.pinned_comment || '',
        publish_mode: editsById[job.id]?.publish_mode === 'schedule' ? 'schedule' : 'publish_now',
        scheduled_at:
          editsById[job.id]?.scheduled_at ||
          job.scheduled_at ||
          dayjs().add(2, 'hour').startOf('hour').format('YYYY-MM-DD HH:mm'),
        mount_minigame_name: editsById[job.id]?.mount_minigame_name ?? job.mount_minigame_name ?? '',
        require_minigame_mount: editsById[job.id]?.require_minigame_mount ?? Boolean(job.require_minigame_mount),
        declare_original: editsById[job.id]?.declare_original ?? Boolean(job.declare_original),
      };
      setEditsById((prev) => ({ ...prev, [job.id]: nextEdit }));
      setCopyRationaleById((prev) => ({
        ...prev,
        [job.id]: `${gen.rationale}（引擎：${gen.model} · 体检 ${gen.lint.score}分/${gen.lint.grade}级）`,
      }));

      // 自动持久化到后端草稿，防刷新丢失
      await fetchJson<{ ok: boolean }>(`/api/publishing/channels/jobs/${job.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          short_title: gen.short_title,
          description: gen.description,
          tags: gen.tags,
          gift_code: gen.gift_code,
          pinned_comment: gen.pinned_comment,
        }),
      });
      message.success(
        `已重写 #${job.id} 文案（合规检查 ${gen.lint.score}分）并自动保存`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'AI 重写文案失败');
    } finally {
      setRewritingJobId(null);
    }
  };

  /** 仅保存右侧抽屉里的手动文案修改，不立刻派发执行器 */
  const handleSaveDraft = async (job: WxChannelsPublishJobRecord) => {
    const edit = editsById[job.id];
    if (!edit) return;
    setSavingDraftJobId(job.id);
    try {
      const parsedTags = edit.tagsText
        .split(/[\s,，#]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        `/api/publishing/channels/jobs/${job.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            publish_mode: edit.publish_mode,
            scheduled_at: edit.publish_mode === 'schedule' ? edit.scheduled_at : '',
            short_title: edit.short_title,
            description: edit.description,
            tags: parsedTags,
            pinned_comment: edit.pinned_comment,
            mount_minigame_name: edit.mount_minigame_name,
            require_minigame_mount: edit.require_minigame_mount,
            declare_original: edit.declare_original,
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success(`已保存 #${job.id} 文案草稿`);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingDraftJobId(null);
    }
  };

  /** 一键把当前所有待审任务中低于 S 级的文案按顶级平台原生标准洗稿升级 */
  const handleRewriteAllPending = async () => {
    const targets = videoJobs.filter((j) => j.status === 'pending_review');
    if (!targets.length) {
      message.info('当前没有待审任务需要洗稿');
      return;
    }
    setRewritingAll(true);
    try {
      let updated = 0;
      for (const job of targets) {
        const plat = (job.platform || 'wx_channels') as PublisherPlatform;
        const matchedPiece = contentPieces.find(
          (p) => p.creative_id === job.creative_id || p.jobs_by_platform[plat]?.id === job.id,
        );
        const gen = await fetchJson<GeneratedCopyResponse>('/api/publishing/channels/copy/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_key: gameKey,
            platform: plat,
            creative_id: job.creative_id,
            media_type: job.media_type,
            piece_title: matchedPiece?.title || job.short_title,
            piece_summary: matchedPiece?.summary || '',
            gift_code: job.gift_code,
            angle: 'auto',
            prefer_fast: true,
          }),
        });
        if (gen.ok && gen.short_title && gen.description) {
          await fetchJson<{ ok: boolean }>(`/api/publishing/channels/jobs/${job.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              short_title: gen.short_title,
              description: gen.description,
              tags: gen.tags,
              gift_code: gen.gift_code,
              pinned_comment: gen.pinned_comment,
            }),
          });
          setEditsById((prev) => ({
            ...prev,
            [job.id]: {
              ...(prev[job.id] || {
                publish_mode: job.publish_mode === 'schedule' ? 'schedule' : 'publish_now',
                scheduled_at: job.scheduled_at || '',
                mount_minigame_name: job.mount_minigame_name || '',
                require_minigame_mount: Boolean(job.require_minigame_mount),
                declare_original: Boolean(job.declare_original),
              }),
              short_title: gen.short_title,
              description: gen.description,
              tagsText: (gen.tags || []).join(' '),
              pinned_comment: gen.pinned_comment || '',
            },
          }));
          updated += 1;
        }
      }
      message.success(`已优化 ${updated} 条待审文案`);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量洗稿失败');
    } finally {
      setRewritingAll(false);
    }
  };

  /** 预演智能错峰排期（纯只读：展示 4 层防重拦截结果 + 跨游戏穿插顺序 + 每条精确 CST 发射时间） */
  const loadStaggerPreview = useCallback(
    async (scope: 'current_game' | 'all_pending', hours: 2 | 4 | 6, selectedJobIds?: number[]) => {
      setStaggerPreviewLoading(true);
      setStaggerPreviewError(null);
      try {
        const ids = selectedJobIds ?? matrixStats.allPendingJobIds;
        if (scope === 'current_game' && ids.length === 0) {
          setStaggerPreview({
            ok: true,
            total_selected: 0,
            approved_count: 0,
            stagger_hours: hours,
            now_cst: dayjs().format('YYYY-MM-DD HH:mm'),
            assignments: [],
            skipped_duplicates: [],
            per_platform_summary: [],
          });
          return;
        }
        const res = await fetchJson<StaggerPreviewResponse>('/api/publishing/channels/jobs/preview-stagger', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            scope === 'all_pending'
              ? { scope: 'all_pending', stagger_hours: hours, skip_duplicate_titles: true }
              : { scope: 'selected', job_ids: ids, stagger_hours: hours, skip_duplicate_titles: true },
          ),
        });
        if (!res.ok) throw new Error(res.error || '加载排期预演失败');
        setStaggerPreview(res);
      } catch (err) {
        setStaggerPreviewError(err instanceof Error ? err.message : '加载排期预演失败');
        setStaggerPreview(null);
      } finally {
        setStaggerPreviewLoading(false);
      }
    },
    [matrixStats.allPendingJobIds],
  );

  const handleOpenStaggerModal = () => {
    const initialScope: 'current_game' | 'all_pending' =
      matrixStats.allPendingJobIds.length > 0 ? 'current_game' : 'all_pending';
    setStaggerScope(initialScope);
    setStaggerHoursChoice(4);
    setStaggerModalOpen(true);
    void loadStaggerPreview(initialScope, 4, matrixStats.allPendingJobIds);
  };

  /** 一键批准某支母片所有待审平台（或全局全部待审，支持智能错峰防判重） */
  const handleBatchApprove = async (
    jobIds: number[],
    label: string,
    opts?: { staggerHours?: number; skipDuplicateTitles?: boolean; scope?: 'selected' | 'all_pending' },
  ) => {
    const scope = opts?.scope === 'all_pending' ? 'all_pending' : 'selected';
    if (scope === 'selected' && !jobIds.length) {
      message.info('当前没有待批准的发片单');
      return;
    }
    setBatchSubmitting(true);
    try {
      const staggerHours = Number(opts?.staggerHours || 0);
      const res = await fetchJson<{
        ok: boolean;
        approved?: number;
        skipped_duplicates?: Array<{ id: number; platform: string; short_title: string; reason: string }>;
        stagger_hours?: number;
        jobs?: WxChannelsPublishJobRecord[];
        error?: string;
      }>('/api/publishing/channels/jobs/approve-batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope,
          job_ids: scope === 'all_pending' ? undefined : jobIds,
          publish_mode: 'publish_now',
          stagger_hours: staggerHours > 0 ? staggerHours : undefined,
          skip_duplicate_titles: opts?.skipDuplicateTitles ?? true,
        }),
      });
      if (!res.ok) throw new Error(res.error || '批量批准失败');
      recentDispatchUntilRef.current = Date.now() + 20_000;
      setPollingKick((n) => n + 1);
      const dupCount = res.skipped_duplicates?.length || 0;
      if (staggerHours > 0) {
        message.success(
          `🧠 ${label}智能错峰排期已激活：入队 ${res.approved ?? 0} 条（跨游戏穿插 · 单平台间隔 ${staggerHours}h · 自动避开凌晨）${dupCount > 0 ? `，🛡️ 防重跳过 ${dupCount} 条` : ''}`,
        );
      } else {
        message.success(
          `🚀 ${label}已提交 ${res.approved ?? 0} 个平台进入后台并行队列（跨平台同时发片）${dupCount > 0 ? `，🛡️ 防重保护自动跳过 ${dupCount} 条已发/重复单` : ''}`,
        );
      }
      setStaggerModalOpen(false);
      await loadOverview({ silent: true });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '批量批准失败');
    } finally {
      setBatchSubmitting(false);
    }
  };

  const handleReviewJob = async (
    job: WxChannelsPublishJobRecord,
    decision: 'approve' | 'reject' | 'cancel' | 'retry',
    opts?: { forceRepublish?: boolean; reviewNote?: string },
  ) => {
    const edit = editsById[job.id];
    setBusyKey(`review_${job.id}`);
    try {
      const parsedTags = edit
        ? edit.tagsText
            .split(/[\s,，#]+/)
            .map((s) => s.trim())
            .filter(Boolean)
        : job.tags;
      const plat = (job.platform || 'wx_channels') as PublisherPlatform;
      const resolvedPublishMode: WxChannelsPublishMode =
        (edit?.publish_mode || job.publish_mode) === 'schedule' ? 'schedule' : 'publish_now';
      const res = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        `/api/publishing/channels/jobs/${job.id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision,
            publish_mode: resolvedPublishMode,
            // 仅当明确选择「定时发表」时才提交定时时间；「立即发布/重试」一律清空历史/默认预填的 scheduled_at，避免被错峰调度器误锁到 2 小时后！
            scheduled_at: resolvedPublishMode === 'schedule' ? (edit?.scheduled_at || job.scheduled_at) : '',
            short_title: edit?.short_title ?? job.short_title,
            description: edit?.description ?? job.description,
            tags: parsedTags,
            pinned_comment: edit?.pinned_comment ?? job.pinned_comment,
            mount_minigame_name: edit?.mount_minigame_name ?? job.mount_minigame_name,
            require_minigame_mount: edit?.require_minigame_mount ?? job.require_minigame_mount,
            declare_original: edit?.declare_original ?? job.declare_original,
            account_key:
              accountByPlatform.get(plat)?.account_key ||
              job.account_key ||
              PUBLISHER_PLATFORM_META[plat].defaultAccountKey,
            force_republish: Boolean(opts?.forceRepublish),
            review_note: opts?.reviewNote,
          }),
        },
      );
      if (!res.ok || !res.job) throw new Error(res.error || '操作失败');
      if (decision === 'approve' || decision === 'retry') {
        recentDispatchUntilRef.current = Date.now() + 20_000;
        setPollingKick((n) => n + 1);
        message.success(
          `🚀 已提交后台异步并行发布（${PUBLISHER_PLATFORM_META[plat].label} #${res.job.id}），可继续去发其他平台，完成或需扫码/短信时自动通知`,
        );
        setDrawerJobId(null);
      } else if (decision === 'reject') {
        message.info('已退回该素材，待 AI 重做');
        setDrawerJobId(null);
      } else {
        message.info('已取消任务');
      }
      await loadOverview({ silent: true });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteJob = async (job: WxChannelsPublishJobRecord) => {
    setBusyKey(`delete_job_${job.id}`);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/channels/jobs/${job.id}`,
        { method: 'DELETE' },
      );
      if (!res.ok) throw new Error(res.error || '删除任务失败');
      if (drawerJobId === job.id) setDrawerJobId(null);
      if (activeModalJobId === job.id) setActiveModalJobId(null);
      setEditsById((prev) => {
        if (!(job.id in prev)) return prev;
        const next = { ...prev };
        delete next[job.id];
        return next;
      });
      message.success(`已删除发片单 #${job.id}`);
      await loadOverview();
      await onContentChanged?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除任务失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePiece = async (piece: ContentPieceRow) => {
    setBusyKey(`delete_piece_${piece.piece_key}`);
    try {
      const params = new URLSearchParams({ game_key: gameKey });
      if (piece.raw_creative_id) params.set('creative_id', piece.raw_creative_id);
      if (piece.all_job_ids.length > 0) params.set('job_ids', piece.all_job_ids.join(','));
      const res = await fetchJson<{
        ok: boolean;
        deleted_jobs?: number;
        deleted_creative?: boolean;
        error?: string;
      }>(`/api/publishing/channels/pieces?${params.toString()}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(res.error || '删除内容失败');

      const removedIdSet = new Set(piece.all_job_ids);
      if (drawerJobId !== null && removedIdSet.has(drawerJobId)) setDrawerJobId(null);
      if (activeModalJobId !== null && removedIdSet.has(activeModalJobId)) setActiveModalJobId(null);
      if (previewPiece?.piece_key === piece.piece_key) setPreviewPiece(null);
      if (removedIdSet.size > 0) {
        setEditsById((prev) => {
          const next = { ...prev };
          for (const id of removedIdSet) delete next[id];
          return next;
        });
      }

      const parts: string[] = [];
      if (res.deleted_jobs) parts.push(`${res.deleted_jobs} 条平台任务`);
      if (res.deleted_creative) parts.push('素材库记录');
      message.success(
        `已删除内容「${piece.title}」${parts.length ? `（已清理 ${parts.join(' + ')}）` : ''}`,
      );
      await loadOverview();
      await onContentChanged?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除内容失败');
    } finally {
      setBusyKey(null);
    }
  };

  /** 平台作品库未查到该作品（疑似假阳性或被平台吞稿）时，一键克隆原文案新建正式发布单并立即入队重发 */
  const handleRepublishMissingJob = async (sourceJob: WxChannelsPublishJobRecord) => {
    const plat = (sourceJob.platform || 'wx_channels') as PublisherPlatform;
    const meta = PUBLISHER_PLATFORM_META[plat] || PUBLISHER_PLATFORM_META.wx_channels;
    setBusyKey(`republish_${sourceJob.id}`);
    try {
      const createRes = await fetchJson<{ ok: boolean; job?: WxChannelsPublishJobRecord; error?: string }>(
        '/api/publishing/channels/jobs',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            platform: plat,
            media_type: sourceJob.media_type || 'video',
            game_key: sourceJob.game_key || gameKey,
            account_key: sourceJob.account_key || meta.defaultAccountKey,
            creative_id: sourceJob.creative_id,
            action: 'publish_video',
            publish_mode: 'publish_now',
            video_url: sourceJob.video_url,
            cover_url: sourceJob.cover_url,
            image_urls: sourceJob.image_urls || [],
            short_title: sourceJob.short_title,
            description: sourceJob.description,
            tags: sourceJob.tags || [],
            gift_code: sourceJob.gift_code || '',
            pinned_comment: sourceJob.pinned_comment || '',
            mount_minigame_name: sourceJob.mount_minigame_name || '',
            mount_minigame_appid: sourceJob.mount_minigame_appid || '',
            require_minigame_mount: Boolean(sourceJob.require_minigame_mount),
            declare_original: Boolean(sourceJob.declare_original),
            allow_duplicate: true,
          }),
        },
      );
      if (!createRes.ok || !createRes.job) throw new Error(createRes.error || '新建重发任务失败');
      const newJob = createRes.job;
      const approveRes = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/channels/jobs/${newJob.id}/review`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: 'approve',
            publish_mode: 'publish_now',
            force_republish: true,
            review_note: '[FORCE_REPUBLISH] 平台作品库未查到，人工确认补发',
          }),
        },
      );
      if (!approveRes.ok) throw new Error(approveRes.error || '入队重发失败');
      message.success(`已为「${meta.shortLabel}」创建重发任务 #${newJob.id} 并加入自动发布队列！`);
      setDrawerJobId(null);
      recentDispatchUntilRef.current = Date.now() + 90_000;
      setPollingKick((k) => k + 1);
      await loadOverview();
      setActiveModalJobId(newJob.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重新发布失败');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitSmsVerify = async (action: 'send_sms' | 'submit_code') => {
    if (!activeModalJob) return;
    if (action === 'submit_code' && !/^[0-9A-Za-z]{4,8}$/.test(smsCodeInput.trim())) {
      message.warning('请输入手机收到的 6 位短信验证码');
      return;
    }
    if (action === 'send_sms') setSmsSending(true);
    else setSmsSubmitting(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/channels/jobs/${activeModalJob.id}/verify-input`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action,
            code: action === 'submit_code' ? smsCodeInput.trim() : undefined,
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '指令发送失败');
      if (action === 'send_sms') {
        message.success('已通知本机执行器点击「获取验证码」，请查收手机短信！');
      } else {
        message.success('验证码已提交给本机执行器，正在自动校验并完成发布…');
        setSmsCodeInput('');
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSmsSending(false);
      setSmsSubmitting(false);
    }
  };

  const handleCreateManualJob = async () => {
    const vals = await createForm.validateFields();
    setCreateSaving(true);
    try {
      const plat = (vals.platform || 'wx_channels') as PublisherPlatform;
      const tags = String(vals.tagsText || '')
        .split(/[\s,，#]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/publishing/channels/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: plat,
          media_type: 'video',
          game_key: gameKey,
          account_key: accountByPlatform.get(plat)?.account_key || PUBLISHER_PLATFORM_META[plat].defaultAccountKey,
          action: 'publish_video',
          creative_id: vals.creative_id || `manual_${Date.now()}`,
          video_url: vals.video_url,
          cover_url: vals.cover_url || '',
          short_title: vals.short_title || '',
          description: vals.description || '',
          tags,
          gift_code: vals.gift_code || '',
          pinned_comment: vals.pinned_comment || '',
          mount_minigame_name: plat === 'wx_channels' ? (vals.mount_minigame_name || gameDisplayName) : '',
          mount_minigame_appid: plat === 'wx_channels' ? (currentGame?.wechatAppId || '') : '',
          publish_mode: vals.publish_mode === 'schedule' ? 'schedule' : 'publish_now',
        }),
      });
      if (!res.ok) throw new Error(res.error || '入队失败');
      message.success('已加入待批准矩阵');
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
        mount_minigame_name: gameDisplayName,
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

  const postCols: ColumnsType<WxChannelsPostSummary & { platform: PublisherPlatform; account_name: string }> = [
    {
      title: '平台',
      dataIndex: 'platform',
      width: 96,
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
    { title: '状态', dataIndex: 'status_label', width: 90, render: (v: string) => <Tag color="green">{v || '已发表'}</Tag> },
    { title: '播放', dataIndex: 'play_count', align: 'right', width: 85, render: (v: number) => <Text strong>{v.toLocaleString()}</Text> },
    { title: '点赞', dataIndex: 'like_count', align: 'right', width: 75 },
    { title: '评论', dataIndex: 'comment_count', align: 'right', width: 75 },
    { title: '转发', dataIndex: 'forward_count', align: 'right', width: 75 },
    { title: '收藏', dataIndex: 'fav_count', align: 'right', width: 75 },
    {
      title: '发表时间',
      dataIndex: 'create_time',
      width: 145,
      render: (ts: number) => (ts ? dayjs(ts).format('MM-DD HH:mm') : '—'),
    },
  ];

  return {
    gameKey,
    onSelectGame,
    onContentChanged,
    onOpenQueue,
    notifyContextHolder,
    overview,
    creatives,
    digest,
    loading,
    pieceFilter,
    setPieceFilter,
    pieceSort,
    setPieceSort,
    directionFilter,
    setDirectionFilter,
    accountsExpanded,
    setAccountsExpanded,
    batchSubmitting,
    busyKey,
    editsById,
    setEditsById,
    autoPopOnVerify,
    handleToggleAutoPop,
    recentSessionResults,
    setRecentSessionResults,
    drawerJobId,
    setDrawerJobId,
    copyAngle,
    setCopyAngle,
    copyRationaleById,
    rewritingJobId,
    savingDraftJobId,
    rewritingAll,
    previewPiece,
    setPreviewPiece,
    activeModalJobId,
    setActiveModalJobId,
    activeModalJob,
    modalLoading,
    smsCodeInput,
    setSmsCodeInput,
    smsSending,
    smsSubmitting,
    createOpen,
    setCreateOpen,
    createSaving,
    createForm,
    staggerModalOpen,
    setStaggerModalOpen,
    staggerScope,
    setStaggerScope,
    staggerHoursChoice,
    setStaggerHoursChoice,
    staggerPreviewLoading,
    staggerPreview,
    staggerPreviewError,
    currentGame,
    gameDisplayName,
    loadOverview,
    hasActiveBackgroundJobs,
    accountByPlatform,
    videoJobs,
    contentPieces,
    matrixStats,
    pipelineAnalytics,
    visiblePieces,
    drawerJob,
    drawerJobPerf,
    activePreviewPiece,
    allRecentPosts,
    awaitingScanJobs,
    activeModalPlatformMeta,
    handleTriggerAccountAction,
    handleScheduleSinglePlatform,
    computePiecePublishPlan,
    handlePublishAllForPiece,
    handleAiRewriteJob,
    handleSaveDraft,
    handleRewriteAllPending,
    loadStaggerPreview,
    handleOpenStaggerModal,
    handleBatchApprove,
    handleReviewJob,
    handleDeleteJob,
    handleDeletePiece,
    handleRepublishMissingJob,
    handleSubmitSmsVerify,
    handleCreateManualJob,
    updateEdit,
    copyText,
    postCols,
  };
}

export type PublishingChannelsController = ReturnType<typeof usePublishingChannels>;
