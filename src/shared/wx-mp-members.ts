/**
 * 微信公众平台（MP）全权限项目成员批量扫码授权协议与纯函数工具。
 *
 * 微信小游戏（appServiceType=4）项目成员权限位掩码（实机验证自 mp.weixin.qq.com/wxamp/user/managev2）：
 *   - 1: 运营者（管理、推广、设置等模块权限，含体验版）
 *   - 2: 开发者（开发模块权限，含微信开发者工具上传与体验版）
 *   - 4: 数据分析者（基础分析）（统计模块查看权限，含体验版）
 *   - 全选 = 1 | 2 | 4 = 7（小游戏项目成员最高组合权限；超级管理员微信硬限每游 1 人且单号最多 5 款）
 */

export const WX_MP_ROLE_OPERATOR = 1;
export const WX_MP_ROLE_DEVELOPER = 2;
export const WX_MP_ROLE_DATA_ANALYST = 4;
export const WX_MP_FULL_AUTHORITY_MASK =
  WX_MP_ROLE_OPERATOR | WX_MP_ROLE_DEVELOPER | WX_MP_ROLE_DATA_ANALYST; // 7

export interface WxMpRoleOption {
  bit: number;
  key: 'operator' | 'developer' | 'data_analyst';
  label: string;
  description: string;
}

export const WX_MP_MEMBER_ROLE_OPTIONS: WxMpRoleOption[] = [
  {
    bit: WX_MP_ROLE_OPERATOR,
    key: 'operator',
    label: '运营者',
    description: '管理、版本提审/发布、推广、运营配置、体验版权限',
  },
  {
    bit: WX_MP_ROLE_DEVELOPER,
    key: 'developer',
    label: '开发者',
    description: '开发管理、微信开发者工具上传代码、联调与体验版权限',
  },
  {
    bit: WX_MP_ROLE_DATA_ANALYST,
    key: 'data_analyst',
    label: '数据分析者（基础分析）',
    description: '统计模块基础数据分析与留存/收入看板权限',
  },
];

export type WxMpMemberScopeMode = 'all' | 'selected';

export type WxMpMemberJobStatus =
  | 'pending'
  | 'running'
  | 'awaiting_scan'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type WxMpMemberScanPhase = '' | 'login' | 'confirm';

export interface WxMpMemberJobRecord {
  id: number;
  member_id: number;
  wechat_id: string;
  label: string;
  game_key: string;
  display_name: string;
  app_id: string;
  target_authority: number;
  granted_authority: number;
  status: WxMpMemberJobStatus;
  scan_phase: WxMpMemberScanPhase;
  runner_id: string;
  step_text: string;
  scan_hint: string;
  qr_image_data_url: string;
  result_screenshot_data_url: string;
  member_nickname: string;
  member_openid: string;
  already_bound_role: '' | 'admin' | 'member';
  error_message: string;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

export interface WxMpProjectMemberRecord {
  id: number;
  wechat_id: string;
  label: string;
  authority_mask: number;
  scope_mode: WxMpMemberScopeMode;
  target_games: string[];
  created_at: number;
  updated_at: number;
  jobs: WxMpMemberJobRecord[];
  succeeded_count: number;
  active_count: number;
  awaiting_scan_count: number;
  failed_count: number;
  pending_count: number;
  target_count: number;
}

export interface WxMpMemberOverviewResponse {
  ok: true;
  runner_online: boolean;
  wechat_runner_online: boolean;
  alive_session_games: string[];
  members: WxMpProjectMemberRecord[];
  active_jobs: WxMpMemberJobRecord[];
}

export function normalizeMemberWechatId(raw: string): string {
  const clean = String(raw || '').trim();
  if (!clean) throw new Error('请输入微信号（wechatid）');
  if (clean.length < 4 || clean.length > 64) {
    throw new Error('微信号长度应在 4~64 位之间，请填写微信号而非微信昵称');
  }
  if (/\s/.test(clean)) {
    throw new Error('微信号不能包含空格');
  }
  return clean;
}

export function normalizeAuthorityMask(raw?: unknown): number {
  if (Array.isArray(raw)) {
    let mask = 0;
    for (const v of raw) {
      const n = Number(v);
      if (n === WX_MP_ROLE_OPERATOR || n === WX_MP_ROLE_DEVELOPER || n === WX_MP_ROLE_DATA_ANALYST) {
        mask |= n;
      }
    }
    return mask > 0 ? mask : WX_MP_FULL_AUTHORITY_MASK;
  }
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    const masked = Math.trunc(n) & WX_MP_FULL_AUTHORITY_MASK;
    if (masked > 0) return masked;
  }
  return WX_MP_FULL_AUTHORITY_MASK;
}

export function authorityMaskToBits(mask: number): number[] {
  const m = normalizeAuthorityMask(mask);
  const out: number[] = [];
  if (m & WX_MP_ROLE_OPERATOR) out.push(WX_MP_ROLE_OPERATOR);
  if (m & WX_MP_ROLE_DEVELOPER) out.push(WX_MP_ROLE_DEVELOPER);
  if (m & WX_MP_ROLE_DATA_ANALYST) out.push(WX_MP_ROLE_DATA_ANALYST);
  return out;
}

export function formatAuthorityLabels(mask: number): string[] {
  const m = Number(mask || 0) & WX_MP_FULL_AUTHORITY_MASK;
  const labels: string[] = [];
  if (m & WX_MP_ROLE_OPERATOR) labels.push('运营者');
  if (m & WX_MP_ROLE_DEVELOPER) labels.push('开发者');
  if (m & WX_MP_ROLE_DATA_ANALYST) labels.push('数据分析者');
  return labels;
}

export function isActiveMpMemberJobStatus(status?: string | null): boolean {
  return status === 'pending' || status === 'running' || status === 'awaiting_scan';
}

/**
 * 解析微信 MP `/wxopen/authprofile?action=search` 接口返回码（源自官方 user_manage.js）。
 */
export function parseWechatAuthProfileSearchResult(json: Record<string, unknown> | null): {
  status: 'found' | 'already_member' | 'already_admin' | 'error';
  ret: number;
  message: string;
  openid?: string;
  nickname?: string;
} {
  const ret = typeof json?.ret === 'number' ? json.ret : Number(json?.ret ?? -1);
  if (ret === 0) {
    return {
      status: 'found',
      ret: 0,
      message: '已检索到微信用户',
      openid: String(json?.openid || '').trim(),
      nickname: String(json?.nickname || '').trim(),
    };
  }
  if (ret === 500001) {
    return {
      status: 'already_member',
      ret,
      message: '该微信用户已是本游戏项目成员',
    };
  }
  if (ret === 5000029) {
    return {
      status: 'already_admin',
      ret,
      message: '该微信用户已是本游戏超级管理员，无需重复绑定',
    };
  }
  const map: Record<number, string> = {
    5000017: '操作过于频繁，请稍后重试',
    5000018: '搜索不到该微信号：请核对拼写，并让对方在「微信-设置-朋友权限-添加我的方式」开启「通过微信号找到我」',
    500012: '该小游戏项目成员数量已达微信上限，不可继续绑定',
    500013: '该微信号已绑定满 50 个小程序/小游戏，达到微信上限',
    504001: '二维码已失效，请重试',
  };
  return {
    status: 'error',
    ret,
    message: map[ret] || `微信搜索接口返回错误（ret=${ret}）`,
  };
}

/**
 * 解析微信 MP `/user/authprofile?action=add_user` 或 `modify` 提交返回码（源自官方 user_manage.js）。
 */
export function parseWechatAddMemberResult(json: Record<string, unknown> | null): {
  ok: boolean;
  ret: number;
  message: string;
} {
  const ret = typeof json?.ret === 'number' ? json.ret : Number(json?.ret ?? -1);
  if (ret === 0) {
    return { ok: true, ret: 0, message: '添加成功' };
  }
  const map: Record<number, string> = {
    504001: '管理员确认二维码已失效，请重试',
    500012: '该小游戏绑定成员数已达上限',
    500013: '该微信号已绑定满 50 个小程序/小游戏',
    200701: '微信安全风控拦截：该用户暂不支持被设置为开发者',
    200702: '微信安全风控拦截：该用户暂不支持被设置为管理员',
  };
  return {
    ok: false,
    ret,
    message: map[ret] || String(json?.errmsg || json?.err_msg || `微信授权提交失败（ret=${ret}）`),
  };
}

/**
 * 统计单个成员在所有目标游戏上的最新授权进度（每个游戏取最新一条任务记录）。
 */
export function summarizeMemberJobs(
  targetGames: string[],
  jobs: WxMpMemberJobRecord[],
): {
  latestByGame: Map<string, WxMpMemberJobRecord>;
  succeeded_count: number;
  active_count: number;
  awaiting_scan_count: number;
  failed_count: number;
  pending_count: number;
} {
  const latestByGame = new Map<string, WxMpMemberJobRecord>();
  for (const job of jobs) {
    const prev = latestByGame.get(job.game_key);
    if (!prev || job.id > prev.id) {
      latestByGame.set(job.game_key, job);
    }
  }
  let succeeded_count = 0;
  let active_count = 0;
  let awaiting_scan_count = 0;
  let failed_count = 0;
  let pending_count = 0;

  for (const gk of targetGames) {
    const j = latestByGame.get(gk);
    if (!j) {
      pending_count += 1;
      continue;
    }
    if (j.status === 'succeeded') succeeded_count += 1;
    else if (j.status === 'awaiting_scan') {
      active_count += 1;
      awaiting_scan_count += 1;
    } else if (j.status === 'running' || j.status === 'pending') {
      active_count += 1;
    } else if (j.status === 'failed') {
      failed_count += 1;
    } else {
      pending_count += 1;
    }
  }

  return {
    latestByGame,
    succeeded_count,
    active_count,
    awaiting_scan_count,
    failed_count,
    pending_count,
  };
}
