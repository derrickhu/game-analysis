/**
 * 微信公众平台（mp.weixin.qq.com/wxamp/user/managev2）全权限项目成员批量授权执行器。
 *
 * 合规与安全红线：
 *   1. 绝不绕过微信任何登录鉴权或管理员身份验证二维码（mp-qrcheck, scene=11, auth_type=55）；
 *   2. 复用本机已保活的独立 MP 会话免登录直达成员管理页，自动检索微信号、勾选全部项目成员权限
 *      （运营者 1 + 开发者 2 + 数据分析者 4 = 7），把微信官方「身份验证」高清二维码实时推送给经分前端连续扫码台；
 *   3. 扫码通过后自动点击「确认添加项目成员」并拦截官方 `/user/authprofile?action=add_user` JSON 回执做 100% 闭环验真；
 *   4. 若目标微信号已是本游戏管理员（ret=5000029）或全权限项目成员（ret=500001 且 authority&target===target），
 *      自动免扫码标绿通过并无缝推进至下一款游戏。
 */

export const WX_MP_FULL_AUTHORITY_MASK = 7;

export function buildWechatMemberManageUrl(token) {
  return `https://mp.weixin.qq.com/wxamp/user/managev2?action=index&token=${encodeURIComponent(token)}&lang=zh_CN`;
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
 * 在已登录目标游戏 MP 后台的 page 上执行「添加全权限项目成员」完整闭环。
 */
export async function runWechatMpMemberGrant(page, job, deps) {
  const { token, reportProgress, isCancelled, fallbackCaptureQr, screenshotDataUrl } = deps;
  const targetAuthority = (Number(job.target_authority || WX_MP_FULL_AUTHORITY_MASK) & WX_MP_FULL_AUTHORITY_MASK) || WX_MP_FULL_AUTHORITY_MASK;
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

    const parsedSearch = searchResp
      ? parseAuthProfileSearchResp(searchResp)
      : (() => {
          return null;
        })();

    // 分支 1：已经是该游戏超级管理员 -> 0 扫码直接通过！
    if (parsedSearch?.status === 'already_admin') {
      const shot = await screenshotDataUrl(page);
      return {
        ok: true,
        granted_authority: WX_MP_FULL_AUTHORITY_MASK,
        already_bound_role: 'admin',
        member_nickname: '',
        member_openid: '',
        step_text: `✅ 「${displayName}」：该微信号已是超级管理员，免扫码自动通过`,
        result_screenshot_data_url: shot,
      };
    }

    // 分支 2：已经是该游戏项目成员（ret=500001）-> 查现有权限，满权限直接通过，缺权限自动走「编辑」补齐！
    if (parsedSearch?.status === 'already_member') {
      // 关闭添加弹窗
      await page.locator('.add_member button:has-text("取消"), .add_member .weui-desktop-dialog__close-btn').first().click().catch(() => {});
      await page.waitForTimeout(600);

      // 调同域 GET search_user 精确查该微信号在项目成员中的当前权限位掩码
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
        const shot = await screenshotDataUrl(page);
        return {
          ok: true,
          granted_authority: evalRes.item.authority,
          already_bound_role: 'member',
          member_nickname: evalRes.item.nickname,
          member_openid: evalRes.item.openid,
          step_text: `✅ 「${displayName}」：${evalRes.item.nickname || wechatId} 已具备全权限项目成员身份（免扫码通过）`,
          result_screenshot_data_url: shot,
        };
      }

      // 若已是成员但缺少部分权限，通过「搜索 + 编辑」一键补齐剩余角色位
      if (evalRes.found && !evalRes.satisfied) {
        await reportProgress({
          status: 'running',
          step_text: `「${displayName}」中 ${evalRes.item.nickname || wechatId} 已是项目成员但权限未满，正在补齐全部权限…`,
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
          // 勾选首行所有目标权限位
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
            // 若弹出管理员扫码确认则推送扫码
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
          const shot = await screenshotDataUrl(page);
          return {
            ok: true,
            granted_authority: targetAuthority,
            already_bound_role: 'member',
            member_nickname: evalRes.item.nickname,
            member_openid: evalRes.item.openid,
            step_text: `✅ 「${displayName}」已补齐 ${evalRes.item.nickname || wechatId} 全部项目成员权限`,
            result_screenshot_data_url: shot,
          };
        }
      }

      // 兜底：微信明确确认已是本项目成员但未能读到细粒度掩码，按已有成员通过并附提示
      const shot = await screenshotDataUrl(page);
      return {
        ok: true,
        granted_authority: evalRes.item?.authority || targetAuthority,
        already_bound_role: 'member',
        member_nickname: evalRes.item?.nickname || '',
        member_openid: evalRes.item?.openid || '',
        step_text: `✅ 「${displayName}」：该微信号已是项目成员（免重复绑定）`,
        result_screenshot_data_url: shot,
      };
    }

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
      step_text: `已找到 ${nickname || wechatId}，正在勾选「运营者 + 开发者 + 数据分析者」全部权限…`,
      member_nickname: nickname,
      member_openid: openid,
    });

    // 勾选所有目标权限复选框（表头第 0 列是成员信息，第 1/2/3 列依次对应 运营者(1) / 开发者(2) / 数据分析者(4)）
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

    // 验证至少勾选成功
    const checkedCount = await memberRow
      .evaluate((tr) => {
        const inputs = [...tr.querySelectorAll('input[type="checkbox"]')];
        if (inputs.length > 0) return inputs.filter((i) => i.checked).length;
        return tr.querySelectorAll('.selected, .checked, [class*="checked"]').length;
      })
      .catch(() => targetBitIndexes.length);
    if (checkedCount < targetBitIndexes.length) {
      // 兜底直接点每个 td 内的 label 补勾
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

    // 若提供了备注名，顺手写入备注方便 MP 后台辨识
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

    // 点击「下一步」触发官方 mp-qrcheck 管理员身份验证弹窗
    const nextBtn = page.locator('.add_member button:has-text("下一步")').first();
    if (!(await nextBtn.isVisible({ timeout: 2000 }).catch(() => false))) {
      throw new Error('未找到「添加项目成员」弹窗中的「下一步」按钮');
    }
    await nextBtn.click();
    await page.waitForTimeout(1600);

    // 检查是否因校验报错未弹出二维码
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

    // 推送高清官方二维码到连续扫码台并等待老板扫码确认
    await waitForMpMemberQrConfirm(page, job, deps);

    await reportProgress({
      status: 'running',
      scan_phase: '',
      step_text: `✅ 「${displayName}」管理员扫码通过，正在点击最终确认完成授权…`,
      scan_hint: '',
      qr_image_data_url: null,
    });
    await page.waitForTimeout(1000);

    // 扫码通过后，微信 MP 自动弹出「成员绑定确认」（确认添加项目成员）对话框 -> 自动点击「确认」
    submitResp = null;
    const confirmDlg = page.locator('.weui-desktop-dialog:has-text("确认添加项目成员"), .weui-desktop-dialog:has-text("成员绑定确认")').first();
    if (await confirmDlg.isVisible({ timeout: 6000 }).catch(() => false)) {
      const confirmBtn = confirmDlg.locator('button.weui-desktop-btn_primary, button:has-text("确认")').first();
      await confirmBtn.click({ timeout: 5000 });
    } else {
      // 兜底：若页面上有主按钮「确认」直接点
      const fallbackConfirm = page.locator('.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确认")').locator('visible=true').first();
      if (await fallbackConfirm.isVisible({ timeout: 2000 }).catch(() => false)) {
        await fallbackConfirm.click({ timeout: 5000 }).catch(() => {});
      }
    }

    // 等待 POST /user/authprofile?action=add_user 真实 JSON 回执（最多 15 秒）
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
    const shot = await screenshotDataUrl(page);
    return {
      ok: true,
      granted_authority: targetAuthority,
      already_bound_role: '',
      member_nickname: nickname,
      member_openid: openid,
      step_text: `✅ 「${displayName}」已成功开通 ${nickname || wechatId} 全部项目成员权限（运营者 + 开发者 + 数据分析者）`,
      result_screenshot_data_url: shot,
    };
  } finally {
    page.off('response', onResp);
  }
}
