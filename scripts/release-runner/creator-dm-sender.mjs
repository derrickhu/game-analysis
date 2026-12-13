/**
 * 受控低频站内私信执行器（面向 GameOS 达人主动建联 CRM）
 *
 * 安全红线：
 * 1. 仅执行负责人在 GameOS 明确勾选派发的 `dm_job_status = 'queued'` 任务；
 * 2. B 站优先走官方 Web IM JSON 接口（无需起浏览器，毫秒级返回真实错误码）；
 * 3. 抖音 / 小红书 / 快手使用本机已有登录态，遇风控或对方关闭陌生人私信时如实回传失败原因，绝不强绕。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const SOCIAL_SESSIONS_DIR = path.join(os.homedir(), '.config', 'luckygua-release-runner', 'social-sessions');
const CHROME_PATH =
  process.env.RUNNER_CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function loadPlatformSession(platform) {
  const fileMap = {
    bilibili: 'bilibili__luckygua_bilibili.json',
    douyin: 'douyin__luckygua_douyin.json',
    xiaohongshu: 'xiaohongshu__luckygua_xhs.json',
    kuaishou: 'kuaishou__luckygua_kuaishou.json',
  };
  const fname = fileMap[platform];
  if (!fname) return null;
  const full = path.join(SOCIAL_SESSIONS_DIR, fname);
  if (!fs.existsSync(full)) return null;
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return null;
  }
}

function getCookiesList(sess) {
  return sess?.storageState?.cookies || sess?.cookies || [];
}

/**
 * B 站官方 Web IM 发送私信
 */
async function sendBilibiliDm(job) {
  const sess = loadPlatformSession('bilibili');
  if (!sess) return { ok: false, error: '未找到本机 B 站登录态，请先在 GameOS 扫码绑定 B 站' };
  const cookies = getCookiesList(sess).filter((c) => /bilibili\.com$/i.test(c.domain || ''));
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const csrf = cookies.find((c) => c.name === 'bili_jct')?.value || '';
  const senderUid = cookies.find((c) => c.name === 'DedeUserID')?.value || '';
  if (!csrf || !senderUid) {
    return { ok: false, error: 'B 站会话缺少 bili_jct/DedeUserID，请重新扫码续期' };
  }
  const receiverId =
    String(job.platform_uid || '').replace(/\D+/g, '') ||
    (String(job.profile_url || '').match(/space\.bilibili\.com\/(\d+)/)?.[1] || '');
  if (!receiverId) {
    return { ok: false, error: '缺少 B 站目标用户 MID（platform_uid 或 space.bilibili.com 链接）' };
  }
  const contentText = String(job.dm_template || '').trim();
  if (!contentText) return { ok: false, error: '私信内容为空' };

  const devId = 'XXXXXXXX-XXXX-4XXX-YXXX-XXXXXXXXXXXX'.replace(/[XY]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'X' ? r : (r & 0x3) | 0x8;
    return v.toString(16).toUpperCase();
  });

  const form = new URLSearchParams();
  form.set('msg[sender_uid]', senderUid);
  form.set('msg[receiver_id]', receiverId);
  form.set('msg[receiver_type]', '1');
  form.set('msg[msg_type]', '1');
  form.set('msg[msg_status]', '0');
  form.set('msg[content]', JSON.stringify({ content: contentText }));
  form.set('msg[timestamp]', String(Math.floor(Date.now() / 1000)));
  form.set('msg[new_face_version]', '0');
  form.set('msg[dev_id]', devId);
  form.set('from_firework', '0');
  form.set('build', '0');
  form.set('mobi_app', 'web');
  form.set('csrf_token', csrf);
  form.set('csrf', csrf);

  const res = await fetch('https://api.vc.bilibili.com/web_im/v1/web_im/send_msg', {
    method: 'POST',
    headers: {
      Cookie: cookieHeader,
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Origin: 'https://message.bilibili.com',
      Referer: `https://message.bilibili.com/#/whisper/mid${receiverId}`,
      'User-Agent': DEFAULT_UA,
    },
    body: form.toString(),
  });
  const json = await res.json().catch(() => null);
  if (json && Number(json.code) === 0) {
    return { ok: true, external_msg_id: String(json.data?.msg_key || '') };
  }
  const errCode = json?.code ?? res.status;
  const errMsg = json?.message || json?.msg || `HTTP ${res.status}`;
  return { ok: false, error: `B站私信返回(${errCode}): ${errMsg}` };
}

/**
 * 抖音创作者中心私信续聊（用于已在收件箱里的对话直接回复）
 */
async function sendDouyinCreatorChatReply(creatorName, contentText) {
  const sess = loadPlatformSession('douyin');
  if (!sess) return { ok: false, error: '未找到本机抖音登录态' };
  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 850 },
      storageState: sess.storageState || { cookies: getCookiesList(sess), origins: [] },
      userAgent: DEFAULT_UA,
    });
    const page = await context.newPage();
    await page.goto('https://creator.douyin.com/creator-micro/data/following/chat', {
      waitUntil: 'domcontentloaded',
      timeout: 22_000,
    });
    await page.waitForTimeout(4500);

    const threadItem = page.locator(`text=${creatorName}`).first();
    if (!(await threadItem.isVisible().catch(() => false))) {
      return { ok: false, error: 'not_in_chat_list' };
    }
    await threadItem.click();
    await page.waitForTimeout(1800);

    const input = page
      .locator('textarea, [contenteditable="true"], input[placeholder*="私信"], input[placeholder*="发送"]')
      .last();
    if (!(await input.isVisible().catch(() => false))) {
      return { ok: false, error: '抖音私信窗口未找到输入框' };
    }
    await input.click();
    await page.keyboard.type(contentText, { delay: 16 });
    await page.waitForTimeout(400);
    const sendBtn = page.locator('button:has-text("发送"), span:has-text("发送")').last();
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(1800);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    await browser.close();
  }
}

/**
 * 通用浏览器端私信发送（抖音 / 小红书 / 快手）：打开达人主页 -> 点私信 -> 发消息
 */
async function sendBrowserProfileDm(job) {
  const platform = job.platform;
  const sess = loadPlatformSession(platform);
  if (!sess) return { ok: false, error: `未找到 ${platform} 登录态` };
  const profileUrl = String(job.profile_url || '').trim();
  if (!/^https?:\/\//i.test(profileUrl)) {
    return { ok: false, error: '缺少有效达人主页链接 profile_url' };
  }
  const contentText = String(job.dm_template || '').trim();
  if (!contentText) return { ok: false, error: '私信内容为空' };

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      storageState: sess.storageState || { cookies: getCookiesList(sess), origins: [] },
      userAgent: DEFAULT_UA,
    });
    const page = await context.newPage();
    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForTimeout(4500);

    // 定位主页「私信 / 发消息」按钮
    const dmBtn = page
      .locator('button:has-text("私信"), a:has-text("私信"), div[role="button"]:has-text("私信"), span:has-text("私信")')
      .first();
    if (!(await dmBtn.isVisible().catch(() => false))) {
      return { ok: false, error: `${platform} 主页未找到可点击的「私信」按钮（可能对方关闭陌生人私信或需 App 发送）` };
    }
    await dmBtn.click();
    await page.waitForTimeout(2500);

    const input = page
      .locator('textarea, [contenteditable="true"], input[placeholder*="私信"], input[placeholder*="消息"]')
      .last();
    if (!(await input.isVisible().catch(() => false))) {
      return { ok: false, error: `${platform} 私信输入框未出现（可能受平台隐私限制）` };
    }
    await input.click();
    await page.keyboard.type(contentText, { delay: 18 });
    await page.waitForTimeout(500);

    const sendBtn = page.locator('button:has-text("发送"), span:has-text("发送")').last();
    if (await sendBtn.isVisible().catch(() => false)) {
      await sendBtn.click();
    } else {
      await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(2200);

    // 检测平台发信后的真实限流/隐私弹窗提示，避免静默漏发或触风控继续连发
    const postToast = await page
      .evaluate(() => {
        const text = (document.body?.innerText || '').slice(-2000);
        const patterns = [
          /今日.*上限|当日.*上限|陌生人私信.*上限|达到上限|超过.*次数限制|明天再试|次日再试/,
          /发送过于频繁|操作过于频繁|操作频繁|频率过快|请稍后再试|安全验证|拖动滑块/,
          /对方已开启隐私|无法向对方发送|仅接受关注|暂不接收陌生人私信|已将你拉黑/,
        ];
        for (const re of patterns) {
          const m = text.match(re);
          if (m) return m[0];
        }
        return '';
      })
      .catch(() => '');
    if (postToast) {
      return { ok: false, error: `${platform} 平台提示：${postToast}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    await browser.close();
  }
}

export async function dispatchCreatorDirectDm(job, overrideText = '') {
  if (!job || !job.platform) return { ok: false, error: '无效任务' };
  const payload = overrideText ? { ...job, dm_template: overrideText } : job;
  if (payload.platform === 'bilibili') {
    return sendBilibiliDm(payload);
  }
  if (payload.platform === 'douyin') {
    if (overrideText && payload.creator_name) {
      const chatRes = await sendDouyinCreatorChatReply(payload.creator_name, overrideText);
      if (chatRes.ok || chatRes.error !== 'not_in_chat_list') return chatRes;
    }
    return sendBrowserProfileDm(payload);
  }
  if (payload.platform === 'xiaohongshu' || payload.platform === 'kuaishou') {
    return sendBrowserProfileDm(payload);
  }
  return { ok: false, error: `平台 ${payload.platform} 暂不支持自动站内私信，请加商务微信或手动触达` };
}
