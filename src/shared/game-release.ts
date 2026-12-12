/**
 * 统一小游戏版本管理（体验服 → 验收 → 提审 → 发外网 / 灰度 / 回滚 / 运行时闸门）共享协议与类型。
 */

export type ReleaseStage =
  | 'trial_uploaded'
  | 'trial_verified'
  | 'audit_submitted'
  | 'audit_approved'
  | 'gray_releasing'
  | 'released'
  | 'rejected'
  | 'rolled_back';

export type ReleaseQaStatus = 'pending' | 'approved' | 'rejected';

export type ReleaseAuthMode = 'third_party' | 'direct_appsecret' | 'unconfigured';

export type ReleasePlatform = 'wechat' | 'douyin';

export function normalizeReleasePlatform(raw?: string | null): ReleasePlatform {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'douyin' || s === 'dy' || s === 'tt' || s === 'bytedance') return 'douyin';
  return 'wechat';
}

export type ReleaseActionSource = 'web' | 'miniprogram' | 'cli' | 'runner' | 'wechat_callback' | 'douyin_callback' | 'system';

export type ReleaseAutomationAction =
  | 'submit_audit'
  | 'undo_audit'
  | 'publish_full'
  | 'publish_gray'
  | 'rollback'
  | 'sync_status'
  | 'sync_feedback';

export type ReleaseAutomationJobStatus =
  | 'pending'
  | 'running'
  | 'awaiting_scan'
  | 'needs_review'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface ReleaseRunnerHostInfo {
  runner_id: string;
  hostname: string;
  platforms: ReleasePlatform[];
  busy_job_id: number | null;
  version: string;
  last_heartbeat_at: number;
  online: boolean;
}

export interface ReleaseRunnerStatusSummary {
  online: boolean;
  runner_count: number;
  wechat_online: boolean;
  douyin_online: boolean;
  active_jobs_count: number;
  runners: ReleaseRunnerHostInfo[];
}

export interface WechatMpDraftItem {
  version: string;
  desc?: string;
  uploader?: string;
  submit_time?: string;
}

export interface ReleaseAutomationLiveSnapshot {
  error?: string;
  gray_version?: string;
  gray_percent?: number;
  audit_empty?: boolean;
  online_version?: string;
  audit_status_label?: string;
  audit_version?: string;
  audit_reject_reason?: string;
  exp_version?: string;
  draft_versions?: WechatMpDraftItem[];
  session_alive?: boolean;
  account_name?: string;
  sync_source?: 'mp_session' | 'wx_helper';
}

export interface WechatMpSessionSnapshot {
  helper_checked_at?: number | null;
  helper_error?: string;
  helper_runner_id?: string;
  game_key: string;
  runner_id: string;
  session_alive: boolean;
  account_name: string;
  online_version: string;
  audit_version: string;
  audit_status_label: string;
  audit_reject_reason: string;
  exp_version: string;
  draft_versions: WechatMpDraftItem[];
  last_synced_at: number;
  last_alive_at: number | null;
  last_error: string;
}

export interface WechatCapability {
  state: 'available' | 'verify' | 'confirm' | 'offline' | 'unsupported';
  checked_at: number | null;
  label: string;
  reason: string;
}
export type WechatCapabilities = Record<'draft' | 'submit' | 'audit' | 'publish', WechatCapability>;

export interface ReleaseAutomationJobRecord {
  id: number;
  release_id: number | null;
  game_key: string;
  display_name: string;
  platform: ReleasePlatform;
  app_id: string;
  version: string;
  description: string;
  test_channel: string;
  action: ReleaseAutomationAction;
  options: {
    build_id?: string;
    auto_publish?: boolean;
    gray_percent?: number;
    target_version?: string;
    reason?: string;
    sync_all_games?: boolean;
    force_mp_login?: boolean;
  };
  status: ReleaseAutomationJobStatus;
  runner_id: string;
  step_text: string;
  scan_hint: string;
  qr_image_data_url: string;
  result_screenshot_data_url: string;
  live_snapshot: ReleaseAutomationLiveSnapshot | null;
  error_message: string;
  actor: string;
  source: ReleaseActionSource;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

export function getReleaseStageLabel(stage: ReleaseStage, platform: ReleasePlatform = 'wechat'): string {
  if (stage === 'audit_submitted') {
    return platform === 'douyin' ? '抖音审核中' : '微信审核中';
  }
  return RELEASE_STAGE_META[stage]?.label || stage;
}

export interface ReleaseStageMeta {
  key: ReleaseStage;
  label: string;
  shortLabel: string;
  color: string;
  order: number;
}

export const RELEASE_STAGE_META: Record<ReleaseStage, ReleaseStageMeta> = {
  trial_uploaded: { key: 'trial_uploaded', label: '体验版待验收', shortLabel: '待验收', color: 'gold', order: 1 },
  trial_verified: { key: 'trial_verified', label: '体验已验收', shortLabel: '已验收', color: 'cyan', order: 2 },
  audit_submitted: { key: 'audit_submitted', label: '微信审核中', shortLabel: '审核中', color: 'processing', order: 3 },
  audit_approved: { key: 'audit_approved', label: '过审待发外网', shortLabel: '待发外网', color: 'blue', order: 4 },
  gray_releasing: { key: 'gray_releasing', label: '外网灰度中', shortLabel: '灰度中', color: 'purple', order: 5 },
  released: { key: 'released', label: '已发外网全量', shortLabel: '已发外网', color: 'green', order: 6 },
  rejected: { key: 'rejected', label: '已打回修复', shortLabel: '已打回', color: 'red', order: 0 },
  rolled_back: { key: 'rolled_back', label: '已回滚下线', shortLabel: '已回滚', color: 'default', order: 0 },
};

export interface GameReleaseRecord {
  build_id?: string;
  wx_build_conflict?: boolean;
  id: number;
  game_key: string;
  platform: string;
  version: string;
  description: string;
  stage: ReleaseStage;
  qa_status: ReleaseQaStatus;
  qa_reviewer: string;
  qa_notes: string;
  qa_checked_at: number | null;
  package_size_kb: number;
  cdn_data_url: string;
  git_commit: string;
  uploaded_by: string;
  wx_audit_id: string;
  wx_audit_status: string;
  wx_audit_reason: string;
  wx_app_version: number | null;
  wx_baseline_app_version?: number | null;
  gray_percent: number;
  qr_data_url?: string;
  qr_short_url?: string;
  qr_expire_at?: number | null;
  test_channel?: string;
  released_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface GameReleaseLogRecord {
  id: number;
  game_key: string;
  release_id: number | null;
  version: string;
  action: string;
  actor: string;
  source: ReleaseActionSource;
  result: 'ok' | 'guided' | 'failed';
  detail: string;
  created_at: number;
}

export interface GameReleaseControlRecord {
  game_key: string;
  min_version: string;
  latest_version: string;
  force_update: boolean;
  maintenance_mode: boolean;
  notice: string;
  channel: string;
  trial_approved_version: string;
  gray_percent: number;
  feature_flags: Record<string, boolean | number | string>;
  updated_by: string;
  updated_at: number;
}

export interface WechatHistoryVersionItem {
  app_version: number;
  user_version: string;
  user_desc: string;
  commit_time: number;
}

export interface WechatGrayPlanInfo {
  status: number;
  gray_percentage: number;
  support_debuger_first: boolean;
  support_experiencer_first: boolean;
}

export interface WechatAuditStatusInfo {
  audit_id: string;
  /** 0=审核成功, 1=被拒绝, 2=审核中, 3=已撤回, 4=审核延后 */
  status: number;
  status_label: string;
  reason: string;
  audit_version?: string;
  submit_audit_time?: number;
}

export interface WechatLiveVersionSnapshot {
  configured: boolean;
  app_id: string;
  third_party_authorized: boolean;
  auth_mode: ReleaseAuthMode;
  /** 真实当前线上正式版（仅由第三方平台 getversioninfo.release_info 返回；未授权时为空，绝不拿可回滚历史上一版冒充） */
  online_version: string;
  online_desc: string;
  online_commit_time: number | null;
  /** 微信 get_history_version 返回的最近可回滚历史版（永远是线上当前版的上一版 N-1，非当前线上版） */
  last_rollback_version: string;
  last_rollback_desc: string;
  last_rollback_commit_time: number | null;
  /** 真实当前体验版（第三方平台 getversioninfo.exp_info；未授权时为空） */
  exp_version: string;
  exp_desc: string;
  exp_commit_time: number | null;
  history_versions: WechatHistoryVersionItem[];
  gray_plan: WechatGrayPlanInfo | null;
  experiencer_count: number | null;
  audit_status: WechatAuditStatusInfo | null;
  account_name: string;
  principal_name: string;
  synced_at: number;
  sync_error: string;
}

export interface OpenPlatformAuthorizedGameItem {
  authorizer_appid: string;
  game_key: string;
  display_name: string;
  nick_name: string;
  authorized_at: number;
  func_ids?: number[];
  has_release_scope_18?: boolean;
}

export interface OpenPlatformProbeCheck {
  key: string;
  label: string;
  ok: boolean;
  wx_errcode?: number;
  wx_errmsg?: string;
  detail?: string;
}

export interface OpenPlatformAuthorizerSelfTest {
  authorizer_appid: string;
  game_key: string;
  display_name: string;
  nick_name: string;
  principal_name: string;
  func_ids: number[];
  func_scopes: Array<{ id: number; name: string }>;
  has_release_scope_18: boolean;
  quota?: {
    rest: number;
    limit: number;
    speedup_rest: number;
    speedup_limit: number;
  } | null;
  api_checks: OpenPlatformProbeCheck[];
  all_release_apis_ok: boolean;
}

export interface OpenPlatformSelfTestResult {
  ok: boolean;
  tested_at: number;
  component_app_id: string;
  component_name: string;
  component_checks: OpenPlatformProbeCheck[];
  synced_authorizer_count: number;
  authorizers: OpenPlatformAuthorizerSelfTest[];
  summary: string;
}

export interface OpenPlatformStatusSummary {
  configured: boolean;
  component_app_id: string;
  has_secret?: boolean;
  token?: string;
  encoding_aes_key?: string;
  has_verify_ticket: boolean;
  ticket_updated_at: number | null;
  last_callback_at?: number | null;
  last_callback_info_type?: string;
  last_callback_error?: string;
  authorized_count: number;
  total_wechat_games: number;
  authorized_games?: OpenPlatformAuthorizedGameItem[];
  callback_url: string;
  event_url_template: string;
  auth_redirect_url: string;
}

export interface DouyinAuditStatusInfo {
  status: number;
  status_label: string;
  reason: string;
  host_names?: string[];
  audit_version?: string;
  submit_audit_time?: number;
}

export interface DouyinLiveVersionSnapshot {
  configured: boolean;
  app_id: string;
  third_party_authorized: boolean;
  auth_mode: ReleaseAuthMode;
  online_version: string;
  online_desc: string;
  online_commit_time: number | null;
  exp_version: string;
  exp_desc: string;
  exp_commit_time: number | null;
  exp_channel: string;
  exp_qr_data_url: string;
  exp_qr_short_url: string;
  exp_qr_expire_at: number | null;
  audit_status: DouyinAuditStatusInfo | null;
  account_name: string;
  console_url: string;
  synced_at: number;
  sync_error: string;
}

export interface DouyinOpenPlatformStatusSummary {
  configured: boolean;
  component_app_id: string;
  has_verify_ticket: boolean;
  ticket_updated_at: number | null;
  authorized_count: number;
  total_douyin_games: number;
  callback_url: string;
  event_url_template: string;
  auth_redirect_url: string;
}

export interface GameReleaseOverviewRow {
  wx_capabilities?: WechatCapabilities;
  game_key: string;
  display_name: string;
  wechat_app_id: string;
  douyin_app_id: string;
  workspace_dir: string;
  wechat_live: WechatLiveVersionSnapshot;
  douyin_live: DouyinLiveVersionSnapshot;
  /** 本机受托浏览器持久化微信 MP Cookie 会话实时状态（定时保活 + 自动抓取线上/审核/草稿三态） */
  wx_mp_session?: WechatMpSessionSnapshot | null;
  latest_release: GameReleaseRecord | null;
  latest_douyin_release: GameReleaseRecord | null;
  /** 微信当前在途审核/待发外网版本（audit_approved / gray_releasing / audit_submitted），不会被后续新上传的体验版覆盖隐藏 */
  active_audit_release?: GameReleaseRecord | null;
  /** 抖音当前在途审核/待发外网版本（audit_approved / gray_releasing / audit_submitted），不会被后续新上传的测试版覆盖隐藏 */
  active_douyin_audit_release?: GameReleaseRecord | null;
  control: GameReleaseControlRecord;
  pending_qa_count: number;
  ready_to_release_count: number;
  douyin_pending_qa_count: number;
  douyin_ready_to_release_count: number;
}

export interface GameReleaseDetailPayload {
  wx_capabilities?: WechatCapabilities;
  ok: true;
  platform: ReleasePlatform;
  game: {
    game_key: string;
    display_name: string;
    wechat_app_id: string;
    douyin_app_id: string;
    workspace_dir: string;
  };
  wechat_live: WechatLiveVersionSnapshot;
  douyin_live: DouyinLiveVersionSnapshot;
  wx_mp_session?: WechatMpSessionSnapshot | null;
  control: GameReleaseControlRecord;
  releases: GameReleaseRecord[];
  logs: GameReleaseLogRecord[];
  open_platform: OpenPlatformStatusSummary;
  douyin_open_platform: DouyinOpenPlatformStatusSummary;
  runner_status?: ReleaseRunnerStatusSummary;
  active_jobs?: ReleaseAutomationJobRecord[];
}

export interface ReleaseActionResult {
  ok: boolean;
  executed_via: 'third_party' | 'direct_appsecret' | 'runner_queued' | 'guided_only' | 'runtime_control';
  release?: GameReleaseRecord;
  control?: GameReleaseControlRecord;
  job?: ReleaseAutomationJobRecord;
  wx_errcode?: number;
  wx_errmsg?: string;
  message: string;
  guide_steps?: string[];
  copy_text?: string;
  mp_url?: string;
}

export type TesterRole = 'qa' | 'dev' | 'partner';
export type TesterScopeMode = 'all' | 'selected';
export type TesterBindingStatus = 'synced' | 'pending_auth' | 'failed' | 'unbound';

export interface GameTesterBindingRecord {
  game_key: string;
  display_name: string;
  status: TesterBindingStatus;
  userstr: string;
  wx_errcode: number | null;
  wx_errmsg: string;
  synced_at: number | null;
}

export interface GameTesterRecord {
  id: number;
  wechat_id: string;
  label: string;
  role: TesterRole;
  scope_mode: TesterScopeMode;
  target_games: string[];
  enabled: boolean;
  created_at: number;
  updated_at: number;
  bindings: GameTesterBindingRecord[];
  synced_count: number;
  pending_count: number;
  failed_count: number;
  target_count: number;
}

export interface GameTesterQuotaRow {
  game_key: string;
  display_name: string;
  wechat_app_id: string;
  third_party_authorized: boolean;
  experiencer_count: number | null;
}

export interface TestersOverviewResponse {
  ok: boolean;
  testers: GameTesterRecord[];
  game_quotas: GameTesterQuotaRow[];
  open_platform: OpenPlatformStatusSummary;
}

export interface TesterActionResponse {
  ok: boolean;
  tester?: GameTesterRecord;
  synced_games?: number;
  pending_games?: number;
  failed_games?: number;
  unbound_games?: number;
  message: string;
  error?: string;
}

export function compareSemverStr(a?: string | null, b?: string | null): number {
  const pa = String(a || '')
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '')
    .trim()
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}
