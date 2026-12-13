import type {
  GameReleaseRecord,
  ReleaseAutomationJobRecord,
  WechatLiveVersionSnapshot,
} from '../../shared/game-release';

export const wxActions = { draft: '开发版', submit: '提审', audit: '查审核', publish: '发布' };
export type WxCapability = {
  state: 'available' | 'verify' | 'confirm' | 'offline' | 'unsupported';
  label: string;
  checked_at: number | null;
  reason: string;
};
export type WithWxCapabilities = { wx_capabilities?: Record<keyof typeof wxActions, WxCapability> };
export type ReleaseJob = Omit<ReleaseAutomationJobRecord, 'status'> & {
  status: ReleaseAutomationJobRecord['status'] | 'needs_review';
};

export function canRequest(cap?: WxCapability) {
  return cap?.state === 'available' || cap?.state === 'verify' || cap?.state === 'confirm';
}

export function canCheckWx(caps: WithWxCapabilities['wx_capabilities']) {
  return canRequest(caps?.draft) || canRequest(caps?.audit);
}

export function isWxApproved(
  release: Pick<GameReleaseRecord, 'platform' | 'version' | 'stage'>,
  live?: Pick<WechatLiveVersionSnapshot, 'audit_status' | 'online_version'>,
) {
  if (release.platform !== 'wechat' || !release.version || !live) return false;
  if (release.stage !== 'audit_approved') return false;
  const audit = live.audit_status;
  if (!audit || audit.status !== 0 || audit.audit_version !== release.version || audit.reason) return false;
  return live.online_version !== release.version;
}

export function isWxLiveApproved(
  release: Pick<GameReleaseRecord, 'platform' | 'version' | 'stage' | 'qa_status'> & { wx_build_conflict?: boolean },
  live?: Pick<WechatLiveVersionSnapshot, 'audit_status' | 'online_version'>,
) {
  if (release.platform !== 'wechat' || !release.version || !live) return false;
  if (release.wx_build_conflict || release.stage === 'released' || release.stage === 'rejected' || release.qa_status === 'rejected') {
    return false;
  }
  const audit = live.audit_status;
  if (!audit || audit.status !== 0 || audit.audit_version !== release.version || audit.reason) return false;
  return live.online_version !== release.version;
}

export function canPublishTarget(
  target: Pick<GameReleaseRecord, 'id' | 'version' | 'platform'>,
  latest: Pick<GameReleaseRecord, 'id' | 'version' | 'stage' | 'platform'> | null | undefined,
  live: Pick<WechatLiveVersionSnapshot, 'audit_status' | 'online_version'> | undefined,
  publish: WxCapability | undefined,
) {
  return target.platform === 'wechat' && latest?.id === target.id && latest.version === target.version &&
    isWxApproved(latest, live) && publish?.state === 'confirm';
}

export function canSubmitTarget(
  target: Pick<GameReleaseRecord, 'id' | 'platform' | 'stage' | 'qa_status'>,
  latestId: number | undefined,
  submit: WxCapability | undefined,
  confirmQa: boolean,
) {
  if (target.platform !== 'wechat' || target.id !== latestId || !canRequest(submit)) return false;
  if (target.stage === 'trial_verified') return target.qa_status === 'approved';
  return confirmQa && target.stage === 'trial_uploaded' && target.qa_status !== 'rejected';
}

export function isPolling(job: ReleaseJob) {
  return ['pending', 'running', 'awaiting_scan'].includes(job.status);
}

export function isWrite(job: ReleaseJob) {
  return job.action !== 'sync_status' && job.action !== 'sync_feedback';
}

export function activeWxJob(jobs: ReleaseJob[] | undefined, gameKey: string) {
  const active = jobs?.filter(job =>
    job.platform === 'wechat' && job.game_key === gameKey &&
    (isPolling(job) || job.status === 'needs_review'),
  );
  return active?.find(job => isWrite(job) && job.status === 'needs_review')
    ?? active?.find(isWrite) ?? active?.[0];
}

export function showJob(current: ReleaseJob | null, incoming: ReleaseJob) {
  if (current?.id === incoming.id && current.status === 'needs_review' && isPolling(incoming)) return current;
  if (current?.platform === 'wechat' && isWrite(current) &&
    (isPolling(current) || current.status === 'needs_review') && !isWrite(incoming)) return current;
  return incoming;
}

export function cancelJobBody(job: ReleaseJob, confirmedNotExecuted: boolean) {
  if (job.status === 'needs_review') {
    if (!confirmedNotExecuted) throw new Error('请先核实该操作确实未执行');
    return { actor: '胡毅', confirm_not_executed: true };
  }
  if (!isPolling(job)) throw new Error('任务已结束，请核对结果');
  return { actor: '胡毅' };
}

export const wxActionNames: Record<ReleaseJob['action'], string> = {
  submit_audit: '提审', undo_audit: '撤审', publish_full: '全量发布', publish_gray: '灰度发布',
  rollback: '回滚', sync_status: '核对版本', sync_feedback: '同步反馈',
};

export function wxJobText(text: string | undefined, fallback: string) {
  if (!text || /cookie|登录|登陆|保活|会话|第三方|token|appsecret|免扫|免登|mp_session|wx_helper/i.test(text)) {
    return fallback;
  }
  return text;
}

export function wxManualRegistration() {
  return {
    mode: 'full',
    confirm_wx_released: true,
    sync_runtime_control: false,
    actor: '胡毅',
    source: 'web',
  };
}
