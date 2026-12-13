/**
 * 全平台达人私信双向收件箱拉取器（B站纯 HTTP 秒级拉取 + 抖音创作者私信巡检）
 *
 * 自动拉取已发送会话与对方新回复，结构化上报至 GameOS `POST /api/publishing/cps/outreach/runner/sync-inbox`，
 * 自动触发未读红点、跟进状态升格与 AI 意向识别/草稿起草。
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

function loadSession(fname) {
  const full = path.join(SOCIAL_SESSIONS_DIR, fname);
  if (!fs.existsSync(full)) return null;
  try {
    return JSON.parse(fs.readFileSync(full, 'utf8'));
  } catch {
    return null;
  }
}

function parseBiliMsgContent(rawContent, msgType) {
  const s = String(rawContent || '').trim();
  if (!s) return '';
  try {
    const parsed = JSON.parse(s);
    if (typeof parsed?.content === 'string') return parsed.content.trim();
    if (typeof parsed?.title === 'string') return `[卡片] ${parsed.title}`;
    if (typeof parsed?.url === 'string') return `[图片/链接] ${parsed.url}`;
    if (msgType === 2) return '[图片消息]';
  } catch {
    // raw text
  }
  return s.slice(0, 500);
}

/**
 * 纯 HTTP JSON 拉取 B 站全部私信会话与最近消息（零浏览器开销，~1秒完成）
 */
export async function pullBilibiliInboxThreads({ limit = 25 } = {}) {
  const sess = loadSession('bilibili__luckygua_bilibili.json');
  if (!sess) return [];
  const cookies = (sess.storageState?.cookies || sess.cookies || []).filter((c) =>
    /bilibili\.com$/i.test(c.domain || ''),
  );
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const myUid = cookies.find((c) => c.name === 'DedeUserID')?.value || '';
  if (!cookieHeader || !myUid) return [];

  const headers = {
    Cookie: cookieHeader,
    'User-Agent': DEFAULT_UA,
    Referer: 'https://message.bilibili.com/',
  };

  const r = await fetch(
    `https://api.vc.bilibili.com/session_svr/v1/session_svr/get_sessions?session_type=1&group_fold=1&unfollow_fold=0&sort_rule=2&size=${limit}`,
    { headers },
  );
  const j = await r.json().catch(() => null);
  const sessions = j?.data?.session_list || [];
  if (!sessions.length) return [];

  const threads = [];
  for (const s of sessions) {
    const talkerId = String(s.talker_id || '').trim();
    // Skip Bilibili internal system notification bot IDs (844424930131xxx) and self
    if (!talkerId || talkerId === myUid || /^844424930131/.test(talkerId)) continue;

    // Fetch messages for this thread
    const mr = await fetch(
      `https://api.vc.bilibili.com/svr_sync/v1/svr_sync/fetch_session_msgs?talker_id=${encodeURIComponent(talkerId)}&session_type=1&size=15`,
      { headers },
    );
    const mj = await mr.json().catch(() => null);
    const rawMsgs = mj?.data?.messages || [];
    if (!rawMsgs.length) continue;

    // Resolve user nickname (cached per sync)
    let uname = `B站UP_${talkerId}`;
    try {
      const cr = await fetch(`https://api.bilibili.com/x/web-interface/card?mid=${encodeURIComponent(talkerId)}`, {
        headers,
      });
      const cj = await cr.json().catch(() => null);
      if (cj?.data?.card?.name) uname = String(cj.data.card.name).trim();
    } catch {
      // keep fallback
    }

    const parsedMsgs = rawMsgs
      .map((m) => {
        const text = parseBiliMsgContent(m.content, Number(m.msg_type || 1));
        if (!text) return null;
        const senderUid = String(m.sender_uid || '');
        const direction = senderUid === myUid ? 'outbound' : 'inbound';
        return {
          external_msg_id: String(m.msg_key || `${talkerId}_${m.timestamp}_${m.msg_seqno || 0}`),
          direction,
          sender_name: direction === 'outbound' ? '我方' : uname,
          content: text,
          sent_at: Number(m.timestamp || 0) * 1000 || Date.now(),
        };
      })
      .filter(Boolean)
      .reverse();

    if (!parsedMsgs.length) continue;
    // Skip pure auto-greeting fan-thank threads (e.g. "谢谢你的喜欢～") so only real creator talks enter CRM
    if (parsedMsgs.every((m) => /^谢谢你的喜欢|^感谢关注/.test(m.content))) continue;
    threads.push({
      platform: 'bilibili',
      platform_uid: talkerId,
      creator_name: uname,
      profile_url: `https://space.bilibili.com/${talkerId}`,
      messages: parsedMsgs,
    });
  }
  return threads;
}

/**
 * 抖音创作者私信收件箱巡检（仅拉取已匹配 CRM 达人或我方曾发起对话的会话，自动过滤垃圾广告）
 */
export async function pullDouyinInboxThreads({ knownNames = [] } = {}) {
  const sess = loadSession('douyin__luckygua_douyin.json');
  if (!sess) return [];
  const knownSet = new Set(knownNames.map((n) => String(n || '').trim()).filter(Boolean));
  if (!knownSet.size) return [];

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });
  const threads = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 850 },
      storageState: sess.storageState || { cookies: sess.cookies || [], origins: [] },
      userAgent: DEFAULT_UA,
    });
    const page = await context.newPage();
    await page.goto('https://creator.douyin.com/creator-micro/data/following/chat', {
      waitUntil: 'domcontentloaded',
      timeout: 22_000,
    });
    await page.waitForTimeout(4500);

    for (const name of knownSet) {
      const el = page.locator(`text=${name}`).first();
      if (!(await el.isVisible().catch(() => false))) continue;
      await el.click().catch(() => {});
      await page.waitForTimeout(1600);
      const msgs = await page
        .evaluate((targetName) => {
          const out = [];
          const seenTexts = new Set();
          const chatPane =
            document.querySelector('[class*="chat-content"], [class*="message-list"], [class*="im-chat"]') ||
            document.body;
          const paneRect = chatPane.getBoundingClientRect();
          const centerX = paneRect.left + paneRect.width * 0.52;

          const bubbles = Array.from(
            document.querySelectorAll('[class*="message"], [class*="msg-item"], [class*="chat-item"]'),
          );
          for (const b of bubbles) {
            // Skip container wrappers that wrap another matched bubble (avoids duplicate nested text)
            if (b.querySelector('[class*="message"], [class*="msg-item"], [class*="chat-item"]')) continue;
            const raw = (b.innerText || '')
              .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
              .replace(/^(?:刚刚|\d+\s*分钟前|\d+\s*小时前|昨天\s*\d{1,2}:\d{2}|\d{1,2}:\d{2})\s*\n+/g, '')
              .trim();
            if (!raw || raw.length < 2 || raw.length > 420 || raw === targetName) continue;
            // Skip timestamp-only, UI divider, and platform system policy notices
            if (
              /^(?:刚刚|\d+\s*分钟前|\d+\s*小时前|\d{1,2}:\d{2}|昨天|已读|未读|发送)$/.test(raw) ||
              /对方回复或关注你之前|抖音自律公约|请礼貌发言|自觉遵守《|谨防诈骗|防诈骗|未关注对方前|消息已发出，但被对方拒收/.test(
                raw,
              )
            ) {
              continue;
            }
            if (seenTexts.has(raw)) continue;
            seenTexts.add(raw);

            const cls = String(b.className || '').toLowerCase();
            const rect = b.getBoundingClientRect();
            const isRightSide = rect.width > 0 && rect.left + rect.width * 0.5 > centerX;
            const isOurBrandText =
              raw.includes('深圳幸运呱') ||
              raw.includes('luckygua.cn/game-analysis/creator-kit') ||
              raw.includes('pansy_xy');
            const isOut = /self|mine|right|sender/.test(cls) || isRightSide || isOurBrandText;

            out.push({
              external_msg_id: `dy_${targetName}_${isOut ? 'out' : 'in'}_${raw.slice(0, 28)}`,
              direction: isOut ? 'outbound' : 'inbound',
              sender_name: isOut ? '我方' : targetName,
              content: raw,
              sent_at: Date.now(),
            });
          }
          return out.slice(-10);
        }, name)
        .catch(() => []);
      if (msgs.length) {
        threads.push({
          platform: 'douyin',
          platform_uid: '',
          creator_name: name,
          messages: msgs,
        });
      }
    }
  } finally {
    await browser.close();
  }
  return threads;
}
