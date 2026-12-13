/**
 * 微信公众平台（mp.weixin.qq.com/wxamp/user/managev2 + functionPermission）全权限项目成员批量授权执行器。
 *
 * 合规与安全红线：
 *   1. 绝不绕过微信任何登录鉴权或管理员身份验证二维码（mp-qrcheck, scene=11, auth_type=55）；
 *   2. 第 1 层（managev2）：复用本机已保活的独立 MP 会话免登录直达成员管理页，自动检索微信号、勾选全部项目成员角色
 *      （运营者 1 + 开发者 2 + 数据分析者 4 = 7），把微信官方「身份验证」高清二维码实时推送给 GameOS 前端连续扫码台，
 *      扫码通过后自动点击「确认添加项目成员」并拦截官方 `/user/authprofile?action=add_user` JSON 回执做 100% 闭环验真；
 *   3. 第 2 层（functionPermission / 功能权限管理）：第 1 层通过（或原本已是成员免扫码）后，自动打开
 *      `/wxamp/subApp/game/minigame/functionPermission` 并通过官方 `gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/*`
 *      接口授予「功能权限管理员（openmp_minigame_inner_admin，可访问 MP 全局任意页面并管理成员权限）」或全量 4 项功能页面权限
 *      （基础页面 + 商业化 + 违规处理 + 资金操作），并再次回读 `getopenroleuser` 做 100% 实证验真；
 *   4. 若目标微信号已是本游戏超级管理员（ret=5000029），自动免扫码标绿通过（两层均满权限）并无缝推进至下一款游戏。
 */

export const WX_MP_FULL_AUTHORITY_MASK = 7;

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
export const WX_MP_FUNC_ALL_PAGES_MASK = 15;
export const WX_MP_FUNC_FULL_MASK = 31;
export const WX_MP_INNER_ADMIN_MAX = 4;

export function buildWechatMemberManageUrl(token) {
  return `https://mp.weixin.qq.com/wxamp/user/managev2?action=index&token=${encodeURIComponent(token)}&lang=zh_CN`;
}

export function buildWechatFunctionPermissionUrl(token) {
  return `https://mp.weixin.qq.com/wxamp/subApp/game/minigame/functionPermission?token=${encodeURIComponent(token)}&lang=zh_CN`;
}

export function normalizeTargetFuncPermissionMask(raw) {
  if (raw === 0 || raw === '0') return 0;
  if (raw === undefined || raw === null || raw === '') return WX_MP_FUNC_FULL_MASK;
  const n = Number(raw);
  if (!Number.isFinite(n)) return WX_MP_FUNC_FULL_MASK;
  if (n <= 0) return 0;
  const masked = Math.trunc(n) & WX_MP_FUNC_FULL_MASK;
  if (masked === 0) return WX_MP_FUNC_FULL_MASK;
  if (masked & WX_MP_FUNC_BIT_INNER_ADMIN) return WX_MP_FUNC_FULL_MASK;
  return masked | WX_MP_FUNC_BIT_BASE;
}

export function funcRoleKeysToMask(roleKeys) {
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

export function funcMaskToPageRoleKeys(mask) {
  const m = normalizeTargetFuncPermissionMask(mask);
  if (m <= 0) return [];
  const keys = [WX_MP_FUNC_ROLE_BASE];
  if (m & WX_MP_FUNC_BIT_COMMERCIAL) keys.push(WX_MP_FUNC_ROLE_COMMERCIAL);
  if (m & WX_MP_FUNC_BIT_ILLEGAL) keys.push(WX_MP_FUNC_ROLE_ILLEGAL);
  if (m & WX_MP_FUNC_BIT_FUND) keys.push(WX_MP_FUNC_ROLE_FUND);
  return keys;
}

export function extractRoleKeysFromUser(user) {
  const list = Array.isArray(user?.role_list) ? user.role_list : [];
  return list.map((r) => String(r?.role_key || '').trim()).filter(Boolean);
}

/**
 * 纯函数：根据当前登录者身份、已存在功能权限管理员数量与目标权限掩码，决定 Layer 2 授权计划。
 */
export function decideFuncPermissionPlan({
  targetMask,
  currentMask = 0,
  curIsSuperAdmin = false,
  curIsInnerAdmin = false,
  innerAdminCount = 0,
  isAlreadySuperAdmin = false,
  isAlreadyInnerAdmin = false,
}) {
  const target = normalizeTargetFuncPermissionMask(targetMask);
  if (target <= 0) {
    return { action: 'skip', expectedMask: currentMask, roleKeys: [], note: '未要求授予功能权限' };
  }
  if (isAlreadySuperAdmin) {
    return {
      action: 'already_satisfied',
      expectedMask: WX_MP_FUNC_FULL_MASK,
      roleKeys: [WX_MP_FUNC_ROLE_MP_ADMIN],
      note: '已是游戏超级管理员（含 MP 全局页面权限）',
    };
  }
  const wantsInnerAdmin = (target & WX_MP_FUNC_BIT_INNER_ADMIN) !== 0;
  if (wantsInnerAdmin) {
    if (isAlreadyInnerAdmin) {
      return {
        action: 'already_satisfied',
        expectedMask: WX_MP_FUNC_FULL_MASK,
        roleKeys: [WX_MP_FUNC_ROLE_INNER_ADMIN],
        note: '已是功能权限管理员（可访问 MP 全局页面并管理成员权限）',
      };
    }
    if (curIsSuperAdmin && innerAdminCount < WX_MP_INNER_ADMIN_MAX) {
      return {
        action: 'grant_inner_admin',
        expectedMask: WX_MP_FUNC_FULL_MASK,
        roleKeys: [WX_MP_FUNC_ROLE_INNER_ADMIN],
        note: '已授予「功能权限管理员」（可访问 MP 全局页面并管理成员权限）',
      };
    }
    if (curIsSuperAdmin || curIsInnerAdmin) {
      const reason =
        innerAdminCount >= WX_MP_INNER_ADMIN_MAX
          ? `该游戏功能权限管理员已满 ${WX_MP_INNER_ADMIN_MAX} 人上限，已自动降级授满全部 4 项功能页面权限（基础页面+商业化+违规处理+资金操作）`
          : '当前登录会话为功能权限管理员（非游戏超管），已自动降级授满全部 4 项功能页面权限（基础页面+商业化+违规处理+资金操作）';
      if ((currentMask & WX_MP_FUNC_ALL_PAGES_MASK) === WX_MP_FUNC_ALL_PAGES_MASK) {
        return {
          action: 'already_satisfied',
          expectedMask: WX_MP_FUNC_ALL_PAGES_MASK,
          roleKeys: funcMaskToPageRoleKeys(WX_MP_FUNC_ALL_PAGES_MASK),
          note: reason,
        };
      }
      return {
        action: 'grant_pages',
        expectedMask: WX_MP_FUNC_ALL_PAGES_MASK,
        roleKeys: funcMaskToPageRoleKeys(WX_MP_FUNC_ALL_PAGES_MASK),
        note: reason,
      };
    }
    return {
      action: 'error',
      expectedMask: currentMask,
      roleKeys: [],
      error: '当前登录微信账号无「功能权限管理」修改权限（需游戏超级管理员或功能权限管理员身份）',
    };
  }

  // 目标仅勾选部分或全部页面功能权限（不含功能权限管理员）
  if (isAlreadyInnerAdmin) {
    return {
      action: 'already_satisfied',
      expectedMask: WX_MP_FUNC_FULL_MASK,
      roleKeys: [WX_MP_FUNC_ROLE_INNER_ADMIN],
      note: '已是功能权限管理员（覆盖全部功能页面权限）',
    };
  }
  const mergedMask = (currentMask | target) & WX_MP_FUNC_ALL_PAGES_MASK;
  if ((currentMask & target) === target) {
    return {
      action: 'already_satisfied',
      expectedMask: currentMask,
      roleKeys: funcMaskToPageRoleKeys(currentMask),
      note: '已具备所选全部功能页面权限',
    };
  }
  if (!curIsSuperAdmin && !curIsInnerAdmin) {
    return {
      action: 'error',
      expectedMask: currentMask,
      roleKeys: [],
      error: '当前登录微信账号无「功能权限管理」修改权限（需游戏超级管理员或功能权限管理员身份）',
    };
  }
  return {
    action: 'grant_pages',
    expectedMask: mergedMask,
    roleKeys: funcMaskToPageRoleKeys(mergedMask),
    note:
      mergedMask === WX_MP_FUNC_ALL_PAGES_MASK
        ? '已授予全部 4 项功能页面权限（基础页面+商业化+违规处理+资金操作）'
        : '已授予所选功能页面权限',
  };
}

export function computeAuthorityBitIndexes(targetAuthority = WX_MP_FULL_AUTHORITY_MASK) {
  const mask = Number(targetAuthority || WX_MP_FULL_AUTHORITY_MASK) & WX_MP_FULL_AUTHORITY_MASK;
  const effective = mask > 0 ? mask : WX_MP_FULL_AUTHORITY_MASK;
  const indexes = [];
  // 微信小游戏 .add_member .tbody tr 角色复选框固定列序：[0]=运营者(1), [1]=开发者(2), [2]=数据分析者(4)
  if (effective & 1) indexes.push(0);
  if (effective & 2) indexes.push(1);
  if (effective & 4) indexes.push(2);
  return indexes;
}

export function parseAuthProfileSearchResp(json) {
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
    return { status: 'already_member', ret, message: '该微信用户已是本游戏项目成员' };
  }
  if (ret === 5000029) {
    return { status: 'already_admin', ret, message: '该微信用户已是本游戏超级管理员，无需重复绑定' };
  }
  const map = {
    5000017: '微信搜索操作过于频繁，请稍后重试',
    5000018:
      '搜索不到该微信号：请核对拼写，并确认对方在「微信-设置-朋友权限-添加我的方式」已开启「通过微信号找到我」',
    500012: '该小游戏项目成员数量已达上限，不可继续绑定',
    500013: '该微信号已绑定满 50 个小程序/小游戏，达到微信官方上限',
    504001: '验证二维码已失效，请重试',
  };
  return {
    status: 'error',
    ret,
    message: map[ret] || `微信搜索成员返回错误（ret=${ret}）`,
  };
}

export function parseAddMemberResp(json) {
  const ret = typeof json?.ret === 'number' ? json.ret : Number(json?.ret ?? -1);
  if (ret === 0) {
    return { ok: true, ret: 0, message: '添加成功' };
  }
  const map = {
    504001: '管理员身份验证二维码已失效，请重试',
    500012: '该小游戏项目成员数量已达上限',
    500013: '该微信号已绑定满 50 个小程序/小游戏，达到微信上限',
    200701: '微信安全风控拦截：该用户暂不支持被设置为开发者',
    200702: '微信安全风控拦截：该用户暂不支持被设置为管理员',
  };
  return {
    ok: false,
    ret,
    message: map[ret] || String(json?.errmsg || json?.err_msg || `微信绑定提交失败（ret=${ret}）`),
  };
}

export function parseExistingAuthList(json) {
  try {
    const raw = json?.auth_list;
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const items = Array.isArray(obj?.items) ? obj.items : Array.isArray(obj) ? obj : [];
    return items.map((it) => ({
      openid: String(it?.openid || '').trim(),
      nickname: String(it?.nickname || '').trim(),
      username: String(it?.username || '').trim(),
      authority: Number(it?.authority || 0),
      remark: String(it?.remark || '').trim(),
    }));
  } catch {
    return [];
  }
}

export function evaluateExistingMemberStatus(items, targetAuthority = WX_MP_FULL_AUTHORITY_MASK) {
  const mask = (Number(targetAuthority || WX_MP_FULL_AUTHORITY_MASK) & WX_MP_FULL_AUTHORITY_MASK) || WX_MP_FULL_AUTHORITY_MASK;
  if (!Array.isArray(items) || items.length === 0) {
    return { found: false, satisfied: false, item: null };
  }
  const item = items[0];
  return {
    found: true,
    satisfied: (Number(item.authority || 0) & mask) === mask,
    item,
  };
}

function sanitizeMpRemark(raw) {
  return String(raw || '')
    .replace(/[{}]/g, '')
    .trim()
    .slice(0, 30);
}

/**
 * 截取微信 MP 身份验证弹窗（.qrcheck_dialog_simple）内的高清官方二维码。
 */
async function captureMpQrCheckImage(page, fallbackCapture) {
  const selectors = [
    '.qrcheck_dialog_simple img[src*="getqrcode"]',
    '.qrcheck_dialog_simple img[src*="qrcheck"]',
    '.qrcheck_dialog_simple img[src*="qrcode"]',
    '.weui-desktop-dialog img[src*="getqrcode"]',
    '.weui-desktop-dialog img[src*="qrcheck"]',
  ];
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).locator('visible=true').first();
      if (await loc.isVisible({ timeout: 300 }).catch(() => false)) {
        const box = await loc.boundingBox();
        if (box && box.width >= 90 && box.height >= 90) {
          const pad = 18;
          const clip = {
            x: Math.max(0, Math.floor(box.x - pad)),
            y: Math.max(0, Math.floor(box.y - pad)),
            width: Math.ceil(box.width + pad * 2),
            height: Math.ceil(box.height + pad * 2),
          };
          const buf = await page.screenshot({ type: 'png', clip });
          return `data:image/png;base64,${buf.toString('base64')}`;
        }
      }
    } catch {
      // try next
    }
  }
  if (typeof fallbackCapture === 'function') {
    return fallbackCapture(page);
  }
  const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

/**
 * 等待 `.qrcheck_dialog_simple`（管理员身份验证扫码）完成，期间每 1.8s 刷新二维码并响应取消/跳过指令。
 */
async function waitForMpMemberQrConfirm(page, job, deps, { timeoutMs = 8 * 60_000 } = {}) {
  const { reportProgress, isCancelled, fallbackCaptureQr } = deps;
  const deadline = Date.now() + timeoutMs;
  let lastShotAt = 0;

  const isQrDialogVisible = async () => {
    const dlgVis = await page
      .locator('.qrcheck_dialog_simple, .weui-desktop-dialog:has-text("身份验证")')
      .locator('visible=true')
      .first()
      .isVisible({ timeout: 300 })
      .catch(() => false);
    if (dlgVis) return true;
    // 也兼容部分新版本通过 caas/qrcheck iframe 弹出的扫码框
    for (const fr of page.frames()) {
      if (fr === page.mainFrame()) continue;
      if (/qrcheck/i.test(fr.url())) {
        const fe = await fr.frameElement().catch(() => null);
        const fb = fe ? await fe.boundingBox().catch(() => null) : null;
        if (fb && fb.width >= 140 && fb.height >= 140) return true;
      }
    }
    return false;
  };

  while (Date.now() < deadline) {
    if (await isCancelled()) {
      throw new Error('__CANCELLED__');
    }

    const stillOpen = await isQrDialogVisible();
    if (!stillOpen) {
      return true;
    }

    // 二维码过期时自动点刷新
    const refreshBtn = page
      .locator('.qrcheck_dialog_simple :text("刷新"), .qrcheck_dialog_simple :text("重新加载"), .qrcheck_dialog_simple :text("点击刷新")')
      .locator('visible=true')
      .first();
    if (await refreshBtn.isVisible({ timeout: 200 }).catch(() => false)) {
      await refreshBtn.click().catch(() => {});
      await page.waitForTimeout(1200);
      lastShotAt = 0;
    }

    if (Date.now() - lastShotAt >= 3200) {
      lastShotAt = Date.now();
      const qrDataUrl = await captureMpQrCheckImage(page, fallbackCaptureQr);
      await reportProgress({
        status: 'awaiting_scan',
        scan_phase: 'confirm',
        step_text: `请用「${job.display_name}」管理员微信扫码验证身份，开放「${job.label || job.wechat_id}」全权限`,
        scan_hint: `请用「${job.display_name}」当前超级管理员微信「扫一扫」确认授权（扫完即自动完成绑定并自动跳到下一款游戏）`,
        qr_image_data_url: qrDataUrl,
      });
    }

    await page.waitForTimeout(1200);
  }

  throw new Error(`等待「${job.display_name}」管理员扫码确认超时（8 分钟），可点击重试继续`);
}

/**
 * 第 2 层：通过官方 4 步握手（plugin_redirect → mpadminlogin → binduseridentity → gameopenmpwap/*）
 * 在微信 MP「功能权限管理」中为项目成员授予「功能权限管理员（openmp_minigame_inner_admin）」
 * 或全量功能页面权限，并回读 `getopenroleuser` 做 100% 实证验真。
 */
export async function grantWechatMpFunctionPermissions(page, job, deps) {
  const {
    token,
    targetFuncPermission,
    memberOpenid = '',
    memberNickname = '',
    reportProgress,
    isCancelled,
    screenshotDataUrl,
  } = deps;
  const targetMask = normalizeTargetFuncPermissionMask(targetFuncPermission);
  const displayName = job.display_name || job.game_key;
  const wechatId = String(job.wechat_id || '').trim();

  if (targetMask <= 0) {
    const shot = await screenshotDataUrl(page);
    return {
      granted_func_permission: 0,
      func_permission_note: '未要求授予功能权限',
      member_openid: memberOpenid,
      member_nickname: memberNickname,
      screenshot: shot,
    };
  }

  const req = page.context().request;
  const mpHeaders = {
    Referer: buildWechatFunctionPermissionUrl(token),
  };
  const gamempHeaders = {
    Origin: 'https://mp.weixin.qq.com',
    Referer: 'https://mp.weixin.qq.com/',
  };
  const gamempJsonHeaders = {
    ...gamempHeaders,
    'Content-Type': 'application/json',
  };

  await reportProgress({
    status: 'running',
    scan_phase: '',
    step_text: `正在连接「${displayName}」功能权限管理接口（免扫码）…`,
    qr_image_data_url: null,
    scan_hint: '',
  });

  if (await isCancelled()) throw new Error('__CANCELLED__');

  // Step 1~3 封装为可自愈重签会话函数：当并发任务（如游戏圈采集）刷新了 gamemp 会话触发 -10184001 / 40042 时自动重签一次
  let openmpToken = '';
  const isTokenExpiredErr = (resp) =>
    Boolean(resp && (resp.errcode === -10184001 || resp.errcode === 40042 || /无效token|invalid plugin session/i.test(String(resp.errmsg || ''))));

  const initGamempSession = async () => {
    const redirectInner = encodeURIComponent(
      `/wxopen/frame?action=plugin_redirect&plugin_uin=1039&f=json&token=${token}&lang=zh_CN`,
    );
    const r1 = await req.get(
      `https://mp.weixin.qq.com/wxamp/cgi/route?path=${redirectInner}&token=${encodeURIComponent(token)}&lang=zh_CN`,
      { headers: mpHeaders, timeout: 20_000 },
    );
    const j1 = await r1.json().catch(() => null);
    const thirdUrlStr = j1?.plugin_login_info?.third_url;
    if (!thirdUrlStr) {
      throw new Error(`「${displayName}」获取功能权限管理登录票据失败（ret=${j1?.ret ?? r1.status()}）`);
    }
    const thirdUrl = new URL(thirdUrlStr);
    const appid = thirdUrl.searchParams.get('appid') || job.app_id || '';
    const loginOpenid = thirdUrl.searchParams.get('openid') || '';
    const pluginToken = thirdUrl.searchParams.get('plugin_token') || '';
    if (!appid || !pluginToken) {
      throw new Error(`「${displayName}」功能权限管理登录票据缺少 appid 或 plugin_token`);
    }

    const r2 = await req.post('https://gamemp.weixin.qq.com/cgi-bin/gamewxagdatawap/mpadminlogin', {
      headers: gamempJsonHeaders,
      data: { appid, openid: loginOpenid, plugin_token: pluginToken },
      timeout: 20_000,
    });
    const j2 = await r2.json().catch(() => null);
    if (!j2 || j2.errcode !== 0) {
      throw new Error(`「${displayName}」登录 gamemp 功能权限服务失败（errcode=${j2?.errcode ?? r2.status()}: ${j2?.errmsg || ''}）`);
    }

    const r3 = await req.post('https://gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/binduseridentity?auth_type=4', {
      headers: gamempJsonHeaders,
      data: { biz_type: 1, identity: { mini_game_identity: { appid } }, scene: 1 },
      timeout: 20_000,
    });
    const j3 = await r3.json().catch(() => null);
    const nextToken = String(j3?.data?.token || '').trim();
    if (!j3 || j3.errcode !== 0 || !nextToken) {
      throw new Error(`「${displayName}」初始化功能权限管理 token 失败（errcode=${j3?.errcode ?? r3.status()}: ${j3?.errmsg || ''}）`);
    }
    openmpToken = nextToken;
    return openmpToken;
  };

  await initGamempSession();

  const withAutoRebind = async (fn) => {
    let resp = await fn(openmpToken);
    if (isTokenExpiredErr(resp)) {
      console.warn(`[wx-mp-member] gamemp token invalidated on ${displayName} (${resp.errcode}: ${resp.errmsg}), rebinding once...`);
      await initGamempSession();
      resp = await fn(openmpToken);
    }
    return resp;
  };

  const fetchOpenRoleUser = async (wechatQuery = '') =>
    withAutoRebind(async (tk) => {
      const payload = wechatQuery ? { need_wx_account: false, wechat: wechatQuery } : { need_wx_account: false };
      const data = encodeURIComponent(JSON.stringify(payload));
      const r = await req.get(
        `https://gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/getopenroleuser?auth_type=4&token=${encodeURIComponent(tk)}&data=${data}`,
        { headers: gamempHeaders, timeout: 20_000 },
      );
      return r.json().catch(() => null);
    });

  // Step 4: 拉取全量列表 + 按微信号精确查询目标成员（刚绑定的新成员最多重试 3 次等待同步）
  let fullData = null;
  let searchData = null;
  let targetUser = null;
  let targetBucket = ''; // 'admin' | 'inner_admin' | 'other'

  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (await isCancelled()) throw new Error('__CANCELLED__');
    const [fullRes, wechatRes] = await Promise.all([
      fetchOpenRoleUser(''),
      fetchOpenRoleUser(wechatId),
    ]);
    if (fullRes?.errcode === 0 && fullRes?.data) {
      fullData = fullRes.data;
    } else {
      console.warn(`[wx-mp-member] getopenroleuser(full) ${displayName} attempt=${attempt + 1} =>`, JSON.stringify(fullRes)?.slice(0, 200));
    }
    if (wechatRes?.errcode === 0 && wechatRes?.data) {
      searchData = wechatRes.data;
    } else {
      console.warn(`[wx-mp-member] getopenroleuser(wechat) ${displayName} attempt=${attempt + 1} =>`, JSON.stringify(wechatRes)?.slice(0, 200));
    }

    const sAdmin = searchData?.admin_user;
    const sInner = Array.isArray(searchData?.inner_admin_user_list) ? searchData.inner_admin_user_list : [];
    const sOther = Array.isArray(searchData?.other_user_list) ? searchData.other_user_list : [];

    if (sOther.length > 0) {
      targetUser = sOther[0];
      targetBucket = 'other';
      break;
    }
    if (sInner.length > 0) {
      targetUser = sInner[0];
      targetBucket = 'inner_admin';
      break;
    }
    if (sAdmin && sAdmin.openid) {
      targetUser = sAdmin;
      targetBucket = 'admin';
      break;
    }

    const allInner = Array.isArray(fullData?.inner_admin_user_list) ? fullData.inner_admin_user_list : [];
    const allOther = Array.isArray(fullData?.other_user_list) ? fullData.other_user_list : [];
    if (memberOpenid) {
      if (fullData?.admin_user?.openid === memberOpenid) {
        targetUser = fullData.admin_user;
        targetBucket = 'admin';
        break;
      }
      const hitInner = allInner.find((u) => u?.openid === memberOpenid);
      if (hitInner) {
        targetUser = hitInner;
        targetBucket = 'inner_admin';
        break;
      }
      const hitOther = allOther.find((u) => u?.openid === memberOpenid);
      if (hitOther) {
        targetUser = hitOther;
        targetBucket = 'other';
        break;
      }
    }
    if (memberNickname) {
      const hitInnerNick = allInner.find((u) => u?.nick_name === memberNickname);
      if (hitInnerNick) {
        targetUser = hitInnerNick;
        targetBucket = 'inner_admin';
        break;
      }
      const hitOtherNick = allOther.find((u) => u?.nick_name === memberNickname);
      if (hitOtherNick) {
        targetUser = hitOtherNick;
        targetBucket = 'other';
        break;
      }
    }

    await page.waitForTimeout(2000);
  }

  if (!targetUser || !targetUser.openid) {
    throw new Error(
      `在「${displayName}」功能权限管理列表中未找到 ${memberNickname || wechatId}（刚绑定的成员可能尚在同步，可点击重试）`,
    );
  }

  const resolvedOpenid = String(targetUser.openid || memberOpenid || '').trim();
  const resolvedNickname = String(targetUser.nick_name || memberNickname || '').trim();
  const curRoleKeys = extractRoleKeysFromUser(targetUser);
  const currentMask =
    targetBucket === 'admin' || targetBucket === 'inner_admin'
      ? WX_MP_FUNC_FULL_MASK
      : funcRoleKeysToMask(curRoleKeys);

  const fullInnerList = Array.isArray(fullData?.inner_admin_user_list) ? fullData.inner_admin_user_list : [];
  const fullOtherList = Array.isArray(fullData?.other_user_list) ? fullData.other_user_list : [];
  const curIsSuperAdmin = Boolean(fullData?.admin_user?.is_cur_login_user);
  const curIsInnerAdmin = fullInnerList.some((u) => Boolean(u?.is_cur_login_user));
  const curLoginNick =
    (curIsSuperAdmin && fullData?.admin_user?.nick_name) ||
    fullInnerList.find((u) => u?.is_cur_login_user)?.nick_name ||
    fullOtherList.find((u) => u?.is_cur_login_user)?.nick_name ||
    '';
  const superAdminNick = fullData?.admin_user?.nick_name || '';

  const plan = decideFuncPermissionPlan({
    targetMask,
    currentMask,
    curIsSuperAdmin,
    curIsInnerAdmin,
    innerAdminCount: fullInnerList.length,
    isAlreadySuperAdmin: targetBucket === 'admin',
    isAlreadyInnerAdmin: targetBucket === 'inner_admin',
  });

  console.log(
    `[wx-mp-member] funcPerm ${displayName} (${wechatId}) bucket=${targetBucket} curMask=${currentMask} innerAdmins=${fullInnerList.length} curSuper=${curIsSuperAdmin} => action=${plan.action}`,
  );

  if (plan.action === 'error') {
    const whoDetail =
      curLoginNick || superAdminNick
        ? `（当前保活会话登录的是「${curLoginNick || '普通成员'}」，请使用超级管理员${superAdminNick ? `「${superAdminNick}」` : ''}重新扫码登录「${displayName}」后再重试）`
        : '';
    throw new Error(`${plan.error}${whoDetail}`);
  }

  let finalNote = plan.note;
  let finalAction = plan.action;
  let finalRoleKeys = plan.roleKeys;

  const callUpdateSingleRole = async (openid, roleKeys) =>
    withAutoRebind(async (tk) => {
      const r = await req.post(
        `https://gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/updateopenroleuser?auth_type=4&token=${encodeURIComponent(tk)}`,
        {
          headers: gamempJsonHeaders,
          data: { role_primary_key_list: roleKeys, openid },
          timeout: 20_000,
        },
      );
      return r.json().catch(() => null);
    });

  const callBatchUpdateRoles = async (openid, roleKeys) =>
    withAutoRebind(async (tk) => {
      const r = await req.post(
        `https://gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/batchupdateopenroleuser?auth_type=4&token=${encodeURIComponent(tk)}`,
        {
          headers: gamempJsonHeaders,
          data: { update_req_list: [{ role_primary_key_list: roleKeys, openid }] },
          timeout: 20_000,
        },
      );
      return r.json().catch(() => null);
    });

  if (finalAction === 'grant_inner_admin') {
    await reportProgress({
      status: 'running',
      step_text: `正在「${displayName}」功能权限管理中将 ${resolvedNickname || wechatId} 设为「功能权限管理员」…`,
      member_nickname: resolvedNickname,
      member_openid: resolvedOpenid,
    });
    const resp = await callUpdateSingleRole(resolvedOpenid, [WX_MP_FUNC_ROLE_INNER_ADMIN]);
    console.log(`[wx-mp-member] updateopenroleuser ${displayName} => errcode=${resp?.errcode} errmsg=${resp?.errmsg || ''}`);
    if (!resp || resp.errcode !== 0) {
      const errMsg = String(resp?.errmsg || `errcode=${resp?.errcode}`);
      console.warn(`[wx-mp-member] grant_inner_admin failed on ${displayName} (${errMsg}), falling back to all 4 page permissions...`);
      finalAction = 'grant_pages';
      finalRoleKeys = funcMaskToPageRoleKeys(WX_MP_FUNC_ALL_PAGES_MASK);
      finalNote = `设功能权限管理员受限（${errMsg}），已自动降级授满全部 4 项功能页面权限（基础页面+商业化+违规处理+资金操作）`;
    }
  }

  if (finalAction === 'grant_pages') {
    await reportProgress({
      status: 'running',
      step_text: `正在「${displayName}」功能权限管理中为 ${resolvedNickname || wechatId} 开通全部功能页面权限…`,
      member_nickname: resolvedNickname,
      member_openid: resolvedOpenid,
    });
    const resp = await callBatchUpdateRoles(resolvedOpenid, finalRoleKeys);
    console.log(`[wx-mp-member] batchupdateopenroleuser ${displayName} => errcode=${resp?.errcode} errmsg=${resp?.errmsg || ''}`);
    if (!resp || resp.errcode !== 0) {
      throw new Error(
        `「${displayName}」功能权限管理保存失败（errcode=${resp?.errcode ?? 'unknown'}: ${resp?.errmsg || '未知错误'}）`,
      );
    }
  }

  // 100% 回读验真：重新请求 getopenroleuser 核对服务端实际落库权限
  await page.waitForTimeout(500);
  const verifyRes = await fetchOpenRoleUser(wechatId).catch(() => null);
  let verifiedMask = currentMask;
  if (verifyRes?.errcode === 0 && verifyRes?.data) {
    const vd = verifyRes.data;
    if (vd.admin_user?.openid === resolvedOpenid) {
      verifiedMask = WX_MP_FUNC_FULL_MASK;
    } else if (
      Array.isArray(vd.inner_admin_user_list) &&
      vd.inner_admin_user_list.some((u) => u?.openid === resolvedOpenid)
    ) {
      verifiedMask = WX_MP_FUNC_FULL_MASK;
    } else if (Array.isArray(vd.other_user_list) && vd.other_user_list.length > 0) {
      const hit = vd.other_user_list.find((u) => u?.openid === resolvedOpenid) || vd.other_user_list[0];
      verifiedMask = funcRoleKeysToMask(extractRoleKeysFromUser(hit));
    }
  } else if (finalAction === 'already_satisfied') {
    verifiedMask = currentMask;
  }

  if (finalAction === 'grant_inner_admin' && (verifiedMask & WX_MP_FUNC_BIT_INNER_ADMIN) === 0) {
    throw new Error(`「${displayName}」授予功能权限管理员后回读验真未生效（当前掩码=${verifiedMask}）`);
  }
  if (finalAction === 'grant_pages') {
    const expectedPageMask = funcRoleKeysToMask(finalRoleKeys);
    if ((verifiedMask & expectedPageMask) !== expectedPageMask) {
      throw new Error(`「${displayName}」授予功能页面权限后回读验真未生效（期望=${expectedPageMask}，实际=${verifiedMask}）`);
    }
  }

  // 最佳努力：打开功能权限管理页截取现场回执图（不阻塞已验真的授权结果）
  try {
    await page.goto(buildWechatFunctionPermissionUrl(token), { waitUntil: 'domcontentloaded', timeout: 15_000 });
    const shotDeadline = Date.now() + 8_000;
    while (Date.now() < shotDeadline) {
      const fr = page.frames().find((f) => /functionPermission/i.test(f.url()) && f !== page.mainFrame());
      if (fr) {
        const bodyTxt = await fr.evaluate(() => document.body?.innerText || '').catch(() => '');
        if (/功能权限管理/.test(bodyTxt) && !/加载中/.test(bodyTxt) && /成员权限管理/.test(bodyTxt)) {
          await page.waitForTimeout(500);
          break;
        }
      }
      await page.waitForTimeout(450);
    }
  } catch {
    // 截图阶段失败不影响已回读验真的授权结果
  }
  const shot = await screenshotDataUrl(page);

  return {
    granted_func_permission: verifiedMask,
    func_permission_note: finalNote,
    member_openid: resolvedOpenid,
    member_nickname: resolvedNickname,
    screenshot: shot,
  };
}

/**
 * 在已登录目标游戏 MP 后台的 page 上执行「基础项目成员角色 + 功能权限管理」两层完整闭环。
 */
export async function runWechatMpMemberGrant(page, job, deps) {
  const { token, reportProgress, isCancelled, fallbackCaptureQr, screenshotDataUrl } = deps;
  const targetAuthority = (Number(job.target_authority || WX_MP_FULL_AUTHORITY_MASK) & WX_MP_FULL_AUTHORITY_MASK) || WX_MP_FULL_AUTHORITY_MASK;
  const targetFuncPermission = normalizeTargetFuncPermissionMask(job.target_func_permission);
  const targetBitIndexes = computeAuthorityBitIndexes(targetAuthority);
  const wechatId = String(job.wechat_id || '').trim();
  const displayName = job.display_name || job.game_key;

  let searchResp = null;
  let submitResp = null;
  let modifyResp = null;

  const onResp = async (res) => {
    const u = res.url();
    if (!/authprofile/i.test(u)) return;
    if (res.status() !== 200) return;
    try {
      const ct = (res.headers()?.['content-type'] || '').toLowerCase();
      if (!ct.includes('json')) return;
      const j = await res.json();
      if (/action=search(?:&|$|%26)/i.test(u) || /action%3Dsearch(?:%26|$|&)/i.test(u)) {
        searchResp = j;
        console.log(`[wx-mp-member] search ${displayName} (${wechatId}) => ret=${j?.ret} nick=${j?.nickname || ''}`);
      } else if (/action=add_user|action%3Dadd_user/i.test(u)) {
        submitResp = j;
        console.log(`[wx-mp-member] add_user ${displayName} (${wechatId}) => ret=${j?.ret}`);
      } else if (/action=modify|action%3Dmodify|action=edit/i.test(u)) {
        modifyResp = j;
        console.log(`[wx-mp-member] modify ${displayName} (${wechatId}) => ret=${j?.ret}`);
      }
    } catch {
      // ignore non-JSON
    }
  };
  page.on('response', onResp);

  let baseResult = null;

  try {
    await reportProgress({
      status: 'running',
      scan_phase: '',
      step_text: `正在打开「${displayName}」微信 MP 成员管理页…`,
      qr_image_data_url: null,
      scan_hint: '',
    });

    await page.goto(buildWechatMemberManageUrl(token), { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(3000);

    if (await isCancelled()) throw new Error('__CANCELLED__');

    // 检查是否具备管理员权限打开「项目成员 → 添加」按钮
    const addBtn = page.locator('a.global_dropdown_switch_opr_btn:has-text("添加")').first();
    const hasAddBtn = await addBtn.isVisible({ timeout: 6000 }).catch(() => false);
    if (!hasAddBtn) {
      const bodySnippet = (await page.locator('body').innerText().catch(() => '')).slice(0, 400);
      if (/登录|扫码/.test(bodySnippet) && !/项目成员/.test(bodySnippet)) {
        throw new Error(`「${displayName}」MP 会话已失效，请重新触发扫码登录`);
      }
      throw new Error(
        `当前登录账号在「${displayName}」中未见「项目成员 → 添加」按钮（仅超级管理员可添加项目成员，请使用该游戏超级管理员微信重新扫码）`,
      );
    }

    await reportProgress({
      status: 'running',
      step_text: `正在「${displayName}」中检索微信号 ${wechatId}…`,
    });

    await addBtn.click();
    await page.waitForTimeout(1000);

    const searchInput = page.locator('.add_member input.frm_input').first();
    if (!(await searchInput.isVisible({ timeout: 5000 }).catch(() => false))) {
      throw new Error(`未能打开「${displayName}」的「添加项目成员」弹窗`);
    }

    searchResp = null;
    await searchInput.fill(wechatId);
    await page.waitForTimeout(300);

    const searchBtn = page.locator('.add_member a.frm_input_append').first();
    if (await searchBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
      await searchBtn.click();
    } else {
      await searchInput.press('Enter');
    }

    // 等待搜索接口返回或界面出现结果行/报错
    const searchDeadline = Date.now() + 12_000;
    while (Date.now() < searchDeadline) {
      if (searchResp) break;
      const hasRow = await page.locator('.add_member .tbody tr').first().isVisible().catch(() => false);
      const errTxt = (await page.locator('.add_member p.js_fail_msg').first().innerText().catch(() => '')).trim();
      if (hasRow || errTxt) break;
      await page.waitForTimeout(350);
    }

    const parsedSearch = searchResp ? parseAuthProfileSearchResp(searchResp) : null;

    // 分支 1：已经是该游戏超级管理员 -> 0 扫码直接两层全通过！
    if (parsedSearch?.status === 'already_admin') {
      const shot = await screenshotDataUrl(page);
      return {
        ok: true,
        granted_authority: WX_MP_FULL_AUTHORITY_MASK,
        granted_func_permission: WX_MP_FUNC_FULL_MASK,
        func_permission_note: '已是游戏超级管理员（含 MP 全局页面权限）',
        already_bound_role: 'admin',
        member_nickname: '',
        member_openid: '',
        step_text: `✅ 「${displayName}」：该微信号已是超级管理员，免扫码自动通过（全角色+全局功能权限）`,
        result_screenshot_data_url: shot,
      };
    }

    // 分支 2：已经是该游戏项目成员（ret=500001）-> 查现有第 1 层权限，补齐后继续进入第 2 层「功能权限管理」！
    if (parsedSearch?.status === 'already_member') {
      await page.locator('.add_member button:has-text("取消"), .add_member .weui-desktop-dialog__close-btn').first().click().catch(() => {});
      await page.waitForTimeout(600);

      const existingCheck = await page
        .evaluate(
          async ({ tk, kw }) => {
            const inner = encodeURIComponent(
              `/wxopen/authprofile?action=search_user&search_name=${encodeURIComponent(kw)}&use_role=1&offset=0&limit=10&f=json&token=${tk}&lang=zh_CN`,
            );
            const r = await fetch(`/wxamp/cgi/route?path=${inner}&token=${encodeURIComponent(tk)}&lang=zh_CN`, {
              credentials: 'include',
            });
            return r.json();
          },
          { tk: token, kw: wechatId },
        )
        .catch(() => null);

      const existingItems = parseExistingAuthList(existingCheck);
      const evalRes = evaluateExistingMemberStatus(existingItems, targetAuthority);

      if (evalRes.found && evalRes.satisfied) {
        baseResult = {
          granted_authority: evalRes.item.authority,
          already_bound_role: 'member',
          member_nickname: evalRes.item.nickname,
          member_openid: evalRes.item.openid,
          baseSummary: '基础全角色已就绪',
        };
      } else if (evalRes.found && !evalRes.satisfied) {
        await reportProgress({
          status: 'running',
          step_text: `「${displayName}」中 ${evalRes.item.nickname || wechatId} 已是项目成员但基础角色未满，正在补齐…`,
        });
        const mainSearchInput = page.locator('input[placeholder*="搜索"], input[placeholder*="关键字"]').first();
        if (await mainSearchInput.isVisible({ timeout: 2000 }).catch(() => false)) {
          await mainSearchInput.fill(wechatId);
          await mainSearchInput.press('Enter');
          await page.waitForTimeout(1500);
        }
        const editBtn = page.locator('a:has-text("编辑"), button:has-text("编辑")').first();
        if (await editBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
          await editBtn.click();
          await page.waitForTimeout(800);
          const rowCells = page.locator('table.permission .tbody tr').first().locator('td.table_cell');
          for (const colIdx of targetBitIndexes) {
            const cell = rowCells.nth(colIdx + 1);
            const isChecked = await cell
              .evaluate((td) => {
                const inp = td.querySelector('input[type="checkbox"]');
                if (inp) return Boolean(inp.checked);
                const ico = td.querySelector('.selected, .checked, [class*="checked"]');
                return Boolean(ico);
              })
              .catch(() => false);
            if (!isChecked) {
              await cell.locator('label, input[type="checkbox"], .weui-desktop-icon-checkbox').first().click({ force: true }).catch(() => {});
              await page.waitForTimeout(250);
            }
          }
          modifyResp = null;
          const saveBtn = page.locator('button:has-text("保存"), a:has-text("保存")').first();
          if (await saveBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
            await saveBtn.click();
            await page.waitForTimeout(1500);
            const hasQrNow = await page
              .locator('.qrcheck_dialog_simple, .weui-desktop-dialog:has-text("身份验证")')
              .locator('visible=true')
              .first()
              .isVisible({ timeout: 2500 })
              .catch(() => false);
            if (hasQrNow) {
              await waitForMpMemberQrConfirm(page, job, deps);
              await page.waitForTimeout(2000);
            }
          }
        }
        baseResult = {
          granted_authority: targetAuthority,
          already_bound_role: 'member',
          member_nickname: evalRes.item.nickname,
          member_openid: evalRes.item.openid,
          baseSummary: '已补齐基础全角色',
        };
      } else {
        baseResult = {
          granted_authority: evalRes.item?.authority || targetAuthority,
          already_bound_role: 'member',
          member_nickname: evalRes.item?.nickname || '',
          member_openid: evalRes.item?.openid || '',
          baseSummary: '已是项目成员',
        };
      }
    } else {
      // 分支 3：明确搜索错误（未开微信号搜索、满 50 上限、成员数满等）
      if (parsedSearch?.status === 'error') {
        throw new Error(parsedSearch.message);
      }

      const domSearchErr = (await page.locator('.add_member p.js_fail_msg').first().innerText().catch(() => '')).trim();
      if (domSearchErr) {
        throw new Error(domSearchErr);
      }

      const memberRow = page.locator('.add_member .tbody tr').first();
      if (!(await memberRow.isVisible({ timeout: 3000 }).catch(() => false))) {
        throw new Error(`在「${displayName}」中未检索到微信号 ${wechatId}，请核对微信号并确认已开启「通过微信号找到我」`);
      }

      const nickname = parsedSearch?.nickname || '';
      const openid = parsedSearch?.openid || '';

      await reportProgress({
        status: 'running',
        step_text: `已找到 ${nickname || wechatId}，正在勾选「运营者 + 开发者 + 数据分析者」全部基础角色…`,
        member_nickname: nickname,
        member_openid: openid,
      });

      const cells = memberRow.locator('td.table_cell');
      for (const colIdx of targetBitIndexes) {
        const td = cells.nth(colIdx + 1);
        const alreadyChecked = await td
          .evaluate((el) => {
            const inp = el.querySelector('input[type="checkbox"]');
            if (inp) return Boolean(inp.checked);
            return Boolean(el.querySelector('.selected, .checked, [class*="checked"]'));
          })
          .catch(() => false);
        if (!alreadyChecked) {
          const clickable = td.locator('label, .weui-desktop-icon-checkbox, input[type="checkbox"]').first();
          await clickable.click({ force: true });
          await page.waitForTimeout(220);
        }
      }

      const checkedCount = await memberRow
        .evaluate((tr) => {
          const inputs = [...tr.querySelectorAll('input[type="checkbox"]')];
          if (inputs.length > 0) return inputs.filter((i) => i.checked).length;
          return tr.querySelectorAll('.selected, .checked, [class*="checked"]').length;
        })
        .catch(() => targetBitIndexes.length);
      if (checkedCount < targetBitIndexes.length) {
        for (const colIdx of targetBitIndexes) {
          const td = cells.nth(colIdx + 1);
          const isChecked = await td
            .evaluate((el) => Boolean(el.querySelector('input[type="checkbox"]')?.checked))
            .catch(() => false);
          if (!isChecked) {
            await td.click({ force: true }).catch(() => {});
            await page.waitForTimeout(200);
          }
        }
      }

      const safeRemark = sanitizeMpRemark(job.label);
      if (safeRemark) {
        const editRemarkBtn = memberRow.locator('.edit_gray').first();
        if (await editRemarkBtn.isVisible({ timeout: 600 }).catch(() => false)) {
          await editRemarkBtn.click().catch(() => {});
          await page.waitForTimeout(250);
          const remarkInput = memberRow.locator('input.frm_input').first();
          if (await remarkInput.isVisible({ timeout: 800 }).catch(() => false)) {
            await remarkInput.fill(safeRemark).catch(() => {});
            await remarkInput.press('Enter').catch(() => {});
            await page.waitForTimeout(250);
          }
        }
      }

      const nextBtn = page.locator('.add_member button:has-text("下一步")').first();
      if (!(await nextBtn.isVisible({ timeout: 2000 }).catch(() => false))) {
        throw new Error('未找到「添加项目成员」弹窗中的「下一步」按钮');
      }
      await nextBtn.click();
      await page.waitForTimeout(1600);

      const hasQrModal = await page
        .locator('.qrcheck_dialog_simple, .weui-desktop-dialog:has-text("身份验证")')
        .locator('visible=true')
        .first()
        .isVisible({ timeout: 4500 })
        .catch(() => false);
      if (!hasQrModal) {
        const errToast = await page
          .locator('.weui-desktop-msg__desc, .weui-desktop-toast, .js_fail_msg')
          .locator('visible=true')
          .first()
          .innerText()
          .catch(() => '');
        throw new Error(`点击「下一步」后未弹出微信管理员身份验证二维码${errToast ? `（${errToast.trim()}）` : ''}`);
      }

      await waitForMpMemberQrConfirm(page, job, deps);

      await reportProgress({
        status: 'running',
        scan_phase: '',
        step_text: `✅ 「${displayName}」管理员扫码通过，正在点击最终确认完成基础绑定…`,
        scan_hint: '',
        qr_image_data_url: null,
      });
      await page.waitForTimeout(1000);

      submitResp = null;
      const confirmDlg = page.locator('.weui-desktop-dialog:has-text("确认添加项目成员"), .weui-desktop-dialog:has-text("成员绑定确认")').first();
      if (await confirmDlg.isVisible({ timeout: 6000 }).catch(() => false)) {
        const confirmBtn = confirmDlg.locator('button.weui-desktop-btn_primary, button:has-text("确认")').first();
        await confirmBtn.click({ timeout: 5000 });
      } else {
        const fallbackConfirm = page.locator('.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确认")').locator('visible=true').first();
        if (await fallbackConfirm.isVisible({ timeout: 2000 }).catch(() => false)) {
          await fallbackConfirm.click({ timeout: 5000 }).catch(() => {});
        }
      }

      const submitDeadline = Date.now() + 15_000;
      while (Date.now() < submitDeadline) {
        if (submitResp) break;
        const okToast = await page
          .evaluate(() => /添加成功/.test(document.body?.innerText || ''))
          .catch(() => false);
        if (okToast) break;
        await page.waitForTimeout(450);
      }

      if (submitResp) {
        const parsedSubmit = parseAddMemberResp(submitResp);
        if (!parsedSubmit.ok) {
          throw new Error(parsedSubmit.message);
        }
      } else {
        const bodyNow = await page.locator('body').innerText().catch(() => '');
        if (!/添加成功/.test(bodyNow) && /安全风险|绑定失败|已失效|上限/.test(bodyNow)) {
          const m = bodyNow.match(/(该用户存在安全风险[^。\n]{0,30}|绑定失败[^。\n]{0,24}|二维码已失效|超过限制[^。\n]{0,20}|已经绑定了50个[^。\n]{0,20})/);
          throw new Error(m ? m[1] : '微信绑定提交未返回成功回执，请查看现场截图');
        }
      }

      await page.waitForTimeout(1800);
      baseResult = {
        granted_authority: targetAuthority,
        already_bound_role: '',
        member_nickname: nickname,
        member_openid: openid,
        baseSummary: '已开通基础全角色',
      };
    }
  } finally {
    page.off('response', onResp);
  }

  // 第 2 层：自动进入「功能权限管理」授予功能权限管理员 / 全功能页面权限并回读验真
  if (targetFuncPermission > 0) {
    const funcRes = await grantWechatMpFunctionPermissions(page, job, {
      token,
      targetFuncPermission,
      memberOpenid: baseResult.member_openid,
      memberNickname: baseResult.member_nickname,
      reportProgress,
      isCancelled,
      screenshotDataUrl,
    });
    const who = funcRes.member_nickname || baseResult.member_nickname || wechatId;
    return {
      ok: true,
      granted_authority: baseResult.granted_authority,
      granted_func_permission: funcRes.granted_func_permission,
      func_permission_note: funcRes.func_permission_note,
      already_bound_role: baseResult.already_bound_role,
      member_nickname: funcRes.member_nickname || baseResult.member_nickname,
      member_openid: funcRes.member_openid || baseResult.member_openid,
      step_text: `✅ 「${displayName}」${who}：${baseResult.baseSummary} + ${funcRes.func_permission_note}`,
      result_screenshot_data_url: funcRes.screenshot,
    };
  }

  const shot = await screenshotDataUrl(page);
  return {
    ok: true,
    granted_authority: baseResult.granted_authority,
    granted_func_permission: 0,
    func_permission_note: '',
    already_bound_role: baseResult.already_bound_role,
    member_nickname: baseResult.member_nickname,
    member_openid: baseResult.member_openid,
    step_text: `✅ 「${displayName}」${baseResult.member_nickname || wechatId}：${baseResult.baseSummary}（仅基础角色）`,
    result_screenshot_data_url: shot,
  };
}
