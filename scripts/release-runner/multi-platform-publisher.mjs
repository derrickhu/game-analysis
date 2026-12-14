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

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAC_CHROME_UA, normalizeChromeUserAgent } from './wx-mp-session.mjs';
import { tryWithSocialProfileLock, withSocialProfileLock } from './social-profile-lock.mjs';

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
  kuaishou: {
    id: 'kuaishou',
    label: '快手创作者',
    scanAppName: '快手 App',
    defaultAccountKey: 'luckygua_kuaishou',
    loginUrl: 'https://cp.kuaishou.com/profile',
    homeUrl: 'https://cp.kuaishou.com/profile',
    publishUrl: 'https://cp.kuaishou.com/article/publish/video',
    manageUrl: 'https://cp.kuaishou.com/article/manage/video',
    keyCookies: ['kuaishou.web.cp.api_st', 'kuaishou.web.cp.api_ph', 'userId', 'passToken'],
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
  if (s === 'douyin' || s === 'kuaishou' || s === 'xiaohongshu' || s === 'bilibili') return s;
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

/**
 * 按 (name, domain, path) 去重 Cookie（保留较长有效期与非空值），
 * 根治持久化 Profile 重复注入导致的 B 站 SESSDATA 4 份重复与多套会话串扰。
 */
export function dedupeStorageCookies(cookies) {
  if (!Array.isArray(cookies)) return [];
  const byKey = new Map();
  for (const c of cookies) {
    if (!c || !c.name) continue;
    const key = `${c.name}|${c.domain || ''}|${c.path || '/'}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, c);
      continue;
    }
    const prevHasVal = Boolean(prev.value);
    const curHasVal = Boolean(c.value);
    if (curHasVal && !prevHasVal) {
      byKey.set(key, c);
      continue;
    }
    const prevExp = Number(prev.expires || 0);
    const curExp = Number(c.expires || 0);
    if (curExp >= prevExp) {
      byKey.set(key, c);
    }
  }
  return Array.from(byKey.values());
}

export function saveSocialSession(platform, accountKey, patch) {
  ensureSessionDir();
  const p = normalizePublisherPlatform(platform);
  const k = cleanSocialAccountKey(p, accountKey);
  const file = getSocialSessionFilePath(p, k);
  const existing = loadSocialSession(p, k) || {};
  const normalizedPatch = { ...patch };
  if (normalizedPatch.storageState && Array.isArray(normalizedPatch.storageState.cookies)) {
    normalizedPatch.storageState = {
      ...normalizedPatch.storageState,
      cookies: dedupeStorageCookies(normalizedPatch.storageState.cookies),
    };
  }
  const next = {
    ...existing,
    ...normalizedPatch,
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
  const cookies = dedupeStorageCookies(storageState?.cookies || []);
  const bestByName = new Map();
  let hasAuthCookie = false;
  for (const c of cookies) {
    if (!c || !keyNames.includes(c.name)) continue;
    if (c.value) hasAuthCookie = true;
    const exp = Number(c.expires);
    const prev = bestByName.get(c.name);
    if (!prev || (Number.isFinite(exp) && exp > prev.exp)) {
      bestByName.set(c.name, { exp });
    }
  }
  const parts = [];
  for (const name of keyNames) {
    const entry = bestByName.get(name);
    if (!entry) continue;
    if (!Number.isFinite(entry.exp) || entry.exp <= 0) {
      parts.push(`${name}=session`);
    } else {
      const remHours = Math.max(0, Math.round(((entry.exp * 1000 - nowMs) / 3_600_000) * 10) / 10);
      parts.push(`${name}=${remHours}h`);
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
  let body = String(description || '').trim();
  const maxTags = platform === 'bilibili' ? 10 : platform === 'kuaishou' ? 4 : 5;
  const deduped = [];
  const seen = new Set();
  for (const raw of Array.isArray(tags) ? tags : []) {
    const t = String(raw || '').replace(/^#+/, '').trim();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    deduped.push(t);
  }
  // 快手官方硬上限 4 个话题标签：超出时保留前 (maxTags - 1) 个 + 最后一个（通常为游戏名标签）
  const cleanTags =
    deduped.length > maxTags && maxTags >= 2
      ? [...deduped.slice(0, maxTags - 1), deduped[deduped.length - 1]]
      : deduped.slice(0, maxTags);
  if (platform === 'bilibili') {
    return { body, tags: cleanTags };
  }
  // 统计正文里已有的 #话题，确保快手正文 + 追加标签总数绝不突破官方 4 标签硬红线
  const existingInline = [];
  const inlineMatches = body.match(/#[^\s#]+/g) || [];
  for (const m of inlineMatches) {
    const norm = m.replace(/^#+/, '').trim();
    if (norm && !existingInline.includes(norm)) existingInline.push(norm);
  }
  if (platform === 'kuaishou' && existingInline.length > maxTags) {
    let kept = 0;
    body = body
      .replace(/#[^\s#]+/g, (m) => {
        kept += 1;
        return kept <= maxTags ? m : '';
      })
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
  }
  const remainSlots = Math.max(0, maxTags - Math.min(existingInline.length, maxTags));
  const missing = cleanTags.filter((t) => !body.includes(`#${t}`)).slice(0, remainSlots);
  const suffix = missing.length ? `\n\n${missing.map((t) => `#${t}`).join(' ')}` : '';
  return { body: `${body}${suffix}`.trim(), tags: cleanTags };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export const SOCIAL_PROFILE_DIR = path.join(
  os.homedir(),
  '.config',
  'luckygua-release-runner',
  'social-profiles',
);

const MAC_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HUMAN_CONFIRM_TIMEOUT_MS = Math.max(240_000, Number(process.env.SOCIAL_CONFIRM_TIMEOUT_MS || 600_000));

/**
 * 统一创建账号专属的「单一持久设备指纹」浏览器上下文：
 * - 抖音 / 小红书 / B 站全部强制统一使用 `social-profiles/<platform>__<accountKey>` 持久化 Profile，
 *   无论是发片、扫码绑定还是 10 分钟后台保活，均共享同一台物理设备指纹（s_v_web_id / buvid3 / IndexedDB / localStorage），
 *   彻底根治此前「保活用临时设备、发片用持久设备」导致的指纹横跳与平台服务端踢下线；
 * - 持久化 Profile 自身已持有有效认证 Cookie 时，绝不用旧 JSON 快照覆盖，仅在首次迁移时去重导入一次。
 */
async function createSocialContext(
  browser,
  session,
  { platform = '', accountKey = '', persistent = true, resetCookies = false } = {},
) {
  const ua = normalizeChromeUserAgent(session?.userAgent || DEFAULT_MAC_CHROME_UA);
  const opts = {
    viewport: { width: 1366, height: 900 },
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    userAgent: ua,
  };

  if (
    persistent &&
    platform &&
    SOCIAL_PLATFORMS[platform] &&
    accountKey &&
    typeof browser?.browserType === 'function'
  ) {
    try {
      const profileDir = path.join(SOCIAL_PROFILE_DIR, `${platform}__${cleanSocialAccountKey(platform, accountKey)}`);
      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
      // 自愈清理已死 Chrome 进程遗留的 SingletonLock，避免 Runner 重启后被迫降级临时上下文
      try {
        const lockPath = path.join(profileDir, 'SingletonLock');
        const linkTarget = fs.readlinkSync(lockPath);
        const pidMatch = String(linkTarget || '').match(/-(\d+)$/);
        if (pidMatch) {
          const lockPid = Number(pidMatch[1]);
          let alive = false;
          try {
            process.kill(lockPid, 0);
            alive = true;
          } catch {}
          if (!alive) {
            fs.unlinkSync(lockPath);
          }
        }
      } catch {}
      const launchOpts = {
        ...opts,
        headless: true,
        // 国内五大创作者平台（视频号/抖音/快手/小红书/B站）一律直连，禁走本机海外系统代理（避免 cp-upload.kuaishouzt.com 分片卡死在 60% 与触发异地风控）
        args: [
          '--no-proxy-server',
          '--disable-blink-features=AutomationControlled',
          '--no-first-run',
          '--no-default-browser-check',
        ],
      };
      if (fs.existsSync(MAC_CHROME_PATH)) launchOpts.executablePath = MAC_CHROME_PATH;
      const context = await browser.browserType().launchPersistentContext(profileDir, launchOpts);
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });
      if (resetCookies) {
        await context.clearCookies().catch(() => {});
      } else {
        // 仅当持久化 Profile 尚未拥有该平台关键登录 Cookie（如首次从旧 JSON 迁移）时，才去重导入一次，绝不覆盖 Profile 活态 Cookie
        const currentCookies = await context.cookies().catch(() => []);
        const currentTtl = summarizeSocialCookieTtl(platform, { cookies: currentCookies });
        const savedCookies = dedupeStorageCookies(session?.storageState?.cookies || []);
        if (!currentTtl.hasAuthCookie && savedCookies.length > 0) {
          await context.addCookies(savedCookies).catch(() => {});
        }
      }
      return context;
    } catch (err) {
      console.warn(
        `[social-profile] ${platform}/${accountKey} 启动持久化 Profile 降级为临时上下文: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (session?.storageState) {
    opts.storageState = {
      ...session.storageState,
      cookies: dedupeStorageCookies(session.storageState.cookies || []),
    };
  }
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
          // 跳过装饰球/左侧插画（抖音/小红书右侧为登录框）；快手严禁把已登录首页的 112×112 无 alt 空态插图误判为二维码，
          // 但允许命中「快手APP，扫码验证」弹窗居中出现的正方形 data:image/png 或 >=140px 验证二维码！
          if (plat === 'douyin' && !isDataImg && r.x < 350) continue;
          if (plat === 'xiaohongshu' && r.x < 450) continue;
          if (plat === 'kuaishou') {
            const hasQrAttr = /qr|scan/i.test(`${alt} ${cls} ${isDataImg ? '' : src}`);
            const inCenteredVerifyModal =
              r.width >= 140 &&
              r.x >= 320 &&
              r.x <= 880 &&
              (/扫码验证|扫一扫/.test(document.body?.innerText || '') ||
                Boolean(el.closest('[role="dialog"], [class*="modal"], [class*="dialog"], [class*="verify"]')));
            if (!hasQrAttr && !inCenteredVerifyModal) continue;
          }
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
 * 纯函数：基于「官方服务端鉴权 API 返回 + 页面登录态 DOM 互斥信号」做 Fail-Closed 真登录判定。
 * 彻底根治抖音在 /creator-micro/content/upload 原地渲染「我是创作者 / 扫码登录」且返回 status_code=8
 * 时，旧代码仅凭 URL + ttwid 匿名 Cookie 误报 loggedIn=true 的「假在线」顽疾！
 */
export function evaluatePlatformAuthTruth(platform, probe = {}) {
  const url = String(probe.url || '');
  const bodyText = String(probe.bodyText || '');
  const apiJson = probe.apiJson && typeof probe.apiJson === 'object' ? probe.apiJson : null;
  const hasAuthCookie = Boolean(probe.hasAuthCookie);

  if (platform === 'douyin') {
    const hasLoginDom =
      /我是创作者[\s\S]{0,120}(扫码登录|验证码登录|打开「抖音APP」)/.test(bodyText) ||
      /扫码登录[\s\S]{0,120}验证码登录[\s\S]{0,120}密码登录/.test(bodyText);
    if (url.includes('/login') || hasLoginDom) {
      return { loggedIn: false, reason: '抖音页面处于未登录/扫码登录态' };
    }
    if (apiJson) {
      const code = Number(apiJson.status_code ?? apiJson.code ?? -1);
      if (code === 0 && apiJson.status_msg !== '用户未登录') {
        return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.status_msg || apiJson.message || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `抖音服务端鉴权未通过：${msg} (code=${code})` : `抖音服务端鉴权未通过 (code=${code})`,
      };
    }
    const onCreator = url.includes('creator.douyin.com/creator-micro') && !url.includes('/login');
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少抖音登录 Cookie') : '未处于抖音创作者工作台',
    };
  }

  if (platform === 'kuaishou') {
    const onPassport = url.includes('passport.kuaishou.com') || url.includes('/login');
    const hasLoginDom =
      /(?:扫码登录|快手APP[，,\s]*扫(?:一扫|码登录)|打开\s*快手APP\s*扫一扫|短信登录[\s\S]{0,80}获取验证码|立即登录)/.test(bodyText) &&
      !/(?:发布作品|作品管理|高清发布|创作者服务平台[\s\S]{0,200}首页)/.test(bodyText);
    if (onPassport || hasLoginDom) {
      return { loggedIn: false, reason: '快手创作者页面处于未登录/扫码登录态' };
    }
    if (apiJson) {
      const resCode = Number(apiJson.result ?? apiJson.code ?? -1);
      if (resCode === 1 || resCode === 0) {
        const hasUser = Boolean(
          apiJson.data?.userId ||
            apiJson.data?.userName ||
            apiJson.userId ||
            apiJson.userInfo?.userId ||
            apiJson.userInfo?.userName,
        );
        if (hasUser || resCode === 1) return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.message || apiJson.error_msg || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `快手服务端鉴权未通过：${msg} (result=${resCode})` : `快手服务端鉴权未通过 (result=${resCode})`,
      };
    }
    const onCreator = url.includes('cp.kuaishou.com') && !onPassport;
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少快手创作者登录 Cookie') : '未处于快手创作者服务平台',
    };
  }

  if (platform === 'xiaohongshu') {
    const hasLoginDom =
      /APP扫一扫登录|打开小红书.*扫一扫|短信登录[\s\S]{0,80}获取验证码/.test(bodyText) &&
      !/发布笔记|笔记管理|上传视频|上传图文/.test(bodyText);
    if (url.includes('/login') || hasLoginDom) {
      return { loggedIn: false, reason: '小红书页面处于未登录态' };
    }
    if (apiJson) {
      const code = Number(apiJson.code ?? apiJson.result ?? -1);
      const ok = (code === 0 || apiJson.success === true) && Boolean(apiJson.data?.userId || apiJson.data?.userName || apiJson.data?.redId);
      if (ok) return { loggedIn: true, reason: '' };
      const msg = String(apiJson.msg || apiJson.message || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `小红书服务端鉴权未通过：${msg} (code=${code})` : `小红书服务端鉴权未通过 (code=${code})`,
      };
    }
    const onCreator = url.includes('creator.xiaohongshu.com') && !url.includes('/login');
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少小红书登录 Cookie') : '未处于小红书创作后台',
    };
  }

  if (platform === 'bilibili') {
    const onPassport = url.includes('passport.bilibili.com');
    if (onPassport) {
      return { loggedIn: false, reason: '页面已跳转至 B 站登录页' };
    }
    if (apiJson) {
      const code = Number(apiJson.code ?? -1);
      if (code === 0 && apiJson.data?.isLogin === true) {
        return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.message || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `B 站服务端鉴权未通过：${msg} (code=${code})` : `B 站服务端鉴权未通过 (code=${code})`,
      };
    }
    return {
      loggedIn: hasAuthCookie && !onPassport,
      reason: hasAuthCookie ? '' : '缺少 B 站 SESSDATA 登录 Cookie',
    };
  }

  return { loggedIn: false, reason: `不支持的平台: ${platform}` };
}

/**
 * 统一错误分类器：精准区分可自动退避重试的瞬时故障（网络/浏览器闪断）与不可盲试的硬错误（校验拒稿/用户取消），
 * 为 24/7 定时发片与无人值守稳定节奏提供 Fail-Closed + Self-Healing 底座。
 */
export function classifySocialPublishError(err) {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/任务已取消|任务已被管理员取消/.test(msg)) {
    return { category: 'cancelled', retryable: false, summary: msg };
  }
  if (
    /Target page, context or browser has been closed|Browser has been closed|browser has disconnected|Execution context was destroyed|frame was detached|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|ERR_EMPTY_RESPONSE|ERR_HTTP2|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|Navigation timeout|Timeout \d+ms exceeded.*goto|下载媒体失败 \(HTTP 5\d\d\)|下载素材失败 HTTP 5\d\d/i.test(
      msg,
    )
  ) {
    return { category: 'transient', retryable: true, summary: msg };
  }
  if (/安全验证超时|扫码超时|扫码登录超时/.test(msg)) {
    return { category: 'security_timeout', retryable: false, summary: msg };
  }
  if (/校验拦阻|接口返回拒绝|上传校验未通过|标题不能超过|简介不能超过|字数超出限制|涉嫌违规|敏感词|操作过于频繁|必须挂载小游戏/.test(msg)) {
    return { category: 'platform_reject', retryable: false, summary: msg };
  }
  if (/登录态已过期|用户未登录|尚未绑定|登录态已失效/.test(msg)) {
    return { category: 'auth', retryable: false, summary: msg };
  }
  return { category: 'unknown', retryable: false, summary: msg };
}

/**
 * 核验当前页面是否真正处于服务端认可的创作者登录态（官方同源接口真校验 + DOM 登录卡互斥检验）。
 */
async function checkPlatformLoggedIn(platform, page, context) {
  const url = page.url();
  const cookies = dedupeStorageCookies(await context.cookies().catch(() => []));
  const ttl = summarizeSocialCookieTtl(platform, { cookies });

  const bodyText = await page
    .evaluate(() => (document.body?.innerText || '').slice(0, 2000))
    .catch(() => '');

  let apiJson = null;
  const fetchAuthJson = async (apiUrl, reqOpts = {}) => {
    try {
      return await page.evaluate(
        async ({ u, method, body }) => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 8000);
          try {
            const init = { method: method || 'GET', credentials: 'include', signal: ctrl.signal };
            if (body !== undefined) {
              init.headers = { 'Content-Type': 'application/json' };
              init.body = typeof body === 'string' ? body : JSON.stringify(body);
            }
            const r = await fetch(u, init);
            if (!r.ok) return null;
            return await r.json();
          } catch {
            return null;
          } finally {
            clearTimeout(t);
          }
        },
        { u: apiUrl, method: reqOpts.method || 'GET', body: reqOpts.body },
      );
    } catch {
      return null;
    }
  };

  if (platform === 'douyin' && url.includes('creator.douyin.com')) {
    apiJson =
      (await fetchAuthJson('https://creator.douyin.com/web/api/media/user/info/')) ||
      (await fetchAuthJson('https://creator.douyin.com/aweme/v1/creator/pc/user/info/'));
  } else if (platform === 'kuaishou' && url.includes('cp.kuaishou.com')) {
    // 快手创作者后台鉴权接口必须使用 POST {}（GET 会固定返回 result=10001 "网络不畅"）
    apiJson = await fetchAuthJson('https://cp.kuaishou.com/rest/pc/authority/account/current', {
      method: 'POST',
      body: '{}',
    });
  } else if (platform === 'xiaohongshu' && url.includes('creator.xiaohongshu.com')) {
    apiJson = await fetchAuthJson('https://creator.xiaohongshu.com/api/galaxy/user/info');
  } else if (platform === 'bilibili' && url.includes('bilibili.com') && !url.includes('passport.bilibili.com')) {
    apiJson = await fetchAuthJson('https://api.bilibili.com/x/web-interface/nav');
  }

  const hasAuthCookie =
    platform === 'douyin'
      ? ttl.hasAuthCookie ||
        cookies.some(
          (c) =>
            c.domain.includes('douyin.com') &&
            Boolean(c.value) &&
            /^(sessionid|sessionid_ss|sid_tt|uid_tt|sid_guard)$/i.test(c.name),
        )
      : platform === 'kuaishou'
        ? ttl.hasAuthCookie ||
          cookies.some(
            (c) =>
              c.domain.includes('kuaishou.com') &&
              Boolean(c.value) &&
              /^(kuaishou\.web\.cp\.api_st|kuaishou\.web\.cp\.api_ph|userId|passToken)$/i.test(c.name),
          )
        : platform === 'xiaohongshu'
        ? ttl.hasAuthCookie ||
          cookies.some(
            (c) => c.domain.includes('xiaohongshu.com') && Boolean(c.value) && /session|token|sid/i.test(c.name),
          )
        : platform === 'bilibili'
          ? cookies.some((c) => c.name === 'SESSDATA' && Boolean(c.value))
          : false;

  const verdict = evaluatePlatformAuthTruth(platform, {
    url,
    bodyText,
    apiJson,
    hasAuthCookie,
  });

  return { loggedIn: verdict.loggedIn, reason: verdict.reason, ttl, url, apiJson };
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
    sync_is_complete: false,
  };

  const scrollAndAdvanceManageList = async (p) => {
    return p
      .evaluate(() => {
        let clicked = false;
        // 1) 优先点击「加载更多 / 下一页」或分页器的下一跳按钮（小红书/抖音/快手通用）
        const btns = [...document.querySelectorAll('button, a, div[role="button"], li, span')];
        for (const el of btns) {
          const txt = (el.textContent || '').replace(/\s+/g, '').trim();
          const cls = String(el.className || '');
          const r = el.getBoundingClientRect();
          if (r.width < 12 || r.height < 12 || r.width > 360 || r.height > 72) continue;
          const isDisabled =
            el.hasAttribute('disabled') ||
            el.getAttribute('aria-disabled') === 'true' ||
            /disabled/i.test(cls);
          if (isDisabled) continue;
          if (/^(加载更多|查看更多|下一页)$/.test(txt) || (/next/i.test(cls) && /page|pagination|pager/i.test(cls))) {
            el.click();
            clicked = true;
            break;
          }
        }
        // 2) 同时把 window 与所有可滚动主列表容器滚动到底部，触发无限滚动下一页请求
        window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight || 99999);
        const allEls = document.querySelectorAll('div, main, section');
        for (const el of allEls) {
          const st = window.getComputedStyle(el);
          if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 80) {
            el.scrollTop = el.scrollHeight;
          }
        }
        return clicked;
      })
      .catch(() => false);
  };

  try {
    if (platform === 'bilibili') {
      await page.goto(SOCIAL_PLATFORMS.bilibili.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const data = await page.evaluate(async () => {
        const out = { nickname: '', uid: '', avatar: '', fans: 0, feeds: 0, posts: [], isComplete: false };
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
          const seen = new Set();
          const pageSize = 30;
          let totalCount = 0;
          let fetchedOk = false;
          for (let pn = 1; pn <= 4; pn += 1) {
            const arc = await fetch(
              `https://member.bilibili.com/x/web/archives?status=is_pubing,pubed,not_pubed&pn=${pn}&ps=${pageSize}`,
              { credentials: 'include' },
            ).then((r) => r.json());
            if (arc?.code !== 0 || !arc.data) break;
            fetchedOk = true;
            const list = arc.data.arc_audits || [];
            totalCount = Math.max(totalCount, Number(arc.data.page?.count || list.length || 0));
            for (const item of list) {
              const a = item.Archive || {};
              const s = item.stat || {};
              const fid = String(a.bvid || a.aid || '');
              if (fid && seen.has(fid)) continue;
              if (fid) seen.add(fid);
              out.posts.push({
                feed_id: fid,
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
            if (list.length < pageSize || (totalCount > 0 && out.posts.length >= totalCount)) {
              out.isComplete = true;
              break;
            }
          }
          out.feeds = Math.max(totalCount, out.posts.length);
          if (fetchedOk && totalCount === 0 && out.posts.length === 0) {
            out.isComplete = true;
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
      stats.sync_is_complete = Boolean(data.isComplete);
      return stats;
    }

    if (platform === 'douyin') {
      // 1) 首页获取昵称、粉丝数、总作品数
      await page.goto(SOCIAL_PLATFORMS.douyin.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const homeData = await page.evaluate(() => {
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

      // 2) 进入内容管理页，拦截多页 /janus/douyin/creator/pc/work_list 累收全量作品（防翻页丢失旧游作品）
      const workMap = new Map();
      let dyTotalCount = 0;
      let dyHasMore = null;
      const onWorkList = async (res) => {
        const u = res.url();
        if (u.includes('/janus/douyin/creator/pc/work_list') && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.aweme_list || j?.items || [];
            if (Number(j?.total || 0) > dyTotalCount) dyTotalCount = Number(j.total);
            if (j && 'has_more' in j) dyHasMore = Boolean(j.has_more);
            for (const it of arr) {
              const id = String(it.aweme_id || it.item_id || '').trim();
              if (id) workMap.set(id, it);
            }
          } catch {}
        }
      };
      page.on('response', onWorkList);
      try {
        await page.goto(SOCIAL_PLATFORMS.douyin.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let staleScrolls = 0;
        for (let step = 0; step < 5 && workMap.size < 100; step += 1) {
          if (dyHasMore === false || (dyTotalCount > 0 && workMap.size >= dyTotalCount)) break;
          const before = workMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(1900);
          if (workMap.size === before) {
            staleScrolls += 1;
            if (staleScrolls >= 2) break;
          } else {
            staleScrolls = 0;
          }
        }
      } finally {
        page.off('response', onWorkList);
      }

      const rawItems = Array.from(workMap.values());
      const posts = [];
      for (const it of rawItems.slice(0, 100)) {
        const st = it.statistics || {};
        const desc = String(it.desc || '').trim();
        const title = String(it.item_title || '').trim() || desc.split(/\r?\n/)[0].slice(0, 48);
        const statusObj = it.status || {};
        const statusLabel =
          statusObj.in_reviewing || (statusObj.reviewed === false && statusObj.self_see === true)
            ? '审核中'
            : statusObj.is_prohibited
              ? '未通过'
              : statusObj.is_private
                ? '仅自己可见'
                : '已发布';
        const ct = Number(it.create_time || 0);
        posts.push({
          feed_id: String(it.aweme_id || it.item_id || ''),
          title,
          description: desc,
          create_time: ct > 1e12 ? ct : ct * 1000,
          status_label: statusLabel,
          play_count: Number(st.play_count || 0),
          like_count: Number(st.digg_count || 0),
          comment_count: Number(st.comment_count || 0),
          forward_count: Number(st.share_count || st.forward_count || 0),
          fav_count: Number(st.collect_count || 0),
          cover_url: String(it.video?.cover?.url_list?.[0] || ''),
        });
      }

      stats.nickname = homeData.nickname || '抖音创作者';
      stats.fans_count = homeData.fans || 0;
      stats.feeds_count = Math.max(homeData.feeds || 0, dyTotalCount, posts.length);
      stats.recent_posts = posts;
      stats.sync_is_complete =
        posts.length > 0 && (dyHasMore === false || (dyTotalCount > 0 && posts.length >= dyTotalCount));
      return stats;
    }

    if (platform === 'xiaohongshu') {
      // 1) 首页获取粉丝数
      await page.goto(SOCIAL_PLATFORMS.xiaohongshu.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const homeData = await page.evaluate(() => {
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

      // 2) 进入笔记管理页，自动滚动/翻页累收全部 /api/galaxy/v2/creator/note/user/posted 分页（小红书每页仅 10 篇！）
      let userInfoJson = null;
      const xhsNoteMap = new Map();
      let xhsNextPageCursor = null;
      let xhsSawResponse = false;
      const onXhsResp = async (res) => {
        const u = res.url();
        if (res.status() !== 200 || !u.includes('creator.xiaohongshu.com')) return;
        if (u.includes('/api/galaxy/user/info')) {
          try {
            userInfoJson = await res.json();
          } catch {}
        } else if (u.includes('/api/galaxy/v2/creator/note/user/posted')) {
          try {
            const j = await res.json();
            if (Array.isArray(j?.data?.notes)) {
              xhsSawResponse = true;
              if (j.data.page !== undefined && j.data.page !== null) {
                xhsNextPageCursor = Number(j.data.page);
              }
              for (const n of j.data.notes) {
                const nid = String(n?.id || '').trim();
                if (nid) xhsNoteMap.set(nid, n);
              }
            }
          } catch {}
        }
      };
      page.on('response', onXhsResp);
      try {
        await page.goto(SOCIAL_PLATFORMS.xiaohongshu.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let stalePages = 0;
        for (let step = 0; step < 8 && xhsNoteMap.size < 120; step += 1) {
          if (xhsNextPageCursor === -1) break;
          const before = xhsNoteMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(2200);
          if (xhsNoteMap.size === before) {
            stalePages += 1;
            if (stalePages >= 2) break;
          } else {
            stalePages = 0;
          }
        }
      } finally {
        page.off('response', onXhsResp);
      }

      const uData = userInfoJson?.data || {};
      const rawNotes = Array.from(xhsNoteMap.values());
      const posts = [];
      for (const n of rawNotes.slice(0, 120)) {
        const vt = Number(n.visible_time || 0);
        const parsedTime = vt > 0 ? (vt > 1e12 ? vt : vt * 1000) : Date.parse(String(n.time || '').replace(' ', 'T')) || 0;
        const resolved = resolveXhsPostStatus(n);
        posts.push({
          feed_id: String(n.id || ''),
          title: String(n.display_title || '').trim(),
          description: resolved.punishSummary,
          create_time: Number.isFinite(parsedTime) ? parsedTime : 0,
          status_label: resolved.statusLabel,
          play_count: Number(n.view_count || 0),
          like_count: Number(n.likes || 0),
          comment_count: Number(n.comments_count || 0),
          forward_count: Number(n.shared_count || 0),
          fav_count: Number(n.collected_count || 0),
          cover_url: String(n.images_list?.[0]?.url || ''),
        });
      }

      stats.nickname = String(uData.userName || homeData.nickname || '小红书创作号').trim();
      stats.finder_username = String(uData.redId || uData.userId || '');
      stats.avatar_url = String(uData.userAvatar || '');
      stats.fans_count = homeData.fans || 0;
      stats.feeds_count = Math.max(homeData.feeds || 0, posts.length);
      stats.recent_posts = posts;
      stats.sync_is_complete = Boolean(xhsSawResponse && xhsNextPageCursor === -1);
      return stats;
    }

    if (platform === 'kuaishou') {
      let ksAccountJson = null;
      let ksCoreUser = null;
      let ksHomeInfo = null;
      let ksPhotoListTotal = 0;
      const ksWorkMap = new Map();
      let ksHasMore = null;
      const onKsResp = async (res) => {
        const u = res.url();
        if (res.status() !== 200) return;
        try {
          if (/\/rest\/(?:v2\/creator\/|cp\/creator\/)?pc\/authority\/account\/current/i.test(u)) {
            const j = await res.json();
            if (j && j.result === 1 && j.data) ksAccountJson = j;
          } else if (/\/rest\/cp\/creator\/pc\/home\/userInfo/i.test(u)) {
            const j = await res.json();
            if (j?.result === 1 && j?.data?.coreUserInfo) ksCoreUser = j.data.coreUserInfo;
          } else if (/\/rest\/cp\/creator\/pc\/home\/infoV2/i.test(u)) {
            const j = await res.json();
            if (j?.result === 1 && j?.data) ksHomeInfo = j.data;
          } else if (/\/rest\/cp\/works\/.*\/photo\/list/i.test(u)) {
            const j = await res.json();
            const arr = j?.data?.list || j?.data?.works || j?.list || [];
            const totalCandidate = Number(
              j?.data?.totalCount ?? j?.data?.total ?? j?.data?.workCount ?? j?.data?.allCount ?? 0,
            );
            if (Number.isFinite(totalCandidate) && totalCandidate > ksPhotoListTotal) {
              ksPhotoListTotal = Math.round(totalCandidate);
            }
            if (j?.data && 'pcursor' in j.data) {
              ksHasMore = String(j.data.pcursor || '') !== 'no_more' && String(j.data.pcursor || '') !== '';
            }
            if (Array.isArray(arr)) {
              for (const it of arr) {
                const pid = String(it.photoId || it.workId || it.id || '').trim();
                if (pid) ksWorkMap.set(pid, it);
              }
            }
          }
        } catch {}
      };
      page.on('response', onKsResp);
      try {
        await page.goto(SOCIAL_PLATFORMS.kuaishou.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(2800);
        if (!ksAccountJson) {
          ksAccountJson = await page
            .evaluate(async () => {
              try {
                const r = await fetch('https://cp.kuaishou.com/rest/pc/authority/account/current', {
                  method: 'POST',
                  credentials: 'include',
                  headers: { 'Content-Type': 'application/json' },
                  body: '{}',
                });
                return r.ok ? await r.json() : null;
              } catch {
                return null;
              }
            })
            .catch(() => null);
        }
        const homeData = await page.evaluate(() => {
          const txt = document.body?.innerText || '';
          const pickNum = (re) => {
            const m = txt.match(re);
            if (!m) return 0;
            const raw = m[1].replace(/,/g, '');
            if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
            return Math.round(parseFloat(raw) || 0);
          };
          const pickExactInt = (re) => {
            const m = txt.match(re);
            if (!m) return 0;
            const n = parseInt(String(m[1] || '').replace(/,/g, ''), 10);
            return Number.isFinite(n) && n > 0 ? n : 0;
          };
          const nameEl = document.querySelector('[class*="user-name"], [class*="nickname"], [class*="name"], .header-user-name');
          return {
            nickname: (nameEl?.textContent || '').trim().slice(0, 40),
            fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝[^\d]{0,6}([0-9.,万w]+)/),
            // 严禁用宽泛的 `([0-9.,万w]+)\s*作品` 正则，避免误抓首页活动横幅里的「61万 作品激励」导致作品数暴涨成 610000
            feeds: pickExactInt(/全部作品\s*[（(]?\s*(\d{1,5})\s*[）)]?/) || pickExactInt(/已发布\s*[（(]?\s*(\d{1,5})\s*[）)]?/),
          };
        });

        await page.goto(SOCIAL_PLATFORMS.kuaishou.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let staleScrolls = 0;
        for (let step = 0; step < 5 && ksWorkMap.size < 100; step += 1) {
          if (ksHasMore === false) break;
          const before = ksWorkMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(1900);
          if (ksWorkMap.size === before) {
            staleScrolls += 1;
            if (staleScrolls >= 2) break;
          } else {
            staleScrolls = 0;
          }
        }
        const manageDomFeeds = await page
          .evaluate(() => {
            const txt = document.body?.innerText || '';
            const m =
              txt.match(/全部作品\s*[（(]?\s*(\d{1,5})\s*[）)]?/) ||
              txt.match(/已发布\s*[（(]?\s*(\d{1,5})\s*[）)]?/) ||
              txt.match(/共\s*(\d{1,5})\s*个作品/);
            return m ? parseInt(m[1], 10) || 0 : 0;
          })
          .catch(() => 0);

        const acct = ksAccountJson?.data || ksAccountJson?.userInfo || {};
        const posts = Array.from(ksWorkMap.values())
          .slice(0, 100)
          .map((it) => {
            const ct = Number(it.uploadTime || it.createTime || it.publishTime || it.timestamp || 0);
            const caption = String(it.caption || it.title || it.workTitle || '').trim();
            return {
              feed_id: String(it.photoId || it.workId || it.id || ''),
              title: caption.split(/\r?\n/)[0].slice(0, 60),
              description: caption,
              create_time: ct > 0 ? (ct > 1e12 ? ct : ct * 1000) : 0,
              status_label: String(it.statusDesc || it.statusText || (it.isDraft ? '草稿' : '已发布')),
              play_count: Number(it.playCount || it.viewCount || it.stat?.playCount || 0),
              like_count: Number(it.likeCount || it.stat?.likeCount || 0),
              comment_count: Number(it.commentCount || it.stat?.commentCount || 0),
              forward_count: Number(it.shareCount || it.forwardCount || it.stat?.shareCount || 0),
              fav_count: Number(it.collectCount || it.stat?.collectCount || 0),
              cover_url: String(it.publishCoverUrl || it.coverUrl || it.cover || ''),
            };
          });

        const syncIsComplete = posts.length > 0 && ksHasMore === false;
        stats.nickname = String(
          ksCoreUser?.userName || ksHomeInfo?.userName || acct.userName || acct.nickName || homeData.nickname || '快手创作者',
        ).trim();
        stats.finder_username = String(ksCoreUser?.userId || ksHomeInfo?.userId || acct.userId || acct.kwaiId || '');
        stats.avatar_url = String(ksCoreUser?.headUrl || acct.userAvatar || acct.avatar || acct.headUrl || '');
        stats.fans_count = Number(ksCoreUser?.fansNum ?? ksHomeInfo?.fansCnt ?? acct.fansCount ?? homeData.fans ?? 0);
        stats.feeds_count = resolveKuaishouFeedsCount({
          acctWorkCount: Number(acct.workCount || 0),
          coreWorkCount: Number(ksCoreUser?.workCount ?? ksCoreUser?.photoCount ?? ksCoreUser?.workNum ?? 0),
          homeWorkCount: Number(ksHomeInfo?.workCount ?? ksHomeInfo?.photoCount ?? ksHomeInfo?.workNum ?? 0),
          photoListTotal: ksPhotoListTotal,
          domFeedsCount: manageDomFeeds || homeData.feeds || 0,
          syncedPostsCount: posts.length,
          syncIsComplete,
        });
        stats.recent_posts = posts;
        stats.sync_is_complete = syncIsComplete;
      } finally {
        page.off('response', onKsResp);
      }
      return stats;
    }
  } catch {
    // 采集指标失败不影响登录态保存
  }
  return stats;
}

/**
 * 确保登录页切换到「扫码登录」模式并尽量拉取原生无损二维码。
 */
async function ensurePlatformQrMode(platform, page) {
  const pre = await capturePlatformQrDetail(platform, page);
  if (pre.isRealQr) return pre;

  if (platform === 'xiaohongshu') {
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
      if (!toggled) {
        toggled = await page
          .evaluate(() => {
            const box = document.querySelector('.login-box-container, .sso-login-wrapper');
            if (!box) return false;
            const br = box.getBoundingClientRect();
            for (const el of box.querySelectorAll('img, svg')) {
              const r = el.getBoundingClientRect();
              if (
                r.width >= 28 &&
                r.width <= 96 &&
                r.height >= 28 &&
                r.height <= 96 &&
                r.x >= br.x + br.width * 0.55 &&
                r.y <= br.y + 90
              ) {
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
    for (let i = 0; i < 6; i += 1) {
      const cur = await capturePlatformQrDetail(platform, page);
      if (cur.isRealQr) return cur;
      await sleep(1000);
    }
  } else if (platform === 'bilibili') {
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
  } else if (platform === 'kuaishou') {
    const clickedLogin = await clickFirstVisible(page, [
      'button:has-text("立即登录")',
      { text: '立即登录' },
      'a:has-text("立即登录")',
    ]);
    if (clickedLogin) {
      await page.waitForURL(/passport\.kuaishou\.com/i, { timeout: 6000 }).catch(() => {});
      await sleep(1500);
    }
    const clickedQr = await clickFirstVisible(page, [
      { text: '扫码登录' },
      '.platform-switch-qrcode',
      '[class*="qrcode-tab"]',
      '[class*="scan-login"]',
      '[class*="qr-switch"]',
    ]);
    if (clickedQr) await sleep(1500);
    for (let i = 0; i < 4; i += 1) {
      const cur = await capturePlatformQrDetail(platform, page);
      if (cur.isRealQr) return cur;
      await sleep(800);
    }
  }
  return capturePlatformQrDetail(platform, page);
}

/**
 * 统一扫码登录 / 断点续传式就地续签状态机（供 bind_login 与 publish_video 共享）：
 * - 当发片途中发现登录态失效时，绝不直接判失败，而是原地推送高清官方二维码进异步确认队列；
 * - 老板扫码确认后立即落盘持久化 Profile + 去重 Cookie 并同步账号在线状态，随后无缝续传当前发布任务！
 */
async function waitForPlatformQrLogin(
  platform,
  page,
  context,
  accountKey,
  helpers,
  { purpose = 'bind', timeoutMs = HUMAN_CONFIRM_TIMEOUT_MS, navigateToLoginIfNeeded = true } = {},
) {
  const meta = SOCIAL_PLATFORMS[platform];
  const isRenew = purpose === 'publish_renew';

  if (navigateToLoginIfNeeded) {
    let curQr = await ensurePlatformQrMode(platform, page);
    if (!curQr.isRealQr) {
      await helpers.reportProgress({
        status: 'running',
        step_text: isRenew
          ? `${meta.label}登录态已失效，正在打开官方扫码页准备就地续期…`
          : `正在打开${meta.label}官方登录页拉取高清二维码…`,
      });
      await page.goto(meta.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await sleep(3000);
      await ensurePlatformQrMode(platform, page);
    }
  } else {
    await ensurePlatformQrMode(platform, page);
  }

  const deadline = Date.now() + timeoutMs;
  let lastShotAt = 0;
  const timeoutMin = Math.round(timeoutMs / 60_000);

  while (Date.now() < deadline) {
    if (await helpers.isCancelled()) {
      if (!isRenew) {
        await helpers.reportProgress({ status: 'cancelled', step_text: '用户已取消扫码绑定' });
        return { cancelled: true };
      }
      throw new Error('任务已取消');
    }

    const chk = await checkPlatformLoggedIn(platform, page, context);
    if (chk.loggedIn) {
      await helpers.reportProgress({
        status: 'running',
        step_text: isRenew
          ? `${meta.label}扫码续期成功！正在保存持久化设备登录态并继续发布本视频…`
          : `${meta.label}扫码成功！正在保存持久化登录态并拉取账号数据…`,
        qr_image_data_url: '',
        scan_hint: '',
      });
      const stats = isRenew ? null : await scrapePlatformAccountStats(platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(platform, storageState);
      const savedPrev = loadSocialSession(platform, accountKey);
      saveSocialSession(platform, accountKey, {
        storageState,
        nickname: stats?.nickname || savedPrev?.nickname || meta.label,
        finderUsername: stats?.finder_username || savedPrev?.finderUsername || '',
        userAgent: DEFAULT_MAC_CHROME_UA,
      });
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        nickname: stats?.nickname || savedPrev?.nickname || meta.label,
        finder_username: stats?.finder_username || savedPrev?.finderUsername || '',
        avatar_url: stats?.avatar_url || '',
        fans_count: stats?.fans_count,
        feeds_count: stats?.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats?.recent_posts,
        last_error: '',
      });
      return { cancelled: false, stats, ttl };
    }

    // 二维码过期自动点刷新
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

    if (Date.now() - lastShotAt >= 5500) {
      let detail = await capturePlatformQrDetail(platform, page);
      if (!detail.isRealQr) {
        detail = await ensurePlatformQrMode(platform, page);
      }
      const scannedWaitingConfirm = await page
        .evaluate(() => /扫描成功|已扫码|请在手机上确认|手机确认登录/.test(document.body?.innerText || ''))
        .catch(() => false);
      lastShotAt = Date.now();
      await helpers.reportProgress({
        status: 'awaiting_scan',
        step_text: scannedWaitingConfirm
          ? `手机已扫码！请在【${meta.scanAppName}】上点击「确认登录」…`
          : isRenew
            ? `${meta.label}登录态已失效，请用【${meta.scanAppName}】扫码续期（扫码后将自动继续发布）`
            : `等待手机【${meta.scanAppName}】扫码登录${meta.label}…`,
        scan_hint: detail.isRealQr
          ? isRenew
            ? `请打开手机【${meta.scanAppName}】扫一扫下方高清二维码完成续期，扫码后当前视频与后续队列将自动继续发布（无需手动重试）`
            : `请打开手机【${meta.scanAppName}】扫一扫下方官方高清二维码（扫完请在手机上点「确认登录」）`
          : `正在加载${meta.label}官方二维码，如未清晰展示请稍候数秒自动刷新`,
        qr_image_data_url: detail.dataUrl,
      });
    }
    await sleep(2000);
  }

  throw new Error(`等待${meta.label}扫码超时（${timeoutMin} 分钟），请重试`);
}

/**
 * 执行账号绑定（bind_login）或数据同步（sync_account）。
 */
export async function runSocialAccountJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);
  return withSocialProfileLock(platform, accountKey, async () => {
    const saved = loadSocialSession(platform, accountKey);
    const context = await createSocialContext(browser, job.action === 'sync_account' ? saved : null, {
      platform,
      accountKey,
      persistent: true,
      resetCookies: job.action === 'bind_login',
    });
    const page = context.pages()[0] || (await context.newPage());

    try {
    if (job.action === 'sync_account') {
      await helpers.reportProgress({ status: 'running', step_text: `正在核验${meta.label}服务端登录态并拉取播放数据…` });
      await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(3000);
      let chk = await checkPlatformLoggedIn(platform, page, context);
      if (!chk.loggedIn && !/\/login|passport\./i.test(String(chk.url || ''))) {
        await sleep(3000);
        await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3000);
        chk = await checkPlatformLoggedIn(platform, page, context);
      }
      if (!chk.loggedIn) {
        const reason = chk.reason || `${meta.label}会话已过期，请点击「扫码绑定」续期`;
        await helpers.pushAccountSync({
          platform,
          account_key: accountKey,
          session_alive: false,
          last_error: reason,
        });
        await helpers.reportProgress({
          status: 'failed',
          step_text: `${meta.label}会话已过期`,
          error_message: `${reason}（下次发片也会自动弹码续期，或直接点「扫码绑定」）`,
        });
        return;
      }
      const stats = await scrapePlatformAccountStats(platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(platform, storageState);
      saveSocialSession(platform, accountKey, {
        storageState,
        nickname: stats.nickname || saved?.nickname,
        finderUsername: stats.finder_username || saved?.finderUsername,
        userAgent: DEFAULT_MAC_CHROME_UA,
      });
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        nickname: stats.nickname || saved?.nickname || meta.label,
        finder_username: stats.finder_username || saved?.finderUsername || '',
        avatar_url: stats.avatar_url || '',
        fans_count: stats.fans_count,
        feeds_count: stats.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats.recent_posts,
        sync_is_complete: Boolean(stats.sync_is_complete),
        last_error: '',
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

    const loginRes = await waitForPlatformQrLogin(platform, page, context, accountKey, helpers, {
      purpose: 'bind',
      navigateToLoginIfNeeded: false,
    });
    if (loginRes.cancelled) return;

    const shot = await screenshotDataUrl(page);
    await helpers.reportProgress({
      status: 'succeeded',
      step_text: `✅ ${meta.label}（${loginRes.stats?.nickname || accountKey}）绑定成功，后台每 10 分钟自动保活`,
      result_screenshot_data_url: shot,
      qr_image_data_url: '',
      scan_hint: '',
    });
    } finally {
      await context.close().catch(() => {});
    }
  });
}

/**
 * 检测页面是否弹出短信/扫码安全验证（绝不绕过：切入 awaiting_scan 等待老板确认）。
 *
 * 抖音关键优化（实机验证）：
 *   1. 抖音发布风控默认弹出「接收短信验证码」，左下角自带官方「使用原设备扫码」切换按钮；
 *      自动点击切换成官方扫码二维码并直取高清原生 QR 推给 GameOS，让老板 1 秒扫码确认；
 *   2. 严禁超时后静默 return 放行给后续「发布成功」假阳性：超时仍停留在验证弹窗时必须 Fail-Closed 抛出明确错误！
 */
const SECURITY_PROMPT_REGEX =
  /请完成短信验证|接收短信验证码|使用原设备扫码|安全验证|扫码验证|手机验证|短信验证|身份验证|请完成验证|请使用抖音.*扫/;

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

async function detectSecurityAcrossFrames(page) {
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

async function waitIfSecurityPrompt(platform, page, helpers, { resumeStepText = '' } = {}) {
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

/**
 * 将抖音文案拆分为「正文主体 + 原生 #话题列表」（自动剥离末尾纯话题行并去重，最多 5 个），
 * 以便逐个输入 `#话题 + Space`，触发抖音编辑器生成原生 `<div data-mention="#">` 话题标签而非死文本。
 */
export function splitDouyinCaptionAndTags(description, tags = [], maxTags = 5) {
  const raw = String(description || '').trim();
  const seen = new Set();
  const nativeTags = [];
  const pushTag = (t) => {
    const clean = String(t || '').replace(/^#+/, '').replace(/\s+/g, '').trim();
    if (!clean || seen.has(clean) || nativeTags.length >= maxTags) return;
    seen.add(clean);
    nativeTags.push(clean);
  };

  const lines = raw ? raw.split('\n') : [];
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last) {
      lines.pop();
      continue;
    }
    if (/^(?:#[^\s#]+\s*)+$/.test(last)) {
      for (const m of last.matchAll(/#([^\s#]+)/g)) pushTag(m[1]);
      lines.pop();
    } else {
      break;
    }
  }
  const body = lines.join('\n').trim();
  for (const m of body.matchAll(/#([^\s#]+)/g)) seen.add(m[1].trim());
  for (const t of Array.isArray(tags) ? tags : []) pushTag(t);
  return { body, nativeTags };
}

/**
 * 纯函数判定抖音创作者发布页（/creator-micro/content/post/video）是否已完成视频上传转码并进入可填写状态。
 * 根因防御（Job #16）：剥离底部常驻静态提示语「点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。」
 */
export function evaluateDouyinEditorReadiness(state) {
  const rawText = String(state?.bodyText || '');
  const sanitized = rawText
    .replace(/点击发布后[，,]?\s*如作品还在上传中[，,]?\s*请勿关闭页面[，,]?\s*等待上传发布完成[。.]?/g, '')
    .replace(/如作品还在上传中[，,]?\s*请勿关闭页面/g, '');

  const failMatch = sanitized.match(
    /(视频上传失败|上传失败[^。\n]{0,24}|视频格式不支持|文件过大[^。\n]{0,20}|视频损坏|不支持该视频格式|时长超过[^。\n]{0,20})/,
  );
  if (failMatch) {
    return { ready: false, failed: true, reason: failMatch[1].trim() };
  }

  const hasActiveUpload = /正在上传|上传进度|取消上传|视频上传中|转码中|视频解析中|已上传\s*\d{1,2}%|上传\s*\d{1,2}%/.test(
    sanitized,
  );
  if (hasActiveUpload) {
    return { ready: false, failed: false, reason: '视频上传或转码进行中' };
  }

  const hasTitle = Boolean(state?.hasTitle);
  const hasDesc = Boolean(state?.hasDesc);
  const hasReupload = Boolean(state?.hasReupload) || /重新上传|更换视频/.test(sanitized);
  const videoLoaded = Boolean(state?.videoLoaded);
  const pubEnabled = Boolean(state?.pubEnabled);

  if (hasTitle && hasDesc && (hasReupload || videoLoaded) && pubEnabled) {
    return { ready: true, failed: false, reason: '' };
  }
  return {
    ready: false,
    failed: false,
    reason: !hasTitle || !hasDesc
      ? '等待抖音编辑表单渲染'
      : !(hasReupload || videoLoaded)
        ? '等待视频预览就绪'
        : '等待发布按钮解锁',
  };
}

/**
 * 纯函数判定抖音点击「发布」或「暂存离开」后的真实平台回执（Fail-Closed，严禁把登录跳转、首页或左侧栏「内容管理」误判为发布成功！）。
 */
export function evaluateDouyinPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const txt = String(state?.bodyText || '');

  if (state?.apiError) {
    return { done: false, failed: true, error: String(state.apiError).slice(0, 120) };
  }
  if (SECURITY_PROMPT_REGEX.test(txt)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }

  // 根因修复（Job #9 假阳性）：若提交瞬间被抖音退回登录页/首页未登录态，绝不能误判为「已离开编辑页=发布成功」！
  const normalizedUrl = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const isLoginBounce =
    normalizedUrl === 'https://creator.douyin.com' ||
    /\/login\b|sso\.douyin\.com|passport\./i.test(url) ||
    /我是创作者|扫码登录|手机号登录|验证码登录|立即登录/.test(txt);
  if (isLoginBounce) {
    return {
      done: false,
      failed: true,
      error: '提交发布时抖音登录态失效并退回登录页，作品未发布，请重新登录后重发',
    };
  }

  const errMatch = txt.match(
    /(发布失败[^。\n]{0,30}|请填写作品标题|请填写标题|标题不能超过[^。\n]{0,16}|简介不能超过[^。\n]{0,16}|字数超出限制|请先设置封面|请上传封面|包含敏感词[^。\n]{0,20}|涉嫌违规[^。\n]{0,20}|操作过于频繁[^。\n]{0,20}|视频还在上传[^。\n]{0,20})/,
  );
  if (errMatch) {
    return { done: false, failed: true, error: errMatch[1].trim() };
  }

  const leftEditor = isDraft
    ? url.includes('/content/draft') ||
      url.includes('/content/manage') ||
      url.includes('/creator-micro/home') ||
      (url.includes('/content/upload') && /你还有上次未发布的视频|点击上传|拖拽/.test(txt))
    : url.includes('/content/manage');
  const successToast = isDraft
    ? /已保存草稿|草稿保存成功|暂存成功|已存入草稿箱|保存成功|你还有上次未发布的视频/.test(txt)
    : /发布成功|作品发布成功|作品已提交/.test(txt);

  if (state?.apiOk === true || leftEditor || successToast) {
    return { done: true, failed: false, error: '' };
  }
  return { done: false, failed: false, error: '' };
}

/**
 * 纯函数：从抖音官方 `/janus/douyin/creator/pc/work_list` 返回列表中，实证核验刚刚发布的视频是否真实入库。
 * 杜绝「点完发布按钮但实际未上抖音作品管理页」的假阳性！
 */
export function findMatchingDouyinWork(rawItems = [], { titleText = '', bodyText = '', startedAtMs = 0 } = {}) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/#[^\s#]+/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, '')
      .trim();

  const targetTitle = norm(titleText);
  const targetBody = norm(bodyText);
  const bigrams = (str) => {
    const out = new Set();
    for (let i = 0; i < str.length - 1; i += 1) out.add(str.slice(i, i + 2));
    return out;
  };
  const dice = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const sa = bigrams(a);
    const sb = bigrams(b);
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    for (const g of sa) if (sb.has(g)) inter += 1;
    return (2 * inter) / (sa.size + sb.size);
  };

  let best = null;
  for (const it of rawItems || []) {
    const feedId = String(it?.aweme_id || it?.item_id || '').trim();
    if (!feedId) continue;
    const ctRaw = Number(it?.create_time || 0);
    const createdMs = ctRaw > 1e12 ? ctRaw : ctRaw * 1000;
    // 若给出了提交开始时间，严格过滤提交前超过 10 分钟的历史老作品
    if (startedAtMs > 0 && createdMs > 0 && createdMs < startedAtMs - 10 * 60_000) {
      continue;
    }
    const itemTitle = norm(it?.item_title || it?.title || '');
    const itemDesc = norm(it?.desc || '');
    const combined = `${itemTitle}${itemDesc}`;

    let score = 0;
    if (targetTitle && itemTitle && (itemTitle.includes(targetTitle) || targetTitle.includes(itemTitle))) {
      score = Math.max(score, 100);
    }
    if (targetTitle && combined) {
      const sim = Math.max(dice(targetTitle, itemTitle), dice(targetTitle, combined));
      if (sim >= 0.45) score = Math.max(score, Math.round(sim * 95));
    }
    if (targetBody && combined) {
      const sim = dice(targetBody.slice(0, 60), combined.slice(0, 120));
      if (sim >= 0.45) score = Math.max(score, Math.round(sim * 85));
    }
    // 若就是刚刚 90 秒内新产生的作品（即便抖音改写或截断标题），也允许作为强时间证据入库
    if (startedAtMs > 0 && createdMs >= startedAtMs - 90_000 && createdMs <= Date.now() + 120_000) {
      score = Math.max(score, 75);
    }
    if (score >= 60 && (!best || score > best.score || createdMs > best.createdMs)) {
      best = {
        feed_id: feedId,
        title: String(it?.item_title || it?.title || it?.desc || '').trim().slice(0, 60),
        createdMs,
        score,
      };
    }
  }
  return best;
}

/**
 * 纯函数汇总快手作品总数：优先可信 API 字段，彻底拦截首页活动横幅误抓（如「61万 作品激励」→ 610000）。
 */
export function resolveKuaishouFeedsCount({
  acctWorkCount = 0,
  coreWorkCount = 0,
  homeWorkCount = 0,
  photoListTotal = 0,
  domFeedsCount = 0,
  syncedPostsCount = 0,
  syncIsComplete = false,
} = {}) {
  const synced = Math.max(0, Math.round(Number(syncedPostsCount) || 0));
  const apiCandidates = [coreWorkCount, homeWorkCount, photoListTotal, acctWorkCount]
    .map((v) => Math.round(Number(v) || 0))
    .filter((v) => Number.isFinite(v) && v > 0);
  if (apiCandidates.length > 0) {
    return Math.max(apiCandidates[0], synced);
  }
  if (syncIsComplete && synced > 0) {
    return synced;
  }
  const dom = Math.max(0, Math.round(Number(domFeedsCount) || 0));
  // 拦截未经 API 佐证的异常 DOM 飙升（例如首页宣传横幅「61万作品」被误解析为 610000）
  if (synced > 0 && dom > Math.max(500, synced * 20)) {
    return synced;
  }
  if (synced === 0 && dom >= 10_000) {
    return 0;
  }
  return Math.max(dom, synced);
}

/**
 * 从快手发布提交接口响应中安全提取 photoId / workId（兼容新版 useNewPublish 嵌套结构）。
 */
export function extractKuaishouPhotoIdFromPayload(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    payload?.data?.photoId,
    payload?.data?.photoIdStr,
    payload?.data?.workId,
    payload?.data?.work?.photoId,
    payload?.data?.work?.workId,
    payload?.data?.photo?.photoId,
    payload?.data?.photo?.id,
    payload?.data?.id,
    payload?.photoId,
    payload?.workId,
  ];
  for (const raw of candidates) {
    const s = String(raw ?? '').trim();
    if (s && s !== '0' && s !== 'undefined' && s !== 'null') return s;
  }
  return '';
}

/**
 * 从快手作品管理列表中精准匹配刚提交发布的作品（优先标题指纹 + 发布时间窗，Fail-Closed 绝不误绑旧作品）。
 */
export function matchLatestKuaishouWork(works = [], { publishStartedAt = 0, titleText = '' } = {}) {
  if (!Array.isArray(works) || works.length === 0) {
    return { work: null, feedId: '' };
  }
  const extractId = (it) => String(it?.photoId || it?.workId || it?.id || '').trim();
  const extractMs = (it) => {
    const ct = Number(it?.uploadTime || it?.createTime || it?.publishTime || it?.timestamp || 0);
    if (!Number.isFinite(ct) || ct <= 0) return 0;
    return ct > 1e12 ? ct : ct * 1000;
  };
  const titleFp = normalizeCommentMatchFp(titleText);
  const needles = [titleFp.slice(0, 14), titleFp.slice(0, 8)].filter((s) => s.length >= 4);
  const minMs = publishStartedAt > 0 ? publishStartedAt - 180_000 : 0;

  if (needles.length > 0) {
    const byTitleAndTime = works.find((it) => {
      const capFp = normalizeCommentMatchFp(it?.caption || it?.title || it?.workTitle || '');
      if (!capFp || !needles.some((n) => capFp.includes(n))) return false;
      const ms = extractMs(it);
      return minMs === 0 || ms === 0 || ms >= minMs;
    });
    if (byTitleAndTime) {
      return { work: byTitleAndTime, feedId: extractId(byTitleAndTime) };
    }
  }

  if (minMs > 0) {
    const byTime = works.find((it) => {
      const ms = extractMs(it);
      return ms >= minMs;
    });
    if (byTime) {
      return { work: byTime, feedId: extractId(byTime) };
    }
    return { work: null, feedId: '' };
  }

  return { work: works[0], feedId: extractId(works[0]) };
}

/**
 * 纯函数判定快手创作者发布页（cp.kuaishou.com/article/publish/video）是否真正完成视频上传并进入可发布态。
 * 根因防御（Job #135 + 实测 DOM）：
 * 1) 快手在上传 0% 时就会渲染 `#work-description-edit`、`重新上传` 和可点击态 `发布` DIV，绝不能凭「重新上传」提前放行！
 * 2) 快手页面里活动卡片等区域在上传完成后仍会保留 `99%` 字样，绝不能凭裸 `\d+%` 误判仍在上传！
 * 3) 真正上传完成的强信号是：页面不再出现「上传中 / 正在上传 / 转码中」，且 `<video>` 预览就绪（readyState >= 2）或 `/upload/isolation/finish` 返回 200。
 */
export function evaluateKuaishouEditorReadiness(state) {
  const txt = String(state?.bodyText || '');
  const failMatch = txt.match(
    /(视频上传失败|上传失败[^。\n]{0,24}|格式不支持|视频过大[^。\n]{0,20}|上传中断|文件损坏|时长超过[^。\n]{0,20})/,
  );
  if (failMatch) {
    return { ready: false, failed: true, reason: failMatch[1].trim() };
  }

  const stillUploading = /上传中|正在上传|转码中|视频解析中|取消上传/.test(txt);
  if (stillUploading) {
    return { ready: false, failed: false, reason: '快手视频上传/转码进行中' };
  }

  const hasDesc = Boolean(state?.hasDesc);
  const videoReady = Boolean(state?.videoReady);
  const uploadFinishApiOk = Boolean(state?.uploadFinishApiOk);

  if (hasDesc && (videoReady || uploadFinishApiOk)) {
    return { ready: true, failed: false, reason: '' };
  }
  return {
    ready: false,
    failed: false,
    reason: !hasDesc ? '等待快手作品描述编辑器渲染' : '等待快手视频预览或上传完成回执',
  };
}

/**
 * 纯函数从快手发布页候选按钮中精准选出底部主操作控件（实测为 `<div class="_button_3a3lq_1 _button-primary_3a3lq_60">发布</div>`，并非 `<button>`）。
 * 严格排除左侧导航「发布作品」、外层容器「发布取消」以及禁用态控件。
 */
export function pickKuaishouActionButtonCandidate(candidates = [], { isDraft = false } = {}) {
  const targetRe = isDraft ? /^(存草稿|保存草稿|暂存草稿|暂存离开)$/ : /^(发布|立即发布)$/;
  const valid = (candidates || []).filter((c) => {
    const t = String(c?.text || '').trim();
    if (!targetRe.test(t)) return false;
    if (c?.disabled) return false;
    if (c?.hasMatchingChild) return false;
    if (Number(c?.width || 0) < 30 || Number(c?.height || 0) < 20) return false;
    return true;
  });
  if (!valid.length) return null;
  // 优先选 primary 样式且位置靠下（底部提交栏，绝非顶部/左侧导航）
  valid.sort((a, b) => {
    const aPri = /primary/i.test(String(a.cls || '')) ? 1 : 0;
    const bPri = /primary/i.test(String(b.cls || '')) ? 1 : 0;
    if (bPri !== aPri) return bPri - aPri;
    return Number(b.y || 0) - Number(a.y || 0);
  });
  return valid[0];
}

/**
 * 纯函数判定快手点击「发布」后的真实回执（Fail-Closed）。
 */
export function evaluateKuaishouPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const txt = String(state?.bodyText || '');

  if (state?.apiError) {
    return { done: false, failed: true, error: String(state.apiError).slice(0, 120) };
  }
  if (SECURITY_PROMPT_REGEX.test(txt)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }
  if (/passport\.kuaishou\.com|\/login\b/i.test(url)) {
    return { done: false, failed: true, error: '提交发布时快手登录态失效并退回登录页，请重新扫码后重试' };
  }
  const errMatch = txt.match(
    /(发布失败[^。\n]{0,30}|请填写[^。\n]{0,18}|不能超过[^。\n]{0,16}|字数超[^。\n]{0,16}|请等待视频上传完成|视频正在上传[^。\n]{0,20}|上传中，请稍后|包含敏感词[^。\n]{0,20}|涉嫌违规[^。\n]{0,20}|操作过于频繁[^。\n]{0,20}|请先上传[^。\n]{0,16})/,
  );
  if (errMatch) {
    return { done: false, failed: true, error: errMatch[1].trim() };
  }
  const leftEditor = url.includes('/article/manage');
  const successToast = isDraft
    ? /草稿保存成功|已保存至草稿|保存草稿成功/.test(txt)
    : /发布成功|作品已发布|作品发布成功|投稿成功/.test(txt);
  if (state?.apiOk === true || leftEditor || successToast) {
    return { done: true, failed: false, error: '' };
  }
  return { done: false, failed: false, error: '' };
}

/**
 * 快手发布页 Joyride 新手引导非破坏性 CSS 屏蔽层（严禁对 React Portal 调用 el.remove()！）。
 * 根因防御（Job #169 白屏事故）：
 * - 旧逻辑对 `#react-joyride-portal` 及 `[class*="react-joyride"]` 直接调用 `el.remove()`，
 *   导致快手 React 组件在卸载/更新 Portal 时抛出 `NotFoundError: Failed to execute 'removeChild' on 'Node'`，
 *   触发 Route ErrorBoundary 将右侧发布表单整块卸载为白屏，进而导致 `#work-description-edit` 点击超时。
 * - 改为纯 CSS 穿透屏蔽（pointer-events: none + visibility: hidden + opacity: 0），
 *   100% 保留 React Fiber DOM 树完整，同时确保 Playwright 点击直穿底层编辑器绝不拦截。
 */
export const KUAISHOU_JOYRIDE_SHIELD_CSS = `
#react-joyride-portal,
#react-joyride-portal *,
.react-joyride__overlay,
.react-joyride__spotlight,
.react-joyride__beacon,
.react-joyride__tooltip,
.react-joyride__floater {
  pointer-events: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
}
`.trim();

/**
 * 纯函数：识别快手发布页右侧内容区是否发生 SPA 白屏/Route ErrorBoundary 崩溃
 * （左侧菜单与页脚版权仍在，但内容区既无上传框也无作品描述框且未在上传中）。
 */
export function detectKuaishouBlankContentCrash(state) {
  const url = String(state?.url || '');
  if (!/cp\.kuaishou\.com\/article\/publish/i.test(url)) return false;
  if (/passport\.kuaishou\.com|\/login\b/i.test(url)) return false;
  if (state?.hasDesc || state?.hasUploadInput) return false;
  const txt = String(state?.bodyText || '');
  if (/上传中|正在上传|转码中|视频解析中|作品描述|上传视频|发布视频|选择文件|拖动视频/.test(txt)) {
    return false;
  }
  return true;
}

/**
 * 安全屏蔽快手首次/新登录态在发布页弹出的 `#react-joyride-portal` 新手引导遮罩（根治 Job #135 与 Job #169 白屏）。
 * 仅点击明确限定在引导/弹窗容器内的关闭按钮，随后注入纯 CSS 穿透屏蔽层；严禁调用 `el.remove()` 破坏 React DOM 树。
 */
async function dismissKuaishouOverlays(page) {
  for (let step = 0; step < 5; step += 1) {
    const clicked = await clickFirstVisible(page, [
      '#react-joyride-portal [data-action="skip"]',
      '#react-joyride-portal [data-action="close"]',
      '#react-joyride-portal [aria-label="Close"]',
      '#react-joyride-portal [aria-label="Skip"]',
      '#react-joyride-portal button:has-text("跳过")',
      '#react-joyride-portal button:has-text("我知道了")',
      '#react-joyride-portal button:has-text("关闭")',
      '#react-joyride-portal button:has-text("完成")',
      '#react-joyride-portal button:has-text("下一步")',
      'div[role="dialog"] button:has-text("我知道了")',
      '.ant-modal button:has-text("我知道了")',
    ]);
    if (!clicked) break;
    await sleep(250);
  }
  await page
    .evaluate((cssText) => {
      let styleEl = document.getElementById('__ks_joyride_shield__');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = '__ks_joyride_shield__';
        (document.head || document.documentElement).appendChild(styleEl);
      }
      if (styleEl.textContent !== cssText) styleEl.textContent = cssText;
    }, KUAISHOU_JOYRIDE_SHIELD_CSS)
    .catch(() => {});
}

/**
 * 纯函数：解析 B 站官方风险控制 SDK（`api.bilibili.com/x/gaia-vgate/v1|v2/*`）的 JSON 回执。
 * 注意：B 站 `/validate` 在短信验证码错误时仍返回外层 `code: 0`，但 `data.is_valid === 0`，必须识别为校验失败。
 */
export function parseBilibiliVerifyResponse(url = '', json = null) {
  const u = String(url || '');
  const code = typeof json?.code === 'number' ? json.code : Number(json?.status_code ?? 0);
  const msg = String(json?.message || json?.msg || json?.status_msg || '').trim();
  if (code !== 0) {
    return { code, message: msg || `风控接口错误码 ${code}`, isValid: false, cooldownSec: 0 };
  }
  if (/\/gaia-vgate\/v[12]\/validate(?:$|\?)/i.test(u)) {
    const valid = Number(json?.data?.is_valid ?? 1) === 1;
    if (!valid) {
      const meaningfulMsg = msg && !/^(0|ok|success)$/i.test(msg) ? msg : '短信验证码错误或已失效';
      return { code: -1, message: meaningfulMsg, isValid: false, cooldownSec: 0 };
    }
    return { code: 0, message: '验证成功', isValid: true, cooldownSec: 0 };
  }
  if (/\/gaia-vgate\/v[12]\/sendMsg(?:$|\?)/i.test(u)) {
    const cooldownSec = Number(json?.data?.cooldown_time || 60);
    return { code: 0, message: `短信已发送（冷却 ${cooldownSec}s）`, isValid: true, cooldownSec };
  }
  return { code: 0, message: msg, isValid: true, cooldownSec: 0 };
}

/**
 * 纯函数：判定 B 站点击「立即投稿」或「存草稿」后的真实回执（Fail-Closed）。
 * 覆盖：
 *   - `POST /x/vu/web/add/v3` 与 `POST /x/vupre/web/draft/add` 真实 JSON 状态码（0=成功，601=触发风控验证，其余=明确错误）
 *   - 前端 `checkArchive()` 必填项拦截 Toast（封面缺失、创作声明未选、标题/分区/标签校验、风控弹窗等）
 *   - 掉线回跳登录页（严禁误判为成功）
 */
export function evaluateBilibiliPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const bodyText = String(state?.bodyText || '');
  const toasts = Array.isArray(state?.toasts) ? state.toasts.map((t) => String(t || '').trim()).filter(Boolean) : [];
  const combined = `${toasts.join('\n')}\n${bodyText}`;

  if (state?.hasSecurityModal || Number(state?.apiCode) === 601 || SECURITY_PROMPT_REGEX.test(bodyText)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }

  if (state?.apiError) {
    return { done: false, failed: true, needsSecurity: false, error: String(state.apiError).slice(0, 140) };
  }

  if (
    url.includes('passport.bilibili.com') ||
    (/扫码登录|密码登录/.test(bodyText) && !/立即投稿|稿件投递成功|存草稿/.test(bodyText))
  ) {
    return { done: false, failed: true, needsSecurity: false, error: 'B 站投稿过程中登录态失效，请重试' };
  }

  const toastJoined = toasts.join('\n');
  const errMatch =
    combined.match(
      /(请先上传封面[^。\n]{0,12}|请添加主封面[^。\n]{0,12}|请上传首页推荐4:3封面[^。\n]{0,12}|请上传个人空间16:9封面[^。\n]{0,12}|封面体积过大[^。\n]{0,18}|图片解析失败[^。\n]{0,24}|请添加创作声明|请输入稿件标题|请填写标题|至少选择一个分区吧|至少填写一个标签吧[^。\n]{0,10}|请添加标签|转载稿件[^。\n]{0,24}|分P稿件不允许[^。\n]{0,20}|账号存在异常[^。\n]{0,24}|存在多次异常投稿行为[^。\n]{0,24}|存在批量作弊投稿[^。\n]{0,24}|触发风控|风控凭据错误|检测到提交内容存在安全风险[^。\n]{0,20}|验证码校验失败[^。\n]{0,16}|验证码过期[^。\n]{0,16}|验证码已关闭|请求过于频繁[^。\n]{0,16}|投稿失败[^。\n]{0,28}|标题不能超过[^。\n]{0,16}|自动提交失败)/,
    ) || toastJoined.match(/(请选择[^。\n]{0,18})/);
  if (errMatch) {
    return { done: false, failed: true, needsSecurity: false, error: errMatch[1].trim() };
  }

  const isSuccessText = isDraft
    ? /已存入草稿箱|草稿已保存|保存草稿成功/.test(combined)
    : /稿件投递成功|投稿成功/.test(combined);
  const leftToManage = isDraft
    ? url.includes('member.bilibili.com/platform/upload-manager/article') && url.includes('group=draft')
    : url.includes('member.bilibili.com/platform/upload-manager/article') && !url.includes('group=draft');

  if (state?.apiOk === true || isSuccessText || leftToManage) {
    return { done: true, failed: false, needsSecurity: false, error: '' };
  }
  return { done: false, failed: false, needsSecurity: false, error: '' };
}

/**
 * 为 B 站准备符合官方最低分辨率要求（>= 960x600）的本地封面图：
 *   1. 优先下载 job.cover_url；
 *   2. 若任务未提供封面图或下载失败，自动用 ffmpeg 从本地视频第 1 秒抽高画质首帧兜底；
 *   3. 自动检测像素尺寸，若宽 < 960 或高 < 600 则无损等比放大/居中补黑边至 1200x900（4:3），杜绝 B 站封面编辑器拒收。
 */
async function prepareBilibiliCoverFile(coverUrl, localVideoFile, tmpDir) {
  let coverPath = path.join(tmpDir, 'bili_cover_raw.jpg');
  let gotFile = false;

  if (coverUrl) {
    try {
      const ext = String(coverUrl).toLowerCase().includes('.png') ? 'png' : 'jpg';
      coverPath = await downloadMediaToTemp(coverUrl, tmpDir, `bili_cover_raw.${ext}`);
      gotFile = fs.existsSync(coverPath) && fs.statSync(coverPath).size > 1024;
    } catch (err) {
      console.warn(`[bilibili-cover] 下载 cover_url 失败，改用视频首帧抽帧兜底: ${err.message}`);
    }
  }

  if (!gotFile && localVideoFile && fs.existsSync(localVideoFile)) {
    const extracted = path.join(tmpDir, 'bili_cover_frame.jpg');
    for (const seek of ['1', '0']) {
      try {
        execFileSync(
          'ffmpeg',
          ['-y', '-loglevel', 'error', '-ss', seek, '-i', localVideoFile, '-frames:v', '1', '-q:v', '2', extracted],
          { timeout: 15_000 },
        );
        if (fs.existsSync(extracted) && fs.statSync(extracted).size > 1024) {
          coverPath = extracted;
          gotFile = true;
          break;
        }
      } catch {
        // try next seek
      }
    }
  }

  if (!gotFile) return '';

  // 检测尺寸并确保 >= 960x600（B 站官方硬校验下限）
  try {
    const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', coverPath], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const w = Number((out.match(/pixelWidth:\s*(\d+)/) || [])[1] || 0);
    const h = Number((out.match(/pixelHeight:\s*(\d+)/) || [])[1] || 0);
    if (w > 0 && h > 0 && (w < 960 || h < 600)) {
      const normalized = path.join(tmpDir, 'bili_cover_1200x900.jpg');
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          coverPath,
          '-vf',
          'scale=1200:900:force_original_aspect_ratio=decrease,pad=1200:900:(ow-iw)/2:(oh-ih)/2:black',
          '-q:v',
          '2',
          normalized,
        ],
        { timeout: 15_000 },
      );
      if (fs.existsSync(normalized) && fs.statSync(normalized).size > 1024) {
        coverPath = normalized;
      }
    }
  } catch {
    // non-fatal; proceed with downloaded/extracted cover
  }
  return coverPath;
}

/**
 * 在主文档和 iframe 中等待 `<input type="file">` 挂载完成（彻底消除 SPA 首屏异步渲染慢导致的偶发找不到控件报错）。
 */
async function waitForFileInputAcrossFrames(page, preferAccept = '', { timeoutMs = 20_000, onRetry } = {}) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  while (Date.now() < deadline) {
    const found = await findFileInputAcrossFrames(page, preferAccept);
    if (found) return found;
    attempt += 1;
    if (onRetry && attempt % 3 === 0) {
      await onRetry().catch(() => {});
    }
    await sleep(800);
  }
  return findFileInputAcrossFrames(page, preferAccept);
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
 * 执行抖音 / 小红书 / B 站自动上传与发布任务（支持视频 + 小红书多图图文）：
 * - 全平台统一单一持久化设备指纹 Profile（杜绝会话自毁）；
 * - 服务端真鉴权 + 断点续传式就地扫码续期（登录过期不再炸任务，扫码后自动无缝继续上传发布！）。
 */
export async function runSocialPublishJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);

  return withSocialProfileLock(platform, accountKey, async () => {
    const saved = loadSocialSession(platform, accountKey);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `luckygua_${platform}_${job.id}_`));
    const context = await createSocialContext(browser, saved, {
      platform,
      accountKey,
      persistent: true,
    });
    const page = context.pages()[0] || (await context.newPage());

  let stage = 'init';
  let authRecovered = false;

  /** 若任意节点检测到服务端登录失效，原地走异步扫码续期并自动返回发布页继续执行 */
  const ensureLoggedInAndReadyOnPublishPage = async () => {
    stage = 'auth_check';
    const chk = await checkPlatformLoggedIn(platform, page, context);
    if (chk.loggedIn) return chk;

    await helpers.pushAccountSync({
      platform,
      account_key: accountKey,
      session_alive: false,
      last_error: chk.reason || `${meta.label}登录态已失效，等待扫码续期`,
    });

    stage = 'in_flight_auth_recovery';
    await waitForPlatformQrLogin(platform, page, context, accountKey, helpers, {
      purpose: 'publish_renew',
      navigateToLoginIfNeeded: true,
    });
    authRecovered = true;

    stage = 'return_to_publish_page';
    await helpers.reportProgress({
      status: 'running',
      step_text: `✅ ${meta.label}续期完成，正在重新打开发布台继续上传…`,
    });
    await page.goto(meta.publishUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    await sleep(3500);

    const recheck = await checkPlatformLoggedIn(platform, page, context);
    if (!recheck.loggedIn) {
      throw new Error(`${meta.label}扫码续期后仍未通过服务端鉴权：${recheck.reason || '请重试'}`);
    }
    return recheck;
  };

  /** 等待上传控件，并在未找到时自动复查服务端登录态（拦截 SPA 延迟跳登录导致的假「找不到控件」） */
  const waitUploadInputOrRecover = async (preferAccept, opts = {}) => {
    stage = 'locate_upload_input';
    let found = await waitForFileInputAcrossFrames(page, preferAccept, opts);
    if (found) return found;

    const lateAuth = await checkPlatformLoggedIn(platform, page, context);
    if (!lateAuth.loggedIn && !authRecovered) {
      await ensureLoggedInAndReadyOnPublishPage();
      if (opts.onRetry) await opts.onRetry().catch(() => {});
      found = await waitForFileInputAcrossFrames(page, preferAccept, opts);
      if (found) return found;
    }

    throw new Error(
      `未在${meta.label}发布页找到上传控件（url=${page.url()} · 鉴权=${lateAuth.loggedIn ? '已登录' : lateAuth.reason || '未登录'}）`,
    );
  };

  try {
    const mediaType = job.media_type === 'images' ? 'images' : 'video';
    const localFiles = [];

    if (mediaType === 'images') {
      const urls = Array.isArray(job.image_urls) ? job.image_urls.filter(Boolean) : [];
      if (!urls.length) throw new Error('图文任务缺少 image_urls');
      stage = 'download_images';
      await helpers.reportProgress({
        status: 'running',
        step_text: `正在从 CDN 下载 ${urls.length} 张高清精排图…`,
        result_screenshot_data_url: '',
        qr_image_data_url: '',
        scan_hint: '',
        error_message: '',
      });
      for (let i = 0; i < urls.length; i += 1) {
        const ext = urls[i].toLowerCase().includes('.png') ? 'png' : 'jpg';
        const f = await downloadMediaToTemp(urls[i], tmpDir, `img_${String(i + 1).padStart(2, '0')}.${ext}`);
        localFiles.push(f);
      }
    } else {
      if (!job.video_url) throw new Error('视频任务缺少 video_url');
      stage = 'download_video';
      await helpers.reportProgress({
        status: 'running',
        step_text: `正在从 CDN 下载 1080p 成片准备上传至${meta.label}…`,
        result_screenshot_data_url: '',
        qr_image_data_url: '',
        scan_hint: '',
        error_message: '',
      });
      const videoFile = await downloadMediaToTemp(job.video_url, tmpDir, 'video_1080p.mp4');
      localFiles.push(videoFile);
    }

    stage = 'open_publish_page';
    await helpers.reportProgress({
      status: 'running',
      step_text: `正在打开${meta.label}创作者发布台并核验真实登录态…`,
    });
    await page.goto(meta.publishUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
    await sleep(3500);

    await ensureLoggedInAndReadyOnPublishPage();

    const titleText = sanitizePlatformTitle(platform, job.short_title || job.description);
    const { body: fullBody, tags: cleanTags } = formatPlatformCaption(platform, job.description, job.tags);
    const isDraft = job.publish_mode === 'draft';
    let verifiedFeedId = '';
    let verifiedBiliAid = 0;
    let verifiedXhsXsecToken = '';
    let verifiedXhsXsecSource = '';

    // ── 平台 1：抖音创作者平台（多信号上传门禁 + 原生 #话题 + 自动切原设备扫码 + API/URL 双重验真）───
    if (platform === 'douyin') {
      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });

      stage = 'upload_video';
      await helpers.reportProgress({ status: 'running', step_text: '正在向抖音上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      // 1) 多信号等待抖音跳转编辑页并完成上传（剥离页底常驻静态提示语，杜绝 3 分钟假超时）
      stage = 'upload_wait';
      const editorDeadline = Date.now() + 180_000;
      let editorReady = false;
      let lastWaitReason = '等待抖音视频上传转码';
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const domState = await page
          .evaluate(() => {
            const bodyText = document.body?.innerText || '';
            const titleEl = document.querySelector('input[placeholder*="填写作品标题"], input[placeholder*="标题"]');
            const descEl = document.querySelector('.zone-container, [contenteditable="true"]');
            const vis = (el) => {
              if (!el) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            };
            const videoEl = document.querySelector('video');
            const videoLoaded = Boolean(
              videoEl &&
                ((videoEl.readyState || 0) >= 1 ||
                  Number(videoEl.duration || 0) > 0 ||
                  /^(https?:|blob:)/i.test(videoEl.currentSrc || videoEl.src || '')),
            );
            const pubBtn = [...document.querySelectorAll('button')].find(
              (b) => (b.textContent || '').trim() === '发布' && vis(b),
            );
            const pubEnabled = Boolean(
              pubBtn &&
                !pubBtn.disabled &&
                pubBtn.getAttribute('aria-disabled') !== 'true' &&
                !/disabled/i.test(String(pubBtn.className || '')),
            );
            return {
              bodyText,
              hasTitle: vis(titleEl),
              hasDesc: vis(descEl),
              hasReupload: /重新上传|更换视频/.test(bodyText),
              videoLoaded,
              pubEnabled,
            };
          })
          .catch(() => ({ bodyText: '', hasTitle: false, hasDesc: false, hasReupload: false, videoLoaded: false, pubEnabled: false }));

        const evalRes = evaluateDouyinEditorReadiness(domState);
        if (evalRes.failed) {
          throw new Error(`抖音视频上传校验未通过：${evalRes.reason}`);
        }
        if (evalRes.ready) {
          editorReady = true;
          break;
        }
        if (evalRes.reason) lastWaitReason = evalRes.reason;
        await sleep(1800);
      }
      if (!editorReady) throw new Error(`等待抖音视频上传转码超时（3 分钟 · 最后状态：${lastWaitReason}）`);

      // 2) 自动关闭抖音「视频预览功能 — 我知道了」等新手引导气泡，避免遮挡交互
      for (let i = 0; i < 3; i += 1) {
        const dismissed = await clickFirstVisible(page, [
          'button:has-text("我知道了")',
          { text: '我知道了', exact: true },
          'button:has-text("跳过")',
        ]);
        if (!dismissed) break;
        await sleep(350);
      }

      // 3) 填写标题 + 简介 + 原生 #话题 标签，并回读验真（绝不静默发空文案）
      stage = 'fill_form';
      await helpers.reportProgress({ status: 'running', step_text: '视频上传完成，正在自动填写抖音标题与原生话题标签…' });
      const titleInput = page.locator('input[placeholder*="填写作品标题"], input[placeholder*="标题"]').first();
      if (!(await titleInput.isVisible().catch(() => false))) {
        throw new Error('抖音发布页未找到标题输入框');
      }
      await titleInput.click();
      await titleInput.fill(titleText);
      let actualTitle = await titleInput.inputValue().catch(() => '');
      if (!actualTitle.trim()) {
        await titleInput.click();
        await page.keyboard.press('Meta+A').catch(() => {});
        await page.keyboard.insertText(titleText);
        actualTitle = await titleInput.inputValue().catch(() => '');
      }
      if (!actualTitle.trim()) {
        throw new Error('抖音作品标题写入失败（回读为空）');
      }

      const { body: dyBody, nativeTags: dyTags } = splitDouyinCaptionAndTags(job.description, cleanTags, 5);
      const descEditor = page.locator('.zone-container, [contenteditable="true"]').first();
      if (await descEditor.isVisible().catch(() => false)) {
        await descEditor.click();
        await sleep(200);
        if (dyBody) {
          await page.keyboard.insertText(dyBody);
        }
        if (dyTags.length > 0) {
          if (dyBody) await page.keyboard.press('Enter');
          for (const tag of dyTags) {
            await page.keyboard.insertText(`#${tag}`);
            await sleep(400);
            await page.keyboard.press('Space');
            await sleep(220);
          }
        }
        // 关闭可能展开的话题联想浮层，避免挡住底部主按钮
        await page.keyboard.press('Escape').catch(() => {});
        await page.getByText('基础信息', { exact: true }).first().click().catch(() => {});
        await sleep(400);
        const actualDesc = await descEditor.evaluate((el) => (el.innerText || '').trim()).catch(() => '');
        if ((dyBody || dyTags.length > 0) && !actualDesc) {
          throw new Error('抖音作品简介/话题写入失败（回读为空）');
        }
      }

      // 4) 轻等视频首帧解码（最多 5 秒，确保默认封面帧就绪）
      const previewDeadline = Date.now() + 5000;
      while (Date.now() < previewDeadline) {
        const readyState = await page.evaluate(() => document.querySelector('video')?.readyState || 0).catch(() => 0);
        if (readyState >= 2) break;
        await sleep(500);
      }

      // 5) 监听抖音真实发布/存草稿接口回执 + 作品管理列表实证核验（彻底杜绝假阳性「已发表」）
      let dyApiOk = false;
      let dyApiError = '';
      let dyApiFeedId = '';
      let capturedWorkListItems = [];
      const dyPublishStartedAt = Date.now();
      const onDyResp = async (res) => {
        const u = res.url();
        if (u.includes('/janus/douyin/creator/pc/work_list') && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.aweme_list || j?.items || [];
            if (arr.length >= capturedWorkListItems.length) {
              capturedWorkListItems = arr;
            }
          } catch {}
          return;
        }
        if (res.request().method() !== 'POST') return;
        if (!/\/(?:web\/api\/media\/aweme\/create|aweme\/v1\/web\/create|creator.*\/(?:item\/create|publish|draft\/save))/i.test(u)) {
          return;
        }
        try {
          const j = await res.json();
          const code = j?.status_code ?? j?.code;
          if (code === 0 || j?.success === true) {
            dyApiOk = true;
            const fid = String(j?.aweme?.aweme_id || j?.aweme_id || j?.item_id || j?.data?.item_id || '').trim();
            if (fid) dyApiFeedId = fid;
          } else if (j?.status_msg || j?.message || j?.msg) {
            const msg = String(j.status_msg || j.message || j.msg);
            // 若接口返回需安全验证（弹窗已接管），交由 waitIfSecurityPrompt 处理，不提前报错
            if (!/验证|风控|verify|captcha/i.test(msg)) {
              dyApiError = msg;
            }
          }
        } catch {
          // ignore non-json response
        }
      };
      page.on('response', onDyResp);

      try {
        // 精准定位底部主「发布」或「暂存离开」按钮（绝不误点左侧导航栏「作品发布」）
        const exactPublishBtn = page.getByRole('button', { name: '发布', exact: true }).first();
        const actionBtn = isDraft
          ? page.locator('button:has-text("暂存离开"), button:has-text("存草稿")').first()
          : (await exactPublishBtn.isVisible().catch(() => false))
            ? exactPublishBtn
            : page.locator('button:has-text("发布")').filter({ hasNotText: '作品发布' }).last();
        if (!(await actionBtn.isVisible().catch(() => false))) {
          throw new Error(`未找到抖音「${isDraft ? '暂存离开/存草稿' : '发布'}」按钮`);
        }
        await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        stage = 'submit_click';
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存抖音草稿并核验回执…' : '正在提交抖音作品发布并核验结果…',
        });
        await actionBtn.click();
        await sleep(1800);

        // 若弹出二次确认弹窗，安全确认
        if (isDraft) {
          await clickFirstVisible(page, [
            '.semi-modal button:has-text("确定")',
            '.semi-modal button:has-text("保存")',
            'button:has-text("确认离开")',
            'button:has-text("保存草稿")',
          ]);
        } else {
          await clickFirstVisible(page, [
            '.semi-modal button:has-text("继续发布")',
            '.semi-modal button:has-text("确认发布")',
            'button:has-text("仍要发布")',
          ]);
        }

        // 若触发抖音安全验证（含短信验证弹窗），自动切「使用原设备扫码」推送高清二维码，超时必 Fail-Closed
        stage = 'security_verify';
        await waitIfSecurityPrompt(platform, page, helpers);

        // 6) 严格发布/存草稿后验真（最多 25 秒）：只认 API 成功回执、真实进入 /content/manage 或显式成功 Toast
        stage = 'submit_verify';
        const submitDeadline = Date.now() + 25_000;
        let confirmed = false;
        while (Date.now() < submitDeadline) {
          const postState = await page
            .evaluate(() => ({
              url: location.href,
              bodyText: document.body?.innerText || '',
            }))
            .catch(() => ({ url: page.url(), bodyText: '' }));
          const check = evaluateDouyinPostSubmit(
            { ...postState, apiOk: dyApiOk, apiError: dyApiError },
            { isDraft },
          );
          if (check.needsSecurity) {
            await waitIfSecurityPrompt(platform, page, helpers);
            continue;
          }
          if (check.failed) {
            throw new Error(`抖音发布页校验拦阻：${check.error}`);
          }
          if (check.done) {
            confirmed = true;
            break;
          }
          await sleep(1500);
        }
        if (!confirmed) {
          throw new Error(
            `已点击抖音「${isDraft ? '暂存离开' : '发布'}」，但 25 秒内未检测到页面跳转或成功回执（可能触发风控、弹窗拦截或必填项校验），请查看现场截图`,
          );
        }

        // 7) 终极实证门禁（正式发布必查作品库）：在 /content/manage 真实拉取 work_list 确认刚发视频已入库，并立刻同步回大盘！
        if (!isDraft) {
          stage = 'verify_douyin_work_list';
          await helpers.reportProgress({
            status: 'running',
            step_text: '正在抖音「作品管理」列表实证核验该视频已成功入库…',
          });
          let matchedWork = findMatchingDouyinWork(capturedWorkListItems, {
            titleText,
            bodyText: dyBody,
            startedAtMs: dyPublishStartedAt,
          });
          for (let attempt = 0; attempt < 2 && !matchedWork; attempt += 1) {
            capturedWorkListItems = [];
            await page
              .goto(SOCIAL_PLATFORMS.douyin.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
              .catch(() => {});
            await sleep(attempt === 0 ? 4000 : 4500);
            matchedWork = findMatchingDouyinWork(capturedWorkListItems, {
              titleText,
              bodyText: dyBody,
              startedAtMs: dyPublishStartedAt,
            });
          }
          if (matchedWork?.feed_id) {
            verifiedFeedId = matchedWork.feed_id;
          } else if (dyApiFeedId) {
            verifiedFeedId = dyApiFeedId;
          } else {
            throw new Error(
              '抖音「作品管理」列表中未查到刚刚提交的视频（疑似发布被风控静默拦截或登录态失效），已拒绝误标为「已发表」，请重试',
            );
          }

          // 立即同步最新抖音作品列表到经分，消除「数据待回流」等待期
          if (capturedWorkListItems.length > 0 && typeof helpers.pushAccountSync === 'function') {
            const freshPosts = capturedWorkListItems.slice(0, 20).map((it) => {
              const st = it.statistics || {};
              const desc = String(it.desc || '').trim();
              const t = String(it.item_title || '').trim() || desc.split(/\r?\n/)[0].slice(0, 48);
              const statusObj = it.status || {};
              const statusLabel =
                statusObj.in_reviewing || (statusObj.reviewed === false && statusObj.self_see === true)
                  ? '审核中'
                  : statusObj.is_prohibited
                    ? '未通过'
                    : statusObj.is_private
                      ? '仅自己可见'
                      : '已发布';
              const ct = Number(it.create_time || 0);
              return {
                feed_id: String(it.aweme_id || it.item_id || ''),
                title: t,
                description: desc,
                create_time: ct > 1e12 ? ct : ct * 1000,
                status_label: statusLabel,
                play_count: Number(st.play_count || 0),
                like_count: Number(st.digg_count || 0),
                comment_count: Number(st.comment_count || 0),
                forward_count: Number(st.share_count || st.forward_count || 0),
                fav_count: Number(st.collect_count || 0),
                cover_url: String(it.video?.cover?.url_list?.[0] || ''),
              };
            });
            await helpers
              .pushAccountSync({
                platform: 'douyin',
                account_key: accountKey,
                nickname: saved.nickname || '抖音创作者',
                session_alive: true,
                recent_posts: freshPosts,
                sync_is_complete: false,
              })
              .catch(() => {});
          }
        }
      } finally {
        page.off('response', onDyResp);
      }
    }

    // ── 平台 1.5：快手创作者服务平台（cp.kuaishou.com · 1080p 视频上传 + 清引导遮罩 + DIV主发布键 + 作品库双验真）───
    if (platform === 'kuaishou') {
      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
      stage = 'upload_video';
      await helpers.reportProgress({ status: 'running', step_text: '正在向快手创作者平台上传 1080p 视频…' });

      let ksUploadFinishApiOk = false;
      let ksFragmentsDone = 0;
      let ksApiOk = false;
      let ksApiError = '';
      let ksPhotoId = '';
      let ksManageWorks = [];
      const ksPublishStartedAt = Date.now();
      const onKsResp = async (res) => {
        const u = res.url();
        if (/\/rest\/cp\/works\/.*\/photo\/list/i.test(u) && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.data?.list || j?.data?.works || j?.list || [];
            if (Array.isArray(arr) && arr.length >= ksManageWorks.length) {
              ksManageWorks = arr;
            }
          } catch {}
          return;
        }
        if (res.request().method() !== 'POST') return;
        if (res.status() === 200 && /\/api\/upload\/fragment/i.test(u)) {
          ksFragmentsDone += 1;
          return;
        }
        if (
          res.status() === 200 &&
          /\/api\/upload\/complete|\/rest\/cp\/works\/.*\/upload\/(?:isolation\/)?finish/i.test(u)
        ) {
          ksUploadFinishApiOk = true;
          return;
        }
        if (!/\/rest\/cp\/works\/.*(?:submit|publish|create|draft|save)/i.test(u)) return;
        if (/\/(?:cover\/edit\/recommend|upload\/|tips\/|config|publish\/time)/i.test(u)) return;
        try {
          const j = await res.json();
          const rc = Number(j?.result ?? j?.code ?? -1);
          if (rc === 1 || rc === 0 || j?.success === true) {
            ksApiOk = true;
            const pid = extractKuaishouPhotoIdFromPayload(j);
            if (pid) ksPhotoId = pid;
          } else {
            const msg = String(j?.message || j?.error_msg || j?.msg || `result=${rc}`);
            if (!/验证|风控|captcha/i.test(msg)) ksApiError = msg;
          }
        } catch {}
      };
      page.on('response', onKsResp);

      try {
        const ksCaption = [titleText, fullBody].filter(Boolean).join('\n').trim().slice(0, 500);
        let ksFormFilled = false;
        for (let ksAttempt = 0; ksAttempt < 2 && !ksFormFilled; ksAttempt += 1) {
          let activeInput = found.input;
          if (ksAttempt > 0) {
            stage = 'recover_blank_page';
            await helpers
              .reportProgress({
                status: 'running',
                step_text: '快手发布页出现白屏或表单异常卸载，正在自动刷新发布页并重新上传恢复…',
              })
              .catch(() => {});
            ksUploadFinishApiOk = false;
            ksFragmentsDone = 0;
            await page
              .goto(SOCIAL_PLATFORMS.kuaishou.publishUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
              .catch(() => {});
            await sleep(1800);
            const refound = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
            activeInput = refound.input;
          }

          // 预注入纯 CSS 引导屏蔽层（不破坏 React DOM 树），防止上传期/填表期弹窗遮挡
          await dismissKuaishouOverlays(page);
          stage = 'upload_video';
          await activeInput.setInputFiles(localFiles[0]);

          // 1) 严格等待视频真实上传完成（<video> 预览就绪或 finish API 200，且页面不再显示「上传中」），
          //    同步巡检「快手APP，扫码验证」等上传期风控弹窗（根治 Job #141 在 0% 被弹窗卡死 4 分钟超时）并实时汇报耗时与分片进度
          stage = 'upload_wait';
          let uploadStartedAt = Date.now();
          let editorDeadline = uploadStartedAt + 240_000;
          let ksEditorReady = false;
          let lastProgressReported = '';
          let lastProgressAt = 0;
          let postVerifyAt = 0;
          let reuploadAfterVerifyDone = false;
          let blankCrashCount = 0;
          while (Date.now() < editorDeadline) {
            if (await helpers.isCancelled()) throw new Error('任务已取消');

            // 关键防线：快手会在上传 0% 瞬间弹出「快手APP，扫码验证」并锁死上传，必须立刻截码推给 GameOS 扫码放行！
            const uploadSec = await detectSecurityAcrossFrames(page);
            if (uploadSec.matched) {
              const passed = await waitIfSecurityPrompt(platform, page, helpers, {
                resumeStepText: '快手扫码验证已通过，正在继续直连上传 1080p 视频…',
              });
              if (passed) {
                postVerifyAt = Date.now();
                uploadStartedAt = postVerifyAt;
                editorDeadline = postVerifyAt + 240_000;
                lastProgressReported = '';
                lastProgressAt = 0;
              }
              continue;
            }

            const domState = await page
              .evaluate(() => {
                const txt = document.body?.innerText || '';
                const descEl = document.querySelector(
                  '#work-description-edit, [contenteditable="true"], textarea[placeholder*="描述"], textarea[placeholder*="作品"]',
                );
                const vis = (el) => {
                  if (!el) return false;
                  const r = el.getBoundingClientRect();
                  return r.width > 20 && r.height > 15;
                };
                const video = document.querySelector('video');
                const videoReady = Boolean(
                  video && (video.readyState >= 2 || (video.currentSrc && video.duration > 0)),
                );
                const hasUploadInput = Boolean(document.querySelector('input[type="file"]'));
                const pctMatch = txt.match(/(\d{1,3}%)\s*\n?\s*video_[^\n]*\s*\n?\s*上传中/);
                return {
                  url: location.href,
                  hasDesc: vis(descEl),
                  hasUploadInput,
                  videoReady,
                  bodyText: txt,
                  uploadPct: pctMatch ? pctMatch[1] : '',
                };
              })
              .catch(() => ({
                url: page.url(),
                hasDesc: false,
                hasUploadInput: false,
                videoReady: false,
                bodyText: '',
                uploadPct: '',
              }));

            if (detectKuaishouBlankContentCrash(domState)) {
              blankCrashCount += 1;
              if (blankCrashCount >= 3) break; // 连续 4.5s 确认白屏，立刻跳出进入自愈刷新重试
            } else {
              blankCrashCount = 0;
            }

            const check = evaluateKuaishouEditorReadiness({
              ...domState,
              uploadFinishApiOk: ksUploadFinishApiOk,
            });
            if (check.failed) throw new Error(`快手视频上传失败：${check.reason}`);
            if (check.ready) {
              ksEditorReady = true;
              break;
            }

            // 若扫码验证放行后，原 0% 上传任务被快手前端挂起超过 18 秒无分片推进，自动触发一次重新选文件恢复上传
            if (
              postVerifyAt > 0 &&
              !reuploadAfterVerifyDone &&
              ksFragmentsDone === 0 &&
              (!domState.uploadPct || domState.uploadPct === '0%') &&
              Date.now() - postVerifyAt >= 18_000
            ) {
              reuploadAfterVerifyDone = true;
              await helpers
                .reportProgress({
                  status: 'running',
                  step_text: '快手扫码验证已放行，正在重新触发 1080p 视频直连上传…',
                })
                .catch(() => {});
              try {
                const retryInput = page.locator('input[type="file"]').first();
                if ((await retryInput.count()) > 0) {
                  await retryInput.setInputFiles(localFiles[0]);
                }
              } catch {}
              uploadStartedAt = Date.now();
              editorDeadline = uploadStartedAt + 240_000;
              lastProgressReported = '';
              lastProgressAt = 0;
              await sleep(1500);
              continue;
            }

            const elapsedSec = Math.max(1, Math.round((Date.now() - uploadStartedAt) / 1000));
            const progHint = domState.uploadPct
              ? `正在向快手创作者平台直连上传 1080p 视频（${domState.uploadPct}${ksFragmentsDone > 0 ? ` · 已完成 ${ksFragmentsDone} 分片` : ''} · 已耗时 ${elapsedSec}s）…`
              : ksFragmentsDone > 0
                ? `正在向快手创作者平台直连上传 1080p 视频（已完成 ${ksFragmentsDone} 分片，等待转码就绪 · 已耗时 ${elapsedSec}s）…`
                : '';
            if (progHint && (progHint !== lastProgressReported || Date.now() - lastProgressAt >= 10_000)) {
              lastProgressReported = progHint;
              lastProgressAt = Date.now();
              await helpers.reportProgress({ status: 'running', step_text: progHint }).catch(() => {});
            }
            await sleep(1500);
          }

          if (!ksEditorReady) {
            if (blankCrashCount >= 3 && ksAttempt === 0) continue;
            throw new Error(
              blankCrashCount >= 3
                ? '快手发布页多次发生白屏崩溃，已中止上传，请稍后重试'
                : '等待快手视频上传转码超时（4 分钟）',
            );
          }

          // 额外缓冲 1.5 秒让封面帧推荐接口就绪，并确保纯 CSS 遮罩屏蔽生效（绝不 remove React 节点）
          await sleep(1500);
          await dismissKuaishouOverlays(page);

          stage = 'fill_form';
          await helpers.reportProgress({
            status: 'running',
            step_text: '视频上传完成，正在自动填写快手作品文案与话题…',
          });
          const ksEditor = page
            .locator('#work-description-edit, [contenteditable="true"], textarea[placeholder*="描述"], textarea[placeholder*="作品"]')
            .first();
          const editorStillVisible = await ksEditor.isVisible().catch(() => false);
          if (!editorStillVisible) {
            if (ksAttempt === 0) continue;
            throw new Error('快手发布页未找到作品描述输入框 (#work-description-edit)');
          }
          await ksEditor.scrollIntoViewIfNeeded().catch(() => {});
          await dismissKuaishouOverlays(page);
          let clickedEditor = false;
          try {
            await ksEditor.click({ timeout: 6000 });
            clickedEditor = true;
          } catch {
            await dismissKuaishouOverlays(page);
            if (await ksEditor.isVisible().catch(() => false)) {
              await ksEditor.click({ force: true, timeout: 6000 });
              clickedEditor = true;
            }
          }
          if (!clickedEditor) {
            if (ksAttempt === 0) continue;
            throw new Error('快手作品描述输入框不可点击或页面已白屏，已中止本次发布');
          }
          await sleep(200);
          await page.keyboard.press('Meta+A').catch(() => {});
          await page.keyboard.press('Backspace').catch(() => {});
          await page.keyboard.insertText(ksCaption);
          await sleep(350);
          await page.keyboard.press('Escape').catch(() => {});
          const actualKsDesc = await ksEditor
            .evaluate((el) => (el.innerText || el.value || '').trim())
            .catch(() => '');
          if (ksCaption && !actualKsDesc) {
            if (ksAttempt === 0) continue;
            throw new Error('快手作品描述写入失败（回读为空）');
          }
          ksFormFilled = true;
        }

        // 2) 精准定位并把底部主「发布」DIV（实测为 `<div class="_button_3a3lq_1 _button-primary_3a3lq_60"><span>发布</span></div>`）滚入视口再点击！
        // 注意：快手内容区在独立滚动容器内，window.scrollTo 滚不动，必须直接对命中的按钮元素调 scrollIntoView({ block: 'center' }) 后再重测坐标点击！
        await dismissKuaishouOverlays(page);

        const pickedBtn = await page
          .evaluate((draftMode) => {
            const targetRe = draftMode
              ? /^(存草稿|保存草稿|暂存草稿|暂存离开)$/
              : /^(发布|立即发布)$/;
            const all = document.querySelectorAll(
              'button, [role="button"], div[class*="button"], div[class*="btn"]',
            );
            const candidates = [];
            for (const el of all) {
              const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
              if (!targetRe.test(t)) continue;
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              const r = el.getBoundingClientRect();
              if (r.width < 30 || r.height < 20) continue;
              // 仅排除外层多按钮容器（如含子 button/div[class*="button"]），绝不误排内部纯文本 <span>发布</span>！
              const hasNestedBtn = Boolean(
                el.querySelector('button, [role="button"], div[class*="button"], div[class*="btn"]'),
              );
              if (hasNestedBtn) continue;
              const cls = String(el.className || '');
              const disabled =
                Boolean(el.disabled) ||
                el.getAttribute('aria-disabled') === 'true' ||
                /\bdisabled\b|is-disabled/i.test(cls);
              if (disabled) continue;
              candidates.push({ el, text: t, cls, y: r.top });
            }
            if (!candidates.length) return null;
            candidates.sort((a, b) => {
              const aPri = /primary/i.test(a.cls) ? 1 : 0;
              const bPri = /primary/i.test(b.cls) ? 1 : 0;
              if (bPri !== aPri) return bPri - aPri;
              return b.y - a.y;
            });
            const best = candidates[0];
            best.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            const nr = best.el.getBoundingClientRect();
            return {
              text: best.text,
              cls: best.cls,
              x: nr.left,
              y: nr.top,
              width: nr.width,
              height: nr.height,
              cx: nr.left + nr.width / 2,
              cy: nr.top + nr.height / 2,
            };
          }, isDraft)
          .catch(() => null);

        if (!pickedBtn) {
          throw new Error(
            isDraft
              ? '快手网页端视频发布页不支持单独存草稿，请切换为「立即发布」模式'
              : '未找到快手底部可点击的「发布」按钮（已排除左侧导航「发布作品」）',
          );
        }
        await sleep(300);
        await dismissKuaishouOverlays(page);

        stage = 'submit_click';
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存快手草稿…' : '正在提交快手正式发布并核验回执…',
        });
        await page.mouse.click(pickedBtn.cx, pickedBtn.cy);
        await sleep(2500);

        await clickFirstVisible(page, [
          'div[role="dialog"] button:has-text("确认发布")',
          'div[role="dialog"] button:has-text("继续发布")',
          'div[role="dialog"] button:has-text("确定")',
        ]);

        stage = 'security_verify';
        await waitIfSecurityPrompt(platform, page, helpers);

        stage = 'submit_verify';
        const verifyDeadline = Date.now() + 25_000;
        let confirmed = ksApiOk;
        while (Date.now() < verifyDeadline && !confirmed) {
          const postState = await page
            .evaluate(() => ({
              url: location.href,
              bodyText: (document.body?.innerText || '').slice(0, 1600),
            }))
            .catch(() => ({ url: page.url(), bodyText: '' }));
          const check = evaluateKuaishouPostSubmit(
            { ...postState, apiOk: ksApiOk, apiError: ksApiError },
            { isDraft },
          );
          if (check.needsSecurity) {
            await waitIfSecurityPrompt(platform, page, helpers);
            continue;
          }
          if (check.failed) {
            throw new Error(`快手发布页校验拦阻：${check.error}`);
          }
          if (check.done) {
            confirmed = true;
            break;
          }
          await sleep(1200);
        }
        if (ksApiError) throw new Error(`快手发布接口返回拒绝：${ksApiError}`);
        if (!confirmed) {
          throw new Error('快手点击发布后 25 秒内未收到成功回执或跳转作品管理页，已拒绝误标成功，请检查截图');
        }
        if (ksPhotoId) verifiedFeedId = ksPhotoId;

        // 3) 正式发布后进入作品管理页核验并立即回流最新作品到 GameOS 大盘
        if (!isDraft) {
          stage = 'verify_kuaishou_work_list';
          await helpers.reportProgress({
            status: 'running',
            step_text: '正在快手「作品管理」列表核验该视频已入库并同步数据…',
          });
          // 若发布后 SPA 已自行跳至作品管理页但尚未截获最新 photo/list，则显式 reload 避免 goto 同 URL 空操作
          const alreadyOnManage = /cp\.kuaishou\.com\/article\/manage/i.test(page.url());
          if (alreadyOnManage && ksManageWorks.length === 0) {
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
          } else if (!alreadyOnManage) {
            await page
              .goto(SOCIAL_PLATFORMS.kuaishou.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
              .catch(() => {});
          }
          const verifyListDeadline = Date.now() + 8_500;
          let matchedKs = matchLatestKuaishouWork(ksManageWorks, {
            publishStartedAt: ksPublishStartedAt,
            titleText,
          });
          while (Date.now() < verifyListDeadline && (!verifiedFeedId && !matchedKs.feedId)) {
            await sleep(500);
            matchedKs = matchLatestKuaishouWork(ksManageWorks, {
              publishStartedAt: ksPublishStartedAt,
              titleText,
            });
          }
          if (!verifiedFeedId && matchedKs.feedId) {
            verifiedFeedId = matchedKs.feedId;
          }
          if (ksManageWorks.length > 0) {
            if (typeof helpers.pushAccountSync === 'function') {
              const freshPosts = ksManageWorks.slice(0, 20).map((it) => {
                const ct = Number(it.uploadTime || it.createTime || it.publishTime || it.timestamp || 0);
                const caption = String(it.caption || it.title || it.workTitle || '').trim();
                return {
                  feed_id: String(it.photoId || it.workId || it.id || ''),
                  title: caption.split(/\r?\n/)[0].slice(0, 60),
                  description: caption,
                  create_time: ct > 0 ? (ct > 1e12 ? ct : ct * 1000) : 0,
                  status_label: String(it.statusDesc || it.statusText || (it.isDraft ? '草稿' : '已发布')),
                  play_count: Number(it.playCount || it.viewCount || it.stat?.playCount || 0),
                  like_count: Number(it.likeCount || it.stat?.likeCount || 0),
                  comment_count: Number(it.commentCount || it.stat?.commentCount || 0),
                  forward_count: Number(it.shareCount || it.forwardCount || 0),
                  fav_count: Number(it.collectCount || 0),
                  cover_url: String(it.coverUrl || it.cover || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'kuaishou',
                  account_key: accountKey,
                  nickname: saved.nickname || '快手创作者',
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          }
        }
      } finally {
        page.off('response', onKsResp);
      }
    }

    // ── 平台 2：小红书创作服务平台（支持视频 + 4 图精排图文 + 闭影 <xhs-publish-btn>）───
    if (platform === 'xiaohongshu') {
      const switchXhsTab = async () => {
        if (mediaType === 'images') {
          const switchedImg = await clickInViewportExactText(page, '上传图文');
          if (switchedImg) await sleep(1200);
        } else {
          await clickInViewportExactText(page, '上传视频');
          await sleep(800);
        }
      };
      await switchXhsTab();
      const found = await waitUploadInputOrRecover(mediaType === 'images' ? 'image' : 'video', {
        timeoutMs: 20_000,
        onRetry: switchXhsTab,
      });

      stage = 'upload_video';
      await helpers.reportProgress({
        status: 'running',
        step_text: mediaType === 'images' ? `正在向小红书上传 ${localFiles.length} 张高清精排图…` : '正在向小红书上传 1080p 视频…',
      });
      await found.input.setInputFiles(mediaType === 'images' ? localFiles : localFiles[0]);

      // 等待小红书完成素材上传并真正转码就绪：
      // 注意！视频上传时标题框和 submit-disabled="false" 会提前出现，必须同时等到「上传成功 / 重新上传 / 替换视频 / 封面编辑」出现才算真正传完！
      stage = 'upload_wait';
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

      stage = 'fill_form';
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

      // 监听小红书真实发帖接口 POST /web_api/sns/v2/note，做 100% 闭环验真并抓取真实 note_id（绝不报假成功）
      let noteSubmitOk = false;
      let noteSubmitMsg = '';
      let xhsApiNoteId = '';
      const xhsPublishStartedAt = Date.now();
      const onXhsResp = async (res) => {
        if (res.url().includes('/web_api/sns/v2/note') && res.request().method() === 'POST') {
          try {
            const j = await res.json();
            if (j?.success === true || j?.code === 0) {
              noteSubmitOk = true;
              const nid = String(j?.data?.id || j?.data?.note_id || j?.data?.noteId || '').trim();
              if (nid) xhsApiNoteId = nid;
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

        stage = 'submit_click';
        const clicked = await clickXhsPublishBar();
        if (!clicked) throw new Error(`未找到小红书「${isDraft ? '暂存离开' : '发布'}」按钮`);

        stage = 'submit_verify';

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

          // 发布确认后立刻回查「笔记管理」抓回真实 note_id + xsec_token（带 token 才能打开真实详情页自动发首评！）
          stage = 'verify_xhs_note';
          if (xhsApiNoteId) verifiedFeedId = xhsApiNoteId;
          try {
            await sleep(2200);
            const xhsNotes = await fetchXhsPostedNotesViaManager(page, { waitMs: 4200 });
            const matchedNote = findMatchingXhsNote(xhsNotes, {
              noteId: xhsApiNoteId,
              titleText,
              startedAtMs: xhsPublishStartedAt,
            });
            if (matchedNote?.id) {
              verifiedFeedId = String(matchedNote.id);
              verifiedXhsXsecToken = String(matchedNote.xsec_token || '');
              verifiedXhsXsecSource = String(matchedNote.xsec_source || 'pc_creatormng');
            }
            if (xhsNotes.length > 0 && typeof helpers.pushAccountSync === 'function') {
              const freshPosts = xhsNotes.slice(0, 20).map((n) => {
                const vt = Number(n.visible_time || 0);
                const parsedTime =
                  vt > 0 ? (vt > 1e12 ? vt : vt * 1000) : Date.parse(String(n.time || '').replace(' ', 'T')) || 0;
                const resolved = resolveXhsPostStatus(n);
                return {
                  feed_id: String(n.id || ''),
                  title: String(n.display_title || '').trim(),
                  description: resolved.punishSummary,
                  create_time: Number.isFinite(parsedTime) ? parsedTime : 0,
                  status_label: resolved.statusLabel,
                  play_count: Number(n.view_count || 0),
                  like_count: Number(n.likes || 0),
                  comment_count: Number(n.comments_count || 0),
                  forward_count: Number(n.shared_count || 0),
                  fav_count: Number(n.collected_count || 0),
                  cover_url: String(n.images_list?.[0]?.url || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'xiaohongshu',
                  account_key: accountKey,
                  nickname: saved?.nickname || '小红书创作号',
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          } catch {
            // non-fatal; publish already confirmed
          }
        } else {
          await sleep(3000);
        }
      } finally {
        page.off('response', onXhsResp);
      }
    }

    // ── 平台 3：B 站创作中心（双比例封面上传 + 必填创作声明 + 全量接口/Toast 闭环验真）──────
    if (platform === 'bilibili') {
      // 预先屏蔽 B 站「信息填完后，就可投稿！」引导气泡并清理陈旧本地未提交提醒，防止遮挡交互
      await page
        .evaluate(() => {
          try {
            localStorage.setItem('bili_videoup_submit_auto_tips', '1');
          } catch {
            // ignore
          }
        })
        .catch(() => {});
      await clickFirstVisible(page, [
        '.entrance-tip :text("不用了")',
        'button:has-text("不用了")',
        'span:has-text("不用了")',
      ]).catch(() => {});

      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
      const targetFrame = found.frame;

      stage = 'upload_video';
      await helpers.reportProgress({ status: 'running', step_text: '正在向 B 站创作中心上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      stage = 'upload_wait';
      const editorDeadline = Date.now() + 210_000;
      let ready = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        // 若 preupload 阶段触发 B 站 601 短信风控验证，立即交由老板放行而非死等超时
        const midSec = await detectSecurityAcrossFrames(page);
        if (midSec.matched) {
          stage = 'security_verify';
          await waitIfSecurityPrompt(platform, page, helpers);
          stage = 'upload_wait';
          continue;
        }
        const hasTitle = await targetFrame.locator('input[placeholder*="标题"]').first().isVisible().catch(() => false);
        const doneUpload = await targetFrame
          .evaluate(() => /上传完成|更换视频|100%/.test(document.body?.innerText || ''))
          .catch(() => false);
        if (hasTitle && doneUpload) {
          ready = true;
          break;
        }
        await sleep(2500);
      }
      if (!ready) throw new Error('等待 B 站视频上传完成超时');
      await sleep(2000);

      // 1) 封面必填门禁：若系统未自动生成主封面（.cover-empty / 添加封面），自动打开双比例封面编辑器上传 4:3 + 16:9 封面
      stage = 'fill_cover';
      const needsCover = await targetFrame
        .evaluate(() => Boolean(document.querySelector('.cover-empty')))
        .catch(() => false);
      if (needsCover) {
        await helpers.reportProgress({
          status: 'running',
          step_text: '正在为 B 站稿件上传 4:3 与 16:9 双比例高清封面…',
        });
        const coverFile = await prepareBilibiliCoverFile(job.cover_url, localFiles[0], tmpDir);
        if (!coverFile) {
          throw new Error('B 站主封面为空且无法获取/提取封面图，已中止提交');
        }
        const addCoverBtn = targetFrame.locator('.cover-empty-pill, .cover-empty, span:has-text("添加封面")').first();
        await addCoverBtn.scrollIntoViewIfNeeded().catch(() => {});
        await addCoverBtn.click({ timeout: 8000 });
        await sleep(1200);

        const imgInput43 = targetFrame
          .locator('.cover-editor input[type="file"][accept*="image"], input[type="file"][accept*="image"]')
          .first();
        if ((await imgInput43.count().catch(() => 0)) === 0) {
          throw new Error('已打开 B 站封面制作弹窗，但未找到图片上传控件');
        }
        await imgInput43.setInputFiles(coverFile);
        await sleep(2000);

        // 切到「个人空间封面（16:9）」确认双比例均已装载（B 站 handleSubmit 强校验 4:3 与 16:9 两个编辑器均非空）
        const tab169 = targetFrame
          .locator('.cover-editor :text("个人空间封面（16:9）"), .cover-editor :text("16:9")')
          .first();
        if (await tab169.isVisible().catch(() => false)) {
          await tab169.click().catch(() => {});
          await sleep(1000);
          const imgInputs169 = targetFrame.locator('.cover-editor input[type="file"][accept*="image"]');
          const cnt169 = await imgInputs169.count().catch(() => 0);
          if (cnt169 > 0) {
            await imgInputs169.last().setInputFiles(coverFile).catch(() => {});
            await sleep(2000);
          }
        }

        const coverDoneBtn = targetFrame.locator('.cover-editor .button.submit').first();
        if (!(await coverDoneBtn.isVisible().catch(() => false))) {
          throw new Error('未找到 B 站封面制作弹窗的「完成」按钮');
        }
        await coverDoneBtn.click({ timeout: 8000 });
        await sleep(1500);

        // 若弹出「检测到 16:9 封面未修改」确认弹窗，点击「确认同步」后再点一次「完成」
        const syncConfirmBtn = page
          .locator('button:has-text("确认同步"), .bcc-button:has-text("确认同步")')
          .first();
        if (await syncConfirmBtn.isVisible().catch(() => false)) {
          await syncConfirmBtn.click({ timeout: 5000 }).catch(() => {});
          await sleep(1500);
          if (await coverDoneBtn.isVisible().catch(() => false)) {
            await coverDoneBtn.click({ timeout: 8000 }).catch(() => {});
          }
        }

        // 等待封面编辑器上传至 archive.biliimg.com 并关闭弹窗
        const coverCloseDeadline = Date.now() + 15_000;
        while (Date.now() < coverCloseDeadline) {
          const dlgVisible = await targetFrame.locator('.cover-editor').isVisible().catch(() => false);
          if (!dlgVisible) break;
          await sleep(500);
        }
        await sleep(600);
        const stillEmptyCover = await targetFrame
          .evaluate(() => Boolean(document.querySelector('.cover-empty')))
          .catch(() => false);
        if (stillEmptyCover) {
          throw new Error('B 站封面上传未生效（仍显示「添加封面」），请检查封面分辨率（须 >= 960x600）或现场截图');
        }
      }

      // 2) 填写必填项：标题 + 创作声明 + 分区兜底 + 标签 + 简介
      stage = 'fill_form';
      await helpers.reportProgress({ status: 'running', step_text: '上传与封面就绪，正在填写 B 站标题、创作声明、标签与简介…' });
      const titleInput = targetFrame.locator('input[placeholder*="标题"]').first();
      if (!(await titleInput.isVisible().catch(() => false))) {
        throw new Error('B 站投稿页未找到标题输入框');
      }
      await titleInput.scrollIntoViewIfNeeded().catch(() => {});
      await titleInput.fill(titleText);
      const actualTitle = await titleInput.inputValue().catch(() => '');
      if (!actualTitle.trim()) {
        throw new Error('B 站稿件标题写入失败（回读为空）');
      }

      // B 站 2026 新增必填项「* 创作声明」（首次投稿无本地缓存时默认空，直接导致 checkArchive 拒收不发请求！）
      const csContainer = targetFrame.locator('.creation-statement-container').first();
      if (await csContainer.isVisible().catch(() => false)) {
        const csInput = csContainer.locator('input.bcc-select-input-inner').first();
        const curCs = (await csInput.inputValue().catch(() => '')).trim();
        if (!curCs) {
          const csWrap = csContainer.locator('.bcc-select-input-wrap').first();
          await csWrap.scrollIntoViewIfNeeded().catch(() => {});
          await csWrap.click({ timeout: 6000 });
          await sleep(500);
          const optNoMark = csContainer.locator('.bcc-option:has-text("内容无需标注")').first();
          const optFirst = csContainer.locator('.bcc-option').first();
          if (await optNoMark.isVisible().catch(() => false)) {
            await optNoMark.click({ timeout: 5000 });
          } else if (await optFirst.isVisible().catch(() => false)) {
            await optFirst.click({ timeout: 5000 });
          }
          await sleep(400);
          const afterCs = (await csInput.inputValue().catch(() => '')).trim();
          if (!afterCs) {
            throw new Error('B 站必填项「创作声明」选择失败（下拉仍为空）');
          }
        }
      }

      // 若「* 分区」为空或显示「请选择」，兜底选择「游戏」分区
      const emptyCategory = await targetFrame
        .evaluate(() => {
          const el = document.querySelector('.select-controller, .human-type-container .bcc-select-input-inner');
          if (!el) return false;
          const v = (el.value || el.innerText || '').trim();
          return !v || /请选择/.test(v);
        })
        .catch(() => false);
      if (emptyCategory) {
        const catTrigger = targetFrame
          .locator('.human-type-container .bcc-select-input-wrap, .select-controller')
          .first();
        if (await catTrigger.isVisible().catch(() => false)) {
          await catTrigger.click({ timeout: 5000 }).catch(() => {});
          await sleep(400);
          await targetFrame
            .locator('.bcc-option:has-text("游戏"), .drop-list-v2-item:has-text("游戏"), [class*="type-item"]:has-text("游戏")')
            .first()
            .click({ timeout: 5000 })
            .catch(() => {});
          await sleep(300);
        }
      }

      const tagInput = targetFrame.locator('input[placeholder*="按回车键Enter创建标签"], input[placeholder*="标签"]').first();
      if (await tagInput.isVisible().catch(() => false)) {
        await tagInput.scrollIntoViewIfNeeded().catch(() => {});
        for (const t of cleanTags.slice(0, 6)) {
          await tagInput.fill(t).catch(() => {});
          await targetFrame.page().keyboard.press('Enter').catch(() => {});
          await sleep(250);
        }
        // 明确失焦并关闭标签联想层，绝不让后续简介文本误填进标签栏
        await tagInput.blur().catch(() => {});
        await targetFrame.page().keyboard.press('Escape').catch(() => {});
        await sleep(300);
      }

      // 精准定位 B 站「简介」Quill 编辑器（先滚动进视口再点击聚焦，彻底修复此前简介写进标签栏的 Bug）
      const descBox = targetFrame
        .locator('.ql-editor[data-placeholder*="填写更全面"], .ql-container .ql-editor, .ql-editor')
        .first();
      if ((await descBox.count().catch(() => 0)) > 0) {
        await descBox.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        await descBox.click({ timeout: 5000 }).catch(async () => {
          await descBox.evaluate((el) => el.focus()).catch(() => {});
        });
        await sleep(200);
        await targetFrame.page().keyboard.insertText(fullBody).catch(() => {});
      }
      await sleep(1000);

      // 关掉可能悬在「立即投稿」正上方的蓝色新手提示气泡（.submit-auto-tips）
      const dismissBiliTips = async () => {
        await targetFrame
          .evaluate(() => {
            const closeBtn = document.querySelector(
              '.submit-auto-tips .close, .submit-auto-tips [class*="close"], .submit-auto-tips svg',
            );
            if (closeBtn && typeof closeBtn.click === 'function') closeBtn.click();
          })
          .catch(() => {});
      };
      await dismissBiliTips();

      // 若此时已经弹出 B 站短信安全验证（.base-verify.sms-verify），先移交老板完成短信验证放行
      stage = 'security_verify';
      await waitIfSecurityPrompt(platform, page, helpers);

      // 3) 监听 B 站真实投稿 / 存草稿接口（POST /x/vu/web/add/v3 & /x/vupre/web/draft/add）+ 页面级 Toast 捕获器
      let biliApiOk = false;
      let biliApiCode = null;
      let biliApiError = '';
      let biliBvid = '';
      let biliAid = '';
      const onBiliResp = async (res) => {
        const u = res.url();
        const isSubmitApi = /\/x\/vu\/web\/add(?:\/v3)?(?:$|\?)/i.test(u);
        const isDraftApi = /\/x\/vupre\/web\/draft\/(?:add|update)(?:$|\?)/i.test(u);
        if ((!isSubmitApi && !isDraftApi) || res.request().method() !== 'POST') return;
        const httpStatus = res.status();
        try {
          const j = await res.json();
          const code = typeof j?.code === 'number' ? j.code : Number(j?.code ?? -1);
          const msg = String(j?.message || j?.msg || '').trim();
          biliApiCode = code;
          console.log(
            `[bili-submit-api] http=${httpStatus} code=${code} msg="${msg}" bvid=${j?.data?.bvid || ''} url=${u.split('?')[0]}`,
          );
          if (code === 0) {
            biliApiOk = true;
            biliApiError = '';
            biliBvid = String(j?.data?.bvid || '').trim();
            biliAid = String(j?.data?.aid || '').trim();
          } else if (code === 601) {
            // 601 = B 站官方风控验证触发（CaptchaLoader 会弹短信/图形验证，通过后前端自动重提 submitVideoAPI）
            biliApiError = '';
          } else {
            biliApiError = `[code=${code}] ${msg || 'B 站投稿接口返回拒绝'}`;
          }
        } catch {
          if (httpStatus === 412) {
            biliApiError = '[http=412] 检测到提交内容存在安全风险，请修改后重试';
          } else if (httpStatus >= 400) {
            biliApiError = `[http=${httpStatus}] B 站投稿接口异常`;
          }
        }
      };
      page.on('response', onBiliResp);

      // 在主文档和目标帧注入轻量 Toast 捕获器，确保 5 秒闪现的 $toastError 绝不漏掉
      for (const f of new Set([page.mainFrame(), targetFrame])) {
        await f
          .evaluate(() => {
            if (window.__lgBiliToastInstalled) return;
            window.__lgBiliToastInstalled = true;
            window.__lgBiliToasts = [];
            const record = (node) => {
              if (!node || node.nodeType !== 1) return;
              const cls = String(node.className || '');
              if (/(bcc-message|bili-message|bcc-notify|toast|error-tip|risk-captcha-toast)/i.test(cls)) {
                const t = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
                if (t && t.length <= 160 && !window.__lgBiliToasts.includes(t)) {
                  window.__lgBiliToasts.push(t);
                }
              }
            };
            const obs = new MutationObserver((muts) => {
              for (const m of muts) {
                for (const n of m.addedNodes || []) {
                  record(n);
                  if (n?.querySelectorAll) {
                    n.querySelectorAll('[class*="message"], [class*="toast"], [class*="notify"]').forEach(record);
                  }
                }
              }
            });
            obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
          })
          .catch(() => {});
      }

      const collectBiliState = async () => {
        const frames = [...new Set([page.mainFrame(), targetFrame])];
        let mergedText = '';
        const mergedToasts = [];
        let curUrl = page.url();
        for (const f of frames) {
          const snap = await f
            .evaluate(() => {
              const liveToasts = [
                ...document.querySelectorAll('.bcc-message, .bili-message, .bcc-notify, [class*="toast"]'),
              ]
                .map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
                .filter((t) => t && t.length <= 160);
              const recorded = Array.isArray(window.__lgBiliToasts) ? window.__lgBiliToasts : [];
              return {
                url: location.href,
                txt: document.body?.innerText || '',
                toasts: [...new Set([...recorded, ...liveToasts])],
              };
            })
            .catch(() => ({ url: '', txt: '', toasts: [] }));
          if (snap.url) curUrl = snap.url;
          if (snap.txt) mergedText += `\n${snap.txt}`;
          for (const t of snap.toasts) {
            if (!mergedToasts.includes(t)) mergedToasts.push(t);
          }
        }
        return { url: curUrl, bodyText: mergedText, toasts: mergedToasts };
      };

      try {
        stage = 'submit_click';
        const actionBtn = isDraft
          ? targetFrame.locator('span.submit-draft, span:has-text("存草稿"), button:has-text("存草稿")').first()
          : targetFrame.locator('span.submit-add, span:has-text("立即投稿"), button:has-text("立即投稿")').first();
        if (!(await actionBtn.isVisible().catch(() => false))) {
          throw new Error(`未找到 B 站「${isDraft ? '存草稿' : '立即投稿'}」按钮`);
        }
        await dismissBiliTips();
        await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存 B 站稿件草稿并核验回执…' : '正在提交 B 站投稿并核验接口回执…',
        });
        try {
          await actionBtn.click({ timeout: 10_000 });
        } catch (clickErr) {
          // 若点击瞬间被 B 站官方「请完成短信验证」遮罩拦住，立即切入人机短信验证放行（绝不 30s 死等报错）
          const sec = await detectSecurityAcrossFrames(page);
          if (!sec.matched) throw clickErr;
        }
        await sleep(2200);

        stage = 'security_verify';
        const passedSecurity = await waitIfSecurityPrompt(platform, page, helpers);
        if (passedSecurity) {
          // B 站 submitVideoAPI 在 601 短信通过后会自动携带 captcha_token 重发 POST /x/vu/web/add/v3，
          // 先等 4.5 秒让官方自动重提落地，避免盲目二次点击产生竞态！
          const autoRetryDeadline = Date.now() + 4500;
          while (Date.now() < autoRetryDeadline) {
            if (biliApiOk || biliApiError) break;
            const snap = await collectBiliState();
            const preCheck = evaluateBilibiliPostSubmit(
              { ...snap, apiOk: biliApiOk, apiCode: biliApiCode, apiError: biliApiError },
              { isDraft },
            );
            if (preCheck.done || preCheck.failed) break;
            await sleep(500);
          }

          // 若等待后仍停在编辑页、未收到成功/错误回执且按钮非「提交中...」，安全补点一次
          const stillIdleOnForm = await targetFrame
            .evaluate(() => {
              const btn = document.querySelector('span.submit-add');
              const txt = document.body?.innerText || '';
              const loading = Boolean(btn?.classList?.contains('btn-loading')) || /提交中/.test(btn?.innerText || '');
              return !loading && /立即投稿/.test(txt) && !/稿件投递成功|投稿成功/.test(txt);
            })
            .catch(() => false);
          if (!biliApiOk && !biliApiError && stillIdleOnForm && (await actionBtn.isVisible().catch(() => false))) {
            await dismissBiliTips();
            await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
            try {
              await actionBtn.click({ timeout: 8000 });
              console.log('[bili-submit] 短信通过后未见自动重提，已补点一次「立即投稿」');
            } catch (reClickErr) {
              console.warn(`[bili-submit] 短信通过后补点「立即投稿」失败: ${reClickErr.message}`);
            }
            await sleep(2000);
          }
        }

        // 4) B 站投稿后闭环回执验真（全帧文本 + Toast 捕获 + 真实 POST API 状态码 + 二次风控自动接管）
        stage = 'submit_verify';
        let biliDeadline = Date.now() + 25_000;
        let biliDone = false;
        while (Date.now() < biliDeadline) {
          if (await helpers.isCancelled()) throw new Error('任务已取消');
          const secNow = await detectSecurityAcrossFrames(page);
          if (secNow.matched) {
            stage = 'security_verify';
            await waitIfSecurityPrompt(platform, page, helpers);
            stage = 'submit_verify';
            biliApiCode = null;
            biliDeadline = Date.now() + 25_000;
            continue;
          }
          const snap = await collectBiliState();
          const check = evaluateBilibiliPostSubmit(
            {
              ...snap,
              apiOk: biliApiOk,
              apiCode: biliApiCode,
              apiError: biliApiError,
              hasSecurityModal: secNow.matched,
            },
            { isDraft },
          );
          if (check.needsSecurity) {
            await sleep(1000);
            continue;
          }
          if (check.failed) {
            throw new Error(`B 站投稿页校验拦阻：${check.error}`);
          }
          if (check.done) {
            biliDone = true;
            break;
          }
          await sleep(1500);
        }
        if (!biliDone) {
          const lastSnap = await collectBiliState().catch(() => ({ toasts: [] }));
          const toastHint = lastSnap.toasts?.length ? `（页面提示：${lastSnap.toasts.slice(-2).join(' / ')}）` : '';
          throw new Error(
            `已点击 B 站「${isDraft ? '存草稿' : '立即投稿'}」，但 25 秒内未收到投稿接口回执或成功页${toastHint}，请查看现场截图`,
          );
        }

        // 5) 实证核验稿件 BV 号并立刻回流 B 站最新作品列表到经分大盘
        if (!isDraft) {
          stage = 'verify_bilibili_archive';
          if (biliBvid) {
            verifiedFeedId = biliBvid;
          }
          try {
            const arch = await page.evaluate(async () => {
              const r = await fetch(
                'https://member.bilibili.com/x/web/archives?status=is_pubing,pubed,not_pubed&pn=1&ps=10',
                { credentials: 'include' },
              );
              return r.json();
            });
            const list = Array.isArray(arch?.data?.arc_audits) ? arch.data.arc_audits : [];
            if (!verifiedFeedId && list.length > 0) {
              const firstBvid = String(list[0]?.Archive?.bvid || '').trim();
              if (firstBvid) verifiedFeedId = firstBvid;
            }
            if (list.length > 0 && typeof helpers.pushAccountSync === 'function') {
              const freshPosts = list.slice(0, 15).map((item) => {
                const a = item?.Archive || {};
                const s = item?.stat || {};
                return {
                  feed_id: String(a.bvid || a.aid || ''),
                  title: String(a.title || '').trim(),
                  description: String(a.desc || '').trim(),
                  create_time: Number(a.ctime || 0) * 1000,
                  status_label: String(a.state_desc || '审核中'),
                  play_count: Number(s.view || 0),
                  like_count: Number(s.like || 0),
                  comment_count: Number(s.reply || 0),
                  forward_count: Number(s.share || 0),
                  fav_count: Number(s.favorite || 0),
                  cover_url: String(a.cover || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'bilibili',
                  account_key: accountKey,
                  nickname: saved?.nickname || 'B 站 UP 主',
                  feeds_count: Number(arch?.data?.page?.count || 0) || undefined,
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          } catch {
            // non-fatal; biliApiOk / success page already confirmed submission
          }
          if (!verifiedFeedId && biliAid) {
            verifiedFeedId = `av${biliAid}`;
          }
          if (biliAid) {
            verifiedBiliAid = Number(biliAid) || 0;
          }
        }
      } finally {
        page.off('response', onBiliResp);
      }
    }

    // 保存最新 Cookie + 截全屏回执图 + M2.2 自动补发引导首评（非致命，失败不回滚已发布成功）
    const storageState = await context.storageState();
    saveSocialSession(platform, accountKey, { storageState });
    const proofShot = await screenshotDataUrl(page, { quality: 72 });
    const autoCommentText = buildAutoFirstCommentText(job, isDraft);
    let commentReceipt = '';
    if (autoCommentText) {
      await helpers
        .reportProgress({
          step_text: `作品已发布，正在自动补发 ${meta.label} 引导首评...`,
        })
        .catch(() => {});
      const commentRes = await tryPostAutoFirstComment({
        platform,
        context,
        page,
        feedId: verifiedFeedId,
        biliAid: verifiedBiliAid,
        titleText,
        bodyText: fullBody,
        xhsXsecToken: verifiedXhsXsecToken,
        xhsXsecSource: verifiedXhsXsecSource,
        commentText: autoCommentText,
      });
      console.log(
        `[first-comment][${platform}] job=${job.id} feed=${verifiedFeedId || '-'} ok=${commentRes.ok} skipped=${Boolean(commentRes.skipped)} pinned=${Boolean(commentRes.pinned)} api=${commentRes.apiUrl || '-'} reason=${commentRes.reason || '-'}`,
      );
      commentReceipt = formatFirstCommentReceipt(commentRes);
    }
    const modeLabel = isDraft ? '已自动存入草稿箱' : '已自动提交发布';
    await helpers.reportProgress({
      status: 'succeeded',
      step_text: `✅ ${meta.label}${modeLabel}（${titleText}${verifiedFeedId ? ` · id=${verifiedFeedId}` : ''}${commentReceipt}）`,
      published_feed_id: verifiedFeedId || undefined,
      result_screenshot_data_url: proofShot,
      qr_image_data_url: '',
      scan_hint: '',
    });
  } catch (err) {
    // 任意步骤失败时自动附带现场截图与阶段上下文（瞬时可重试错误由上层 runner 自动退避重试，避免提前标红）
    const rawMsg = err instanceof Error ? err.message : String(err);
    const cls = classifySocialPublishError(err);
    const enrichedMsg =
      cls.category === 'cancelled'
        ? rawMsg
        : rawMsg.includes('stage=')
          ? rawMsg
          : `${rawMsg} [stage=${stage}]`;
    const failShot = await screenshotDataUrl(page, { quality: 65 }).catch(() => '');
    if (failShot && !cls.retryable && cls.category !== 'cancelled') {
      await helpers
        .reportProgress({
          status: 'failed',
          step_text: `执行失败：${enrichedMsg.slice(0, 180)}`,
          error_message: enrichedMsg,
          result_screenshot_data_url: failShot,
        })
        .catch(() => {});
    }
    if (err instanceof Error) {
      err.message = enrichedMsg;
      err.failScreenshot = failShot;
      throw err;
    }
    const wrapped = new Error(enrichedMsg);
    wrapped.failScreenshot = failShot;
    throw wrapped;
    } finally {
      await context.close().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}

/**
 * 精准映射小红书 `/api/galaxy/v2/creator/note/user/posted` 的真实状态：
 * - tab_status = 1 -> 已发布
 * - tab_status = 2 -> 审核中
 * - tab_status = 3 -> 未通过（违规/限流/自嗨，附带官方 punish_reason 摘要，绝不误报为「审核中」！）
 */
export function resolveXhsPostStatus(note) {
  const tabSt = Number(note?.tab_status);
  const permMsg = String(note?.permission_msg || '').trim();
  const punishRaw = String(note?.punish_reason || '').replace(/\s+/g, ' ').trim();
  if (tabSt === 3 || Boolean(note?.process_id && punishRaw)) {
    const statusLabel = permMsg && permMsg !== '未通过' ? `未通过·${permMsg}` : '未通过';
    return {
      statusLabel,
      punishSummary: punishRaw.slice(0, 180),
    };
  }
  if (tabSt === 1) {
    return {
      statusLabel: permMsg || '已发布',
      punishSummary: '',
    };
  }
  return {
    statusLabel: permMsg || '审核中',
    punishSummary: '',
  };
}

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

function normalizeCommentMatchFp(text) {
  return String(text || '')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase();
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
async function fetchXhsPostedNotesViaManager(page, { waitMs = 4200 } = {}) {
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

/**
 * 后台每 10 分钟静默巡检所有已绑定的抖音/小红书/B站会话并回流最新粉丝与播放数据：
 * - 与发片任务共享完全相同的持久化 Profile 目录（杜绝设备指纹分裂导致服务端踢下线）；
 * - 按车道感知 `isLaneBusy` 跳过正在发片的账号（不抢 Profile 锁，其余空闲平台照常保活）；
 * - 使用官方服务端鉴权 API 真校验，彻底杜绝「假在线」。
 */
export async function pollSavedSocialSessions(browser, { pushAccountSync, isLaneBusy, verbose = false } = {}) {
  const sessions = listSavedSocialSessions();
  const results = [];
  for (const s of sessions) {
    const meta = SOCIAL_PLATFORMS[s.platform];
    if (!meta) continue;
    if (typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey)) {
      if (verbose) console.log(`[social-poll] 跳过忙碌车道 ${s.platform}/${s.accountKey}`);
      continue;
    }
    const locked = await tryWithSocialProfileLock(s.platform, s.accountKey, async () => {
      if (typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey)) {
        if (verbose) console.log(`[social-poll] 跳过忙碌车道 ${s.platform}/${s.accountKey}`);
        return null;
      }
      const beforeSession = loadSocialSession(s.platform, s.accountKey) || s;
      const context = await createSocialContext(browser, beforeSession, {
        platform: s.platform,
        accountKey: s.accountKey,
        persistent: true,
      });
      const page = context.pages()[0] || (await context.newPage());
      try {
        await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3000);
        let chk = await checkPlatformLoggedIn(s.platform, page, context);
        if (!chk.loggedIn && !/\/login|passport\./i.test(String(chk.url || ''))) {
          await sleep(3000);
          await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
          await sleep(3000);
          chk = await checkPlatformLoggedIn(s.platform, page, context);
        }
        if (!chk.loggedIn) {
          const busyNow = typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey);
          const latestAfter = loadSocialSession(s.platform, s.accountKey);
          if (busyNow || Number(latestAfter?.updatedAt || 0) > Number(beforeSession?.updatedAt || 0)) {
            if (verbose) console.log(`[social-poll] 跳过离线回写（会话已被并发任务刷新）${s.platform}/${s.accountKey}`);
            return null;
          }
          const reason = chk.reason || `${meta.label}会话已过期，请在 GameOS 点击「扫码绑定」续期`;
          console.warn(`[social-poll] ⚠️ ${meta.label}(${s.accountKey}) 真鉴权离线：${reason}`);
          await pushAccountSync?.({
            platform: s.platform,
            account_key: s.accountKey,
            session_alive: false,
            last_error: reason,
          });
          return { platform: s.platform, accountKey: s.accountKey, alive: false, reason };
        }
        const stats = await scrapePlatformAccountStats(s.platform, page);
        const storageState = await context.storageState();
        const ttl = summarizeSocialCookieTtl(s.platform, storageState);
        saveSocialSession(s.platform, s.accountKey, {
          storageState,
          nickname: stats.nickname || beforeSession.nickname,
          finderUsername: stats.finder_username || beforeSession.finderUsername,
        });
        await pushAccountSync?.({
          platform: s.platform,
          account_key: s.accountKey,
          nickname: stats.nickname || beforeSession.nickname || meta.label,
          finder_username: stats.finder_username || beforeSession.finderUsername || '',
          avatar_url: stats.avatar_url || '',
          fans_count: stats.fans_count,
          feeds_count: stats.feeds_count,
          session_alive: true,
          cookie_ttl_summary: ttl.summary,
          recent_posts: stats.recent_posts,
          sync_is_complete: Boolean(stats.sync_is_complete),
          last_error: '',
        });
        console.log(
          `[social-poll] ✅ ${meta.label}(${stats.nickname || s.accountKey}) 保活成功 | 粉丝=${stats.fans_count} 作品=${stats.feeds_count} 近期同步=${(stats.recent_posts || []).length}条(full=${Boolean(stats.sync_is_complete)}) | ${ttl.summary}`,
        );
        return { platform: s.platform, accountKey: s.accountKey, alive: true, stats };
      } catch (err) {
        if (verbose) console.warn(`[social-poll] ${meta.label} 巡检异常: ${err.message}`);
        return null;
      } finally {
        await context.close().catch(() => {});
      }
    });
    if (!locked.acquired) {
      if (verbose) console.log(`[social-poll] 跳过锁占用车道 ${s.platform}/${s.accountKey}`);
      continue;
    }
    if (locked.value) results.push(locked.value);
  }
  return results;
}
