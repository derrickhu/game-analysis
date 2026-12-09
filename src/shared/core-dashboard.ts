/**
 * 业务分析「核心大盘」统一契约（发行 + 运营行业标准核心指标）。
 *
 * 供前端 DashboardPage 及外部 AI Agent 共享，覆盖五大行业核心支柱：
 * 1. Scale & Stickiness（规模与粘性）：DAU / DNU / WAU / MAU / DAU÷MAU / 人均时长 / 人均启动 / CCU·PCU
 * 2. Retention & Viral（留存与传播）：D1 / D3 / D7 / D14 / D30 队列留存 + 分享渗透率
 * 3. Monetization（商业化变现）：总收入 / ARPDAU / ARPU / 真实 eCPM / 广告渗透 / 人均展示 / 曝光率 / 完播率 / IAP
 * 4. Publishing & UA（发行获客与回收）：消耗 / 综合 CPI / 买量 CPI / 盈亏平衡 CPI / CTR·CPC / 流量结构 / D0·D3·D7·D30 LTV & ROAS
 * 5. Daily Cohort Ledger（每日经营与队列总表）：近 14 / 30 天 + 今日实时
 */

export interface CoreDashboardScale {
  dau: number;
  prev_dau: number | null;
  new_users: number;
  prev_new_users: number | null;
  returning_users: number;
  new_user_ratio: number | null;
  wau: number;
  mau: number;
  avg_dau_7d: number;
  stickiness_dau_mau: number | null;
  stickiness_dau_wau: number | null;
  active_users_1h: number;
  prev_active_users_1h: number | null;
  online_current: number;
  online_peak: number;
  online_peak_label: string;
  minutes_per_user: number;
  prev_minutes_per_user: number | null;
  median_session_minutes: number;
  sessions_per_dau: number | null;
  prev_sessions_per_dau: number | null;
}

export interface CoreDashboardRetention {
  cohort_from_date: string;
  cohort_to_date: string;
  d1_weighted: number | null;
  d1_cohort_size: number;
  d1_latest: number | null;
  prev_d1_latest: number | null;
  d1_latest_cohort_date: string;
  d1_latest_anchor_date: string;
  d1_latest_cohort: number;
  d1_latest_returned: number;
  d3_weighted: number | null;
  d3_cohort_size: number;
  d7_weighted: number | null;
  d7_cohort_size: number;
  d14_weighted: number | null;
  d14_cohort_size: number;
  d30_weighted: number | null;
  d30_cohort_size: number;
  share_count: number;
  share_users: number;
  share_penetration_rate: number;
  share_per_user: number;
}

export interface CoreDashboardAdDepthBin {
  key: 'zero' | '1' | '2_3' | '4_9' | '10_plus';
  label: string;
  users: number;
  share: number;
  tone: 'muted' | 'blue' | 'teal' | 'amber' | 'purple';
}

export interface CoreDashboardTechHealth {
  boot_p50_ms: number | null;
  boot_p90_ms: number | null;
  boot_stage: string;
  error_users: number;
  error_cnt: number;
  error_rate: number | null;
  sdk_dropped_cnt: number;
  openid_coverage_rate: number | null;
  latest_app_version: string;
  sample_days: number;
}

export interface CoreDashboardAnomalyItem {
  anomaly_key: string;
  severity: 'P0' | 'P1' | 'P2';
  category: string;
  title: string;
  detail: string;
}

export interface CoreDashboardDataHealth {
  status: 'healthy' | 'warning' | 'critical';
  dau_source: 'user_daily_stitched' | 'realtime_stitched' | 'hybrid_stitched';
  revenue_truth: 'settled' | 'partial_settled' | 'pending_t1' | 'iap_only' | 'unsupported';
  gm_excluded: boolean;
  identity_stitched: boolean;
  p0_count: number;
  p1_count: number;
  p2_count: number;
  anomalies: CoreDashboardAnomalyItem[];
  tech: CoreDashboardTechHealth;
}

export interface CoreDashboardMonetization {
  /** 窗口内官方已结算收入（流量主 T+1 真实收入 + 真实 IAP）；未出账或无官方账单渠道且无 IAP 时为 null，绝不拿估算假钱充数 */
  revenue_cny: number | null;
  prev_revenue_cny: number | null;
  /**
   * - settled：窗口内所有自然日均已出账（官方真值）
   * - partial_settled：多日窗口包含已出账日与未出账日（如近 7 天含今天），revenue_cny 仅汇总已出账真值
   * - iap_only：广告尚未出账或渠道无官方账单，但窗口内存在真实 IAP 内购收入
   * - pending：微信/抖音流量主 T+1 尚未出账（如今天或凌晨尚未出账的昨天），且无 IAP
   * - unsupported：TapTap/华为/快手等暂无官方流量主账单接口，且无 IAP
   */
  revenue_source: 'settled' | 'partial_settled' | 'iap_only' | 'pending' | 'unsupported';
  /** 官方流量主最新已出账自然日水位（YYYY-MM-DD，严格 < 今天）；无官方接口渠道为 null */
  settled_through_date: string | null;
  /** 窗口内已出账自然日数 */
  settled_days: number;
  /** 窗口内未出账自然日数 */
  unsettled_days: number;
  /** 本游戏最近一个有真实结算收入的自然日（供今日未出账时副标题参考） */
  latest_settled_date: string | null;
  /** 本游戏最近一个已出账日的真实结算收入（元） */
  latest_settled_revenue_cny: number | null;
  /** 近 14 个已结算自然日加权真实 eCPM（元/千曝，仅作副标题参考，不冒充当日真实 eCPM） */
  recent_real_ecpm_cny: number | null;
  iap_revenue_cny: number;
  paying_users: number;
  pay_rate: number | null;
  arppu_cny: number | null;
  /** 仅按已结算自然日真值计算（已结收入 ÷ 已结活跃人日）；未出账日为 null */
  arpdau_cny: number | null;
  prev_arpdau_cny: number | null;
  arpu_cny: number | null;
  /** 仅当窗口内存在流量主结算真实曝光时返回真值 eCPM；未出账或 0 曝光返回 null */
  ecpm_cny: number | null;
  prev_ecpm_cny: number | null;
  ecpm_source: 'publisher_settled' | 'pending' | 'no_impressions' | 'unsupported';
  /** 窗口内有 ad_show 的全部去重用户数（含跨日未触发 session_start 用户） */
  ad_uau: number;
  /** 当期 DAU 活跃用户中实际看过 ≥1 次广告的人数（严格 ≤ dau，与 ad_penetration_rate 分子完全一致） */
  ad_users_in_dau: number;
  /** 当期活跃但未看过任何广告的人数（dau - ad_users_in_dau） */
  zero_ad_users: number;
  prev_ad_users_in_dau: number | null;
  /** 广告渗透率（%）：ad_users_in_dau ÷ dau × 100，精准可验算 */
  ad_penetration_rate: number;
  prev_ad_penetration_rate: number | null;
  /** 广告观看深度分布（0次零广 / 1次 / 2-3次 / 4-9次 / 10+次），各档人数之和严格等于 dau */
  ad_depth_bins: CoreDashboardAdDepthBin[];
  ad_show_cnt: number;
  ad_request_cnt: number;
  ad_complete_cnt: number;
  imps_per_dau: number;
  prev_imps_per_dau: number | null;
  imps_per_ad_user: number;
  /** 客户端请求→展示填充率（%）；若客户端未埋 ad_request 则返回 null，绝不误显 0% */
  client_fill_rate: number | null;
  prev_client_fill_rate: number | null;
  publisher_exposure_rate: number | null;
  publisher_exposure_scope: 'window' | 'trailing_7d' | 'none';
  publisher_req_succ_cnt: number;
  publisher_exposure_cnt: number;
  /** 广告完播率（%）；无展示时返回 null */
  completion_rate: number | null;
  prev_completion_rate: number | null;
}

export interface CoreDashboardPublishing {
  spend_cny: number;
  paid_spend_cny: number;
  other_channel_cost_cny: number;
  prev_spend_cny: number | null;
  spend_source: 'tencent_ads_live' | 'recorded' | 'unavailable';
  blended_cpi_cny: number | null;
  prev_blended_cpi_cny: number | null;
  paid_cpi_cny: number | null;
  paid_attributed_new_users: number;
  break_even_cpi_cny: number | null;
  /** 净毛利 = 已出账真实收入 - 对应已出账日投放消耗；收入未出账时为 null */
  net_margin_cny: number | null;
  prev_net_margin_cny: number | null;
  d0_roas: number | null;
  prev_d0_roas: number | null;
  d3_roas: number | null;
  d7_roas: number | null;
  d30_projected_roas: number | null;
  wechat_incentive_multiplier: number;
  ltv_d0: number | null;
  ltv_d1: number | null;
  ltv_d3: number | null;
  ltv_d7: number | null;
  ltv_d14: number | null;
  ltv_d30: number | null;
  ltv_d30_projected: number | null;
  ltv_projection_method: string;
  ad_impressions: number;
  ad_clicks: number;
  ua_ctr: number | null;
  ua_cpc_cny: number | null;
  ua_cpm_cny: number | null;
  click_to_new_rate: number | null;
}

export interface CoreDashboardDailyRow {
  date_key: string;
  is_today: boolean;
  dau: number;
  new_users: number;
  returning_users: number;
  spend_cny: number;
  /** 官方已出账真实收入（流量主 T+1 + 真实 IAP）；未出账或无官方账单且无 IAP 时为 null */
  revenue_cny: number | null;
  revenue_source: 'settled' | 'iap_only' | 'pending' | 'unsupported';
  arpdau_cny: number | null;
  ecpm_cny: number | null;
  cpi_cny: number | null;
  ad_show_cnt: number;
  ad_users: number;
  zero_ad_users: number;
  ad_penetration_rate: number | null;
  imps_per_dau: number;
  imps_per_ad_user: number;
  publisher_exposure_rate: number | null;
  d1_retention: number | null;
  d1_ready: boolean;
  d1_live: boolean;
  d3_retention: number | null;
  d3_ready: boolean;
  d3_live: boolean;
  d7_retention: number | null;
  d7_ready: boolean;
  d7_live: boolean;
  d14_retention: number | null;
  d14_ready: boolean;
  d0_ltv_cny: number | null;
  d3_ltv_cny: number | null;
  d7_ltv_cny: number | null;
  d30_projected_ltv_cny: number | null;
  d0_roas: number | null;
  d3_roas: number | null;
  d7_roas: number | null;
  d30_projected_roas: number | null;
}

export interface CoreDashboardTrafficMixItem {
  channel_group: string;
  label: string;
  color: string;
  users: number;
  share: number;
}

export interface CoreDashboardOnlinePoint {
  ts: number;
  label: string;
  online: number;
  prev_online: number | null;
}

export interface CoreDashboardResponse {
  ok: boolean;
  query?: {
    game_key: string;
    platform: string;
    from: string;
    to: string;
    from_date: string;
    to_date: string;
    window_days: number;
    compare_label: string;
    trend_days: number;
  };
  computed_at?: number;
  scale?: CoreDashboardScale;
  retention?: CoreDashboardRetention;
  monetization?: CoreDashboardMonetization;
  publishing?: CoreDashboardPublishing;
  daily_rows?: CoreDashboardDailyRow[];
  traffic_mix?: {
    source: 'user_attribution' | 'unattributed';
    total_users: number;
    from_date: string;
    to_date: string;
    items: CoreDashboardTrafficMixItem[];
  };
  online_curve?: {
    bucket_minutes: number;
    live: boolean;
    current: number;
    peak: number;
    peak_label: string;
    points: CoreDashboardOnlinePoint[];
  };
  data_health?: CoreDashboardDataHealth;
  code?: string;
  error?: string;
}
