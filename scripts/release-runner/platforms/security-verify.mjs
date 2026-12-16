/**
 * 多平台安全验证弹窗（短信验证码 / 极验滑块 / 原设备扫码）检测与人工协作接力模块。
 */
import {
  HUMAN_CONFIRM_TIMEOUT_MS,
  SOCIAL_PLATFORMS,
  capturePlatformQrDataUrl,
  capturePlatformQrDetail,
  clickFirstVisible,
  screenshotDataUrl,
  sleep,
} from './session-and-browser.mjs';
import { SECURITY_PROMPT_REGEX, parseBilibiliVerifyResponse } from './platform-parsers.mjs';

/**
 * 检测页面是否弹出短信/扫码安全验证（绝不绕过：切入 awaiting_scan 等待老板确认）。
 *
 * 抖音关键优化（实机验证）：
 *   1. 抖音发布风控默认弹出「接收短信验证码」，左下角自带官方「使用原设备扫码」切换按钮；
 *      自动点击切换成官方扫码二维码并直取高清原生 QR 推给 GameOS，让老板 1 秒扫码确认；
 *   2. 严禁超时后静默 return 放行给后续「发布成功」假阳性：超时仍停留在验证弹窗时必须 Fail-Closed 抛出明确错误！
 */
// SECURITY_PROMPT_REGEX imported from ./platform-parsers.mjs

/**
 * 纯函数：从验证弹窗候选 DOM 节点中挑出真正可点击的「叶子按钮/文字链接」。
 * 根因修复（B 站 Job #11）：严禁命中外层整块弹窗容器 div（如 `.base-verify-body`），
 * 必须过滤掉超大容器与含同文案子节点的父容器，优先挑出启用态、面积最小且层级最深的叶子节点。
 */
export function pickVerifyLeafCandidate(candidates = [], labelRegex) {
  const valid = [];
  for (const c of candidates || []) {
    const text = String(c?.text || '').replace(/\s+/g, ' ').trim();
    if (!text || !(labelRegex instanceof RegExp ? labelRegex.test(text) : text === String(labelRegex))) continue;
    const w = Number(c?.width || 0);
    const h = Number(c?.height || 0);
    if (w < 14 || h < 10 || w > 380 || h > 96) continue;
    if (c?.hasMatchingChild) continue;
    valid.push({
      ...c,
      text,
      width: w,
      height: h,
      area: w * h,
      depth: Number(c?.depth || 0),
      disabled: Boolean(c?.disabled),
    });
  }
  if (!valid.length) return null;
  valid.sort((a, b) => {
    if (a.disabled !== b.disabled) return a.disabled ? 1 : -1;
    if (a.area !== b.area) return a.area - b.area;
    return b.depth - a.depth;
  });
  return valid[0];
}

/**
 * 纯函数：解析官方安全验证弹窗内的结构化现场信息（脱敏手机号、重发倒计时、错误/成功 Toast、是否弹出图形人机验证）。
 */
export function inspectVerifyModalText(bodyText = '', { hasGeetestDom = false } = {}) {
  const txt = String(bodyText || '');
  const phoneMatch = txt.match(/1\d{2}\*{3,8}\d{0,4}/);
  const cdMatch = txt.match(/(\d{1,3})\s*(?:秒|s|S)(?:后重新获取|后重新发送|后重发|后重试|后可重发)?/);
  const errMatch = txt.match(
    /(验证码错误|验证码不正确|验证码已失效|验证码已过期|验证码无效|发送过于频繁|操作过于频繁|请求过于频繁|请稍后再试|获取验证码失败|校验失败|验证失败|今日发送次数已达上限|发送次数已达上限|请输入正确的验证码)[^。\n]{0,20}/,
  );
  const sentMatch = txt.match(/(验证码已发送|短信已发送|发送成功|已发送至)[^。\n]{0,20}/);
  const hasGraphicCaptcha =
    Boolean(hasGeetestDom) ||
    /请按顺序点击|请依次点击|拖动滑块|完成拼图|人机验证|点击图中|安全验证.*完成拼图/.test(txt);
  return {
    maskedPhone: phoneMatch ? phoneMatch[0] : '',
    countdownSec: cdMatch ? Number(cdMatch[1]) : 0,
    errorToast: errMatch ? errMatch[0].trim() : '',
    sentToast: sentMatch ? sentMatch[0].trim() : '',
    hasGraphicCaptcha,
  };
}

/**
 * 纯函数：根据弹窗内容卡片（排除全屏暗色遮罩 `.base-verify-bg`）计算聚焦裁切区域，
 * 顶部留足 76px 捕获浮层错误/成功提示，四周留足 48px，让老板看清手机号、6 格输入、倒计时与提示。
 */
export function computeVerifyModalClip(boxes = [], viewport = { width: 1366, height: 900 }) {
  const vw = Number(viewport?.width || 1366);
  const vh = Number(viewport?.height || 900);
  const cards = (boxes || []).filter((b) => {
    const w = Number(b?.width || 0);
    const h = Number(b?.height || 0);
    if (w < 180 || h < 120) return false;
    // 排除覆盖全屏的半透明遮罩层
    if (w > vw * 0.82 && h > vh * 0.82) return false;
    return w <= vw && h <= vh;
  });
  if (!cards.length) return null;

  // 若同时出现弹窗本体与图形验证浮层，取并集；否则取最紧凑的弹窗卡片
  cards.sort((a, b) => a.width * a.height - b.width * b.height);
  const primary = cards.find((c) => c.priority === 'geetest') || cards[0];
  let minX = primary.x;
  let minY = primary.y;
  let maxX = primary.x + primary.width;
  let maxY = primary.y + primary.height;
  for (const c of cards) {
    if (c.priority === 'geetest' || c.priority === 'dialog') {
      minX = Math.min(minX, c.x);
      minY = Math.min(minY, c.y);
      maxX = Math.max(maxX, c.x + c.width);
      maxY = Math.max(maxY, c.y + c.height);
    }
  }
  const x = Math.max(0, Math.floor(minX - 48));
  const y = Math.max(0, Math.floor(minY - 76));
  const right = Math.min(vw, Math.ceil(maxX + 48));
  const bottom = Math.min(vh, Math.ceil(maxY + 48));
  const width = Math.max(240, right - x);
  const height = Math.max(200, bottom - y);
  return { x, y, width, height };
}

async function getFrameViewportOffset(frame, page) {
  if (!frame || frame === page.mainFrame()) return { x: 0, y: 0 };
  try {
    const fe = await frame.frameElement();
    const box = fe ? await fe.boundingBox() : null;
    return { x: box?.x || 0, y: box?.y || 0 };
  } catch {
    return { x: 0, y: 0 };
  }
}

export async function detectSecurityAcrossFrames(page) {
  const frames = [page.mainFrame(), ...page.frames()];
  const seen = new Set();
  for (const frame of frames) {
    if (seen.has(frame)) continue;
    seen.add(frame);
    const st = await frame
      .evaluate((reSrc) => {
        const txt = document.body?.innerText || '';
        const verifyRoot = document.querySelector(
          '.base-verify.sms-verify, .base-verify.risk-captcha, .sms-verify, [class*="sms-verify"]',
        );
        const hasVerifyDom = Boolean(
          verifyRoot &&
            window.getComputedStyle(verifyRoot).display !== 'none' &&
            window.getComputedStyle(verifyRoot).visibility !== 'hidden',
        );
        const geetestEl = document.querySelector(
          '.geetest_panel_box, .geetest_widget, .geetest_popup_box, [class*="geetest_box"], .bili-captcha',
        );
        const hasGeetestDom = Boolean(
          geetestEl &&
            window.getComputedStyle(geetestEl).display !== 'none' &&
            window.getComputedStyle(geetestEl).visibility !== 'hidden' &&
            geetestEl.getBoundingClientRect().width > 80,
        );
        const matched = hasVerifyDom || hasGeetestDom || new RegExp(reSrc).test(txt);
        const hasSmsToggle = /使用原设备扫码/.test(txt);
        const hasQrModal = /扫码验证|扫一扫[\s\S]{0,16}验证|打开[\s\S]{0,16}扫一扫|扫描二维码|使用原设备扫码/.test(txt);
        const hasSmsModal =
          hasVerifyDom || /请完成短信验证|接收短信验证码|获取验证码|请输入验证码/.test(txt);
        const modalTxt = (verifyRoot?.innerText || '') + '\n' + txt.slice(0, 1200);
        return { matched, hasSmsToggle, hasQrModal, hasSmsModal, hasGeetestDom, modalTxt };
      }, SECURITY_PROMPT_REGEX.source)
      .catch(() => ({
        matched: false,
        hasSmsToggle: false,
        hasQrModal: false,
        hasSmsModal: false,
        hasGeetestDom: false,
        modalTxt: '',
      }));
    if (st.matched) {
      const parsed = inspectVerifyModalText(st.modalTxt, { hasGeetestDom: st.hasGeetestDom });
      return { ...st, ...parsed, frame };
    }
  }
  return {
    matched: false,
    hasSmsToggle: false,
    hasQrModal: false,
    hasSmsModal: false,
    hasGeetestDom: false,
    maskedPhone: '',
    countdownSec: 0,
    errorToast: '',
    sentToast: '',
    hasGraphicCaptcha: false,
    frame: page.mainFrame(),
  };
}

/**
 * 精准点击验证弹窗内的叶子控件（如「获取验证码」「确定」），彻底杜绝 `div:has-text(...)` 误点外层整块弹窗中心。
 */
async function clickVerifyLeafInFrame(frame, page, labelRegex) {
  const offset = await getFrameViewportOffset(frame, page);
  const candidates = await frame
    .evaluate((reSrc) => {
      const re = new RegExp(reSrc);
      const scopeRoot =
        document.querySelector('.base-verify.sms-verify, .base-verify.risk-captcha, .sms-verify, [role="dialog"]') ||
        document.body;
      const out = [];
      const all = scopeRoot.querySelectorAll('button, a, span, div, p, label');
      for (const el of all) {
        const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 24 || !re.test(text)) continue;
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.08) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 14 || r.height < 10) continue;
        let hasMatchingChild = false;
        for (const ch of el.querySelectorAll('button, a, span, div, p, label')) {
          const ct = (ch.innerText || ch.textContent || '').replace(/\s+/g, ' ').trim();
          if (ct && re.test(ct)) {
            const cr = ch.getBoundingClientRect();
            if (cr.width >= 14 && cr.height >= 10) {
              hasMatchingChild = true;
              break;
            }
          }
        }
        let depth = 0;
        let cur = el;
        while (cur && cur !== document.body && depth < 40) {
          depth += 1;
          cur = cur.parentElement;
        }
        const cls = String(el.className || '').toLowerCase();
        const disabled =
          Boolean(el.disabled) ||
          el.getAttribute('aria-disabled') === 'true' ||
          style.pointerEvents === 'none' ||
          /\b(disabled|is-disabled|disable)\b/.test(cls);
        out.push({
          text,
          x: r.left,
          y: r.top,
          width: r.width,
          height: r.height,
          cx: r.left + r.width / 2,
          cy: r.top + r.height / 2,
          depth,
          disabled,
          hasMatchingChild,
          tag: el.tagName.toLowerCase(),
          className: String(el.className || '').slice(0, 60),
        });
      }
      return out;
    }, labelRegex.source)
    .catch(() => []);

  const target = pickVerifyLeafCandidate(candidates, labelRegex);
  if (!target) {
    return { clicked: false, disabled: false, text: '', reason: 'not_found' };
  }
  if (target.disabled) {
    return { clicked: false, disabled: true, text: target.text, reason: 'disabled' };
  }
  const clickX = Math.round(offset.x + target.cx);
  const clickY = Math.round(offset.y + target.cy);
  try {
    await page.mouse.move(clickX, clickY);
    await page.mouse.click(clickX, clickY, { delay: 50 });
  } catch {
    await frame
      .evaluate(
        ({ cx, cy }) => {
          const el = document.elementFromPoint(cx, cy);
          if (el && typeof el.click === 'function') el.click();
        },
        { cx: target.cx, cy: target.cy },
      )
      .catch(() => {});
  }
  console.log(
    `[sms-verify] clicked leaf <${target.tag} class="${target.className}"> text="${target.text}" at (${clickX},${clickY}) size=${Math.round(target.width)}x${Math.round(target.height)}`,
  );
  return { clicked: true, disabled: false, text: target.text, x: clickX, y: clickY };
}

/**
 * 聚焦截取验证弹窗高清放大图（自动剔除全屏半透明遮罩，顶部多留 76px 捕获 B 站/抖音浮层错误提示）。
 */
async function captureVerifyModalScreenshot(page, frame) {
  const offset = await getFrameViewportOffset(frame, page);
  const viewport = page.viewportSize() || { width: 1366, height: 900 };
  const boxes = await frame
    .evaluate((off) => {
      const out = [];
      const addEl = (el, priority) => {
        if (!el) return;
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity || 1) < 0.1) return;
        const r = el.getBoundingClientRect();
        if (r.width < 180 || r.height < 120) return;
        out.push({
          x: r.left + off.x,
          y: r.top + off.y,
          width: r.width,
          height: r.height,
          priority,
        });
      };

      // 1) 优先定位图形人机验证层（若弹出）
      for (const el of document.querySelectorAll(
        '.geetest_panel_box, .geetest_widget, .geetest_popup_box, [class*="geetest_box"], .bili-captcha',
      )) {
        addEl(el, 'geetest');
      }

      // 2) 定位短信/扫码验证弹窗内部白色卡片（跳过 .base-verify-bg 全屏遮罩）
      const root = document.querySelector(
        '.base-verify.sms-verify, .base-verify.risk-captcha, .sms-verify, [role="dialog"]',
      );
      if (root) {
        addEl(root, 'dialog');
        for (const el of root.querySelectorAll('div, section, form')) {
          const cls = String(el.className || '');
          if (/bg|mask|backdrop|overlay/i.test(cls)) continue;
          const txt = (el.innerText || '').trim();
          if (/验证码|请完成|扫码验证|扫一扫/.test(txt)) {
            addEl(el, 'dialog');
          }
        }
      }
      // 3) 兼容快手等无 role="dialog" 的居中「快手APP，扫码验证」卡片
      if (out.length === 0) {
        for (const el of document.querySelectorAll('div, section')) {
          const cls = String(el.className || '');
          if (/bg|mask|backdrop|overlay/i.test(cls)) continue;
          const r = el.getBoundingClientRect();
          if (r.width < 220 || r.width > 640 || r.height < 220 || r.height > 640) continue;
          const txt = (el.innerText || '').trim();
          if (/扫码验证|扫一扫/.test(txt) && txt.length <= 220) {
            addEl(el, 'dialog');
          }
        }
      }
      return out;
    }, offset)
    .catch(() => []);

  const clip = computeVerifyModalClip(boxes, viewport);
  if (clip) {
    const cropped = await screenshotDataUrl(page, { type: 'png', clip });
    if (cropped) return cropped;
  }
  return screenshotDataUrl(page, { quality: 84 });
}

/**
 * 将老板通过 GameOS 弹窗提交的短信指令（「发送验证码」或「填入 6 位验证码并确定」）执行到官方验证弹窗中。
 */
async function executeSmsVerifyCommand(frame, page, cmd, apiEvents = []) {
  if (!cmd) return { acted: false, message: '' };
  const beforeLen = apiEvents.length;

  if (cmd.action === 'send_sms') {
    const pre = await detectSecurityAcrossFrames(page);
    if (pre.countdownSec > 0) {
      return {
        acted: true,
        message: `⏳ 官方短信冷却中（剩余 ${pre.countdownSec} 秒），请查收发往 ${pre.maskedPhone || '绑定手机'} 的短信并输入 6 位验证码`,
      };
    }

    const res = await clickVerifyLeafInFrame(
      frame,
      page,
      /^(获取验证码|发送验证码|重新获取|重新发送|免费获取验证码)$/,
    );
    if (!res.clicked) {
      const post = await detectSecurityAcrossFrames(page);
      return {
        acted: true,
        message: res.disabled
          ? `⚠️ 官方「${res.text || '获取验证码'}」当前不可点击（可能处于冷却倒计时中），请查看下方放大现场`
          : post.countdownSec > 0
            ? `⏳ 短信已进入 ${post.countdownSec} 秒倒计时，请查收发往 ${post.maskedPhone || '绑定手机'} 的短信`
            : '⚠️ 未定位到可点击的「获取验证码」按钮，请查看下方放大现场截图',
      };
    }

    await sleep(1800);
    const post = await detectSecurityAcrossFrames(page);
    const recentApi = apiEvents.slice(beforeLen);
    const apiErr = recentApi.find((e) => typeof e.code === 'number' && e.code !== 0);
    const apiOk = recentApi.find((e) => e.code === 0 && /sms|send|tel|code|sendmsg/i.test(e.url));

    if (post.hasGraphicCaptcha) {
      return {
        acted: true,
        message: `⚠️ 已点击「${res.text}」，官方弹出了图形人机验证（见下方放大截图），系统不会自动绕过图形验证码`,
      };
    }
    if (post.errorToast || apiErr) {
      const reason = post.errorToast || apiErr?.message || `错误码 ${apiErr?.code}`;
      return {
        acted: true,
        message: `❌ 官方发送短信提示：${reason}`,
      };
    }
    if (post.countdownSec > 0 || post.sentToast || apiOk) {
      return {
        acted: true,
        message: `📩 官方已向 ${post.maskedPhone || '绑定手机'} 发送短信验证码${post.countdownSec > 0 ? `（倒计时 ${post.countdownSec}s）` : ''}，请查收并输入 6 位验证码提交`,
      };
    }
    return {
      acted: true,
      message: `📩 已精准点击官方「${res.text}」，请查收 ${post.maskedPhone || '绑定手机'} 短信（或观察下方放大现场是否弹出倒计时/二次校验）`,
    };
  }

  if (cmd.action === 'submit_code' && cmd.code) {
    const code = String(cmd.code).replace(/\s+/g, '').trim();
    const filled = await frame
      .evaluate((digits) => {
        const root =
          document.querySelector('.base-verify.sms-verify, .base-verify.risk-captcha, .sms-verify, [role="dialog"]') ||
          document.body;
        const visInputs = [...root.querySelectorAll('input')].filter((el) => {
          if (el.type === 'hidden' || el.type === 'checkbox' || el.type === 'radio') return false;
          const r = el.getBoundingClientRect();
          return r.width > 8 && r.height > 10;
        });
        if (!visInputs.length) return { mode: 'none', count: 0 };
        if (visInputs.length >= digits.length && visInputs.length <= 8) {
          return { mode: 'multi', count: visInputs.length };
        }
        const target =
          visInputs.find((i) => /验证码/.test(i.getAttribute('placeholder') || '')) || visInputs[0];
        target.focus();
        return { mode: 'single', count: visInputs.length };
      }, code)
      .catch(() => ({ mode: 'none', count: 0 }));

    const rootLoc = frame.locator('.base-verify.sms-verify, .base-verify.risk-captcha, .sms-verify, [role="dialog"]').first();
    const hasRoot = await rootLoc.isVisible().catch(() => false);
    const scope = hasRoot ? rootLoc : frame;

    if (filled.mode === 'multi') {
      const inputs = scope.locator('input:not([type="hidden"])');
      // 先清空旧字符，避免重试二次输入时残留错误数字
      for (let i = 0; i < filled.count; i += 1) {
        await inputs.nth(i).fill('').catch(() => {});
      }
      for (let i = 0; i < code.length; i += 1) {
        const box = inputs.nth(i);
        await box.click({ force: true }).catch(() => {});
        await box.fill(code[i]).catch(async () => {
          await page.keyboard.type(code[i], { delay: 40 }).catch(() => {});
        });
      }
    } else {
      const single = scope.locator('input[placeholder*="验证码"], input[type="tel"], input[type="text"], input:not([type="hidden"])').first();
      if (await single.isVisible().catch(() => false)) {
        await single.click({ force: true }).catch(() => {});
        await page.keyboard.press('Meta+A').catch(() => {});
        await page.keyboard.press('Backspace').catch(() => {});
        await page.keyboard.type(code, { delay: 55 }).catch(() => {});
      } else {
        if (hasRoot) await rootLoc.click().catch(() => {});
        await page.keyboard.type(code, { delay: 65 }).catch(() => {});
      }
    }

    await sleep(500);
    const submitRes = await clickVerifyLeafInFrame(frame, page, /^(确定|确认|验证|提交|下一步)$/);
    await sleep(2200);

    const post = await detectSecurityAcrossFrames(page);
    if (!post.matched) {
      return { acted: true, message: '✅ 短信验证码已通过，正在自动完成投稿…' };
    }
    const recentApi = apiEvents.slice(beforeLen);
    const apiErr = recentApi.find((e) => typeof e.code === 'number' && e.code !== 0);
    if (post.errorToast || apiErr) {
      const reason = post.errorToast || apiErr?.message || `错误码 ${apiErr?.code}`;
      return {
        acted: true,
        message: `❌ 官方校验未通过：${reason}（请核对后重新输入，或点「发送短信验证码」重新获取）`,
      };
    }
    if (post.hasGraphicCaptcha) {
      return {
        acted: true,
        message: '⚠️ 提交后官方弹出了图形人机验证，请查看下方放大现场截图',
      };
    }
    if (!submitRes.clicked) {
      return {
        acted: true,
        message: submitRes.disabled
          ? `⚠️ 已填入 ${code}，但官方「${submitRes.text || '确定'}」按钮仍为禁用态，请核对验证码位数并查看下方现场`
          : `⚠️ 已填入 ${code}，但未找到可点击的官方确认按钮，请查看下方放大现场截图`,
      };
    }
    return {
      acted: true,
      message: `⏳ 已填入 ${code} 并精准点击官方「${submitRes.text}」，等待官方校验结果…`,
    };
  }
  return { acted: false, message: '' };
}

export async function waitIfSecurityPrompt(platform, page, helpers, { resumeStepText = '' } = {}) {
  const meta = SOCIAL_PLATFORMS[platform];
  let state = await detectSecurityAcrossFrames(page);
  if (!state.matched) return false;

  // 监听官方短信发送与校验接口 JSON 回执，第一时间向老板播报真实接口状态（成功/错误码/频控）
  const apiEvents = [];
  const onVerifyResp = async (res) => {
    const u = res.url();
    if (!/(sms|verify|captcha|risk|safecenter|geetest|gaia-vgate|tel\/send|check_code|vu\/web\/add)/i.test(u)) return;
    if (res.status() !== 200) return;
    try {
      const ct = (res.headers()?.['content-type'] || '').toLowerCase();
      if (!ct.includes('json')) return;
      const j = await res.json();
      if (j && typeof j === 'object' && ('code' in j || 'status_code' in j)) {
        const parsed = /gaia-vgate/i.test(u)
          ? parseBilibiliVerifyResponse(u, j)
          : {
              code: typeof j.code === 'number' ? j.code : Number(j.status_code ?? 0),
              message: String(j.message || j.msg || j.status_msg || '').trim(),
            };
        apiEvents.push({ url: u, code: parsed.code, message: parsed.message, ts: Date.now() });
        console.log(`[sms-verify-api] ${platform} code=${parsed.code} msg="${parsed.message}" url=${u.split('?')[0]}`);
      }
    } catch {
      // ignore non-JSON
    }
  };
  page.on('response', onVerifyResp);

  try {
    // 抖音若默认落在「接收短信验证码」弹窗且提供「使用原设备扫码」，先切到官方扫码二维码，方便远程 1 秒扫码放行
    let switchedToQr = false;
    const trySwitchToQr = async () => {
      if (platform !== 'douyin' || switchedToQr) return false;
      const clicked = await clickFirstVisible(state.frame || page, [
        { text: '使用原设备扫码', exact: true },
        'span:has-text("使用原设备扫码")',
        'a:has-text("使用原设备扫码")',
        'div:has-text("使用原设备扫码")',
        'button:has-text("使用原设备扫码")',
      ]);
      if (clicked) {
        switchedToQr = true;
        await sleep(1800);
        return true;
      }
      return false;
    };
    if (state.hasSmsToggle) {
      await trySwitchToQr();
    }

    const deadline = Date.now() + HUMAN_CONFIRM_TIMEOUT_MS;
    const timeoutMin = Math.round(HUMAN_CONFIRM_TIMEOUT_MS / 60_000);
    let lastShot = 0;
    let customNotice = '';
    let customNoticeUntil = 0;
    while (Date.now() < deadline) {
      if (await helpers.isCancelled()) throw new Error('任务已取消');
      state = await detectSecurityAcrossFrames(page);
      if (!state.matched) {
        await helpers
          .reportProgress({
            status: 'running',
            step_text: resumeStepText || `${meta.label}安全验证已通过，正在核验最终发布结果…`,
            scan_hint: '',
            qr_image_data_url: '',
          })
          .catch(() => {});
        await sleep(1200);
        return true;
      }

      if (state.hasSmsToggle && !switchedToQr) {
        await trySwitchToQr();
      }

      // 接收并执行老板在 GameOS 弹窗点「发送短信验证码」或输入 6 位验证码的指令
      if (typeof helpers.consumeVerifyCommand === 'function') {
        const cmd = await helpers.consumeVerifyCommand().catch(() => null);
        if (cmd) {
          const res = await executeSmsVerifyCommand(state.frame || page, page, cmd, apiEvents);
          if (res.acted) {
            customNotice = res.message;
            customNoticeUntil = Date.now() + 18_000;
            lastShot = 0; // 立即刷新最新放大现场截图给老板看结果
            continue;
          }
        }
      }

      // 二维码过期时自动点刷新
      const refreshed = await clickFirstVisible(state.frame || page, [
        { text: '刷新二维码' },
        { text: '点击刷新' },
        { text: '二维码已失效' },
        { text: '二维码已过期' },
      ]);
      if (refreshed) {
        await sleep(1500);
        lastShot = 0;
      }

      if (Date.now() - lastShot >= 3500) {
        lastShot = Date.now();
        const qrDetail = await capturePlatformQrDetail(platform, page);
        const isQrMode = (qrDetail.isRealQr || Boolean(state.hasQrModal)) && !state.hasSmsModal && !state.hasGraphicCaptcha;
        const imgData =
          qrDetail.isRealQr && isQrMode
            ? qrDetail.dataUrl
            : await captureVerifyModalScreenshot(page, state.frame || page);

        const activeNotice = Date.now() < customNoticeUntil ? customNotice : '';
        const phoneTag = state.maskedPhone ? `（绑定手机 ${state.maskedPhone}）` : '';
        const cdTag = state.countdownSec > 0 ? ` · 冷却 ${state.countdownSec}s` : '';
        const toastTag = state.errorToast ? ` · 官方提示：${state.errorToast}` : '';

        await helpers.reportProgress({
          status: 'awaiting_scan',
          step_text:
            activeNotice ||
            (isQrMode
              ? `${meta.label}触发发布安全确认，请用手机【${meta.scanAppName}】扫码确认`
              : state.hasGraphicCaptcha
                ? `⚠️ ${meta.label}弹出官方图形人机验证，请查看下方放大现场`
                : `${meta.label}触发手机短信验证${phoneTag}${cdTag}${toastTag}`),
          scan_hint: isQrMode
            ? `请打开原设备【${meta.scanAppName}】扫一扫下方官方确认二维码（确认后将自动完成发布并记住设备信任态）`
            : state.hasGraphicCaptcha
              ? `[SMS] ${meta.label}触发图形人机验证，自动脚本不绕过图形验证码；如短信已发往${state.maskedPhone || '手机'}可直接输入 6 位验证码提交`
              : `[SMS] ${meta.label}要求验证绑定手机${state.maskedPhone ? ` ${state.maskedPhone}` : ''}：先点「1. 发送短信验证码」，收到短信后输入 6 位数字并点「提交」即可自动放行${cdTag}${toastTag}`,
          qr_image_data_url: imgData,
        });
      }
      await sleep(1200);
    }

    throw new Error(`等待${meta.label}发布安全验证超时（${timeoutMin} 分钟），作品尚未发布，请重试并完成验证`);
  } finally {
    page.off('response', onVerifyResp);
  }
}
