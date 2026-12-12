import type {
  ReleaseAutomationAction, ReleaseAutomationJobRecord, ReleaseAutomationLiveSnapshot,
  ReleaseRunnerStatusSummary, WechatCapabilities, WechatCapability, WechatMpSessionSnapshot,
} from '../shared/game-release';
import { freshWechatSession, normalizeWechatVersion } from './wechat-release-policy';

export function wechatCapabilities(
  game: { gameKey: string; wechatAppId?: string | null },
  runner: ReleaseRunnerStatusSummary,
  snapshot: WechatMpSessionSnapshot | null,
  now = Date.now(),
): WechatCapabilities {
  const cap = (state: WechatCapability['state'], label: string, reason: string, checked_at: number | null = null) =>
    ({ state, label, reason, checked_at });
  const all = (value: WechatCapability) => ({ draft: value, submit: value, audit: value, publish: value });
  if (!game.wechatAppId) return all(cap('unsupported', '未接入', '该游戏尚未配置微信 AppID'));
  if (!runner.wechat_online) return all(cap('offline', '暂不可用', '执行服务离线，已保存的任务可在恢复后核对'));
  const available = (id?: string) => runner.runners?.some(r => r.runner_id === id && r.online && r.platforms.includes('wechat'));
  if (snapshot?.game_key !== game.gameKey) snapshot = null;
  const writable = process.env.WECHAT_RELEASE_WRITES !== '0' &&
    runner.runners?.some(r => r.online && r.platforms.includes('wechat') && r.version === '2.0.0');
  const paused = cap('offline', '操作暂停', '版本操作服务未就绪，仍可查询状态');
  const mp = freshWechatSession(snapshot, game.gameKey, now);
  const auditOk = mp && available(mp.runner_id);
  const helperAt = snapshot?.helper_checked_at || null;
  const freshHelper = helperAt && now >= helperAt && now - helperAt < 20 * 60_000 &&
    available(snapshot?.helper_runner_id);
  const helperOk = freshHelper && !snapshot?.helper_error;
  const mpAt = snapshot?.last_alive_at || null;
  const uncertain = cap('verify', '待核验', '尚无该游戏近期成功的查询，请刷新核对', helperAt);
  const unavailable = cap('verify', '需核验', '助手上次查询未成功，请核对该游戏授权或在微信官方入口办理', helperAt);
  return {
    draft: helperOk || auditOk
      ? cap('available', '可查', '最近已读取开发版本，提交前会再次核对目标', helperOk ? helperAt : mpAt)
      : freshHelper ? unavailable : uncertain,
    submit: !writable ? paused : helperOk
      ? cap('verify', '提交前核验', '开发版可查。提审还要核对版本、验收、材料和微信授权', helperAt)
      : freshHelper ? unavailable : uncertain,
    audit: auditOk ? cap('available', '已核验', '最近已读取微信版本管理状态', mpAt)
      : cap('verify', '待核实', '开发版查询不代表审核状态，需微信版本管理核验', mpAt),
    publish: !writable ? paused : auditOk && mp.audit_version && mp.audit_version !== mp.online_version &&
      !mp.audit_reject_reason && /^(过审待发外网|审核通过|审核已通过|已过审|待发布|过审待发布|待发外网)$/.test(mp.audit_status_label)
      ? cap('confirm', '需本人确认', `仅限当前过审的 v${mp.audit_version}，还须核对验收记录`, mpAt)
      : cap('verify', '待核对过审版', '没有近期已核实的待发布版本，请先核对微信审核结果', mpAt),
  };
}

export function isRead(action: ReleaseAutomationAction) {
  return action === 'sync_status' || action === 'sync_feedback';
}

type Intent = Pick<ReleaseAutomationJobRecord, 'action' | 'release_id' | 'version' | 'app_id' | 'options' | 'description' | 'test_channel'>;

export function existingIntent(active: ReleaseAutomationJobRecord[], intent: Intent) {
  const matching = active.filter(j => isRead(j.action) === isRead(intent.action));
  if (isRead(intent.action)) {
    return matching.find(j => j.action === intent.action &&
      Boolean(j.options.force_mp_login) === Boolean(intent.options.force_mp_login) &&
      Boolean(j.options.sync_all_games) === Boolean(intent.options.sync_all_games));
  }
  const current = matching[0];
  if (!current) return;
  if (current.action === intent.action && current.release_id === intent.release_id &&
      current.version === intent.version && current.app_id === intent.app_id &&
      current.test_channel === intent.test_channel && current.description === intent.description &&
      current.options.build_id === intent.options.build_id &&
      current.options.gray_percent === intent.options.gray_percent &&
      current.options.auto_publish === intent.options.auto_publish &&
      current.options.target_version === intent.options.target_version) return current;
  throw new Error(`该游戏有未完成的版本操作 #${current.id}，请先在版本详情中核对结果`);
}

export function verifiedReceipt(job: Pick<ReleaseAutomationJobRecord, 'version' | 'action' | 'options'>,
  snap: ReleaseAutomationLiveSnapshot | null) {
  if (isRead(job.action)) return true;
  const version = normalizeWechatVersion(job.version);
  if (!version || !snap || snap.error) return false;
  if (job.action === 'submit_audit') {
    return snap.sync_source === 'wx_helper' && snap.audit_version === version;
  }
  if (snap.sync_source === 'wx_helper' || snap.session_alive !== true) return false;
  switch (job.action) {
    case 'publish_full':
      return snap.online_version === version && !snap.audit_version && !snap.audit_status_label &&
        !snap.gray_version && !snap.gray_percent;
    case 'publish_gray':
      return snap.gray_version === version && Number.isInteger(snap.gray_percent) && Number(snap.gray_percent) > 0 &&
        Number(snap.gray_percent) < 100 && snap.gray_percent === job.options.gray_percent;
    case 'undo_audit':
      return snap.audit_empty === true && !snap.audit_version && !snap.audit_status_label && snap.online_version !== version;
    case 'rollback':
      return snap.online_version === version && job.options.target_version === version;
    default: return false;
  }
}
