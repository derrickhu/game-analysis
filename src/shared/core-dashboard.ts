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

export interface CoreDashboardMonetization {
  revenue_cny: number;
  prev_revenue_cny: number | null;
  revenue_source: 'settled' | 'mixed' | 'real_ecpm_estimated' | 'config_ecpm_estimated';
  iap_revenue_cny: number;
  paying_users: number;
  pay_rate: number | null;
  arppu_cny: number | null;
  arpdau_cny: number;
  prev_arpdau_cny: number | null;
  arpu_cny: number;
  ecpm_cny: number;
  prev_ecpm_cny: number | null;
  ecpm_source: 'publisher_settled' | 'recent_real_ecpm' | 'config_ecpm';
  ad_uau: number;
  ad_penetration_rate: number;
  prev_ad_penetration_rate: number | null;
  ad_show_cnt: number;
  ad_request_cnt: number;
  ad_complete_cnt: number;
  imps_per_dau: number;
  prev_imps_per_dau: number | null;
  imps_per_ad_user: number;
  client_fill_rate: number;
  prev_client_fill_rate: number | null;
  publisher_exposure_rate: number | null;
  publisher_req_succ_cnt: number;
  publisher_exposure_cnt: number;
  completion_rate: number;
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
  net_margin_cny: number;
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
  revenue_cny: number;
  revenue_source: 'settled' | 'estimated';
  arpdau_cny: number | null;
  ecpm_cny: number | null;
  cpi_cny: number | null;
  ad_show_cnt: number;
  ad_penetration_rate: number | null;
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
  code?: string;
  error?: string;
}
