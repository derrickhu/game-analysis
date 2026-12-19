/**
 * GameOS 原生 AI 投放中心（AI UA Hub）共享领域模型、确定性 48h 盯盘裁决引擎、
 * 腾讯广告/巨量引擎 CSV 报表智能解析器与 Draft-Only 财务安全护栏。
 *
 * 最高财务铁律：
 * 1. 所有新建计划 / 加预算 / 调出价一律 Draft-Only（PAUSED / pending），严禁绕过人工审批直接花钱；
 * 2. 单次加预算增幅严格限制 ≤ +30% 且距上次扩量 ≥ 24 小时，防止打崩平台算法模型；
 * 3. 双账本口径严格分离：「裸现金 ROAS」与「含微信 180 天激励广告金 ROAS」并列呈现，绝不虚报利润。
 */

export type UaPlatform = 'tencent_ads' | 'ocean_engine' | 'wx_mp_boost' | 'kuaishou_ads';

export type UaAccountAuthMode = 'api_oauth' | 'runner_bridge' | 'csv_import';
export type UaAccountStatus = 'pending_auth' | 'connected' | 'token_expired' | 'paused';
export type UaPoolType = 'test_pool' | 'scale_pool';
export type UaFundingSource = 'incentive_credit' | 'cash' | 'mixed';
export type UaCampaignStatus = 'draft' | 'approved_paused' | 'active' | 'paused' | 'killed';

export type UaBidStrategy =
  | 'IAA_D1_ROI'
  | 'IAA_D7_ROI'
  | 'KEY_ACTION_AD_VIEW'
  | 'FIRST_LEVEL_CLEAR'
  | 'DIRECT_PLAY_REGISTER';

export type UaDecisionType =
  | 'kill'
  | 'scale_budget'
  | 'refresh_creative'
  | 'emergency_pause'
  | 'promote_creative'
  | 'kill_underperformer'
  | 'creative_fatigue';

export type UaDecisionSeverity = 'p0' | 'p1' | 'p2';
export type UaDecisionStatus = 'pending' | 'approved' | 'rejected' | 'executed';

export type UaPostbackEventType = 'register' | 'level1_clear' | 'ad_view_3' | 'ad_revenue';
export type UaPostbackStatus = 'dry_run' | 'queued' | 'sent' | 'failed';

export interface UaPlatformMeta {
  key: UaPlatform;
  label: string;
  shortLabel: string;
  color: string;
  supportedGamesHint: string;
  primaryBidLabel: string;
  ocpxClickParam: string;
  supports180dIncentive: boolean;
}

export const UA_PLATFORM_ORDER: UaPlatform[] = [
  'tencent_ads',
  'ocean_engine',
  'wx_mp_boost',
  'kuaishou_ads',
];

export const UA_PLATFORM_META: Record<UaPlatform, UaPlatformMeta> = {
  tencent_ads: {
    key: 'tencent_ads',
    label: '腾讯广告（广点通 / 微信小游戏）',
    shortLabel: '腾讯广告',
    color: '#10b981',
    supportedGamesHint: '全线微信小游戏（优先 营救宋江 / 墨字防线 / 花花妙屋 / 灵宠消消塔）',
    primaryBidLabel: 'IAA 首日/7日变现 ROI（支持微信 180 天激励广告金）',
    ocpxClickParam: 'gdt_vid',
    supports180dIncentive: true,
  },
  ocean_engine: {
    key: 'ocean_engine',
    label: '巨量引擎（抖音小游戏推广）',
    shortLabel: '巨量引擎',
    color: '#38bdf8',
    supportedGamesHint: '抖音已上线且已开 CPS 游戏（灵宠消消塔 / 花花妙屋）',
    primaryBidLabel: '抖音直玩注册 + IAA 首日变现 ROI',
    ocpxClickParam: 'click_id',
    supports180dIncentive: false,
  },
  wx_mp_boost: {
    key: 'wx_mp_boost',
    label: '微信 MP 推广 / 视频号加热',
    shortLabel: '微信广告金/加热',
    color: '#22c55e',
    supportedGamesHint: '微信小游戏 180 天返还广告金复投 + 视频号爆款助推',
    primaryBidLabel: '免现金优先消耗微信激励广告金测款',
    ocpxClickParam: 'gdt_vid',
    supports180dIncentive: true,
  },
  kuaishou_ads: {
    key: 'kuaishou_ads',
    label: '快手磁力引擎（小游戏投放）',
    shortLabel: '磁力引擎',
    color: '#f97316',
    supportedGamesHint: '后续拓展通道（快手小游戏/短视频加热）',
    primaryBidLabel: '关键行为 / IAA 变现 ROI',
    ocpxClickParam: 'callback',
    supports180dIncentive: false,
  },
};

export interface UaOnboardingFieldSpec {
  key: string;
  label: string;
  requiredForApi: boolean;
  secret?: boolean;
  placeholder: string;
  whereToFind: string;
}

export interface UaChannelOnboardingSpec {
  platform: UaPlatform;
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  readyWithoutApiNote: string;
  portalUrl: string;
  fields: UaOnboardingFieldSpec[];
}

export const UA_CHANNEL_ONBOARDING_SPECS: UaChannelOnboardingSpec[] = [
  {
    platform: 'tencent_ads',
    priority: 'P0',
    title: '腾讯广告（微信小游戏主力买量 + 180天激励广告金）',
    readyWithoutApiNote: '未拿到官方 API 前，可直接用「报表 CSV 导入」+「微信 MP 广告金台账」跑通 48h 止损与 ROAS 核算。',
    portalUrl: 'https://e.qq.com / https://developers.e.qq.com',
    fields: [
      {
        key: 'advertiser_id',
        label: '腾讯广告主账号 ID (account_id)',
        requiredForApi: true,
        placeholder: '例如 38291045',
        whereToFind: '腾讯广告投放端右上角 / 微信小游戏 MP「推广→广告投放」账户编号',
      },
      {
        key: 'client_id',
        label: '开放平台应用 Client ID',
        requiredForApi: true,
        placeholder: '例如 1112233445',
        whereToFind: '腾讯广告开发者平台 (developers.e.qq.com) → 应用管理（需开通 Marketing API v3.0 读写权限）',
      },
      {
        key: 'client_secret',
        label: '开放平台应用 Client Secret',
        requiredForApi: true,
        secret: true,
        placeholder: '仅服务端加密脱敏存储',
        whereToFind: '腾讯广告开发者平台 → 应用详情',
      },
      {
        key: 'access_token',
        label: 'OAuth Access Token（或 Refresh Token）',
        requiredForApi: true,
        secret: true,
        placeholder: 'OAuth 授权后获得，支持自动刷新',
        whereToFind: '通过 OAuth2 授权广告主账号后获取（支持写入 .env 或此处加密入库）',
      },
      {
        key: 'user_action_set_id',
        label: '数据源 ID (user_action_set_id，用于 oCPX 回传)',
        requiredForApi: false,
        placeholder: '例如 1200987654',
        whereToFind: '腾讯广告 → 工具箱 → 转化归因 / 数据源管理（每款小游戏对应 1 个数据源 ID）',
      },
    ],
  },
  {
    platform: 'ocean_engine',
    priority: 'P0',
    title: '巨量引擎（抖音小游戏直玩买量 + 灵宠/花花 CPS 放量）',
    readyWithoutApiNote: '未拿到官方 API 前，可用巨量后台导出 CSV 一键入库，与抖音官方号爆款素材无缝联动。',
    portalUrl: 'https://ad.oceanengine.com / https://open.oceanengine.com',
    fields: [
      {
        key: 'advertiser_id',
        label: '巨量广告主 ID (advertiser_id)',
        requiredForApi: true,
        placeholder: '例如 1798234567890123',
        whereToFind: '巨量引擎广告投放平台左上角账户 ID（与抖音小游戏主体绑定）',
      },
      {
        key: 'app_id',
        label: '巨量开放平台 App ID',
        requiredForApi: true,
        placeholder: '例如 1800123456789',
        whereToFind: '巨量开放平台 (open.oceanengine.com) → 创建应用 → 勾选「广告投放 + 数据报表 + 转化回传」权限',
      },
      {
        key: 'app_secret',
        label: '巨量开放平台 Secret',
        requiredForApi: true,
        secret: true,
        placeholder: '仅服务端脱敏存储',
        whereToFind: '巨量开放平台 → 应用管理 → Secret',
      },
      {
        key: 'access_token',
        label: 'OAuth Access Token / Refresh Token',
        requiredForApi: true,
        secret: true,
        placeholder: '授权广告主后自动续期',
        whereToFind: '巨量开放平台 OAuth 授权回调获得',
      },
      {
        key: 'asset_id',
        label: '事件资产 ID (用于 click_id oCPX 回传)',
        requiredForApi: false,
        placeholder: '抖音小游戏资产 ID',
        whereToFind: '巨量引擎 → 资产 → 事件管理 → 小游戏资产详情',
      },
    ],
  },
  {
    platform: 'wx_mp_boost',
    priority: 'P1',
    title: '微信小游戏 MP 推广（180天免费激励广告金优先消耗）',
    readyWithoutApiNote: '无需单独开发 API，直接复用 GameOS 现有微信 MP 管理员登录态即可同步激励广告金余额。',
    portalUrl: 'https://mp.weixin.qq.com',
    fields: [
      {
        key: 'advertiser_id',
        label: '关联微信小游戏 AppID / 广告账户号',
        requiredForApi: false,
        placeholder: '例如 wxe1acde0de051578b',
        whereToFind: '微信小游戏 MP 后台 → 推广 → 激励广告金账户',
      },
      {
        key: 'incentive_credit_cny',
        label: '当前可用 180 天激励广告金余额 (¥)',
        requiredForApi: false,
        placeholder: '例如 5000',
        whereToFind: '微信小游戏 MP 后台 → 变现/推广 → 广告金账户余额',
      },
    ],
  },
  {
    platform: 'kuaishou_ads',
    priority: 'P2',
    title: '快手磁力引擎（可选 · 后续拓展通道）',
    readyWithoutApiNote: '现阶段快手主攻免费自然流（树三号已能自然进 3,000+ 池），暂不需要充现金开磁力账户。',
    portalUrl: 'https://ad.e.kuaishou.com',
    fields: [
      {
        key: 'advertiser_id',
        label: '磁力引擎广告主 ID',
        requiredForApi: true,
        placeholder: '暂缓，待微信/抖音跑通后再接入',
        whereToFind: '快手磁力引擎投放后台右上角',
      },
    ],
  },
];

export interface UaAccountRecord {
  id: number;
  platform: UaPlatform;
  account_name: string;
  advertiser_id: string;
  auth_mode: UaAccountAuthMode;
  status: UaAccountStatus;
  cash_balance_cny: number;
  incentive_credit_cny: number;
  daily_budget_cap_cny: number;
  auto_emergency_pause: boolean;
  credentials_configured: boolean;
  credentials_masked: Record<string, string>;
  notes: string;
  last_synced_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface UaCampaignRecord {
  id: number;
  account_id: number | null;
  platform: UaPlatform;
  game_key: string;
  campaign_name: string;
  remote_campaign_id: string;
  pool_type: UaPoolType;
  funding_source: UaFundingSource;
  bid_strategy: UaBidStrategy;
  target_cpi_cny: number;
  target_d1_roas: number;
  daily_budget_cny: number;
  creative_ids: string[];
  targeting: Record<string, unknown>;
  status: UaCampaignStatus;
  ocpx_gate_snapshot: Record<string, unknown> | null;
  notes: string;
  last_scaled_at: number | null;
  launched_at: number | null;
  created_by: string;
  approved_by: string;
  approved_at: number | null;
  created_at: number;
  updated_at: number;
  // 聚合实时表现（由 overview 自动关联）
  metrics?: UaCampaignMetricsSummary;
  // 远端广告平台实时审核与投放态快照（如腾讯广告 ADGROUP_STATUS_CREATIVE_STATUS_PENDING / 3条动态创意逐条审核状态）
  remote_delivery?: UaRemoteDeliverySnapshot | null;
}

export type UaRemoteReviewBadge = 'pending' | 'approved' | 'rejected' | 'paused' | 'ended' | 'unknown';

export interface UaRemoteCreativeReviewItem {
  dynamic_creative_id: string;
  name: string;
  video_id: string;
  configured_status: string;
  system_status: string;
  review_badge: UaRemoteReviewBadge;
  review_label: string;
  pending_elements: string[];
  rejected_elements: Array<{ element_type: string; reason: string }>;
  /** 关联素材库索引（支持在 AI 投放中心点击 A/B/C 原地在线播放） */
  creative_id?: string;
  title?: string;
  preview_url?: string;
  cover_url?: string;
  version_tag?: string;
}

export interface UaCreativeAssetIndexItem {
  creative_id: string;
  game_key: string;
  display_name: string;
  title: string;
  version_tag: string;
  hook_type: string;
  preview_url: string;
  cover_url: string;
  organic_plays: number;
  organic_engagements: number;
  organic_engagement_rate: number | null;
  created_at: number;
}

export interface UaRemoteDeliverySnapshot {
  platform: UaPlatform;
  remote_campaign_id: string;
  configured_status: string;
  system_status: string;
  delivery_badge: UaRemoteReviewBadge;
  delivery_label: string;
  daily_budget_cny: number | null;
  begin_date: string;
  end_date: string;
  bid_amount_fen: number | null;
  /** 远端出价模式（如 BID_MODE_OCPM） */
  bid_mode?: string;
  /** 远端优化目标（如 OPTIMIZATIONGOAL_MOBILE_APP_AD_INCOME / OPTIMIZATIONGOAL_APP_REGISTER） */
  optimization_goal?: string;
  /** 远端优化目标中文简称（如 广告变现 / 小游戏注册） */
  optimization_goal_label?: string;
  /** 深度转化目标（如 GOAL_1DAY_MONETIZATION_ROAS） */
  deep_conversion_goal?: string;
  /** 深度转化期望 ROI（如 0.6 表示 60%） */
  expected_roi?: number | null;
  /** 深度转化出价（分） */
  deep_bid_amount_fen?: number | null;
  /** 面向操盘手的一行实盘出价摘要（如 广告变现 ¥0.15/次 或 双出价：注册 ¥0.10 + 首日ROI 60%） */
  bid_summary?: string;
  creatives_total: number;
  creatives_approved: number;
  creatives_pending: number;
  creatives_rejected: number;
  creatives: UaRemoteCreativeReviewItem[];
  fetched_at: number;
  error?: string;
}

export interface UaCampaignMetricsSummary {
  spend_cny: number;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  platform_conversions: number;
  attributed_new_users: number;
  cpi_cny: number | null;
  d1_retained_users: number;
  d1_retention_rate: number | null;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
  naked_d1_roas: number | null;
  naked_d7_roas: number | null;
  blended_d7_roas_with_incentive: number | null;
  days_with_spend: number;
  hours_live: number;
  recent_ctr: number | null;
  early_ctr: number | null;
  health_tag: 'cold_start' | 'scaling' | 'healthy' | 'watch' | 'kill_alert' | 'fatigue';
}

export interface UaDailyMetricRecord {
  id: number;
  metric_date: string;
  platform: UaPlatform;
  account_id: number | null;
  campaign_id: number | null;
  campaign_name: string;
  game_key: string;
  creative_id: string;
  spend_cny: number;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  impressions: number;
  clicks: number;
  platform_conversions: number;
  attributed_new_users: number;
  d1_retained_users: number;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
  source: 'api_sync' | 'csv_import' | 'manual';
  updated_at: number;
}

export interface UaDecisionRecord {
  id: number;
  campaign_id: number | null;
  game_key: string;
  platform: UaPlatform;
  decision_type: UaDecisionType;
  severity: UaDecisionSeverity;
  title: string;
  reason: string;
  metrics_snapshot: Record<string, unknown>;
  proposed_action: Record<string, unknown>;
  status: UaDecisionStatus;
  reviewed_by: string;
  reviewed_at: number | null;
  execution_note: string;
  created_at: number;
  updated_at: number;
}

export interface UaPostbackRecord {
  id: number;
  platform: UaPlatform;
  game_key: string;
  openid: string;
  click_id: string;
  gdt_vid: string;
  event_type: UaPostbackEventType;
  event_value_cny: number;
  status: UaPostbackStatus;
  http_status: number | null;
  response_snippet: string;
  retry_count: number;
  created_at: number;
  sent_at: number | null;
}

export interface UaPromotableCreativeItem {
  game_key: string;
  display_name: string;
  creative_id: string;
  title: string;
  hook_type: string;
  visual_style: string;
  preview_url: string;
  cover_url: string;
  organic_plays: number;
  organic_engagements: number;
  organic_engagement_rate: number | null;
  already_in_ua: boolean;
  recommended_platform: UaPlatform;
  promotion_score: number;
  promotion_reason: string;
}

export interface UaDualLedgerSummary {
  window_days: number;
  total_spend_cny: number;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  total_impressions: number;
  total_clicks: number;
  avg_ctr: number | null;
  attributed_new_users: number;
  avg_cpi_cny: number | null;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
  naked_cash_d1_roas: number | null;
  naked_cash_d7_roas: number | null;
  blended_d7_roas_with_incentive: number | null;
  active_campaigns_count: number;
  draft_campaigns_count: number;
  pending_decisions_count: number;
  p0_alerts_count: number;
  connected_accounts_count: number;
  total_incentive_balance_cny: number;
  total_cash_balance_cny: number;
}

export interface UaPostbackHealthSummary {
  total_24h: number;
  sent_24h: number;
  dry_run_24h: number;
  failed_24h: number;
  success_rate: number | null;
  by_event: Record<UaPostbackEventType, number>;
}

export interface UaOperatorSessionRecord {
  id: number;
  platform: UaPlatform;
  operator_name: string;
  operator_wechat: string;
  operator_phone: string;
  operator_role: string;
  bound_advertiser_ids: string[];
  user_status: number;
  user_token_masked: string;
  token_configured: boolean;
  is_valid: boolean;
  days_remaining: number | null;
  expire_time_ms: number | null;
  last_verified_at: number | null;
  notes: string;
  created_at: number;
  updated_at: number;
}

export type UaCreativeRaceVerdict = 'winner' | 'loser' | 'fatigue' | 'learning';

export interface UaCreativeRaceItem {
  game_key: string;
  display_name: string;
  platform: UaPlatform;
  advertiser_id: string;
  creative_id: string;
  remote_dynamic_creative_id: string;
  remote_video_id: string;
  title: string;
  preview_url: string;
  impressions: number;
  clicks: number;
  ctr: number | null;
  spend_cny: number;
  conversions: number;
  cpa_cny: number | null;
  revenue_cny: number;
  roas: number | null;
  ai_verdict: UaCreativeRaceVerdict;
  ai_suggestion: string;
  last_metric_date: string;
}

export interface UaAuditLogRecord {
  id: number;
  entity_type: 'account' | 'campaign' | 'decision' | 'postback' | 'metrics' | 'operator';
  entity_id: string;
  action: string;
  actor: string;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
  note: string;
  created_at: number;
}

export interface UaLiveHourlyPoint {
  hour: number;
  label: string;
  spend_cny: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  conversions: number;
}

export interface UaLiveGameFunnel {
  game_key: string;
  platform: 'wechat' | 'douyin';
  date_key: string;
  boot_users: number;
  first_screen_users: number;
  first_screen_rate: number | null;
  battle_enter_users: number;
  first_touch_users: number;
  first_touch_rate: number | null;
  level1_clear_users: number;
  level1_clear_rate: number | null;
  rewarded_ad_users: number;
  rewarded_ad_shows: number;
  estimated_d0_ad_rev_cny: number;
  ad_exposure_rate: number | null;
}

export interface UaLivePulseSlice {
  today_spend_cny: number;
  today_daily_budget_cny: number;
  today_budget_burn_pct: number | null;
  today_impressions: number;
  today_clicks: number;
  today_ctr: number | null;
  today_platform_conversions: number;
  today_attributed_new_users: number;
  today_cpi_cny: number | null;
  today_est_d0_ad_rev_cny: number;
  today_rewarded_ad_shows: number;
  today_est_d0_roas: number | null;
  active_campaigns_count: number;
  draft_campaigns_count: number;
  hourly_series: UaLiveHourlyPoint[];
}

export interface UaLiveGamePlatformSlot {
  platform: 'wechat' | 'douyin';
  has_campaigns: boolean;
  active_count: number;
  draft_count: number;
  paused_count: number;
  daily_budget_cny: number;
  today_spend_cny: number;
  window_spend_cny: number;
  today_impressions: number;
  today_clicks: number;
  today_ctr: number | null;
  today_new_users: number;
  window_new_users: number;
  cpi_cny: number | null;
  d1_roas: number | null;
  d7_roas: number | null;
  est_d0_ad_rev_cny: number;
  rewarded_ad_shows: number;
  level1_clear_users: number;
  level1_clear_rate: number | null;
  est_d0_roas: number | null;
  alert_badge: UaRemoteReviewBadge | null;
  alert_label: string;
  /** 当前在投/主计划实盘出价（元），便于多游战况矩阵与轨道卡片一眼直达 */
  active_bid_cny?: number | null;
  /** 当前实盘出价一行摘要（如 广告变现 ¥0.15/次） */
  active_bid_summary?: string;
  /** 当前实盘优化目标中文简称（如 广告变现 / 小游戏注册） */
  active_bid_goal_label?: string;
  /** 当前深度转化 ROI 目标（如 0.6 表示 60%） */
  active_expected_roi?: number | null;
  hourly_series: UaLiveHourlyPoint[];
}

export interface UaLiveGamePulseItem {
  game_key: string;
  display_name: string;
  active_count: number;
  draft_count: number;
  today_spend_cny: number;
  window_spend_cny: number;
  today_daily_budget_cny: number;
  today_impressions: number;
  today_clicks: number;
  today_new_users: number;
  window_new_users: number;
  today_est_d0_ad_rev_cny: number;
  has_alert: boolean;
  alert_tone: 'red' | 'amber' | 'green' | 'muted';
  alert_text: string;
  wechat: UaLiveGamePlatformSlot;
  douyin: UaLiveGamePlatformSlot;
  hourly_series: UaLiveHourlyPoint[];
}

export interface UaLivePulseSnapshot {
  date_key: string;
  current_hour_cst: number;
  fetched_at: number;
  today_spend_cny: number;
  today_daily_budget_cny: number;
  today_budget_burn_pct: number | null;
  today_impressions: number;
  today_clicks: number;
  today_ctr: number | null;
  today_platform_conversions: number;
  today_attributed_new_users: number;
  today_cpi_cny: number | null;
  today_est_d0_ad_rev_cny: number;
  today_rewarded_ad_shows: number;
  today_est_d0_roas: number | null;
  hourly_series: UaLiveHourlyPoint[];
  game_funnels: UaLiveGameFunnel[];
  /** 分平台（微信腾讯 vs 抖音巨量）今日实时消耗、预算、回血与分时脉搏 */
  by_platform?: {
    wechat: UaLivePulseSlice;
    douyin: UaLivePulseSlice;
  };
  /** 多游戏 × 双平台（微/抖）实时战况矩阵，供小程序与 Web 一屏扫清全部游戏 */
  by_game?: UaLiveGamePulseItem[];
}

export interface UaDailySeriesPoint {
  date: string;
  spend_cny: number;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  impressions: number;
  clicks: number;
  ctr: number | null;
  platform_conversions: number;
  attributed_new_users: number;
  cpi_cny: number | null;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
  d1_roas: number | null;
  d7_roas: number | null;
}

export interface UaDailyGameSeries {
  game_key: string;
  display_name: string;
  total_spend_cny: number;
  total_new_users: number;
  total_impressions: number;
  total_clicks: number;
  avg_cpi_cny: number | null;
  d1_roas: number | null;
  d7_roas: number | null;
  series: UaDailySeriesPoint[];
  by_platform: {
    wechat: UaDailySeriesPoint[];
    douyin: UaDailySeriesPoint[];
  };
}

export interface UaCenterOverviewResponse {
  ok: true;
  generated_at: number;
  window_days: number;
  /** 服务端是否开启远端实盘写接口（UA_ENABLE_REMOTE_API_WRITE=1）；未开启时处于安全观察台账态 */
  remote_write_enabled?: boolean;
  /** 服务端是否启用审批二次口令（UA_APPROVAL_PIN） */
  approval_pin_required?: boolean;
  summary: UaDualLedgerSummary;
  accounts: UaAccountRecord[];
  campaigns: UaCampaignRecord[];
  daily_series: UaDailySeriesPoint[];
  /** 分平台（微信腾讯 vs 抖音巨量）日级时序，供双端并行趋势对照 */
  daily_by_platform?: {
    wechat: UaDailySeriesPoint[];
    douyin: UaDailySeriesPoint[];
  };
  /** 多游戏并行日级时序（每款游戏含总序列与微信/抖音分端序列），供多游戏同时开投趋势对比 */
  daily_by_game?: UaDailyGameSeries[];
  decisions: UaDecisionRecord[];
  promotable_creatives: UaPromotableCreativeItem[];
  postback_health: UaPostbackHealthSummary;
  recent_postbacks: UaPostbackRecord[];
  onboarding_specs: UaChannelOnboardingSpec[];
  audit_logs?: UaAuditLogRecord[];
  /** 腾讯广告投手 15 天实名认证托管会话（用于闭环建组/挂创意/调预算） */
  operator_sessions?: UaOperatorSessionRecord[];
  /** 单条视频/动态创意级真实数据赛马与 AI 进化建议 */
  creative_race?: UaCreativeRaceItem[];
  /** 素材库直连索引（key = creative_id），供 AI 投放中心点击 A/B/C 版直接在线播放，无需跳出或下载 */
  creative_index?: Record<string, UaCreativeAssetIndexItem>;
  /** 今日实时分时消耗脉搏 + 游戏内 4 层承接与即时激励变现快照（供小程序与 Web 实时监盘） */
  live_pulse?: UaLivePulseSnapshot;
}

export interface AiCampaignDraftInput {
  game_key: string;
  display_name: string;
  platform: UaPlatform;
  pool_type: UaPoolType;
  funding_source: UaFundingSource;
  daily_budget_cny: number;
  creative_ids: string[];
  d1_retention_rate: number | null;
  est_ecpm_cny: number | null;
  est_d7_ltv_cash_cny: number | null;
  breakeven_cpi_incentive_cny: number | null;
  ocpx_ready: boolean;
  ocpx_blocking_reasons: string[];
}

export interface AiCampaignDraftSpec {
  campaign_name: string;
  platform: UaPlatform;
  game_key: string;
  pool_type: UaPoolType;
  funding_source: UaFundingSource;
  bid_strategy: UaBidStrategy;
  target_cpi_cny: number;
  target_d1_roas: number;
  daily_budget_cny: number;
  recommended_max_budget_cny: number;
  creative_ids: string[];
  targeting: Record<string, unknown>;
  status: 'draft';
  gate_blocked: boolean;
  safety_warnings: string[];
  stop_loss_rule: string;
  scale_rule: string;
  rationale: string;
}

const MAX_SAFE_SCALE_RATIO = 0.3;
const MIN_SCALE_INTERVAL_HOURS = 24;
export const MIN_DAILY_BUDGET_CNY = 50;
export const MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY = 5000;
export const MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY = 20000;
export const MAX_CASH_BUDGET_WITHOUT_OCPX_CNY = 300;
export const MIN_SCALE_ATTRIBUTED_USERS = 20;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/**
 * 确定性 AI 投放草案生成器（严格 Draft-Only，内置 oCPX 三绿门禁与 180 天激励财务护栏）。
 */
export function buildAiCampaignDraftSpec(input: AiCampaignDraftInput): AiCampaignDraftSpec {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const platMeta = UA_PLATFORM_META[input.platform] || UA_PLATFORM_META.tencent_ads;
  const poolLabel = input.pool_type === 'test_pool' ? '测款池30%' : '放量池70%';
  const rawBudget = Math.min(
    MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY,
    Math.max(MIN_DAILY_BUDGET_CNY, Number(input.daily_budget_cny) || 50),
  );

  const hasRealLtv = input.est_d7_ltv_cash_cny !== null && input.est_d7_ltv_cash_cny > 0;
  const ltvCash = hasRealLtv ? input.est_d7_ltv_cash_cny! : null;
  const breakevenCpi =
    input.breakeven_cpi_incentive_cny !== null && input.breakeven_cpi_incentive_cny > 0
      ? input.breakeven_cpi_incentive_cny
      : ltvCash !== null
        ? round2(ltvCash)
        : null;

  // 纯 IAA 小步慢跑出价：有真实样本时锚定回本线 85%（下限 ¥0.15、测款上限 ¥0.50 / 放量上限 ¥1.20）；无样本时严控试投上限 ¥0.30
  const maxCpiCap = input.pool_type === 'test_pool' ? 0.5 : 1.2;
  const targetCpi =
    breakevenCpi !== null ? round2(Math.min(maxCpiCap, Math.max(0.15, breakevenCpi * 0.85))) : 0.3;
  // 目标 D1 ROAS：纯现金测试 ≥ 35%，使用微信 180 天广告金滚动可放宽至 ≥ 25%
  const targetD1Roas = input.funding_source === 'incentive_credit' ? 0.25 : 0.35;

  const bidStrategy: UaBidStrategy =
    input.pool_type === 'test_pool'
      ? input.platform === 'ocean_engine'
        ? 'DIRECT_PLAY_REGISTER'
        : 'KEY_ACTION_AD_VIEW'
      : input.platform === 'tencent_ads'
        ? 'IAA_D7_ROI'
        : 'IAA_D1_ROI';

  const safetyWarnings: string[] = [];
  let gateBlocked = false;

  if (!input.ocpx_ready) {
    const reasons = input.ocpx_blocking_reasons.length
      ? input.ocpx_blocking_reasons.join('；')
      : 'oCPX 三绿门禁尚未全绿';
    safetyWarnings.push(`oCPX 门禁未全绿：${reasons}`);
    if (input.funding_source === 'cash' && rawBudget > 300) {
      gateBlocked = true;
      safetyWarnings.push(
        '硬风控拦截：未通过 oCPX 三绿门禁前，严禁纯现金日预算 > ¥300！建议改用「微信 180 天激励广告金」或先将测试日预算降至 ≤ ¥300。',
      );
    }
  }

  if (input.pool_type === 'scale_pool' && !input.ocpx_ready) {
    safetyWarnings.push('当前尚无三绿归因护航，建议先从「测款池（单创意独立组）」起步验证真 CTR/CPI，切勿直接进放量池。');
  }

  if (ltvCash === null && input.funding_source !== 'incentive_credit') {
    safetyWarnings.push(
      '当前尚无足够真实变现样本测算 D7 LTV，目标 CPI 严格压在纯 IAA 小步试投上限 ¥0.30；建议单日 ¥30–¥50 小步测通 CTR/CPI，切勿高价放量。',
    );
  } else if (ltvCash !== null && ltvCash < 0.25 && input.funding_source !== 'incentive_credit') {
    safetyWarnings.push(
      `当前实测单新变现约 ¥${ltvCash.toFixed(2)}，低于纯 IAA 盈利门槛（≥ ¥0.25）；建议先做极小额（¥30–¥50）验证或优先优化游戏变现后再投现金。`,
    );
  }

  if (input.creative_ids.length === 0) {
    safetyWarnings.push('尚未绑定投放创意 ID，建议从「素材晋升池」一键带入 V10/V11 赢家视频。');
  }

  const recommendedMaxBudget = !input.ocpx_ready
    ? 100
    : input.pool_type === 'test_pool'
      ? 100
      : 500;

  const finalBudget = gateBlocked ? Math.min(rawBudget, 300) : round2(rawBudget);

  const targeting: Record<string, unknown> = {
    os: input.platform === 'tencent_ads' ? ['Android', 'iOS'] : ['Android', 'iOS'],
    age_range: '18-45',
    optimization_goal: bidStrategy,
    exclude_existing_players: true,
    exclude_ad_network: true,
    daytime_only: '07:00-24:00',
    isolation_mode: input.pool_type === 'test_pool' ? '1_creative_per_adgroup' : 'winner_bundle_stable',
    placements:
      input.platform === 'tencent_ads'
        ? ['微信朋友圈', '微信视频号', '微信小游戏官方推荐']
        : input.platform === 'ocean_engine'
          ? ['抖音信息流', '抖音小游戏推荐流']
          : ['微信视频号加热', '微信小游戏官方推荐'],
  };

  const campaignName = `${input.display_name}_${platMeta.shortLabel}_${poolLabel}_${today}`;

  return {
    campaign_name: campaignName,
    platform: input.platform,
    game_key: input.game_key,
    pool_type: input.pool_type,
    funding_source: input.funding_source,
    bid_strategy: bidStrategy,
    target_cpi_cny: targetCpi,
    target_d1_roas: targetD1Roas,
    daily_budget_cny: finalBudget,
    recommended_max_budget_cny: recommendedMaxBudget,
    creative_ids: input.creative_ids,
    targeting,
    status: 'draft',
    gate_blocked: gateBlocked,
    safety_warnings: safetyWarnings,
    stop_loss_rule: `上线满 48h 后若真实 CPI > ¥${(targetCpi * 1.35).toFixed(2)}（1.35×）或 D1 ROAS < ${(targetD1Roas * 70).toFixed(0)}% 自动生成 [KILL 止损关停] 审批单`,
    scale_rule: `连续 48h 达成 CPI ≤ ¥${targetCpi.toFixed(2)} 且 D1 ROAS ≥ ${(targetD1Roas * 100).toFixed(0)}% 后，单次加预算严格锁定 +20%~+30% 且间隔 ≥ 24h`,
    rationale:
      ltvCash !== null && breakevenCpi !== null
        ? `基于 ${input.display_name} 当前实测单新变现 ¥${ltvCash.toFixed(2)}（回本 CPI 线 ¥${breakevenCpi.toFixed(2)}），按 ${poolLabel} 出价 ${bidStrategy} 建草稿；状态强制锁定 PAUSED 待负责人确认。`
        : `${input.display_name} 尚无足够真实变现样本测算 LTV，先按保守试投目标 CPI ¥${targetCpi.toFixed(2)}、${poolLabel} 出价 ${bidStrategy} 建草稿验证 CTR/CPI；状态强制锁定 PAUSED 待负责人确认。`,
  };
}

/**
 * 账户级累计活跃日预算总硬顶校验：
 * 严防多条计划叠加突破单账户日消费安全上限（在建单、审批激活、安全扩量三处均强制拦截）。
 */
export function validateAccountTotalBudgetCap(params: {
  accountName: string;
  accountDailyCapCny: number;
  otherActiveBudgetsSumCny: number;
  candidateBudgetCny: number;
}): { ok: true; projectedTotalCny: number; remainingCapCny: number } | { ok: false; error: string; projectedTotalCny: number } {
  const cap = round2(Math.max(0, Number(params.accountDailyCapCny) || 0));
  const others = round2(Math.max(0, Number(params.otherActiveBudgetsSumCny) || 0));
  const candidate = round2(Math.max(0, Number(params.candidateBudgetCny) || 0));
  const projected = round2(others + candidate);
  if (cap > 0 && projected > cap + 0.001) {
    return {
      ok: false,
      projectedTotalCny: projected,
      error: `账户「${params.accountName || '未命名'}」累计在投日预算将达 ¥${projected.toFixed(2)}（其他在投 ¥${others.toFixed(2)} + 本次 ¥${candidate.toFixed(2)}），超过账户安全总硬顶 ¥${cap.toFixed(2)}。请先暂停旧计划、下调预算或明确调高账户硬顶。`,
    };
  }
  return {
    ok: true,
    projectedTotalCny: projected,
    remainingCapCny: cap > 0 ? round2(Math.max(0, cap - projected)) : 0,
  };
}

/**
 * 后端与前端共享的金融级计划参数与资金门禁强校验（在建单、批复启动、扩量三处均强制执行）：
 * 1) 单计划日预算强锁 [¥50, ¥5,000]；
 * 2) 未通过 oCPX 三绿门禁前，任何含现金资金来源（cash / mixed）日预算严禁超过 ¥300；
 * 3) 批复启动时必须绑定具体投放账户，若开启远端真写模式还强制要求账户已连通且余额 ≥ ¥50。
 */
export function validateCampaignFinancialGuardrails(params: {
  stage: 'create_draft' | 'approve_launch' | 'scale_budget';
  dailyBudgetCny: number;
  fundingSource: UaFundingSource;
  ocpxReady: boolean;
  ocpxBlockingSummary?: string;
  accountId?: number | null;
  accountStatus?: UaAccountStatus | null;
  accountTotalBalanceCny?: number | null;
  remoteWriteEnabled?: boolean;
}): { ok: true } | { ok: false; error: string } {
  const budget = round2(Number(params.dailyBudgetCny));
  if (!Number.isFinite(budget) || budget < MIN_DAILY_BUDGET_CNY) {
    return { ok: false, error: `计划日预算不得低于 ¥${MIN_DAILY_BUDGET_CNY}` };
  }
  if (budget > MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY) {
    return {
      ok: false,
      error: `触发单计划硬顶拦截：单条计划日预算 ¥${budget.toFixed(0)} 超过系统安全硬顶 ¥${MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY}（防止误填导致资金失控）`,
    };
  }
  if (!params.ocpxReady && params.fundingSource !== 'incentive_credit' && budget > MAX_CASH_BUDGET_WITHOUT_OCPX_CNY) {
    const why = params.ocpxBlockingSummary ? `（${params.ocpxBlockingSummary}）` : '';
    return {
      ok: false,
      error: `触发 oCPX 三绿硬风控拦截：当前游戏未通过 oCPX 三绿门禁${why}，严禁纯现金/混合资金计划日预算超过 ¥${MAX_CASH_BUDGET_WITHOUT_OCPX_CNY}（当前 ¥${budget.toFixed(0)}）。请改用微信 180 天激励广告金或将日预算降至 ≤ ¥${MAX_CASH_BUDGET_WITHOUT_OCPX_CNY}。`,
    };
  }
  if (params.stage === 'approve_launch') {
    if (!params.accountId) {
      return {
        ok: false,
        error: '触发资金归属硬风控：批复启动计划前必须绑定具体投放账户，严禁启动无主计划绕过账户日预算硬顶。',
      };
    }
    if (params.remoteWriteEnabled) {
      if (params.accountStatus !== 'connected') {
        return {
          ok: false,
          error: `实盘写模式拦截：所绑投放账户当前状态为「${params.accountStatus || '未知'}」（非已连通），请先验活连通后再审批启动。`,
        };
      }
      if (
        params.accountTotalBalanceCny !== null &&
        params.accountTotalBalanceCny !== undefined &&
        params.accountTotalBalanceCny < MIN_DAILY_BUDGET_CNY
      ) {
        return {
          ok: false,
          error: `实盘余额不足拦截：所绑账户可用余额仅 ¥${params.accountTotalBalanceCny.toFixed(2)}（低于最低起投门槛 ¥${MIN_DAILY_BUDGET_CNY}），请先充值或切至有余额账户。`,
        };
      }
    }
  }
  return { ok: true };
}

/**
 * 守恒按权重分摊归因队列指标（最大余数法）：
 * 保证所有同日分摊行之和严格等于真实归因总人数与总变现收入，杜绝四舍五入或 GREATEST 导致的虚增与漂移。
 */
export function allocateCohortProportionally(
  weights: number[],
  totals: { newUsers: number; d1Retained: number; d1Rev: number; d7Rev: number },
): Array<{ newUsers: number; d1Retained: number; d1Rev: number; d7Rev: number }> {
  const n = weights.length;
  if (n === 0) return [];
  const safeWeights = weights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sumW = safeWeights.reduce((a, b) => a + b, 0);
  const norm = sumW > 0 ? safeWeights.map((w) => w / sumW) : safeWeights.map(() => 1 / n);

  const splitInt = (totalInt: number): number[] => {
    const target = Math.max(0, Math.round(totalInt));
    const exact = norm.map((p) => target * p);
    const floors = exact.map((x) => Math.floor(x));
    let rem = target - floors.reduce((a, b) => a + b, 0);
    const order = exact
      .map((x, idx) => ({ idx, frac: x - floors[idx] }))
      .sort((a, b) => b.frac - a.frac || a.idx - b.idx);
    for (let i = 0; i < rem && i < order.length; i += 1) {
      floors[order[i].idx] += 1;
    }
    return floors;
  };

  const splitCents = (totalCny: number): number[] => {
    const cents = splitInt(Math.round(Math.max(0, totalCny) * 100));
    return cents.map((c) => round2(c / 100));
  };

  const usersArr = splitInt(totals.newUsers);
  const retArr = splitInt(totals.d1Retained).map((r, idx) => Math.min(r, usersArr[idx]));
  const d1Arr = splitCents(totals.d1Rev);
  const d7Arr = splitCents(totals.d7Rev);

  return norm.map((_, idx) => ({
    newUsers: usersArr[idx],
    d1Retained: retArr[idx],
    d1Rev: d1Arr[idx],
    d7Rev: d7Arr[idx],
  }));
}

const POSTBACK_RETRY_BACKOFF_MS = [5 * 60_000, 20 * 60_000, 60 * 60_000] as const;

/**
 * 判断一条失败的 oCPX 回传是否到达指数退避重试窗（最多重试 3 次：5m / 20m / 60m）。
 */
export function shouldRetryFailedPostback(params: {
  status: UaPostbackStatus;
  retryCount: number;
  lastAttemptMs: number;
  nowMs?: number;
}): boolean {
  if (params.status !== 'failed') return false;
  const count = Math.max(0, Math.trunc(Number(params.retryCount) || 0));
  if (count >= POSTBACK_RETRY_BACKOFF_MS.length) return false;
  const now = params.nowMs ?? Date.now();
  const waitMs = POSTBACK_RETRY_BACKOFF_MS[count];
  return now - Number(params.lastAttemptMs || 0) >= waitMs;
}

/**
 * 将 attribution postback_queue 里的内部事件名映射为 AI 投放中心标准 oCPX 事件类型。
 */
export function mapAttributionEventToUaPostback(eventName: string): UaPostbackEventType {
  const s = String(eventName || '').trim().toLowerCase();
  if (s === 'tutorial_complete' || s === 'level1_clear' || s === 'level_complete') return 'level1_clear';
  if (s === 'first_ad_show' || s === 'ad_view_3' || s === 'ad_reward_complete') return 'ad_view_3';
  if (s === 'estimated_ltv_bucket' || s === 'ad_revenue' || s === 'first_order_deliver') return 'ad_revenue';
  return 'register';
}

/**
 * 强校验预算放量护栏：严禁单次加预算 > +30%，严禁 24 小时内连续扩量打崩算法模型。
 */
export function validateBudgetScaleGuardrail(params: {
  currentBudgetCny: number;
  nextBudgetCny: number;
  lastScaledAtMs: number | null;
  nowMs?: number;
}): { ok: true; deltaPct: number } | { ok: false; error: string; maxAllowedBudgetCny: number } {
  const now = params.nowMs ?? Date.now();
  const cur = Number(params.currentBudgetCny);
  const next = Number(params.nextBudgetCny);
  if (!Number.isFinite(next) || next < 50) {
    return {
      ok: false,
      error: '日预算必须为 ≥ ¥50 的有效数字',
      maxAllowedBudgetCny: Math.max(50, round2(cur * (1 + MAX_SAFE_SCALE_RATIO))),
    };
  }
  // 降预算永远允许（止损保护）
  if (next <= cur) {
    return { ok: true, deltaPct: cur > 0 ? round4((next - cur) / cur) : 0 };
  }
  const maxAllowed = round2(cur * (1 + MAX_SAFE_SCALE_RATIO));
  const deltaPct = cur > 0 ? (next - cur) / cur : 1;
  if (deltaPct > MAX_SAFE_SCALE_RATIO + 0.0001) {
    return {
      ok: false,
      error: `触发财务防崩盘护栏：单次加预算增幅 +${(deltaPct * 100).toFixed(1)}% 超过上限 +30%（当前 ¥${cur.toFixed(0)}，本次最高允许上调至 ¥${maxAllowed.toFixed(0)}）`,
      maxAllowedBudgetCny: maxAllowed,
    };
  }
  if (params.lastScaledAtMs && now - params.lastScaledAtMs < MIN_SCALE_INTERVAL_HOURS * 3600_000) {
    const remainHours = Math.ceil((MIN_SCALE_INTERVAL_HOURS * 3600_000 - (now - params.lastScaledAtMs)) / 3600_000);
    return {
      ok: false,
      error: `触发冷却期护栏：距上次扩量未满 24 小时（还需等待约 ${remainHours}h），频繁调预算会重置广告算法学习期`,
      maxAllowedBudgetCny: cur,
    };
  }
  return { ok: true, deltaPct: round4(deltaPct) };
}

export interface CampaignAuditContext {
  campaign: UaCampaignRecord;
  metrics: UaCampaignMetricsSummary;
  hourlyBurnRatio?: number | null; // 最近 1h 消耗 / 日预算
  todaySpendCny?: number | null; // 当日平台报表实耗
  realtimeAccountSpendCny?: number | null; // 单活跃计划场景下：当日账户现金余额实时扣减额（零报表延迟兜底）
  accountCashDropTodayCny?: number | null; // 账户级当日现金余额累计扣减额
  postbackSuccessRate?: number | null;
  accountDailyCapCny?: number | null;
  otherActiveBudgetsSumCny?: number | null;
  nowMs?: number;
}

export interface GeneratedUaDecision {
  campaign_id: number;
  game_key: string;
  platform: UaPlatform;
  decision_type: UaDecisionType;
  severity: UaDecisionSeverity;
  title: string;
  reason: string;
  metrics_snapshot: Record<string, unknown>;
  proposed_action: Record<string, unknown>;
}

/**
 * 确定性 24h / 48h AI 盯盘裁决引擎：
 * 严格遵循冷启保护（0-24h 不误杀）、异常熔断、48h 止损（KILL）、安全放量（+25% SCALE）、5天素材疲劳换新（REFRESH）。
 */
export function evaluateCampaignForDecisions(ctx: CampaignAuditContext): GeneratedUaDecision[] {
  const { campaign, metrics } = ctx;
  if (campaign.status !== 'active') return [];
  const now = ctx.nowMs ?? Date.now();
  const out: GeneratedUaDecision[] = [];

  const snapshot = {
    spend_cny: metrics.spend_cny,
    attributed_new_users: metrics.attributed_new_users,
    cpi_cny: metrics.cpi_cny,
    target_cpi_cny: campaign.target_cpi_cny,
    naked_d1_roas: metrics.naked_d1_roas,
    target_d1_roas: campaign.target_d1_roas,
    ctr: metrics.ctr,
    hours_live: metrics.hours_live,
    days_with_spend: metrics.days_with_spend,
  };

  // 1) P0 异常超速消耗或回传突断熔断（任何时刻都触发，不受 24h 冷启限制）
  if (ctx.hourlyBurnRatio !== null && ctx.hourlyBurnRatio !== undefined && ctx.hourlyBurnRatio > 0.4) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [异常熔断] ${campaign.campaign_name} 单小时烧掉 ${(ctx.hourlyBurnRatio * 100).toFixed(0)}% 日预算`,
      reason: `过去 1 小时消耗已超日预算 ¥${campaign.daily_budget_cny} 的 40%，存在跑飞风险，建议立即暂停止血并排查出价/定向。`,
      metrics_snapshot: { ...snapshot, hourly_burn_ratio: round4(ctx.hourlyBurnRatio) },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  // 1b) P0 零转化空烧熔断（即使在冷启 0-24h 内，只要烧掉 ≥ max(¥30, 60%日预算) 且平台转化与归因新增均为 0，立即止血）
  const zeroConvThreshold = Math.max(30, round2(campaign.daily_budget_cny * 0.6));
  if (
    metrics.spend_cny >= zeroConvThreshold &&
    metrics.platform_conversions === 0 &&
    metrics.attributed_new_users === 0
  ) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [零转化空烧熔断] ${campaign.campaign_name} 已消耗 ¥${metrics.spend_cny.toFixed(0)} 但新增与转化均为 0`,
      reason: `已消耗 ¥${metrics.spend_cny.toFixed(2)}（触达零转化止损红线 ¥${zeroConvThreshold.toFixed(0)}），但平台转化与游戏归因新增均为 0，立即暂停止血并排查落地页、审核或归因链路。`,
      metrics_snapshot: { ...snapshot, zero_conv_threshold_cny: zeroConvThreshold },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  // 1c) P0 日预算防超播硬顶熔断（不受 24h 冷启限制）：
  // 广告平台（尤其巨量 UBMax / 腾讯 AIM+）停投后存在 3–10 分钟在途延迟结算，
  // 必须在实耗达到计划日预算 80%（或账户日硬顶 85%）时提前秒停，杜绝 ¥100 封顶被穿破到 ¥170+！
  const effectiveTodaySpend = round2(
    Math.max(ctx.todaySpendCny ?? 0, ctx.realtimeAccountSpendCny ?? 0),
  );
  const budgetSafeCeiling = round2(campaign.daily_budget_cny * 0.8);
  if (campaign.daily_budget_cny > 0 && effectiveTodaySpend >= budgetSafeCeiling) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [日预算防超播熔断] ${campaign.campaign_name} 当日实耗 ¥${effectiveTodaySpend.toFixed(2)} 已达封顶 80%（¥${budgetSafeCeiling.toFixed(0)}）`,
      reason: `当日实耗已达 ¥${effectiveTodaySpend.toFixed(2)}（计划封顶 ¥${campaign.daily_budget_cny.toFixed(0)}），为抵消平台 3–10 分钟延迟结算撞线风险，已提前自动锁停。`,
      metrics_snapshot: {
        ...snapshot,
        effective_today_spend_cny: effectiveTodaySpend,
        budget_safe_ceiling_cny: budgetSafeCeiling,
      },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  if (
    ctx.accountDailyCapCny &&
    ctx.accountDailyCapCny > 0 &&
    ctx.accountCashDropTodayCny !== null &&
    ctx.accountCashDropTodayCny !== undefined &&
    ctx.accountCashDropTodayCny >= round2(ctx.accountDailyCapCny * 0.85)
  ) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [账户日硬顶熔断] 账户当日现金净扣 ¥${ctx.accountCashDropTodayCny.toFixed(2)} 触达日封顶 85%`,
      reason: `账户现金余额今日已净扣 ¥${ctx.accountCashDropTodayCny.toFixed(2)}（账户日封顶 ¥${ctx.accountDailyCapCny.toFixed(0)}），立即自动暂停在投计划防超预算。`,
      metrics_snapshot: {
        ...snapshot,
        account_cash_drop_today_cny: round2(ctx.accountCashDropTodayCny),
        account_daily_cap_cny: ctx.accountDailyCapCny,
      },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  // 1d) P0 天价 CPM 异常抢量秒杀（不受 24h 冷启限制）：
  // 纯 IAA 小游戏正常信息流 CPM 为 ¥15–¥45；若消耗 ≥ ¥15 且曝光 ≥ 30 时 CPM > ¥100，必为冷启异常高价位/抢量失控。
  if (metrics.spend_cny >= 15 && metrics.impressions >= 30) {
    const cpm = round2((metrics.spend_cny / metrics.impressions) * 1000);
    if (cpm > 100) {
      out.push({
        campaign_id: campaign.id,
        game_key: campaign.game_key,
        platform: campaign.platform,
        decision_type: 'emergency_pause',
        severity: 'p0',
        title: `🚨 [天价CPM熔断] ${campaign.campaign_name} 实测 CPM ¥${cpm.toFixed(0)} 击穿 IAA 安全线 ¥100`,
        reason: `仅获得 ${metrics.impressions} 次展示即消耗 ¥${metrics.spend_cny.toFixed(2)}（CPM ¥${cpm.toFixed(0)}，为正常 IAA 信息流的 3–15 倍），立即自动止损并排查通投版位/浅层出价。`,
        metrics_snapshot: { ...snapshot, cpm_cny: cpm },
        proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
      });
      return out;
    }
  }

  // 1e) P0 联盟误触垃圾流 CTR 秒杀（不受 24h 冷启限制）：
  // 正常短视频信息流 CTR 为 1.5%–5%；若消耗 ≥ ¥10 且曝光 ≥ 50 时 CTR > 25%，几乎 100% 为穿山甲/优量汇插屏强制跳转误触流。
  if (metrics.spend_cny >= 10 && metrics.impressions >= 50 && metrics.ctr !== null && metrics.ctr > 0.25) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [联盟误触流熔断] ${campaign.campaign_name} CTR ${(metrics.ctr * 100).toFixed(1)}% 异常畸高（>25%）`,
      reason: `消耗 ¥${metrics.spend_cny.toFixed(2)}（${metrics.impressions} 曝光）下 CTR 高达 ${(metrics.ctr * 100).toFixed(1)}%，疑似命中穿山甲/优量汇联盟误触插屏位，立即自动停投防垃圾流量吸血。`,
      metrics_snapshot: { ...snapshot, ctr_hard_cap: 0.25 },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  // 1f) P0 纯 IAA 极端超成本 CPA 秒杀（不受 24h 冷启限制）：
  // 消耗 ≥ ¥20 且已有 ≥ 5 个平台转化时，若单转化成本超过 max(¥1.50, 2.5×目标CPI)，说明模型已严重超成本抢人。
  if (metrics.spend_cny >= 20 && metrics.platform_conversions >= 5) {
    const platformCpa = round2(metrics.spend_cny / metrics.platform_conversions);
    const cpaHardLimit = round2(Math.max(1.5, campaign.target_cpi_cny * 2.5));
    if (platformCpa > cpaHardLimit) {
      out.push({
        campaign_id: campaign.id,
        game_key: campaign.game_key,
        platform: campaign.platform,
        decision_type: 'emergency_pause',
        severity: 'p0',
        title: `🚨 [超成本CPA熔断] ${campaign.campaign_name} 单转化成本 ¥${platformCpa.toFixed(2)} 击穿红线 ¥${cpaHardLimit.toFixed(2)}`,
        reason: `已耗 ¥${metrics.spend_cny.toFixed(2)} 仅换回 ${metrics.platform_conversions} 个转化（单价 ¥${platformCpa.toFixed(2)}），远超纯 IAA 承受上限 ¥${cpaHardLimit.toFixed(2)}，立即止血。`,
        metrics_snapshot: { ...snapshot, platform_cpa_cny: platformCpa, cpa_hard_limit_cny: cpaHardLimit },
        proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
      });
      return out;
    }
  }

  // 1g) P0 低 ROI 血亏急刹（不受 24h 冷启限制）：
  // 当单计划实耗已达 max(¥40, 50% 日预算) 且实时首日裸 ROAS 仍 < 10%，无需苦等 48h 直接止血。
  const earlyBleedSpendThreshold = Math.max(40, round2(campaign.daily_budget_cny * 0.5));
  if (
    metrics.spend_cny >= earlyBleedSpendThreshold &&
    metrics.naked_d1_roas !== null &&
    metrics.naked_d1_roas < 0.1
  ) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [低ROI血亏急刹] ${campaign.campaign_name} 已耗 ¥${metrics.spend_cny.toFixed(2)} 但裸首日 ROAS 仅 ${(metrics.naked_d1_roas * 100).toFixed(1)}%`,
      reason: `实耗已达止损门槛 ¥${earlyBleedSpendThreshold.toFixed(0)}，但裸首日 ROAS 仅 ${(metrics.naked_d1_roas * 100).toFixed(1)}%（远低于 10% 止血线），立即自动暂停避免继续扩大亏损。`,
      metrics_snapshot: { ...snapshot, early_bleed_spend_threshold_cny: earlyBleedSpendThreshold },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  if (
    ctx.postbackSuccessRate !== null &&
    ctx.postbackSuccessRate !== undefined &&
    ctx.postbackSuccessRate < 0.8 &&
    metrics.spend_cny >= 50
  ) {
    out.push({
      campaign_id: campaign.id,
      game_key: campaign.game_key,
      platform: campaign.platform,
      decision_type: 'emergency_pause',
      severity: 'p0',
      title: `🚨 [回传告警] ${campaign.campaign_name} oCPX 回传率跌破 ${(ctx.postbackSuccessRate * 100).toFixed(0)}%`,
      reason: `已消耗 ¥${metrics.spend_cny.toFixed(0)} 但服务端转化回传成功率仅 ${(ctx.postbackSuccessRate * 100).toFixed(1)}%（红线 ≥ 80%），继续投放将导致模型买进大量垃圾流量，建议先暂停排查。`,
      metrics_snapshot: { ...snapshot, postback_success_rate: round4(ctx.postbackSuccessRate) },
      proposed_action: { action: 'pause_campaign', campaign_id: campaign.id },
    });
    return out;
  }

  // 2) 冷启保护（0-24h 或消耗未满 10×目标CPI 时不误杀慢热模型）
  const coldStartMinSpend = Math.max(20, campaign.target_cpi_cny * 10);
  if (metrics.hours_live < 24 || metrics.spend_cny < coldStartMinSpend) {
    return out;
  }

  // 3) 48h 止损规则（KILL）
  if (metrics.hours_live >= 48) {
    const cpiLimit = round2(campaign.target_cpi_cny * 1.35);
    const d1RoasFloor = round4(campaign.target_d1_roas * 0.7);
    const cpiBad =
      (metrics.cpi_cny !== null && metrics.cpi_cny > cpiLimit) ||
      (metrics.attributed_new_users === 0 && metrics.spend_cny >= cpiLimit * 5);
    const roasBad = metrics.naked_d1_roas !== null && metrics.naked_d1_roas < d1RoasFloor;

    if (cpiBad || roasBad) {
      const reasons: string[] = [];
      if (cpiBad) {
        reasons.push(
          metrics.cpi_cny !== null
            ? `真实 CPI ¥${metrics.cpi_cny.toFixed(2)} 超过 1.35× 止损线（¥${cpiLimit.toFixed(2)}）`
            : `已耗 ¥${metrics.spend_cny.toFixed(0)} 但归因新增为 0`,
        );
      }
      if (roasBad && metrics.naked_d1_roas !== null) {
        reasons.push(
          `归因估算 D1 ROAS ${(metrics.naked_d1_roas * 100).toFixed(1)}% 低于 0.70× 底线（${(d1RoasFloor * 100).toFixed(1)}%）`,
        );
      }
      out.push({
        campaign_id: campaign.id,
        game_key: campaign.game_key,
        platform: campaign.platform,
        decision_type: 'kill',
        severity: 'p0',
        title: `🔴 [KILL 48h 止损] 建议关停 ${campaign.campaign_name}`,
        reason: `上线已满 ${Math.round(metrics.hours_live)}h，${reasons.join('；')}。建议果断止损并将预算让渡给跑赢计划或重换前 3 秒钩子。`,
        metrics_snapshot: snapshot,
        proposed_action: { action: 'kill_campaign', campaign_id: campaign.id },
      });
      return out;
    }

    // 4) 48h 稳步放量规则（SCALE：+25%，严格受 24h 冷却、真实归因样本量 >= 20、非空 ROAS 与账户硬顶保护）
    const sampleReady = metrics.attributed_new_users >= MIN_SCALE_ATTRIBUTED_USERS;
    const cpiGood = metrics.cpi_cny !== null && metrics.cpi_cny <= campaign.target_cpi_cny;
    const roasGood = metrics.naked_d1_roas !== null && metrics.naked_d1_roas >= campaign.target_d1_roas;
    const scaleCooldownOk =
      !campaign.last_scaled_at || now - campaign.last_scaled_at >= MIN_SCALE_INTERVAL_HOURS * 3600_000;

    if (sampleReady && cpiGood && roasGood && scaleCooldownOk) {
      let nextBudget = round2(Math.min(MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY, campaign.daily_budget_cny * 1.25));
      if (
        ctx.accountDailyCapCny !== null &&
        ctx.accountDailyCapCny !== undefined &&
        ctx.accountDailyCapCny > 0
      ) {
        const otherSum = Math.max(0, Number(ctx.otherActiveBudgetsSumCny || 0));
        const maxForThis = round2(Math.max(0, ctx.accountDailyCapCny - otherSum));
        nextBudget = Math.min(nextBudget, maxForThis);
      }
      if (nextBudget >= round2(campaign.daily_budget_cny * 1.05)) {
        const actualDeltaPct = round4((nextBudget - campaign.daily_budget_cny) / campaign.daily_budget_cny);
        out.push({
          campaign_id: campaign.id,
          game_key: campaign.game_key,
          platform: campaign.platform,
          decision_type: 'scale_budget',
          severity: 'p1',
          title: `🟢 [SCALE +${Math.round(actualDeltaPct * 100)}%] 建议扩量 ${campaign.campaign_name}（¥${campaign.daily_budget_cny} → ¥${nextBudget}）`,
          reason: `上线 ${Math.round(metrics.hours_live)}h 持续跑赢目标：归因新增 ${metrics.attributed_new_users} 人，真实 CPI ¥${metrics.cpi_cny?.toFixed(2)}（≤ ¥${campaign.target_cpi_cny.toFixed(2)}），D1 ROAS ${(metrics.naked_d1_roas! * 100).toFixed(1)}%（≥ ${(campaign.target_d1_roas * 100).toFixed(0)}%）。按安全步长稳步扩量。`,
          metrics_snapshot: snapshot,
          proposed_action: {
            action: 'scale_budget',
            campaign_id: campaign.id,
            current_budget_cny: campaign.daily_budget_cny,
            next_budget_cny: nextBudget,
            delta_pct: actualDeltaPct,
          },
        });
      }
    }
  }

  // 5) 5 天素材疲劳衰减检测（REFRESH）
  if (
    metrics.days_with_spend >= 5 &&
    metrics.early_ctr !== null &&
    metrics.recent_ctr !== null &&
    metrics.early_ctr > 0
  ) {
    const dropPct = (metrics.early_ctr - metrics.recent_ctr) / metrics.early_ctr;
    if (dropPct >= 0.25) {
      out.push({
        campaign_id: campaign.id,
        game_key: campaign.game_key,
        platform: campaign.platform,
        decision_type: 'refresh_creative',
        severity: 'p1',
        title: `🟠 [素材疲劳] ${campaign.campaign_name} CTR 衰减 ${(dropPct * 100).toFixed(0)}%，建议换前 3 秒钩子`,
        reason: `该计划已连续投放 ${metrics.days_with_spend} 天，点击率从前期 ${(metrics.early_ctr * 100).toFixed(2)}% 跌至近期 ${(metrics.recent_ctr * 100).toFixed(2)}%（跌幅 ≥ 25%）。建议保留高转化实机后半段，仅用 Vidu 重做 3 个新开场钩子进测试池接力。`,
        metrics_snapshot: { ...snapshot, early_ctr: metrics.early_ctr, recent_ctr: metrics.recent_ctr, ctr_drop_pct: round4(dropPct) },
        proposed_action: { action: 'refresh_creative_hook', campaign_id: campaign.id, creative_ids: campaign.creative_ids },
      });
    }
  }

  return out;
}

/**
 * 双账本汇总计算（明确区分裸现金 ROAS 与含微信 180 天激励广告金 ROAS）。
 */
export function computeUaDualLedgerSummary(params: {
  windowDays: number;
  metrics: Array<Pick<
    UaDailyMetricRecord,
    | 'platform'
    | 'spend_cny'
    | 'cash_spend_cny'
    | 'incentive_spend_cny'
    | 'impressions'
    | 'clicks'
    | 'attributed_new_users'
    | 'd1_revenue_cny'
    | 'd7_revenue_cny'
  >>;
  accounts: UaAccountRecord[];
  campaigns: UaCampaignRecord[];
  decisions: UaDecisionRecord[];
}): UaDualLedgerSummary {
  let totalSpend = 0;
  let cashSpend = 0;
  let incentiveSpend = 0;
  let impressions = 0;
  let clicks = 0;
  let newUsers = 0;
  let d1Rev = 0;
  let d7Rev = 0;

  for (const m of params.metrics) {
    totalSpend += Number(m.spend_cny) || 0;
    cashSpend += Number(m.cash_spend_cny) || 0;
    incentiveSpend += Number(m.incentive_spend_cny) || 0;
    impressions += Number(m.impressions) || 0;
    clicks += Number(m.clicks) || 0;
    newUsers += Number(m.attributed_new_users) || 0;
    d1Rev += Number(m.d1_revenue_cny) || 0;
    d7Rev += Number(m.d7_revenue_cny) || 0;
  }

  // 严格按真实账本核算：全口径消耗回报 = d7Rev / effectiveSpend；实付现金回报 = d7Rev / cashSpend（仅当真实广告金冲抵了现金消耗时才高于全口径，绝不虚构 1.5x 收入乘数）
  const effectiveSpend = totalSpend > 0 ? totalSpend : cashSpend + incentiveSpend;

  const pendingDecisions = params.decisions.filter((d) => d.status === 'pending');

  return {
    window_days: params.windowDays,
    total_spend_cny: round2(effectiveSpend),
    cash_spend_cny: round2(cashSpend),
    incentive_spend_cny: round2(incentiveSpend),
    total_impressions: Math.round(impressions),
    total_clicks: Math.round(clicks),
    avg_ctr: impressions > 0 ? round4(clicks / impressions) : null,
    attributed_new_users: Math.round(newUsers),
    avg_cpi_cny:
      newUsers > 0 && effectiveSpend > 0
        ? effectiveSpend / newUsers < 0.05
          ? round4(effectiveSpend / newUsers)
          : round2(effectiveSpend / newUsers)
        : null,
    d1_revenue_cny: round2(d1Rev),
    d7_revenue_cny: round2(d7Rev),
    naked_cash_d1_roas: effectiveSpend > 0 ? round4(d1Rev / effectiveSpend) : null,
    naked_cash_d7_roas: effectiveSpend > 0 ? round4(d7Rev / effectiveSpend) : null,
    blended_d7_roas_with_incentive: cashSpend > 0 ? round4(d7Rev / cashSpend) : null,
    active_campaigns_count: params.campaigns.filter((c) => c.status === 'active').length,
    draft_campaigns_count: params.campaigns.filter((c) => c.status === 'draft' || c.status === 'approved_paused').length,
    pending_decisions_count: pendingDecisions.length,
    p0_alerts_count: pendingDecisions.filter((d) => d.severity === 'p0').length,
    connected_accounts_count: params.accounts.filter((a) => a.status === 'connected').length,
    total_incentive_balance_cny: round2(params.accounts.reduce((s, a) => s + (Number(a.incentive_credit_cny) || 0), 0)),
    total_cash_balance_cny: round2(params.accounts.reduce((s, a) => s + (Number(a.cash_balance_cny) || 0), 0)),
  };
}

export interface ParsedAdCsvRow {
  metric_date: string;
  campaign_name: string;
  creative_id: string;
  spend_cny: number;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  impressions: number;
  clicks: number;
  platform_conversions: number;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
}

export interface ParseAdCsvResult {
  rows: ParsedAdCsvRow[];
  skipped: number;
  errors: string[];
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNum(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[¥￥,\s%]/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function normalizeDateCell(raw: string | undefined): string {
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (!m) return '';
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

/**
 * 智能解析腾讯广告（广点通）与巨量引擎（抖音推广）导出的中英文 CSV 报表。
 */
export function parseAdPlatformCsv(csvText: string): ParseAdCsvResult {
  const cleaned = String(csvText || '').replace(/^\uFEFF/, '').trim();
  if (!cleaned) return { rows: [], skipped: 0, errors: ['CSV 内容为空'] };
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { rows: [], skipped: 0, errors: ['CSV 至少需要包含表头与 1 行数据'] };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((re) => re.test(h)));

  const idxDate = findCol([/^date$/, /日期/, /时间/, /stat_datetime/]);
  const idxCamp = findCol([/campaign/, /计划名称/, /广告计划/, /推广计划/, /广告名称/, /adgroup/]);
  const idxCreative = findCol([/creative/, /创意/, /素材id/, /素材名/]);
  const idxSpend = findCol([/^spend/, /^cost/, /总消耗/, /^消耗/, /^花费/, /广告花费/]);
  const idxCash = findCol([/现金消耗/, /cash_spend/]);
  const idxIncentive = findCol([/广告金/, /激励金/, /赠款/, /incentive_spend/]);
  const idxImp = findCol([/impression/, /曝光/, /展示/]);
  const idxClicks = findCol([/click/, /点击/]);
  const idxConv = findCol([/conversion/, /激活/, /注册/, /新增/, /小游戏注册/, /转化数/]);
  const idxD1Rev = findCol([/d1_rev/, /首日.*变现/, /首日.*收入/, /首日广告/, /ad_revenue_d1/]);
  const idxD7Rev = findCol([/d7_rev/, /7日.*变现/, /7日.*收入/, /累计.*变现/, /ad_revenue_d7/]);

  const errors: string[] = [];
  if (idxDate < 0) errors.push('未识别到「日期 / date」列');
  if (idxSpend < 0 && idxCash < 0 && idxIncentive < 0) errors.push('未识别到「消耗 / 花费 / spend / cost」列');
  if (errors.length > 0) return { rows: [], skipped: lines.length - 1, errors };

  const rows: ParsedAdCsvRow[] = [];
  let skipped = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    const dateKey = normalizeDateCell(cells[idxDate]);
    if (!dateKey) {
      skipped += 1;
      continue;
    }
    const rawSpend = idxSpend >= 0 ? parseNum(cells[idxSpend]) : 0;
    const rawIncentive = idxIncentive >= 0 ? parseNum(cells[idxIncentive]) : 0;
    const rawCash =
      idxCash >= 0 ? parseNum(cells[idxCash]) : Math.max(0, round2(rawSpend - rawIncentive));
    const totalSpend = rawSpend > 0 ? round2(rawSpend) : round2(rawCash + rawIncentive);

    rows.push({
      metric_date: dateKey,
      campaign_name: idxCamp >= 0 && cells[idxCamp] ? cells[idxCamp] : '未命名导入计划',
      creative_id: idxCreative >= 0 && cells[idxCreative] ? cells[idxCreative] : '',
      spend_cny: totalSpend,
      cash_spend_cny: round2(rawCash),
      incentive_spend_cny: round2(rawIncentive),
      impressions: Math.max(0, Math.round(idxImp >= 0 ? parseNum(cells[idxImp]) : 0)),
      clicks: Math.max(0, Math.round(idxClicks >= 0 ? parseNum(cells[idxClicks]) : 0)),
      platform_conversions: Math.max(0, Math.round(idxConv >= 0 ? parseNum(cells[idxConv]) : 0)),
      d1_revenue_cny: round2(Math.max(0, idxD1Rev >= 0 ? parseNum(cells[idxD1Rev]) : 0)),
      d7_revenue_cny: round2(Math.max(0, idxD7Rev >= 0 ? parseNum(cells[idxD7Rev]) : 0)),
    });
  }

  return { rows, skipped, errors };
}

/**
 * 单条视频 / 动态创意级 AI 赛马判定引擎（纯函数、确定性、零臆造）：
 * - 曝光 < 500 且消耗 < ¥30 → learning（样本不足继续采集，严禁盲杀）
 * - 花费 >= ¥50 且 (CTR < 0.8% 或 CPA > 目标 1.8 倍) → loser（建议止损停投并换新片）
 * - 近 2 天 CTR 较历史峰值衰减 >= 35% 且累计消耗 >= ¥50 → fatigue（5 天素材衰退，建议保留钩子结构裂变新变体）
 * - 曝光 >= 500 且 CTR >= 2.2% 且 (目标 CPA 达标或尚无异常超标) → winner（赢家基因，建议加预算并提取前 3 秒钩子做下一轮 AI 裂变）
 */
export function evaluateCreativeRaceVerdict(input: {
  impressions: number;
  clicks: number;
  spend_cny: number;
  conversions: number;
  revenue_cny: number;
  target_cpi_cny?: number;
  target_d1_roas?: number;
  recent_ctr?: number | null;
  peak_ctr?: number | null;
}): { verdict: UaCreativeRaceVerdict; suggestion: string } {
  const imp = Math.max(0, Number(input.impressions || 0));
  const clicks = Math.max(0, Number(input.clicks || 0));
  const spend = Math.max(0, Number(input.spend_cny || 0));
  const conv = Math.max(0, Number(input.conversions || 0));
  const rev = Math.max(0, Number(input.revenue_cny || 0));
  const ctr = imp > 0 ? clicks / imp : null;
  const cpa = conv > 0 ? spend / conv : null;
  const roas = spend > 0 ? rev / spend : null;
  const cpm = imp > 0 ? (spend / imp) * 1000 : null;
  const targetCpi = Number(input.target_cpi_cny || 0.35);
  const targetRoas = Number(input.target_d1_roas || 0.35);

  // 严防穿山甲/优量汇误触流（CTR > 25%）或天价 CPM（> ¥100）被误判为“赢家素材”！
  if (spend >= 10 && imp >= 50 && ctr !== null && ctr > 0.25) {
    return {
      verdict: 'loser',
      suggestion: `CTR ${(ctr * 100).toFixed(1)}% 异常畸高（>25%），疑似命中联盟误触插屏位，严禁放量并立即关停排查版位`,
    };
  }
  if (spend >= 15 && imp >= 30 && cpm !== null && cpm > 100) {
    return {
      verdict: 'loser',
      suggestion: `实测 CPM ¥${cpm.toFixed(0)} 击穿 IAA 安全线（¥100），立即止损淘汰并降低出价/排除高价联盟位`,
    };
  }

  if (imp < 500 && spend < 30) {
    return {
      verdict: 'learning',
      suggestion: `样本采集中（当前 ${imp} 曝 / ¥${spend.toFixed(1)}），建议跑满 500 曝光或 ¥50 再裁决`,
    };
  }

  if (
    spend >= 50 &&
    input.peak_ctr &&
    input.peak_ctr >= 0.018 &&
    input.recent_ctr !== null &&
    input.recent_ctr !== undefined &&
    input.recent_ctr <= input.peak_ctr * 0.65
  ) {
    return {
      verdict: 'fatigue',
      suggestion: `点击率从峰值 ${(input.peak_ctr * 100).toFixed(2)}% 衰减至 ${(input.recent_ctr * 100).toFixed(2)}%，建议保留前 3 秒钩子裂变 3 条新变体替换`,
    };
  }

  if (
    spend >= 50 &&
    ((ctr !== null && ctr < 0.008) ||
      (cpa !== null && cpa > targetCpi * 1.8) ||
      (conv === 0 && spend >= 60))
  ) {
    return {
      verdict: 'loser',
      suggestion:
        conv === 0
          ? `已消耗 ¥${spend.toFixed(1)} 仍 0 转化，建议立即在 GameOS 停用该创意并把预算集中给赢家素材`
          : `CTR ${ctr !== null ? (ctr * 100).toFixed(2) + '%' : '—'} / CPA ${cpa !== null ? '¥' + cpa.toFixed(2) : '—'} 低于及格线，建议止损淘汰`,
    };
  }

  if (
    imp >= 500 &&
    ctr !== null &&
    ctr >= 0.022 &&
    ctr <= 0.25 &&
    (cpa === null || cpa <= targetCpi * 1.15) &&
    (spend < 30 || (rev > 0 && roas !== null && roas >= targetRoas * 0.9))
  ) {
    return {
      verdict: 'winner',
      suggestion: `高潜赢家基因（CTR ${(ctr * 100).toFixed(2)}%${cpa !== null ? ` · CPA ¥${cpa.toFixed(2)}` : ''}），建议加预算放量并提取前 3 秒钩子做下一轮 AI 迭代`,
    };
  }

  return {
    verdict: 'learning',
    suggestion: `平稳投放中（CTR ${ctr !== null ? (ctr * 100).toFixed(2) + '%' : '—'} · 实耗 ¥${spend.toFixed(1)}），继续积累 48h 数据供 AI 赛马对比`,
  };
}

/**
 * 将腾讯广告 v3.0 单条动态创意的 configured_status / system_status / 元素审核明细归类为可读审核徽章。
 */
export function classifyTencentCreativeStatus(params: {
  configuredStatus: string;
  systemStatus: string;
  pendingElements?: string[];
  rejectedElements?: Array<{ element_type: string; reason: string }>;
}): { badge: UaRemoteReviewBadge; label: string } {
  const cfg = String(params.configuredStatus || '').toUpperCase();
  const sys = String(params.systemStatus || '').toUpperCase();
  const pending = params.pendingElements || [];
  const rejected = params.rejectedElements || [];

  if (cfg === 'AD_STATUS_SUSPEND' || sys.includes('SUSPEND')) {
    return { badge: 'paused', label: '已暂停' };
  }
  if (rejected.length > 0 || sys.includes('DENIED') || sys.includes('REJECT')) {
    return { badge: 'rejected', label: '审核拒审' };
  }
  if (sys.includes('PENDING') || pending.length > 0) {
    const detail = pending.length > 0 ? `${pending.join('/')}待审` : '审核中';
    return { badge: 'pending', label: detail };
  }
  if (
    (sys.includes('ACTIVE') && !sys.includes('INACTIVE')) ||
    sys.includes('NORMAL') ||
    sys.includes('DELIVERING') ||
    sys.includes('APPROVED') ||
    sys.includes('USING')
  ) {
    return { badge: 'approved', label: '过审在投' };
  }
  if (sys.includes('NOT_IN_DELIVERY') || sys.includes('FROZEN') || sys.includes('END')) {
    return { badge: 'ended', label: '非投放时段' };
  }
  return { badge: 'unknown', label: sys || '状态同步中' };
}

/**
 * 将腾讯广告 v3.0 广告组 system_status + 旗下动态创意审核统计归类为计划级可读交付/审核状态。
 */
export function classifyTencentAdgroupStatus(params: {
  configuredStatus: string;
  systemStatus: string;
  creativesTotal: number;
  creativesApproved: number;
  creativesPending: number;
  creativesRejected: number;
}): { badge: UaRemoteReviewBadge; label: string } {
  const cfg = String(params.configuredStatus || '').toUpperCase();
  const sys = String(params.systemStatus || '').toUpperCase();
  const { creativesTotal, creativesApproved, creativesPending, creativesRejected } = params;

  if (cfg === 'AD_STATUS_SUSPEND' || sys.includes('SUSPEND')) {
    return { badge: 'paused', label: '远端已暂停' };
  }
  if (sys.includes('NOT_IN_DELIVERY_TIME') || sys.includes('ENDED')) {
    return { badge: 'ended', label: '非投放时段/已到期' };
  }
  if (
    sys.includes('CREATIVE_STATUS_REJECT') ||
    sys.includes('DENIED') ||
    (creativesTotal > 0 && creativesRejected > 0 && creativesApproved === 0 && creativesPending === 0)
  ) {
    return {
      badge: 'rejected',
      label: creativesTotal > 0 ? `创意拒审（${creativesRejected}/${creativesTotal}）` : '审核拒审',
    };
  }
  if (
    sys.includes('PENDING') ||
    sys.includes('AUDIT') ||
    (creativesTotal > 0 && creativesApproved === 0 && creativesPending > 0)
  ) {
    return {
      badge: 'pending',
      label:
        creativesTotal > 0
          ? `腾讯审核中（${creativesPending}/${creativesTotal} 条待审）`
          : '腾讯官方审核中',
    };
  }
  if (
    (sys.includes('ACTIVE') && !sys.includes('INACTIVE')) ||
    sys.includes('NORMAL') ||
    sys.includes('DELIVERING') ||
    sys.includes('USING') ||
    creativesApproved > 0
  ) {
    const suffix =
      creativesTotal > 0
        ? creativesPending > 0
          ? `（${creativesApproved}过审/${creativesPending}待审）`
          : creativesRejected > 0
            ? `（${creativesApproved}过审/${creativesRejected}拒审）`
            : `（${creativesApproved}/${creativesTotal}过审）`
        : '';
    return { badge: 'approved', label: `过审投放中${suffix}` };
  }
  return { badge: 'unknown', label: sys || '状态同步中' };
}

/**
 * 将巨量引擎升级版 OpenAPI v3.0 广告（promotion）的 status / status_first / status_second / opt_status
 * 归类为与腾讯广告统一的可读交付与审核徽章，供 GameOS Web 与移动管理端一致展示。
 */
export function classifyOceanPromotionStatus(params: {
  optStatus?: string;
  statusFirst?: string;
  statusSecond?: string[] | string;
  status?: string;
}): { badge: UaRemoteReviewBadge; label: string } {
  const opt = String(params.optStatus || '').toUpperCase();
  const first = String(params.statusFirst || '').toUpperCase();
  const raw = String(params.status || '').toUpperCase();
  const rawSeconds = Array.isArray(params.statusSecond)
    ? params.statusSecond
    : params.statusSecond
      ? [params.statusSecond]
      : [];
  const seconds = rawSeconds.map((s) => String(s || '').toUpperCase());
  const all = [first, raw, ...seconds].join(' ');

  if (opt === 'DISABLE' || all.includes('DISABLE') || all.includes('FROZEN') || all.includes('DELETE')) {
    return { badge: 'paused', label: '远端已暂停' };
  }
  if (all.includes('AUDIT_DENY') || all.includes('REJECT') || all.includes('DISAPPROV')) {
    return { badge: 'rejected', label: '巨量审核拒审' };
  }
  if (all.includes('AUDIT') || all.includes('PENDING') || all.includes('REVIEW')) {
    return { badge: 'pending', label: '巨量官方审核中' };
  }
  if (all.includes('TIME_DONE') || all.includes('TIME_NO_REACH') || all.includes('BUDGET_EXCEED')) {
    return { badge: 'ended', label: '非投放时段/已达预算' };
  }
  if (all.includes('DELIVERY_OK') || all.includes('ENABLE') || first === 'PROMOTION_STATUS_ENABLE') {
    return { badge: 'approved', label: '过审投放中' };
  }
  return { badge: 'unknown', label: raw || first || '状态同步中' };
}

function r2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function r4(n: number): number {
  return Math.round((Number(n) || 0) * 10_000) / 10_000;
}

function hostPlatOfUa(platform: UaPlatform | string): 'wechat' | 'douyin' {
  return platform === 'ocean_engine' ? 'douyin' : 'wechat';
}

interface RawDailyBucket {
  date: string;
  cash_spend_cny: number;
  incentive_spend_cny: number;
  impressions: number;
  clicks: number;
  platform_conversions: number;
  attributed_new_users: number;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
}

function makeEmptyDailyMap(dates: string[]): Map<string, RawDailyBucket> {
  const m = new Map<string, RawDailyBucket>();
  for (const date of dates) {
    m.set(date, {
      date,
      cash_spend_cny: 0,
      incentive_spend_cny: 0,
      impressions: 0,
      clicks: 0,
      platform_conversions: 0,
      attributed_new_users: 0,
      d1_revenue_cny: 0,
      d7_revenue_cny: 0,
    });
  }
  return m;
}

function finalizeDailySeries(dates: string[], map: Map<string, RawDailyBucket>): UaDailySeriesPoint[] {
  return dates.map((date) => {
    const b = map.get(date)!;
    const cash = r2(b.cash_spend_cny);
    const inc = r2(b.incentive_spend_cny);
    const spend = r2(cash + inc);
    const imp = Math.max(0, Math.round(b.impressions));
    const clk = Math.max(0, Math.round(b.clicks));
    const conv = Math.max(0, Math.round(b.platform_conversions));
    const newU = Math.max(0, Math.round(b.attributed_new_users));
    const d1Rev = r2(b.d1_revenue_cny);
    const d7Rev = r2(b.d7_revenue_cny);
    return {
      date,
      spend_cny: spend,
      cash_spend_cny: cash,
      incentive_spend_cny: inc,
      impressions: imp,
      clicks: clk,
      ctr: imp > 0 ? r4(clk / imp) : null,
      platform_conversions: conv,
      attributed_new_users: newU,
      cpi_cny: spend > 0 && newU > 0 ? r2(spend / newU) : null,
      d1_revenue_cny: d1Rev,
      d7_revenue_cny: d7Rev,
      d1_roas: spend > 0 && d1Rev > 0 ? r4(d1Rev / spend) : null,
      d7_roas: spend > 0 && d7Rev > 0 ? r4(d7Rev / spend) : null,
    };
  });
}

function addMetricToBucket(b: RawDailyBucket, m: UaDailyMetricRecord): void {
  const cash = Math.max(0, Number(m.cash_spend_cny || 0));
  const inc = Math.max(0, Number(m.incentive_spend_cny || 0));
  const total = Math.max(0, Number(m.spend_cny || 0));
  if (cash + inc > 0) {
    b.cash_spend_cny += cash;
    b.incentive_spend_cny += inc;
  } else if (total > 0) {
    b.cash_spend_cny += total;
  }
  b.impressions += Math.max(0, Math.round(Number(m.impressions || 0)));
  b.clicks += Math.max(0, Math.round(Number(m.clicks || 0)));
  b.platform_conversions += Math.max(0, Math.round(Number(m.platform_conversions || 0)));
  b.attributed_new_users += Math.max(0, Math.round(Number(m.attributed_new_users || 0)));
  b.d1_revenue_cny += Math.max(0, Number(m.d1_revenue_cny || 0));
  b.d7_revenue_cny += Math.max(0, Number(m.d7_revenue_cny || 0));
}

/**
 * 构建「多游戏并行 × 微信/抖音双端」完整日级投放时序，并用今日 live_pulse 实时校准当天最新点位，
 * 确保总盘趋势、分平台趋势与多游戏对比趋势口径完全一致。
 */
export function buildUaMultiGameDailySeries(params: {
  dates: string[];
  metrics: UaDailyMetricRecord[];
  campaigns?: Array<{ game_key: string; platform: UaPlatform; status: string }>;
  livePulse?: UaLivePulseSnapshot;
  resolveGameName: (gameKey: string) => string;
}): {
  daily_series: UaDailySeriesPoint[];
  daily_by_platform: { wechat: UaDailySeriesPoint[]; douyin: UaDailySeriesPoint[] };
  daily_by_game: UaDailyGameSeries[];
} {
  const dates = params.dates;
  const gameBuckets = new Map<string, { wechat: Map<string, RawDailyBucket>; douyin: Map<string, RawDailyBucket> }>();
  const ensureGame = (gameKey: string) => {
    let g = gameBuckets.get(gameKey);
    if (!g) {
      g = { wechat: makeEmptyDailyMap(dates), douyin: makeEmptyDailyMap(dates) };
      gameBuckets.set(gameKey, g);
    }
    return g;
  };

  for (const c of params.campaigns || []) {
    if (c.status === 'killed') continue;
    if (c.game_key) ensureGame(c.game_key);
  }
  for (const g of params.livePulse?.by_game || []) {
    if (g.game_key) ensureGame(g.game_key);
  }
  for (const m of params.metrics || []) {
    const g = ensureGame(m.game_key);
    const plat = hostPlatOfUa(m.platform);
    const slot = g[plat].get(m.metric_date);
    if (slot) addMetricToBucket(slot, m);
  }

  // 当天点位使用 live_pulse 实时校准（当腾讯/巨量实时分时已产生新消耗而日报尚未落地时避免今日柱子滞后）
  const liveDate = params.livePulse?.date_key || '';
  if (liveDate && dates.includes(liveDate)) {
    for (const gp of params.livePulse?.by_game || []) {
      const g = ensureGame(gp.game_key);
      for (const plat of ['wechat', 'douyin'] as const) {
        const slot = g[plat].get(liveDate);
        const liveSlot = gp[plat];
        if (!slot || !liveSlot) continue;
        const dbSpend = r2(slot.cash_spend_cny + slot.incentive_spend_cny);
        const liveSpend = r2(Math.max(0, Number(liveSlot.today_spend_cny || 0)));
        if (liveSpend > dbSpend) {
          const delta = r2(liveSpend - dbSpend);
          if (slot.incentive_spend_cny > 0 && slot.cash_spend_cny === 0) {
            slot.incentive_spend_cny = r2(slot.incentive_spend_cny + delta);
          } else {
            slot.cash_spend_cny = r2(slot.cash_spend_cny + delta);
          }
        }
        slot.impressions = Math.max(slot.impressions, Math.round(Number(liveSlot.today_impressions || 0)));
        slot.clicks = Math.max(slot.clicks, Math.round(Number(liveSlot.today_clicks || 0)));
        slot.attributed_new_users = Math.max(
          slot.attributed_new_users,
          Math.round(Number(liveSlot.today_new_users || 0)),
        );
        const liveHourlyConv = (liveSlot.hourly_series || []).reduce(
          (sum, h) => sum + Math.max(0, Math.round(Number(h.conversions || 0))),
          0,
        );
        slot.platform_conversions = Math.max(slot.platform_conversions, liveHourlyConv);
      }
    }
  }

  const totalMap = makeEmptyDailyMap(dates);
  const wxTotalMap = makeEmptyDailyMap(dates);
  const dyTotalMap = makeEmptyDailyMap(dates);
  const dailyByGame: UaDailyGameSeries[] = [];

  for (const [gameKey, pair] of gameBuckets.entries()) {
    const gTotalMap = makeEmptyDailyMap(dates);
    for (const date of dates) {
      const w = pair.wechat.get(date)!;
      const d = pair.douyin.get(date)!;
      const gt = gTotalMap.get(date)!;
      const tt = totalMap.get(date)!;
      const wxt = wxTotalMap.get(date)!;
      const dyt = dyTotalMap.get(date)!;

      for (const [src, dstList] of [
        [w, [gt, tt, wxt]],
        [d, [gt, tt, dyt]],
      ] as const) {
        for (const dst of dstList) {
          dst.cash_spend_cny += src.cash_spend_cny;
          dst.incentive_spend_cny += src.incentive_spend_cny;
          dst.impressions += src.impressions;
          dst.clicks += src.clicks;
          dst.platform_conversions += src.platform_conversions;
          dst.attributed_new_users += src.attributed_new_users;
          dst.d1_revenue_cny += src.d1_revenue_cny;
          dst.d7_revenue_cny += src.d7_revenue_cny;
        }
      }
    }

    const gSeries = finalizeDailySeries(dates, gTotalMap);
    const wxSeries = finalizeDailySeries(dates, pair.wechat);
    const dySeries = finalizeDailySeries(dates, pair.douyin);

    const totalSpend = r2(gSeries.reduce((s, x) => s + x.spend_cny, 0));
    const totalNew = gSeries.reduce((s, x) => s + x.attributed_new_users, 0);
    const totalImp = gSeries.reduce((s, x) => s + x.impressions, 0);
    const totalClk = gSeries.reduce((s, x) => s + x.clicks, 0);
    const totalD1Rev = r2(gSeries.reduce((s, x) => s + x.d1_revenue_cny, 0));
    const totalD7Rev = r2(gSeries.reduce((s, x) => s + x.d7_revenue_cny, 0));

    dailyByGame.push({
      game_key: gameKey,
      display_name: params.resolveGameName(gameKey),
      total_spend_cny: totalSpend,
      total_new_users: totalNew,
      total_impressions: totalImp,
      total_clicks: totalClk,
      avg_cpi_cny: totalSpend > 0 && totalNew > 0 ? r2(totalSpend / totalNew) : null,
      d1_roas: totalSpend > 0 && totalD1Rev > 0 ? r4(totalD1Rev / totalSpend) : null,
      d7_roas: totalSpend > 0 && totalD7Rev > 0 ? r4(totalD7Rev / totalSpend) : null,
      series: gSeries,
      by_platform: {
        wechat: wxSeries,
        douyin: dySeries,
      },
    });
  }

  dailyByGame.sort(
    (a, b) =>
      b.total_spend_cny - a.total_spend_cny ||
      b.total_new_users - a.total_new_users ||
      b.total_impressions - a.total_impressions,
  );

  return {
    daily_series: finalizeDailySeries(dates, totalMap),
    daily_by_platform: {
      wechat: finalizeDailySeries(dates, wxTotalMap),
      douyin: finalizeDailySeries(dates, dyTotalMap),
    },
    daily_by_game: dailyByGame,
  };
}

export interface UaBidSummaryResult {
  bid_cny: number | null;
  goal_label: string;
  unit_label: string;
  deep_goal_label: string;
  summary: string;
  is_dual_bid: boolean;
}

/**
 * 将腾讯广告 v3.0 / 巨量引擎 v3.0 优化目标或本地 bid_strategy 映射为可读中文短标签。
 */
export function mapUaOptimizationGoalLabel(rawGoal?: string | null): { label: string; unit: string } {
  const g = String(rawGoal || '').trim().toUpperCase();
  if (!g) return { label: '', unit: '次' };
  if (g.includes('AD_INCOME') || g.includes('AD_VIEW') || g.includes('MONETIZATION')) {
    return { label: '广告变现', unit: '次' };
  }
  if (g.includes('REGISTER')) return { label: '小游戏注册', unit: '人' };
  if (g.includes('ACTIVATE')) return { label: '激活', unit: '人' };
  if (g.includes('RETENTION')) return { label: '次留', unit: '人' };
  if (g.includes('PURCHASE') || g.includes('PAY')) return { label: '付费', unit: '次' };
  if (g === 'IAA_D1_ROI') return { label: '首日ROI双出价', unit: '人' };
  if (g === 'IAA_D7_ROI') return { label: '7日ROI双出价', unit: '人' };
  if (g.includes('CLICK')) return { label: '点击', unit: '次' };
  return { label: g.replace(/^OPTIMIZATIONGOAL_/, '').slice(0, 24), unit: '次' };
}

function mapDeepGoalLabel(rawDeepGoal?: string | null, expectedRoi?: number | null): string {
  const g = String(rawDeepGoal || '').trim().toUpperCase();
  const hasRoi = expectedRoi !== null && expectedRoi !== undefined && Number.isFinite(expectedRoi) && expectedRoi > 0;
  const roiPct = hasRoi ? `${Number((expectedRoi! * 100).toFixed(1)).toString()}%` : '';
  if (g.includes('7DAY') && g.includes('ROAS')) return hasRoi ? `7日ROI ${roiPct}` : '7日ROI';
  if (g.includes('1DAY') && g.includes('ROAS')) return hasRoi ? `首日ROI ${roiPct}` : '首日ROI';
  if (g.includes('ROAS') || g.includes('ROI')) return hasRoi ? `ROI ${roiPct}` : 'ROI';
  if (hasRoi) return `ROI ${roiPct}`;
  if (g.includes('AD_INCOME') || g.includes('MONETIZATION')) return '广告变现';
  if (g.includes('RETENTION')) return '次留';
  if (g.includes('PURCHASE') || g.includes('PAY')) return '付费';
  return '';
}

/**
 * 统一格式化实盘出价摘要，供后端 remote_delivery / live_pulse 及前端全页面直接展示。
 */
export function formatUaBidSummary(params: {
  bidAmountFen?: number | null;
  optimizationGoal?: string | null;
  deepConversionGoal?: string | null;
  expectedRoi?: number | null;
  deepBidAmountFen?: number | null;
  fallbackBidStrategy?: string | null;
}): UaBidSummaryResult {
  const hasBid =
    params.bidAmountFen !== null &&
    params.bidAmountFen !== undefined &&
    Number.isFinite(Number(params.bidAmountFen)) &&
    Number(params.bidAmountFen) > 0;
  const bidCny = hasBid ? r2(Number(params.bidAmountFen) / 100) : null;
  const goalInfo = mapUaOptimizationGoalLabel(params.optimizationGoal || params.fallbackBidStrategy);
  const deepRoi =
    params.expectedRoi !== null && params.expectedRoi !== undefined && Number.isFinite(Number(params.expectedRoi)) && Number(params.expectedRoi) > 0
      ? Number(params.expectedRoi)
      : null;
  const deepBidCny =
    params.deepBidAmountFen !== null &&
    params.deepBidAmountFen !== undefined &&
    Number.isFinite(Number(params.deepBidAmountFen)) &&
    Number(params.deepBidAmountFen) > 0
      ? r2(Number(params.deepBidAmountFen) / 100)
      : null;

  let deepLabel = mapDeepGoalLabel(params.deepConversionGoal, deepRoi);
  if (!deepLabel && deepBidCny !== null) {
    deepLabel = `深度 ¥${deepBidCny.toFixed(2)}`;
  } else if (deepLabel && deepBidCny !== null && !deepRoi) {
    deepLabel = `${deepLabel} ¥${deepBidCny.toFixed(2)}`;
  }

  const isDualBid = Boolean(deepLabel);
  if (bidCny === null) {
    return {
      bid_cny: null,
      goal_label: goalInfo.label,
      unit_label: goalInfo.unit,
      deep_goal_label: deepLabel,
      summary: deepLabel ? `${goalInfo.label ? `${goalInfo.label} · ` : ''}${deepLabel}` : '',
      is_dual_bid: isDualBid,
    };
  }

  const priceStr = `¥${bidCny.toFixed(2)}`;
  if (isDualBid) {
    const shortGoal = goalInfo.label === '小游戏注册' ? '注册' : goalInfo.label;
    return {
      bid_cny: bidCny,
      goal_label: goalInfo.label,
      unit_label: goalInfo.unit,
      deep_goal_label: deepLabel,
      summary: `双出价：${shortGoal ? `${shortGoal} ` : ''}${priceStr} + ${deepLabel}`,
      is_dual_bid: true,
    };
  }

  return {
    bid_cny: bidCny,
    goal_label: goalInfo.label,
    unit_label: goalInfo.unit,
    deep_goal_label: '',
    summary: goalInfo.label ? `${goalInfo.label} ${priceStr}/${goalInfo.unit}` : `${priceStr}/${goalInfo.unit}`,
    is_dual_bid: false,
  };
}
