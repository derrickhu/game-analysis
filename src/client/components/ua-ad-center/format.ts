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
