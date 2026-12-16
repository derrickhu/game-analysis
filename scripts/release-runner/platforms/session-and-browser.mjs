/**
 * 多平台共享基础层：持久化会话存取、Cookie TTL 体检、文案裁剪、Playwright 上下文、二维码捕获、媒体下载与上传控件定位。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAC_CHROME_UA, normalizeChromeUserAgent } from '../wx-mp-session.mjs';
export { DEFAULT_MAC_CHROME_UA };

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

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export const SOCIAL_PROFILE_DIR = path.join(
  os.homedir(),
  '.config',
  'luckygua-release-runner',
  'social-profiles',
);

const MAC_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const HUMAN_CONFIRM_TIMEOUT_MS = Math.max(240_000, Number(process.env.SOCIAL_CONFIRM_TIMEOUT_MS || 600_000));

/**
 * 统一创建账号专属的「单一持久设备指纹」浏览器上下文：
 * - 抖音 / 小红书 / B 站全部强制统一使用 `social-profiles/<platform>__<accountKey>` 持久化 Profile，
 *   无论是发片、扫码绑定还是 10 分钟后台保活，均共享同一台物理设备指纹（s_v_web_id / buvid3 / IndexedDB / localStorage），
 *   彻底根治此前「保活用临时设备、发片用持久设备」导致的指纹横跳与平台服务端踢下线；
 * - 持久化 Profile 自身已持有有效认证 Cookie 时，绝不用旧 JSON 快照覆盖，仅在首次迁移时去重导入一次。
 */
export async function createSocialContext(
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

export async function screenshotDataUrl(page, opts = {}) {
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

export async function downloadMediaToTemp(url, dir, filename) {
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

/**
 * 在主文档和 iframe 中等待 `<input type="file">` 挂载完成（彻底消除 SPA 首屏异步渲染慢导致的偶发找不到控件报错）。
 */
export async function waitForFileInputAcrossFrames(page, preferAccept = '', { timeoutMs = 20_000, onRetry } = {}) {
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
export async function findFileInputAcrossFrames(page, preferAccept = '') {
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
export async function clickInViewportExactText(page, targetText, selector = '.creator-tab, span.title, [role="tab"], button, span, div') {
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
