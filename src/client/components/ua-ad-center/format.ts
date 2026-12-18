export type UaCenterTabKey = 'campaigns' | 'creatives' | 'ocpx' | 'accounts' | 'legacy_sources';

export function fmtPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(1)}%`;
}

export function fmtCny(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `¥${v.toFixed(2)}`;
}

export const CAMPAIGN_STATUS_TAG: Record<string, { label: string; color: string }> = {
  draft: { label: '草稿 PAUSED', color: 'gold' },
  approved_paused: { label: '已批待启', color: 'cyan' },
  active: { label: '投放中', color: 'success' },
  paused: { label: '已暂停', color: 'default' },
  killed: { label: '已止损关停', color: 'error' },
};

export const HEALTH_TAG: Record<string, { label: string; color: string }> = {
  cold_start: { label: '冷启保护', color: 'blue' },
  scaling: { label: '可安全扩量', color: 'success' },
  healthy: { label: '平稳运行', color: 'cyan' },
  watch: { label: '持续观察', color: 'default' },
  kill_alert: { label: '触达止损线', color: 'error' },
  fatigue: { label: '素材衰减', color: 'warning' },
};

export const DECISION_TAG: Record<string, { label: string; color: string }> = {
  emergency_pause: { label: '异常熔断', color: 'error' },
  kill: { label: '48h 止损', color: 'error' },
  kill_underperformer: { label: '单创意止损', color: 'error' },
  scale_budget: { label: '安全扩量', color: 'success' },
  refresh_creative: { label: '素材换代', color: 'warning' },
  creative_fatigue: { label: '创意衰退', color: 'warning' },
  promote_creative: { label: '素材晋升', color: 'purple' },
};

const AUDIT_ACTION_META: Record<string, { label: string; color: string }> = {
  'campaign:create_draft': { label: '📝 新建计划草稿', color: 'default' },
  'campaign:push_remote_tencent_adgroup': { label: '📤 推腾讯建组', color: 'blue' },
  'campaign:push_remote_ocean_promotion': { label: '📤 推巨量建单', color: 'cyan' },
  'campaign:approve_launch': { label: '🚀 批复启动', color: 'success' },
  'campaign:scale_budget': { label: '💰 调整预算', color: 'gold' },
  'campaign:update_bid': { label: '🎯 调整出价', color: 'cyan' },
  'campaign:pause': { label: '⏸ 暂停计划', color: 'orange' },
  'campaign:kill': { label: '🛑 止损关停', color: 'error' },
  'campaign:approve_launch_remote_failed': { label: '⚠️ 启动远端失败', color: 'error' },
  'campaign:pause_remote_failed': { label: '⚠️ 暂停远端失败', color: 'error' },
  'campaign:kill_remote_failed': { label: '⚠️ 关停远端失败', color: 'error' },
  'campaign:scale_budget_remote_failed': { label: '⚠️ 调预算失败', color: 'error' },
  'campaign:update_bid_remote_failed': { label: '⚠️ 调出价失败', color: 'error' },
  'decision:approve': { label: '✅ 批准决策', color: 'success' },
  'decision:reject': { label: '🚫 驳回建议', color: 'default' },
  'decision:auto_emergency_pause_executed': { label: '🛡️ 自动熔断止血', color: 'error' },
  'account:create_account': { label: '➕ 新增投放户', color: 'cyan' },
  'account:update_account': { label: '⚙️ 更新投放户', color: 'cyan' },
  'account:delete_account': { label: '🗑️ 移除投放户', color: 'default' },
  'account:oauth_connected': { label: '🔗 OAuth 连通', color: 'success' },
  'operator:tencent_operator_profile_saved': { label: '🪪 登记投手', color: 'purple' },
  'operator:tencent_user_token_verified': { label: '✅ 投手实名生效', color: 'success' },
  'operator:delete_operator': { label: '🗑️ 移除投手', color: 'default' },
  'metrics:import_csv': { label: '📊 导入消耗报表', color: 'geekblue' },
};

export function formatAuditAction(entityType: string, action: string): { label: string; color: string; raw: string } {
  const raw = `${entityType}:${action}`;
  const hit = AUDIT_ACTION_META[raw];
  if (hit) return { ...hit, raw };
  return { label: action || raw, color: 'geekblue', raw };
}

export function formatAuditActor(actor: string): string {
  const s = String(actor || '').trim();
  if (!s || s === 'owner') return '系统负责人';
  return s;
}

export function formatAuditTime(ts: number): string {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
