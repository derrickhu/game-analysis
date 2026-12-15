/**
 * GameOS 玩家舆情与版本反馈共享类型定义
 * 统一汇聚微信游戏圈（主帖/评论/游玩时长标签）、微信官方用户反馈（含设备环境），
 * 并预留抖音评论、TapTap 评价与游戏内反馈渠道扩展位。
 */

export type FeedbackSource =
  | 'wechat_game_circle'
  | 'wechat_mp_feedback'
  | 'wechat_channels_comment'
  | 'taptap_review'
  | 'douyin_comment'
  | 'in_game_feedback';

export type FeedbackItemType = 'post' | 'comment' | 'bug_ticket' | 'review';

export type FeedbackCategory =
  | 'bug_crash'
  | 'save_ad_issue'
  | 'balance_monetization'
  | 'expectation_gap'
  | 'feature_praise'
  | 'noise_spam';

export type FeedbackSentiment = 'negative' | 'neutral' | 'positive';

export type FeedbackPriority = 'P0' | 'P1' | 'P2' | 'P3';

export type FeedbackTriageStatus = 'new' | 'planned' | 'resolved' | 'ignored';

export type FeedbackSyncHealthStatus = 'ok' | 'needs_bind' | 'cookie_expired' | 'error';

export interface FeedbackDeviceInfo {
  brand?: string;
  model?: string;
  system?: string;
  platform?: string;
  cpuType?: string;
  memorySize?: number;
  wechatVersion?: string;
  sdkVersion?: string;
  benchmarkLevel?: number;
}

export interface PlayerFeedbackItemRecord {
  id: number;
  game_key: string;
  source: FeedbackSource;
  item_type: FeedbackItemType;
  external_id: string;
  parent_external_id: string;
  title: string;
  content: string;
  author_name: string;
  author_openid: string;
  author_avatar: string;
  author_tags: string[];
  is_official: boolean;
  media_urls: string[];
  device_info: FeedbackDeviceInfo | null;
  view_count: number;
  like_count: number;
  reply_count: number;
  published_at: number;
  ai_triaged_at: number | null;
  ai_category: FeedbackCategory | '';
  ai_sentiment: FeedbackSentiment | '';
  ai_value_score: number;
  ai_is_valuable: boolean;
  ai_summary: string;
  ai_action_suggestion: string;
  ai_priority: FeedbackPriority | '';
  triage_status: FeedbackTriageStatus;
  target_version: string;
  owner_note: string;
  synced_at: number;
  created_at: number;
  updated_at: number;
}

export interface FeedbackSyncStatusRecord {
  game_key: string;
  source: FeedbackSource;
  status: FeedbackSyncHealthStatus;
  fetched_count: number;
  new_count: number;
  total_remote: number;
  message: string;
  synced_at: number;
}

export interface FeedbackGameOverviewRow {
  game_key: string;
  display_name: string;
  total_items: number;
  player_items: number;
  valuable_count: number;
  p0_bug_count: number;
  planned_count: number;
  unread_valuable_count: number;
  archive_player_items: number;
  last_feedback_at: number | null;
  channels: FeedbackSyncStatusRecord[];
  mp_session_alive: boolean;
}

export interface FeedbackSyncHealthIssue {
  game_key: string;
  display_name: string;
  source: FeedbackSource;
  status: FeedbackSyncHealthStatus;
  message: string;
  synced_at: number;
}

export interface FeedbackSyncHealthSummary {
  status: 'ok' | 'partial' | 'stale' | 'error';
  runner_online: boolean;
  last_sync_at: number | null;
  last_ok_sync_at: number | null;
  stale_minutes: number | null;
  ok_channels: number;
  error_channels: number;
  expired_channels: number;
  needs_bind_channels: number;
  latest_item_at: number | null;
  latest_valuable_at: number | null;
  hidden_newer_count: number;
  headline: string;
  reasons: string[];
  issues: FeedbackSyncHealthIssue[];
}

export interface FeedbackOverviewPayload {
  window_days: number;
  games: FeedbackGameOverviewRow[];
  summary: {
    total_items: number;
    player_items: number;
    valuable_count: number;
    p0_bug_count: number;
    planned_count: number;
    connected_games: number;
    archive_player_items: number;
    archive_valuable_count: number;
  };
  category_counts: Record<FeedbackCategory, number>;
  source_counts: Record<FeedbackSource, number>;
  sync_health?: FeedbackSyncHealthSummary;
}

export interface FeedbackRoadmapBucketItem {
  title: string;
  priority: FeedbackPriority;
  category: FeedbackCategory;
  rationale: string;
  suggested_action: string;
  evidence_quotes: string[];
  related_item_ids: number[];
}

export interface FeedbackRoadmapDigest {
  id?: number;
  game_key: string;
  window_days: number;
  total_analyzed: number;
  valuable_count: number;
  executive_summary: string;
  p0_fixes: FeedbackRoadmapBucketItem[];
  p1_improvements: FeedbackRoadmapBucketItem[];
  p2_wishlist: FeedbackRoadmapBucketItem[];
  community_highlights: string[];
  model: string;
  created_at: number;
}

export const FEEDBACK_SOURCE_META: Record<FeedbackSource, { label: string; color: string }> = {
  wechat_game_circle: { label: '微信游戏圈', color: 'green' },
  wechat_mp_feedback: { label: '微信用户反馈', color: 'volcano' },
  wechat_channels_comment: { label: '微信视频号', color: 'purple' },
  taptap_review: { label: 'TapTap评价', color: 'cyan' },
  douyin_comment: { label: '抖音评论', color: 'magenta' },
  in_game_feedback: { label: '游戏内/外部录入', color: 'blue' },
};

export const FEEDBACK_CATEGORY_META: Record<FeedbackCategory, { label: string; color: string }> = {
  bug_crash: { label: '闪退/黑屏/卡顿', color: 'red' },
  save_ad_issue: { label: '存档/广告异常', color: 'orange' },
  balance_monetization: { label: '数值/难度/广告密度', color: 'gold' },
  expectation_gap: { label: '玩法理解/预期落差', color: 'purple' },
  feature_praise: { label: '玩法建议/老玩家夸赞', color: 'green' },
  noise_spam: { label: '水帖/无实质内容', color: 'default' },
};

export const FEEDBACK_STATUS_META: Record<FeedbackTriageStatus, { label: string; color: string }> = {
  new: { label: '待处理', color: 'blue' },
  planned: { label: '已入版本规划', color: 'purple' },
  resolved: { label: '已解决', color: 'green' },
  ignored: { label: '已忽略', color: 'default' },
};
