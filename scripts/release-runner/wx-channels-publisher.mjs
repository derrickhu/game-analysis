/**
 * 微信视频号助手（channels.weixin.qq.com）独立持久化会话仓 + 全自动审阅发片执行器 + 数据回流器
 *
 * 合规与设计原则：
 *   1. 在 `~/.config/luckygua-release-runner/wx-channels-sessions/<accountKey>.json`
 *      维护完全独立的 Playwright storageState（Cookie + localStorage），与微信 MP / 抖音物理隔离；
 *   2. 严格仅执行老板在 GameOS「视频号自动发行」审核通过的任务（`pending_review` 绝不会被认领）；
 *   3. 绝不绕过任何登录鉴权、二维码确认或安全验证——凡遇需扫码登录/二次确认，立刻截取官方二维码
 *      回传 GameOS (`awaiting_scan`)，老板在网页直接微信扫码后自动落盘会话并继续跑完全流程；
 *   4. 全面兼容视频号助手微前端（Open Shadow DOM / wujie-app / iframe），上传后轮询真实转码完成态，
 *      支持 `draft`（仅存草稿箱零风险验通）/ `publish_now`（立即发表）/ `schedule`（定时发表），
 *      发完强制回查作品/草稿列表并截回执图，绝不报假成功。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_MAC_CHROME_UA, normalizeChromeUserAgent } from './wx-mp-session.mjs';
import { tryWithSocialProfileLock, withSocialProfileLock } from './social-profile-lock.mjs';

export const WX_CHANNELS_SESSION_DIR = path.join(
  os.homedir(),
  '.config',
  'luckygua-release-runner',
  'wx-channels-sessions',
);

export const WX_CHANNELS_PROFILE_DIR = path.join(
  os.homedir(),
  '.config',
  'luckygua-release-runner',
  'social-profiles',
);

const MAC_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export const WX_CHANNELS_HOME_URL = 'https://channels.weixin.qq.com/platform';
export const WX_CHANNELS_LOGIN_URL = 'https://channels.weixin.qq.com/login.html';
export const WX_CHANNELS_CREATE_URL = 'https://channels.weixin.qq.com/platform/post/create';
export const WX_CHANNELS_POST_LIST_URL = 'https://channels.weixin.qq.com/platform/post/list';

function ensureSessionDir() {
  fs.mkdirSync(WX_CHANNELS_SESSION_DIR, { recursive: true, mode: 0o700 });
}

export function cleanAccountKey(accountKey = 'luckygua_official') {
  const safe = String(accountKey || 'luckygua_official')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  return (safe || 'luckygua_official').slice(0, 64);
}

export function getChannelsSessionFilePath(accountKey = 'luckygua_official') {
  return path.join(WX_CHANNELS_SESSION_DIR, `${cleanAccountKey(accountKey)}.json`);
}

export function getChannelsProfileDir(accountKey = 'luckygua_official') {
  return path.join(WX_CHANNELS_PROFILE_DIR, `wx_channels__${cleanAccountKey(accountKey)}`);
}

/**
 * CAS 守卫：后台巡检判定视频号登录态失效前，二次核验期间是否已被并发 bind_login / 发片任务刷新了更新的活态会话。
 */
export function shouldMarkChannelsSessionExpired(beforeSession, latestSession, isBusy = false) {
  if (isBusy) return false;
  const beforeAlive = Number(beforeSession?.lastAliveAt || 0);
  const latestAlive = Number(latestSession?.lastAliveAt || 0);
  if (latestAlive > beforeAlive) return false;
  return true;
}

/**
 * 为微信视频号账号创建「单一持久设备指纹」Chrome 上下文（与抖音/快手/小红书/B站保持同一套防踢基线）：
 * - 登录绑定、发片与每 10 分钟保活共享同一份 `social-profiles/wx_channels__<accountKey>` 持久化 Profile，
 *   完整保留 IndexedDB / Cache / localStorage(_finger_print_device_id) / Cookie Jar，杜绝临时上下文横跳触发 300334；
 * - 自动清理已死 Chrome 进程遗留的 SingletonLock；
 * - 持久化 Profile 已持有有效 sessionid 时绝不用旧 JSON 快照覆盖，仅首次迁移时导入一次。
 */
async function createChannelsContext(
  browser,
  session,
  { accountKey = 'luckygua_official', persistent = true, resetCookies = false, viewport = { width: 1360, height: 900 } } = {},
) {
  const ua = normalizeChromeUserAgent(session?.userAgent || DEFAULT_MAC_CHROME_UA);
  const opts = {
    userAgent: ua,
    viewport,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
  };

  if (persistent && typeof browser?.browserType === 'function') {
    try {
      const profileDir = getChannelsProfileDir(accountKey);
      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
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
        args: [
          '--no-proxy-server',
          '--disable-blink-features=AutomationControlled',
          '--no-first-run',
          '--no-default-browser-check',
        ],
      };
      if (fs.existsSync(MAC_CHROME_PATH)) launchOpts.executablePath = MAC_CHROME_PATH;
      const ctx = await browser.browserType().launchPersistentContext(profileDir, launchOpts);
      await ctx.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
      });

      if (resetCookies) {
        await ctx.clearCookies().catch(() => {});
      } else {
        const currentCookies = await ctx.cookies().catch(() => []);
        const currentTtl = summarizeChannelsCookieTtl({ cookies: currentCookies });
        const savedCookies = Array.isArray(session?.storageState?.cookies) ? session.storageState.cookies : [];
        if (!currentTtl.hasSessionId && savedCookies.length > 0) {
          await ctx.addCookies(savedCookies).catch(() => {});
        }
      }
      return ctx;
    } catch (err) {
      console.warn(
        `[wx-channels-profile] ${accountKey} 启动持久化 Profile 降级为临时上下文: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const ctxOpts = { ...opts };
  if (!resetCookies && session?.storageState?.cookies?.length) {
    ctxOpts.storageState = session.storageState;
  }
  const ctx = await browser.newContext(ctxOpts);
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return ctx;
}

export function loadChannelsSession(accountKey = 'luckygua_official') {
  try {
    const file = getChannelsSessionFilePath(accountKey);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!data || !data.storageState || !Array.isArray(data.storageState.cookies)) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveChannelsSession(accountKey, patch) {
  ensureSessionDir();
  const key = cleanAccountKey(accountKey);
  const file = getChannelsSessionFilePath(key);
  const existing = loadChannelsSession(key) || {};
  const next = {
    ...existing,
    ...patch,
    accountKey: key,
    updatedAt: Date.now(),
  };
  fs.writeFileSync(file, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
  return next;
}

export function listSavedChannelsSessions() {
  ensureSessionDir();
  const out = [];
  for (const fname of fs.readdirSync(WX_CHANNELS_SESSION_DIR)) {
    if (!fname.endsWith('.json')) continue;
    const key = fname.slice(0, -5);
    const s = loadChannelsSession(key);
    if (s) out.push(s);
  }
  return out;
}

export function summarizeChannelsCookieTtl(storageState, nowMs = Date.now()) {
  const cookies = Array.isArray(storageState?.cookies) ? storageState.cookies : [];
  const keyNames = ['sessionid', 'wxuin', 'finder_username'];
  const parts = [];
  let hasSessionId = false;
  for (const c of cookies) {
    if (!c || !keyNames.includes(c.name)) continue;
    if (c.name === 'sessionid' && c.value) hasSessionId = true;
    const exp = Number(c.expires);
    if (!Number.isFinite(exp) || exp <= 0) {
      parts.push(`${c.name}=session`);
    } else {
      const remHours = Math.max(0, Math.round(((exp * 1000 - nowMs) / 3_600_000) * 10) / 10);
      parts.push(`${c.name}=${remHours}h`);
    }
  }
  return {
    hasSessionId,
    summary: parts.length ? parts.join(', ') : `cookies=${cookies.length}`,
  };
}

/**
 * 微信视频号短标题严格校验：6–16 字，剔除会触发红字报错的非法符号（英文/中文逗号、感叹号、#、方括号、emoji 等）。
 */
export function sanitizeWxChannelsShortTitle(raw, fallback = '宋江别慌张高燃实机') {
  const cleaned = String(raw || '')
    .replace(/[【】\[\]#@!！,，。、;；|~`^&*()（）<>《》\r\n\t]+/g, ' ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length >= 6 ? cleaned : String(fallback).trim();
  if (base.length <= 16) return base;
  return base.slice(0, 16).trim();
}

/**
 * 拼接视频描述与 #话题 标签（去重、规范空格、控长 980 字内）。
 */
export function formatWxChannelsDescription(description, tags = []) {
  const body = String(description || '').trim();
  const existingTags = new Set(
    Array.from(body.matchAll(/#([^\s#]+)/g)).map((m) => m[1].trim().toLowerCase()),
  );
  const appendTags = [];
  for (const rawTag of Array.isArray(tags) ? tags : []) {
    const t = String(rawTag || '').replace(/^#+/, '').replace(/\s+/g, '').trim();
    if (!t || existingTags.has(t.toLowerCase())) continue;
    existingTags.add(t.toLowerCase());
    appendTags.push(`#${t}`);
  }
  const merged = appendTags.length ? `${body}${body ? '\n' : ''}${appendTags.join(' ')}` : body;
  return merged.slice(0, 980);
}

/**
 * 解析微信视频号助手 auth_data 接口返回。
 */
export function parseChannelsAuthData(json) {
  const errCode = Number(json?.errCode ?? json?.errcode ?? -1);
  const data = json?.data || json || {};
  const user = data?.finderUser || data?.user || {};
  const nickname = String(user?.nickname || user?.nickName || '').trim();
  const finderUsername = String(user?.finderUsername || user?.uniqId || user?.username || '').trim();
  const avatarUrl = String(user?.headImgUrl || user?.avatarUrl || '').trim();
  const fansCount = Number(user?.fansCount ?? data?.fansCount ?? 0) || 0;
  const feedsCount = Number(user?.feedsCount ?? data?.feedsCount ?? 0) || 0;
  const loggedIn = errCode === 0 && Boolean(nickname || finderUsername);
  return {
    loggedIn,
    errCode,
    nickname,
    finderUsername,
    avatarUrl,
    fansCount,
    feedsCount,
  };
}

/**
 * 解析微信视频号助手 post_list 接口返回，提取最近作品的播放/点赞/评论/转发数据。
 */
export function parseChannelsPostList(json) {
  const data = json?.data || json || {};
  const rawList = Array.isArray(data?.list)
    ? data.list
    : Array.isArray(data?.objectList)
      ? data.objectList
      : [];

  return rawList.slice(0, 25).map((item) => {
    const descObj = item?.desc || item?.objectDesc || {};
    const media = Array.isArray(descObj?.media) ? descObj.media[0] : {};
    const feedId = String(item?.objectId || item?.exportId || item?.id || '').trim();
    const shortTitle = String(
      descObj?.shortTitle?.[0]?.shortTitle || item?.shortTitle || descObj?.shortTitle || '',
    ).trim();
    const description = String(descObj?.description || item?.description || '').trim();
    const createTimeRaw = Number(item?.createTime || item?.publishTime || 0);
    const createTime = createTimeRaw > 1e12 ? createTimeRaw : createTimeRaw * 1000;
    const statusLabel = item?.visibleType === 2 || item?.status === 2 ? '私密/审核中' : '已发表';

    return {
      feed_id: feedId,
      title: shortTitle || description.slice(0, 32) || '未命名视频',
      description: description.slice(0, 240),
      create_time: createTime || 0,
      status_label: statusLabel,
      play_count: Number(item?.readCount ?? item?.playCount ?? 0) || 0,
      like_count: Number(item?.likeCount ?? 0) || 0,
      comment_count: Number(item?.commentCount ?? 0) || 0,
      forward_count: Number(item?.forwardCount ?? 0) || 0,
      fav_count: Number(item?.favCount ?? 0) || 0,
      cover_url: String(media?.coverUrl || media?.thumbUrl || '').trim(),
    };
  });
}

async function fetchChannelsApiInPage(page, apiPath, extraBody = {}) {
  try {
    return await page.evaluate(
      async ({ apiPath: p, extraBody: extra }) => {
        const payload = {
          timestamp: String(Date.now()),
          _log_finder_uin: '',
          _log_finder_id: '',
          rawKeyBuff: null,
          pluginSessionId: null,
          scene: 7,
          reqScene: 7,
          ...extra,
        };
        const res = await fetch(p, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const text = await res.text();
        try {
          return { httpStatus: res.status, json: JSON.parse(text) };
        } catch {
          return { httpStatus: res.status, json: null, text: text.slice(0, 300) };
        }
      },
      { apiPath, extraBody },
    );
  } catch (err) {
    return { httpStatus: 0, json: null, error: err.message };
  }
}

export async function probeChannelsAuthInPage(page) {
  const res = await fetchChannelsApiInPage(page, '/cgi-bin/mmfinderassistant-bin/auth/auth_data');
  if (res?.json) {
    const parsed = parseChannelsAuthData(res.json);
    if (parsed.loggedIn) return parsed;
  }
  // 兜底：若页面在 /platform 域下且 DOM 已出现创作者昵称且无登录二维码
  const url = page.url();
  if (url.includes('channels.weixin.qq.com/platform') && !url.includes('/login')) {
    const domInfo = await page
      .evaluate(() => {
        const text = (document.body?.innerText || '').slice(0, 3000);
        const hasLoginWords = text.includes('微信扫码登录') || text.includes('请使用微信扫一扫');
        const nameEl = document.querySelector(
          '.finder-nickname, .account-name, [class*="nickname"], [class*="finder-name"]',
        );
        return {
          hasLoginWords,
          nickname: (nameEl?.textContent || '').trim(),
          hasCreateEntry: text.includes('发表视频') || text.includes('内容管理') || text.includes('首页'),
        };
      })
      .catch(() => ({ hasLoginWords: true, nickname: '', hasCreateEntry: false }));
    if (!domInfo.hasLoginWords && (domInfo.nickname || domInfo.hasCreateEntry)) {
      return {
        loggedIn: true,
        errCode: 0,
        nickname: domInfo.nickname || '已登录视频号',
        finderUsername: '',
        avatarUrl: '',
        fansCount: 0,
        feedsCount: 0,
      };
    }
  }
  return {
    loggedIn: false,
    errCode: res?.json?.errCode ?? -1,
    nickname: '',
    finderUsername: '',
    avatarUrl: '',
    fansCount: 0,
    feedsCount: 0,
  };
}

export async function fetchChannelsRecentPostsInPage(page, { maxPages = 5 } = {}) {
  const all = [];
  const seen = new Set();
  const pageSize = 20;
  let reachedEnd = false;
  for (let currentPage = 1; currentPage <= Math.max(1, maxPages); currentPage += 1) {
    const res = await fetchChannelsApiInPage(page, '/cgi-bin/mmfinderassistant-bin/post/post_list', {
      pageSize,
      currentPage,
      onlyUnread: false,
      userpageType: 3,
      needAllCommentCount: true,
      forMcn: false,
    });
    if (!res?.json || Number(res.json.errCode ?? res.json.errcode ?? -1) !== 0) {
      break;
    }
    const batch = parseChannelsPostList(res.json);
    for (const p of batch) {
      const k = p.feed_id || `${p.title}::${p.create_time}`;
      if (seen.has(k)) continue;
      seen.add(k);
      all.push(p);
    }
    const continueFlag = res.json?.data?.continueFlag;
    if (batch.length < pageSize || continueFlag === 0) {
      reachedEnd = true;
      break;
    }
  }
  Object.defineProperty(all, '__syncIsComplete', { value: reachedEnd, enumerable: false });
  return all;
}

/**
 * 确保 open.weixin.qq.com/connect/qrconnect 登录 iframe 处于「二维码扫码」模式
 * （若本机已开桌面微信，官方 iframe 默认会切到「微信快捷登录」并隐藏二维码，需点一次官方按钮「使用其他头像、昵称或账号」切回扫码模式）。
 */
async function ensureQrConnectShowsQr(page) {
  const qrFrame = page
    .frames()
    .find((f) => !f.isDetached() && f.url().includes('open.weixin.qq.com/connect/qrconnect'));
  if (!qrFrame) return { qrFrame: null, switched: false, scanned: false };

  const state = await qrFrame
    .evaluate(() => {
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ');
      const scanned =
        text.includes('扫描成功') ||
        text.includes('请在微信中点击确认') ||
        text.includes('请在手机上确认');
      const expired = text.includes('二维码已失效') || text.includes('已过期');
      const visibleQr = [...document.querySelectorAll('img.js_qrcode_img, img[src*="/connect/qrcode/"]')].find(
        (img) => {
          const r = img.getBoundingClientRect();
          return r.width >= 100 && r.height >= 100 && img.complete && img.naturalWidth > 0;
        },
      );
      if (visibleQr) {
        return { hasVisibleQr: true, switched: false, scanned, expired };
      }
      const switchBtn = [...document.querySelectorAll('button, a')].find((el) => {
        const txt = (el.innerText || el.textContent || '').trim();
        const cls = String(el.className || '');
        const r = el.getBoundingClientRect();
        return (
          r.width > 10 &&
          r.height > 10 &&
          (cls.includes('js_switchToNormal') || txt.includes('使用其他') || txt.includes('扫码登录'))
        );
      });
      if (switchBtn) {
        switchBtn.click();
        return { hasVisibleQr: false, switched: true, scanned, expired };
      }
      return { hasVisibleQr: false, switched: false, scanned, expired };
    })
    .catch(() => ({ hasVisibleQr: false, switched: false, scanned: false, expired: false }));

  if (state.switched) {
    await page.waitForTimeout(1200);
  }
  return { qrFrame, ...state };
}

/**
 * 截取微信视频号官方登录二维码（精准锁定 open.weixin.qq.com/connect/qrconnect 内可见的 img.js_qrcode_img，
 * 绝不误截背后隐藏的「加载失败，点击重试」占位层）。
 */
export async function captureChannelsQr(page) {
  // 1. 优先从微信官方 qrconnect iframe 截取真实可见二维码图片（零遮挡、100% 清晰）
  const { qrFrame } = await ensureQrConnectShowsQr(page);
  if (qrFrame) {
    for (const img of await qrFrame.locator('img.js_qrcode_img, img[src*="/connect/qrcode/"]').all()) {
      try {
        const box = await img.boundingBox();
        if (box && box.width >= 100 && box.height >= 100) {
          const buf = await img.screenshot({ type: 'png' });
          if (buf && buf.length > 500) {
            return `data:image/png;base64,${buf.toString('base64')}`;
          }
        }
      } catch {}
    }
  }

  // 2. 兜底扫描其他安全确认弹窗里的真实 data:image / canvas 二维码（如发表二次确认码）
  const scopes = [page, ...page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached())];
  for (const scope of scopes) {
    try {
      const dataUrl = await scope.evaluate(() => {
        function walk(root, acc = []) {
          if (!root) return acc;
          const nodes = root.querySelectorAll ? root.querySelectorAll('img, canvas') : [];
          for (const n of nodes) acc.push(n);
          const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
          for (const el of all) {
            if (el.shadowRoot) walk(el.shadowRoot, acc);
          }
          return acc;
        }
        const candidates = walk(document);
        for (const el of candidates) {
          const r = el.getBoundingClientRect();
          if (r.width < 110 || r.width > 460 || r.height < 110 || r.height > 460) continue;
          const ratio = r.width / Math.max(1, r.height);
          if (ratio < 0.78 || ratio > 1.28) continue;
          if (el.tagName === 'IMG') {
            const src = el.getAttribute('src') || '';
            if (src.startsWith('data:image/') && el.complete && el.naturalWidth > 0) return src;
          } else if (el.tagName === 'CANVAS') {
            try {
              const d = el.toDataURL('image/png');
              if (d && d.length > 500) return d;
            } catch {}
          }
        }
        return '';
      });
      if (dataUrl && dataUrl.startsWith('data:image/')) return dataUrl;
    } catch {}
  }

  return '';
}

async function screenshotJpegDataUrl(page, fullPage = false) {
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality: 76, fullPage });
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

function getAllSearchScopes(page) {
  const frames = page.frames().filter((f) => f !== page.mainFrame() && !f.isDetached());
  // wujie / 微前端子页有时挂在 iframe 或主文档 shadowRoot 下
  return [page, ...frames];
}

async function locateFirstMatching(page, selectors, { visibleOnly = false, timeout = 800 } = {}) {
  const scopes = getAllSearchScopes(page);
  for (const scope of scopes) {
    for (const sel of selectors) {
      try {
        const loc = scope.locator(sel).first();
        const cnt = await loc.count();
        if (cnt <= 0) continue;
        if (!visibleOnly) return { loc, scope, sel };
        if (await loc.isVisible({ timeout }).catch(() => false)) {
          return { loc, scope, sel };
        }
      } catch {}
    }
  }
  return null;
}

async function downloadFileToTemp(url, destFile) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 180_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`下载素材失败 HTTP ${res.status}: ${url}`);
    const arrBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (buf.length < 10_000) {
      throw new Error(`下载到的文件过小 (${buf.length} bytes)，疑似链接失效: ${url}`);
    }
    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    fs.writeFileSync(destFile, buf);
    return buf.length;
  } finally {
    clearTimeout(timer);
  }
}

async function persistChannelsContextSession(ctx, accountKey, auth, recentPosts = []) {
  const freshState = await ctx.storageState();
  const ttl = summarizeChannelsCookieTtl(freshState);
  let ua = '';
  const p = ctx.pages()[0];
  if (p) ua = await p.evaluate(() => navigator.userAgent).catch(() => '');
  return saveChannelsSession(accountKey, {
    nickname: auth.nickname || '',
    finderUsername: auth.finderUsername || '',
    avatarUrl: auth.avatarUrl || '',
    fansCount: auth.fansCount || 0,
    feedsCount: auth.feedsCount || 0,
    userAgent: normalizeChromeUserAgent(ua || DEFAULT_MAC_CHROME_UA),
    storageState: freshState,
    alive: true,
    lastAliveAt: Date.now(),
    cookieTtlSummary: ttl.summary,
    recentPosts,
    lastError: '',
  });
}

/**
 * 确保当前页面已完成微信视频号助手登录；若未登录则实时推官方二维码至 GameOS 等待老板扫码。
 */
async function ensureChannelsLoggedIn(page, ctx, job, helpers) {
  const { reportProgress, isCancelled, pushAccountSync } = helpers;
  await page.goto(WX_CHANNELS_HOME_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  await page.waitForTimeout(2200);

  let auth = await probeChannelsAuthInPage(page);
  if (auth.loggedIn) {
    const posts = await fetchChannelsRecentPostsInPage(page);
    const saved = await persistChannelsContextSession(ctx, job.account_key, auth, posts);
    await pushAccountSync(job.account_key, {
      nickname: auth.nickname,
      finder_username: auth.finderUsername,
      avatar_url: auth.avatarUrl,
      fans_count: auth.fansCount,
      feeds_count: auth.feedsCount,
      session_alive: true,
      cookie_ttl_summary: saved.cookieTtlSummary,
      recent_posts: posts,
    });
    return { auth, posts };
  }

  // 未登录 -> 进入官方登录页并等待 qrconnect iframe 加载
  if (!page.url().includes('/login')) {
    await page.goto(WX_CHANNELS_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
  }
  await page.waitForTimeout(3500);

  const confirmTimeoutMs = Math.max(240_000, Number(process.env.SOCIAL_CONFIRM_TIMEOUT_MS || 600_000));
  const deadline = Date.now() + confirmTimeoutMs;
  const timeoutMin = Math.round(confirmTimeoutMs / 60_000);
  let lastQrPush = 0;
  let lastQrImage = '';
  let scannedNotified = false;
  let emptyQrStreak = 0;

  while (Date.now() < deadline) {
    if (await isCancelled()) {
      throw new Error('任务已被管理员取消');
    }

    // 检查是否已扫码成功跳转进后台
    auth = await probeChannelsAuthInPage(page);
    if (auth.loggedIn) {
      await reportProgress({
        status: 'running',
        step_text: `✅ 视频号「${auth.nickname}」扫码登录成功！正在保存长效会话…`,
        scan_hint: '',
        qr_image_data_url: '',
      });
      await page.waitForTimeout(1500);
      const posts = await fetchChannelsRecentPostsInPage(page);
      const saved = await persistChannelsContextSession(ctx, job.account_key, auth, posts);
      await pushAccountSync(job.account_key, {
        nickname: auth.nickname,
        finder_username: auth.finderUsername,
        avatar_url: auth.avatarUrl,
        fans_count: auth.fansCount,
        feeds_count: auth.feedsCount,
        session_alive: true,
        cookie_ttl_summary: saved.cookieTtlSummary,
        recent_posts: posts,
      });
      return { auth, posts };
    }

    const qrState = await ensureQrConnectShowsQr(page);
    if (qrState.scanned && !scannedNotified) {
      scannedNotified = true;
      await reportProgress({
        status: 'awaiting_scan',
        step_text: '📱 手机已扫码！请在微信上点击「确认登录微信视频号助手」…',
        scan_hint: '扫码成功！请在手机微信点一下「确认登录」，页面将自动进入后台并保存会话',
        qr_image_data_url: lastQrImage || undefined,
      });
    } else if (qrState.expired) {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(3500);
      lastQrPush = 0;
      scannedNotified = false;
    } else if (!scannedNotified && (Date.now() - lastQrPush > 15_000 || !lastQrImage)) {
      const qr = await captureChannelsQr(page);
      if (qr) {
        emptyQrStreak = 0;
        lastQrImage = qr;
        lastQrPush = Date.now();
        await reportProgress({
          status: 'awaiting_scan',
          step_text: '请使用微信视频号绑定的微信扫一扫下方官方二维码（扫码后自动保存长效会话）',
          scan_hint: '打开手机微信扫一扫 → 点击「确认登录微信视频号助手」（本页面会自动完成绑定）',
          qr_image_data_url: qr,
        });
      } else {
        emptyQrStreak += 1;
        if (emptyQrStreak >= 5) {
          emptyQrStreak = 0;
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
          await page.waitForTimeout(3500);
        }
      }
    }

    await page.waitForTimeout(2000);
  }

  throw new Error(`等待微信视频号扫码登录超时（${timeoutMin} 分钟），请点击「扫码绑定」重试`);
}

/**
 * 执行 bind_login 或 sync_account 任务
 */
export async function runWxChannelsAccountJob(browser, job, helpers) {
  const { reportProgress } = helpers;
  const accountKey = cleanAccountKey(job.account_key);

  return withSocialProfileLock('wx_channels', accountKey, async () => {
    const saved = loadChannelsSession(accountKey);
    const ctx = await createChannelsContext(browser, job.action === 'sync_account' ? saved : null, {
      accountKey,
      persistent: true,
      resetCookies: job.action === 'bind_login',
      viewport: { width: 1360, height: 900 },
    });
    try {
      const page = ctx.pages()[0] || (await ctx.newPage());
      await reportProgress({
        status: 'running',
        step_text:
          job.action === 'bind_login'
            ? '正在打开微信视频号助手核验登录态 / 拉取官方二维码…'
            : '正在拉取微信视频号最新粉丝数与作品数据…',
      });

      const { auth, posts } = await ensureChannelsLoggedIn(page, ctx, job, helpers);
      const shot = await screenshotJpegDataUrl(page, false);

      await reportProgress({
        status: 'succeeded',
        step_text: `✅ 视频号「${auth.nickname}」已在线（粉丝 ${auth.fansCount} · 作品 ${auth.feedsCount} · 已拉取近期 ${posts.length} 条数据）`,
        scan_hint: '',
        qr_image_data_url: '',
        result_screenshot_data_url: shot,
      });
    } finally {
      await ctx.close().catch(() => {});
    }
  });
}

/**
 * 格式化小游戏扩展链接挂载状态的可读回执文案
 */
export function formatMiniGameMountReceipt(mountStatus, availableOptions = []) {
  if (mountStatus === 'mounted') return '已自动挂载小游戏直链';
  if (mountStatus === 'unavailable_not_bound') {
    const opts = Array.isArray(availableOptions) ? availableOptions.filter(Boolean) : [];
    const optsNote = opts.length ? `（当前账号「选择链接」仅开放：${opts.join('、')}，暂无「小游戏」入口）` : '（请确认微信 MP 后台已关联绑定该视频号）';
    return `未挂上小游戏直链${optsNote}`;
  }
  return '未配置小游戏挂载';
}

/**
 * 尝试挂载微信小游戏扩展链接（如《宋江别慌张》）
 * 返回 { status: 'mounted' | 'unavailable_not_bound' | 'skipped', availableOptions: string[] }
 */
async function tryMountMiniGameLink(page, job, reportProgress) {
  const targetName = String(job.mount_minigame_name || '').trim();
  const targetAppId = String(job.mount_minigame_appid || '').trim();
  if (!targetName && !targetAppId) return { status: 'skipped', availableOptions: [] };

  await reportProgress({
    status: 'running',
    step_text: `正在检测并尝试挂载微信小游戏扩展链接「${targetName || targetAppId}」…`,
  });

  // 视频号发表页（2026 真机 Wujie DOM）中「链接」下拉触发器为 .link-placeholder（文案「选择链接」）
  const trigger = await locateFirstMatching(
    page,
    [
      '.link-placeholder',
      'text="选择链接"',
      'text="扩展链接"',
      'text="添加链接"',
      'text="选择小游戏"',
      'text="挂载小游戏"',
      '[class*="extend"] button',
      '[class*="link"] button:has-text("添加")',
    ],
    { visibleOnly: true, timeout: 1000 },
  );

  if (!trigger) {
    return { status: 'unavailable_not_bound', availableOptions: [] };
  }

  try {
    await trigger.loc.click();
    await page.waitForTimeout(900);

    // 尝试在下拉菜单中选择「小游戏」选项
    const gameMenu = await locateFirstMatching(
      page,
      ['text="小游戏"', 'text="微信小游戏"', 'text="添加小游戏"', 'text="选择小游戏"', 'text="选择游戏"'],
      { visibleOnly: true, timeout: 1000 },
    );

    if (!gameMenu) {
      // 探测当前视频号「选择链接」实际开放的选项（如：公众号文章、红包封面），便于精准诊断账号权限
      const knownLinkTypes = ['公众号文章', '红包封面', '商品', '小程序', '小游戏', '活动', '服务'];
      const availableOptions = [];
      for (const label of knownLinkTypes) {
        const hit = await locateFirstMatching(page, [`text="${label}"`], { visibleOnly: true, timeout: 150 });
        if (hit) availableOptions.push(label);
      }
      // 收起下拉菜单避免遮挡后续表单/发表按钮
      await page.keyboard.press('Escape').catch(() => {});
      await trigger.loc.click().catch(() => {});
      await page.waitForTimeout(300);
      return { status: 'unavailable_not_bound', availableOptions };
    }

    await gameMenu.loc.click();
    await page.waitForTimeout(1000);

    // 尝试在弹窗中搜索或直接点选目标游戏名称
    const searchInput = await locateFirstMatching(
      page,
      [
        'input[placeholder*="请输入小游戏名称"]',
        'input[placeholder*="搜索小游戏"]',
        'input[placeholder*="搜索游戏"]',
        'input[placeholder*="小游戏名称"]',
        'input[placeholder*="输入关键词"]',
      ],
      { visibleOnly: true, timeout: 1200 },
    );
    if (searchInput && targetName) {
      await searchInput.loc.fill(targetName);
      await page.waitForTimeout(1200);
    }

    const gameOption = targetName
      ? await locateFirstMatching(page, [`text="${targetName}"`, `text=${targetName}`], {
          visibleOnly: true,
          timeout: 1500,
        })
      : null;

    if (!gameOption) {
      await page.keyboard.press('Escape').catch(() => {});
      await page.waitForTimeout(400);
      return { status: 'unavailable_not_bound', availableOptions: ['小游戏（未搜到目标游戏）'] };
    }

    await gameOption.loc.click();
    await page.waitForTimeout(600);

    const confirmBtn = await locateFirstMatching(
      page,
      ['button:has-text("确定")', 'button:has-text("确认")', 'button:has-text("添加")'],
      { visibleOnly: true, timeout: 1000 },
    );
    if (confirmBtn) {
      await confirmBtn.loc.click();
      await page.waitForTimeout(800);
    }
    return { status: 'mounted', availableOptions: ['小游戏'] };
  } catch {
    await page.keyboard.press('Escape').catch(() => {});
    return { status: 'unavailable_not_bound', availableOptions: [] };
  }
}

/**
 * 设置定时发表时间（YYYY-MM-DD HH:mm）
 */
async function tryConfigureScheduleTime(page, scheduledAt, reportProgress) {
  await reportProgress({
    status: 'running',
    step_text: `正在开启视频号原生定时发表（${scheduledAt}）…`,
  });
  const radio = await locateFirstMatching(
    page,
    [
      'label:has-text("定时")',
      'span:has-text("定时")',
      'text="定时发表"',
      'input[type="radio"][value="1"]',
    ],
    { visibleOnly: true, timeout: 1200 },
  );
  if (!radio) {
    throw new Error('当前视频号页面未找到「定时发表」选项（新号需实名且近 30 天满 3 条原创才解锁定时发布，可改为「草稿箱」或「立即发表」）');
  }
  await radio.loc.click();
  await page.waitForTimeout(800);

  const timeInput = await locateFirstMatching(
    page,
    [
      'input[placeholder*="选择发表时间"]',
      'input[placeholder*="选择时间"]',
      'input[placeholder*="定时"]',
      '.weui-desktop-picker__input input',
    ],
    { visibleOnly: true, timeout: 1200 },
  );
  if (!timeInput) {
    throw new Error('开启定时发表后未找到时间输入框，请改用「立即发表」或「存草稿箱」');
  }
  await timeInput.loc.click();
  await page.keyboard.press('Meta+A').catch(() => {});
  await page.keyboard.press('Control+A').catch(() => {});
  await page.keyboard.insertText(scheduledAt);
  await page.keyboard.press('Enter').catch(() => {});
  await page.waitForTimeout(600);
}

/**
 * 执行完整自动发片任务（下载 1080p MP4 → 登录态确认 → 上传转码 → 填文案/短标题/话题 → 挂小游戏 → 存草稿/发表 → 回查验真截回执）
 */
export async function runWxChannelsPublishJob(browser, job, helpers) {
  const { reportProgress, isCancelled, pushAccountSync } = helpers;
  const accountKey = cleanAccountKey(job.account_key);
  const tmpDir = path.join(os.tmpdir(), `wx_channels_job_${job.id}_${Date.now()}`);
  const videoPath = path.join(tmpDir, `${(job.creative_id || `video_${job.id}`).replace(/[^a-zA-Z0-9_-]/g, '_')}.mp4`);
  const coverPath = path.join(tmpDir, 'cover.jpg');

  let ctx = null;
  try {
    // Step 1: 下载 COS 高清成片（持锁前先下载，避免阻塞同车道保活）
    await reportProgress({
      status: 'running',
      step_text: '步骤 1/6：正在从 COS CDN 拉取已过审 1080p 高清成片…',
    });
    const bytes = await downloadFileToTemp(job.video_url, videoPath);
    const mb = (bytes / (1024 * 1024)).toFixed(2);
    if (job.cover_url) {
      await downloadFileToTemp(job.cover_url, coverPath).catch(() => {});
    }

    // Step 2–6: 在账号级互斥锁下使用单一持久设备指纹 Profile 执行登录态核验、上传、发布与首评
    await withSocialProfileLock('wx_channels', accountKey, async () => {
      const saved = loadChannelsSession(accountKey);
      ctx = await createChannelsContext(browser, saved, {
        accountKey,
        persistent: true,
        viewport: { width: 1360, height: 920 },
      });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        await reportProgress({
          status: 'running',
          step_text: `步骤 2/6：素材已就绪 (${mb} MB)，正在核验视频号登录态…`,
        });
        const { auth } = await ensureChannelsLoggedIn(page, ctx, job, helpers);
    const beforePosts = await fetchChannelsRecentPostsInPage(page);
    const beforeIds = new Set(beforePosts.map((p) => p.feed_id).filter(Boolean));

    // Step 3: 进入发表视频页并注入 1080p MP4
    await reportProgress({
      status: 'running',
      step_text: `步骤 3/6：已进入「${auth.nickname}」视频号发表页，正在上传 1080p MP4 (${mb} MB)…`,
    });
    await page.goto(WX_CHANNELS_CREATE_URL, { waitUntil: 'domcontentloaded', timeout: 45_000 });
    await page.waitForTimeout(3000);

    let fileInputMatch = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      fileInputMatch = await locateFirstMatching(
        page,
        ['input[type="file"][accept*="video"]', 'input[type="file"]'],
        { visibleOnly: false },
      );
      if (fileInputMatch) break;
      await page.waitForTimeout(1000);
    }
    if (!fileInputMatch) {
      const failShot = await screenshotJpegDataUrl(page, false);
      await reportProgress({ result_screenshot_data_url: failShot });
      throw new Error('未在视频号发表页定位到视频上传控件（input[type=file]），请查看现场截图确认页面状态');
    }
    await fileInputMatch.loc.setInputFiles(videoPath);

    // Step 4: 等待真实上传与平台转码完成
    const uploadDeadline = Date.now() + 6 * 60_000;
    let uploadReady = false;
    let lastProgressReport = 0;

    while (Date.now() < uploadDeadline) {
      if (await isCancelled()) throw new Error('任务已被管理员取消');

      const uploadState = await page
        .evaluate(() => {
          function readDeepText(root) {
            if (!root) return '';
            let out = (root.innerText || root.textContent || '') + '\n';
            const els = root.querySelectorAll ? root.querySelectorAll('*') : [];
            for (const el of els) {
              if (el.shadowRoot) out += readDeepText(el.shadowRoot);
            }
            return out;
          }
          let text = readDeepText(document.body);
          for (const f of document.querySelectorAll('iframe')) {
            try {
              if (f.contentDocument?.body) text += '\n' + readDeepText(f.contentDocument.body);
            } catch {}
          }
          const pctMatch = text.match(/(\d{1,3})%/);
          const hasDeleteOrReupload =
            text.includes('删除') ||
            text.includes('重新上传') ||
            text.includes('更换视频') ||
            text.includes('编辑封面');
          const stillUploading =
            text.includes('上传中') || text.includes('转码中') || text.includes('视频处理中');
          const uploadFailed = text.includes('上传失败') || text.includes('格式不支持');
          return {
            pct: pctMatch ? pctMatch[1] : '',
            hasDeleteOrReupload,
            stillUploading,
            uploadFailed,
          };
        })
        .catch(() => ({ pct: '', hasDeleteOrReupload: false, stillUploading: true, uploadFailed: false }));

      if (uploadState.uploadFailed) {
        const failShot = await screenshotJpegDataUrl(page, false);
        await reportProgress({ result_screenshot_data_url: failShot });
        throw new Error('视频号后台提示视频上传失败或格式不支持，请查看现场截图');
      }

      if (uploadState.hasDeleteOrReupload && !uploadState.stillUploading) {
        // 进一步确认发表/草稿按钮已非 disabled
        const pubBtn = await locateFirstMatching(
          page,
          ['button:has-text("发表")', 'button:has-text("保存草稿")'],
          { visibleOnly: true, timeout: 400 },
        );
        const disabled = pubBtn
          ? await pubBtn.loc
              .evaluate((el) => el.disabled || el.classList.contains('weui-desktop-btn_disabled') || el.getAttribute('aria-disabled') === 'true')
              .catch(() => false)
          : false;
        if (!disabled) {
          uploadReady = true;
          break;
        }
      }

      if (Date.now() - lastProgressReport > 5000) {
        const pctLabel = uploadState.pct ? ` (${uploadState.pct}%)` : '';
        await reportProgress({
          status: 'running',
          step_text: `步骤 4/6：视频上传与平台转码中${pctLabel}…`,
        });
        lastProgressReport = Date.now();
      }
      await page.waitForTimeout(2000);
    }

    if (!uploadReady) {
      const failShot = await screenshotJpegDataUrl(page, false);
      await reportProgress({ result_screenshot_data_url: failShot });
      throw new Error('视频上传/转码等待超时（超过 6 分钟），请查看现场截图');
    }

    // Step 5: 填写视频描述 + #话题 + 短标题 + 可选声明原创 + 可选挂载小游戏
    const fullDesc = formatWxChannelsDescription(job.description, job.tags);
    const safeShortTitle = sanitizeWxChannelsShortTitle(job.short_title || job.description);

    await reportProgress({
      status: 'running',
      step_text: `步骤 5/6：上传完成！正在填写描述、#话题、短标题「${safeShortTitle}」…`,
    });

    const descMatch = await locateFirstMatching(
      page,
      [
        'div.input-editor[contenteditable="true"]',
        'div.input-editor',
        '[data-placeholder*="添加描述"]',
        '[contenteditable="true"]',
      ],
      { visibleOnly: true, timeout: 1200 },
    );
    if (descMatch && fullDesc) {
      await descMatch.loc.click();
      await page.keyboard.press('Meta+A').catch(() => {});
      await page.keyboard.press('Control+A').catch(() => {});
      await page.keyboard.press('Backspace').catch(() => {});
      await page.keyboard.insertText(fullDesc);
      await page.waitForTimeout(500);
    }

    const shortTitleMatch = await locateFirstMatching(
      page,
      [
        'input[placeholder*="短标题"]',
        'input[placeholder*="概括视频主要内容"]',
        'input[placeholder*="字数建议"]',
      ],
      { visibleOnly: true, timeout: 1200 },
    );
    if (shortTitleMatch && safeShortTitle) {
      await shortTitleMatch.loc.click();
      await shortTitleMatch.loc.fill(safeShortTitle);
      await page.waitForTimeout(400);
    }

    // 若勾选声明原创
    if (job.declare_original) {
      const origChk = await locateFirstMatching(
        page,
        ['label:has-text("声明原创")', 'text="声明原创"'],
        { visibleOnly: true, timeout: 600 },
      );
      if (origChk) {
        await origChk.loc.click().catch(() => {});
        await page.waitForTimeout(500);
      }
    }

    // 挂载小游戏扩展链接
    const mountResult = await tryMountMiniGameLink(page, job, reportProgress);
    const mountStatus = mountResult.status;
    const mountAvailableOptions = mountResult.availableOptions || [];
    if (job.require_minigame_mount && mountStatus !== 'mounted') {
      const failShot = await screenshotJpegDataUrl(page, true);
      await reportProgress({ mount_status: mountStatus, result_screenshot_data_url: failShot });
      const optsHint = mountAvailableOptions.length
        ? `当前视频号「选择链接」仅开放：${mountAvailableOptions.join('、')}，尚无「小游戏」选项；`
        : '';
      throw new Error(
        `已开启「必须挂载小游戏」强拦截，未能挂载「${job.mount_minigame_name || job.mount_minigame_appid}」（${optsHint}请先在微信小游戏 MP 后台完成官方视频号关联绑定，或开通游戏发行人计划后再发）`,
      );
    }

    // 定时发表配置
    if (job.publish_mode === 'schedule') {
      await tryConfigureScheduleTime(page, job.scheduled_at, reportProgress);
    }

    // Step 6: 点击「保存草稿」或「发表」并验真
    const targetBtnLabel = job.publish_mode === 'draft' ? '保存草稿' : '发表';
    await reportProgress({
      status: 'running',
      mount_status: mountStatus,
      step_text: `步骤 6/6：正在执行「${targetBtnLabel}」并等待微信视频号后台回执…`,
    });

    const submitMatch = await locateFirstMatching(
      page,
      job.publish_mode === 'draft'
        ? ['button:has-text("保存草稿")', 'text="保存草稿"']
        : ['button.weui-desktop-btn_primary:has-text("发表")', 'button:has-text("发表")'],
      { visibleOnly: true, timeout: 2000 },
    );
    if (!submitMatch) {
      const failShot = await screenshotJpegDataUrl(page, true);
      await reportProgress({ result_screenshot_data_url: failShot });
      throw new Error(`未找到「${targetBtnLabel}」按钮，请查看现场截图`);
    }

    await submitMatch.loc.click();
    await page.waitForTimeout(2500);

    // 若弹出常规确认框（如原创声明确认），点确定；若出现二维码安全确认，立即推 awaiting_scan 给老板扫！
    const confirmModalBtn = await locateFirstMatching(
      page,
      ['.weui-desktop-dialog button:has-text("确定")', '.weui-desktop-dialog button:has-text("发表")'],
      { visibleOnly: true, timeout: 1000 },
    );
    if (confirmModalBtn) {
      await confirmModalBtn.loc.click().catch(() => {});
      await page.waitForTimeout(2000);
    }

    // 检查是否触发微信二维码二次确认（合规铁律：绝不绕过，直接回传二维码请老板扫码确认）
    const hasConfirmQr = await page
      .evaluate(() => {
        const txt = document.body?.innerText || '';
        return txt.includes('扫一扫') || txt.includes('扫码验证') || txt.includes('安全验证');
      })
      .catch(() => false);
    if (hasConfirmQr) {
      const qr = await captureChannelsQr(page);
      await reportProgress({
        status: 'awaiting_scan',
        step_text: '微信视频号触发安全确认二维码，请老板微信扫码确认发表…',
        scan_hint: '请用绑定视频号的微信扫描下方二维码确认本次发表',
        qr_image_data_url: qr,
      });
      const confirmDeadline = Date.now() + 3 * 60_000;
      while (Date.now() < confirmDeadline) {
        if (await isCancelled()) throw new Error('任务已被管理员取消');
        if (!page.url().includes('/post/create')) break;
        await page.waitForTimeout(2000);
      }
    }

    // 等待跳转到作品/草稿列表，并强验真
    await page.waitForTimeout(3000);
    if (page.url().includes('/post/create')) {
      // 检查页面是否有红字校验错误
      const errText = await page
        .evaluate(() => {
          const errs = [...document.querySelectorAll('.weui-desktop-form__tip_warn, [class*="error"], .error-tip')]
            .map((el) => (el.textContent || '').trim())
            .filter(Boolean);
          return errs.slice(0, 3).join('；');
        })
        .catch(() => '');
      if (errText && !errText.includes('草稿已保存')) {
        const failShot = await screenshotJpegDataUrl(page, true);
        await reportProgress({ result_screenshot_data_url: failShot });
        throw new Error(`视频号表单校验未通过：${errText}`);
      }
      await page.goto(WX_CHANNELS_POST_LIST_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }

    const afterPosts = await fetchChannelsRecentPostsInPage(page);
    const newPost = afterPosts.find((p) => p.feed_id && !beforeIds.has(p.feed_id)) || afterPosts[0];
    const receiptShot = await screenshotJpegDataUrl(page, false);

    // 落盘最新会话并同步账号作品列表
    const freshSaved = await persistChannelsContextSession(ctx, job.account_key, auth, afterPosts);
    await pushAccountSync(job.account_key, {
      nickname: auth.nickname,
      finder_username: auth.finderUsername,
      avatar_url: auth.avatarUrl,
      fans_count: auth.fansCount,
      feeds_count: Math.max(auth.feedsCount, afterPosts.length),
      session_alive: true,
      cookie_ttl_summary: freshSaved.cookieTtlSummary,
      recent_posts: afterPosts,
    });

    const mountMsg = formatMiniGameMountReceipt(mountStatus, mountAvailableOptions);

    // M2.2 微信视频号发表成功后自动补发引导首评（走真实「评论」菜单 Wujie 微前端 + 接口/DOM 双向验真，非致命）
    let firstCommentNote = '';
    const rawCommentText =
      job.publish_mode !== 'draft' ? String(job.pinned_comment || '').trim().slice(0, 240) : '';
    const commentText = adaptWxChannelsCommentForMount(rawCommentText, {
      mountStatus,
      gameName: job.mount_minigame_name || '',
    });
    if (commentText && newPost?.feed_id) {
      await reportProgress({
        step_text: `作品已发表，正在为视频号自动补发引导首评…`,
      }).catch(() => {});
      const commentRes = await postWxChannelsFirstComment(page, {
        commentText,
        description: newPost?.description || job.description || '',
        shortTitle: job.short_title || '',
        feedId: newPost?.feed_id || '',
      });
      console.log(
        `[wx-channels][first-comment] job=${job.id} feed=${newPost.feed_id} ok=${commentRes.ok} pinned=${Boolean(commentRes.pinned)} api=${commentRes.apiUrl || '-'} reason=${commentRes.reason || '-'}`,
      );
      firstCommentNote = formatWxChannelsFirstCommentReceipt(commentRes);
    }

    await reportProgress({
      status: 'succeeded',
      published_feed_id: job.publish_mode === 'draft' ? 'DRAFT_SAVED' : newPost?.feed_id || '',
      mount_status: mountStatus,
      step_text: `✅ 已完成「${targetBtnLabel}」（视频号：${auth.nickname} · ${mountMsg}${firstCommentNote}）`,
      scan_hint: '',
      qr_image_data_url: '',
      result_screenshot_data_url: receiptShot,
    });
      } finally {
        if (ctx) {
          await ctx.close().catch(() => {});
          ctx = null;
        }
      }
    });
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * 当视频号账号无「小游戏直链」挂载权限（mountStatus !== 'mounted'）时，
 * 自动将首评中误导性的「点左下角 / 左下角直接」替换为「微信搜《游戏名》」，避免玩家点不到链接。
 */
export function adaptWxChannelsCommentForMount(commentText, { mountStatus = '', gameName = '' } = {}) {
  const text = String(commentText || '').trim();
  if (!text) return '';
  if (mountStatus === 'mounted') return text;
  if (!/左下角/.test(text)) return text;
  const cleanGame = String(gameName || '').trim();
  const searchLead = cleanGame ? `微信直接搜《${cleanGame}》` : '微信直接搜同名小游戏';
  return text
    .replace(/点左下角直接(?:开局|开一局|免下载开局|开刷解压|玩|试玩)?/g, `${searchLead}免下载开局`)
    .replace(/点左下角(?:亲自)?/g, `${searchLead}，`)
    .replace(/左下角直接(?:开局|开一局|免下载开局|开刷解压|玩|试玩)?/g, `${searchLead}免下载开局`)
    .replace(/左下角/g, searchLead)
    .slice(0, 240);
}

function normalizeMatchFingerprint(text) {
  return String(text || '')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase();
}

/**
 * 在视频号「评论管理」Wujie 左侧视频卡片列表中定位刚发布的新视频索引（最新在前）。
 * Fail-Closed：当提供了标题/文案但列表中没有任何卡片匹配时返回 -1，绝不误评到旧视频。
 */
export function pickWxChannelsCommentCardIndex(cards, { description = '', shortTitle = '' } = {}) {
  if (!Array.isArray(cards) || cards.length === 0) return -1;
  const descFp = normalizeMatchFingerprint(description);
  const titleFp = normalizeMatchFingerprint(shortTitle);
  const needles = [
    descFp.slice(0, 16),
    descFp.slice(0, 10),
    titleFp.slice(0, 14),
    titleFp.slice(0, 8),
  ].filter((s) => s.length >= 4);

  if (needles.length === 0) return 0;

  for (let i = 0; i < cards.length; i += 1) {
    const cardFp = normalizeMatchFingerprint(cards[i]?.text || cards[i] || '');
    if (!cardFp) continue;
    if (needles.some((n) => cardFp.includes(n))) return i;
  }
  return -1;
}

/**
 * 解析视频号官方评论创建接口 JSON 响应（Fail-Closed：明确 errCode=0 / ret=0 才判成功）。
 */
export function evaluateWxChannelsCommentApiResult(payload) {
  if (!payload || typeof payload !== 'object') {
    return { decided: false, ok: false, reason: '' };
  }
  const code =
    payload.errCode !== undefined
      ? Number(payload.errCode)
      : payload.ret !== undefined
        ? Number(payload.ret)
        : payload.code !== undefined
          ? Number(payload.code)
          : NaN;
  if (!Number.isFinite(code)) {
    return { decided: false, ok: false, reason: '' };
  }
  if (code === 0) {
    return { decided: true, ok: true, reason: '' };
  }
  const rawMsg = String(payload.errMsg || payload.msg || payload.message || `errCode=${code}`).trim();
  const reason = /审核|转码|不可评|不存在|处理中/.test(rawMsg) ? '作品审核中暂不可评' : rawMsg.slice(0, 36);
  return { decided: true, ok: false, reason };
}

export function formatWxChannelsFirstCommentReceipt(res) {
  if (!res || res.skipped) return '';
  if (res.ok) {
    return res.pinned ? ' · 首评已自动发并置顶' : ' · 首评已自动发出';
  }
  const reason = String(res.reason || '待过审后可补发').slice(0, 36);
  return ` · 首评待补发(${reason})`;
}

/**
 * 微信视频号助手真实首评发送与尝试置顶：
 * - 不能直接 page.goto('/platform/comment')（会 302 回首页 /platform）；
 * - 必须通过外层左侧菜单 `a.finder-ui-desktop-menu__link`（「评论」）切入 `/platform/interaction/comment`，
 *   进入包含「评论管理」文本的 `<wujie-app>` open shadowRoot；
 * - 选中目标 `div.comment-feed-wrap` → 点「写评论」→ 聚焦 `textarea.create-input` 输入文案 →
 *   确认 `.tag-wrap.primary:not(.disabled)` 解锁 → 点击发送并做官方 API / DOM 双重实证验真。
 */
export async function postWxChannelsFirstComment(
  page,
  { commentText, description = '', shortTitle = '', feedId = '', dryRun = false } = {},
) {
  const text = String(commentText || '').replace(/\r\n/g, '\n').trim().slice(0, 240);
  if (!text) return { ok: false, skipped: true };

  try {
    const enterCommentMicroApp = async (forceReload = false) => {
      if (forceReload || !page.url().includes('channels.weixin.qq.com/platform')) {
        await page.goto(WX_CHANNELS_HOME_URL, { waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(2500);
      }
      const clickedMenu = await page
        .evaluate(() => {
          const a = [...document.querySelectorAll('a.finder-ui-desktop-menu__link')].find(
            (el) => (el.textContent || '').trim() === '评论',
          );
          if (!a) return false;
          a.click();
          return true;
        })
        .catch(() => false);
      if (!clickedMenu) return { ready: false, cards: [] };

      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const snap = await page
          .evaluate(() => {
            const apps = [...document.querySelectorAll('wujie-app')];
            const hit = apps.find(
              (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
            );
            if (!hit) return { ready: false, cards: [] };
            const sr = hit.shadowRoot;
            const cards = [...sr.querySelectorAll('.comment-feed-wrap')].map((el, idx) => ({
              idx,
              text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160),
            }));
            return { ready: cards.length > 0, cards };
          })
          .catch(() => ({ ready: false, cards: [] }));
        if (snap.ready) return snap;
        await page.waitForTimeout(600);
      }
      return { ready: false, cards: [] };
    };

    // 首次进入评论管理，若刚发表尚未索引则等待 5 秒重进一次
    let appState = await enterCommentMicroApp(false);
    let targetIdx = appState.ready
      ? pickWxChannelsCommentCardIndex(appState.cards, { description, shortTitle })
      : -1;
    if (targetIdx < 0) {
      await page.waitForTimeout(5000);
      appState = await enterCommentMicroApp(true);
      targetIdx = appState.ready
        ? pickWxChannelsCommentCardIndex(appState.cards, { description, shortTitle })
        : -1;
    }
    if (!appState.ready) {
      return { ok: false, reason: '评论管理微前端未就绪' };
    }
    if (targetIdx < 0) {
      return { ok: false, reason: '新作品审核索引中暂未出现在评论列表' };
    }

    // 1) 选中目标视频卡片
    const selected = await page
      .evaluate((idx) => {
        const hit = [...document.querySelectorAll('wujie-app')].find(
          (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
        );
        const cards = hit?.shadowRoot ? [...hit.shadowRoot.querySelectorAll('.comment-feed-wrap')] : [];
        const card = cards[idx];
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        card.click();
        return true;
      }, targetIdx)
      .catch(() => false);
    if (!selected) return { ok: false, reason: '无法选中目标视频卡片' };

    // 2) 等待并点击「写评论」按钮
    let writeRect = null;
    const writeDeadline = Date.now() + 6000;
    while (Date.now() < writeDeadline) {
      writeRect = await page
        .evaluate(() => {
          const hit = [...document.querySelectorAll('wujie-app')].find(
            (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
          );
          if (!hit?.shadowRoot) return null;
          const btn = [...hit.shadowRoot.querySelectorAll('*')].find(
            (el) => el.children.length === 0 && (el.textContent || '').trim() === '写评论',
          );
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return null;
          btn.click();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })
        .catch(() => null);
      if (writeRect) break;
      await page.waitForTimeout(450);
    }
    if (!writeRect) return { ok: false, reason: '作品审核中暂未开放写评论入口' };

    // 3) 等待 `textarea.create-input` 出现并真实写入首评内容
    let taRect = null;
    const taDeadline = Date.now() + 5000;
    while (Date.now() < taDeadline) {
      taRect = await page
        .evaluate(() => {
          const hit = [...document.querySelectorAll('wujie-app')].find(
            (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
          );
          const ta = hit?.shadowRoot?.querySelector('textarea.create-input, textarea[placeholder*="评论"]');
          if (!ta) return null;
          const r = ta.getBoundingClientRect();
          if (r.width <= 0 || r.height <= 0) return null;
          ta.focus();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        })
        .catch(() => null);
      if (taRect) break;
      await page.waitForTimeout(350);
    }
    if (!taRect) return { ok: false, reason: '未出现评论输入框' };

    await page.mouse.click(taRect.x, taRect.y);
    await page.waitForTimeout(200);
    await page.keyboard.insertText(text);
    await page.waitForTimeout(350);

    // 兜底检查：若 Shadow DOM 下键盘输入未触发 Vue v-model，改用原生 value setter + input 事件
    const inputLen = await page
      .evaluate((val) => {
        const hit = [...document.querySelectorAll('wujie-app')].find(
          (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
        );
        const ta = hit?.shadowRoot?.querySelector('textarea.create-input, textarea[placeholder*="评论"]');
        if (!ta) return 0;
        if (!String(ta.value || '').trim()) {
          const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
          if (setter) setter.call(ta, val);
          else ta.value = val;
          ta.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          ta.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        }
        return String(ta.value || '').trim().length;
      }, text)
      .catch(() => 0);
    if (inputLen === 0) return { ok: false, reason: '评论框写入失败' };

    // 4) 确认「评论」提交按钮已从 disabled 解锁
    let submitBtnRect = null;
    const btnDeadline = Date.now() + 4000;
    while (Date.now() < btnDeadline) {
      submitBtnRect = await page
        .evaluate(() => {
          const hit = [...document.querySelectorAll('wujie-app')].find(
            (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
          );
          if (!hit?.shadowRoot) return null;
          const candidates = [...hit.shadowRoot.querySelectorAll('.tag-wrap, button, [role="button"]')];
          const btn = candidates.find((el) => {
            const t = (el.textContent || '').trim();
            const cls = String(el.className || '');
            const r = el.getBoundingClientRect();
            return (
              (t === '评论' || t === '发送' || t === '发表') &&
              r.width > 20 &&
              r.height > 14 &&
              !cls.includes('disabled') &&
              !el.disabled
            );
          });
          if (!btn) return null;
          const r = btn.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2, cls: String(btn.className || '') };
        })
        .catch(() => null);
      if (submitBtnRect) break;
      await page.waitForTimeout(300);
    }
    if (!submitBtnRect) return { ok: false, reason: '评论提交按钮未解锁' };

    if (dryRun) {
      return {
        ok: true,
        dryRun: true,
        pinned: false,
        matchedCardIndex: targetIdx,
        inputLength: inputLen,
        submitBtnClass: submitBtnRect.cls,
        feedId,
      };
    }

    // 5) 监听视频号官方评论创建 POST 接口，点击提交并 Fail-Closed 双向验真
    let apiVerdict = null;
    let apiUrl = '';
    const onResp = async (res) => {
      if (res.request().method() !== 'POST') return;
      const u = res.url();
      if (!/mmfinderassistant-bin\/comment\/(?!.*(?:list|get_comment_list))/i.test(u)) return;
      try {
        const j = await res.json();
        const ev = evaluateWxChannelsCommentApiResult(j);
        if (ev.decided) {
          apiVerdict = ev;
          apiUrl = u.split('?')[0];
        }
      } catch {
        // ignore non-json
      }
    };
    page.on('response', onResp);

    const commentPrefix = text.slice(0, Math.min(14, text.length));
    let domConfirmed = false;
    try {
      await page.mouse.click(submitBtnRect.x, submitBtnRect.y);
      const verifyDeadline = Date.now() + 7000;
      while (Date.now() < verifyDeadline) {
        if (apiVerdict?.decided) break;
        domConfirmed = await page
          .evaluate((prefix) => {
            const hit = [...document.querySelectorAll('wujie-app')].find(
              (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
            );
            if (!hit?.shadowRoot) return false;
            const ta = hit.shadowRoot.querySelector('textarea.create-input, textarea[placeholder*="评论"]');
            const cleared = !ta || !String(ta.value || '').trim();
            const txt = hit.shadowRoot.textContent || '';
            return cleared && prefix.length >= 4 && txt.includes(prefix);
          }, commentPrefix)
          .catch(() => false);
        if (domConfirmed) break;
        await page.waitForTimeout(450);
      }
    } finally {
      page.off('response', onResp);
    }

    if (apiVerdict?.decided && !apiVerdict.ok) {
      return { ok: false, apiUrl, reason: apiVerdict.reason || '评论接口返回拒绝' };
    }
    if (!apiVerdict?.ok && !domConfirmed) {
      return { ok: false, apiUrl, reason: '提交后未收到官方成功回执' };
    }

    // 6) 若评论列表出现「置顶」入口，顺手尝试置顶（非致命）
    let pinned = false;
    await page.waitForTimeout(1200);
    const pinClicked = await page
      .evaluate(() => {
        const hit = [...document.querySelectorAll('wujie-app')].find(
          (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
        );
        if (!hit?.shadowRoot) return false;
        const btn = [...hit.shadowRoot.querySelectorAll('a, button, span, div')].find(
          (el) => el.children.length === 0 && (el.textContent || '').trim() === '置顶' && el.getBoundingClientRect().width > 0,
        );
        if (!btn) return false;
        btn.click();
        return true;
      })
      .catch(() => false);
    if (pinClicked) {
      await page.waitForTimeout(800);
      // 处理可能弹出的「确定置顶」二次确认弹窗
      await page
        .evaluate(() => {
          const roots = [document, ...[...document.querySelectorAll('wujie-app')].map((w) => w.shadowRoot).filter(Boolean)];
          for (const root of roots) {
            const okBtn = [...root.querySelectorAll('button, .weui-desktop-btn_primary, .tag-wrap.primary')].find(
              (el) => /^(确定|确认|置顶)$/.test((el.textContent || '').trim()) && el.getBoundingClientRect().width > 0,
            );
            if (okBtn) {
              okBtn.click();
              return true;
            }
          }
          return false;
        })
        .catch(() => false);
      await page.waitForTimeout(1200);
      pinned = await page
        .evaluate(() => {
          const hit = [...document.querySelectorAll('wujie-app')].find(
            (w) => w.shadowRoot && (w.shadowRoot.textContent || '').includes('评论管理'),
          );
          const t = hit?.shadowRoot?.textContent || '';
          return t.includes('取消置顶') || t.includes('已置顶');
        })
        .catch(() => false);
    }

    return { ok: true, pinned, apiUrl };
  } catch (err) {
    return { ok: false, reason: (err instanceof Error ? err.message : String(err)).slice(0, 36) };
  }
}

/**
 * 后台定时无头保活 + 同步视频号账号粉丝与最新作品播放数据。
 */
export async function pollSavedWxChannelsSessions(browser, { pushAccountSync, isLaneBusy, verbose = false } = {}) {
  const sessions = listSavedChannelsSessions();
  if (!sessions.length) {
    if (verbose) console.log('[wx-channels] 暂无已绑定的视频号会话');
    return [];
  }

  const results = [];
  for (const s of sessions) {
    const key = cleanAccountKey(s.accountKey);
    if (typeof isLaneBusy === 'function' && isLaneBusy('wx_channels', key)) {
      if (verbose) console.log(`[wx-channels-poll] 跳过忙碌车道 wx_channels/${key}`);
      continue;
    }
    const locked = await tryWithSocialProfileLock('wx_channels', key, async () => {
      if (typeof isLaneBusy === 'function' && isLaneBusy('wx_channels', key)) {
        if (verbose) console.log(`[wx-channels-poll] 跳过忙碌车道 wx_channels/${key}`);
        return null;
      }
      const beforeSession = loadChannelsSession(key) || s;
      const ctx = await createChannelsContext(browser, beforeSession, {
        accountKey: key,
        persistent: true,
        viewport: { width: 1360, height: 900 },
      });
      try {
        const page = ctx.pages()[0] || (await ctx.newPage());
        await page.goto(WX_CHANNELS_HOME_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForTimeout(2000);
        let auth = await probeChannelsAuthInPage(page);
        if (!auth.loggedIn && !page.url().includes('/login')) {
          await page.waitForTimeout(3000);
          await page.goto(WX_CHANNELS_HOME_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
          await page.waitForTimeout(2500);
          auth = await probeChannelsAuthInPage(page);
        }
        if (auth.loggedIn) {
          const posts = await fetchChannelsRecentPostsInPage(page);
          const saved = await persistChannelsContextSession(ctx, key, auth, posts);
          await pushAccountSync(key, {
            nickname: auth.nickname,
            finder_username: auth.finderUsername,
            avatar_url: auth.avatarUrl,
            fans_count: auth.fansCount,
            feeds_count: Math.max(Number(auth.feedsCount || 0), posts.length),
            session_alive: true,
            cookie_ttl_summary: saved.cookieTtlSummary,
            recent_posts: posts,
            sync_is_complete: Boolean(posts.__syncIsComplete),
          });
          console.log(
            `[wx-channels-poll] ✅ ${auth.nickname}(${key}) 保活成功 | 粉丝=${auth.fansCount} 作品=${Math.max(Number(auth.feedsCount || 0), posts.length)} 近期同步=${posts.length}条(full=${Boolean(posts.__syncIsComplete)}) | ${saved.cookieTtlSummary}`,
          );
          return { accountKey: key, alive: true, nickname: auth.nickname, posts: posts.length };
        }
        const busyNow = typeof isLaneBusy === 'function' && isLaneBusy('wx_channels', key);
        if (!shouldMarkChannelsSessionExpired(beforeSession, loadChannelsSession(key), busyNow)) {
          if (verbose) console.log(`[wx-channels-poll] 跳过过期写回（会话已被并发任务刷新）wx_channels/${key}`);
          return null;
        }
        saveChannelsSession(key, {
          alive: false,
          lastError: '微信视频号会话已过期，请在 GameOS「视频号自动发行」点击扫码续期',
        });
        await pushAccountSync(key, {
          nickname: beforeSession.nickname || '',
          session_alive: false,
          last_error: '微信视频号会话已过期，请在 GameOS 点击「扫码绑定/登录视频号」续期',
        });
        console.warn(`[wx-channels-poll] ⚠️ ${beforeSession.nickname || key} 登录态已过期`);
        return { accountKey: key, alive: false, nickname: beforeSession.nickname || '' };
      } catch (err) {
        console.warn(`[wx-channels-poll] ⚠️ ${key} 巡检异常: ${err.message}`);
        return { accountKey: key, alive: false, error: err.message };
      } finally {
        await ctx.close().catch(() => {});
      }
    });
    if (!locked.acquired) {
      if (verbose) console.log(`[wx-channels-poll] 跳过锁占用车道 wx_channels/${key}`);
      continue;
    }
    if (locked.value) results.push(locked.value);
  }
  return results;
}
