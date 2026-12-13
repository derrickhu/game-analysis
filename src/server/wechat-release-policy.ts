import {
  compareSemverStr,
  type GameReleaseRecord,
  type WechatLiveVersionSnapshot,
  type WechatMpSessionSnapshot,
} from '../shared/game-release';

export type WechatBuild = GameReleaseRecord & {
  build_id?: string;
  wx_build_conflict?: boolean;
};

export function normalizeWechatVersion(value: string): string {
  const version = value.trim().replace(/^v/i, '');
  return version.length <= 32 && /^\d+\.\d+(?:\.\d+)?$/.test(version)
    && version.split('.').every(n => Number.isSafeInteger(Number(n))) ? version : '';
}

export function validateWechatBuildId(value?: string): string {
  if (value == null || value === '') return '';
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(value)) {
    throw new Error('微信 build_id 必须为 1–128 位字母、数字或 . _ : -');
  }
  return value;
}

export function isWechatReportRetry(
  existing: WechatBuild,
  incoming: Pick<WechatBuild, 'build_id' | 'git_commit' | 'cdn_data_url' | 'package_size_kb'>,
): boolean {
  const legacyRetry = !incoming.build_id && existing.build_id === `legacy:${existing.id}`
    && /^[0-9a-f]{7,64}$/i.test(incoming.git_commit) && incoming.package_size_kb > 0
    && /(?:^|\/)[0-9a-f]{32,64}(?:\.|$)/i.test(incoming.cdn_data_url);
  return !existing.wx_build_conflict && (legacyRetry || Boolean(incoming.build_id) && existing.build_id === incoming.build_id)
    && existing.git_commit === incoming.git_commit && existing.cdn_data_url === incoming.cdn_data_url
    && existing.package_size_kb === incoming.package_size_kb;
}

// 与本机 Runner 稳态 MP 轻保活周期（15 分钟）对齐，留出 5 分钟抖动缓冲，避免健康会话误报「待核实」。
export const WECHAT_MP_SESSION_FRESH_TTL_MS = 20 * 60_000;

// 辅助通道会刷新 last_synced_at，但没有重新读取 MP 审核区；只认独立会话采集时间。
export function freshWechatSession(
  snapshot: WechatMpSessionSnapshot | null,
  gameKey: string,
  now: number,
): WechatMpSessionSnapshot | null {
  const at = snapshot?.last_alive_at;
  if (!snapshot?.session_alive || snapshot.game_key !== gameKey || snapshot.last_error
    || !at || at > now || now - at > WECHAT_MP_SESSION_FRESH_TTL_MS) return null;
  return snapshot;
}

export function auditState(label: string): 'approved' | 'rejected' | 'submitted' | null {
  if (/驳回|未通过|不通过|拒绝|失败/.test(label)) return 'rejected';
  if (/^(过审待发外网|审核通过|审核已通过|已过审|待发布|过审待发布|待发外网)$/.test(label)) return 'approved';
  if (/^(微信审核中|审核中|审中)$/.test(label)) return 'submitted';
  return null;
}

/** 只拼展示副本；不回写缓存、版本记录、验收结果或运行时配置。 */
export function wechatLiveForDisplay(
  base: WechatLiveVersionSnapshot,
  snapshot: WechatMpSessionSnapshot | null,
  observation?: WechatMpSessionSnapshot | null,
): WechatLiveVersionSnapshot {
  const live = { ...base };
  const checked = observation?.helper_checked_at;
  if (!snapshot && checked && checked <= Date.now() && Date.now() - checked < 20 * 60_000 &&
      !observation.helper_error && checked >= (observation.last_alive_at || 0)) {
    live.exp_version = normalizeWechatVersion(observation.exp_version);
    live.exp_desc = observation.draft_versions.find(d => d.version === live.exp_version)?.desc || '';
    live.exp_commit_time = null;
  }
  if (!snapshot) return live;
  const online = normalizeWechatVersion(snapshot.online_version);
  if (online !== live.online_version) {
    live.online_version = online;
    live.online_desc = '';
    live.online_commit_time = null;
  }
  const exp = normalizeWechatVersion(snapshot.exp_version);
  if (exp && exp !== live.exp_version) {
    live.exp_version = exp;
    const drafts = snapshot.draft_versions.filter(d => normalizeWechatVersion(d.version) === exp);
    live.exp_desc = drafts.length === 1 ? drafts[0].desc || '' : '';
    live.exp_commit_time = null;
  }
  const state = auditState(snapshot.audit_status_label);
  const version = normalizeWechatVersion(snapshot.audit_version);
  live.audit_status = state && version ? {
    audit_id: 'mp_browser',
    status: state === 'approved' ? 0 : state === 'rejected' ? 1 : 2,
    status_label: snapshot.audit_status_label,
    reason: snapshot.audit_reject_reason,
    audit_version: version,
  } : null;
  return live;
}

export function hasWechatQa(rec: WechatBuild): boolean {
  return !rec.wx_build_conflict && rec.stage !== 'trial_uploaded'
    && rec.qa_status === 'approved' && Boolean(rec.qa_reviewer.trim())
    && Boolean(rec.qa_checked_at && rec.qa_checked_at >= rec.created_at)
    && rec.qa_notes !== '提审时自动确认验收';
}

export function assertWechatBuild(rec: WechatBuild, expectedBuildId?: string): void {
  if (rec.platform !== 'wechat' || !rec.build_id || !normalizeWechatVersion(rec.version)
    || rec.wx_build_conflict || (expectedBuildId != null && rec.build_id !== expectedBuildId)) {
    throw new Error(`微信 v${rec.version} 构建不唯一或标识不匹配，请更换版本号重新上传验收`);
  }
}

/** 新上传的体验版不是发布对象的证明；发布只认当前 MP 审核区唯一过审目标。 */
export function isWechatPublishable(rec: WechatBuild, session: WechatMpSessionSnapshot | null): boolean {
  return rec.platform === 'wechat' && hasWechatQa(rec)
    && rec.stage === 'audit_approved' && rec.wx_audit_status === 'approved'
    && Boolean(session?.session_alive && !session.last_error && session.game_key === rec.game_key
      && auditState(session.audit_status_label) === 'approved' && !session.audit_reject_reason
      && normalizeWechatVersion(session.audit_version) === rec.version
      && normalizeWechatVersion(session.online_version) !== rec.version
      && Number(session.last_alive_at) >= rec.created_at);
}

/**
 * 微信外部提审过审目标：本地台账仍停留在待提审/审核中等前置阶段，
 * 但新鲜 MP 会话明确回读该构建是当前唯一「过审待发外网」版本且无构建冲突。
 * 仅允许在负责人明确二次确认验收与发布（confirm_publish=true && auto_approve_qa=true）时补录并排队发布。
 */
export function isWechatLiveApprovedTarget(rec: WechatBuild, session: WechatMpSessionSnapshot | null): boolean {
  return rec.platform === 'wechat' && Boolean(rec.build_id) && !rec.wx_build_conflict
    && rec.stage !== 'released' && rec.stage !== 'rejected' && rec.qa_status !== 'rejected'
    && Boolean(session?.session_alive && !session.last_error && session.game_key === rec.game_key
      && auditState(session.audit_status_label) === 'approved' && !session.audit_reject_reason
      && normalizeWechatVersion(session.audit_version) === rec.version
      && normalizeWechatVersion(session.online_version) !== rec.version
      && Number(session.last_alive_at) >= rec.created_at);
}

export function assertWechatSubmission(
  rec: WechatBuild,
  versions: string[],
  session: WechatMpSessionSnapshot | null,
  autoApproveQa?: boolean,
): void {
  assertWechatBuild(rec);
  if (rec.stage !== 'trial_uploaded' && rec.stage !== 'trial_verified') {
    throw new Error(`微信 v${rec.version} 当前阶段不可提审`);
  }
  if (!hasWechatQa(rec) && (autoApproveQa !== true || rec.qa_status === 'rejected')) {
    throw new Error(`微信 v${rec.version} 尚未通过体验验收，请先明确确认验收后再提审`);
  }
  const local = versions.map(normalizeWechatVersion).filter(Boolean);
  const drafts = (session?.draft_versions ?? []).map(d => normalizeWechatVersion(d.version));
  const targets = [...local, ...drafts, normalizeWechatVersion(session?.exp_version || '')];
  const localUniqueLatest = local.filter(v => compareSemverStr(v, rec.version) === 0).length === 1
    && !targets.some(v => v && compareSemverStr(v, rec.version) > 0);
  if (localUniqueLatest && session && Number(session.last_alive_at || 0) < rec.created_at
    && drafts.length > 0 && !drafts.includes(rec.version)) {
    throw new Error(`微信 v${rec.version} 尚未同步到开发版本快照（暂未确认为唯一最新构建），请先点右上角「刷新状态」约 5 秒后再提审`);
  }
  if (!localUniqueLatest
    || (drafts.length && (drafts.filter(v => v === rec.version).length !== 1
      || drafts.some(v => !v || (v !== rec.version && compareSemverStr(v, rec.version) === 0))))) {
    throw new Error(`微信 v${rec.version} 不是唯一最新构建，请同步开发版本并核实版本号`);
  }
  if (session && (session.audit_version || session.audit_status_label) && auditState(session.audit_status_label) !== 'rejected') {
    throw new Error('微信已有在审或待发布版本，请先核实并独立处理原审核单');
  }
}
