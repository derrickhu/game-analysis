/**
 * 多平台（抖音 / 小红书 / B站）创作者后台独立持久化会话仓 + AI 全自动审阅发片执行器 + 数据回流器
 *
 * 合规与设计原则：
 *   1. 在 `~/.config/luckygua-release-runner/social-sessions/<platform>__<accountKey>.json`
 *      维护各平台完全隔离的 Playwright storageState（Cookie + localStorage）；
 *   2. 严格仅执行老板在 GameOS 批准或发起的任务（`pending_review` 绝不会被自动认领）；
 *   3. 绝不绕过任何登录鉴权、滑块验证码、短信校验或扫码确认——凡遇需扫码登录/安全确认，
 *      立刻截取官方二维码/提示推回 GameOS (`awaiting_scan`)，由老板本人手机确认后继续；
 *   4. 同时支持 1080p 短视频（抖音/小红书/B站）与 3:4 多图笔记（小红书 4 图精排），
 *      发完强制截回执图并同步各平台最新播放/点赞/粉丝回经分大盘，临时文件在 finally 彻底清理。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAC_CHROME_UA, normalizeChromeUserAgent } from './wx-mp-session.mjs';

export const SOCIAL_SESSION_DIR = path.join(
  os.homedir(),
  '.config',
  'luckygua-release-runner',
  'social-sessions',
);

export const SOCIAL_PLATFORMS = {
  douyin: {
    id: 'douyin',
    label: '抖音创作者',
    scanAppName: '抖音 App',
    defaultAccountKey: 'luckygua_douyin',
    loginUrl: 'https://creator.douyin.com/',
    homeUrl: 'https://creator.douyin.com/creator-micro/home',
    publishUrl: 'https://creator.douyin.com/creator-micro/content/upload',
    manageUrl: 'https://creator.douyin.com/creator-micro/content/manage',
    keyCookies: ['sessionid', 'sessionid_ss', 'uid_tt', 'passport_csrf_token'],
    maxTitleLen: 30,
  },
  xiaohongshu: {
    id: 'xiaohongshu',
    label: '小红书创作号',
    scanAppName: '小红书 App',
    defaultAccountKey: 'luckygua_xhs',
    loginUrl: 'https://creator.xiaohongshu.com/login',
    homeUrl: 'https://creator.xiaohongshu.com/new/home',
    publishUrl: 'https://creator.xiaohongshu.com/publish/publish',
    manageUrl: 'https://creator.xiaohongshu.com/new/note-manager',
    keyCookies: ['web_session', 'customer-sso-sid', 'galaxy_creator_session_id', 'access-token-creator.xiaohongshu.com'],
    maxTitleLen: 20,
  },
  bilibili: {
    id: 'bilibili',
    label: 'B 站 UP 主',
    scanAppName: '哔哩哔哩 App',
    defaultAccountKey: 'luckygua_bilibili',
    loginUrl: 'https://passport.bilibili.com/login?gourl=https%3A%2F%2Fmember.bilibili.com%2Fplatform%2Fhome',
    homeUrl: 'https://member.bilibili.com/platform/home',
    publishUrl: 'https://member.bilibili.com/platform/upload/video/frame',
    manageUrl: 'https://member.bilibili.com/platform/upload-manager/article',
    keyCookies: ['SESSDATA', 'bili_jct', 'DedeUserID'],
    maxTitleLen: 80,
  },
};

export function normalizePublisherPlatform(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'douyin' || s === 'xiaohongshu' || s === 'bilibili') return s;
  return 'wx_channels';
}

export function cleanSocialAccountKey(platform, accountKey) {
  const meta = SOCIAL_PLATFORMS[platform];
  const fallback = meta?.defaultAccountKey || 'luckygua_social';
  const safe = String(accountKey || fallback)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return (safe || fallback).slice(0, 64);
}

function ensureSessionDir() {
  fs.mkdirSync(SOCIAL_SESSION_DIR, { recursive: true, mode: 0o700 });
}

export function getSocialSessionFilePath(platform, accountKey) {
  const p = normalizePublisherPlatform(platform);
  const k = cleanSocialAccountKey(p, accountKey);
  return path.join(SOCIAL_SESSION_DIR, `${p}__${k}.json`);
}

export function loadSocialSession(platform, accountKey) {
  try {
    const file = getSocialSessionFilePath(platform, accountKey);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!data || !data.storageState || !Array.isArray(data.storageState.cookies)) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveSocialSession(platform, accountKey, patch) {
  ensureSessionDir();
  const p = normalizePublisherPlatform(platform);
  const k = cleanSocialAccountKey(p, accountKey);
  const file = getSocialSessionFilePath(p, k);
  const existing = loadSocialSession(p, k) || {};
  const next = {
    ...existing,
    ...patch,
    platform: p,
    accountKey: k,
    updatedAt: Date.now(),
  };
  fs.writeFileSync(file, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
  return next;
}

export function listSavedSocialSessions() {
  ensureSessionDir();
  const out = [];
  for (const fname of fs.readdirSync(SOCIAL_SESSION_DIR)) {
    if (!fname.endsWith('.json')) continue;
    const base = fname.slice(0, -5);
    const sep = base.indexOf('__');
    if (sep <= 0) continue;
    const platform = base.slice(0, sep);
    const accountKey = base.slice(sep + 2);
    if (!SOCIAL_PLATFORMS[platform]) continue;
    const s = loadSocialSession(platform, accountKey);
    if (s) out.push({ ...s, platform, accountKey });
  }
  return out;
}

export function summarizeSocialCookieTtl(platform, storageState, nowMs = Date.now()) {
  const meta = SOCIAL_PLATFORMS[platform];
  const keyNames = meta?.keyCookies || [];
  const cookies = Array.isArray(storageState?.cookies) ? storageState.cookies : [];
  const parts = [];
  let hasAuthCookie = false;
  for (const c of cookies) {
    if (!c || !keyNames.includes(c.name)) continue;
    if (c.value) hasAuthCookie = true;
    const exp = Number(c.expires);
    if (!Number.isFinite(exp) || exp <= 0) {
      parts.push(`${c.name}=session`);
    } else {
      const remHours = Math.max(0, Math.round(((exp * 1000 - nowMs) / 3_600_000) * 10) / 10);
      parts.push(`${c.name}=${remHours}h`);
    }
  }
  return {
    hasAuthCookie,
    summary: parts.length ? parts.join(', ') : `cookies=${cookies.length}`,
  };
}

export function sanitizePlatformTitle(platform, raw, fallback = '宋江别慌张国风解压塔防') {
  const maxLen = SOCIAL_PLATFORMS[platform]?.maxTitleLen || 30;
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || String(fallback).trim();
  if (base.length <= maxLen) return base;
  return base.slice(0, maxLen).trim();
}

export function formatPlatformCaption(platform, description, tags = []) {
  const body = String(description || '').trim();
  const cleanTags = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t).replace(/^#+/, '').trim())
    .filter(Boolean)
    .slice(0, platform === 'bilibili' ? 10 : 5);
  if (platform === 'bilibili') {
    return { body, tags: cleanTags };
  }
  const missing = cleanTags.filter((t) => !body.includes(`#${t}`));
  const suffix = missing.length ? `\n\n${missing.map((t) => `#${t}`).join(' ')}` : '';
  return { body: `${body}${suffix}`.trim(), tags: cleanTags };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function createSocialContext(browser, session) {
  const ua = normalizeChromeUserAgent(session?.userAgent || DEFAULT_MAC_CHROME_UA);
  const opts = {
    viewport: { width: 1366, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    userAgent: ua,
  };
  if (session?.storageState) opts.storageState = session.storageState;
  const context = await browser.newContext(opts);
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return context;
}

async function screenshotDataUrl(page, opts = {}) {
  try {
    const buf = await page.screenshot({
      type: opts.type || 'jpeg',
      quality: opts.type === 'png' ? undefined : (opts.quality || 72),
      fullPage: Boolean(opts.fullPage),
      clip: opts.clip,
    });
    const mime = opts.type === 'png' ? 'image/png' : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * 安全依次探测多个独立 Playwright 选择器（严禁把 CSS 与 `text=` 用逗号混写进同一 locator）。
 * 每项可为纯 CSS 选择器、`:has-text(...)` 选择器或 `{ text: '...' }`。
 */
export async function findFirstVisibleLocator(root, specs) {
  for (const spec of specs || []) {
    try {
      const loc =
        typeof spec === 'string'
          ? root.locator(spec).first()
          : spec?.text
            ? root.getByText(spec.text, { exact: Boolean(spec.exact) }).first()
            : null;
      if (!loc) continue;
      if (await loc.isVisible().catch(() => false)) {
        return loc;
      }
    } catch {
      // ignore invalid or detached locator
    }
  }
  return null;
}

export async function clickFirstVisible(root, specs, clickOpts = {}) {
  const loc = await findFirstVisibleLocator(root, specs);
  if (!loc) return false;
  try {
    await loc.click({ timeout: 5000, ...clickOpts });
    return true;
  } catch {
    return false;
  }
}

/**
 * 精准提取官方高清无损二维码（优先直取原生 base64 PNG <img> 或 <canvas>，
 * 并自动在离屏 canvas 中做整数倍像素级锐利放大 + 纯白静区 Quiet Zone 补边，
 * 彻底解决 B 站 140×140 零白边难扫、小红书未切扫码态误截左侧宣传图等问题）。
 *
 * 返回 `{ dataUrl, isRealQr, width, height, source }`。
 */
export async function capturePlatformQrDetail(platform, page) {
  const frames = [page.mainFrame(), ...page.frames()];

  // 1) 优先直接提取原生高清 PNG/JPEG <img>（抖音 512×512 / B站 Scan me! 140×140 / 小红书 244×244）
  for (const frame of frames) {
    try {
      const nativeQr = await frame.evaluate(async (plat) => {
        const candidates = [];
        for (const el of document.querySelectorAll('img')) {
          const r = el.getBoundingClientRect();
          if (r.width < 110 || r.width > 400 || r.height < 110 || r.height > 400) continue;
          if (Math.abs(r.width - r.height) > 24) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) < 0.1) continue;
          const src = el.getAttribute('src') || '';
          const alt = el.getAttribute('alt') || '';
          const cls = (el.className || '').toString();
          const isDataImg = src.startsWith('data:image/png') || src.startsWith('data:image/jpeg');
          const looksLikeQr =
            isDataImg ||
            /scan me/i.test(alt) ||
            /qr/i.test(alt) ||
            /qr/i.test(cls) ||
            /qr/i.test(src);
          if (!looksLikeQr) continue;
          // 跳过装饰球/左侧插画（抖音/小红书右侧为登录框）
          if (plat === 'douyin' && !isDataImg && r.x < 350) continue;
          if (plat === 'xiaohongshu' && r.x < 450) continue;
          candidates.push({
            el,
            src,
            isDataImg,
            score:
              (isDataImg ? 100 : 0) +
              (/scan me/i.test(alt) ? 80 : 0) +
              (/qr|scan/i.test(alt + cls) ? 50 : 0) +
              (r.x > 300 ? 20 : 0),
            x: r.x,
            y: r.y,
            w: r.width,
            h: r.height,
            natW: el.naturalWidth || Math.round(r.width),
            natH: el.naturalHeight || Math.round(r.height),
          });
        }
        candidates.sort((a, b) => b.score - a.score);
        const best = candidates[0];
        if (!best) return null;

        // 对原生 dataURL PNG 做无损整数倍锐利放大 + 28px 纯白 Quiet Zone（解决 B 站 140×140 零白边问题）
        let normalizedDataUrl = best.isDataImg ? best.src : '';
        if (best.isDataImg && best.el.complete && best.natW > 0 && best.natH > 0) {
          try {
            const scale = best.natW < 220 ? 3 : best.natW < 340 ? 2 : 1;
            const pad = 28;
            const outW = best.natW * scale + pad * 2;
            const outH = best.natH * scale + pad * 2;
            const canvas = document.createElement('canvas');
            canvas.width = outW;
            canvas.height = outH;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, outW, outH);
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(best.el, pad, pad, best.natW * scale, best.natH * scale);
              const rendered = canvas.toDataURL('image/png');
              if (rendered && rendered.length > 600) {
                normalizedDataUrl = rendered;
              }
            }
          } catch {
            // fallback to original native dataURL
          }
        }

        return {
          dataUrl: normalizedDataUrl,
          isDataImg: best.isDataImg,
          x: best.x,
          y: best.y,
          w: best.w,
          h: best.h,
          natW: best.natW,
          natH: best.natH,
        };
      }, platform);

      if (nativeQr?.isDataImg && nativeQr.dataUrl) {
        return {
          dataUrl: nativeQr.dataUrl,
          isRealQr: true,
          width: nativeQr.natW,
          height: nativeQr.natH,
          source: 'native_img',
        };
      }
      if (nativeQr && nativeQr.w >= 110) {
        const pad = 22;
        const shot = await screenshotDataUrl(page, {
          type: 'png',
          clip: {
            x: Math.max(0, nativeQr.x - pad),
            y: Math.max(0, nativeQr.y - pad),
            width: Math.min(1366, nativeQr.w + pad * 2),
            height: Math.min(900, nativeQr.h + pad * 2),
          },
        });
        if (shot) {
          return { dataUrl: shot, isRealQr: true, width: nativeQr.w, height: nativeQr.h, source: 'img_clip' };
        }
      }
    } catch {
      // ignore detached/cross-origin frames
    }
  }

  // 2) 其次尝试正方形 <canvas> 二维码直出带纯白静区的高清 PNG
  for (const frame of frames) {
    try {
      const canvasQr = await frame.evaluate(() => {
        for (const c of document.querySelectorAll('canvas')) {
          const r = c.getBoundingClientRect();
          if (r.width >= 110 && r.width <= 380 && r.height >= 110 && r.height <= 380 && Math.abs(r.width - r.height) <= 22) {
            try {
              const pad = 24;
              const scale = c.width < 220 ? 2 : 1;
              const out = document.createElement('canvas');
              out.width = c.width * scale + pad * 2;
              out.height = c.height * scale + pad * 2;
              const ctx = out.getContext('2d');
              if (ctx) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, out.width, out.height);
                ctx.imageSmoothingEnabled = false;
                ctx.drawImage(c, pad, pad, c.width * scale, c.height * scale);
                const url = out.toDataURL('image/png');
                if (url && url.length > 600) return { dataUrl: url, w: c.width, h: c.height };
              }
            } catch {}
          }
        }
        return null;
      });
      if (canvasQr?.dataUrl) {
        return { dataUrl: canvasQr.dataUrl, isRealQr: true, width: canvasQr.w, height: canvasQr.h, source: 'canvas' };
      }
    } catch {
      // ignore
    }
  }

  // 3) 兜底：精准裁切登录卡片（严禁命中 1366px 全屏 .login-container 误截左侧宣传插画）
  const cardBox = await page
    .evaluate(() => {
      const selectors = [
        '.login-box-container',
        '.sso-login-wrapper',
        '.login-scan__qrcode',
        '.login-scan',
        '[class*="login-card"]',
        '[class*="login-box"]',
        '[class*="qrcode"]',
      ];
      for (const sel of selectors) {
        for (const el of document.querySelectorAll(sel)) {
          const r = el.getBoundingClientRect();
          if (r.width >= 160 && r.width <= 920 && r.height >= 160 && r.height <= 760) {
            return {
              x: Math.max(0, r.x),
              y: Math.max(0, r.y),
              width: Math.min(1366 - Math.max(0, r.x), r.width),
              height: Math.min(900 - Math.max(0, r.y), r.height),
            };
          }
        }
      }
      return null;
    })
    .catch(() => null);

  const fallbackShot = await screenshotDataUrl(page, { type: 'png', clip: cardBox || undefined });
  return { dataUrl: fallbackShot, isRealQr: false, width: cardBox?.width || 0, height: cardBox?.height || 0, source: 'fallback' };
}

export async function capturePlatformQrDataUrl(platform, page) {
  const detail = await capturePlatformQrDetail(platform, page);
  return detail.dataUrl;
}

async function downloadMediaToTemp(url, dir, filename) {
  const target = path.join(dir, filename);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`下载媒体失败 (HTTP ${res.status}): ${url}`);
  const arr = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(target, arr);
  return target;
}

/**
 * 检查当前页面是否已处于登录后的创作者后台态（各平台准确判据）。
 */
async function checkPlatformLoggedIn(platform, page, context) {
  const url = page.url();
  const cookies = await context.cookies();
  const ttl = summarizeSocialCookieTtl(platform, { cookies });

  if (platform === 'douyin') {
    const onCreator = url.includes('creator.douyin.com/creator-micro') && !url.includes('/login');
    const hasAnyDouyinCookie =
      ttl.hasAuthCookie ||
      cookies.some(
        (c) =>
          c.domain.includes('douyin.com') &&
          Boolean(c.value) &&
          /session|uid|ttwid|passport|sid_guard|sid_tt/i.test(c.name),
      );
    return { loggedIn: onCreator && hasAnyDouyinCookie, ttl, url };
  }
  if (platform === 'xiaohongshu') {
    const onCreator = url.includes('creator.xiaohongshu.com') && !url.includes('/login');
    const hasCookie =
      ttl.hasAuthCookie ||
      cookies.some((c) => c.domain.includes('xiaohongshu.com') && Boolean(c.value) && /session|token|sid|a1/i.test(c.name));
    return { loggedIn: onCreator && hasCookie, ttl, url };
  }
  if (platform === 'bilibili') {
    const hasSess = cookies.some((c) => c.name === 'SESSDATA' && Boolean(c.value));
    const hasUid = cookies.some((c) => c.name === 'DedeUserID' && Boolean(c.value));
    const notLoginPage = !url.includes('passport.bilibili.com');
    return { loggedIn: hasSess && (notLoginPage || hasUid), ttl, url };
  }
  return { loggedIn: false, ttl, url };
}

/**
 * 抓取各平台创作者昵称、粉丝数、作品数与近期播放数据（尽量走页面内同源官方接口或 DOM 文本，失败优雅降级）。
 */
async function scrapePlatformAccountStats(platform, page) {
  const stats = {
    nickname: '',
    finder_username: '',
    avatar_url: '',
    fans_count: 0,
    feeds_count: 0,
    recent_posts: [],
  };

  try {
    if (platform === 'bilibili') {
      await page.goto(SOCIAL_PLATFORMS.bilibili.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const data = await page.evaluate(async () => {
        const out = { nickname: '', uid: '', avatar: '', fans: 0, feeds: 0, posts: [] };
        try {
          const nav = await fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' }).then((r) => r.json());
          if (nav?.code === 0 && nav.data) {
            out.nickname = String(nav.data.uname || '');
            out.uid = String(nav.data.mid || '');
            out.avatar = String(nav.data.face || '');
          }
        } catch {}
        try {
          const st = await fetch('https://member.bilibili.com/x/web/index/stat', { credentials: 'include' }).then((r) => r.json());
          if (st?.code === 0 && st.data) {
            out.fans = Number(st.data.total_fans || 0);
          }
        } catch {}
        try {
          const arc = await fetch('https://member.bilibili.com/x/web/archives?status=is_pubing,pubed,not_pubed&pn=1&ps=10', { credentials: 'include' }).then((r) => r.json());
          if (arc?.code === 0 && arc.data) {
            out.feeds = Number(arc.data.page?.count || (arc.data.arc_audits || []).length || 0);
            for (const item of (arc.data.arc_audits || []).slice(0, 10)) {
              const a = item.Archive || {};
              const s = item.stat || {};
              out.posts.push({
                feed_id: String(a.bvid || a.aid || ''),
                title: String(a.title || ''),
                description: String(a.desc || ''),
                create_time: Number(a.ptime || a.ctime || 0) * 1000,
                status_label: String(a.state_desc || '已投稿'),
                play_count: Number(s.view || 0),
                like_count: Number(s.like || 0),
                comment_count: Number(s.reply || 0),
                forward_count: Number(s.share || 0),
                fav_count: Number(s.favorite || 0),
                cover_url: String(a.cover || ''),
              });
            }
          }
        } catch {}
        return out;
      });
      stats.nickname = data.nickname || '';
      stats.finder_username = data.uid || '';
      stats.avatar_url = data.avatar || '';
      stats.fans_count = data.fans || 0;
      stats.feeds_count = data.feeds || 0;
      stats.recent_posts = data.posts || [];
      return stats;
    }

    if (platform === 'douyin') {
      await page.goto(SOCIAL_PLATFORMS.douyin.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(3000);
      const data = await page.evaluate(() => {
        const txt = document.body?.innerText || '';
        const pickNum = (re) => {
          const m = txt.match(re);
          if (!m) return 0;
          const raw = m[1].replace(/,/g, '');
          if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
          return Math.round(parseFloat(raw) || 0);
        };
        const nameEl =
          document.querySelector('[class*="name-"], [class*="nickname"], [class*="user-name"], .avatar-name') ||
          document.querySelector('header [class*="name"]');
        return {
          nickname: (nameEl?.textContent || '').trim().slice(0, 40),
          fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝[^\d]{0,6}([0-9.,万w]+)/),
          feeds: pickNum(/([0-9.,万w]+)\s*作品/) || pickNum(/全部作品[^\d]{0,6}([0-9.,万w]+)/),
        };
      });
      stats.nickname = data.nickname || '抖音创作者';
      stats.fans_count = data.fans || 0;
      stats.feeds_count = data.feeds || 0;
      return stats;
    }

    if (platform === 'xiaohongshu') {
      await page.goto(SOCIAL_PLATFORMS.xiaohongshu.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(3000);
      const data = await page.evaluate(() => {
        const txt = document.body?.innerText || '';
        const pickNum = (re) => {
          const m = txt.match(re);
          if (!m) return 0;
          const raw = m[1].replace(/,/g, '');
          if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
          return Math.round(parseFloat(raw) || 0);
        };
        const nameEl = document.querySelector('.account-name, [class*="account-name"], [class*="user-name"], .name-box');
        return {
          nickname: (nameEl?.textContent || '').trim().slice(0, 40),
          fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝数[^\d]{0,6}([0-9.,万w]+)/),
          feeds: pickNum(/([0-9.,万w]+)\s*笔记/) || pickNum(/全部笔记[^\d]{0,6}([0-9.,万w]+)/),
        };
      });
      stats.nickname = data.nickname || '小红书创作号';
      stats.fans_count = data.fans || 0;
      stats.feeds_count = data.feeds || 0;
      return stats;
    }
  } catch {
    // 采集指标失败不影响登录态保存
  }
  return stats;
}

/**
 * 执行账号绑定（bind_login）或数据同步（sync_account）。
 */
export async function runSocialAccountJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);
  const saved = loadSocialSession(platform, accountKey);
  const context = await createSocialContext(browser, job.action === 'sync_account' ? saved : null);
  const page = await context.newPage();

  try {
    if (job.action === 'sync_account') {
      if (!saved) {
        await helpers.pushAccountSync({
          platform,
          account_key: accountKey,
          session_alive: false,
          last_error: `尚未绑定${meta.label}，请先点「扫码绑定」`,
        });
        await helpers.reportProgress({
          status: 'failed',
          step_text: `尚未绑定${meta.label}`,
          error_message: `请先点击「扫码绑定${meta.label}」完成一次扫码授权`,
        });
        return;
      }
      await helpers.reportProgress({ status: 'running', step_text: `正在核验${meta.label}登录态并拉取播放数据…` });
      await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(3000);
      const chk = await checkPlatformLoggedIn(platform, page, context);
      if (!chk.loggedIn) {
        await helpers.pushAccountSync({
          platform,
          account_key: accountKey,
          session_alive: false,
          last_error: `${meta.label}会话已过期，请点击「扫码绑定」续期`,
        });
        await helpers.reportProgress({
          status: 'failed',
          step_text: `${meta.label}会话已过期`,
          error_message: `${meta.label}登录态已失效，请在经分点击「扫码绑定」重新扫码`,
        });
        return;
      }
      const stats = await scrapePlatformAccountStats(platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(platform, storageState);
      saveSocialSession(platform, accountKey, {
        storageState,
        nickname: stats.nickname,
        finderUsername: stats.finder_username,
        userAgent: DEFAULT_MAC_CHROME_UA,
      });
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        nickname: stats.nickname || saved.nickname || meta.label,
        finder_username: stats.finder_username || saved.finderUsername || '',
        avatar_url: stats.avatar_url || '',
        fans_count: stats.fans_count,
        feeds_count: stats.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats.recent_posts,
      });
      const shot = await screenshotDataUrl(page);
      await helpers.reportProgress({
        status: 'succeeded',
        step_text: `${meta.label}同步完成（粉丝 ${stats.fans_count} · 作品 ${stats.feeds_count}）`,
        result_screenshot_data_url: shot,
      });
      return;
    }

    // ── bind_login：拉起官方无损高清二维码并推送至 GameOS 扫码弹窗 ────────────────
    await helpers.reportProgress({
      status: 'running',
      step_text: `正在打开${meta.label}官方登录页拉取高清二维码…`,
    });
    await page.goto(meta.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await sleep(3200);

    // 确保当前登录页处于「扫码登录」态（绝不把 CSS 与 text= 混写进同一个 locator，避免 Playwright 抛异常被吞）
    async function ensurePlatformQrMode() {
      const pre = await capturePlatformQrDetail(platform, page);
      if (pre.isRealQr) return pre;

      if (platform === 'xiaohongshu') {
        // 小红书默认显示「短信登录」，需点击登录卡片右上角 64×64 二维码切换图标（严禁在已显示 QR 时误点切回短信登录）
        const alreadyQrText = await page
          .evaluate(() => /APP扫一扫登录|打开小红书.*扫一扫/i.test(document.body?.innerText || ''))
          .catch(() => false);
        if (!alreadyQrText) {
          let toggled = await clickFirstVisible(page, [
            '.login-box-container img.css-wemwzq',
            '.sso-login-wrapper img.css-wemwzq',
            'img.css-wemwzq',
            '.login-box-container [class*="qr-icon"]',
            { text: '扫码登录' },
          ]);
          // 兜底：按登录框右上角几何位置定位切换图标（防御小红书未来更换 CSS-in-JS 类名哈希）
          if (!toggled) {
            toggled = await page
              .evaluate(() => {
                const box = document.querySelector('.login-box-container, .sso-login-wrapper');
                if (!box) return false;
                const br = box.getBoundingClientRect();
                for (const el of box.querySelectorAll('img, svg')) {
                  const r = el.getBoundingClientRect();
                  if (r.width >= 28 && r.width <= 96 && r.height >= 28 && r.height <= 96 && r.x >= br.x + br.width * 0.55 && r.y <= br.y + 90) {
                    el.click();
                    return true;
                  }
                }
                return false;
              })
              .catch(() => false);
          }
          if (toggled) await sleep(1800);
        }
        // 等待小红书接口返回原生 244×244 二维码 <img>
        for (let i = 0; i < 6; i += 1) {
          const cur = await capturePlatformQrDetail(platform, page);
          if (cur.isRealQr) return cur;
          await sleep(1000);
        }
      } else if (platform === 'bilibili') {
        // B 站 passport.bilibili.com/login 默认展示左侧官方二维码；若异步接口稍慢，主动等待 Scan me! 渲染
        await page.waitForSelector('img[alt="Scan me!"]', { timeout: 10_000 }).catch(() => {});
        await sleep(600);
      } else if (platform === 'douyin') {
        const clickedLogin = await clickFirstVisible(page, [
          { text: '我是创作者' },
          'button:has-text("登录")',
        ]);
        if (clickedLogin) await sleep(2000);
        const clickedQr = await clickFirstVisible(page, [
          { text: '扫码登录' },
          '[class*="qrcode-tab"]',
        ]);
        if (clickedQr) await sleep(1500);
      }
      return capturePlatformQrDetail(platform, page);
    }

    await ensurePlatformQrMode();

    const deadline = Date.now() + 240_000;
    let lastShotAt = 0;

    while (Date.now() < deadline) {
      if (await helpers.isCancelled()) {
        await helpers.reportProgress({ status: 'cancelled', step_text: '用户已取消扫码绑定' });
        return;
      }

      const chk = await checkPlatformLoggedIn(platform, page, context);
      if (chk.loggedIn) {
        await helpers.reportProgress({
          status: 'running',
          step_text: `${meta.label}扫码成功！正在保存持久化登录态并拉取账号数据…`,
          qr_image_data_url: '',
          scan_hint: '',
        });
        const stats = await scrapePlatformAccountStats(platform, page);
        const storageState = await context.storageState();
        const ttl = summarizeSocialCookieTtl(platform, storageState);
        saveSocialSession(platform, accountKey, {
          storageState,
          nickname: stats.nickname || meta.label,
          finderUsername: stats.finder_username || '',
          userAgent: DEFAULT_MAC_CHROME_UA,
        });
        await helpers.pushAccountSync({
          platform,
          account_key: accountKey,
          nickname: stats.nickname || meta.label,
          finder_username: stats.finder_username || '',
          avatar_url: stats.avatar_url || '',
          fans_count: stats.fans_count,
          feeds_count: stats.feeds_count,
          session_alive: true,
          cookie_ttl_summary: ttl.summary,
          recent_posts: stats.recent_posts,
        });
        const shot = await screenshotDataUrl(page);
        await helpers.reportProgress({
          status: 'succeeded',
          step_text: `✅ ${meta.label}（${stats.nickname || accountKey}）绑定成功，后台每 10 分钟自动保活`,
          result_screenshot_data_url: shot,
          qr_image_data_url: '',
          scan_hint: '',
        });
        return;
      }

      // 抖音 / 小红书 / B 站 若二维码过期出现「点击刷新 / 已失效」，自动点击刷新新码
      const refreshed = await clickFirstVisible(page, [
        { text: '刷新二维码' },
        { text: '点击刷新' },
        { text: '二维码已失效' },
        { text: '二维码已过期' },
        '.login-scan__qrcode [class*="refresh"]',
        '.login-scan__qrcode [class*="mask"]',
      ]);
      if (refreshed) {
        await sleep(1500);
        lastShotAt = 0;
      }

      // 每 6 秒刷新一次原生无损高清二维码推到 GameOS 弹窗
      if (Date.now() - lastShotAt >= 6000) {
        let detail = await capturePlatformQrDetail(platform, page);
        if (!detail.isRealQr) {
          detail = await ensurePlatformQrMode();
        }
        const scannedWaitingConfirm = await page
          .evaluate(() => /扫描成功|已扫码|请在手机上确认|手机确认登录/.test(document.body?.innerText || ''))
          .catch(() => false);
        lastShotAt = Date.now();
        await helpers.reportProgress({
          status: 'awaiting_scan',
          step_text: scannedWaitingConfirm
            ? `手机已扫码！请在【${meta.scanAppName}】上点击「确认登录」…`
            : `等待手机【${meta.scanAppName}】扫码登录${meta.label}…`,
          scan_hint: detail.isRealQr
            ? `请打开手机【${meta.scanAppName}】扫一扫下方官方高清二维码（扫完请在手机上点「确认登录」）`
            : `正在加载${meta.label}官方二维码，如未清晰展示请稍候数秒自动刷新`,
          qr_image_data_url: detail.dataUrl,
        });
      }
      await sleep(2000);
    }

    throw new Error(`等待${meta.label}扫码超时（4 分钟），请重试`);
  } finally {
    await context.close().catch(() => {});
  }
}

/**
 * 检测页面是否弹出短信/扫码安全验证（绝不绕过：切入 awaiting_scan 等待老板确认）。
 */
async function waitIfSecurityPrompt(platform, page, helpers) {
  const meta = SOCIAL_PLATFORMS[platform];
  const securityDetected = await page
    .evaluate(() => {
      const txt = document.body?.innerText || '';
      return /安全验证|扫码验证|手机验证|短信验证|身份验证|请完成验证/.test(txt);
    })
    .catch(() => false);
  if (!securityDetected) return;

  const deadline = Date.now() + 120_000;
  let lastShot = 0;
  while (Date.now() < deadline) {
    if (await helpers.isCancelled()) throw new Error('任务已取消');
    const stillThere = await page
      .evaluate(() => /安全验证|扫码验证|手机验证|短信验证|身份验证|请完成验证/.test(document.body?.innerText || ''))
      .catch(() => false);
    if (!stillThere) return;
    if (Date.now() - lastShot >= 7000) {
      lastShot = Date.now();
      const shot = await screenshotDataUrl(page, { quality: 75 });
      await helpers.reportProgress({
        status: 'awaiting_scan',
        step_text: `${meta.label}触发发布安全确认，请用手机【${meta.scanAppName}】确认`,
        scan_hint: `${meta.label}要求二次安全确认，请按下方截图提示完成扫码/确认`,
        qr_image_data_url: shot,
      });
    }
    await sleep(2500);
  }
}

/**
 * 判断 <input type="file"> 的 accept 属性是否匹配目标媒体类型（兼容小红书仅写 .mp4,.mov / .jpg,.png 扩展名列表）。
 */
export function matchesFileInputAccept(acceptRaw = '', preferAccept = '') {
  const accept = String(acceptRaw || '').trim().toLowerCase();
  const prefer = String(preferAccept || '').trim().toLowerCase();
  if (!prefer || !accept || accept === '*' || accept === '*/*') return true;
  if (prefer === 'video') {
    return /video|\.mp4|\.mov|\.flv|\.mkv|\.m4v|\.webm|\.avi/.test(accept);
  }
  if (prefer === 'image') {
    return /image|\.jpg|\.jpeg|\.png|\.webp|\.heic|\.bmp/.test(accept);
  }
  return accept.includes(prefer);
}

/**
 * 查找主文档或 iframe 内的 <input type="file"> 元素（兼容小红书扩展名 accept、B 站 iframe 投稿页）。
 */
async function findFileInputAcrossFrames(page, preferAccept = '') {
  const frames = [page.mainFrame(), ...page.frames()];
  let fallbackAny = null;
  for (const frame of frames) {
    try {
      const inputs = frame.locator('input[type="file"]');
      const count = await inputs.count();
      for (let i = 0; i < count; i += 1) {
        const el = inputs.nth(i);
        if (!fallbackAny) fallbackAny = { frame, input: el };
        const accept = ((await el.getAttribute('accept').catch(() => '')) || '').toLowerCase();
        if (matchesFileInputAccept(accept, preferAccept)) {
          return { frame, input: el };
        }
      }
    } catch {
      // ignore detached frame
    }
  }
  return fallbackAny;
}

/**
 * 在当前视口内查找精确文本的可见标签/按钮并点击（跳过小红书放在 x=-9710 的隐藏测量克隆节点）。
 */
async function clickInViewportExactText(page, targetText, selector = '.creator-tab, span.title, [role="tab"], button, span, div') {
  return page
    .evaluate(
      ({ text, sel }) => {
        const vw = window.innerWidth || 1366;
        const vh = window.innerHeight || 900;
        for (const el of document.querySelectorAll(sel)) {
          const t = (el.textContent || '').trim();
          if (t !== text) continue;
          const r = el.getBoundingClientRect();
          if (r.width >= 16 && r.height >= 10 && r.left >= 0 && r.top >= 0 && r.right <= vw && r.bottom <= vh) {
            el.click();
            return true;
          }
        }
        return false;
      },
      { text: targetText, sel: selector },
    )
    .catch(() => false);
}

/**
 * 计算小红书闭影组件 <xhs-publish-btn> 内部「发布」或「暂存离开」药丸按钮的精确视口点击坐标。
 */
export function computeXhsPublishBtnClickPoint(rect, { isDraft = false, hasSaveDraft = true } = {}) {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  if (!hasSaveDraft) return { x: Math.round(cx), y: Math.round(cy) };
  // 双药丸对称排布（每枚宽 ~120px、间距 ~22px，中心偏移 ±71px）
  const offset = isDraft ? -71 : 71;
  return { x: Math.round(cx + offset), y: Math.round(cy) };
}

/**
 * 执行抖音 / 小红书 / B 站自动上传与发布任务（支持视频 + 小红书多图图文）。
 */
export async function runSocialPublishJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);
  const saved = loadSocialSession(platform, accountKey);
  if (!saved) {
    throw new Error(`尚未绑定${meta.label}（${accountKey}），请先在经分点击「扫码绑定${meta.label}」`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `luckygua_${platform}_${job.id}_`));
  const context = await createSocialContext(browser, saved);
  const page = await context.newPage();

  try {
    const mediaType = job.media_type === 'images' ? 'images' : 'video';
    const localFiles = [];

    if (mediaType === 'images') {
      const urls = Array.isArray(job.image_urls) ? job.image_urls.filter(Boolean) : [];
      if (!urls.length) throw new Error('图文任务缺少 image_urls');
      await helpers.reportProgress({
        status: 'running',
        step_text: `正在从 CDN 下载 ${urls.length} 张高清精排图…`,
      });
      for (let i = 0; i < urls.length; i += 1) {
        const ext = urls[i].toLowerCase().includes('.png') ? 'png' : 'jpg';
        const f = await downloadMediaToTemp(urls[i], tmpDir, `img_${String(i + 1).padStart(2, '0')}.${ext}`);
        localFiles.push(f);
      }
    } else {
      if (!job.video_url) throw new Error('视频任务缺少 video_url');
      await helpers.reportProgress({
        status: 'running',
        step_text: `正在从 CDN 下载 1080p 成片准备上传至${meta.label}…`,
      });
      const videoFile = await downloadMediaToTemp(job.video_url, tmpDir, 'video_1080p.mp4');
      localFiles.push(videoFile);
    }

    await helpers.reportProgress({
      status: 'running',
      step_text: `正在打开${meta.label}创作者发布台…`,
    });
    await page.goto(meta.publishUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    await sleep(3500);

    const chk = await checkPlatformLoggedIn(platform, page, context);
    if (!chk.loggedIn) {
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        session_alive: false,
        last_error: `${meta.label}登录态已过期，请重新扫码绑定`,
      });
      throw new Error(`${meta.label}登录态已过期，请先点击「扫码绑定${meta.label}」续期`);
    }

    const titleText = sanitizePlatformTitle(platform, job.short_title || job.description);
    const { body: fullBody, tags: cleanTags } = formatPlatformCaption(platform, job.description, job.tags);
    const isDraft = job.publish_mode === 'draft';

    // ── 平台 1：抖音创作者平台 ────────────────────────────────────────────────
    if (platform === 'douyin') {
      const found = await findFileInputAcrossFrames(page, 'video');
      if (!found) throw new Error('未在抖音发布页找到视频上传控件（页面可能改版或需重新登录）');

      await helpers.reportProgress({ status: 'running', step_text: '正在向抖音上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      // 等待抖音跳转至编辑页并完成上传：
      // 注意！抖音页底常驻静态提示「点击发布后，如作品还在上传中，请勿关闭页面」，严禁用全局 /上传中/ 误判！
      const editorDeadline = Date.now() + 180_000;
      let editorReady = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const state = await page
          .evaluate(() => {
            const titleEl = document.querySelector('input[placeholder*="填写作品标题"], input[placeholder*="标题"]');
            const hasTitle = Boolean(titleEl && titleEl.getBoundingClientRect().width > 40);
            const rawTxt = document.body?.innerText || '';
            const txtWithoutHint = rawTxt.replace(/点击发布后[，,]如作品还在上传中[^。\n]*/g, '');
            const hasReupload = /重新上传|更换视频/.test(txtWithoutHint);
            const pubBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '发布');
            const pubEnabled = Boolean(pubBtn && !pubBtn.disabled);
            const stillUploading = /取消上传|正在上传视频|视频上传中/.test(txtWithoutHint);
            return { hasTitle, hasReupload, pubEnabled, stillUploading };
          })
          .catch(() => ({ hasTitle: false, hasReupload: false, pubEnabled: false, stillUploading: true }));
        if (state.hasTitle && (state.hasReupload || state.pubEnabled) && !state.stillUploading) {
          editorReady = true;
          break;
        }
        await sleep(2000);
      }
      if (!editorReady) throw new Error('等待抖音视频上传转码超时（3 分钟）');

      // 关掉「视频预览功能 — 我知道了」新手引导气泡
      await clickInViewportExactText(page, '我知道了', 'button, span, div');
      await sleep(400);

      await helpers.reportProgress({ status: 'running', step_text: '视频上传完成，正在自动填写抖音标题与话题文案…' });
      const titleInput = page.locator('input[placeholder*="填写作品标题"], input[placeholder*="标题"]').first();
      if (await titleInput.isVisible().catch(() => false)) {
        await titleInput.fill(titleText).catch(() => {});
      }
      const descEditor = page.locator('.zone-container, [contenteditable="true"]').first();
      if (await descEditor.isVisible().catch(() => false)) {
        await descEditor.click().catch(() => {});
        await page.keyboard.insertText(fullBody).catch(() => {});
      }
      await sleep(1800);

      // 精准定位底部主「发布」按钮（绝不误点左侧导航栏「作品发布」）
      const exactPublishBtn = page.getByRole('button', { name: '发布', exact: true }).first();
      const actionBtn = isDraft
        ? page.locator('button:has-text("暂存离开"), button:has-text("存草稿")').first()
        : (await exactPublishBtn.isVisible().catch(() => false))
          ? exactPublishBtn
          : page.locator('button:has-text("发布")').filter({ hasNotText: '作品发布' }).last();
      if (!(await actionBtn.isVisible().catch(() => false))) {
        throw new Error(`未找到抖音「${isDraft ? '存草稿' : '发布'}」按钮`);
      }
      await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
      await sleep(400);
      await actionBtn.click();
      await sleep(3000);
      await waitIfSecurityPrompt(platform, page, helpers);

      // 严格校验抖音提交结果（最长等 15 秒离开 /post/video 或出现发布成功提示）
      if (!isDraft) {
        const submitDeadline = Date.now() + 15_000;
        let confirmed = false;
        while (Date.now() < submitDeadline) {
          const curUrl = page.url();
          const hasSuccess = await page
            .evaluate(() => /发布成功|作品管理|内容管理/.test(document.body?.innerText || ''))
            .catch(() => false);
          if (!curUrl.includes('/content/post/') || hasSuccess) {
            confirmed = true;
            break;
          }
          await waitIfSecurityPrompt(platform, page, helpers);
          await sleep(1500);
        }
        if (!confirmed) {
          const errHint = await page
            .evaluate(() => {
              const m = (document.body?.innerText || '').match(/(标题[^。\n]{0,20}超过|请填写[^。\n]{0,16}|封面[^。\n]{0,16}|发布失败[^。\n]{0,30})/);
              return m ? m[1] : '';
            })
            .catch(() => '');
          throw new Error(`抖音点击发布后未确认跳转成功${errHint ? `（${errHint}）` : '，请查看现场截图核实'}`);
        }
      }
    }

    // ── 平台 2：小红书创作服务平台（支持视频 + 4 图精排图文 + 闭影 <xhs-publish-btn>）───
    if (platform === 'xiaohongshu') {
      if (mediaType === 'images') {
        const switchedImg = await clickInViewportExactText(page, '上传图文');
        if (switchedImg) await sleep(1800);
      } else {
        await clickInViewportExactText(page, '上传视频');
        await sleep(800);
      }
      const found = await findFileInputAcrossFrames(page, mediaType === 'images' ? 'image' : 'video');
      if (!found) throw new Error('未在小红书发布页找到上传控件');

      await helpers.reportProgress({
        status: 'running',
        step_text: mediaType === 'images' ? `正在向小红书上传 ${localFiles.length} 张高清精排图…` : '正在向小红书上传 1080p 视频…',
      });
      await found.input.setInputFiles(mediaType === 'images' ? localFiles : localFiles[0]);

      // 等待小红书完成素材上传并真正转码就绪：
      // 注意！视频上传时标题框和 submit-disabled="false" 会提前出现，必须同时等到「上传成功 / 重新上传 / 替换视频 / 封面编辑」出现才算真正传完！
      const editorDeadline = Date.now() + 180_000;
      let ready = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const state = await page
          .evaluate((isVideo) => {
            const titleEl = document.querySelector('input[placeholder*="填写标题"], input.d-text');
            const hasTitle = Boolean(titleEl && titleEl.getBoundingClientRect().width > 40);
            const txt = document.body?.innerText || '';
            const btn = document.querySelector('xhs-publish-btn');
            const submitDisabled = btn?.getAttribute('submit-disabled') === 'true';
            const uploading = /上传中|转码中|正在上传|解析中/.test(txt) || submitDisabled;
            const videoDone = !isVideo || /上传成功|重新上传|替换视频|更改封面|设置封面|PK封面/.test(txt);
            return { hasTitle, uploading, videoDone };
          }, mediaType === 'video')
          .catch(() => ({ hasTitle: false, uploading: true, videoDone: false }));
        if (state.hasTitle && state.videoDone && !state.uploading) {
          ready = true;
          break;
        }
        await sleep(2500);
      }
      if (!ready) throw new Error('等待小红书素材上传完成超时');

      // 额外缓冲 2 秒确保小红书前端封面帧与视频元数据完全绑定
      if (mediaType === 'video') await sleep(2000);

      // 若弹出「图片可以编辑啦…我知道了」新手气泡，自动点掉以免遮挡交互
      await clickInViewportExactText(page, '我知道了', 'button, span, div');
      await sleep(400);

      await helpers.reportProgress({ status: 'running', step_text: '素材就绪，正在自动填写小红书标题、正文与话题…' });
      const titleInput = page.locator('input[placeholder*="填写标题"], input.d-text').first();
      if (await titleInput.isVisible().catch(() => false)) {
        await titleInput.fill(titleText).catch(() => {});
      }
      const descEditor = page.locator('.tiptap.ProseMirror, .ProseMirror, #post-textarea, .ql-editor, [contenteditable="true"]').first();
      if (await descEditor.isVisible().catch(() => false)) {
        await descEditor.click().catch(() => {});
        // 先填正文再分批加标签并用 Escape 关掉 TipTap 话题联想弹窗，避免吞字（如 #微信小游戏推荐 戏）
        const pureBody = String(job.description || '').trim();
        if (pureBody) {
          await page.keyboard.insertText(pureBody).catch(() => {});
        }
        if (cleanTags.length) {
          await page.keyboard.press('Enter').catch(() => {});
          await page.keyboard.press('Enter').catch(() => {});
          for (const t of cleanTags.slice(0, 6)) {
            await page.keyboard.insertText(`#${t} `).catch(() => {});
            await page.keyboard.press('Escape').catch(() => {});
            await sleep(150);
          }
        }
      }
      await sleep(1500);

      // 监听小红书真实发帖接口 POST /web_api/sns/v2/note，做 100% 闭环验真（绝不报假成功）
      let noteSubmitOk = false;
      let noteSubmitMsg = '';
      const onXhsResp = async (res) => {
        if (res.url().includes('/web_api/sns/v2/note') && res.request().method() === 'POST') {
          try {
            const j = await res.json();
            if (j?.success === true || j?.code === 0) {
              noteSubmitOk = true;
            } else if (j?.msg) {
              noteSubmitMsg = String(j.msg);
            }
          } catch {
            if (res.ok()) noteSubmitOk = true;
          }
        }
      };
      page.on('response', onXhsResp);

      try {
        // 小红书 2026 底部栏为 closed shadow DOM 自定义组件 <xhs-publish-btn>
        const clickXhsPublishBar = async () => {
          const xhsBtnInfo = await page
            .evaluate(() => {
              const el = document.querySelector('xhs-publish-btn');
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return {
                rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                hasSaveDraft: el.getAttribute('is-save-draft') !== 'false',
                submitDisabled: el.getAttribute('submit-disabled') === 'true',
              };
            })
            .catch(() => null);

          if (xhsBtnInfo && xhsBtnInfo.rect.width > 100 && xhsBtnInfo.rect.height > 20) {
            if (xhsBtnInfo.submitDisabled && !isDraft) {
              const unlockDeadline = Date.now() + 20_000;
              while (Date.now() < unlockDeadline) {
                const stillDisabled = await page
                  .evaluate(() => document.querySelector('xhs-publish-btn')?.getAttribute('submit-disabled') === 'true')
                  .catch(() => false);
                if (!stillDisabled) break;
                await sleep(1000);
              }
            }
            const pt = computeXhsPublishBtnClickPoint(xhsBtnInfo.rect, {
              isDraft,
              hasSaveDraft: xhsBtnInfo.hasSaveDraft,
            });
            await page.mouse.move(pt.x, pt.y);
            await page.mouse.click(pt.x, pt.y);
            return true;
          }
          const actionBtn = isDraft
            ? page.locator('button:has-text("暂存离开")').first()
            : page.getByRole('button', { name: '发布', exact: true }).first();
          if (await actionBtn.isVisible().catch(() => false)) {
            await actionBtn.click();
            return true;
          }
          return false;
        };

        const clicked = await clickXhsPublishBar();
        if (!clicked) throw new Error(`未找到小红书「${isDraft ? '暂存离开' : '发布'}」按钮`);

        if (!isDraft) {
          // 最多等待 18 秒确认真实发出（若 6 秒后仍停在编辑页且无报错，可能视频刚结束后台校验，补点一次）
          const confirmDeadline = Date.now() + 18_000;
          let retriedClick = false;
          let publishedConfirmed = false;
          while (Date.now() < confirmDeadline) {
            await waitIfSecurityPrompt(platform, page, helpers);
            const st = await page
              .evaluate(() => {
                const txt = document.body?.innerText || '';
                const hasSuccess = /发布成功|笔记发布成功|秒后将返回发布页/.test(txt);
                const btnGone = !document.querySelector('xhs-publish-btn');
                const errM = txt.match(/(标题不能超过[^。\n]{0,20}|正文不能超过[^。\n]{0,20}|请填写标题|请上传[^。\n]{0,16}|视频[^。\n]{0,16}上传中|发布失败[^。\n]{0,30})/);
                return { hasSuccess, btnGone, errText: errM ? errM[1] : '' };
              })
              .catch(() => ({ hasSuccess: false, btnGone: false, errText: '' }));
            if (noteSubmitOk || st.hasSuccess || st.btnGone) {
              publishedConfirmed = true;
              break;
            }
            if (noteSubmitMsg) {
              throw new Error(`小红书发布接口返回拒绝：${noteSubmitMsg}`);
            }
            if (!retriedClick && Date.now() > confirmDeadline - 10_000) {
              retriedClick = true;
              await clickXhsPublishBar();
            }
            await sleep(1500);
          }
          if (!publishedConfirmed) {
            throw new Error('小红书点击发布后未收到「发布成功」确认，请检查现场截图（可能视频校验或封面未就绪）');
          }
        } else {
          await sleep(3000);
        }
      } finally {
        page.off('response', onXhsResp);
      }
    }

    // ── 平台 3：B 站创作中心 ──────────────────────────────────────────────────
    if (platform === 'bilibili') {
      const found = await findFileInputAcrossFrames(page, 'video');
      if (!found) throw new Error('未在 B 站投稿页找到视频上传控件');
      const targetFrame = found.frame;

      await helpers.reportProgress({ status: 'running', step_text: '正在向 B 站创作中心上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      const editorDeadline = Date.now() + 210_000;
      let ready = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const hasTitle = await targetFrame.locator('input[placeholder*="标题"]').first().isVisible().catch(() => false);
        const doneUpload = await targetFrame
          .evaluate(() => /上传完成|更换视频|100%/.test(document.body?.innerText || ''))
          .catch(() => false);
        if (hasTitle && doneUpload) {
          ready = true;
          break;
        }
        await sleep(3000);
      }
      if (!ready) throw new Error('等待 B 站视频上传完成超时');

      await helpers.reportProgress({ status: 'running', step_text: '上传完成，正在填写 B 站标题、标签与简介…' });
      const titleInput = targetFrame.locator('input[placeholder*="标题"]').first();
      if (await titleInput.isVisible().catch(() => false)) {
        await titleInput.fill(titleText).catch(() => {});
      }
      const tagInput = targetFrame.locator('input[placeholder*="按回车键Enter创建标签"], input[placeholder*="标签"]').first();
      if (await tagInput.isVisible().catch(() => false)) {
        for (const t of cleanTags.slice(0, 6)) {
          await tagInput.fill(t).catch(() => {});
          await targetFrame.page().keyboard.press('Enter').catch(() => {});
          await sleep(250);
        }
      }
      const descBox = targetFrame.locator('.ql-editor, [contenteditable="true"], textarea[placeholder*="简介"]').first();
      if (await descBox.isVisible().catch(() => false)) {
        await descBox.click().catch(() => {});
        await targetFrame.page().keyboard.insertText(fullBody).catch(() => {});
      }
      await sleep(1500);

      const actionBtn = isDraft
        ? targetFrame.locator('span:has-text("存草稿"), button:has-text("存草稿")').first()
        : targetFrame.locator('span:has-text("立即投稿"), button:has-text("立即投稿")').first();
      if (!(await actionBtn.isVisible().catch(() => false))) {
        throw new Error(`未找到 B 站「${isDraft ? '存草稿' : '立即投稿'}」按钮`);
      }
      await actionBtn.click();
      await sleep(3000);
      await waitIfSecurityPrompt(platform, page, helpers);
      await sleep(3000);
    }

    // 保存最新 Cookie + 截全屏回执图
    const storageState = await context.storageState();
    saveSocialSession(platform, accountKey, { storageState });
    const proofShot = await screenshotDataUrl(page, { quality: 72 });
    const modeLabel = isDraft ? '已自动存入草稿箱' : '已自动提交发布';
    await helpers.reportProgress({
      status: 'succeeded',
      step_text: `✅ ${meta.label}${modeLabel}（${titleText}）`,
      result_screenshot_data_url: proofShot,
      qr_image_data_url: '',
      scan_hint: '',
    });
  } catch (err) {
    // 任意步骤失败时自动附带现场截图，彻底杜绝黑盒报错
    const failShot = await screenshotDataUrl(page, { quality: 65 }).catch(() => '');
    if (failShot) {
      await helpers
        .reportProgress({
          status: 'failed',
          step_text: `执行失败：${err instanceof Error ? err.message : String(err)}`,
          error_message: err instanceof Error ? err.message : String(err),
          result_screenshot_data_url: failShot,
        })
        .catch(() => {});
    }
    throw err;
  } finally {
    await context.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * 后台每 10 分钟静默巡检所有已绑定的抖音/小红书/B站会话并回流最新粉丝与播放数据。
 */
export async function pollSavedSocialSessions(browser, { pushAccountSync, verbose = false } = {}) {
  const sessions = listSavedSocialSessions();
  const results = [];
  for (const s of sessions) {
    const meta = SOCIAL_PLATFORMS[s.platform];
    if (!meta) continue;
    const context = await createSocialContext(browser, s);
    const page = await context.newPage();
    try {
      await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const chk = await checkPlatformLoggedIn(s.platform, page, context);
      if (!chk.loggedIn) {
        if (verbose) console.log(`[social-poll] ${meta.label}(${s.accountKey}) 会话已过期`);
        await pushAccountSync?.({
          platform: s.platform,
          account_key: s.accountKey,
          session_alive: false,
          last_error: `${meta.label}会话已过期，请在经分点击「扫码绑定」续期`,
        });
        results.push({ platform: s.platform, accountKey: s.accountKey, alive: false });
        continue;
      }
      const stats = await scrapePlatformAccountStats(s.platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(s.platform, storageState);
      saveSocialSession(s.platform, s.accountKey, {
        storageState,
        nickname: stats.nickname || s.nickname,
        finderUsername: stats.finder_username || s.finderUsername,
      });
      await pushAccountSync?.({
        platform: s.platform,
        account_key: s.accountKey,
        nickname: stats.nickname || s.nickname || meta.label,
        finder_username: stats.finder_username || s.finderUsername || '',
        avatar_url: stats.avatar_url || '',
        fans_count: stats.fans_count,
        feeds_count: stats.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats.recent_posts,
      });
      if (verbose) {
        console.log(
          `[social-poll] ✅ ${meta.label}(${stats.nickname || s.accountKey}) 在线 · 粉丝 ${stats.fans_count} · 作品 ${stats.feeds_count}`,
        );
      }
      results.push({ platform: s.platform, accountKey: s.accountKey, alive: true, stats });
    } catch (err) {
      if (verbose) console.warn(`[social-poll] ${meta.label} 巡检异常: ${err.message}`);
    } finally {
      await context.close().catch(() => {});
    }
  }
  return results;
}
