import type { PublisherPlatform } from './publishing';

export type ChannelSessionHealthStatus = 'healthy' | 'expiring_soon' | 'expired' | 'unbound';

export interface ChannelSessionHealth {
  status: ChannelSessionHealthStatus;
  /** 是否属于「Cookie 标称很长但服务端随时短窗踢出」的平台（如微信视频号） */
  is_server_short_window: boolean;
  /** 剩余有效小时数（微信视频号因服务端短窗返回保守安全窗剩余小时） */
  remaining_hours: number | null;
  /** 原始浏览器 Cookie 解析出的最小有效小时数（仅作技术参考） */
  raw_cookie_hours: number | null;
  /** 预计到期时间戳（ms）；视频号返回保守建议续期时刻 */
  predicted_expires_at: number | null;
  /** 预计到期短文案，如 "12-19 18:36" 或 "服务端短窗（约 2–12h）" */
  expires_at_label: string;
  /** 上次扫码登录短文案，如 "12-13 14:12" */
  last_login_label: string;
  /** 卡片表面直接展示的倒计时/健康短文案 */
  countdown_text: string;
  /** 具体建议动作（告诉老板什么时候提前扫码，不靠猜） */
  renew_advice: string;
  /** 是否存在即将执行的定时发片会被该会话阻塞或临期波及 */
  blocks_upcoming_job: boolean;
  /** 下一条排期发片时间（YYYY-MM-DD HH:mm） */
  next_scheduled_job_at: string;
  /** 当前该平台排队中任务数 */
  queued_jobs_count: number;
}

export interface EvaluateChannelSessionHealthInput {
  platform: PublisherPlatform;
  session_alive: boolean;
  cookie_ttl_summary?: string | null;
  last_login_at?: number | null;
  last_synced_at?: number | null;
  last_error?: string | null;
  next_scheduled_job_at?: string | null;
  queued_jobs_count?: number;
  nowMs?: number;
}

const SHANGHAI_OFFSET_MS = 8 * 3600 * 1000;

/** 将 YYYY-MM-DD HH:mm（北京时间）解析为 UTC epoch ms */
export function parseBeijingScheduledMs(scheduledAt: string | null | undefined): number | null {
  const s = String(scheduledAt || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, sec] = m;
  const utcMs = Date.UTC(
    Number(y),
    Number(mo) - 1,
    Number(d),
    Number(h) - 8,
    Number(mi),
    Number(sec || 0),
  );
  return Number.isFinite(utcMs) ? utcMs : null;
}

/** 格式化为北京时间 MM-DD HH:mm */
export function formatShanghaiShort(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms + SHANGHAI_OFFSET_MS);
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mo}-${day} ${h}:${mi}`;
}

/** 从 cookie_ttl_summary（如 "SESSDATA=145.2h, bili_jct=145.2h"）解析关键鉴权 Cookie 最小剩余小时 */
export function parseMinAuthCookieHours(
  platform: PublisherPlatform,
  summary: string | null | undefined,
): number | null {
  const raw = String(summary || '').trim();
  if (!raw) return null;
  const pairs: Array<{ name: string; hours: number }> = [];
  const re = /([A-Za-z0-9_.-]+)\s*=\s*(\d+(?:\.\d+)?)h/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const hrs = Number(m[2]);
    if (Number.isFinite(hrs) && hrs >= 0) {
      pairs.push({ name: m[1].toLowerCase(), hours: hrs });
    }
  }
  if (!pairs.length) return null;

  const preferredByPlatform: Record<PublisherPlatform, string[]> = {
    wx_channels: ['sessionid', 'wxuin'],
    bilibili: ['sessdata', 'bili_jct', 'dedeuserid'],
    kuaishou: ['kuaishou.web.cp.api_st', 'kuaishou.web.cp.api_ph', 'passtoken'],
    douyin: ['sessionid', 'sessionid_ss', 'uid_tt'],
    xiaohongshu: ['web_session'],
  };

  const preferred = preferredByPlatform[platform] || [];
  const matched = pairs.filter((p) => preferred.includes(p.name));
  const pool = matched.length > 0 ? matched : pairs;
  return Math.min(...pool.map((p) => p.hours));
}

function formatDurationShort(hours: number): string {
  if (hours <= 0) return '已到期';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} 分钟`;
  if (hours < 48) return `${hours.toFixed(1)} 小时`;
  return `${(hours / 24).toFixed(1)} 天`;
}

/** 各平台默认提前预警阈值（小时） */
const WARN_THRESHOLD_HOURS: Record<PublisherPlatform, number> = {
  wx_channels: 1.0, // 微信视频号保守安全窗 3h，剩 <=1h（即在线超 2h）就标黄提醒提前续期
  bilibili: 24, // B 站 Cookie 周期 ~7 天，提前 24 小时标黄
  kuaishou: 48, // 快手 ~15 天，提前 48 小时标黄
  douyin: 72, // 抖音 ~60 天，提前 3 天标黄
  xiaohongshu: 72, // 小红书长效，提前 3 天标黄
};

const WX_CHANNELS_CONSERVATIVE_WINDOW_HOURS = 3.0;

/**
 * 评估单个社媒账号的真实会话健康度、剩余有效期倒计时与排期阻塞预警。
 * 核心工程原则：
 * - 绝不盲信微信视频号浏览器 Cookie 里虚标的 9600h（400 天），按上次扫码时间 + 实测服务端短窗计算；
 * - 结合下一条排队发片时间（next_scheduled_job_at），凡可能在发片前失效均主动前置标黄/标红。
 */
export function evaluateChannelSessionHealth(
  input: EvaluateChannelSessionHealthInput,
): ChannelSessionHealth {
  const now = input.nowMs ?? Date.now();
  const nextScheduled = String(input.next_scheduled_job_at || '').trim();
  const nextScheduledMs = parseBeijingScheduledMs(nextScheduled);
  const queuedCount = Math.max(0, Number(input.queued_jobs_count || 0));
  const lastLoginAt =
    input.last_login_at && Number.isFinite(input.last_login_at) && input.last_login_at > 0
      ? input.last_login_at
      : null;
  const lastLoginLabel = formatShanghaiShort(lastLoginAt);
  const rawCookieHours = parseMinAuthCookieHours(input.platform, input.cookie_ttl_summary);

  // 未绑定（既没在线也没同步记录、没登录记录）
  if (!input.session_alive && !lastLoginAt && !input.last_synced_at && !input.last_error) {
    return {
      status: 'unbound',
      is_server_short_window: input.platform === 'wx_channels',
      remaining_hours: null,
      raw_cookie_hours: rawCookieHours,
      predicted_expires_at: null,
      expires_at_label: '未绑定',
      last_login_label: '',
      countdown_text: '尚未绑定',
      renew_advice:
        queuedCount > 0
          ? `当前有 ${queuedCount} 条待发任务等待该平台，请先扫码绑定`
          : '点击「扫码绑定」授权一次，后续自动保活发片',
      blocks_upcoming_job: queuedCount > 0,
      next_scheduled_job_at: nextScheduled,
      queued_jobs_count: queuedCount,
    };
  }

  // 已失效 / 需续期
  if (!input.session_alive) {
    const upcomingHint = nextScheduled
      ? `将阻塞 ${nextScheduled.slice(5)} 的定时发片（共 ${queuedCount} 条排队），请立即扫码续期`
      : queuedCount > 0
        ? `当前有 ${queuedCount} 条排队任务等待执行，请立即扫码续期`
        : '会话已失效，点「立即续期」扫码后恢复自动保活';
    return {
      status: 'expired',
      is_server_short_window: input.platform === 'wx_channels',
      remaining_hours: 0,
      raw_cookie_hours: rawCookieHours,
      predicted_expires_at: null,
      expires_at_label: '已失效',
      last_login_label: lastLoginLabel,
      countdown_text: '已失效 · 需续期',
      renew_advice: upcomingHint,
      blocks_upcoming_job: queuedCount > 0,
      next_scheduled_job_at: nextScheduled,
      queued_jobs_count: queuedCount,
    };
  }

  // ── 特殊平台：微信视频号（忽略假 400 天 Cookie，按实测服务端短窗算）──
  if (input.platform === 'wx_channels') {
    const anchorMs = lastLoginAt || input.last_synced_at || now;
    const elapsedHours = Math.max(0, (now - anchorMs) / 3600_000);
    const safeRemainingHours = Math.max(0, WX_CHANNELS_CONSERVATIVE_WINDOW_HOURS - elapsedHours);
    const conservativeDeadlineMs = anchorMs + WX_CHANNELS_CONSERVATIVE_WINDOW_HOURS * 3600_000;

    // 下一条排期是否落在保守安全窗之外？
    const jobAfterSafeWindow =
      nextScheduledMs !== null && nextScheduledMs > conservativeDeadlineMs - 15 * 60_000;
    const warnNow =
      safeRemainingHours <= WARN_THRESHOLD_HOURS.wx_channels || jobAfterSafeWindow;

    const countdownText = warnNow
      ? `已在线 ${elapsedHours.toFixed(1)}h · 建议提前续期`
      : `已在线 ${elapsedHours.toFixed(1)}h · 服务端短窗`;

    const renewAdvice = jobAfterSafeWindow && nextScheduled
      ? `视频号服务端通常 2–12h 踢出（Cookie 9600h 为假值）；下条排期 ${nextScheduled.slice(5)} 可能超出安全窗，建议发片前点「主动续期」`
      : warnNow
        ? `本次登录已连续在线 ${elapsedHours.toFixed(1)}h，微信服务端随时可能失效，建议顺手点「提前续期」重置窗口`
        : `微信视频号服务端约 2–12h 滚动失效（忽略浏览器假 400 天 Cookie），可随时点「主动续期」重置计时`;

    return {
      status: warnNow ? 'expiring_soon' : 'healthy',
      is_server_short_window: true,
      remaining_hours: Number(safeRemainingHours.toFixed(1)),
      raw_cookie_hours: rawCookieHours,
      predicted_expires_at: conservativeDeadlineMs,
      expires_at_label: `安全窗至 ${formatShanghaiShort(conservativeDeadlineMs)}`,
      last_login_label: lastLoginLabel || formatShanghaiShort(anchorMs),
      countdown_text: countdownText,
      renew_advice: renewAdvice,
      blocks_upcoming_job: jobAfterSafeWindow,
      next_scheduled_job_at: nextScheduled,
      queued_jobs_count: queuedCount,
    };
  }

  // ── 常规平台（B 站 / 快手 / 抖音 / 小红书）：基于真实 Cookie TTL 随同步时间递减计算 ──
  let remainingHours: number | null = null;
  let predictedExpiresAt: number | null = null;

  if (rawCookieHours !== null) {
    const syncBaseMs =
      input.last_synced_at && Number.isFinite(input.last_synced_at) && input.last_synced_at > 0
        ? input.last_synced_at
        : now;
    const elapsedSinceSyncHours = Math.max(0, (now - syncBaseMs) / 3600_000);
    remainingHours = Math.max(0, rawCookieHours - elapsedSinceSyncHours);
    predictedExpiresAt = now + remainingHours * 3600_000;
  }

  const warnThreshold = WARN_THRESHOLD_HOURS[input.platform] ?? 48;
  const blocksUpcoming =
    predictedExpiresAt !== null &&
    nextScheduledMs !== null &&
    nextScheduledMs > predictedExpiresAt - 2 * 3600_000;
  const expiringSoon =
    blocksUpcoming || (remainingHours !== null && remainingHours <= warnThreshold);

  const expiresAtLabel = predictedExpiresAt
    ? `${formatShanghaiShort(predictedExpiresAt)} 到期`
    : '长效在线';

  const countdownText =
    remainingHours !== null
      ? `剩 ${formatDurationShort(remainingHours)}`
      : '长效保活中';

  const renewAdvice = blocksUpcoming && nextScheduled
    ? `预计 ${expiresAtLabel}，早于排期任务 ${nextScheduled.slice(5)}，建议提前点「主动续期」`
    : expiringSoon && remainingHours !== null
      ? `距离 Cookie 到期不足 ${formatDurationShort(warnThreshold)}（${expiresAtLabel}），建议提前点「主动续期」无缝续命`
      : predictedExpiresAt
        ? `预计有效期至 ${formatShanghaiShort(predictedExpiresAt)}，随时可点「主动续期」提前重置`
        : '登录态稳定在线，随时可点「主动续期」刷新会话';

  return {
    status: expiringSoon ? 'expiring_soon' : 'healthy',
    is_server_short_window: false,
    remaining_hours: remainingHours !== null ? Number(remainingHours.toFixed(1)) : null,
    raw_cookie_hours: rawCookieHours,
    predicted_expires_at: predictedExpiresAt,
    expires_at_label: expiresAtLabel,
    last_login_label: lastLoginLabel,
    countdown_text: countdownText,
    renew_advice: renewAdvice,
    blocks_upcoming_job: blocksUpcoming,
    next_scheduled_job_at: nextScheduled,
    queued_jobs_count: queuedCount,
  };
}
