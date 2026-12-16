/**
 * 发布通道控制台共享类型、纯函数格式化与顶级文案生成器客户端适配。
 */
import type { CopyAngle, CopyLintResult } from '../../../shared/publishing-copy-lint';
import {
  PUBLISHER_PLATFORM_META,
  type PromoCreativeRecord,
  type PublisherMediaType,
  type PublisherPlatform,
  type WxChannelsAccountRecord,
  type WxChannelsJobStatus,
  type WxChannelsPostSummary,
  type WxChannelsPublishJobRecord,
  type WxChannelsPublishMode,
} from '../../../shared/publishing';
import type { ContentPerfTier, PiecePlatformPerf } from '../../../shared/publishing-content-analytics';
import { fetchJson } from '../../fetchJson';

export function fmtMetricCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100_000) return `${(n / 10_000).toFixed(1)}w`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)}w`;
  return n.toLocaleString();
}

export function fmtMetricPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(v >= 0.1 ? 1 : 2)}%`;
}

export const TIER_BADGE: Record<Exclude<ContentPerfTier, 'NEW' | 'C'>, { label: string; bg: string; color: string }> = {
  S: { label: 'S 爆款', bg: 'linear-gradient(135deg, #f59e0b, #fbbf24)', color: '#09101f' },
  A: { label: 'A 优质', bg: 'linear-gradient(135deg, #10b981, #34d399)', color: '#06281e' },
  B: { label: 'B 稳定', bg: 'linear-gradient(135deg, #0ea5e9, #38bdf8)', color: '#082032' },
};

export const JOB_STATUS_META: Record<WxChannelsJobStatus, { label: string; color: string }> = {
  pending_review: { label: '待老板批准', color: 'gold' },
  queued: { label: '排队上传中', color: 'processing' },
  running: { label: 'AI 上传中', color: 'blue' },
  awaiting_scan: { label: '待扫码确认', color: 'purple' },
  succeeded: { label: '已自动完成', color: 'success' },
  failed: { label: '执行失败', color: 'error' },
  rejected: { label: '已退回重做', color: 'orange' },
  cancelled: { label: '已取消', color: 'default' },
};

export const PLATFORM_ACCENT: Record<PublisherPlatform, string> = {
  wx_channels: '#22c55e',
  douyin: '#a855f7',
  kuaishou: '#ff4906',
  xiaohongshu: '#fb7185',
  bilibili: '#38bdf8',
};

export const PLATFORM_TITLE_LIMIT: Record<PublisherPlatform, { max: number; label: string }> = {
  wx_channels: { max: 16, label: '视频号短标题（6–16 字，自动去符号）' },
  douyin: { max: 30, label: '抖音作品标题（≤ 30 字）' },
  kuaishou: { max: 30, label: '快手作品标题（≤ 30 字）' },
  xiaohongshu: { max: 20, label: '小红书笔记标题（≤ 20 字）' },
  bilibili: { max: 80, label: 'B 站稿件标题（≤ 80 字）' },
};

export interface DraftEditState {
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

export interface GeneratedCopyResponse {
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

export interface StaggerPreviewAssignmentRow {
  id: number;
  platform: PublisherPlatform;
  game_key: string;
  short_title: string;
  media_type: PublisherMediaType;
  creative_id: string;
  slotIndex: number;
  scheduledAt: string;
}

export interface StaggerPreviewPlatformSummaryRow {
  platform: PublisherPlatform;
  count: number;
  immediate_count: number;
  staggered_count: number;
  first_at: string;
  last_at: string;
  game_keys: string[];
}

export interface StaggerPreviewResponse {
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

export interface ContentPieceRow {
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

export interface PublishingChannelsAutoPanelProps {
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
export async function buildTier0PlatformDraft(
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
        ? ['解压小游戏', '午休放松', '休闲游戏', gameName]
        : platform === 'bilibili'
          ? ['休闲游戏', '实机演示', '游戏分享', gameName]
          : ['解压瞬间', '休闲小游戏', gameName];
  }
  if (!pinnedComment && giftCode) {
    pinnedComment =
      platform === 'wx_channels'
        ? `点左下角直接开局，进游戏左上角头像 → 口令兑换输【${giftCode}】领开局补给。`
        : platform === 'xiaohongshu'
          ? `进游戏左上角头像 → 口令兑换输【${giftCode}】领开局补给。`
          : `搜《${gameName}》即点即玩，左上角头像 → 口令兑换输【${giftCode}】领开局补给。`;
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
