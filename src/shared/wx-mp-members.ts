/**
 * 微信公众平台（MP）全权限项目成员批量扫码授权协议与纯函数工具。
 *
 * 微信小游戏（appServiceType=4）权限分为两层（均已实机逆向验真）：
 *
 * 【第 1 层】项目成员基础身份（mp.weixin.qq.com/wxamp/user/managev2）：
 *   - 1: 运营者（管理、推广、设置、版本提审/发布，含体验版）
 *   - 2: 开发者（开发模块权限，含微信开发者工具上传与体验版）
 *   - 4: 数据分析者（基础分析）（统计模块查看权限，含体验版）
 *   - 全选 = 1 | 2 | 4 = 7（超级管理员微信硬限每游 1 人且单号最多 5 款）
 *
 * 【第 2 层】功能权限管理（mp.weixin.qq.com/wxamp/subApp/game/minigame/functionPermission → gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/*）：
 *   - 1  (openmp_minigame_base_mgr): 基础页面（默认）
 *   - 2  (openmp_minigame_commercialization_manager): 商业化（虚拟支付、RTA、CPS、一包多发、收入分析、商业化工具箱等）
 *   - 4  (openmp_minigame_illegal_manager): 违规处理（违规记录、主体信用分、账号申诉等）
 *   - 8  (openmp_minigame_fund_mgr): 资金操作（充值、提现、消费、出资配置等）
 *   - 16 (openmp_minigame_inner_admin): 功能权限管理员（可访问 MP 全局任意页面，并管理项目成员功能权限；每游最多 4 个）
 *   - 全量页面 = 1 | 2 | 4 | 8 = 15；全权限最高档 = 1 | 2 | 4 | 8 | 16 = 31（优先授「功能权限管理员」，若满 4 人上限则自动降级授满全部 4 项功能页面权限）
 */

export const WX_MP_ROLE_OPERATOR = 1;
export const WX_MP_ROLE_DEVELOPER = 2;
export const WX_MP_ROLE_DATA_ANALYST = 4;
export const WX_MP_FULL_AUTHORITY_MASK =
  WX_MP_ROLE_OPERATOR | WX_MP_ROLE_DEVELOPER | WX_MP_ROLE_DATA_ANALYST; // 7

export const WX_MP_FUNC_ROLE_MP_ADMIN = 'openmp_minigame_mp_admin';
export const WX_MP_FUNC_ROLE_INNER_ADMIN = 'openmp_minigame_inner_admin';
export const WX_MP_FUNC_ROLE_BASE = 'openmp_minigame_base_mgr';
export const WX_MP_FUNC_ROLE_COMMERCIAL = 'openmp_minigame_commercialization_manager';
export const WX_MP_FUNC_ROLE_ILLEGAL = 'openmp_minigame_illegal_manager';
export const WX_MP_FUNC_ROLE_FUND = 'openmp_minigame_fund_mgr';

export const WX_MP_FUNC_BIT_BASE = 1;
export const WX_MP_FUNC_BIT_COMMERCIAL = 2;
export const WX_MP_FUNC_BIT_ILLEGAL = 4;
export const WX_MP_FUNC_BIT_FUND = 8;
export const WX_MP_FUNC_BIT_INNER_ADMIN = 16;

export const WX_MP_FUNC_ALL_PAGES_MASK =
  WX_MP_FUNC_BIT_BASE | WX_MP_FUNC_BIT_COMMERCIAL | WX_MP_FUNC_BIT_ILLEGAL | WX_MP_FUNC_BIT_FUND; // 15

export const WX_MP_FUNC_FULL_MASK = WX_MP_FUNC_ALL_PAGES_MASK | WX_MP_FUNC_BIT_INNER_ADMIN; // 31

export interface WxMpRoleOption {
  bit: number;
  key: 'operator' | 'developer' | 'data_analyst';
  label: string;
  description: string;
}

export interface WxMpFuncPermissionOption {
  bit: number;
  roleKey: string;
  label: string;
  description: string;
  required?: boolean;
  isAdminRole?: boolean;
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

export const WX_MP_FUNC_PERMISSION_OPTIONS: WxMpFuncPermissionOption[] = [
  {
    bit: WX_MP_FUNC_BIT_INNER_ADMIN,
    roleKey: WX_MP_FUNC_ROLE_INNER_ADMIN,
    label: '功能权限管理员（最高权限・推荐）',
    description: '可访问 MP 全局所有页面，并可给其他项目成员配置功能权限（微信限每游最多 4 人，超限时自动兜底授满下方全部 4 项）',
    isAdminRole: true,
  },
  {
    bit: WX_MP_FUNC_BIT_BASE,
    roleKey: WX_MP_FUNC_ROLE_BASE,
    label: '基础页面',
    description: '默认权限，可访问 MP 非敏感页面',
    required: true,
  },
  {
    bit: WX_MP_FUNC_BIT_COMMERCIAL,
    roleKey: WX_MP_FUNC_ROLE_COMMERCIAL,
    label: '商业化',
    description: '虚拟支付、流量主/商业化工具箱、RTA 投放、CPS 合作、一包多发、收入分析等',
  },
  {
    bit: WX_MP_FUNC_BIT_ILLEGAL,
    roleKey: WX_MP_FUNC_ROLE_ILLEGAL,
    label: '违规处理',
    description: '违规记录、主体信用分、账号申诉等异常处理页面',
  },
  {
    bit: WX_MP_FUNC_BIT_FUND,
    roleKey: WX_MP_FUNC_ROLE_FUND,
    label: '资金操作',
    description: '现金充值、提现、消费、红包与出资配置等资金管理功能',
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
  target_func_permission: number;
  granted_func_permission: number;
  func_permission_note: string;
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
  func_permission_mask: number;
  scope_mode: WxMpMemberScopeMode;
  target_games: string[];
  created_at: number;
  updated_at: number;
  jobs: WxMpMemberJobRecord[];
  succeeded_count: number;
  func_pending_count: number;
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

export function normalizeFuncPermissionMask(raw?: unknown): number {
  if (raw === 0 || raw === '0') return 0;
  if (Array.isArray(raw)) {
    if (raw.length === 0) return 0;
    let mask = 0;
    for (const v of raw) {
      const n = Number(v);
      if (
        n === WX_MP_FUNC_BIT_BASE ||
        n === WX_MP_FUNC_BIT_COMMERCIAL ||
        n === WX_MP_FUNC_BIT_ILLEGAL ||
        n === WX_MP_FUNC_BIT_FUND ||
        n === WX_MP_FUNC_BIT_INNER_ADMIN
      ) {
        mask |= n;
      }
    }
    if (mask === 0) return 0;
    if (mask & WX_MP_FUNC_BIT_INNER_ADMIN) return WX_MP_FUNC_FULL_MASK;
    return mask | WX_MP_FUNC_BIT_BASE;
  }
  if (raw === undefined || raw === null || raw === '') {
    return WX_MP_FUNC_FULL_MASK;
  }
  const n = Number(raw);
  if (Number.isFinite(n)) {
    if (n <= 0) return 0;
    const masked = Math.trunc(n) & WX_MP_FUNC_FULL_MASK;
    if (masked === 0) return WX_MP_FUNC_FULL_MASK;
    if (masked & WX_MP_FUNC_BIT_INNER_ADMIN) return WX_MP_FUNC_FULL_MASK;
    return masked | WX_MP_FUNC_BIT_BASE;
  }
  return WX_MP_FUNC_FULL_MASK;
}

export function funcPermissionMaskToBits(mask: number): number[] {
  const m = normalizeFuncPermissionMask(mask);
  if (m <= 0) return [];
  const out: number[] = [];
  if (m & WX_MP_FUNC_BIT_INNER_ADMIN) out.push(WX_MP_FUNC_BIT_INNER_ADMIN);
  if (m & WX_MP_FUNC_BIT_BASE) out.push(WX_MP_FUNC_BIT_BASE);
  if (m & WX_MP_FUNC_BIT_COMMERCIAL) out.push(WX_MP_FUNC_BIT_COMMERCIAL);
  if (m & WX_MP_FUNC_BIT_ILLEGAL) out.push(WX_MP_FUNC_BIT_ILLEGAL);
  if (m & WX_MP_FUNC_BIT_FUND) out.push(WX_MP_FUNC_BIT_FUND);
  return out;
}

export function funcRoleKeysToMask(roleKeys: string[]): number {
  let mask = 0;
  for (const key of roleKeys || []) {
    if (key === WX_MP_FUNC_ROLE_MP_ADMIN || key === WX_MP_FUNC_ROLE_INNER_ADMIN) {
      return WX_MP_FUNC_FULL_MASK;
    }
    if (key === WX_MP_FUNC_ROLE_BASE) mask |= WX_MP_FUNC_BIT_BASE;
    else if (key === WX_MP_FUNC_ROLE_COMMERCIAL) mask |= WX_MP_FUNC_BIT_COMMERCIAL;
    else if (key === WX_MP_FUNC_ROLE_ILLEGAL) mask |= WX_MP_FUNC_BIT_ILLEGAL;
    else if (key === WX_MP_FUNC_ROLE_FUND) mask |= WX_MP_FUNC_BIT_FUND;
  }
  return mask;
}

export function funcMaskToPageRoleKeys(mask: number): string[] {
  const m = normalizeFuncPermissionMask(mask);
  if (m <= 0) return [];
  const keys: string[] = [WX_MP_FUNC_ROLE_BASE];
  if (m & WX_MP_FUNC_BIT_COMMERCIAL) keys.push(WX_MP_FUNC_ROLE_COMMERCIAL);
  if (m & WX_MP_FUNC_BIT_ILLEGAL) keys.push(WX_MP_FUNC_ROLE_ILLEGAL);
  if (m & WX_MP_FUNC_BIT_FUND) keys.push(WX_MP_FUNC_ROLE_FUND);
  return keys;
}

export function formatFuncPermissionLabels(mask: number): string[] {
  const m = Number(mask || 0) & WX_MP_FUNC_FULL_MASK;
  if (m <= 0) return [];
  if (m & WX_MP_FUNC_BIT_INNER_ADMIN) {
    return ['功能权限管理员（全局页面+权限管理）'];
  }
  const labels: string[] = [];
  if (m & WX_MP_FUNC_BIT_BASE) labels.push('基础页面');
  if (m & WX_MP_FUNC_BIT_COMMERCIAL) labels.push('商业化');
  if (m & WX_MP_FUNC_BIT_ILLEGAL) labels.push('违规处理');
  if (m & WX_MP_FUNC_BIT_FUND) labels.push('资金操作');
  return labels;
}

export function isFuncPermissionSatisfied(
  grantedMask: number,
  targetMask: number,
  note?: string,
): boolean {
  const target = normalizeFuncPermissionMask(targetMask);
  if (target <= 0) return true;
  const granted = Number(grantedMask || 0) & WX_MP_FUNC_FULL_MASK;
  if (granted & WX_MP_FUNC_BIT_INNER_ADMIN) return true;
  if ((granted & target) === target) return true;
  // 若目标为「功能权限管理员」但该游戏已达微信 4 人上限，系统已自动降级授满全部 4 项功能页面权限
  if (
    (target & WX_MP_FUNC_BIT_INNER_ADMIN) !== 0 &&
    (granted & WX_MP_FUNC_ALL_PAGES_MASK) === WX_MP_FUNC_ALL_PAGES_MASK &&
    /已满\s*4|满\s*4|上限|降级/.test(String(note || ''))
  ) {
    return true;
  }
  return false;
}

export function isMemberJobFullySatisfied(
  job: Pick<
    WxMpMemberJobRecord,
    'status' | 'already_bound_role' | 'granted_authority' | 'granted_func_permission' | 'func_permission_note'
  >,
  targetAuthority: number,
  targetFuncMask: number,
): boolean {
  if (job.status !== 'succeeded') return false;
  if (job.already_bound_role === 'admin') return true;
  const authMask = normalizeAuthorityMask(targetAuthority);
  if ((Number(job.granted_authority || 0) & authMask) !== authMask) return false;
  return isFuncPermissionSatisfied(
    Number(job.granted_func_permission || 0),
    targetFuncMask,
    job.func_permission_note,
  );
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
  opts?: { targetAuthority?: number; targetFuncPermission?: number },
): {
  latestByGame: Map<string, WxMpMemberJobRecord>;
  succeeded_count: number;
  func_pending_count: number;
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
  const checkFunc = opts?.targetFuncPermission !== undefined;
  const targetAuthority = normalizeAuthorityMask(opts?.targetAuthority);
  const targetFuncPermission = checkFunc ? normalizeFuncPermissionMask(opts?.targetFuncPermission) : 0;

  let succeeded_count = 0;
  let func_pending_count = 0;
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
    if (j.status === 'succeeded') {
      if (!checkFunc || isMemberJobFullySatisfied(j, targetAuthority, targetFuncPermission)) {
        succeeded_count += 1;
      } else {
        func_pending_count += 1;
      }
    } else if (j.status === 'awaiting_scan') {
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
    func_pending_count,
    active_count,
    awaiting_scan_count,
    failed_count,
    pending_count,
  };
}
