import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  DatePicker,
  Drawer,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Segmented,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
  notification,
} from 'antd';
import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  EyeOutlined,
  LinkOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  RocketOutlined,
  RollbackOutlined,
  SaveOutlined,
  StopOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';
import dayjs, { type Dayjs } from 'dayjs';

import {
  evaluateChannelSessionHealth,
  type ChannelSessionHealth,
} from '../../shared/channel-session-health';
import { ALL_GAMES } from '../../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  type CopyAngle,
  type CopyLintResult,
} from '../../shared/publishing-copy-lint';
import { evaluateContentUaSuitability } from '../../shared/publishing-executive-summary';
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
} from '../../shared/publishing';
import {
  diffJobTransitions,
  isActivePublishStatus,
} from '../../shared/publishing-async-state';
import {
  computeContentPipelineAnalytics,
  pickPreferredPlatformJob,
  type ContentPerfTier,
  type PiecePlatformPerf,
} from '../../shared/publishing-content-analytics';
import { fetchJson } from '../fetchJson';
import { ContentDirectionCompass } from './ContentDirectionCompass';
import { PublishingAsyncJobDock } from './PublishingAsyncJobDock';

const { Text, Paragraph } = Typography;

function fmtMetricCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100_000) return `${(n / 10_000).toFixed(1)}w`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)}w`;
  return n.toLocaleString();
}

function fmtMetricPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(v >= 0.1 ? 1 : 2)}%`;
}

const TIER_BADGE: Record<Exclude<ContentPerfTier, 'NEW' | 'C'>, { label: string; bg: string; color: string }> = {
  S: { label: 'S 爆款', bg: 'linear-gradient(135deg, #f59e0b, #fbbf24)', color: '#09101f' },
  A: { label: 'A 优质', bg: 'linear-gradient(135deg, #10b981, #34d399)', color: '#06281e' },
  B: { label: 'B 稳定', bg: 'linear-gradient(135deg, #0ea5e9, #38bdf8)', color: '#082032' },
};

const JOB_STATUS_META: Record<WxChannelsJobStatus, { label: string; color: string }> = {
  pending_review: { label: '待老板批准', color: 'gold' },
  queued: { label: '排队上传中', color: 'processing' },
  running: { label: 'AI 上传中', color: 'blue' },
  awaiting_scan: { label: '待扫码确认', color: 'purple' },
  succeeded: { label: '已自动完成', color: 'success' },
  failed: { label: '执行失败', color: 'error' },
  rejected: { label: '已退回重做', color: 'orange' },
  cancelled: { label: '已取消', color: 'default' },
};

const PLATFORM_ACCENT: Record<PublisherPlatform, string> = {
  wx_channels: '#22c55e',
  douyin: '#a855f7',
  kuaishou: '#ff4906',
  xiaohongshu: '#fb7185',
  bilibili: '#38bdf8',
};

const PLATFORM_TITLE_LIMIT: Record<PublisherPlatform, { max: number; label: string }> = {
  wx_channels: { max: 16, label: '视频号短标题（6–16 字，自动去符号）' },
  douyin: { max: 30, label: '抖音作品标题（≤ 30 字）' },
  kuaishou: { max: 30, label: '快手作品标题（≤ 30 字）' },
  xiaohongshu: { max: 20, label: '小红书笔记标题（≤ 20 字）' },
  bilibili: { max: 80, label: 'B 站稿件标题（≤ 80 字）' },
};

interface DraftEditState {
  short_title: string;
  description: string;
  tagsText: string;
  pinned_comment: string;
  publish_mode: WxChannelsPublishMode;
  scheduled_at: string;
  mount_minigame_name: string;
  require_minigame_mount: boolean;
  declare_original: boolean;
}

interface GeneratedCopyResponse {
  ok: boolean;
  model: string;
  platform: PublisherPlatform;
  angle: CopyAngle;
  short_title: string;
  description: string;
  tags: string[];
  gift_code: string;
  pinned_comment: string;
  rationale: string;
  lint: CopyLintResult;
  error?: string;
}

interface StaggerPreviewAssignmentRow {
  id: number;
  platform: PublisherPlatform;
  game_key: string;
  short_title: string;
  media_type: PublisherMediaType;
  creative_id: string;
  slotIndex: number;
  scheduledAt: string;
}

interface StaggerPreviewPlatformSummaryRow {
  platform: PublisherPlatform;
  count: number;
  immediate_count: number;
  staggered_count: number;
  first_at: string;
  last_at: string;
  game_keys: string[];
}

interface StaggerPreviewResponse {
  ok: boolean;
  total_selected: number;
  approved_count: number;
  stagger_hours: number;
  now_cst: string;
  assignments: StaggerPreviewAssignmentRow[];
  skipped_duplicates: Array<{ id: number; platform: string; short_title: string; reason: string }>;
  per_platform_summary: StaggerPreviewPlatformSummaryRow[];
  error?: string;
}

interface ContentPieceRow {
  piece_key: string;
  creative_id: string;
  raw_creative_id: string;
  has_creative_record: boolean;
  title: string;
  summary: string;
  hook_type: string;
  media_type: PublisherMediaType;
  video_url: string;
  cover_url: string;
  image_urls: string[];
  creative_status: string;
  applicable_platforms: PublisherPlatform[];
  jobs_by_platform: Partial<Record<PublisherPlatform, WxChannelsPublishJobRecord>>;
  all_job_ids: number[];
  active_job_ids: number[];
  latest_updated_at: number;
}

interface Props {
  gameKey: string;
  onSelectGame?: (gameKey: string) => void;
  onContentChanged?: () => Promise<void> | void;
  /** 从全局状态栏点击「立即续期」跳转进来时，自动展开账号区并拉起该平台扫码续期 */
  initialRenewPlatform?: PublisherPlatform | null;
  onHandledRenewPlatform?: () => void;
  /** 快捷跳转至五平台实时「发布队列」总控视图 */
  onOpenQueue?: () => void;
}

/**
 * 调用后端「世界顶级发行文案引擎」为指定母片 + 目标平台生成完全原生、零 AI 味、零跨平台串台的发片单。
 * 绝不直接复制其他平台的正文（杜绝在抖音里出现“给 B 站水友”之类的串台事故）。
 */
async function buildTier0PlatformDraft(
  piece: ContentPieceRow,
  platform: PublisherPlatform,
  gameName: string,
  gameKey: string,
  wechatAppId: string,
  opts?: { preferFast?: boolean; angle?: CopyAngle },
) {
  const cid = (piece.creative_id || '').toLowerCase();
  const slotNum = cid.includes('h4') || cid.includes('devlog')
    ? '04'
    : cid.includes('h3') || cid.includes('workplace') || cid.includes('desk')
      ? '03'
      : cid.includes('h2') || cid.includes('satisfy') || cid.includes('wxc02')
        ? '02'
        : '01';

  let giftCode = '';
  if (gameKey === 'biehuang') {
    if (platform === 'wx_channels') giftCode = `WXC${slotNum}`;
    else if (platform === 'kuaishou') giftCode = `KS${slotNum}`;
    else if (platform === 'xiaohongshu') giftCode = `XHS${slotNum}`;
    else if (platform === 'bilibili') giftCode = `BILI${slotNum}`;
    else giftCode = 'SONGJIANG666';
  }

  let shortTitle = (piece.title || gameName).replace(/^【[^】]+】\s*/, '').trim().slice(0, PLATFORM_TITLE_LIMIT[platform].max);
  let finalDesc = '';
  let tags: string[] = [];
  let pinnedComment = '';

  try {
    const gen = await fetchJson<GeneratedCopyResponse>('/api/publishing/channels/copy/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        game_key: gameKey,
        platform,
        creative_id: piece.creative_id,
        media_type: piece.media_type,
        piece_title: piece.title,
        piece_summary: piece.summary,
        gift_code: giftCode,
        angle: opts?.angle || 'auto',
        prefer_fast: opts?.preferFast ?? true,
      }),
    });
    if (gen.ok && gen.short_title && gen.description) {
      shortTitle = gen.short_title;
      finalDesc = gen.description;
      tags = gen.tags || [];
      pinnedComment = gen.pinned_comment || '';
      if (gen.gift_code) giftCode = gen.gift_code;
    }
  } catch {
    // 若网络抖动，使用克制无串台的最小兜底，绝不跨平台复制其他平台正文
  }

  if (!finalDesc) {
    finalDesc =
      platform === 'douyin'
        ? `攒了半局就为了最后这 3 秒满屏清场，脑子彻底放空了。`
        : platform === 'xiaohongshu'
          ? `最近随手点开《${gameName}》居然有点上头，单手拖两下就能二合清屏，午休玩一把刚刚好。\n\nps. 暗号放评论区置顶了。`
          : `三分钟一局的单手竖屏清屏节奏很利落，你们平时最偏爱哪套阵容？评论区聊聊。`;
  }
  if (!tags.length) {
    tags =
      platform === 'xiaohongshu'
        ? ['微信小游戏', '午休放松', '解压', gameName]
        : platform === 'bilibili'
          ? ['肉鸽', '塔防', '整活', gameName]
          : ['解压瞬间', '水浒', '微信小游戏', gameName];
  }
  if (!pinnedComment && giftCode) {
    pinnedComment =
      platform === 'wx_channels'
        ? `点左下角直接开局，进游戏左上角头像 → 口令兑换输【${giftCode}】领开局补给。`
        : `微信搜《${gameName}》即点即玩，左上角头像 → 口令兑换输【${giftCode}】领开局补给。`;
  }

  return {
    platform,
    media_type: piece.media_type,
    game_key: gameKey,
    account_key: PUBLISHER_PLATFORM_META[platform].defaultAccountKey,
    creative_id: piece.creative_id,
    action: 'publish_video' as const,
    publish_mode: 'publish_now' as const,
    video_url: piece.video_url,
    image_urls: piece.image_urls,
    cover_url: piece.cover_url,
    short_title: shortTitle,
    description: finalDesc,
    tags,
    gift_code: giftCode,
    pinned_comment: pinnedComment,
    mount_minigame_name: platform === 'wx_channels' ? gameName : '',
    mount_minigame_appid: platform === 'wx_channels' ? wechatAppId : '',
  };
}

/**
 * 世界顶级发行视角：「按母片管理 × 四平台分发矩阵」AI 全自动发行工作台
 * - 顶部：4 平台账号实时在线态 + 1 键高清 PNG 二维码绑定；
 * - 主舞台：每一行 = 1 支母片（视频或 4 图精排），横向 4 列直观展示「视频号 / 抖音 / 小红书 / B 站」各自的发布态；
 * - 点击任意平台格子 → 右侧抽出清爽单平台审核抽屉（只显示该平台相关字段），或一键补齐未发平台！
 */
export function PublishingChannelsAutoPanel({
  gameKey,
  onSelectGame,
  onContentChanged,
  initialRenewPlatform,
  onHandledRenewPlatform,
  onOpenQueue,
}: Props) {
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

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {notifyContextHolder}
      {/* Layer 1: 顶部四平台 AI 账号连通控制台 */}
      <Card
        size="small"
        style={{
          background: 'linear-gradient(145deg, rgba(15, 23, 42, 0.90), rgba(22, 32, 56, 0.88))',
          borderColor: overview?.runner_online ? 'rgba(56, 189, 248, 0.35)' : 'rgba(248, 113, 113, 0.5)',
        }}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col xs={24} lg={17}>
              <Space wrap size={10}>
                <Tag color="geekblue" icon={<RocketOutlined />} style={{ fontSize: 12, padding: '2px 10px' }}>
                  内容管线 · {gameDisplayName}
                </Tag>
                {onSelectGame && (
                  <Space size={4} wrap>
                    {[
                      { key: 'biehuang', label: '宋江别慌张' },
                      { key: 'songjiang', label: '营救宋江' },
                      { key: 'blackrosa', label: '墨字防线' },
                      { key: 'jiancai', label: '扫荡菜场' },
                      { key: 'huahua', label: '花花妙屋' },
                      { key: 'hotpot', label: '别捞水果' },
                      { key: 'petTower', label: '灵宠消消塔' },
                      { key: 'dresssort', label: '一裙又一裙' },
                    ].map((g) => (
                      <Button
                        key={g.key}
                        size="small"
                        type={gameKey === g.key ? 'primary' : 'default'}
                        ghost={gameKey !== g.key}
                        onClick={() => onSelectGame(g.key)}
                        style={{
                          fontSize: 12,
                          borderRadius: 999,
                          paddingInline: 10,
                          borderColor: gameKey === g.key ? undefined : 'rgba(148, 163, 184, 0.35)',
                          color: gameKey === g.key ? undefined : '#cbd5e1',
                        }}
                      >
                        {g.label}
                      </Button>
                    ))}
                    <Select
                      size="small"
                      value={gameKey}
                      onChange={(v) => onSelectGame(v)}
                      style={{ width: 132 }}
                      options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                    />
                  </Space>
                )}
                {overview?.runner_online ? (
                  <Badge
                    status="success"
                    text={
                      <Text strong style={{ color: '#34d399', fontSize: 12 }}>
                        执行器在线
                      </Text>
                    }
                  />
                ) : (
                  <Badge
                    status="error"
                    text={<Text type="danger">执行器离线</Text>}
                  />
                )}
              </Space>
            </Col>
            <Col xs={24} lg={7} style={{ textAlign: 'right' }}>
              <Space wrap>
                {onOpenQueue && (() => {
                  const allPubJobs = (overview?.jobs || []).filter((j) => j.action === 'publish_video');
                  const qCnt = allPubJobs.filter((j) => ['queued', 'running', 'awaiting_scan'].includes(j.status)).length;
                  const fCnt = allPubJobs.filter((j) => j.status === 'failed').length;
                  return (
                    <Button
                      size="small"
                      type={fCnt > 0 ? 'primary' : 'default'}
                      danger={fCnt > 0}
                      icon={<ClockCircleOutlined />}
                      onClick={onOpenQueue}
                    >
                      发布队列 ({qCnt}{fCnt > 0 ? ` · 失败${fCnt}` : ''})
                    </Button>
                  );
                })()}
                <Button
                  size="small"
                  onClick={() => setAccountsExpanded((v) => !v)}
                >
                  {accountsExpanded ? '收起账号卡片' : '管理传播账号'}
                </Button>
                <Button
                  size="small"
                  icon={<PlusOutlined />}
                  onClick={() => {
                    createForm.setFieldsValue({
                      platform: 'wx_channels',
                      publish_mode: 'draft',
                      mount_minigame_name: gameDisplayName,
                    });
                    setCreateOpen(true);
                  }}
                >
                  手动加片
                </Button>
                <Button size="small" icon={<ReloadOutlined />} loading={loading} onClick={() => void loadOverview()}>
                  刷新
                </Button>
              </Space>
            </Col>
          </Row>

          {/* 发片前会话健康预检雷达：凡有平台已失效或临期，置顶告警并支持 1 键提前扫码续期 */}
          {(() => {
            const getHealth = (plat: PublisherPlatform): ChannelSessionHealth => {
              const acc = accountByPlatform.get(plat);
              if (acc?.session_health) return acc.session_health;
              return evaluateChannelSessionHealth({
                platform: plat,
                session_alive: Boolean(acc?.session_alive),
                cookie_ttl_summary: acc?.cookie_ttl_summary,
                last_login_at: acc?.last_login_at,
                last_synced_at: acc?.last_synced_at,
                last_error: acc?.last_error,
                next_scheduled_job_at: acc?.next_scheduled_job_at,
                queued_jobs_count: acc?.queued_jobs_count,
              });
            };
            const alerts = PUBLISHER_PLATFORM_ORDER.map((plat) => ({
              plat,
              meta: PUBLISHER_PLATFORM_META[plat],
              health: getHealth(plat),
            })).filter((x) => x.health.status === 'expired' || x.health.status === 'expiring_soon');

            return (
              <>
                {alerts.length > 0 && (
                  <Alert
                    type={alerts.some((a) => a.health.status === 'expired') ? 'warning' : 'info'}
                    showIcon
                    style={{
                      background: alerts.some((a) => a.health.status === 'expired')
                        ? 'rgba(120, 53, 15, 0.28)'
                        : 'rgba(14, 116, 144, 0.2)',
                      borderColor: alerts.some((a) => a.health.status === 'expired')
                        ? 'rgba(251, 191, 36, 0.45)'
                        : 'rgba(56, 189, 248, 0.38)',
                    }}
                    message={
                      <Space wrap size={8} style={{ width: '100%', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: 12, fontWeight: 600 }}>
                          🛡️ 账号续期提前预警（{alerts.length} 个通道需关注，可随时主动扫码重置有效期）
                        </span>
                        <Space wrap size={6}>
                          {alerts.map((a) => (
                            <Button
                              key={a.plat}
                              size="small"
                              type={a.health.status === 'expired' ? 'primary' : 'default'}
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(a.plat, 'bind_login')}
                            >
                              {a.health.status === 'expired'
                                ? `立即续期 ${a.meta.shortLabel}`
                                : `提前续期 ${a.meta.shortLabel}`}
                            </Button>
                          ))}
                        </Space>
                      </Space>
                    }
                    description={
                      <Space direction="vertical" size={2} style={{ width: '100%', fontSize: 12 }}>
                        {alerts.map((a) => (
                          <div key={a.plat}>
                            <Tag
                              color={a.health.status === 'expired' ? 'error' : 'warning'}
                              style={{ marginRight: 6, fontSize: 11 }}
                            >
                              {a.meta.shortLabel} · {a.health.countdown_text}
                            </Tag>
                            <span style={{ color: '#e2e8f0' }}>{a.health.renew_advice}</span>
                          </div>
                        ))}
                      </Space>
                    }
                  />
                )}

                {/* 传播渠道账号：紧凑胶囊条也直出真实倒计时；展开为对称 5 列卡片显示到期时刻 + 排期冲突 + 主动续期 */}
                {!accountsExpanded ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                    <Text type="secondary" style={{ fontSize: 12, marginRight: 2 }}>
                      分发渠道与有效期：
                    </Text>
                    {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                      const meta = PUBLISHER_PLATFORM_META[plat];
                      const acc = accountByPlatform.get(plat);
                      const alive = Boolean(acc?.session_alive);
                      const health = getHealth(plat);
                      const accent = PLATFORM_ACCENT[plat];
                      const posts = acc?.recent_posts || [];
                      const totalPlays = posts.reduce((s, p) => s + (p.play_count || 0), 0);
                      const dotColor =
                        health.status === 'healthy'
                          ? '#34d399'
                          : health.status === 'expiring_soon'
                            ? '#fbbf24'
                            : health.status === 'expired'
                              ? '#f87171'
                              : '#94a3b8';
                      const borderColor =
                        health.status === 'healthy'
                          ? 'rgba(52, 211, 153, 0.35)'
                          : health.status === 'expiring_soon'
                            ? 'rgba(251, 191, 36, 0.55)'
                            : health.status === 'expired'
                              ? 'rgba(248, 113, 113, 0.55)'
                              : 'rgba(148, 163, 184, 0.25)';
                      const countdownColor =
                        health.status === 'healthy'
                          ? '#6ee7b7'
                          : health.status === 'expiring_soon'
                            ? '#fcd34d'
                            : '#fca5a5';
                      return (
                        <Tooltip
                          key={plat}
                          title={`${health.renew_advice}${health.last_login_label ? ` ｜ 上次扫码 ${health.last_login_label}` : ''}${health.expires_at_label ? ` ｜ ${health.expires_at_label}` : ''}`}
                        >
                          <div
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 7,
                              padding: '4px 10px',
                              borderRadius: 999,
                              background: 'rgba(12, 18, 34, 0.88)',
                              border: `1px solid ${borderColor}`,
                              fontSize: 12,
                            }}
                          >
                            <span
                              style={{
                                width: 7,
                                height: 7,
                                borderRadius: '50%',
                                background: dotColor,
                                display: 'inline-block',
                              }}
                            />
                            <span style={{ fontWeight: 700, color: accent }}>{meta.shortLabel}</span>
                            <span
                              style={{
                                color: '#cbd5e1',
                                maxWidth: 76,
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {acc?.nickname || '未绑定'}
                            </span>
                            <span
                              style={{
                                color: countdownColor,
                                fontSize: 11,
                                fontWeight: 600,
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              {health.countdown_text}
                            </span>
                            {totalPlays > 0 && (
                              <span style={{ color: '#94a3b8', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                                {fmtMetricCount(totalPlays)}播
                              </span>
                            )}
                            <Button
                              type="link"
                              size="small"
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(plat, 'bind_login')}
                              style={{
                                padding: '0 2px',
                                height: 20,
                                fontSize: 11,
                                color: health.status === 'healthy' ? '#94a3b8' : '#38bdf8',
                              }}
                            >
                              {health.status === 'expired'
                                ? '续期'
                                : health.status === 'expiring_soon'
                                  ? '提前续期'
                                  : alive
                                    ? '续期'
                                    : '绑定'}
                            </Button>
                            {alive && (
                              <Tooltip title={`同步 ${meta.label} 最新播放数据`}>
                                <Button
                                  type="text"
                                  size="small"
                                  icon={<SyncOutlined />}
                                  disabled={!overview?.runner_online}
                                  onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                                  style={{ padding: '0 2px', height: 20, color: '#94a3b8' }}
                                />
                              </Tooltip>
                            )}
                          </div>
                        </Tooltip>
                      );
                    })}
                  </div>
                ) : (
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fit, minmax(215px, 1fr))',
                      gap: 10,
                    }}
                  >
                    {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                      const meta = PUBLISHER_PLATFORM_META[plat];
                      const acc = accountByPlatform.get(plat);
                      const alive = Boolean(acc?.session_alive);
                      const health = getHealth(plat);
                      const accent = PLATFORM_ACCENT[plat];
                      const posts = acc?.recent_posts || [];
                      const totalPlays = posts.reduce((s, p) => s + (p.play_count || 0), 0);
                      const totalEng = posts.reduce(
                        (s, p) =>
                          s +
                          (p.like_count || 0) +
                          (p.comment_count || 0) +
                          (p.fav_count || 0) +
                          (p.forward_count || 0),
                        0,
                      );
                      const warnCnt = posts.filter((p) =>
                        /仅自己可见|私密|未通过|不通过|违规|下架|限流/.test(String(p.status_label || '')),
                      ).length;

                      const badgeBg =
                        health.status === 'healthy'
                          ? 'rgba(16, 185, 129, 0.18)'
                          : health.status === 'expiring_soon'
                            ? 'rgba(245, 158, 11, 0.20)'
                            : health.status === 'expired'
                              ? 'rgba(239, 68, 68, 0.22)'
                              : 'rgba(148, 163, 184, 0.16)';
                      const badgeColor =
                        health.status === 'healthy'
                          ? '#34d399'
                          : health.status === 'expiring_soon'
                            ? '#fbbf24'
                            : health.status === 'expired'
                              ? '#f87171'
                              : '#94a3b8';
                      const badgeText =
                        health.status === 'healthy'
                          ? '● 在线保活'
                          : health.status === 'expiring_soon'
                            ? '● 临期预警'
                            : health.status === 'expired'
                              ? '● 已失效'
                              : '○ 未绑定';

                      return (
                        <div
                          key={plat}
                          style={{
                            height: '100%',
                            padding: '12px 14px',
                            borderRadius: 12,
                            background: 'linear-gradient(155deg, rgba(20, 30, 52, 0.96), rgba(12, 18, 34, 0.98))',
                            borderTop: `3px solid ${accent}`,
                            borderRight: `1px solid ${badgeColor}55`,
                            borderBottom: `1px solid ${badgeColor}55`,
                            borderLeft: `1px solid ${badgeColor}55`,
                            display: 'flex',
                            flexDirection: 'column',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ fontSize: 13, fontWeight: 700, color: accent }}>{meta.label}</span>
                            <span
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                padding: '1px 8px',
                                borderRadius: 999,
                                background: badgeBg,
                                color: badgeColor,
                                border: `1px solid ${badgeColor}66`,
                              }}
                            >
                              {badgeText}
                            </span>
                          </div>

                          <div>
                            <div
                              style={{
                                fontSize: 14,
                                fontWeight: 700,
                                color: '#f8fafc',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              {acc?.nickname || `待绑定（${meta.scanAppName}扫码）`}
                            </div>
                            <div style={{ marginTop: 3, fontSize: 12, color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                              粉丝 <strong style={{ color: '#e2e8f0' }}>{acc?.fans_count ?? 0}</strong> · 作品{' '}
                              <strong style={{ color: '#e2e8f0' }}>{acc?.feeds_count ?? 0}</strong> · 播放{' '}
                              <strong style={{ color: '#f8fafc' }}>{fmtMetricCount(totalPlays)}</strong> · 互动{' '}
                              <strong style={{ color: '#38bdf8' }}>{fmtMetricCount(totalEng)}</strong>
                              {warnCnt > 0 && (
                                <Tooltip title={`检测到 ${warnCnt} 条作品处于仅自己可见/受限状态`}>
                                  <span style={{ marginLeft: 6, color: '#fcd34d', fontWeight: 700 }}>⚠️{warnCnt}</span>
                                </Tooltip>
                              )}
                            </div>

                            {/* 明文展示：真实有效期倒计时 + 上次扫码 + 下条排期预警 */}
                            <Tooltip title={health.renew_advice}>
                              <div
                                style={{
                                  marginTop: 8,
                                  padding: '6px 8px',
                                  borderRadius: 8,
                                  background:
                                    health.status === 'expired'
                                      ? 'rgba(239, 68, 68, 0.12)'
                                      : health.status === 'expiring_soon'
                                        ? 'rgba(245, 158, 11, 0.12)'
                                        : 'rgba(15, 23, 42, 0.65)',
                                  border: `1px solid ${badgeColor}33`,
                                  fontSize: 11,
                                  lineHeight: 1.5,
                                }}
                              >
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                                  <span style={{ color: badgeColor, fontWeight: 700 }}>
                                    <ClockCircleOutlined style={{ marginRight: 4 }} />
                                    {health.countdown_text}
                                  </span>
                                  <span style={{ color: '#94a3b8', fontVariantNumeric: 'tabular-nums' }}>
                                    {health.expires_at_label}
                                  </span>
                                </div>
                                {health.last_login_label && (
                                  <div style={{ color: '#94a3b8', marginTop: 2 }}>
                                    上次扫码：{health.last_login_label}
                                    {health.is_server_short_window ? '（忽略假400天Cookie）' : ''}
                                  </div>
                                )}
                                {health.queued_jobs_count > 0 && (
                                  <div
                                    style={{
                                      marginTop: 2,
                                      color: health.blocks_upcoming_job ? '#fca5a5' : '#7dd3fc',
                                      fontWeight: health.blocks_upcoming_job ? 700 : 500,
                                    }}
                                  >
                                    {health.blocks_upcoming_job ? '⚠️ 排期预警：' : '🗓️ 下条排期：'}
                                    {health.next_scheduled_job_at
                                      ? health.next_scheduled_job_at.slice(5)
                                      : '待执行'}
                                    （排队 {health.queued_jobs_count} 条）
                                  </div>
                                )}
                              </div>
                            </Tooltip>
                          </div>

                          <div style={{ display: 'flex', gap: 6 }}>
                            <Button
                              size="small"
                              type={health.status === 'healthy' ? 'default' : 'primary'}
                              danger={health.status === 'expired'}
                              icon={<QrcodeOutlined />}
                              disabled={!overview?.runner_online}
                              onClick={() => void handleTriggerAccountAction(plat, 'bind_login')}
                              style={{
                                flex: 1,
                                fontWeight: 600,
                                ...(!overview?.runner_online
                                  ? {
                                      background: 'rgba(148, 163, 184, 0.14)',
                                      borderColor: 'rgba(148, 163, 184, 0.28)',
                                      color: '#94a3b8',
                                    }
                                  : {}),
                              }}
                            >
                              {health.status === 'expired'
                                ? '立即续期'
                                : health.status === 'expiring_soon'
                                  ? '提前续期'
                                  : alive
                                    ? '主动续期'
                                    : '扫码绑定'}
                            </Button>
                            <Button
                              size="small"
                              icon={<SyncOutlined />}
                              disabled={!overview?.runner_online || !alive}
                              onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                              style={
                                !overview?.runner_online || !alive
                                  ? {
                                      background: 'rgba(148, 163, 184, 0.12)',
                                      borderColor: 'rgba(148, 163, 184, 0.25)',
                                      color: '#94a3b8',
                                    }
                                  : undefined
                              }
                            >
                              同步
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}
        </Space>
      </Card>

      {/* 后台异步并行发片控制台 + 待人工确认聚合队列 */}
      <PublishingAsyncJobDock
        jobs={overview?.jobs || []}
        recentResults={recentSessionResults}
        autoPopOnVerify={autoPopOnVerify}
        onToggleAutoPop={handleToggleAutoPop}
        onOpenJobModal={(jobId) => setActiveModalJobId(jobId)}
        onClearRecent={() => setRecentSessionResults([])}
      />

      {/* Layer 1.5: 顶级发行复盘 × 下一批内容制作方向罗盘 */}
      <ContentDirectionCompass
        analytics={pipelineAnalytics}
        activeDirectionKey={directionFilter}
        onSelectDirection={(key) => setDirectionFilter(key)}
        onFilterWarnings={() => {
          setDirectionFilter(null);
          setPieceFilter('warning');
        }}
        onSortByPlays={() => {
          setPieceFilter('all');
          setPieceSort('plays');
        }}
      />

      {/* Layer 2: 世界顶级发行视角 —「按母片管理 × 四平台分发与实时数据总控台」 */}
      <Card
        size="small"
        style={{
          background: 'rgba(13, 20, 38, 0.85)',
          borderColor: 'rgba(148, 163, 184, 0.22)',
        }}
        title={
          <Space wrap size={10}>
            <span style={{ fontSize: 15, fontWeight: 700, color: '#f8fafc' }}>
              内容管线与分发记录
            </span>
            <Tag color="blue" style={{ margin: 0 }}>共 {matrixStats.totalPieces} 支母片</Tag>
            <Tag color="green" style={{ margin: 0 }}>🟢 已完成 {matrixStats.publishedSlots}</Tag>
            <Tag color="gold" style={{ margin: 0 }}>🟡 待批准 {matrixStats.pendingSlots}</Tag>
            <Tag color="default" style={{ margin: 0 }}>⚪ 未发缺口 {matrixStats.missingSlots}</Tag>
            {pipelineAnalytics.totals.warning_slots > 0 && (
              <Tag color="warning" style={{ margin: 0, fontWeight: 700 }}>
                ⚠️ 可见性异常 {pipelineAnalytics.totals.warning_slots}
              </Tag>
            )}
          </Space>
        }
        extra={
          <Space wrap size={8}>
            <Tooltip title="按各平台规范重写待审标题、正文与首评">
              <Button
                size="small"
                icon={<ThunderboltOutlined />}
                loading={rewritingAll}
                disabled={matrixStats.allPendingJobIds.length === 0}
                onClick={() => void handleRewriteAllPending()}
              >
                优化待审文案
              </Button>
            </Tooltip>
            <Tooltip title="预览跨游戏与跨平台的错峰排期时间表，确认后批量入队">
              <Button
                size="small"
                type="primary"
                icon={<RocketOutlined />}
                loading={batchSubmitting}
                disabled={!overview?.runner_online}
                onClick={handleOpenStaggerModal}
                style={
                  !overview?.runner_online
                    ? {
                        background: 'rgba(148, 163, 184, 0.16)',
                        borderColor: 'rgba(148, 163, 184, 0.3)',
                        color: '#94a3b8',
                      }
                    : undefined
                }
              >
                错峰排期预演 ({matrixStats.allPendingJobIds.length})
              </Button>
            </Tooltip>
            <Tooltip title="立即把全部待审任务放进并行队列，不做 4h 错峰间隔（适合少量测试）">
              <Button
                size="small"
                loading={batchSubmitting}
                disabled={!overview?.runner_online || matrixStats.allPendingJobIds.length === 0}
                onClick={() => void handleBatchApprove(matrixStats.allPendingJobIds, '全部待审')}
              >
                ⚡ 立即全发
              </Button>
            </Tooltip>
          </Space>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col>
              <Space wrap size={8}>
                <Segmented
                  value={pieceFilter}
                  onChange={(v) => setPieceFilter(v as typeof pieceFilter)}
                  options={[
                    { label: `全部片子 (${contentPieces.length})`, value: 'all' },
                    { label: '🟡 有待批准', value: 'pending' },
                    { label: '⚪ 有未发缺口', value: 'missing' },
                    { label: '🟢 已发布', value: 'published' },
                    ...(pipelineAnalytics.totals.warning_slots > 0
                      ? [{ label: `⚠️ 异常可见 (${pipelineAnalytics.totals.warning_slots})`, value: 'warning' }]
                      : []),
                  ]}
                />
                {directionFilter && (
                  <Tag
                    closable
                    color="cyan"
                    onClose={() => setDirectionFilter(null)}
                    style={{ margin: 0, padding: '3px 8px', fontSize: 12 }}
                  >
                    方向：
                    {pipelineAnalytics.directionInsights.find((d) => d.direction_key === directionFilter)?.label ||
                      directionFilter}
                  </Tag>
                )}
              </Space>
            </Col>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#94a3b8' }}>排序：</Text>
                <Segmented
                  size="small"
                  value={pieceSort}
                  onChange={(v) => setPieceSort(v as typeof pieceSort)}
                  options={[
                    { label: '综合效果', value: 'effect' },
                    { label: '播放最高', value: 'plays' },
                    { label: '互动率', value: 'engagement' },
                    { label: '最新更新', value: 'default' },
                  ]}
                />
              </Space>
            </Col>
          </Row>

          {visiblePieces.length === 0 ? (
            <Empty description="当前筛选下暂无内容母片" style={{ padding: '32px 0' }} />
          ) : (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {visiblePieces.map((piece) => {
                const plan = computePiecePublishPlan(piece);
                const doneCnt = plan.publishedPlats.length;
                const totalApp = plan.totalApp;
                const perf = pipelineAnalytics.piecePerfByKey[piece.piece_key];
                const tierMeta =
                  perf && perf.tracked_count > 0 && (perf.tier === 'S' || perf.tier === 'A' || perf.tier === 'B')
                    ? TIER_BADGE[perf.tier]
                    : null;
                const bestPlatMeta = perf?.best_platform ? PUBLISHER_PLATFORM_META[perf.best_platform] : null;
                const bestPlatAccent = perf?.best_platform ? PLATFORM_ACCENT[perf.best_platform] : '#94a3b8';
                const hasWarn = (perf?.warnings.length || 0) > 0;
                const uaReuse = evaluateContentUaSuitability(perf, piece.creative_status);

                return (
                  <div
                    key={piece.piece_key}
                    style={{
                      padding: 14,
                      borderRadius: 14,
                      background: 'linear-gradient(155deg, rgba(20, 30, 52, 0.94), rgba(12, 18, 34, 0.96))',
                      border: `1px solid ${hasWarn ? 'rgba(251, 191, 36, 0.42)' : 'rgba(148, 163, 184, 0.22)'}`,
                    }}
                  >
                    <Row gutter={[14, 14]} align="middle">
                      {/* 1. 左侧缩略图（点一下弹高清播放器/4图预览 + 右上角表现分层徽章） */}
                      <Col xs={24} sm={5} lg={3}>
                        <div
                          onClick={() => setPreviewPiece(piece)}
                          style={{
                            position: 'relative',
                            width: '100%',
                            maxWidth: 112,
                            aspectRatio: '3 / 4',
                            borderRadius: 10,
                            overflow: 'hidden',
                            background: '#050814',
                            border: '1px solid rgba(148, 163, 184, 0.25)',
                            cursor: 'pointer',
                            margin: '0 auto',
                          }}
                        >
                          {piece.cover_url ? (
                            <img
                              src={piece.cover_url}
                              alt={piece.title}
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : piece.video_url ? (
                            <video
                              src={piece.video_url}
                              preload="metadata"
                              muted
                              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                            />
                          ) : null}
                          <div
                            style={{
                              position: 'absolute',
                              inset: 0,
                              background: 'linear-gradient(to top, rgba(0,0,0,0.75) 0%, rgba(0,0,0,0.08) 50%)',
                              display: 'flex',
                              flexDirection: 'column',
                              justifyContent: 'space-between',
                              padding: 6,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 4 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 700,
                                  padding: '1px 5px',
                                  borderRadius: 5,
                                  background: piece.media_type === 'images' ? 'rgba(244,114,182,0.92)' : 'rgba(56,189,248,0.92)',
                                  color: '#09101f',
                                }}
                              >
                                {piece.media_type === 'images' ? `🖼️${piece.image_urls.length || 4}图` : '🎬1080p'}
                              </span>
                              {tierMeta && (
                                <span
                                  style={{
                                    fontSize: 9,
                                    fontWeight: 800,
                                    padding: '1px 5px',
                                    borderRadius: 5,
                                    background: tierMeta.bg,
                                    color: tierMeta.color,
                                  }}
                                >
                                  {tierMeta.label}
                                </span>
                              )}
                            </div>
                            <span
                              style={{
                                alignSelf: 'center',
                                fontSize: 11,
                                fontWeight: 600,
                                color: '#f8fafc',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                              }}
                            >
                              {piece.media_type === 'images' ? <PictureOutlined /> : <PlayCircleOutlined />} 预览
                            </span>
                          </div>
                        </div>
                      </Col>

                      {/* 2. 中左：母片信息 + 题材方向标签 + 跨平台汇总表现条 */}
                      <Col xs={24} sm={19} lg={6}>
                        <Space direction="vertical" size={6} style={{ width: '100%' }}>
                          <Space wrap size={5}>
                            {perf && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  padding: '1px 7px',
                                  borderRadius: 6,
                                  background: `${perf.direction_color}22`,
                                  border: `1px solid ${perf.direction_color}66`,
                                  color: perf.direction_color,
                                }}
                              >
                                {perf.direction_label}
                              </span>
                            )}
                            {piece.creative_status === 'winning' && (
                              <Tag color="gold" style={{ margin: 0, fontWeight: 700, fontSize: 11 }}>
                                🏆 主推赢家
                              </Tag>
                            )}
                            <Tag
                              color={doneCnt === totalApp ? 'success' : doneCnt > 0 ? 'processing' : 'default'}
                              style={{ margin: 0, fontSize: 11 }}
                            >
                              已分发 {doneCnt}/{totalApp}
                            </Tag>
                            <Tooltip title={uaReuse.tooltip}>
                              <Tag
                                color={
                                  uaReuse.level === 'ua_ready'
                                    ? 'purple'
                                    : uaReuse.level === 'creator_ready'
                                      ? 'cyan'
                                      : 'default'
                                }
                                style={{ margin: 0, fontSize: 11, cursor: 'help' }}
                              >
                                {uaReuse.label}
                              </Tag>
                            </Tooltip>
                            {bestPlatMeta && (
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 700,
                                  color: bestPlatAccent,
                                  padding: '1px 6px',
                                  borderRadius: 6,
                                  background: 'rgba(15, 23, 42, 0.8)',
                                  border: `1px solid ${bestPlatAccent}44`,
                                }}
                              >
                                👑 {bestPlatMeta.shortLabel}最爆
                              </span>
                            )}
                          </Space>

                          <div
                            style={{
                              fontSize: 14,
                              fontWeight: 700,
                              color: '#f8fafc',
                              lineHeight: 1.38,
                            }}
                          >
                            {piece.title}
                          </div>

                          {piece.summary && (
                            <Paragraph
                              style={{ margin: 0, fontSize: 11, color: '#94a3b8' }}
                              ellipsis={{ rows: 1 }}
                            >
                              {piece.summary}
                            </Paragraph>
                          )}

                          {/* 跨平台汇总数据条（只要有真实回流播放或口令归因就展示，零估算） */}
                          {perf && (perf.tracked_count > 0 || perf.total_attributed_users > 0) ? (
                            <div
                              style={{
                                padding: '7px 9px',
                                borderRadius: 9,
                                background: 'rgba(9, 14, 28, 0.78)',
                                border: '1px solid rgba(148, 163, 184, 0.16)',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 6,
                                  flexWrap: 'wrap',
                                  fontSize: 11,
                                }}
                              >
                                <span style={{ color: '#cbd5e1' }}>
                                  合计 <strong style={{ color: '#f8fafc', fontSize: 13 }}>{fmtMetricCount(perf.total_plays)}</strong> 播
                                  {perf.engagement_rate !== null && (
                                    <span style={{ color: '#38bdf8', marginLeft: 6, fontWeight: 600 }}>
                                      互动 {fmtMetricPct(perf.engagement_rate)}
                                    </span>
                                  )}
                                </span>
                                {perf.total_attributed_users > 0 && (
                                  <span style={{ color: '#34d399', fontWeight: 700 }}>
                                    🎮 引流 +{perf.total_attributed_users}人
                                  </span>
                                )}
                              </div>

                              {/* 4 色平台播放占比堆叠条 */}
                              {perf.platform_play_shares.length > 0 && (
                                <Tooltip
                                  title={perf.platform_play_shares
                                    .map(
                                      (s) =>
                                        `${PUBLISHER_PLATFORM_META[s.platform].shortLabel} ${fmtMetricCount(s.plays)} (${Math.round(s.pct)}%)`,
                                    )
                                    .join(' · ')}
                                >
                                  <div
                                    style={{
                                      marginTop: 5,
                                      height: 5,
                                      borderRadius: 999,
                                      overflow: 'hidden',
                                      display: 'flex',
                                      gap: 1,
                                      background: 'rgba(148, 163, 184, 0.15)',
                                    }}
                                  >
                                    {perf.platform_play_shares.map((s) => (
                                      <div
                                        key={s.platform}
                                        style={{
                                          width: `${Math.max(4, Math.min(100, Math.round(s.pct)))}%`,
                                          background: PLATFORM_ACCENT[s.platform],
                                          height: '100%',
                                        }}
                                      />
                                    ))}
                                  </div>
                                </Tooltip>
                              )}

                              <div
                                style={{
                                  marginTop: 5,
                                  fontSize: 10,
                                  color: '#94a3b8',
                                  display: 'flex',
                                  gap: 8,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <span>👍 {fmtMetricCount(perf.total_likes)}</span>
                                <span>💬 {fmtMetricCount(perf.total_comments)}</span>
                                <span>⭐ {fmtMetricCount(perf.total_favs)}</span>
                                <span>↗ {fmtMetricCount(perf.total_shares)}</span>
                              </div>
                            </div>
                          ) : doneCnt > 0 ? (
                            <div
                              style={{
                                fontSize: 11,
                                color: '#94a3b8',
                                padding: '4px 8px',
                                borderRadius: 7,
                                background: 'rgba(15, 23, 42, 0.6)',
                                border: '1px dashed rgba(148, 163, 184, 0.22)',
                              }}
                            >
                              ⏳ 已发 {doneCnt} 平台，等待 10 分钟定时回流播放数据
                            </div>
                          ) : (
                            <Text style={{ fontSize: 11, color: '#64748b', fontFamily: 'monospace' }}>
                              {piece.creative_id}
                            </Text>
                          )}
                        </Space>
                      </Col>

                      {/* 3. 中右：四平台分发与实时数据卡格子（每格直接展示本篇在该平台的真实数据！） */}
                      <Col xs={24} lg={12}>
                        <Row gutter={[8, 8]}>
                          {PUBLISHER_PLATFORM_ORDER.map((plat) => {
                            const meta = PUBLISHER_PLATFORM_META[plat];
                            const accent = PLATFORM_ACCENT[plat];
                            const applicable = piece.applicable_platforms.includes(plat);
                            const job = piece.jobs_by_platform[plat];
                            const platPerf = perf?.platforms[plat];
                            const isBestOnPiece =
                              Boolean(perf?.best_platform) && perf?.best_platform === plat && (platPerf?.plays || 0) > 0;
                            const isCreating = busyKey === `${piece.piece_key}::${plat}`;

                            if (!applicable) {
                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <div
                                    style={{
                                      padding: '10px 8px',
                                      borderRadius: 10,
                                      background: 'rgba(15, 23, 42, 0.36)',
                                      border: '1px dashed rgba(100, 116, 139, 0.24)',
                                      textAlign: 'center',
                                      minHeight: 112,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      justifyContent: 'center',
                                      gap: 4,
                                      opacity: 0.52,
                                    }}
                                  >
                                    <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8' }}>
                                      {meta.shortLabel}
                                    </span>
                                    <span style={{ fontSize: 11, color: '#64748b' }}>仅图文不适用</span>
                                  </div>
                                </Col>
                              );
                            }

                            // 尚未排期 -> 可点击「+ 排入」
                            if (!job) {
                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <Tooltip title={`点击自动生成 ${meta.label} 专属标题、文案与口令码并排入队列`}>
                                    <button
                                      type="button"
                                      disabled={isCreating}
                                      onClick={() => void handleScheduleSinglePlatform(piece, plat)}
                                      style={{
                                        width: '100%',
                                        minHeight: 112,
                                        padding: '10px 8px',
                                        borderRadius: 10,
                                        background: 'rgba(15, 23, 42, 0.52)',
                                        border: '1px dashed rgba(148, 163, 184, 0.34)',
                                        cursor: isCreating ? 'wait' : 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 6,
                                        color: '#cbd5e1',
                                      }}
                                    >
                                      <span style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                                        {meta.shortLabel}
                                      </span>
                                      <span style={{ fontSize: 11, color: '#94a3b8' }}>
                                        {isCreating ? '生成中…' : '⚪ 未排期'}
                                      </span>
                                      <span
                                        style={{
                                          fontSize: 11,
                                          fontWeight: 600,
                                          color: '#38bdf8',
                                        }}
                                      >
                                        + 一键排入
                                      </span>
                                    </button>
                                  </Tooltip>
                                </Col>
                              );
                            }

                            const isDone = job.status === 'succeeded';
                            const isRunning = ['queued', 'running', 'awaiting_scan'].includes(job.status);
                            const isFailed = job.status === 'failed';
                            const isPending = job.status === 'pending_review';
                            const hasLiveMetrics = Boolean(platPerf?.has_metrics);
                            const hasPlatWarn = Boolean(platPerf?.visibility_warning);

                            // Case A: 已发表且已匹配到真实回流数据 -> 顶级数据指标卡！
                            if (isDone && hasLiveMetrics && platPerf) {
                              const unitLabel = plat === 'xiaohongshu' ? '阅读' : '播放';
                              const tooltipLines = [
                                `${meta.label} · 作品「${platPerf.matched_post?.title || job.short_title}」`,
                                `${unitLabel} ${platPerf.plays.toLocaleString()} · 赞 ${platPerf.likes} · 评 ${platPerf.comments} · 藏 ${platPerf.favs} · 转 ${platPerf.shares}`,
                                `综合互动率 ${fmtMetricPct(platPerf.engagement_rate)} · 传播率 ${fmtMetricPct(platPerf.viral_rate)}`,
                                ...(platPerf.attributed_users > 0 ? [`口令归因进游：+${platPerf.attributed_users} 人`] : []),
                                ...(hasPlatWarn ? [`⚠️ 异常提示：${platPerf.visibility_warning}`] : []),
                                '点击展开右侧单平台复盘与文案抽屉',
                              ].join('\n');

                              const cardSideBorder = `1px solid ${
                                hasPlatWarn
                                  ? 'rgba(251, 191, 36, 0.65)'
                                  : isBestOnPiece
                                    ? 'rgba(52, 211, 153, 0.65)'
                                    : 'rgba(52, 211, 153, 0.36)'
                              }`;

                              return (
                                <Col xs={12} sm={6} key={plat}>
                                  <Tooltip title={<span style={{ whiteSpace: 'pre-line', fontSize: 12 }}>{tooltipLines}</span>}>
                                    <button
                                      type="button"
                                      onClick={() => setDrawerJobId(job.id)}
                                      style={{
                                        width: '100%',
                                        minHeight: 112,
                                        padding: '9px 10px',
                                        borderRadius: 10,
                                        background: hasPlatWarn
                                          ? 'linear-gradient(155deg, rgba(120, 53, 15, 0.34), rgba(18, 22, 38, 0.95))'
                                          : isBestOnPiece
                                            ? 'linear-gradient(155deg, rgba(16, 185, 129, 0.2), rgba(15, 23, 42, 0.96))'
                                            : 'linear-gradient(155deg, rgba(22, 34, 58, 0.92), rgba(12, 19, 36, 0.96))',
                                        borderTop: `2.5px solid ${hasPlatWarn ? '#f59e0b' : accent}`,
                                        borderRight: cardSideBorder,
                                        borderBottom: cardSideBorder,
                                        borderLeft: cardSideBorder,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        gap: 4,
                                        textAlign: 'left',
                                        fontVariantNumeric: 'tabular-nums',
                                      }}
                                    >
                                      {/* 顶行：平台名 + 冠标/异常/已发态 */}
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', gap: 4 }}>
                                        <span style={{ fontSize: 11, fontWeight: 700, color: accent }}>
                                          {meta.shortLabel}
                                        </span>
                                        {hasPlatWarn ? (
                                          <span
                                            style={{
                                              fontSize: 10,
                                              fontWeight: 800,
                                              color: '#fcd34d',
                                              background: 'rgba(245, 158, 11, 0.24)',
                                              padding: '0 5px',
                                              borderRadius: 4,
                                            }}
                                          >
                                            ⚠️ 受限
                                          </span>
                                        ) : isBestOnPiece ? (
                                          <span
                                            style={{
                                              fontSize: 10,
                                              fontWeight: 800,
                                              color: '#fde68a',
                                              background: 'rgba(245, 158, 11, 0.22)',
                                              padding: '0 5px',
                                              borderRadius: 4,
                                            }}
                                          >
                                            👑 最爆
                                          </span>
                                        ) : (
                                          <span style={{ fontSize: 10, fontWeight: 600, color: '#34d399' }}>● 已发</span>
                                        )}
                                      </div>

                                      {/* 中行：核心播放/阅读大数字 + 互动率 */}
                                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', width: '100%', gap: 4 }}>
                                        <div style={{ display: 'flex', alignItems: 'baseline', gap: 3 }}>
                                          <span style={{ fontSize: 19, fontWeight: 800, color: '#f8fafc', lineHeight: 1.05 }}>
                                            {fmtMetricCount(platPerf.plays)}
                                          </span>
                                          <span style={{ fontSize: 10, color: '#94a3b8' }}>
                                            {plat === 'xiaohongshu' ? '看' : '播'}
                                          </span>
                                        </div>
                                        <span
                                          style={{
                                            fontSize: 10,
                                            fontWeight: 700,
                                            color:
                                              platPerf.engagement_rate !== null && platPerf.engagement_rate >= 0.04
                                                ? '#34d399'
                                                : '#94a3b8',
                                            background: 'rgba(15, 23, 42, 0.8)',
                                            padding: '1px 5px',
                                            borderRadius: 5,
                                          }}
                                        >
                                          互动 {fmtMetricPct(platPerf.engagement_rate)}
                                        </span>
                                      </div>

                                      {/* 异常警告条 或 互动微指标行 */}
                                      {hasPlatWarn ? (
                                        <div
                                          style={{
                                            fontSize: 10,
                                            fontWeight: 700,
                                            color: '#fde68a',
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            width: '100%',
                                          }}
                                        >
                                          ⚠️ {platPerf.visibility_warning}
                                        </div>
                                      ) : (
                                        <div
                                          style={{
                                            fontSize: 10,
                                            color: '#cbd5e1',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            width: '100%',
                                            gap: 3,
                                          }}
                                        >
                                          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            👍{fmtMetricCount(platPerf.likes)} · 💬{fmtMetricCount(platPerf.comments)} · ⭐{fmtMetricCount(platPerf.favs)}
                                          </span>
                                          {platPerf.attributed_users > 0 && (
                                            <span style={{ color: '#34d399', fontWeight: 800, flexShrink: 0 }}>
                                              +{platPerf.attributed_users}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                    </button>
                                  </Tooltip>
                                </Col>
                              );
                            }

                            // Case B: 其他状态（待批准 / 上传中 / 失败 / 已发但平台未查到 / 已发待回流）-> 等高清晰交互格
                            const isMissingOnPlatform = Boolean(isDone && platPerf?.missing_on_platform);
                            const tileBg = isMissingOnPlatform
                              ? 'rgba(245, 158, 11, 0.18)'
                              : isDone
                                ? 'rgba(16, 185, 129, 0.14)'
                                : isRunning
                                  ? 'rgba(56, 189, 248, 0.16)'
                                  : isFailed
                                    ? 'rgba(239, 68, 68, 0.16)'
                                    : isPending
                                      ? 'rgba(245, 158, 11, 0.15)'
                                      : 'rgba(100, 116, 139, 0.14)';
                            const tileBorder = isMissingOnPlatform
                              ? 'rgba(251, 191, 36, 0.68)'
                              : isDone
                                ? 'rgba(52, 211, 153, 0.48)'
                                : isRunning
                                  ? 'rgba(56, 189, 248, 0.5)'
                                  : isFailed
                                    ? 'rgba(248, 113, 113, 0.55)'
                                    : isPending
                                      ? 'rgba(251, 191, 36, 0.48)'
                                      : 'rgba(148, 163, 184, 0.3)';
                            const statusText = isMissingOnPlatform
                              ? '⚠️ 平台未查到'
                              : isDone
                                ? job.publish_mode === 'draft'
                                  ? '🟢 已存草稿'
                                  : '🟢 已发表'
                                : job.status === 'awaiting_scan'
                                  ? '📱 待扫码'
                                  : isRunning
                                    ? '🔵 上传中…'
                                    : isFailed
                                      ? '🔴 失败·重试'
                                      : isPending
                                        ? '🟡 待批准'
                                        : JOB_STATUS_META[job.status]?.label || job.status;
                            const statusColor = isMissingOnPlatform
                              ? '#fcd34d'
                              : isDone
                                ? '#34d399'
                                : isRunning
                                  ? '#38bdf8'
                                  : isFailed
                                    ? '#f87171'
                                    : '#fbbf24';

                            return (
                              <Col xs={12} sm={6} key={plat}>
                                <Tooltip
                                  title={
                                    isFailed
                                      ? `失败原因：${job.error_message || job.step_text}`
                                      : isMissingOnPlatform
                                        ? `单号 #${job.id} · 已在${meta.shortLabel}后台完成多轮同步，但作品管理库未查到此视频（疑似未发布成功或被吞稿），点击打开抽屉核查并一键重发`
                                        : isDone
                                          ? `单号 #${job.id} · 已发布，等待下一轮 10 分钟数据回流（可点击同步账号立刻拉取）`
                                          : `单号 #${job.id} · 点击查看/编辑文案或查看回执`
                                  }
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isRunning) setActiveModalJobId(job.id);
                                      else setDrawerJobId(job.id);
                                    }}
                                    style={{
                                      width: '100%',
                                      minHeight: 112,
                                      padding: '9px 8px',
                                      borderRadius: 10,
                                      background: tileBg,
                                      borderTop: `2.5px solid ${isMissingOnPlatform ? '#f59e0b' : accent}`,
                                      borderRight: `1px solid ${tileBorder}`,
                                      borderBottom: `1px solid ${tileBorder}`,
                                      borderLeft: `1px solid ${tileBorder}`,
                                      cursor: 'pointer',
                                      display: 'flex',
                                      flexDirection: 'column',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      gap: 5,
                                      textAlign: 'center',
                                    }}
                                  >
                                    <span style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                                      {meta.shortLabel}
                                    </span>
                                    <span style={{ fontSize: 12, fontWeight: 700, color: statusColor }}>
                                      {statusText}
                                    </span>
                                    <span style={{ fontSize: 11, color: isMissingOnPlatform ? '#fde68a' : '#94a3b8' }}>
                                      {isMissingOnPlatform
                                        ? '未入库 · 点此重发'
                                        : isDone
                                          ? '⏳ 数据待回流'
                                          : job.gift_code
                                            ? `码 ${job.gift_code}`
                                            : `#${job.id}`}
                                    </span>
                                  </button>
                                </Tooltip>
                              </Col>
                            );
                          })}
                        </Row>
                      </Col>

                      {/* 4. 远右侧：整支母片的一键全平台发（内置 4 层防重保护） */}
                      <Col xs={24} lg={3} style={{ textAlign: 'right' }}>
                        <Space direction="vertical" size={8} style={{ width: '100%' }}>
                          {plan.publishablePlats.length > 0 ? (() => {
                            const toSendNames = plan.publishablePlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const skippedPubNames = plan.publishedPlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const skippedActNames = plan.activePlats
                              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
                              .join('、');
                            const tooltipLines = [
                              !overview?.runner_online
                                ? '⚠️ 本机 Runner 未在线，请先启动执行器'
                                : `🚀 本次将一键并行派发 ${plan.publishablePlats.length} 平台：${toSendNames}`,
                              ...(plan.missingPlats.length > 0
                                ? [`✨ 其中 ${plan.missingPlats.length} 个未排期平台自动生成 S 级原生文案并直发`]
                                : []),
                              ...(plan.failedPlats.length > 0
                                ? [`🔁 自动重试 ${plan.failedPlats.length} 个失败平台`]
                                : []),
                              ...(plan.publishedPlats.length > 0
                                ? [`🛡️ 防重保护：自动跳过已发平台（${skippedPubNames}），绝不重复发布`]
                                : ['🛡️ 服务端 4 层防重保护（含官方作品库实查），绝不重复发布']),
                              ...(plan.activePlats.length > 0
                                ? [`⏳ 自动跳过进行中平台（${skippedActNames}）`]
                                : []),
                            ].join('\n');
                            const isFullyFresh = plan.publishedPlats.length === 0 && plan.activePlats.length === 0;
                            return (
                              <Tooltip title={<span style={{ whiteSpace: 'pre-line', fontSize: 12 }}>{tooltipLines}</span>}>
                                <Button
                                  size="small"
                                  type="primary"
                                  block
                                  icon={<RocketOutlined />}
                                  loading={busyKey === `publish_all_${piece.piece_key}`}
                                  disabled={!overview?.runner_online}
                                  onClick={() => void handlePublishAllForPiece(piece)}
                                  style={
                                    !overview?.runner_online
                                      ? {
                                          background: 'rgba(148, 163, 184, 0.16)',
                                          borderColor: 'rgba(148, 163, 184, 0.3)',
                                          color: '#94a3b8',
                                        }
                                      : {
                                          background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                                          borderColor: '#60a5fa',
                                          fontWeight: 700,
                                        }
                                  }
                                >
                                  {isFullyFresh
                                    ? `一键全平台发 (${plan.publishablePlats.length})`
                                    : `一键补发余 ${plan.publishablePlats.length} 平台`}
                                </Button>
                              </Tooltip>
                            );
                          })() : plan.activePlats.length > 0 ? (
                            <Tooltip
                              title={`正在自动分发：${plan.activePlats.map((p) => PUBLISHER_PLATFORM_META[p].shortLabel).join('、')}${
                                plan.publishedPlats.length > 0
                                  ? `；已发 ${plan.publishedPlats.length} 平台已受防重保护`
                                  : ''
                              }`}
                            >
                              <Tag color="processing" style={{ margin: 0, textAlign: 'center', padding: '4px 8px', width: '100%' }}>
                                ⏳ 分发中 ({plan.activePlats.length}平台)
                              </Tag>
                            </Tooltip>
                          ) : (
                            <Tooltip title="全适用平台均已正式发表，防重保护已锁定，不会重复发布">
                              <Tag color="success" style={{ margin: 0, textAlign: 'center', padding: '4px 8px', width: '100%' }}>
                                🛡️ 全平台已发 ({doneCnt}/{totalApp})
                              </Tag>
                            </Tooltip>
                          )}
                          {plan.publishedPlats.length > 0 && plan.publishablePlats.length > 0 && (
                            <div style={{ fontSize: 10, color: '#34d399', textAlign: 'center', lineHeight: 1.3 }}>
                              🛡️ 已发 {plan.publishedPlats.length} 平台自动跳过
                            </div>
                          )}
                          {piece.active_job_ids.length > 0 ? (
                            <Tooltip title="该内容有正在执行或等待扫码的平台任务，请先中止后再删除">
                              <Button size="small" block danger disabled icon={<DeleteOutlined />}>
                                删除内容
                              </Button>
                            </Tooltip>
                          ) : (
                            <Popconfirm
                              title="确认彻底删除该条内容？"
                              description={
                                doneCnt > 0
                                  ? `将移除素材登记与全部 ${piece.all_job_ids.length} 条平台任务。注意：其中 ${doneCnt} 个平台已发布，删除仅清理经分管线记录，不会撤回平台已发作品。`
                                  : `审核不通过可直接删除，将同步移除素材登记与关联的 ${piece.all_job_ids.length} 条平台任务。`
                              }
                              okText="确认删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => void handleDeletePiece(piece)}
                            >
                              <Button
                                size="small"
                                block
                                danger
                                icon={<DeleteOutlined />}
                                loading={busyKey === `delete_piece_${piece.piece_key}`}
                              >
                                删除内容
                              </Button>
                            </Popconfirm>
                          )}
                        </Space>
                      </Col>
                    </Row>
                  </div>
                );
              })}
            </Space>
          )}
        </Space>
      </Card>

      {/* Layer 3: 可折叠底部明细（已发作品播放回流 + 原始任务日志，不干扰主工作台） */}
      <Collapse
        items={[
          {
            key: 'recent_posts',
            label: `📈 各传播渠道已发作品实时回流（共 ${allRecentPosts.length} 条 · 每 10 分钟自动更新）`,
            children:
              allRecentPosts.length > 0 ? (
                <Table
                  rowKey={(r) => `${r.platform}_${r.feed_id || r.title}_${r.create_time}`}
                  columns={postCols}
                  dataSource={allRecentPosts}
                  pagination={{ pageSize: 8 }}
                  size="small"
                  scroll={{ x: 880 }}
                />
              ) : (
                <Empty description="暂无已发作品回流数据（绑定账号并发布后每 10 分钟自动拉取）" />
              ),
          },
          {
            key: 'raw_jobs',
            label: `📋 全部底层执行任务日志（共 ${overview?.jobs?.length ?? 0} 条 · 含扫码/同步/失败排查）`,
            children: (
              <Table
                rowKey="id"
                size="small"
                pagination={{ pageSize: 10 }}
                dataSource={overview?.jobs || []}
                columns={[
                  { title: '单号', dataIndex: 'id', width: 70, render: (id: number) => `#${id}` },
                  {
                    title: '平台',
                    dataIndex: 'platform',
                    width: 100,
                    render: (p: PublisherPlatform) => {
                      const m = PUBLISHER_PLATFORM_META[p || 'wx_channels'];
                      return <Tag color={m.tagColor}>{m.shortLabel}</Tag>;
                    },
                  },
                  { title: '类型', dataIndex: 'action', width: 105 },
                  {
                    title: '状态',
                    dataIndex: 'status',
                    width: 110,
                    render: (st: WxChannelsJobStatus) => {
                      const m = JOB_STATUS_META[st] || JOB_STATUS_META.pending_review;
                      return <Tag color={m.color}>{m.label}</Tag>;
                    },
                  },
                  { title: '说明 / 报错', dataIndex: 'step_text', ellipsis: true },
                  {
                    title: '更新时间',
                    dataIndex: 'updated_at',
                    width: 130,
                    render: (ts: number) => dayjs(ts).format('MM-DD HH:mm'),
                  },
                  {
                    title: '操作',
                    width: 150,
                    render: (_, r) => {
                      const isActive = r.status === 'running' || r.status === 'awaiting_scan';
                      return (
                        <Space size={4}>
                          <Button size="small" type="link" onClick={() => setActiveModalJobId(r.id)}>
                            查看实况
                          </Button>
                          {isActive ? (
                            <Tooltip title="执行中/待扫码任务请先中止后再删除">
                              <Button size="small" type="link" danger disabled icon={<DeleteOutlined />} />
                            </Tooltip>
                          ) : (
                            <Popconfirm
                              title={`删除任务 #${r.id}？`}
                              okText="删除"
                              cancelText="取消"
                              okButtonProps={{ danger: true }}
                              onConfirm={() => void handleDeleteJob(r)}
                            >
                              <Button
                                size="small"
                                type="link"
                                danger
                                icon={<DeleteOutlined />}
                                loading={busyKey === `delete_job_${r.id}`}
                              >
                                删除
                              </Button>
                            </Popconfirm>
                          )}
                        </Space>
                      );
                    },
                  },
                ]}
              />
            ),
          },
        ]}
      />

      {/* 右侧单平台清爽审核/编辑抽屉（点击任意平台格子弹出） */}
      <Drawer
        open={drawerJob !== null}
        onClose={() => setDrawerJobId(null)}
        width={580}
        title={
          drawerJob && (
            <Space wrap>
              <Tag color={PUBLISHER_PLATFORM_META[(drawerJob.platform || 'wx_channels') as PublisherPlatform]?.tagColor}>
                {PUBLISHER_PLATFORM_META[(drawerJob.platform || 'wx_channels') as PublisherPlatform]?.label}
              </Tag>
              <span>发片单 #{drawerJob.id}</span>
              <Tag color={(JOB_STATUS_META[drawerJob.status] || JOB_STATUS_META.pending_review).color}>
                {(JOB_STATUS_META[drawerJob.status] || JOB_STATUS_META.pending_review).label}
              </Tag>
            </Space>
          )
        }
      >
        {drawerJob && (() => {
          const plat = (drawerJob.platform || 'wx_channels') as PublisherPlatform;
          const edit = editsById[drawerJob.id];
          const isEditable = ['pending_review', 'failed', 'rejected', 'cancelled'].includes(drawerJob.status);
          const busy = busyKey === `review_${drawerJob.id}`;
          const titleCfg = PLATFORM_TITLE_LIMIT[plat];
          const curTitle = edit?.short_title ?? drawerJob.short_title;
          const curDesc = edit?.description ?? drawerJob.description;
          const curTags = (edit?.tagsText ?? drawerJob.tags.join(' '))
            .split(/[\s,，#]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          const curPinned = edit?.pinned_comment ?? drawerJob.pinned_comment ?? '';
          const liveLint = lintPublishingCopy(plat, {
            short_title: curTitle,
            description: curDesc,
            tags: curTags,
            pinned_comment: curPinned,
          });
          const lintColor =
            liveLint.grade === 'S'
              ? '#34d399'
              : liveLint.grade === 'A'
                ? '#38bdf8'
                : liveLint.grade === 'B'
                  ? '#fbbf24'
                  : '#f87171';

          return (
            <Space direction="vertical" size={14} style={{ width: '100%' }}>
              {drawerJob.step_text && (
                <Alert
                  type={
                    drawerJob.status === 'succeeded'
                      ? 'success'
                      : drawerJob.status === 'failed'
                        ? 'error'
                        : 'info'
                  }
                  showIcon
                  message={drawerJob.step_text}
                  description={drawerJob.error_message || undefined}
                />
              )}

              {/* 📊 本篇在当前平台的实时回流表现面板 */}
              {(drawerJob.status === 'succeeded' || drawerJobPerf?.has_metrics) && (
                <div
                  style={{
                    padding: '12px 14px',
                    borderRadius: 12,
                    background: 'linear-gradient(150deg, rgba(16, 26, 50, 0.96), rgba(10, 16, 32, 0.98))',
                    border: `1px solid ${
                      drawerJobPerf?.visibility_warning
                        ? 'rgba(251, 191, 36, 0.55)'
                        : 'rgba(56, 189, 248, 0.34)'
                    }`,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 10,
                      flexWrap: 'wrap',
                      gap: 6,
                    }}
                  >
                    <span style={{ fontSize: 13, fontWeight: 800, color: '#f8fafc' }}>
                      📊 本篇在【{PUBLISHER_PLATFORM_META[plat].label}】实时表现
                    </span>
                    <Space size={6}>
                      {drawerJobPerf?.has_metrics && (
                        <Tag color="cyan" style={{ margin: 0, fontSize: 11 }}>
                          {drawerJobPerf.matched_post?.status_label || '已发布'}
                        </Tag>
                      )}
                      <Button
                        size="small"
                        icon={<SyncOutlined />}
                        disabled={!overview?.runner_online}
                        onClick={() => void handleTriggerAccountAction(plat, 'sync_account')}
                      >
                        立即刷新
                      </Button>
                    </Space>
                  </div>

                  {drawerJobPerf?.missing_on_platform ? (
                    <Alert
                      type="error"
                      showIcon
                      style={{ marginBottom: 10 }}
                      message={`⚠️ ${PUBLISHER_PLATFORM_META[plat].shortLabel}后台作品库未查到此视频`}
                      description={`任务 #${drawerJob.id} 虽曾记录为完成，但随后多次同步${PUBLISHER_PLATFORM_META[plat].label}官方作品列表均未发现该视频（疑似提交时登录失效/被风控拦截或已被删除）。可直接点击右侧按钮一键重发。`}
                      action={
                        <Button
                          size="small"
                          type="primary"
                          danger
                          icon={<RocketOutlined />}
                          loading={busyKey === `republish_${drawerJob.id}`}
                          disabled={!overview?.runner_online}
                          onClick={() => void handleRepublishMissingJob(drawerJob)}
                        >
                          一键重发
                        </Button>
                      }
                    />
                  ) : drawerJobPerf?.visibility_warning ? (
                    <Alert
                      type="warning"
                      showIcon
                      style={{ marginBottom: 10 }}
                      message={`可见性受限：${drawerJobPerf.visibility_warning}`}
                      description={`该作品在${PUBLISHER_PLATFORM_META[plat].shortLabel}侧处于受限/私密状态，不会进入公域推荐流，请前往官方创作者后台检查权限或修改重发。`}
                    />
                  ) : null}

                  {drawerJobPerf?.has_metrics ? (
                    <>
                      <Row gutter={[8, 8]}>
                        {[
                          { label: plat === 'xiaohongshu' ? '阅读' : '播放', value: drawerJobPerf.plays, color: '#f8fafc' },
                          { label: '点赞', value: drawerJobPerf.likes, color: '#fb7185' },
                          { label: '评论', value: drawerJobPerf.comments, color: '#38bdf8' },
                          { label: '收藏', value: drawerJobPerf.favs, color: '#fbbf24' },
                          { label: '转发', value: drawerJobPerf.shares, color: '#34d399' },
                        ].map((item) => (
                          <Col flex="1 0 18%" key={item.label}>
                            <div
                              style={{
                                padding: '8px 6px',
                                borderRadius: 8,
                                background: 'rgba(15, 23, 42, 0.8)',
                                border: '1px solid rgba(148, 163, 184, 0.14)',
                                textAlign: 'center',
                              }}
                            >
                              <div style={{ fontSize: 10, color: '#94a3b8' }}>{item.label}</div>
                              <div style={{ fontSize: 16, fontWeight: 800, color: item.color, marginTop: 2 }}>
                                {fmtMetricCount(item.value)}
                              </div>
                            </div>
                          </Col>
                        ))}
                      </Row>

                      <div
                        style={{
                          marginTop: 10,
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          flexWrap: 'wrap',
                          gap: 8,
                          fontSize: 12,
                          color: '#cbd5e1',
                        }}
                      >
                        <Space wrap size={12}>
                          <span>
                            综合互动率 <strong style={{ color: '#38bdf8' }}>{fmtMetricPct(drawerJobPerf.engagement_rate)}</strong>
                          </span>
                          <span>
                            传播率(藏+转) <strong style={{ color: '#a855f7' }}>{fmtMetricPct(drawerJobPerf.viral_rate)}</strong>
                          </span>
                          <span>
                            口令进游{' '}
                            <strong style={{ color: drawerJobPerf.attributed_users > 0 ? '#34d399' : '#94a3b8' }}>
                              {drawerJobPerf.attributed_users > 0 ? `+${drawerJobPerf.attributed_users} 人` : '0 人'}
                            </strong>
                          </span>
                        </Space>
                        {drawerJobPerf.matched_post?.create_time ? (
                          <span style={{ fontSize: 11, color: '#64748b' }}>
                            发布于 {dayjs(drawerJobPerf.matched_post.create_time).format('MM-DD HH:mm')}
                          </span>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <Text style={{ fontSize: 12, color: '#94a3b8' }}>
                      ⏳ 本篇刚完成发布，后台执行器每 10 分钟自动从{PUBLISHER_PLATFORM_META[plat].label}回流单篇播放与互动数据；也可以点右上角「立即刷新」马上拉取。
                    </Text>
                  )}
                </div>
              )}

              {/* 媒体预览 */}
              {drawerJob.media_type === 'images' && (drawerJob.image_urls?.length || 0) > 0 ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(4, 1fr)',
                    gap: 8,
                    background: '#050814',
                    padding: 8,
                    borderRadius: 10,
                  }}
                >
                  {drawerJob.image_urls.slice(0, 4).map((u, idx) => (
                    <a key={idx} href={u} target="_blank" rel="noreferrer">
                      <img
                        src={u}
                        alt={`图${idx + 1}`}
                        style={{ width: '100%', aspectRatio: '3 / 4', objectFit: 'cover', borderRadius: 6, display: 'block' }}
                      />
                    </a>
                  ))}
                </div>
              ) : drawerJob.video_url ? (
                <div style={{ background: '#050814', borderRadius: 10, overflow: 'hidden', textAlign: 'center' }}>
                  <video
                    controls
                    playsInline
                    preload="metadata"
                    poster={drawerJob.cover_url || undefined}
                    src={drawerJob.video_url}
                    style={{ maxHeight: 260, maxWidth: '100%' }}
                  />
                </div>
              ) : null}

              {/* ✨ 世界顶级发行文案工坊 + 实时反AI味/反硬广/反串台体检 */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'linear-gradient(145deg, rgba(24, 34, 62, 0.92), rgba(13, 20, 38, 0.96))',
                  border: `1px solid ${liveLint.grade === 'S' ? 'rgba(52, 211, 153, 0.38)' : 'rgba(251, 191, 36, 0.45)'}`,
                }}
              >
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <Space size={8}>
                      <span style={{ fontWeight: 700, fontSize: 13, color: '#f8fafc' }}>
                        文案合规检查
                      </span>
                      <span
                        style={{
                          fontSize: 12,
                          fontWeight: 800,
                          color: lintColor,
                          padding: '1px 8px',
                          borderRadius: 999,
                          background: 'rgba(15, 23, 42, 0.85)',
                          border: `1px solid ${lintColor}66`,
                        }}
                      >
                        {liveLint.grade} 级 · {liveLint.score} 分
                      </span>
                    </Space>
                    {isEditable && (
                      <Space size={6} wrap>
                        <Select
                          size="small"
                          value={copyAngle}
                          onChange={(v) => setCopyAngle(v)}
                          style={{ width: 148 }}
                          options={COPY_ANGLE_OPTIONS.map((o) => ({
                            value: o.value,
                            label: o.shortLabel,
                          }))}
                        />
                        <Button
                          size="small"
                          type="primary"
                          icon={<ThunderboltOutlined />}
                          loading={rewritingJobId === drawerJob.id}
                          onClick={() => void handleAiRewriteJob(drawerJob, copyAngle, false)}
                        >
                          AI 顶配重写
                        </Button>
                      </Space>
                    )}
                  </div>
                  {liveLint.issues.length === 0 ? (
                    <Text style={{ fontSize: 12, color: '#86efac' }}>
                      文案格式与发布规范检查通过
                    </Text>
                  ) : (
                    <Space direction="vertical" size={4} style={{ width: '100%' }}>
                      {liveLint.issues.map((iss, idx) => (
                        <Text
                          key={idx}
                          style={{
                            fontSize: 12,
                            color: iss.severity === 'error' ? '#fca5a5' : '#fde68a',
                            display: 'block',
                          }}
                        >
                          {iss.severity === 'error' ? '🚫' : '⚠️'} 命中「{iss.match}」：{iss.reason}
                        </Text>
                      ))}
                    </Space>
                  )}
                  {copyRationaleById[drawerJob.id] && (
                    <Text style={{ fontSize: 11, color: '#94a3b8' }}>
                      💡 {copyRationaleById[drawerJob.id]}
                    </Text>
                  )}
                </Space>
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {titleCfg.label}（当前 {curTitle.length} 字）
                </Text>
                <Input
                  value={curTitle}
                  disabled={!isEditable}
                  maxLength={titleCfg.max + 10}
                  onChange={(e) => updateEdit(drawerJob.id, { short_title: e.target.value })}
                />
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {drawerJob.media_type === 'images' ? '图文正文描述' : '视频描述正文'}（当前 {curDesc.length} 字 · 正文只说人话，口令放首评）
                </Text>
                <Input.TextArea
                  rows={4}
                  value={curDesc}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { description: e.target.value })}
                />
              </div>

              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  #话题标签（空格分隔）
                </Text>
                <Input
                  value={edit?.tagsText ?? drawerJob.tags.join(' ')}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { tagsText: e.target.value })}
                />
              </div>

              {plat === 'wx_channels' && (
                <Card size="small" style={{ background: 'rgba(15, 23, 42, 0.55)', borderColor: 'rgba(34, 197, 94, 0.3)' }}>
                  <Space direction="vertical" size={8} style={{ width: '100%' }}>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        视频号自动挂载小游戏名称（留空则不挂载）
                      </Text>
                      <Input
                        prefix={<LinkOutlined />}
                        value={edit?.mount_minigame_name ?? drawerJob.mount_minigame_name}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { mount_minigame_name: e.target.value })}
                      />
                    </div>
                    <Space wrap>
                      <Checkbox
                        checked={edit?.require_minigame_mount ?? drawerJob.require_minigame_mount}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { require_minigame_mount: e.target.checked })}
                      >
                        未挂上小游戏时强拦截报错
                      </Checkbox>
                      <Checkbox
                        checked={edit?.declare_original ?? drawerJob.declare_original}
                        disabled={!isEditable}
                        onChange={(e) => updateEdit(drawerJob.id, { declare_original: e.target.checked })}
                      >
                        勾选「声明原创」
                      </Checkbox>
                    </Space>
                  </Space>
                </Card>
              )}

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    📌 置顶口令首评（口令与微信搜入口统一收在这里，不污染正文自然流）
                  </Text>
                  {curPinned && (
                    <Button
                      size="small"
                      type="link"
                      icon={<CopyOutlined />}
                      onClick={() => void copyText(curPinned, '置顶口令首评')}
                    >
                      复制
                    </Button>
                  )}
                </div>
                <Input.TextArea
                  rows={2}
                  value={curPinned}
                  disabled={!isEditable}
                  onChange={(e) => updateEdit(drawerJob.id, { pinned_comment: e.target.value })}
                  placeholder="示例：微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【XXX】领开局补给。"
                />
              </div>

              {isEditable && (() => {
                const effectiveMode: WxChannelsPublishMode =
                  (edit?.publish_mode ?? drawerJob.publish_mode) === 'schedule' ? 'schedule' : 'publish_now';
                return (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  <Space style={{ width: '100%' }} wrap>
                    <Button
                      type="primary"
                      size="large"
                      icon={<RocketOutlined />}
                      loading={busy}
                      disabled={!overview?.runner_online}
                      onClick={() =>
                        void handleReviewJob(drawerJob, drawerJob.status === 'failed' ? 'retry' : 'approve')
                      }
                    >
                      {drawerJob.status === 'failed'
                        ? `🔁 重试 · 立即发${PUBLISHER_PLATFORM_META[plat].shortLabel}`
                        : effectiveMode === 'schedule'
                          ? '🕒 确认定时自动发表'
                          : `🚀 立即自动发表到${PUBLISHER_PLATFORM_META[plat].shortLabel}`}
                    </Button>
                    <Button
                      icon={<SaveOutlined />}
                      loading={savingDraftJobId === drawerJob.id}
                      onClick={() => void handleSaveDraft(drawerJob)}
                    >
                      仅保存修改
                    </Button>
                    {drawerJob.status === 'pending_review' && (
                      <Button danger icon={<RollbackOutlined />} onClick={() => void handleReviewJob(drawerJob, 'reject')}>
                        退回重做
                      </Button>
                    )}
                    <Popconfirm
                      title={`确认删除发片单 #${drawerJob.id}？`}
                      description="仅删除当前平台的这条任务记录，不影响该母片在其他平台的任务。"
                      okText="确认删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void handleDeleteJob(drawerJob)}
                    >
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyKey === `delete_job_${drawerJob.id}`}
                      >
                        删除此任务
                      </Button>
                    </Popconfirm>
                  </Space>
                  <Segmented
                    block
                    size="small"
                    value={effectiveMode}
                    onChange={(v) => updateEdit(drawerJob.id, { publish_mode: v as WxChannelsPublishMode })}
                    options={[
                      { label: '🚀 立即自动发表（默认）', value: 'publish_now' },
                      { label: '🕒 定时发表', value: 'schedule' },
                    ]}
                  />
                  {effectiveMode === 'schedule' && (
                    <DatePicker
                      showTime={{ format: 'HH:mm' }}
                      format="YYYY-MM-DD HH:mm"
                      style={{ width: '100%' }}
                      value={
                        (edit?.scheduled_at || drawerJob.scheduled_at)
                          ? dayjs(edit?.scheduled_at || drawerJob.scheduled_at)
                          : null
                      }
                      onChange={(d: Dayjs | null) =>
                        updateEdit(drawerJob.id, { scheduled_at: d ? d.format('YYYY-MM-DD HH:mm') : '' })
                      }
                    />
                  )}
                </Space>
                );
              })()}

              {drawerJob.status === 'succeeded' && (
                <Space wrap>
                  <Button type="primary" icon={<EyeOutlined />} onClick={() => setActiveModalJobId(drawerJob.id)}>
                    查看后台回执截图
                  </Button>
                  <Popconfirm
                    title={`确认强行在【${PUBLISHER_PLATFORM_META[plat].shortLabel}】重新发一版？`}
                    description="本片在该平台已有「已发表」记录，系统防重保护默认禁止重复发布。仅在官方后台被删稿/下架或明确想二次发布时确认。"
                    okText="确认强制重发"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() =>
                      void handleReviewJob(drawerJob, 'retry', {
                        forceRepublish: true,
                        reviewNote: '[FORCE_REPUBLISH] 抽屉人工二次确认重新发一版',
                      })
                    }
                  >
                    <Button disabled={!overview?.runner_online} loading={busyKey === `review_${drawerJob.id}`}>
                      重新发一版
                    </Button>
                  </Popconfirm>
                  <Popconfirm
                    title={`删除发片单 #${drawerJob.id} 记录？`}
                    description="仅删除经分系统中的这条发片记录，不会撤回平台后台已发布作品。"
                    okText="确认删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void handleDeleteJob(drawerJob)}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={busyKey === `delete_job_${drawerJob.id}`}
                    >
                      删除记录
                    </Button>
                  </Popconfirm>
                </Space>
              )}

              {drawerJob.status === 'queued' && (
                <Space wrap>
                  <Button type="primary" icon={<EyeOutlined />} onClick={() => setActiveModalJobId(drawerJob.id)}>
                    查看排队实况
                  </Button>
                  <Popconfirm
                    title={`取消并删除排队任务 #${drawerJob.id}？`}
                    description="删除后本机 Runner 将不会认领该任务。"
                    okText="确认删除"
                    cancelText="取消"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => void handleDeleteJob(drawerJob)}
                  >
                    <Button
                      danger
                      icon={<DeleteOutlined />}
                      loading={busyKey === `delete_job_${drawerJob.id}`}
                    >
                      删除排队任务
                    </Button>
                  </Popconfirm>
                </Space>
              )}
            </Space>
          );
        })()}
      </Drawer>

      {/* 母片全屏快速看片 / 看4图预览弹窗（看完直接一键全平台发，已发平台自动防重跳过） */}
      <Modal
        open={activePreviewPiece !== null}
        title={activePreviewPiece ? `${activePreviewPiece.title}` : ''}
        footer={
          activePreviewPiece ? (() => {
            const plan = computePiecePublishPlan(activePreviewPiece);
            const doneCnt = plan.publishedPlats.length;
            const toSendNames = plan.publishablePlats
              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
              .join('、');
            const skippedPubNames = plan.publishedPlats
              .map((p) => PUBLISHER_PLATFORM_META[p].shortLabel)
              .join('、');
            return (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <Space wrap size={8}>
                  {activePreviewPiece.active_job_ids.length > 0 ? (
                    <Tooltip title="该内容有正在执行或等待扫码的平台任务，请先中止后再删除">
                      <Button danger disabled icon={<DeleteOutlined />}>
                        删除本片
                      </Button>
                    </Tooltip>
                  ) : (
                    <Popconfirm
                      title="审核不通过，确认彻底删除本片？"
                      description={
                        doneCnt > 0
                          ? `将同步移除素材库登记与关联的 ${activePreviewPiece.all_job_ids.length} 条平台任务。注意：其中 ${doneCnt} 个平台已发布，删除仅清理经分管线记录，不会撤回平台已发作品。`
                          : `将同步移除素材库登记与关联的 ${activePreviewPiece.all_job_ids.length} 条平台任务。`
                      }
                      okText="确认删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true }}
                      onConfirm={() => void handleDeletePiece(activePreviewPiece)}
                    >
                      <Button
                        danger
                        icon={<DeleteOutlined />}
                        loading={busyKey === `delete_piece_${activePreviewPiece.piece_key}`}
                      >
                        删除本片
                      </Button>
                    </Popconfirm>
                  )}
                  {activePreviewPiece.video_url && (
                    <Button icon={<ExportOutlined />} href={activePreviewPiece.video_url} target="_blank">
                      新窗口看原片
                    </Button>
                  )}
                </Space>

                {plan.publishablePlats.length > 0 ? (
                  <Tooltip
                    title={
                      !overview?.runner_online
                        ? '本机 Runner 未在线，请先启动执行器'
                        : `将一键并行发往：${toSendNames}${
                            plan.publishedPlats.length > 0 ? `（🛡️ 自动跳过已发：${skippedPubNames}）` : '（🛡️ 服务端 4 层防重保护）'
                          }`
                    }
                  >
                    <Button
                      type="primary"
                      size="middle"
                      icon={<RocketOutlined />}
                      loading={busyKey === `publish_all_${activePreviewPiece.piece_key}`}
                      disabled={!overview?.runner_online}
                      onClick={() => void handlePublishAllForPiece(activePreviewPiece, { closePreviewModal: true })}
                      style={
                        overview?.runner_online
                          ? {
                              background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                              borderColor: '#60a5fa',
                              fontWeight: 700,
                            }
                          : undefined
                      }
                    >
                      {plan.publishedPlats.length === 0 && plan.activePlats.length === 0
                        ? `看完没问题 · 一键全平台发 (${plan.publishablePlats.length}平台)`
                        : `看完没问题 · 补发剩余 ${plan.publishablePlats.length} 平台`}
                    </Button>
                  </Tooltip>
                ) : plan.activePlats.length > 0 ? (
                  <Tag color="processing" style={{ margin: 0, padding: '5px 12px', fontSize: 13 }}>
                    ⏳ 正在自动分发 ({plan.activePlats.length}平台)
                  </Tag>
                ) : (
                  <Tag color="success" style={{ margin: 0, padding: '5px 12px', fontSize: 13 }}>
                    🛡️ 全平台均已发表 ({doneCnt}/{plan.totalApp}) · 已开启防重锁定
                  </Tag>
                )}
              </div>
            );
          })() : null
        }
        onCancel={() => setPreviewPiece(null)}
        width={660}
      >
        {activePreviewPiece && (() => {
          const plan = computePiecePublishPlan(activePreviewPiece);
          return (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              {activePreviewPiece.media_type === 'images' ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 10 }}>
                  {activePreviewPiece.image_urls.map((u, i) => (
                    <img key={i} src={u} alt={`图${i + 1}`} style={{ width: '100%', borderRadius: 8 }} />
                  ))}
                </div>
              ) : (
                <div style={{ background: '#050814', borderRadius: 10, overflow: 'hidden', textAlign: 'center' }}>
                  <video
                    controls
                    autoPlay
                    playsInline
                    src={activePreviewPiece.video_url}
                    poster={activePreviewPiece.cover_url || undefined}
                    style={{ maxHeight: 480, maxWidth: '100%' }}
                  />
                </div>
              )}

              {/* 五平台实时分发状态一览（明确标注哪些已发受防重保护、哪些点一键会立即发出） */}
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(15, 23, 42, 0.78)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <Space wrap size={6}>
                  {activePreviewPiece.applicable_platforms.map((plat) => {
                    const meta = PUBLISHER_PLATFORM_META[plat];
                    const j = activePreviewPiece.jobs_by_platform[plat];
                    const isPub = j?.status === 'succeeded' && j.publish_mode !== 'draft';
                    const isAct = Boolean(j && ['queued', 'running', 'awaiting_scan'].includes(j.status));
                    const isFail = j?.status === 'failed';
                    return (
                      <Tag
                        key={plat}
                        color={isPub ? 'success' : isAct ? 'processing' : isFail ? 'error' : 'default'}
                        style={{ margin: 0, fontSize: 11 }}
                      >
                        {meta.shortLabel} ·{' '}
                        {isPub ? '🛡️ 已发跳过' : isAct ? '⏳ 进行中' : isFail ? '失败·将重试' : j ? '待发' : '将自动建单发'}
                      </Tag>
                    );
                  })}
                </Space>
                <span style={{ fontSize: 11, color: '#94a3b8' }}>
                  {plan.publishablePlats.length > 0
                    ? `一键将发 ${plan.publishablePlats.length} 平台${plan.publishedPlats.length > 0 ? `，自动跳过 ${plan.publishedPlats.length} 个已发` : ''}`
                    : '全平台均已覆盖'}
                </span>
              </div>
            </Space>
          );
        })()}
      </Modal>

      {/* 实时执行进度 + 原生高清 PNG 二维码扫码 + 回执截图弹窗 */}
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
        width={620}
        onCancel={() => setActiveModalJobId(null)}
        footer={(() => {
          const nextPendingVerify = awaitingScanJobs.find((j) => j.id !== activeModalJob?.id) || null;
          const isBgRunning = Boolean(
            activeModalJob && ['queued', 'running'].includes(activeModalJob.status),
          );
          return [
            activeModalJob && ['queued', 'running', 'awaiting_scan'].includes(activeModalJob.status) ? (
              <Button
                key="cancel-job"
                danger
                icon={<StopOutlined />}
                onClick={() => void handleReviewJob(activeModalJob, 'cancel')}
              >
                中止任务
              </Button>
            ) : null,
            nextPendingVerify ? (
              <Button
                key="next-verify"
                type="primary"
                icon={<QrcodeOutlined />}
                onClick={() => setActiveModalJobId(nextPendingVerify.id)}
              >
                切到下一个待确认（
                {(PUBLISHER_PLATFORM_META[(nextPendingVerify.platform || 'wx_channels') as PublisherPlatform] ||
                  PUBLISHER_PLATFORM_META.wx_channels).shortLabel}{' '}
                #{nextPendingVerify.id}）
              </Button>
            ) : null,
            <Button key="close" type={nextPendingVerify ? 'default' : 'primary'} onClick={() => setActiveModalJobId(null)}>
              {isBgRunning ? '转入后台继续跑' : '关闭'}
            </Button>,
          ];
        })()}
      >
        {modalLoading && !activeModalJob ? (
          <div style={{ textAlign: 'center', padding: 40 }}>
            <Spin tip="正在连接本机 AI 执行器…" />
          </div>
        ) : activeModalJob ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            {awaitingScanJobs.length > 1 ||
            (awaitingScanJobs.length === 1 && awaitingScanJobs[0].id !== activeModalJob.id) ? (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(120, 53, 15, 0.25)',
                  border: '1px solid rgba(251, 191, 36, 0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                }}
              >
                <Text strong style={{ fontSize: 12, color: '#fef08a' }}>
                  📱 待人工确认队列 ({awaitingScanJobs.length})：
                </Text>
                {awaitingScanJobs.map((item) => {
                  const p = (item.platform || 'wx_channels') as PublisherPlatform;
                  const m = PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
                  const active = item.id === activeModalJob.id;
                  return (
                    <Button
                      key={item.id}
                      size="small"
                      type={active ? 'primary' : 'default'}
                      onClick={() => setActiveModalJobId(item.id)}
                    >
                      {m.shortLabel} #{item.id}
                      {active ? '（当前）' : ''}
                    </Button>
                  );
                })}
              </div>
            ) : null}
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
              icon={activeModalJob.status === 'failed' ? <ExclamationCircleOutlined /> : undefined}
              message={activeModalJob.step_text || '正在执行…'}
              description={activeModalJob.error_message || activeModalJob.scan_hint || undefined}
            />

            {activeModalJob.status === 'awaiting_scan' && (() => {
              const isSmsMode =
                Boolean(activeModalJob.scan_hint?.includes('[SMS]')) ||
                /短信验证|获取验证码/.test(`${activeModalJob.step_text || ''} ${activeModalJob.scan_hint || ''}`);
              if (isSmsMode) {
                return (
                  <div
                    style={{
                      padding: 18,
                      background: 'linear-gradient(155deg, rgba(15, 23, 42, 0.96), rgba(10, 16, 30, 0.98))',
                      borderRadius: 14,
                      border: '1px solid rgba(56, 189, 248, 0.45)',
                    }}
                  >
                    <Space direction="vertical" size={14} style={{ width: '100%' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                        <div style={{ fontWeight: 800, fontSize: 15, color: '#f8fafc' }}>
                          📱 {activeModalPlatformMeta.label}安全验证放行（验证通过后自动记住本机设备）
                        </div>
                        <span
                          style={{
                            fontSize: 11,
                            color: '#7dd3fc',
                            padding: '2px 8px',
                            borderRadius: 999,
                            background: 'rgba(14, 165, 233, 0.16)',
                            border: '1px solid rgba(56, 189, 248, 0.35)',
                          }}
                        >
                          实时放大画面 · 每 3.5 秒刷新
                        </span>
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          gap: 8,
                          padding: 12,
                          borderRadius: 10,
                          background: 'rgba(2, 6, 23, 0.55)',
                          border: '1px solid rgba(148, 163, 184, 0.22)',
                        }}
                      >
                        <Button
                          loading={smsSending}
                          onClick={() => void handleSubmitSmsVerify('send_sms')}
                          style={{
                            background: 'rgba(14, 165, 233, 0.18)',
                            borderColor: 'rgba(56, 189, 248, 0.65)',
                            color: '#e0f2fe',
                            fontWeight: 700,
                          }}
                        >
                          📩 1. 发送短信验证码
                        </Button>
                        <Input
                          value={smsCodeInput}
                          onChange={(e) => setSmsCodeInput(e.target.value)}
                          onPressEnter={() => void handleSubmitSmsVerify('submit_code')}
                          maxLength={8}
                          placeholder="输入 6 位验证码"
                          style={{
                            width: 175,
                            background: '#0f172a',
                            borderColor: 'rgba(56, 189, 248, 0.6)',
                            color: '#f8fafc',
                            fontWeight: 700,
                            fontSize: 15,
                            letterSpacing: 3,
                            textAlign: 'center',
                          }}
                        />
                        <Button
                          type="primary"
                          loading={smsSubmitting}
                          disabled={!smsCodeInput.trim()}
                          onClick={() => void handleSubmitSmsVerify('submit_code')}
                          style={
                            !smsCodeInput.trim()
                              ? {
                                  background: 'rgba(148, 163, 184, 0.18)',
                                  borderColor: 'rgba(148, 163, 184, 0.35)',
                                  color: '#94a3b8',
                                  fontWeight: 700,
                                }
                              : { fontWeight: 700 }
                          }
                        >
                          ✅ 2. 提交并自动发片
                        </Button>
                      </div>

                      {activeModalJob.qr_image_data_url && (
                        <div style={{ textAlign: 'center' }}>
                          <img
                            src={activeModalJob.qr_image_data_url}
                            alt={`${activeModalPlatformMeta.label}官方验证弹窗放大现场`}
                            style={{
                              width: '100%',
                              maxWidth: 480,
                              borderRadius: 12,
                              border: '1px solid rgba(148, 163, 184, 0.38)',
                              boxShadow: '0 10px 28px rgba(0, 0, 0, 0.4)',
                              display: 'block',
                              margin: '0 auto',
                            }}
                          />
                          <div style={{ marginTop: 8, fontSize: 11, color: '#94a3b8' }}>
                            已自动聚焦放大官方验证弹窗（含绑定手机掩码、倒计时与官方报错提示；点「发送」或「提交」后 2 秒内实时刷新）
                          </div>
                        </div>
                      )}
                    </Space>
                  </div>
                );
              }
              return activeModalJob.qr_image_data_url ? (
                <div
                  style={{
                    textAlign: 'center',
                    padding: 24,
                    background: 'rgba(15, 23, 42, 0.88)',
                    borderRadius: 14,
                    border: '1px solid rgba(148, 163, 184, 0.35)',
                  }}
                >
                  <div style={{ marginBottom: 14, fontWeight: 700, fontSize: 16, color: '#f8fafc' }}>
                    📱 请用【{activeModalPlatformMeta.scanAppName}】扫一扫下方高清官方二维码
                  </div>
                  <img
                    src={activeModalJob.qr_image_data_url}
                    alt={`${activeModalPlatformMeta.label}官方二维码`}
                    style={{
                      width: 260,
                      height: 260,
                      objectFit: 'contain',
                      borderRadius: 12,
                      padding: 12,
                      background: '#fff',
                      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.35)',
                    }}
                  />
                  <div style={{ marginTop: 14, color: '#cbd5e1', fontSize: 12 }}>
                    手机扫码并在 App 内点「确认登录」后，本页自动保存登录态并每 10 分钟保活（无需手动刷新）
                  </div>
                </div>
              ) : null;
            })()}

            {activeModalJob.result_screenshot_data_url &&
              ['succeeded', 'failed'].includes(activeModalJob.status) && (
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
                <Spin />{' '}
                <Text style={{ marginLeft: 8, color: '#cbd5e1' }}>
                  本机 AI 执行器正在全自动执行中，每 2 秒同步最新进度…
                </Text>
              </div>
            )}
          </Space>
        ) : null}
      </Modal>

      {/* 🧠 智能错峰排期预演与发射台弹窗 */}
      <Modal
        title={
          <Space size={8}>
            <span>🧠 智能错峰排期预演与发射台</span>
            <Tag color="cyan" style={{ margin: 0 }}>
              4 层防判重 · 跨游穿插 · 避凌晨
            </Tag>
          </Space>
        }
        open={staggerModalOpen}
        onCancel={() => setStaggerModalOpen(false)}
        width={920}
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Text style={{ fontSize: 12, color: '#94a3b8' }}>
              {staggerPreview
                ? `本次预演基准时间 ${staggerPreview.now_cst} CST · 预计入队 ${staggerPreview.approved_count} 条${staggerPreview.skipped_duplicates.length > 0 ? ` · 防重自动拦截 ${staggerPreview.skipped_duplicates.length} 条` : ''}`
                : '正在实时计算防重与黄金时段排期…'}
            </Text>
            <Space>
              <Button onClick={() => setStaggerModalOpen(false)}>先不发射</Button>
              <Button
                type="primary"
                icon={<RocketOutlined />}
                loading={batchSubmitting}
                disabled={!staggerPreview || staggerPreview.approved_count === 0 || staggerPreviewLoading}
                onClick={() => {
                  const ids = (staggerPreview?.assignments || []).map((a) => a.id);
                  void handleBatchApprove(
                    ids,
                    staggerScope === 'all_pending' ? '全工作室跨游戏待审' : `《${gameDisplayName}》待审`,
                    {
                      staggerHours: staggerHoursChoice,
                      skipDuplicateTitles: true,
                      scope: 'selected',
                    },
                  );
                }}
              >
                🚀 确认启动智能错峰排期（入队 {staggerPreview?.approved_count ?? 0} 条）
              </Button>
            </Space>
          </div>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {/* 4 步机制透明图解 */}
          <div
            style={{
              padding: '10px 14px',
              borderRadius: 10,
              background: 'rgba(15, 23, 42, 0.85)',
              border: '1px solid rgba(56, 189, 248, 0.25)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
              gap: 10,
            }}
          >
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#38bdf8' }}>① 4 层零重复防线</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                自动核对活跃队列、30天已发单、平台线上作品库与批内标题，撞车直接拦截
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#a78bfa' }}>② 跨游戏轮询穿插</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                同平台按 A→B→C 轮流排不同游戏，绝不连续发同一款产品被算法判营销号
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#fbbf24' }}>③ 黄金时段自动跳凌晨</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                各平台第 1 条立即发，后续每 +{staggerHoursChoice}h 放 1 条，落入 00:30–08:30 自动顺延至次日 09:00
              </div>
            </div>
            <div>
              <div style={{ fontSize: 12, fontWeight: 700, color: '#34d399' }}>④ 5 平台并行到点放行</div>
              <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>
                服务端时间门禁守护 queued 队列，到点后 Mac 执行器 5 车道并发自动上传
              </div>
            </div>
          </div>

          {/* 范围 + 错峰间隔双控条 */}
          <Row justify="space-between" align="middle" gutter={[12, 8]}>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>放量范围：</Text>
                <Segmented
                  size="small"
                  value={staggerScope}
                  onChange={(val) => {
                    const nextScope = val as 'current_game' | 'all_pending';
                    setStaggerScope(nextScope);
                    void loadStaggerPreview(nextScope, staggerHoursChoice);
                  }}
                  options={[
                    { label: `当前游戏（${gameDisplayName} · ${matrixStats.allPendingJobIds.length}）`, value: 'current_game' },
                    { label: '🌐 全工作室跨游穿插（全部待审）', value: 'all_pending' },
                  ]}
                />
              </Space>
            </Col>
            <Col>
              <Space wrap size={8} align="center">
                <Text style={{ fontSize: 12, color: '#cbd5e1', fontWeight: 600 }}>单平台错峰间隔：</Text>
                <Segmented
                  size="small"
                  value={staggerHoursChoice}
                  onChange={(val) => {
                    const nextH = Number(val) as 2 | 4 | 6;
                    setStaggerHoursChoice(nextH);
                    void loadStaggerPreview(staggerScope, nextH);
                  }}
                  options={[
                    { label: '2h（冲量）', value: 2 },
                    { label: '4h（推荐·防判重）', value: 4 },
                    { label: '6h（长尾精耕）', value: 6 },
                  ]}
                />
              </Space>
            </Col>
          </Row>

          {staggerPreviewError && (
            <Alert type="error" showIcon message="排期预演加载失败" description={staggerPreviewError} />
          )}

          {staggerPreviewLoading ? (
            <div style={{ textAlign: 'center', padding: '36px 0' }}>
              <Spin tip="正在运行 4 层防重体检 + 黄金时段排期计算…" />
            </div>
          ) : staggerPreview ? (
            <>
              {/* 分平台排期摘要条 */}
              {staggerPreview.per_platform_summary.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {staggerPreview.per_platform_summary.map((ps) => {
                    const pMeta = PUBLISHER_PLATFORM_META[ps.platform] || PUBLISHER_PLATFORM_META.wx_channels;
                    return (
                      <div
                        key={ps.platform}
                        style={{
                          padding: '6px 10px',
                          borderRadius: 8,
                          background: 'rgba(30, 41, 59, 0.72)',
                          border: `1px solid ${PLATFORM_ACCENT[ps.platform]}55`,
                          fontSize: 12,
                        }}
                      >
                        <Tag color={pMeta.tagColor} style={{ marginRight: 6 }}>
                          {pMeta.shortLabel}
                        </Tag>
                        <Text strong style={{ color: '#f8fafc' }}>{ps.count} 条</Text>
                        <Text style={{ color: '#94a3b8', marginLeft: 6, fontSize: 11 }}>
                          {ps.first_at === ps.last_at ? ps.first_at : `${ps.first_at} → ${ps.last_at}`}
                        </Text>
                        {ps.game_keys.length > 1 && (
                          <Tag color="purple" style={{ marginLeft: 6, marginRight: 0, fontSize: 10 }}>
                            {ps.game_keys.length}游穿插
                          </Tag>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 防重拦截提醒 */}
              {staggerPreview.skipped_duplicates.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  message={`🛡️ 4 层防重闸门已自动拦截 ${staggerPreview.skipped_duplicates.length} 条重复/已发任务（不会重复发布）`}
                  description={
                    <div style={{ maxHeight: 110, overflowY: 'auto', fontSize: 12 }}>
                      {staggerPreview.skipped_duplicates.map((d) => {
                        const pMeta =
                          PUBLISHER_PLATFORM_META[d.platform as PublisherPlatform] || PUBLISHER_PLATFORM_META.wx_channels;
                        return (
                          <div key={`${d.id}-${d.platform}`} style={{ marginBottom: 3 }}>
                            <Tag color={pMeta.tagColor} style={{ marginRight: 4 }}>{pMeta.shortLabel}</Tag>
                            <Text code>#{d.id}</Text> {d.short_title} — <Text type="secondary">{d.reason}</Text>
                          </div>
                        );
                      })}
                    </div>
                  }
                />
              )}

              {/* 逐条发射时间线表 */}
              {staggerPreview.assignments.length === 0 ? (
                <Empty
                  description={
                    staggerScope === 'current_game'
                      ? `《${gameDisplayName}》当前没有可入队的待审任务，可切换到上方「🌐 全工作室跨游穿插」查看其它游戏待审队列`
                      : '当前全工作室暂无可入队的待审任务'
                  }
                  style={{ padding: '24px 0' }}
                />
              ) : (
                <Table<StaggerPreviewAssignmentRow>
                  size="small"
                  rowKey="id"
                  pagination={{ pageSize: 10, hideOnSinglePage: true }}
                  scroll={{ y: 310 }}
                  dataSource={staggerPreview.assignments}
                  columns={[
                    {
                      title: '预计发射时间 (CST)',
                      dataIndex: 'scheduledAt',
                      width: 158,
                      render: (v: string) =>
                        v ? (
                          <Tag color="blue" icon={<ClockCircleOutlined />} style={{ margin: 0 }}>
                            {v}
                          </Tag>
                        ) : (
                          <Tag color="green" icon={<ThunderboltOutlined />} style={{ margin: 0, fontWeight: 700 }}>
                            🔥 立即发射
                          </Tag>
                        ),
                    },
                    {
                      title: '平台',
                      dataIndex: 'platform',
                      width: 92,
                      render: (p: PublisherPlatform) => {
                        const m = PUBLISHER_PLATFORM_META[p] || PUBLISHER_PLATFORM_META.wx_channels;
                        return <Tag color={m.tagColor} style={{ margin: 0 }}>{m.shortLabel}</Tag>;
                      },
                    },
                    {
                      title: '游戏',
                      dataIndex: 'game_key',
                      width: 104,
                      render: (gk: string) => {
                        const gName = ALL_GAMES.find((g) => g.gameKey === gk)?.displayName || gk;
                        return <Tag color="geekblue" style={{ margin: 0 }}>{gName}</Tag>;
                      },
                    },
                    {
                      title: '形态',
                      dataIndex: 'media_type',
                      width: 72,
                      render: (mt: PublisherMediaType) =>
                        mt === 'images' ? (
                          <Tag color="magenta" style={{ margin: 0 }}>图文</Tag>
                        ) : (
                          <Tag color="cyan" style={{ margin: 0 }}>视频</Tag>
                        ),
                    },
                    {
                      title: '作品标题',
                      dataIndex: 'short_title',
                      ellipsis: true,
                      render: (t: string, r) => (
                        <Space size={6}>
                          <Text type="secondary" style={{ fontSize: 11 }}>#{r.id}</Text>
                          <Text style={{ color: '#e2e8f0' }}>{t}</Text>
                        </Space>
                      ),
                    },
                  ]}
                />
              )}
            </>
          ) : null}
        </Space>
      </Modal>

      {/* 手动新增发片单弹窗 */}
      <Modal
        title="手动新增发片单"
        open={createOpen}
        confirmLoading={createSaving}
        onCancel={() => setCreateOpen(false)}
        onOk={() => void handleCreateManualJob()}
        width={600}
      >
        <Form form={createForm} layout="vertical">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="目标平台" rules={[{ required: true }]}>
                <Select
                  options={PUBLISHER_PLATFORM_ORDER.map((p) => ({
                    value: p,
                    label: PUBLISHER_PLATFORM_META[p].label,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_id" label="母片 ID（同 ID 自动归入同一行）">
                <Input placeholder="例如：biehuang_cinema_h3_workplace_v3" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="video_url" label="1080p MP4 直链（CloudBase COS）" rules={[{ required: true }]}>
            <Input placeholder="https://...tcb.qcloud.la/publishing/review/.../xxx.mp4" />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="short_title" label="作品标题" rules={[{ required: true }]}>
                <Input placeholder="输入吸引人的短标题" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="gift_code" label="归因口令码">
                <Input placeholder="例如：WXC03 / SONGJIANG666 / BILI04" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="description" label="正文描述">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item name="tagsText" label="#话题标签（空格分隔）">
            <Input placeholder="微信小游戏 宋江别慌张 解压小游戏" />
          </Form.Item>
          <Form.Item name="pinned_comment" label="置顶口令首评">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
