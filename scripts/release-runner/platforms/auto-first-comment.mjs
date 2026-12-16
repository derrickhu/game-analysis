/**
 * 多平台发布后自动补发引导首评与置顶模块（B 站 / 抖音 / 小红书）。
 */
import {
  SOCIAL_PLATFORMS,
  clickFirstVisible,
  findFirstVisibleLocator,
  sleep,
} from './session-and-browser.mjs';
import { normalizeCommentMatchFp } from './platform-parsers.mjs';

/**
 * M2.2 规范化自动首评文本（草稿模式、空文案、或小红书默认防「AI托管互动」风控直接跳过，超长安全截断至 240 字）。
 */
export function buildAutoFirstCommentText(job, isDraft = false) {
  if (isDraft) return '';
  if (
    String(job?.platform || '').trim().toLowerCase() === 'xiaohongshu' &&
    process.env.XHS_ALLOW_AUTO_COMMENT !== 'true'
  ) {
    return '';
  }
  const raw = String(job?.pinned_comment || '').replace(/\r\n/g, '\n').trim();
  if (!raw) return '';
  return raw.length > 240 ? `${raw.slice(0, 237)}...` : raw;
}

/**
 * M2.2 格式化首评回执片段（诚实回报实测结果，不造假）。
 */
export function formatFirstCommentReceipt(res) {
  if (!res || res.skipped) return '';
  if (res.ok) {
    return res.pinned ? ' · 首评已自动发并置顶' : ' · 首评已自动发出';
  }
  const reason = String(res.reason || '待过审后可补发').slice(0, 36);
  return ` · 首评待补发(${reason})`;
}

/**
 * 构造带官方 xsec_token 的小红书笔记详情页 URL（无 token 直接访问 /explore/<id> 会被官方 300031 拦 404）。
 */
export function buildXhsExploreCommentUrl(feedId, xsecToken, xsecSource = 'pc_creatormng') {
  const id = String(feedId || '').trim();
  const tok = String(xsecToken || '').trim();
  if (!id || !tok) return '';
  const src = String(xsecSource || 'pc_creatormng').trim() || 'pc_creatormng';
  return `https://www.xiaohongshu.com/explore/${encodeURIComponent(id)}?xsec_token=${encodeURIComponent(tok)}&xsec_source=${encodeURIComponent(src)}`;
}

/**
 * 在小红书 /api/galaxy/v2/creator/note/user/posted 列表中精准定位刚发布的新笔记（返回含 xsec_token 的原始项）。
 */
export function findMatchingXhsNote(notes, { noteId = '', titleText = '', startedAtMs = 0 } = {}) {
  if (!Array.isArray(notes) || notes.length === 0) return null;
  const cleanId = String(noteId || '').trim();
  if (cleanId) {
    const exact = notes.find((n) => String(n?.id || '').trim() === cleanId);
    if (exact) return exact;
  }
  const titleFp = normalizeCommentMatchFp(titleText);
  const needles = [titleFp.slice(0, 14), titleFp.slice(0, 8)].filter((s) => s.length >= 4);
  const cutoff = startedAtMs ? startedAtMs - 3 * 60_000 : 0;

  if (needles.length > 0) {
    for (const n of notes) {
      const fp = normalizeCommentMatchFp(n?.display_title || n?.title || '');
      if (!fp) continue;
      if (needles.some((k) => fp.includes(k))) {
        const vt = Number(n?.visible_time || 0);
        const ts = vt > 0 ? (vt > 1e12 ? vt : vt * 1000) : Date.parse(String(n?.time || '').replace(' ', 'T')) || 0;
        if (!cutoff || !ts || ts >= cutoff) return n;
      }
    }
  }
  if (!needles.length && !cleanId && notes[0]?.id) {
    return notes[0];
  }
  return null;
}

/**
 * 在抖音创作者后台「评论管理 → 选择作品」弹窗列表中定位目标视频索引（Fail-Closed：找不到返回 -1）。
 */
export function pickDouyinCommentWorkIndex(items, { titleText = '', bodyText = '' } = {}) {
  if (!Array.isArray(items) || items.length === 0) return -1;
  const titleFp = normalizeCommentMatchFp(titleText);
  const bodyFp = normalizeCommentMatchFp(bodyText);
  const needles = [
    titleFp.slice(0, 14),
    titleFp.slice(0, 8),
    bodyFp.slice(0, 14),
    bodyFp.slice(0, 8),
  ].filter((s) => s.length >= 4);
  if (needles.length === 0) return 0;

  for (let i = 0; i < items.length; i += 1) {
    const fp = normalizeCommentMatchFp(items[i]?.text || items[i] || '');
    if (!fp) continue;
    if (needles.some((k) => fp.includes(k))) return i;
  }
  return -1;
}

/**
 * 统一解析抖音/小红书评论提交 POST 接口 JSON 回执（Fail-Closed）。
 */
export function evaluatePlatformCommentApiResult(platform, payload) {
  if (!payload || typeof payload !== 'object') {
    return { decided: false, ok: false, reason: '' };
  }
  if (platform === 'douyin') {
    const code =
      payload.status_code !== undefined
        ? Number(payload.status_code)
        : payload.code !== undefined
          ? Number(payload.code)
          : NaN;
    if (!Number.isFinite(code)) return { decided: false, ok: false, reason: '' };
    if (code === 0) return { decided: true, ok: true, reason: '' };
    const msg = String(payload.status_msg || payload.message || payload.msg || `status_code=${code}`).trim();
    return {
      decided: true,
      ok: false,
      reason: /审核|不可评|关闭|不存在/.test(msg) ? '作品审核中暂不可评' : msg.slice(0, 36),
    };
  }
  if (platform === 'xiaohongshu') {
    if (payload.success === true || Number(payload.code) === 0) {
      return { decided: true, ok: true, reason: '' };
    }
    if (payload.success === false || (payload.code !== undefined && Number(payload.code) !== 0)) {
      const msg = String(payload.msg || payload.message || `code=${payload.code ?? 'err'}`).trim();
      return {
        decided: true,
        ok: false,
        reason: /审核|不可评|无法浏览|频繁/.test(msg) ? msg.slice(0, 36) : msg.slice(0, 36),
      };
    }
  }
  return { decided: false, ok: false, reason: '' };
}

/**
 * 打开小红书笔记管理页并拦截官方 /api/galaxy/v2/creator/note/user/posted 返回完整笔记列表（含 xsec_token）。
 */
export async function fetchXhsPostedNotesViaManager(page, { waitMs = 4200 } = {}) {
  let notes = [];
  const onResp = async (res) => {
    const u = res.url();
    if (res.status() !== 200 || !u.includes('/api/galaxy/v2/creator/note/user/posted')) return;
    try {
      const j = await res.json();
      if (Array.isArray(j?.data?.notes) && j.data.notes.length >= notes.length) {
        notes = j.data.notes;
      }
    } catch {
      // ignore
    }
  };
  page.on('response', onResp);
  try {
    await page
      .goto(SOCIAL_PLATFORMS.xiaohongshu.manageUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 })
      .catch(() => {});
    const deadline = Date.now() + waitMs;
    while (Date.now() < deadline && notes.length === 0) {
      await sleep(350);
    }
    await sleep(400);
  } finally {
    page.off('response', onResp);
  }
  return notes;
}

/**
 * M2.2 发表成功后自动补发引导首评（含该平台专属归因口令与互动提问）。
 * 严格非致命 + Fail-Closed 验真：所有平台必须经过官方接口 code=0 / DOM 可见评论实证才报成功，绝不造假。
 */
export async function tryPostAutoFirstComment({
  platform,
  context,
  page,
  feedId,
  biliAid,
  titleText = '',
  bodyText = '',
  xhsXsecToken = '',
  xhsXsecSource = '',
  commentText,
  dryRun = false,
}) {
  const text = String(commentText || '').replace(/\r\n/g, '\n').trim().slice(0, 240);
  if (!text) return { ok: false, skipped: true };

  try {
    // ── 1) B 站：官方 reply/add + reply/top（支持刚投稿索引延迟 1 次重试）─────────
    if (platform === 'bilibili') {
      const cookies = await context.cookies('https://www.bilibili.com').catch(() => []);
      const csrf = String(cookies.find((c) => c.name === 'bili_jct')?.value || '').trim();
      let aid = Number(biliAid || 0);
      if (!aid && feedId && /^av(\d+)$/i.test(feedId)) {
        aid = Number(feedId.replace(/^av/i, ''));
      }
      if (!aid && feedId && /^BV/i.test(feedId)) {
        const info = await page
          .evaluate(async (bvid) => {
            const r = await fetch(`https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`, {
              credentials: 'include',
            });
            return r.json();
          }, feedId)
          .catch(() => null);
        aid = Number(info?.data?.aid || 0);
      }
      if (!csrf || !aid) return { ok: false, reason: '稿件刚提交尚在转码' };

      if (dryRun) {
        return { ok: true, dryRun: true, pinned: false, aid };
      }

      await page.waitForTimeout(2000);
      const sendBiliReply = () =>
        page
          .evaluate(
            async ({ oid, message, jct }) => {
              const body = new URLSearchParams({
                oid: String(oid),
                type: '1',
                message,
                plat: '1',
                csrf: jct,
              });
              const r = await fetch('https://api.bilibili.com/x/v2/reply/add', {
                method: 'POST',
                credentials: 'include',
                headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                body: body.toString(),
              });
              return r.json();
            },
            { oid: aid, message: text, jct: csrf },
          )
          .catch(() => null);

      let replyRes = await sendBiliReply();
      if (replyRes?.code !== 0) {
        const firstMsg = String(replyRes?.message || `code=${replyRes?.code ?? 'err'}`);
        if (/审核|关闭|不存在|稿件|12002|12009/.test(firstMsg)) {
          await page.waitForTimeout(6000);
          replyRes = await sendBiliReply();
        }
      }
      if (replyRes?.code !== 0) {
        const msg = String(replyRes?.message || `code=${replyRes?.code ?? 'err'}`);
        return { ok: false, apiUrl: 'api.bilibili.com/x/v2/reply/add', reason: /审核|关闭|不存在/.test(msg) ? '稿件审核中暂不可评' : msg.slice(0, 36) };
      }
      const rpid = Number(replyRes?.data?.rpid || 0);
      let pinned = false;
      if (rpid > 0) {
        const pinBiliReply = () =>
          page
            .evaluate(
              async ({ oid, rid, jct }) => {
                const body = new URLSearchParams({
                  oid: String(oid),
                  type: '1',
                  rpid: String(rid),
                  action: '1',
                  csrf: jct,
                });
                const r = await fetch('https://api.bilibili.com/x/v2/reply/top', {
                  method: 'POST',
                  credentials: 'include',
                  headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                  body: body.toString(),
                });
                return r.json();
              },
              { oid: aid, rid: rpid, jct: csrf },
            )
            .catch(() => null);

        await page.waitForTimeout(1500);
        let topRes = await pinBiliReply();
        if (topRes?.code !== 0) {
          await page.waitForTimeout(3000);
          topRes = await pinBiliReply();
        }
        pinned = topRes?.code === 0;
      }
      return { ok: true, pinned, apiUrl: 'api.bilibili.com/x/v2/reply/add' };
    }

    // ── 2) 抖音：复用已登录的创作者后台「评论管理」页（绝不走无输入框的 www.douyin.com/video）──
    if (platform === 'douyin') {
      const commentManageUrl = 'https://creator.douyin.com/creator-micro/interactive/comment';
      const titleFp = normalizeCommentMatchFp(titleText);
      const bodyFp = normalizeCommentMatchFp(bodyText);
      const matchNeedles = [
        titleFp.slice(0, 14),
        titleFp.slice(0, 8),
        bodyFp.slice(0, 14),
        bodyFp.slice(0, 8),
      ].filter((s) => s.length >= 4);

      const loadAndSelectDouyinWork = async () => {
        await page.goto(commentManageUrl, { waitUntil: 'domcontentloaded', timeout: 18_000 }).catch(() => {});
        await page.waitForTimeout(3200);

        const editorLoc = page
          .locator('[contenteditable="true"][placeholder*="有爱评论"], [contenteditable="true"]')
          .first();
        const pickBtn = page.locator('button:has-text("选择作品")').first();
        const editorVis = await editorLoc.isVisible({ timeout: 5000 }).catch(() => false);
        const pickVis = await pickBtn.isVisible({ timeout: 2000 }).catch(() => false);
        if (!editorVis && !pickVis) {
          return { ready: false, matched: false, currentTitle: '', reason: '评论管理页未加载评论框' };
        }

        // 先检查默认选中的最新作品是否已经命中目标视频
        const headerFp = await page
          .evaluate(() => {
            const raw = (document.body?.innerText || '').slice(0, 500);
            return raw;
          })
          .catch(() => '');
        const cleanHeaderFp = normalizeCommentMatchFp(headerFp);
        if (matchNeedles.length === 0 || matchNeedles.some((k) => cleanHeaderFp.includes(k))) {
          return { ready: true, matched: true, currentTitle: headerFp.slice(0, 80) };
        }

        // 默认作品未命中目标 → 打开「选择作品」弹窗精准选择
        if (!pickVis) {
          return { ready: true, matched: false, currentTitle: '', reason: '未找到选择作品按钮' };
        }
        await pickBtn.click({ timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(1800);

        const modalItems = await page
          .evaluate(() => {
            const dlg = document.querySelector('.semi-modal, [role="dialog"], [class*="modal"]');
            if (!dlg) return [];
            return [...dlg.querySelectorAll('.creator-unified-work')].map((el, idx) => ({
              idx,
              text: (el.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 180),
            }));
          })
          .catch(() => []);
        const hitIdx = pickDouyinCommentWorkIndex(modalItems, { titleText, bodyText });
        if (hitIdx < 0) {
          await page.keyboard.press('Escape').catch(() => {});
          return { ready: true, matched: false, currentTitle: '', reason: '作品转码审核中暂未进入评论管理' };
        }

        const picked = await page
          .evaluate((idx) => {
            const dlg = document.querySelector('.semi-modal, [role="dialog"], [class*="modal"]');
            const els = dlg ? [...dlg.querySelectorAll('.creator-unified-work')] : [];
            const target = els[idx];
            if (!target) return false;
            target.scrollIntoView({ block: 'center' });
            target.click();
            return true;
          }, hitIdx)
          .catch(() => false);
        await page.waitForTimeout(1800);
        return {
          ready: true,
          matched: picked,
          currentTitle: modalItems[hitIdx]?.text || '',
          reason: picked ? '' : '点击目标作品失败',
        };
      };

      let dySel = await loadAndSelectDouyinWork();
      if (!dySel.matched) {
        // 新作品刚发出可能需数秒进入评论管理索引，等待 6 秒重试一次
        await page.waitForTimeout(6000);
        dySel = await loadAndSelectDouyinWork();
      }
      if (!dySel.ready || !dySel.matched) {
        return { ok: false, reason: dySel.reason || '作品审核中暂未开放评论管理' };
      }

      const editor = page
        .locator('[contenteditable="true"][placeholder*="有爱评论"], [contenteditable="true"]')
        .first();
      if (!(await editor.isVisible({ timeout: 4000 }).catch(() => false))) {
        return { ok: false, reason: '作品审核中暂未开放评论框' };
      }
      await editor.click({ timeout: 3000 });
      await page.waitForTimeout(200);
      await page.keyboard.insertText(text);
      await page.waitForTimeout(350);

      const inputLen = await editor.evaluate((el) => (el.innerText || el.textContent || '').trim().length).catch(() => 0);
      if (inputLen === 0) return { ok: false, reason: '抖音评论框写入失败' };

      const sendBtn = page.getByRole('button', { name: '发送', exact: true }).first();
      const sendVis = await sendBtn.isVisible({ timeout: 3000 }).catch(() => false);
      const sendDisabled = sendVis ? await sendBtn.isDisabled().catch(() => false) : true;
      if (!sendVis || sendDisabled) return { ok: false, reason: '抖音发送按钮未就绪' };

      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          pinned: false,
          matchedWorkTitle: dySel.currentTitle.slice(0, 60),
          inputLength: inputLen,
        };
      }

      let apiVerdict = null;
      let apiUrl = '';
      const onDyCommentResp = async (res) => {
        if (res.request().method() !== 'POST') return;
        const u = res.url();
        if (!/comment\/(?:publish|create|reply|post)|interactive\/comment/i.test(u)) return;
        if (/list|get|count/i.test(u)) return;
        try {
          const j = await res.json();
          const ev = evaluatePlatformCommentApiResult('douyin', j);
          if (ev.decided) {
            apiVerdict = ev;
            apiUrl = u.split('?')[0];
          }
        } catch {
          // ignore
        }
      };
      page.on('response', onDyCommentResp);

      const commentPrefix = text.slice(0, Math.min(14, text.length));
      let domConfirmed = false;
      try {
        await sendBtn.click({ timeout: 4000 });
        const verifyDeadline = Date.now() + 7000;
        while (Date.now() < verifyDeadline) {
          if (apiVerdict?.decided) break;
          domConfirmed = await page
            .evaluate((prefix) => {
              const ed = document.querySelector('[contenteditable="true"][placeholder*="有爱评论"], [contenteditable="true"]');
              const cleared = !ed || !(ed.innerText || '').trim();
              const bodyTxt = document.body?.innerText || '';
              return cleared && prefix.length >= 4 && bodyTxt.includes(prefix);
            }, commentPrefix)
            .catch(() => false);
          if (domConfirmed) break;
          await page.waitForTimeout(450);
        }
      } finally {
        page.off('response', onDyCommentResp);
      }

      if (apiVerdict?.decided && !apiVerdict.ok) {
        return { ok: false, apiUrl, reason: apiVerdict.reason || '抖音评论接口返回拒绝' };
      }
      if (!apiVerdict?.ok && !domConfirmed) {
        return { ok: false, apiUrl, reason: '抖音评论提交后未收到官方回执' };
      }

      // 顺手尝试点击「置顶」按钮（非致命）
      let pinned = false;
      await page.waitForTimeout(1400);
      const pinBtn = page.locator('button:has-text("置顶"), span:has-text("置顶")').first();
      if (await pinBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
        await pinBtn.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(800);
        const okDlg = page.locator('.semi-modal button:has-text("确定"), [role="dialog"] button:has-text("确定")').first();
        if (await okDlg.isVisible({ timeout: 1000 }).catch(() => false)) {
          await okDlg.click({ timeout: 2500 }).catch(() => {});
          await page.waitForTimeout(1000);
        }
        pinned = await page
          .evaluate(() => /取消置顶|已置顶/.test(document.body?.innerText || ''))
          .catch(() => false);
      }
      return { ok: true, pinned, apiUrl };
    }

    // ── 3) 小红书：必须携带官方 xsec_token + xsec_source 打开真实详情页并实证验真 ──────
    if (platform === 'xiaohongshu') {
      let noteId = String(feedId || '').trim();
      let token = String(xhsXsecToken || '').trim();
      let source = String(xhsXsecSource || 'pc_creatormng').trim();

      // 若缺少 noteId 或 xsec_token，先回查笔记管理接口补齐（重试一次兼容刚发布索引延迟）
      if (!noteId || !token) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (attempt > 0) await page.waitForTimeout(5000);
          const notes = await fetchXhsPostedNotesViaManager(page, { waitMs: 4200 });
          const hit = findMatchingXhsNote(notes, { noteId, titleText });
          if (hit?.id && hit?.xsec_token) {
            noteId = String(hit.id);
            token = String(hit.xsec_token);
            source = String(hit.xsec_source || 'pc_creatormng');
            break;
          }
        }
      }

      const exploreUrl = buildXhsExploreCommentUrl(noteId, token, source);
      if (!exploreUrl) {
        return { ok: false, reason: '笔记审核中暂未生成可评链接' };
      }

      await page.goto(exploreUrl, { waitUntil: 'domcontentloaded', timeout: 18_000 }).catch(() => {});
      await page.waitForTimeout(3000);

      // Fail-Closed：校验未被小红书 300031 重定向到 404
      const blockedReason = await page
        .evaluate(() => {
          const href = location.href || '';
          const txt = document.body?.innerText || '';
          if (href.includes('/404') || /300031|当前笔记暂时无法浏览|笔记不见了/.test(txt)) {
            return '笔记审核中暂不可浏览';
          }
          return '';
        })
        .catch(() => '');
      if (blockedReason) return { ok: false, reason: blockedReason };

      // 小红书笔记页底部的 #content-textarea 初始会被 .not-active.inner-when-not-active 浮层盖住，
      // 必须先真实点击浮层/评论图标激活输入态，否则直接点 #content-textarea 会被拦截超时！
      const notActiveOverlay = page.locator('.not-active.inner-when-not-active, .inner-when-not-active .inner, .inner-when-not-active').first();
      if (await notActiveOverlay.isVisible({ timeout: 2500 }).catch(() => false)) {
        await notActiveOverlay.click({ timeout: 3500 }).catch(async () => {
          const chatIcon = page.locator('.engage-bar .chat-wrapper, .interact-container .chat-wrapper').first();
          if (await chatIcon.isVisible({ timeout: 1500 }).catch(() => false)) {
            await chatIcon.click({ timeout: 2500 }).catch(() => {});
          }
        });
        await page.waitForTimeout(600);
      }

      const input = page.locator('#content-textarea, [contenteditable="true"].content-input').first();
      if (!(await input.isVisible({ timeout: 3500 }).catch(() => false))) {
        return { ok: false, reason: '笔记审核中暂未开放评论框' };
      }

      await input.click({ timeout: 3000 }).catch(async () => {
        await input.evaluate((el) => el.focus()).catch(() => {});
      });
      await page.waitForTimeout(250);
      await page.keyboard.insertText(text);
      await page.waitForTimeout(450);

      const inputLen = await input.evaluate((el) => (el.innerText || el.textContent || '').trim().length).catch(() => 0);
      if (inputLen === 0) return { ok: false, reason: '小红书评论框写入失败' };

      // 确认「发送」按钮已从 .gray 置灰态激活
      const submitBtn = page.locator('button.btn.submit:not(.gray), button.submit:not(.gray), button:has-text("发送")').first();
      const submitVis = await submitBtn.isVisible({ timeout: 3500 }).catch(() => false);
      const submitIsGray = submitVis
        ? await submitBtn.evaluate((el) => String(el.className || '').includes('gray') || Boolean(el.disabled)).catch(() => false)
        : true;
      if (!submitVis || submitIsGray) {
        return { ok: false, reason: '小红书发送按钮未激活' };
      }

      if (dryRun) {
        return {
          ok: true,
          dryRun: true,
          pinned: false,
          noteId,
          inputLength: inputLen,
          url: exploreUrl.slice(0, 88),
        };
      }

      let apiVerdict = null;
      let apiUrl = '';
      const onXhsCommentResp = async (res) => {
        if (res.request().method() !== 'POST') return;
        const u = res.url();
        if (!/\/api\/sns\/web\/v\d+\/comment\/post|\/comment\/post/i.test(u)) return;
        try {
          const j = await res.json();
          const ev = evaluatePlatformCommentApiResult('xiaohongshu', j);
          if (ev.decided) {
            apiVerdict = ev;
            apiUrl = u.split('?')[0];
          }
        } catch {
          // ignore
        }
      };
      page.on('response', onXhsCommentResp);

      const commentPrefix = text.slice(0, Math.min(14, text.length));
      let domConfirmed = false;
      try {
        await submitBtn.click({ timeout: 4000 });
        const verifyDeadline = Date.now() + 7000;
        while (Date.now() < verifyDeadline) {
          if (apiVerdict?.decided) break;
          domConfirmed = await page
            .evaluate((prefix) => {
              const inp = document.querySelector('#content-textarea, [contenteditable="true"].content-input');
              const cleared = !inp || !(inp.innerText || inp.textContent || '').trim();
              const listTxt = document.querySelector('.comments-container, .list-container')?.innerText || document.body?.innerText || '';
              return cleared && prefix.length >= 4 && listTxt.includes(prefix);
            }, commentPrefix)
            .catch(() => false);
          if (domConfirmed) break;
          await page.waitForTimeout(450);
        }
      } finally {
        page.off('response', onXhsCommentResp);
      }

      if (apiVerdict?.decided && !apiVerdict.ok) {
        return { ok: false, apiUrl, reason: apiVerdict.reason || '小红书评论接口返回拒绝' };
      }
      if (!apiVerdict?.ok && !domConfirmed) {
        return { ok: false, apiUrl, reason: '小红书评论提交后未收到官方回执' };
      }

      return { ok: true, pinned: false, apiUrl };
    }

    return { ok: false, skipped: true };
  } catch (err) {
    return { ok: false, reason: (err instanceof Error ? err.message : String(err)).slice(0, 36) };
  }
}
