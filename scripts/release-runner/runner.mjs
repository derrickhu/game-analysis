#!/usr/bin/env node
/**
 * LuckyGua 双端（微信公众平台 + 抖音开放平台）受托发版执行器（Local Release Runner）
 *
 * 合规与安全设计原则：
 *   1. 严格仅执行已鉴权管理员通过「幸运呱管理小程序 / 经分 Web」下发的显式任务；
 *   2. 绝不绕过任何登录鉴权、滑块验证码、短信校验或管理员微信/抖音扫码确认——
 *      凡遇需扫码/核验节点，立即截取官方二维码推送至小程序弹窗（awaiting_scan），由老板本人扫码确认后继续；
 *   3. 使用本机固定 Chrome Profile（~/.config/luckygua-release-runner/chrome-profile）持久化登录态，
 *      常规迭代几乎免重新登录，仅在平台要求管理员确认发布/提审时弹出 1 次扫码。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import {
  STUDIO_WX_GAMES,
  exactWxVersion,
  findStudioWxGame,
  getWxHelperStatus,
  keepaliveAllBoundGames,
  openWxHelperOnboarding,
  resolveWxHelperWorkspace,
  stopWxHelperWorkspace,
  submitWechatAuditViaHelper,
  syncAllStudioGamesViaHelper,
  syncWechatStatusViaHelper,
  wxHelperAuditFailureMessage,
  wxHelperFailureSnapshot,
  wxJobTarget,
  wxWriteProgress,
} from './wx-helper-registry.mjs';
import {
  DEFAULT_MAC_CHROME_UA,
  WX_MP_SESSION_DIR,
  buildWechatCodeDataApiUrl,
  buildWechatVersionPageUrl,
  detectLoggedInWxGame,
  extractMpToken,
  isMpSessionLoggedIn,
  listSavedMpSessions,
  loadMpSession,
  markMpSessionExpired,
  normalizeChromeUserAgent,
  parseWechatMpCodeDataJson,
  pickAliveMpAnchorSession,
  probeWechatMpFilingHeadless,
  probeWechatMpSessionHeadless,
  probeWechatMpSessionHttp,
  probeWechatMpViaAnchorSwitch,
  saveMpSession,
  scrapeWechatMpVersionPage,
  shouldOfferInteractiveWechatScan,
  summarizeWxCookieTtl,
  waitForWechatVersionPageReady,
} from './wx-mp-session.mjs';
import { runWechatMpMemberGrant } from './wx-mp-member-grant.mjs';
import {
  collectGameCircleForApp,
  collectTapTapReviewsForApp,
  initGamempGateway,
  summarizeFeedbackSyncOutcome,
} from './wx-feedback-collector.mjs';

const TAPTAP_APP_IDS = {
  petTower: 859665,
  huahua: 941565,
};
import {
  WX_CHANNELS_SESSION_DIR,
  pollSavedWxChannelsSessions,
  runWxChannelsAccountJob,
  runWxChannelsPublishJob,
} from './wx-channels-publisher.mjs';
import {
  classifySocialPublishError,
  pollSavedSocialSessions,
  runSocialAccountJob,
  runSocialPublishJob,
} from './multi-platform-publisher.mjs';
import { collectAllGamesWxCps } from './wx-cps-collector.mjs';
import { dispatchCreatorDirectDm } from './creator-dm-sender.mjs';
import { pullBilibiliInboxThreads, pullDouyinInboxThreads } from './creator-inbox-sync.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNNER_VERSION = '2.0.0';
const RUNNER_ID = process.env.RUNNER_ID || `mac-${os.hostname().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)}`;
const HOSTNAME = os.hostname();
const PLATFORMS = (process.env.RUNNER_PLATFORMS || 'wechat,douyin')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter((s) => s === 'wechat' || s === 'douyin');

const PROFILE_DIR =
  process.env.RUNNER_CHROME_PROFILE ||
  path.join(os.homedir(), '.config', 'luckygua-release-runner', 'chrome-profile');
const CHROME_PATH =
  process.env.RUNNER_CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const HEADLESS = process.env.RUNNER_HEADLESS === '1';

function resolveApiConfig() {
  let baseUrl = (process.env.GA_BASE_URL || 'https://www.luckygua.cn/game-analysis').replace(/\/+$/, '');
  let password = process.env.GA_BASIC_PASS || '';

  const localCfgPath = path.join(os.homedir(), '.config', 'luckygua-release-runner', 'config.json');
  if (!password && fs.existsSync(localCfgPath)) {
    try {
      const j = JSON.parse(fs.readFileSync(localCfgPath, 'utf-8'));
      if (j.baseUrl) baseUrl = String(j.baseUrl).replace(/\/+$/, '');
      if (j.password) password = String(j.password);
    } catch {}
  }

  // 自动回退读取同工作区 babySaver 经分配置（避免重复复制密码）
  const mpCfgPath = path.resolve(__dirname, '../../../babySaver/miniprogram/utils/config.js');
  if (!password && fs.existsSync(mpCfgPath)) {
    try {
      const txt = fs.readFileSync(mpCfgPath, 'utf-8');
      const mPass = txt.match(/accessPassword:\s*['"]([^'"]+)['"]/);
      const mBase = txt.match(/publicBase:\s*['"]([^'"]+)['"]/);
      if (mPass) password = mPass[1];
      if (!process.env.GA_BASE_URL && mBase) baseUrl = mBase[1].replace(/\/+$/, '');
    } catch {}
  }

  if (!password) {
    throw new Error('缺少 GA_BASIC_PASS（请设置环境变量或 ~/.config/luckygua-release-runner/config.json）');
  }
  const authHeader = `Basic ${Buffer.from(`ga:${password}`).toString('base64')}`;
  return { baseUrl, authHeader };
}

const API = resolveApiConfig();
const WX_MP_POLL_INTERVAL_MS = Math.max(60_000, Number(process.env.WX_MP_POLL_INTERVAL_MS || 3 * 60_000));
const WX_MP_IDLE_POLL_INTERVAL_MS = Math.max(5 * 60_000, Number(process.env.WX_MP_IDLE_POLL_INTERVAL_MS || 15 * 60_000));
const WX_HELPER_SYNC_INTERVAL_MS = Math.max(5 * 60_000, Number(process.env.WX_HELPER_SYNC_INTERVAL_MS || 15 * 60_000));
const WX_FEEDBACK_POLL_INTERVAL_MS = Math.max(5 * 60_000, Number(process.env.WX_FEEDBACK_POLL_INTERVAL_MS || 30 * 60_000));
const WX_CHANNELS_POLL_INTERVAL_MS = Math.max(3 * 60_000, Number(process.env.WX_CHANNELS_POLL_INTERVAL_MS || 10 * 60_000));
const WX_CPS_POLL_INTERVAL_MS = Math.max(15 * 60_000, Number(process.env.WX_CPS_POLL_INTERVAL_MS || 60 * 60_000));
const MAX_CONCURRENT_SOCIAL_JOBS = Math.max(1, Math.min(5, Number(process.env.SOCIAL_PUBLISH_CONCURRENCY || 5)));
let wxCpsPolling = false;
let busyJobId = null;
let busyMpMemberJobId = null;
/** 五平台内容发行并发车道表：key=`${platform}::${account_key}`，跨平台最多 5 车道并行（视频号/抖音/快手/小红书/B站），同平台同账号严格串行 */
const activeSocialLanes = new Map();
let wxMpPolling = false;
let wxHelperSyncing = false;
let wxFeedbackPolling = false;
let wxFeedbackPollingPromise = null;
let gamempMutex = Promise.resolve();

/** 串行化共享 gamemp.weixin.qq.com (plugin_uin=1029) 会话的任务，杜绝反馈拉取与 CPS 采集并发互踢触发 40042 */
function withGamempLock(fn) {
  const next = gamempMutex.then(fn, fn);
  gamempMutex = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}
let wxChannelsPolling = false;
let lastWakeWatchAt = Date.now();
let sharedContext = null;
let headlessBrowser = null;
let headlessBrowserPromise = null;
let wxInteractiveBrowser = null;

function makeSocialLaneKey(platform, accountKey) {
  const plat = String(platform || 'wx_channels').trim().toLowerCase() || 'wx_channels';
  const acc = String(accountKey || '').trim().replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  return `${plat}::${acc}`;
}

function getReportedBusyJobId() {
  if (busyJobId) return busyJobId;
  if (busyMpMemberJobId) return busyMpMemberJobId;
  const first = activeSocialLanes.values().next().value;
  return first ? first.jobId : null;
}

/**
 * 优先使用纯后台轻量 HTTP JSON 接口探测并保活 MP 会话（~300ms、0 无头浏览器）；
 * 遇到审核中/灰度等需页面精确渲染的审核态时自动无缝回退无头浏览器（Fail-Closed）；
 * 若目标游戏自身独立 MP 会话缺失或已过期，自动借用本机任意 1 个存活的同主体 MP 锚点通过 `switchAccount` 零扫码读取真实审核与三态，
 * 全程串行加锁（withGamempLock），杜绝与 CPS / 游戏圈采集并发切号互踢。
 */
async function probeWechatMpSessionSmart(gameKey, expectedDisplayName = '') {
  return withGamempLock(async () => {
    const saved = loadMpSession(gameKey);
    if (saved?.token && saved?.storageState?.cookies?.length && saved.alive !== false) {
      const httpRes = await probeWechatMpSessionHttp(gameKey, expectedDisplayName);
      if (httpRes.ok) {
        return httpRes;
      }
      if (httpRes.needsHeadless) {
        console.log(`[wx-mp-http] ${expectedDisplayName || gameKey} ${httpRes.reason} -> 自动回退无头页面核验`);
        const browser = await ensureHeadlessBrowser();
        const hdRes = await probeWechatMpSessionHeadless(browser, gameKey, expectedDisplayName);
        if (hdRes.ok) return hdRes;
        if (hdRes.transient) return hdRes;
      } else if (httpRes.transient) {
        return httpRes;
      }
    }

    // 目标游戏自身 MP 会话不存在或已过期时，自动借用本机存活的同主体锚点会话零扫码跨游查审
    if (pickAliveMpAnchorSession(gameKey)) {
      const anchorRes = await probeWechatMpViaAnchorSwitch(gameKey, expectedDisplayName, {
        browserGetter: ensureHeadlessBrowser,
      });
      if (anchorRes.ok) {
        return anchorRes;
      }
      return anchorRes;
    }

    return { ok: false, alive: false, mode: 'http', reason: saved?.lastError || '本地暂无存活的微信 MP 会话' };
  });
}

async function resetHeadlessBrowser() {
  const old = headlessBrowser;
  headlessBrowser = null;
  if (old) {
    await old.close().catch(() => {});
  }
}

async function ensureHeadlessBrowser() {
  if (headlessBrowser && headlessBrowser.isConnected()) return headlessBrowser;
  if (headlessBrowserPromise) return headlessBrowserPromise;
  headlessBrowserPromise = (async () => {
    const opts = {
      headless: true,
      // 国内微信/抖音/快手/小红书/B站创作者后台一律直连，避免走本机系统代理导致分片上传卡死与触发异地风控
      args: ['--no-proxy-server', '--headless=new', '--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
    };
    if (fs.existsSync(CHROME_PATH)) opts.executablePath = CHROME_PATH;
    const browser = await chromium.launch(opts);
    browser.on('disconnected', () => {
      if (headlessBrowser === browser) headlessBrowser = null;
    });
    headlessBrowser = browser;
    return browser;
  })().finally(() => {
    headlessBrowserPromise = null;
  });
  return headlessBrowserPromise;
}

async function ensureWxInteractiveBrowser() {
  if (wxInteractiveBrowser && wxInteractiveBrowser.isConnected()) return wxInteractiveBrowser;
  const opts = {
    headless: HEADLESS,
    args: ['--no-proxy-server', '--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
  };
  if (fs.existsSync(CHROME_PATH)) opts.executablePath = CHROME_PATH;
  wxInteractiveBrowser = await chromium.launch(opts);
  wxInteractiveBrowser.on('disconnected', () => {
    wxInteractiveBrowser = null;
  });
  return wxInteractiveBrowser;
}

async function openIsolatedWechatContext(gameKey, { headless = false } = {}) {
  const browser = headless ? await ensureHeadlessBrowser() : await ensureWxInteractiveBrowser();
  const saved = loadMpSession(gameKey);
  const ctxOpts = {
    userAgent: normalizeChromeUserAgent(saved?.userAgent || DEFAULT_MAC_CHROME_UA),
    viewport: { width: 1360, height: 900 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
  };
  if (saved?.storageState?.cookies?.length) {
    ctxOpts.storageState = saved.storageState;
  }
  const ctx = await browser.newContext(ctxOpts);
  return { ctx, saved };
}

async function persistWxContextSession(ctx, gameKey, { displayName = '', token = '', snapshot = null, userAgent = '' } = {}) {
  try {
    const freshState = await ctx.storageState();
    const cookieTtl = summarizeWxCookieTtl(freshState);
    let ua = userAgent;
    if (!ua) {
      const p = ctx.pages()[0];
      if (p) ua = await p.evaluate(() => navigator.userAgent).catch(() => '');
    }
    return saveMpSession(gameKey, {
      displayName: displayName || snapshot?.account_name || '',
      token,
      userAgent: normalizeChromeUserAgent(ua),
      storageState: freshState,
      alive: true,
      consecutiveAuthFails: 0,
      lastAliveAt: Date.now(),
      cookieTtlSummary: cookieTtl.summary,
      lastError: '',
      lastSnapshot: snapshot || undefined,
    });
  } catch (err) {
    console.warn(`[wx-mp] 保存 ${gameKey} 会话 Cookie 失败: ${err.message}`);
    return null;
  }
}

async function pushWechatMpSyncToServer(gameKey, payload) {
  try {
    return await apiReq('POST', '/api/manage/releases/runner/wx-mp-sync', {
      runner_id: RUNNER_ID,
      game_key: gameKey,
      ...payload,
    });
  } catch (err) {
    console.warn(`[wx-mp] 同步 ${gameKey} 状态到云端失败: ${err.message}`);
    return null;
  }
}

async function apiReq(method, relPath, body) {
  const url = `${API.baseUrl}${relPath}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: API.authHeader,
        'Content-Type': 'application/json',
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    let json = {};
    try {
      json = JSON.parse(text);
    } catch {
      json = { ok: false, error: text.slice(0, 200) };
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${json.error || json.message || text.slice(0, 160)}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

async function sendHeartbeat() {
  try {
    await apiReq('POST', '/api/manage/releases/runner/heartbeat', {
      runner_id: RUNNER_ID,
      hostname: HOSTNAME,
      platforms: PLATFORMS,
      busy_job_id: getReportedBusyJobId(),
      version: RUNNER_VERSION,
    });
  } catch (err) {
    console.warn(`[runner] heartbeat warn: ${err.message}`);
  }
}

async function reportProgress(jobId, patch) {
  try {
    const res = await apiReq('POST', `/api/manage/releases/runner/jobs/${jobId}/progress`, {
      runner_id: RUNNER_ID,
      ...patch,
    });
    return res.job || null;
  } catch (err) {
    console.warn(`[runner] progress warn (job #${jobId}): ${err.message}`);
    return null;
  }
}

async function isJobCancelled(jobId) {
  try {
    const res = await apiReq('GET', `/api/manage/releases/jobs/${jobId}`);
    return res?.job?.status === 'cancelled';
  } catch {
    return false;
  }
}

async function ensureBrowserContext() {
  if (sharedContext) {
    try {
      // 检测 context 是否仍存活
      sharedContext.pages();
      return sharedContext;
    } catch {
      sharedContext = null;
    }
  }
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const opts = {
    headless: HEADLESS,
    viewport: { width: 1360, height: 900 },
    locale: 'zh-CN',
    args: [
      '--no-proxy-server',
      '--disable-blink-features=AutomationControlled',
      '--no-first-run',
      '--no-default-browser-check',
    ],
  };
  if (fs.existsSync(CHROME_PATH)) {
    opts.executablePath = CHROME_PATH;
  }
  sharedContext = await chromium.launchPersistentContext(PROFILE_DIR, opts);
  sharedContext.on('close', () => {
    sharedContext = null;
  });
  return sharedContext;
}

async function screenshotDataUrl(pageOrLocator, fullPage = false) {
  try {
    const buf =
      typeof pageOrLocator.screenshot === 'function'
        ? await pageOrLocator.screenshot({ type: 'jpeg', quality: 76, fullPage })
        : null;
    if (!buf) return '';
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * 在页面中精准定位官方二维码（登录码或管理员确认码）并截图为 Base64 PNG，供手机小程序直接展示扫码。
 */
async function captureOfficialQr(page) {
  // 优先直接抓取抖音 OAuth / 微信弹窗里的高清 base64 二维码图片（零压缩损失，极易识别）
  try {
    const directSrc = await page.evaluate(() => {
      const imgs = [...document.querySelectorAll('img')];
      for (const img of imgs) {
        const src = img.getAttribute('src') || '';
        if (!src.startsWith('data:image/')) continue;
        const r = img.getBoundingClientRect();
        const ratio = r.width / Math.max(1, r.height);
        if (r.width >= 110 && r.width <= 480 && r.height >= 110 && r.height <= 480 && ratio >= 0.75 && ratio <= 1.35) {
          return src;
        }
      }
      return '';
    });
    if (directSrc && directSrc.length > 500) {
      return directSrc;
    }
  } catch {}

  // 也扫描可见 iframe（如微信 MP 的 caas/qrcheck 扫码确认 iframe）内的二维码图片
  try {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;
      const frameEl = await frame.frameElement().catch(() => null);
      if (!frameEl) continue;
      const fBox = await frameEl.boundingBox().catch(() => null);
      if (!fBox || fBox.width < 120 || fBox.height < 120) continue;
      const qrImg = frame.locator('img[src*="qr"], img[src*="scan"], img[src^="data:image/"], canvas').first();
      if (await qrImg.isVisible({ timeout: 400 }).catch(() => false)) {
        const b = await qrImg.boundingBox().catch(() => null);
        if (b && b.width >= 100 && b.height >= 100) {
          const buf = await qrImg.screenshot({ type: 'png' }).catch(() => null);
          if (buf) return `data:image/png;base64,${buf.toString('base64')}`;
        }
      }
      if (/qrcheck/i.test(frame.url())) {
        const buf = await frameEl.screenshot({ type: 'png' }).catch(() => null);
        if (buf) return `data:image/png;base64,${buf.toString('base64')}`;
      }
    }
  } catch {}

  const selectors = [
    'img.login-qr-img',
    'img[src*="scanloginqrcode"]',
    'img[src*="qrcheck"]',
    'img[src*="getqrcode"]',
    'img[src*="qrcode"]',
    'img[src*="qr_code"]',
    '.login__type__container__scan__qrcode',
    '.weui-desktop-dialog__bd img',
    'img[alt*="二维码"]',
    'img.semi-image-img',
    '[class*="qrcode"] canvas',
    '[class*="qrcode"] img',
    '[class*="qr-code"] canvas',
    '[class*="qr-code"] img',
    '[class*="qr_code"] canvas',
    '[class*="qr_code"] img',
    '[class*="scan"] canvas',
    '[class*="scan"] img',
    '.weui-desktop-dialog img',
    '.weui-desktop-dialog canvas',
    '.semi-modal canvas',
    '.semi-modal img',
    '.arco-modal canvas',
    '.arco-modal img',
    'canvas',
  ];
  for (const sel of selectors) {
    try {
      const locs = page.locator(sel);
      const cnt = await locs.count();
      for (let i = 0; i < Math.min(cnt, 8); i++) {
        const el = locs.nth(i);
        if (!(await el.isVisible().catch(() => false))) continue;
        const imgReady = await el
          .evaluate((node) => node.tagName !== 'IMG' || (node.complete && node.naturalWidth >= 80))
          .catch(() => true);
        if (!imgReady) continue;
        const box = await el.boundingBox().catch(() => null);
        if (!box) continue;
        const ratio = box.width / Math.max(1, box.height);
        if (box.width >= 110 && box.width <= 460 && box.height >= 110 && box.height <= 460 && ratio >= 0.65 && ratio <= 1.55) {
          // 适度保留安静区白边（MP 登录页二维码下方紧贴提示字，用 12px 避免切到灰字）
          const pad = sel.includes('scanloginqrcode') || sel.includes('login__type__container__scan__qrcode') ? 12 : 20;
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
    } catch {}
  }
  // 兜底截当前可视弹窗/首屏
  const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}

async function waitForScanCompletion(page, jobId, opts) {
  const { stepText, scanHint, isDone, refreshQrCheck, timeoutMs = 240_000 } = opts;
  let lastQrPush = 0;
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await isJobCancelled(jobId)) {
      throw new Error('任务已被用户取消');
    }
    if (await isDone()) return true;

    if (Date.now() - lastQrPush > 15_000) {
      if (refreshQrCheck) await refreshQrCheck().catch(() => {});
      const qrData = await captureOfficialQr(page);
      await reportProgress(jobId, {
        status: 'awaiting_scan',
        step_text: stepText,
        scan_hint: scanHint,
        qr_image_data_url: qrData,
      });
      lastQrPush = Date.now();
    }
    await page.waitForTimeout(800);
  }
  throw new Error('等待手机扫码确认超时（4 分钟），请重新点击发起');
}

async function clickFirstVisible(page, selectors, timeout = 3000) {
  const deadline = Date.now() + Math.max(400, timeout);
  for (const sel of selectors) {
    try {
      const rem = Math.max(250, Math.min(timeout, deadline - Date.now()));
      const base = page.locator(sel);
      const vis = base.locator('visible=true');
      const cnt = await vis.count().catch(() => 0);
      if (cnt > 0) {
        for (let i = 0; i < Math.min(cnt, 10); i++) {
          const cand = vis.nth(i);
          const isDis = await cand
            .evaluate((el) => el.hasAttribute('disabled') || (el.className || '').toString().includes('disabled'))
            .catch(() => false);
          if (isDis) continue;
          if (await cand.isVisible().catch(() => false)) {
            await cand.click({ timeout: rem });
            return true;
          }
        }
      } else {
        const first = base.first();
        if (await first.isVisible({ timeout: Math.min(rem, 900) }).catch(() => false)) {
          const isDis = await first
            .evaluate((el) => el.hasAttribute('disabled') || (el.className || '').toString().includes('disabled'))
            .catch(() => false);
          if (!isDis) {
            await first.click({ timeout: rem });
            return true;
          }
        }
      }
    } catch {}
  }
  return false;
}

// ============================================================================
// 一、抖音开放平台执行器（developer.open-douyin.com）
// ============================================================================

async function scrapeDouyinSnapshot(page) {
  try {
    const text = await page.locator('body').innerText();
    const sectionBetween = (startLabel, endLabels) => {
      const idx = text.indexOf(startLabel);
      if (idx < 0) return '';
      let end = text.length;
      for (const el of endLabels) {
        const ei = text.indexOf(el, idx + startLabel.length);
        if (ei > idx && ei < end) end = ei;
      }
      return text.slice(idx, Math.min(end, idx + 420));
    };
    const pickVer = (sec) => {
      if (!sec || /暂无审核版本|暂无测试版本|暂无线上版本|待上传/.test(sec)) return '';
      const m = sec.match(/版本号[\s:：]*v?(\d+\.\d+\.\d+)/i) || sec.match(/\bv?(\d+\.\d+\.\d+)\b/);
      return m ? m[1] : '';
    };
    const onlineSec = sectionBetween('线上版本', ['审核版本', '测试版本']);
    const auditSec = sectionBetween('审核版本', ['测试版本']);
    const testSec = sectionBetween('测试版本', ['历史版本', '体验版本']);

    const onlineVer = pickVer(onlineSec);
    const auditVer = pickVer(auditSec);
    const expVer = pickVer(testSec);
    let auditLabel = '';
    if (auditSec && !/暂无审核版本/.test(auditSec)) {
      if (/审核通过|待发布/.test(auditSec)) auditLabel = '过审待发外网';
      else if (/审核不通过|审核驳回|未通过/.test(auditSec)) auditLabel = '审核被驳回';
      else if (/审核中|正在审核|审核版本/.test(auditSec)) auditLabel = '抖音审核中';
    }
    return {
      online_version: onlineVer || undefined,
      audit_version: auditVer || undefined,
      audit_status_label: auditLabel || undefined,
      exp_version: expVer || undefined,
    };
  } catch {
    return null;
  }
}

async function isDouyinOnboardingPage(page) {
  const u = page.url();
  if (/\/console\/info_complete|\/onboarding|\/register/i.test(u)) return true;
  const body = await page.locator('body').innerText().catch(() => '');
  return /入驻指引/.test(body) && /确认入驻|个人开发者入驻|企业入驻/.test(body);
}

async function clearDouyinCookies(context) {
  try {
    const cookies = await context.cookies();
    const keep = cookies.filter((c) => !/(douyin|bytedance|toutiao|snssdk)/i.test(c.domain || ''));
    await context.clearCookies();
    if (keep.length > 0) await context.addCookies(keep);
  } catch {}
}

async function isDouyinLoggedOut(page) {
  const u = page.url();
  if (/\/login\b|open\.douyin\.com\/platform\/oauth|passport\.|sso\/auth/i.test(u)) {
    return true;
  }
  const body = await page.locator('body').innerText().catch(() => '');
  if (/欢迎登录抖音开放平台|手机号登录|邮箱登录|其它登录方式|使用抖音账号登录/.test(body)) {
    return true;
  }
  // 抖音开放平台未登录直跳 /microapp/{appid}/version 时不会自动跳 /login，而是渲染空白内容 + 右上角蓝色「登录 | 注册」按钮
  const hasLoginHeaderBtn = await page
    .locator('a:has-text("登录"), button:has-text("登录"), text=登录 | 注册, text=登录注册')
    .first()
    .isVisible({ timeout: 600 })
    .catch(() => false);
  const hasConsoleContent = /版本管理|测试版本|开发版本|审核版本|线上版本|小游戏列表|我的应用|新建小游戏|全部应用/.test(body);
  if (hasLoginHeaderBtn && !hasConsoleContent) {
    return true;
  }
  return false;
}

async function openDouyinQrLoginPage(page) {
  const u = page.url();
  if (!/open\.douyin\.com\/platform\/oauth/i.test(u)) {
    if (!/developer\.open-douyin\.com\/login/i.test(u)) {
      await page.goto('https://developer.open-douyin.com/login?type=2', {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      });
      await page.waitForTimeout(2500);
    }
    // 抖音开放平台登录页默认展示手机号登录，点击底部「其它登录方式」下的抖音 🎵 图标进入官方抖音 App 扫码页
    const clickedIcon = await clickFirstVisible(
      page,
      [
        'xpath=//*[contains(text(),"其它登录方式")]/following::img[1]',
        'xpath=//*[contains(text(),"其他登录方式")]/following::img[1]',
        '.semi-dy-open-image img',
        'img.semi-dy-open-image-img',
        'text=抖音扫码登录',
        'text=抖音授权登录',
        'text=扫码登录',
      ],
      2500,
    );
    if (clickedIcon) {
      await page
        .waitForURL(/open\.douyin\.com\/platform\/oauth|passport|login_success/i, { timeout: 10_000 })
        .catch(() => {});
      await page.waitForTimeout(2200);
    }
  }
}

async function navigateToDouyinVersionPage(page, job) {
  const appId = job.app_id;
  // 抖音小游戏真实版本管理路由为 /game/{appId}/publish（已通过真机控制台实测确认）
  const directCandidates = [
    `https://developer.open-douyin.com/game/${encodeURIComponent(appId)}/publish`,
    `https://developer.open-douyin.com/microapp/${encodeURIComponent(appId)}/version`,
  ];

  const hasVersionUi = async (p) => {
    const u = p.url();
    if (/\/console(\?|$)/i.test(u)) return false;
    const t = await p.locator('body').innerText().catch(() => '');
    return (
      !/欢迎登录抖音开放平台|使用抖音账号登录|入驻指引/.test(t) &&
      /版本管理/.test(t) &&
      /(线上版本|审核版本|测试版本|提交审核)/.test(t)
    );
  };

  for (const url of directCandidates) {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(3500);
    if (await isDouyinLoggedOut(page)) return { page, loggedOut: true };
    if (await isDouyinOnboardingPage(page)) return { page, loggedOut: false };
    if (await hasVersionUi(page)) return { page, loggedOut: false };
  }

  // 兜底：从小游戏控制台列表点可见卡片（>> visible=true 规避隐藏 DOM 节点）→ 总览页点进入版本管理
  await page.goto('https://developer.open-douyin.com/console?type=2', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.waitForTimeout(3500);
  if (await isDouyinLoggedOut(page)) return { page, loggedOut: true };
  if (await isDouyinOnboardingPage(page)) return { page, loggedOut: false };

  const ctx = page.context();
  let targetPage = page;
  const clickGameSelectors = [
    `text=${appId} >> visible=true`,
    job.display_name ? `text=${job.display_name} >> visible=true` : '',
  ].filter(Boolean);

  for (const sel of clickGameSelectors) {
    const loc = page.locator(sel).first();
    if (await loc.isVisible({ timeout: 3000 }).catch(() => false)) {
      const [popup] = await Promise.all([
        ctx.waitForEvent('page', { timeout: 5000 }).catch(() => null),
        loc.click(),
      ]);
      targetPage = popup || page;
      await targetPage.waitForTimeout(3500);
      break;
    }
  }

  if (!(await hasVersionUi(targetPage))) {
    // 若在总览页 /game/{appId}/indexpage，直跳同路由前缀 /publish
    const m = targetPage.url().match(/(https:\/\/developer\.open-douyin\.com\/game\/[^/?#]+)/i);
    if (m) {
      await targetPage.goto(`${m[1]}/publish`, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
      await targetPage.waitForTimeout(3500);
    }
  }
  return { page: targetPage, loggedOut: false };
}

async function executeDouyinJob(page, job) {
  const appId = job.app_id;
  if (!appId) throw new Error(`游戏 ${job.display_name} 尚未配置抖音 AppID`);

  await reportProgress(job.id, {
    status: 'running',
    step_text: `正在检查抖音开放平台登录态（${job.display_name}）…`,
  });

  // 先访问控制台检测是否已登录（/console?type=2 未登录时稳定跳转 /login?type=2，避免 /microapp/.../version 假空白页）
  await page.goto('https://developer.open-douyin.com/console?type=2', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.waitForTimeout(3000);

  if (await isDouyinLoggedOut(page)) {
    await reportProgress(job.id, {
      status: 'running',
      step_text: '正在调出抖音官方 App 扫码登录二维码…',
    });
    await openDouyinQrLoginPage(page);
    await waitForScanCompletion(page, job.id, {
      stepText: '请使用「已绑定公司开发者主体」的抖音 App 扫码登录开放平台',
      scanHint: '注意：须使用已绑定「深圳幸运呱科技有限公司」开发者账号的抖音号扫码；若公司账号是用手机号注册的，请先在 Mac 执行一次 npm run runner:login 手机号登录',
      isDone: async () => !(await isDouyinLoggedOut(page)),
      refreshQrCheck: async () => {
        const expired = await page
          .locator('text=二维码已过期, text=已失效, text=点击刷新, text=重新获取')
          .first()
          .isVisible({ timeout: 500 })
          .catch(() => false);
        if (expired) {
          await clickFirstVisible(page, ['text=点击刷新', 'text=刷新', 'text=重新获取'], 1000);
          await page.waitForTimeout(1200);
        }
      },
    });
    await page.waitForTimeout(2500);
  }

  // 防呆拦截：如果登录进了未入驻的个人空号（/console/info_complete 入驻指引），立即清理误登 Cookie 并给出明确指引
  if (await isDouyinOnboardingPage(page)) {
    const shot = await screenshotDataUrl(page, false);
    await clearDouyinCookies(page.context());
    throw Object.assign(
      new Error(
        '当前扫码登录的抖音号未绑定公司开发者主体（进入了新账号「入驻指引」），已自动清理该误登会话。请先在 Mac 端用注册主体的手机号/邮箱登录一次保存登录态（或在抖音开放平台「账号设置」绑定当前抖音号后再扫码）。',
      ),
      { screenshot: shot },
    );
  }

  await reportProgress(job.id, {
    status: 'running',
    step_text: `已登录抖音开放平台，正在进入「${job.display_name}」版本管理页…`,
    qr_image_data_url: null,
  });

  const nav = await navigateToDouyinVersionPage(page, job);
  page = nav.page;
  if (nav.loggedOut) {
    throw new Error('进入版本管理页时登录态已失效，请重新点击发起并扫码登录');
  }
  if (await isDouyinOnboardingPage(page)) {
    const shot = await screenshotDataUrl(page, false);
    await clearDouyinCookies(page.context());
    throw Object.assign(
      new Error(
        '当前抖音账号未入驻「深圳幸运呱科技有限公司」主体（停留在「入驻指引」页），已自动清理误登会话。请用公司主体的手机号/邮箱在 Mac 浏览器登录一次即可长期免登。',
      ),
      { screenshot: shot },
    );
  }

  await reportProgress(job.id, {
    status: 'running',
    step_text: `已进入抖音版本管理页，正在读取实时状态…`,
    qr_image_data_url: null,
  });

  const snapshotBefore = await scrapeDouyinSnapshot(page);

  if (job.action === 'sync_status') {
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `已同步抖音后台三态（线上 ${snapshotBefore?.online_version || '未上线'} · 测试 ${snapshotBefore?.exp_version || '-'}）`,
      live_snapshot: snapshotBefore,
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'submit_audit') {
    const autoPublish = job.options?.auto_publish !== false;
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在定位测试版 v${job.version || ''} 并打开抖音提审表单…`,
    });

    // 第 1 步：在 /game/{appId}/publish 点击测试版卡片中的「提交审核」
    let clicked = false;
    if (job.version) {
      const cardBtn = page
        .locator(`xpath=//*[contains(text(), "${job.version}")]/ancestor::*[.//button[contains(., "提交审核")]][1]//button[contains(., "提交审核")]`)
        .first();
      if (await cardBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
        await cardBtn.click();
        clicked = true;
      }
    }
    if (!clicked) {
      clicked = await clickFirstVisible(page, [
        'button:has-text("提交审核")',
        'button:has-text("提审")',
        'a:has-text("提交审核")',
        '[role="button"]:has-text("提交审核")',
      ]);
    }
    if (!clicked) {
      const shot = await screenshotDataUrl(page, false);
      const visibleBtns = await page
        .evaluate(() =>
          [...document.querySelectorAll('button, a, [role="button"]')]
            .filter((el) => {
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .map((el) => (el.innerText || '').trim())
            .filter((t) => t && t.length <= 16)
            .slice(0, 14),
        )
        .catch(() => []);
      throw Object.assign(
        new Error(
          `在抖音页面 (${page.url().slice(0, 90)}) 未找到「提交审核」按钮。当前可见按钮: ${visibleBtns.join(' / ') || '无'}（可能当前已有审核中版本或尚未上传测试包）`,
        ),
        { screenshot: shot },
      );
    }

    // 第 2 步：等待跳入真实提审表单页 /game/{appId}/publish/submit?version=...
    await page.waitForURL(/\/publish\/submit/i, { timeout: 10_000 }).catch(() => {});
    await page.waitForTimeout(3000);

    await reportProgress(job.id, {
      status: 'running',
      step_text: autoPublish
        ? `已进入抖音提审表单，正在勾选「审核通过后，自动发布」并提交…`
        : `已进入抖音提审表单，正在确认提交审核…`,
    });

    // 若表单有更新说明文本框且为空，填入版本描述
    if (job.description) {
      try {
        const ta = page.locator('textarea >> visible=true').first();
        if (await ta.isVisible({ timeout: 1200 }).catch(() => false)) {
          const cur = await ta.inputValue().catch(() => '');
          if (!cur.trim()) await ta.fill(job.description.slice(0, 120));
        }
      } catch {}
    }

    // 第 3 步：精准勾选底部栏「审核通过后，自动发布」（兼容中英文逗号与 Semi Checkbox 结构）
    if (autoPublish) {
      const checkedAuto = await page
        .evaluate(() => {
          const inputs = [...document.querySelectorAll('input[type="checkbox"]')];
          for (const inp of inputs) {
            let cur = inp.parentElement;
            for (let depth = 0; depth < 5 && cur; depth++, cur = cur.parentElement) {
              const txt = (cur.innerText || '').trim();
              if (/审核通过后/.test(txt) && /自动发布/.test(txt)) {
                if (!inp.checked) {
                  cur.click();
                  if (!inp.checked) inp.click();
                }
                return { found: true, checked: Boolean(inp.checked) };
              }
            }
          }
          return { found: false, checked: false };
        })
        .catch(() => ({ found: false, checked: false }));

      if (!checkedAuto.found) {
        await clickFirstVisible(
          page,
          [
            'text=审核通过后，自动发布',
            'text=审核通过后自动发布',
            'label:has-text("自动发布")',
          ],
          1500,
        );
      }
      await page.waitForTimeout(500);
    }

    // 第 4 步：点击提审表单右下角蓝色主按钮「提交」（已实测 getByRole('button', { name: '提交', exact: true }) 精准触发 POST /bff_api_game/v1/versionPublish/AuditApp）
    const auditRespPromise = page
      .waitForResponse((res) => /versionPublish\/AuditApp/i.test(res.url()) && res.request().method() === 'POST', {
        timeout: 15_000,
      })
      .catch(() => null);

    let submitted = false;
    const exactSubmitBtn = page.getByRole('button', { name: '提交', exact: true }).first();
    if (await exactSubmitBtn.isVisible({ timeout: 3500 }).catch(() => false)) {
      await exactSubmitBtn.click();
      submitted = true;
    }
    if (!submitted) {
      submitted = await clickFirstVisible(
        page,
        [
          'button.semi-dy-open-button-primary:has-text("提交")',
          'button:has-text("提交")',
          'button:has-text("确认提交")',
          'button:has-text("提交审核")',
          '.semi-dy-open-modal button:has-text("确定")',
          '.semi-modal button:has-text("确定")',
        ],
        3500,
      );
    }
    if (!submitted) {
      const shot = await screenshotDataUrl(page, false);
      throw Object.assign(new Error('在抖音提审表单页未找到最终「提交」按钮（请查看现场截图）'), {
        screenshot: shot,
      });
    }

    await page.waitForTimeout(1800);

    // 若点击「提交」后还有二次确认弹窗，自动点「确定 / 确认 / 确认提交」
    await clickFirstVisible(
      page,
      [
        '.semi-dy-open-modal button:has-text("确认")',
        '.semi-dy-open-modal button:has-text("确定")',
        '.semi-modal button:has-text("确认")',
        '.semi-modal button:has-text("确定")',
        'button:has-text("确认提交")',
        'button:has-text("继续提交")',
      ],
      1800,
    );

    const auditResp = await auditRespPromise;
    if (auditResp) {
      try {
        const auditJson = await auditResp.json();
        const errCode = Number(auditJson?.err_no ?? auditJson?.code ?? auditJson?.status_code ?? 0);
        const errMsg = String(auditJson?.err_msg || auditJson?.message || auditJson?.msg || '');
        console.log(`[runner] Douyin AuditApp response: status=${auditResp.status()} errCode=${errCode} msg=${errMsg}`);
        if (errCode !== 0 && !/success|ok/i.test(errMsg)) {
          const shot = await screenshotDataUrl(page, false);
          throw Object.assign(
            new Error(`抖音官方提审接口返回错误 (${errCode}): ${errMsg || JSON.stringify(auditJson).slice(0, 180)}`),
            { screenshot: shot },
          );
        }
      } catch (e) {
        if (e && e.screenshot) throw e;
      }
    }

    await page.waitForTimeout(2000);

    // 若抖音弹出扫码/安全核验窗，停机中继给手机扫码确认（绝不绕过）
    const bodyAfter = await page.locator('body').innerText().catch(() => '');
    if (/请扫码|扫码验证|身份验证|安全验证/.test(bodyAfter)) {
      await waitForScanCompletion(page, job.id, {
        stepText: '抖音提审需要管理员扫码验证',
        scanHint: '请用抖音管理员账号扫码完成安全确认，确认后将自动完成提审',
        isDone: async () => {
          const t = await page.locator('body').innerText().catch(() => '');
          return !/请扫码|扫码验证|安全验证/.test(t) || /提交成功|审核中/.test(t);
        },
      });
    }

    // 第 5 步：严格验真！必须回到 /game/{appId}/publish 且确认「审核版本」确实已有在审版本，绝不报假成功！
    await page.waitForURL(/\/game\/[^/]+\/publish(\?|$|#)/i, { timeout: 10_000 }).catch(() => {});
    if (/\/publish\/submit/i.test(page.url())) {
      // 若接口成功但停在成功提示弹窗，点「知道了」或直跳 /publish 复查
      await clickFirstVisible(page, ['button:has-text("知道了")', 'button:has-text("返回")'], 1200);
      await page.waitForTimeout(1500);
    }
    if (/\/publish\/submit/i.test(page.url())) {
      await page.goto(`https://developer.open-douyin.com/game/${encodeURIComponent(appId)}/publish`, {
        waitUntil: 'domcontentloaded',
        timeout: 30_000,
      }).catch(() => {});
      await page.waitForTimeout(3000);
    }

    await page.waitForTimeout(2000);
    const snapshotAfter = await scrapeDouyinSnapshot(page);
    const bodyFinal = await page.locator('body').innerText().catch(() => '');
    const verifiedInAudit = Boolean(
      (snapshotAfter && snapshotAfter.audit_version) ||
        (/审核版本/.test(bodyFinal) && !/暂无审核版本/.test(bodyFinal)),
    );
    const shot = await screenshotDataUrl(page, false);
    if (!verifiedInAudit) {
      throw Object.assign(
        new Error('已点击提交，但刷新抖音版本管理页后「审核版本」仍显示「暂无审核版本」，请查看现场截图确认原因'),
        { screenshot: shot },
      );
    }

    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: autoPublish
        ? `抖音 v${job.version} 已真实提交审核（已勾选过审自动发外网）`
        : `抖音 v${job.version} 已真实提交审核`,
      live_snapshot: snapshotAfter || snapshotBefore,
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'undo_audit') {
    const clicked = await clickFirstVisible(page, ['button:has-text("撤回审核")', 'text=撤回审核']);
    if (!clicked) throw new Error('抖音后台未找到「撤回审核」按钮（当前可能无审核中版本）');
    await page.waitForTimeout(1200);
    await clickFirstVisible(page, ['.semi-dy-open-modal button:has-text("确定")', '.semi-dy-open-modal button:has-text("确认")', '.semi-modal button:has-text("确定")', '.arco-modal button:has-text("确定")', 'button:has-text("确认撤回")', 'button:has-text("确定")'], 2000);
    await page.waitForTimeout(2000);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `抖音 v${job.version} 已撤回审核`,
      live_snapshot: await scrapeDouyinSnapshot(page),
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'publish_full' || job.action === 'publish_gray') {
    const isGray = job.action === 'publish_gray';
    const clicked = await clickFirstVisible(
      page,
      isGray
        ? ['button:has-text("灰度发布")', 'text=灰度发布']
        : ['button:has-text("全量发布")', 'button:has-text("立即发布")', 'button:has-text("发布")'],
    );
    if (!clicked) {
      throw new Error(`抖音后台未找到「${isGray ? '灰度发布' : '发布'}」按钮（请确认版本是否已审核通过）`);
    }
    await page.waitForTimeout(1500);
    if (isGray && job.options?.gray_percent) {
      try {
        const inp = page.locator('input[type="number"], input[placeholder*="比例"]').first();
        if (await inp.isVisible({ timeout: 1500 }).catch(() => false)) {
          await inp.fill(String(job.options.gray_percent));
        }
      } catch {}
    }
    await clickFirstVisible(
      page,
      ['.semi-dy-open-modal button:has-text("确定")', '.semi-dy-open-modal button:has-text("确认发布")', '.semi-modal button:has-text("确定")', '.semi-modal button:has-text("确认发布")', '.arco-modal button:has-text("确定")', 'button:has-text("确认发布")', 'button:has-text("确定")'],
      2500,
    );
    await page.waitForTimeout(2500);
    const bodyAfter = await page.locator('body').innerText().catch(() => '');
    if (/请扫码|扫码验证|安全验证/.test(bodyAfter)) {
      await waitForScanCompletion(page, job.id, {
        stepText: '抖音发布需要管理员扫码确认',
        scanHint: '请用抖音管理员账号扫码确认发布上线',
        isDone: async () => {
          const t = await page.locator('body').innerText().catch(() => '');
          return !/请扫码|扫码验证|安全验证/.test(t);
        },
      });
    }
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: isGray
        ? `抖音 v${job.version} 已开启 ${job.options?.gray_percent || 10}% 灰度发布`
        : `抖音 v${job.version} 已全量发布上线`,
      live_snapshot: await scrapeDouyinSnapshot(page),
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'rollback') {
    const clicked = await clickFirstVisible(page, ['button:has-text("版本回退")', 'button:has-text("回滚")', 'text=回滚']);
    if (!clicked) throw new Error('抖音后台未找到「回滚 / 版本回退」按钮');
    await page.waitForTimeout(1200);
    await clickFirstVisible(page, ['.semi-modal button:has-text("确定")', '.arco-modal button:has-text("确定")', 'button:has-text("确认回滚")', 'button:has-text("确定")'], 2000);
    await page.waitForTimeout(2000);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: '抖音线上版本回滚已提交',
      live_snapshot: await scrapeDouyinSnapshot(page),
      result_screenshot_data_url: shot,
    });
  }
}

// ============================================================================
// 二、微信公众平台执行器（mp.weixin.qq.com）
// ============================================================================

async function scrapeWechatSnapshot(page) {
  return scrapeWechatMpVersionPage(page);
}

/**
 * 在当前游戏专属的隔离 BrowserContext 中确保微信公众平台处于已登录状态：
 *   1. 若本地已有该游戏的持久化 Cookie + token，先直连 getcodepage 验活（零扫码！）；
 *   2. 若未登录或已超时，才展示官方扫码页并推送 awaiting_scan 到小程序/Web；
 *   3. 扫码完成后立即把完整 storageState + token 持久化到 wx-mp-sessions/<gameKey>.json，供后续自动保活和发布复用。
 */
async function ensureWechatLoginForGame(ctx, page, job, savedSession) {
  const ensureQrMode = async () => {
    const hasScanQr = await page
      .locator('img[src*="scanloginqrcode"], .login__type__container__scan__qrcode')
      .first()
      .isVisible({ timeout: 1200 })
      .catch(() => false);
    if (!hasScanQr) {
      await clickFirstVisible(page, ['text=扫码登录', 'text=使用微信扫码登录', '.login__type__container__scan'], 1500);
      await page.waitForTimeout(1200);
    }
    await page
      .waitForFunction(
        () => {
          const imgs = [...document.querySelectorAll('img[src*="scanloginqrcode"], .login__type__container__scan__qrcode')];
          return imgs.some((img) => img.complete && img.naturalWidth >= 80);
        },
        { timeout: 10_000 },
      )
      .catch(() => {});
  };

  // 快路径：仅当本地独立会话仍标记存活时才直达版本管理页验活；已知过期的会话直接清 Cookie 进入官方扫码，省去 3~4s 无效跳转
  if (savedSession?.token && savedSession.alive !== false) {
    try {
      await page.goto(buildWechatVersionPageUrl(savedSession.token), { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForTimeout(2000);
      const auth = await isMpSessionLoggedIn(page);
      if (auth.ok) {
        const detected = await detectLoggedInWxGame(page);
        const mismatch = Boolean(detected.matched && job.game_key && detected.matched.gameKey !== job.game_key);
        if (!mismatch) {
          await persistWxContextSession(ctx, job.game_key, {
            displayName: job.display_name || detected.accountName,
            token: auth.token,
          });
          console.log(`[wx-mp] ✅ 命中「${job.display_name}」本地持久 Cookie，免扫码直达版本管理页！`);
          return { token: auth.token, anchorOnlyGameKey: '' };
        }
        console.warn(`[wx-mp] 本地会话账号不匹配（期望 ${job.display_name}，实得 ${detected.matched.displayName}），将清理该游戏会话重新扫码`);
      }
      markMpSessionExpired(job.game_key, auth.reason || 'Cookie 已过期');
      await ctx.clearCookies().catch(() => {});
    } catch {
      await ctx.clearCookies().catch(() => {});
    }
  } else if (savedSession) {
    await ctx.clearCookies().catch(() => {});
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(1800);

    let auth = await isMpSessionLoggedIn(page);
    if (!auth.ok) {
      await ensureQrMode();
      await waitForScanCompletion(page, job.id, {
        stepText: `请扫码确认「${job.display_name}」微信授权，确认后自动刷新进度`,
        scanHint: `长按或保存二维码用微信扫一扫，选择「${job.display_name}」确认一次即可同步全部游戏进度`,
        isDone: async () => (await isMpSessionLoggedIn(page)).ok,
        refreshQrCheck: async () => {
          await clickFirstVisible(page, ['text=刷新', 'text=重新加载', 'text=点击刷新'], 800);
        },
      });
      await reportProgress(job.id, {
        status: 'running',
        step_text: `已扫码确认，正在读取「${job.display_name}」最新审核与版本状态…`,
        scan_hint: '',
        qr_image_data_url: null,
      });
      await page.waitForTimeout(1200);
      auth = await isMpSessionLoggedIn(page);
    }

    if (!auth.ok || !auth.token) {
      throw new Error('微信授权确认未完成，未获取到有效状态');
    }

    // 登录完成后严格复核目标游戏名，防止误选其它小游戏后误发外网
    const detected = await detectLoggedInWxGame(page);
    const loggedBody = await page.locator('body').innerText().catch(() => '');
    const matchedTarget =
      (detected.matched && detected.matched.gameKey === job.game_key) ||
      !job.display_name ||
      loggedBody.includes(job.display_name);

    if (matchedTarget) {
      await persistWxContextSession(ctx, job.game_key, {
        displayName: job.display_name || detected.accountName,
        token: auth.token,
      });
      return { token: auth.token, anchorOnlyGameKey: '' };
    }

    // 如果顺手扫进了另一款工作室游戏，先替那款游戏保存存活锚点会话（绝不浪费）：
    // - 只读查审（sync_status）：直接用刚保存的锚点零二次扫码切号查目标游戏！
    // - 写操作（发布/撤审/回滚）：仍严守必须直接命中目标游戏，清空重扫。
    if (detected.matched) {
      await persistWxContextSession(ctx, detected.matched.gameKey, {
        displayName: detected.matched.displayName,
        token: auth.token,
      });
      if (job.action === 'sync_status') {
        console.log(`[wx-mp] 扫码命中同主体锚点「${detected.matched.displayName}」，免二次扫码自动切号读取「${job.display_name}」`);
        return { token: '', anchorOnlyGameKey: detected.matched.gameKey };
      }
      console.log(`[wx-mp] 顺手保存了「${detected.matched.displayName}」的独立会话，继续等待扫码目标「${job.display_name}」…`);
    }
    await ctx.clearCookies().catch(() => {});
  }

  throw new Error(`扫码确认的微信小游戏账号与目标「${job.display_name}」不一致，请重新点击并在微信里选择「${job.display_name}」`);
}

/**
 * 检查腾讯官方小游戏助手（@weadmin/minigame-helper）全局授权态：
 * - 若 24 小时全局授权仍有效，直接零扫码放行（~1.5s）；
 * - 若授权已过期，自动在无头浏览器打开官方 onboarding 页面，实时截取官方微信扫码二维码，
 *   以 awaiting_scan 推送到手机小程序/Web 弹窗供老板直接扫码确认；扫码成功后自动继续提审，
 *   不再以「未完成」草草失败或要求去 Mac 打开 localhost！
 */
async function ensureWxHelperLoggedInWithScan(job) {
  const resolved = resolveWxHelperWorkspace(job.game_key || job.app_id);
  if (!resolved) {
    return { ok: false, failureCode: 'not_found' };
  }

  let st = await getWxHelperStatus(resolved.gameKey, { autoStart: true, stopAfter: false }).catch(() => null);
  if (!st?.running) {
    return { ok: false, failureCode: 'service_unavailable' };
  }
  if (st.loggedIn) {
    if (!st.matchedAppId) {
      return { ok: false, failureCode: 'mismatch', workspaceDir: resolved.workspaceDir, gameKey: resolved.gameKey };
    }
    return { ok: true, scanned: false, workspaceDir: resolved.workspaceDir, gameKey: resolved.gameKey };
  }

  let onboardingUrl = st.onboardingUrl || '';
  if (!onboardingUrl) {
    const opened = await openWxHelperOnboarding(resolved.gameKey).catch(() => null);
    onboardingUrl = opened?.url || '';
  }
  if (!onboardingUrl) {
    return { ok: false, failureCode: 'service_unavailable', workspaceDir: resolved.workspaceDir, gameKey: resolved.gameKey };
  }

  await reportProgress(job.id, {
    status: 'running',
    step_text: '微信提审授权已过期，正在获取官方确认二维码…',
  });

  const launchOpts = {
    headless: true,
    args: ['--no-proxy-server', '--no-first-run', '--no-default-browser-check'],
  };
  if (fs.existsSync(CHROME_PATH)) {
    launchOpts.executablePath = CHROME_PATH;
  } else {
    launchOpts.channel = 'chrome';
  }

  const browser = await chromium.launch(launchOpts);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'zh-CN' });
    const page = await context.newPage();
    await page.goto(onboardingUrl, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await page.waitForTimeout(1500);

    const qrVisible = await page.locator('img.login-qr-img').first().isVisible({ timeout: 3000 }).catch(() => false);
    if (!qrVisible) {
      await clickFirstVisible(page, ['button:has-text("登录")', 'text=立即登录', 'text=微信登录'], 3000);
      await page.waitForTimeout(1500);
    }
    await page
      .waitForFunction(
        () => {
          const img = document.querySelector('img.login-qr-img');
          return Boolean(img && img.complete && img.naturalWidth >= 80);
        },
        { timeout: 12_000 },
      )
      .catch(() => {});

    const timeoutMs = 240_000;
    const started = Date.now();
    let lastQrPush = 0;
    let lastStatusCheck = 0;

    while (Date.now() - started < timeoutMs) {
      if (await isJobCancelled(job.id)) {
        throw new Error('任务已被用户取消，本次未提审');
      }

      const qrStillOpen = await page.locator('img.login-qr-img').first().isVisible({ timeout: 300 }).catch(() => false);
      const shouldCheckAuth = !qrStillOpen || Date.now() - lastStatusCheck >= 2500;
      if (shouldCheckAuth) {
        lastStatusCheck = Date.now();
        const cur = await getWxHelperStatus(resolved.gameKey, { autoStart: false, stopAfter: false }).catch(() => null);
        if (cur?.loggedIn) {
          if (!cur.matchedAppId) {
            throw new Error('扫码确认的应用与目标游戏不一致，已拦截未提审');
          }
          console.log(`[wx-helper] ✅ 手机扫码授权成功 (${resolved.displayName})，自动继续提交审核`);
          return { ok: true, scanned: true, workspaceDir: resolved.workspaceDir, gameKey: resolved.gameKey };
        }
      }

      if (Date.now() - lastQrPush >= 15_000) {
        const expired = await page
          .locator('text=二维码已过期, text=已失效, text=点击刷新, text=重新获取, .login-qr-refresh')
          .first()
          .isVisible({ timeout: 400 })
          .catch(() => false);
        if (expired) {
          await clickFirstVisible(page, ['.login-qr-refresh', 'text=点击刷新', 'text=重新获取', 'text=刷新'], 1500);
          await page.waitForTimeout(1200);
        } else if (!qrStillOpen) {
          await clickFirstVisible(page, ['button:has-text("登录")', 'text=微信登录'], 1500);
          await page.waitForTimeout(1200);
        }
        const qrData = await captureOfficialQr(page);
        await reportProgress(job.id, {
          status: 'awaiting_scan',
          step_text: '请扫码确认微信授权，确认后自动继续提审',
          scan_hint: '长按或保存二维码用微信扫一扫，确认一次后全部游戏约24小时无需重复扫码',
          qr_image_data_url: qrData,
        });
        lastQrPush = Date.now();
      }
      await page.waitForTimeout(900);
    }
    throw new Error('等待微信扫码确认超时（4分钟），本次未提审，请重新点击发起');
  } catch (err) {
    if (resolved.gameKey !== 'petTower') {
      await stopWxHelperWorkspace(resolved.workspaceDir).catch(() => {});
    }
    throw err;
  } finally {
    await browser.close().catch(() => {});
  }
}

async function executeWechatJob(job) {
  // 0. sync_feedback：纯 HTTP 复用持久化 MP Cookie 极速拉取微信游戏圈帖子/评论 + TapTap 公网评价
  if (job.action === 'sync_feedback') {
    const syncAll = Boolean(job.options?.sync_all_games);
    await reportProgress(job.id, {
      status: 'running',
      step_text: syncAll
        ? '正在用已保存的微信 MP 会话批量拉取全游微信游戏圈与 TapTap 评价…'
        : `正在拉取「${job.display_name}」微信游戏圈与 TapTap 评价…`,
    });
    const summary = await syncFeedbackForSavedWechatGames({
      targetGameKey: syncAll ? '' : job.game_key,
      verbose: true,
      waitIfBusy: true,
      fastInteractive: syncAll,
      onProgress: async (done, total, currentName) => {
        if (done === 1 || done === total || done % 4 === 0) {
          await reportProgress(job.id, {
            status: 'running',
            step_text: `正在拉取微信游戏圈（${done}/${total}：${currentName}）…`,
          });
        }
      },
    });
    const outcome = summarizeFeedbackSyncOutcome(summary);
    await reportProgress(job.id, {
      status: outcome.status,
      step_text: outcome.step_text,
      error_message: outcome.error_message,
    });
    return;
  }

  // 普通刷新优先用已有 MP 会话或共享锚点零扫码直查真实审核三态；
  // 若全部 MP 会话均已过期：
  //   - 用户在小程序/Web 主动发起（或 force_mp_login=true）：自动切入手机端官方二维码授权弹窗，扫 1 次即恢复全 16 游审核与版本同步；
  //   - 后台构建上报自动同步（source=cli）：静默回退助手查开发版，绝不弹扫码打扰用户。
  if (job.action === 'sync_status') {
    const allowInteractiveScan = shouldOfferInteractiveWechatScan(job);
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在刷新「${job.display_name}」微信审核与版本状态…`,
    });
    const probed = await probeWechatMpSessionSmart(job.game_key, job.display_name).catch(() => null);
    if (probed?.ok && probed.alive && probed.snapshot) {
      const s = probed.snapshot;
      const summary = [
        s.online_version ? `线上 v${s.online_version}` : '',
        s.audit_status_label ? `审核:${s.audit_status_label}${s.audit_version ? ` v${s.audit_version}` : ''}` : '无在审版本',
        s.exp_version ? `草稿 v${s.exp_version}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      await reportProgress(job.id, {
        status: 'succeeded',
        step_text: `已同步微信版本状态（${summary || '已就绪'}）`,
        live_snapshot: { ...s, sync_source: 'mp_session' },
      });
      return;
    }
    console.log(
      `[wx-mp] ${job.display_name} 未取得实时快照 (${probed?.reason || '无可用MP会话'})${allowInteractiveScan ? '，自动推送手机扫码授权' : '，尝试助手静默同步开发版'}`,
    );

    if (!allowInteractiveScan) {
      const helperRes = await syncWechatStatusViaHelper(job).catch(() => null);
      if (helperRes?.available && helperRes.ok) {
        const expVer = helperRes.live_snapshot?.exp_version || '';
        return reportProgress(job.id, {
          status: 'succeeded',
          step_text: `已同步开发版${expVer ? ` v${expVer}` : ''}（微信审核状态待在手机端刷新授权后同步）`,
          live_snapshot: helperRes.live_snapshot,
        });
      }
      const failure = wxHelperFailureSnapshot(helperRes);
      await pushWechatMpSyncToServer(job.game_key, failure);
      return reportProgress(job.id, {
        status: 'failed',
        step_text: '本次未取得微信版本信息',
        error_message: failure.error,
        live_snapshot: failure,
      });
    }
    // allowInteractiveScan === true：自动下落进入下方官方微信扫码授权流程，直接把高清二维码推送到手机弹窗！
  }

  // 提审单通道、单次执行。若 24h 授权过期，实时推送官方二维码到手机端扫码确认后再自动提审；未知回执终结，不在网页重放。
  if (job.action === 'submit_audit') {
    if (!wxJobTarget(job)) {
      throw new Error('微信提审目标版本缺失或不一致，未提审');
    }
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在核对「${job.display_name}」v${job.version} 微信提审授权…`,
    });
    const auth = await ensureWxHelperLoggedInWithScan(job);
    if (!auth.ok) {
      if (auth.workspaceDir && auth.gameKey !== 'petTower') {
        await stopWxHelperWorkspace(auth.workspaceDir).catch(() => {});
      }
      throw new Error(wxHelperAuditFailureMessage({ available: false, failureCode: auth.failureCode }));
    }
    try {
      await reportProgress(job.id, {
        status: 'running',
        step_text: `正在提交「${job.display_name}」v${job.version} 审核…`,
        qr_image_data_url: null,
        scan_hint: '',
      });
      const result = await submitWechatAuditViaHelper(job).catch(() => null);
      if ((result?.available === false || result?.ok === false) && !result.needs_review) {
        throw new Error(wxHelperAuditFailureMessage(result));
      }
      const progress = wxWriteProgress(job, null, result?.live_snapshot, result);
      await reportProgress(job.id, progress);
      if (auth.scanned) {
        // 本次扫码已刷新全局 macOS Keychain 授权，后台重启保活锚点以同步恢复全部 16 款游戏
        const anchorWs = resolveWxHelperWorkspace('petTower')?.workspaceDir;
        if (anchorWs && anchorWs !== auth.workspaceDir) {
          stopWxHelperWorkspace(anchorWs)
            .then(() => keepaliveAllBoundGames())
            .catch(() => {});
        }
      }
      return progress;
    } finally {
      if (auth.workspaceDir && auth.gameKey !== 'petTower') {
        await stopWxHelperWorkspace(auth.workspaceDir).catch(() => {});
      }
    }
  }

  const target = wxJobTarget(job);
  if (job.action !== 'sync_status' && !target) {
    throw new Error('微信操作目标版本缺失或不一致，已停止');
  }
  // 3. 打开该游戏专属隔离 BrowserContext（sync_status 用无头截取高清官方二维码，不抢 Mac 桌面焦点；写操作保留可视窗）
  const { ctx, saved } = await openIsolatedWechatContext(job.game_key, { headless: job.action === 'sync_status' });
  const page = await ctx.newPage();
  let writeAttempted = false;
  try {
    await reportProgress(job.id, {
      status: 'running',
      step_text: saved?.alive
        ? `正在进入「${job.display_name}」微信版本管理…`
        : `微信授权已过期，正在获取「${job.display_name}」官方扫码二维码…`,
    });

    const loginRes = await ensureWechatLoginForGame(ctx, page, job, saved);
    if (job.action === 'sync_status' && loginRes.anchorOnlyGameKey) {
      // 用户扫码时选了同主体其它游戏，已保存为全游共享锚点，立刻零二次扫码切号读取目标游戏状态！
      const probedAfterScan = await probeWechatMpSessionSmart(job.game_key, job.display_name).catch(() => null);
      if (!probedAfterScan?.ok || !probedAfterScan.snapshot) {
        throw new Error(`已恢复微信授权，但读取「${job.display_name}」版本状态失败，请重试`);
      }
      const s = probedAfterScan.snapshot;
      const summary = [
        s.online_version ? `线上 v${s.online_version}` : '',
        s.audit_status_label ? `审核:${s.audit_status_label}${s.audit_version ? ` v${s.audit_version}` : ''}` : '无在审版本',
        s.exp_version ? `草稿 v${s.exp_version}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      await reportProgress(job.id, {
        status: 'succeeded',
        step_text: `已同步微信版本状态（${summary || '已就绪'}）`,
        live_snapshot: { ...s, sync_source: 'mp_session' },
      });
      setTimeout(() => void pollSavedWechatMpSessions({ verbose: true }).catch(() => {}), 1500);
      return;
    }

    const token = loginRes.token;
    const versionPageUrl = buildWechatVersionPageUrl(token);
    if (!page.url().includes('/wxamp/wacodepage/getcodepage')) {
      await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    }
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    await waitForWechatVersionPageReady(page, 12_000);

    await reportProgress(job.id, {
      status: 'running',
      step_text: `已进入微信「${job.display_name}」版本管理页…`,
      qr_image_data_url: null,
    });

    const snapshotBefore = await scrapeWechatSnapshot(page);
    await persistWxContextSession(ctx, job.game_key, {
      displayName: job.display_name,
      token,
      snapshot: snapshotBefore,
    });

    if (job.action === 'sync_status') {
      if (!snapshotBefore?.session_alive) throw new Error('未取得微信版本管理快照');
      const shot = await screenshotDataUrl(page, false);
      const s = snapshotBefore || {};
      const summary = [
        s.online_version ? `线上 v${s.online_version}` : '',
        s.audit_status_label ? `审核:${s.audit_status_label}${s.audit_version ? ` v${s.audit_version}` : ''}` : '无在审版本',
        s.exp_version ? `草稿 v${s.exp_version}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      await reportProgress(job.id, {
        status: 'succeeded',
        step_text: `已同步微信版本状态（${summary || '已就绪'}）`,
        live_snapshot: { ...snapshotBefore, sync_source: 'mp_session' },
        result_screenshot_data_url: shot,
      });
      // 刚扫码恢复了存活锚点，后台顺手刷新其余在审游戏（免二次扫码）
      setTimeout(() => void pollSavedWechatMpSessions({ verbose: true }).catch(() => {}), 1500);
      return;
    }

    const waitForWechatConfirmQr = async (targetPage, stepTitle, hint, { initialWaitMs = 2200 } = {}) => {
      const hasQr = async () => {
        const t = await targetPage.locator('body').innerText().catch(() => '');
        if (/请使用.*微信扫|扫码确认|扫码验证|扫描二维码|身份验证|安全验证|用微信扫一扫|请扫码/.test(t)) {
          return true;
        }
        const qrImg = await targetPage
          .locator('.weui-desktop-dialog img[src*="qr"], img[src*="qrcheck"], img[src*="scanloginqrcode"]')
          .locator('visible=true')
          .first()
          .isVisible({ timeout: 300 })
          .catch(() => false);
        if (qrImg) return true;
        // 检查微信 MP 扫码验证 iframe（caas/qrcheck）是否可见弹出
        for (const fr of targetPage.frames()) {
          if (fr === targetPage.mainFrame()) continue;
          const fe = await fr.frameElement().catch(() => null);
          if (!fe) continue;
          const fb = await fe.boundingBox().catch(() => null);
          if (!fb || fb.width < 140 || fb.height < 140) continue;
          if (/qrcheck/i.test(fr.url())) {
            const ft = await fr.locator('body').innerText().catch(() => '');
            if (/扫码|二维码|验证|确认/.test(ft)) return true;
          }
        }
        return false;
      };
      // 主动轮询等待微信弹出扫码框（发布点击提交后通常 1~4 秒才弹出 caas/qrcheck）
      const waitEnd = Date.now() + Math.max(800, initialWaitMs);
      let detected = false;
      while (Date.now() < waitEnd) {
        if (await hasQr()) {
          detected = true;
          break;
        }
        await targetPage.waitForTimeout(400);
      }
      if (detected) {
        await waitForScanCompletion(targetPage, job.id, {
          stepText: stepTitle,
          scanHint: hint,
          isDone: async () => !(await hasQr()),
          refreshQrCheck: async () => {
            await clickFirstVisible(targetPage, ['.weui-desktop-dialog text=刷新', 'text=点击刷新', 'text=重新加载'], 600);
          },
        });
        // 扫码确认通过的瞬间立刻清掉手机端二维码并切换为「处理中」，不等后续页面重载，让手机端秒级跳转！
        await reportProgress(job.id, {
          status: 'running',
          step_text: '扫码提示已关闭，正在核验微信后台结果…',
          scan_hint: '',
          qr_image_data_url: null,
        });
        await targetPage.waitForTimeout(1200);
        return true;
      }
      return false;
    };

    if (job.action !== 'rollback' && exactWxVersion(snapshotBefore?.audit_version) !== target) {
      throw new Error(`微信审核区与目标 v${target} 不一致，未执行操作`);
    }
    const finishWrite = async (after, shot) => {
      const patch = wxWriteProgress(job, snapshotBefore, after);
      return reportProgress(job.id, { ...patch, result_screenshot_data_url: shot });
    };

    if (job.action === 'undo_audit') {
      if (snapshotBefore.audit_status_label !== '微信审核中') throw new Error('目标版本不在审核中，未撤审');
      const testBox = page.locator('.code_version_test').first();
      let clicked = false;
      const directUndo = testBox.getByText('撤回审核', { exact: true }).locator('visible=true').first();
      if (await directUndo.isVisible({ timeout: 1200 }).catch(() => false)) {
        writeAttempted = true;
        await directUndo.click();
        clicked = true;
      }

      // 微信 MP 审核中版本的「撤回审核」收纳在「详情」右侧向下箭头下拉菜单（.arrowBtn）中，先展开下拉再点菜单项
      if (!clicked) {
        const arrowBtn = testBox
          .locator('.arrowBtn button, .weui-desktop-operation-group_default button, .icon_arrow_down_white')
          .locator('visible=true')
          .first();
        if (await arrowBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
          await arrowBtn.scrollIntoViewIfNeeded().catch(() => {});
          await arrowBtn.click();
          await page.waitForTimeout(450);
          const menuUndo = testBox
            .locator('.weui-desktop-dropdown__list-ele:has-text("撤回审核"), .weui-desktop-dropdown-menu :text-is("撤回审核")')
            .locator('visible=true')
            .first();
          if (await menuUndo.isVisible({ timeout: 2500 }).catch(() => false)) {
            writeAttempted = true;
            await menuUndo.click();
            clicked = true;
          }
        }
      }

      if (!clicked) {
        const shot = await screenshotDataUrl(page, false);
        throw Object.assign(new Error('微信审核区未找到「撤回审核」按钮（展开详情下拉菜单后仍不可见，请查看现场截图）'), { screenshot: shot });
      }

      // 微信 MP 点击「撤回审核」后会弹出确认框，需点击「确定/确认撤回」才进入扫码或提交撤审
      await page.waitForTimeout(800);
      await clickFirstVisible(
        page,
        [
          '.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确定")',
          '.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确认撤回")',
          '.weui-desktop-dialog button:has-text("确定")',
          'button:has-text("确认撤回")',
        ],
        2500,
      );
      await waitForWechatConfirmQr(page, '撤回审核需管理员扫码确认', '请用管理员微信扫码确认撤回审核');
      await page.waitForTimeout(1000);
      const beforeReloadShot = await screenshotDataUrl(page, false);

      await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
      await waitForWechatVersionPageReady(page, 12_000);
      const snapAfter = await scrapeWechatSnapshot(page);
      const shot = await screenshotDataUrl(page, false);
      await persistWxContextSession(ctx, job.game_key, { displayName: job.display_name, token, snapshot: snapAfter });

      return finishWrite(snapAfter ? { ...snapAfter, sync_source: 'mp_session' } : snapAfter, shot || beforeReloadShot);
    }

    if (job.action === 'publish_full' || job.action === 'publish_gray') {
      const isGray = job.action === 'publish_gray';
      const targetPubVer = target;
      const pct = job.options?.gray_percent;
      if (isGray && (!Number.isInteger(pct) || pct < 1 || pct > 99)) {
        throw new Error('灰度比例无效，未执行发布');
      }

      if (!snapshotBefore?.audit_version || snapshotBefore.audit_status_label !== '过审待发外网') {
        const shot = await screenshotDataUrl(page, false);
        throw Object.assign(
          new Error(
            `微信后台当前没有「过审待发布」的版本（线上=${snapshotBefore?.online_version || '无'}，审核区=${snapshotBefore?.audit_status_label || '无'}${snapshotBefore?.audit_version ? ` v${snapshotBefore.audit_version}` : ''}），已自动同步最新状态`,
          ),
          { screenshot: shot },
        );
      }

      await reportProgress(job.id, {
        status: 'running',
        step_text: `已定位过审版 v${targetPubVer}，正在点击「提交发布」打开微信发布确认弹窗…`,
      });

      // 1. 真实 Playwright 鼠标点击审核区绿色的「提交发布」按钮（灰度发布亦由此打开《发布线上版本》弹窗选择分阶段发布）
      const testBox = page.locator('.code_version_test').first();
      let pubBtn = testBox
        .locator('button.weui-desktop-btn_primary', { hasText: isGray ? '分阶段发布' : '提交发布' })
        .locator('visible=true')
        .first();
      if (!(await pubBtn.isVisible({ timeout: 2500 }).catch(() => false))) {
        pubBtn = testBox
          .locator('button.weui-desktop-btn_primary', { hasText: '提交发布' })
          .locator('visible=true')
          .first();
      }
      if (!(await pubBtn.isVisible({ timeout: 2500 }).catch(() => false))) {
        pubBtn = page
          .locator('button.weui-desktop-btn_primary', { hasText: isGray ? '分阶段发布' : '提交发布' })
          .locator('visible=true')
          .first();
      }
      if (!(await pubBtn.isVisible({ timeout: 1500 }).catch(() => false))) {
        throw new Error(`微信未找到「${isGray ? '分阶段发布/提交发布' : '提交发布'}」按钮`);
      }
      await pubBtn.scrollIntoViewIfNeeded().catch(() => {});
      await pubBtn.click();

      // 2. 显式等待微信《发布线上版本》弹窗（若先弹出评测提醒则点「继续发布」，最终仍由管理员扫码确认）
      const pubModal = page
        .locator('.weui-desktop-dialog__wrp:has-text("发布线上版本"), .weui-desktop-dialog:has-text("发布线上版本")')
        .locator('visible=true')
        .first();
      const continueModalBtn = page
        .locator('.weui-desktop-dialog__wrp button:has-text("我知道了，继续发布"), .weui-desktop-dialog__wrp button:has-text("继续发布")')
        .locator('visible=true')
        .first();

      const pubModalDeadline = Date.now() + 12_000;
      let pubModalVisible = false;
      while (Date.now() < pubModalDeadline) {
        if (await continueModalBtn.isVisible({ timeout: 300 }).catch(() => false)) {
          await continueModalBtn.click();
          await page.waitForTimeout(800);
          continue;
        }
        if (await pubModal.isVisible({ timeout: 300 }).catch(() => false)) {
          pubModalVisible = true;
          break;
        }
        await page.waitForTimeout(400);
      }

      if (pubModalVisible) {
        if (isGray) {
          if (!await clickFirstVisible(pubModal, ['label:has-text("分阶段发布")', 'text=分阶段发布'], 1500)) {
            throw new Error('未确认灰度选项');
          }
          await page.waitForTimeout(400);
          const inp = pubModal.locator('input[type="number"], input[placeholder*="比例"]').locator('visible=true').first();
          if (!await inp.isVisible({ timeout: 1500 }).catch(() => false)) throw new Error('未确认灰度比例输入框');
          await inp.fill(String(pct));
        }
        // 精准点击《发布线上版本》弹窗里的绿色「提交」主按钮！
        const submitPubBtn = pubModal
          .locator('button.weui-desktop-btn_primary:has-text("提交"), button:has-text("提交")')
          .locator('visible=true')
          .first();
        if (!await submitPubBtn.isVisible({ timeout: 3000 }).catch(() => false)) throw new Error('无法确认发布提交按钮');
        writeAttempted = true;
        await submitPubBtn.click();
      } else {
        throw new Error('未确认微信发布弹窗');
      }

      // 3. 若提交后仍有二次确认提示窗（「我知道了，继续发布」/「继续发布」），点过后进入管理员扫码确认
      await page.waitForTimeout(900);
      await clickFirstVisible(
        page,
        [
          '.weui-desktop-dialog__wrp button:has-text("我知道了，继续发布")',
          '.weui-desktop-dialog__wrp button:has-text("继续发布")',
          '.weui-desktop-dialog__wrp button:has-text("确认发布")',
        ],
        1500,
      );

      // 4. 主动等待 6 秒捕获微信强制弹出的管理员发布确认二维码（caas/qrcheck iframe），立即中继给手机扫码！
      await waitForWechatConfirmQr(
        page,
        `微信${isGray ? '灰度' : '全量'}发外网 v${targetPubVer} 需管理员扫码确认`,
        `请用「${job.display_name}」管理员微信扫描官方发布二维码，结果以平台回读为准`,
        { initialWaitMs: 6000 },
      );

      await page.waitForLoadState('networkidle', { timeout: 3_500 }).catch(() => {});
      await page.waitForTimeout(800);
      const modalShotBeforeReload = await screenshotDataUrl(page, false);

      // 导航失败不能继续读取旧页面作为成功证据。
      await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await waitForWechatVersionPageReady(page, 10_000);
      const snapAfter = await scrapeWechatSnapshot(page);
      const versionShot = await screenshotDataUrl(page, false);
      await persistWxContextSession(ctx, job.game_key, { displayName: job.display_name, token, snapshot: snapAfter });

      return finishWrite(snapAfter ? { ...snapAfter, sync_source: 'mp_session' } : snapAfter, versionShot || modalShotBeforeReload);
    }

    if (job.action === 'rollback') {
      const old = exactWxVersion(snapshotBefore?.online_version);
      if (!old || old === target) {
        throw new Error('微信当前线上版本或回退目标不明确，未执行回退');
      }
      const clicked = await clickFirstVisible(page, ['button:has-text("版本回退")', 'text=版本回退']);
      if (!clicked) throw new Error('微信后台未找到「版本回退」按钮');
      await page.waitForTimeout(1000);
      writeAttempted = true;
      await clickFirstVisible(
        page,
        [
          '.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确定")',
          '.weui-desktop-dialog button.weui-desktop-btn_primary:has-text("确认回退")',
          '.weui-desktop-dialog button:has-text("确定")',
          'button:has-text("确认回退")',
        ],
        2500,
      );
      await waitForWechatConfirmQr(page, '微信版本回退需管理员扫码确认', '请用管理员微信扫码完成回退');
      await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await waitForWechatVersionPageReady(page, 10_000);
      const snapAfter = await scrapeWechatSnapshot(page);
      const shot = await screenshotDataUrl(page, false);
      await persistWxContextSession(ctx, job.game_key, { displayName: job.display_name, token, snapshot: snapAfter });
      return finishWrite(snapAfter ? { ...snapAfter, sync_source: 'mp_session' } : snapAfter, shot);
    }
  } catch (err) {
    if (writeAttempted) {
      return reportProgress(job.id, wxWriteProgress(job, null, null));
    }
    if (err && !err.screenshot) {
      err.screenshot = await screenshotDataUrl(page, false);
    }
    throw err;
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function processJob(job) {
  busyJobId = job.id;
  console.log(`[runner] ▶ Claimed job #${job.id}: ${job.platform} ${job.game_key} (${job.display_name}) action=${job.action} v${job.version}`);
  let page = null;
  const ensurePage = async () => {
    if (!page) {
      const ctx = await ensureBrowserContext();
      page = await ctx.newPage();
    }
    return page;
  };
  try {
    if (job.platform === 'douyin') {
      await executeDouyinJob(await ensurePage(), job);
    } else {
      const result = await executeWechatJob(job);
      if (result?.status === 'needs_review' || result?.status === 'failed' || result === null) {
        console.warn(`[runner] Job #${job.id}: ${result?.status || '未收到进度回执'}`);
        return;
      }
    }
    console.log(`[runner] ✅ Job #${job.id} completed!`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[runner] ❌ Job #${job.id} failed: ${msg}`);
    let shot = err && err.screenshot ? err.screenshot : '';
    if (!shot && page) {
      shot = await screenshotDataUrl(page, false);
    }
    await reportProgress(job.id, {
      status: 'failed',
      step_text: '执行未完成',
      error_message: msg,
      qr_image_data_url: null,
      result_screenshot_data_url: shot || null,
    });
  } finally {
    if (page) await page.close().catch(() => {});
    busyJobId = null;
    await sendHeartbeat();
  }
}

async function runInteractiveDouyinLogin(resetDouyin = false) {
  console.log('══════════════════════════════════════════════════════════════');
  console.log('🔐 LuckyGua 抖音开放平台登录初始化模式');
  console.log(`   Profile: ${PROFILE_DIR}`);
  console.log('   请在弹出的 Chrome 窗口用「深圳幸运呱科技有限公司」对应的手机号/邮箱登录。');
  console.log('   登录进入小游戏控制台后，脚本会自动保存持久化登录态并退出！');
  console.log('══════════════════════════════════════════════════════════════');
  const ctx = await ensureBrowserContext();
  if (resetDouyin) {
    await clearDouyinCookies(ctx);
    console.log('🧹 已清理上次误登的未入驻抖音会话 Cookie');
  }
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto('https://developer.open-douyin.com/login?type=2', {
    waitUntil: 'domcontentloaded',
    timeout: 30_000,
  });
  await page.bringToFront().catch(() => {});

  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(2000);
    const u = page.url();
    const out = await isDouyinLoggedOut(page);
    const onboarding = await isDouyinOnboardingPage(page);
    if (!out && !onboarding && /developer\.open-douyin\.com/i.test(u)) {
      console.log(`✅ 检测到抖音开放平台已登录成功！当前页: ${u}`);
      // 顺便探测灵宠消消塔版本管理页真实 URL 与按钮结构（只读不点击提审）
      const probeJob = { app_id: 'tt64d6126bfab7cc5502', display_name: '灵宠消消塔', version: '2.21.0' };
      const nav = await navigateToDouyinVersionPage(page, probeJob);
      const vp = nav.page;
      await vp.waitForTimeout(2500);
      await vp.screenshot({ path: '/tmp/dy_logged_in_version_page.png' }).catch(() => {});
      const domSummary = await vp
        .evaluate(() => ({
          url: location.href,
          title: document.title,
          buttons: [...document.querySelectorAll('button, a, [role="button"]')]
            .map((el) => (el.innerText || '').trim())
            .filter((t) => t && t.length <= 24)
            .slice(0, 40),
          textPreview: (document.body?.innerText || '').replace(/\s+/g, ' ').slice(0, 1200),
        }))
        .catch(() => null);
      fs.writeFileSync('/tmp/dy_logged_in_dom.json', JSON.stringify(domSummary, null, 2), 'utf-8');
      console.log(`📸 已保存已登录版本页现场信息: ${domSummary?.url}`);
      await ctx.close();
      return;
    }
  }
  await ctx.close();
  throw new Error('等待手动登录超时（10 分钟）');
}

/**
 * 后台定时纯 HTTP 轻量保活 + 分级巡检所有已登录微信 MP 会话的真实三态：
 *   - 审核中 / 待发外网高优游戏：每 3 分钟极速巡检（优先纯 HTTP ~300ms、0 浏览器）；
 *   - 已上线无在审稳态游戏：每 15 分钟轻巡检 1 次（大幅降低频次与资源占用）。
 */
async function pollSavedWechatMpSessions({ includeExpired = false, verbose = false, forceAll = false } = {}) {
  if (wxMpPolling || busyJobId) return;
  const allSaved = listSavedMpSessions();
  const savedList = allSaved.filter((s) => includeExpired || s.alive !== false);
  const hasAliveAnchor = Boolean(pickAliveMpAnchorSession('', allSaved));
  if (savedList.length === 0 && !hasAliveAnchor) {
    if (verbose) console.log(`[wx-mp-poll] 当前尚无已保存的微信 MP 会话（日常查开发版与提审已由 1 次全局登录覆盖全 16 款；仅需自动盯审/发外网时按需扫码）`);
    return;
  }

  wxMpPolling = true;
  try {
    // 拉取云端在审清单，优先巡检当前处于 audit_submitted / audit_approved 的游戏（即使该游戏独立 Cookie 已过期，也可通过共享锚点零扫码盯审！）
    let priorityKeys = new Set();
    try {
      const tRes = await apiReq('GET', '/api/manage/releases/runner/wx-poll-targets');
      for (const t of tRes?.targets || []) {
        if (t.active_audit_stage === 'audit_submitted' || t.active_audit_stage === 'audit_approved') {
          priorityKeys.add(t.game_key);
        }
      }
    } catch {}

    const now = Date.now();
    const targetMap = new Map();
    for (const s of savedList) {
      const isPriority = priorityKeys.has(s.gameKey) || Boolean(s.lastSnapshot?.audit_status_label);
      const lastAt = Number(s.lastAliveAt || 0);
      if (forceAll || isPriority || !lastAt || now - lastAt >= WX_MP_IDLE_POLL_INTERVAL_MS) {
        targetMap.set(s.gameKey, {
          gameKey: s.gameKey,
          displayName: s.displayName || findStudioWxGame(s.gameKey)?.displayName || s.gameKey,
          lastAliveAt: lastAt,
          hasOwnAliveSession: s.alive !== false,
          hasAuditHint: Boolean(s.lastSnapshot?.audit_status_label),
        });
      }
    }

    // 只要本机存在至少 1 个存活 MP 锚点，自动把云端所有在审/待发外网游戏纳入 3 分钟实时盯审队列
    if (hasAliveAnchor) {
      for (const pk of priorityKeys) {
        if (targetMap.has(pk)) continue;
        const desc = findStudioWxGame(pk);
        if (!desc?.originalId || !desc?.appId) continue;
        targetMap.set(pk, {
          gameKey: desc.gameKey,
          displayName: desc.displayName,
          lastAliveAt: 0,
          hasOwnAliveSession: false,
          hasAuditHint: true,
        });
      }
    }

    const dueList = [...targetMap.values()];
    if (dueList.length === 0) {
      if (verbose) console.log(`[wx-mp-poll] 本轮无到期需巡检的 MP 会话（稳态游戏每 ${Math.round(WX_MP_IDLE_POLL_INTERVAL_MS / 60000)} 分钟巡检一次）`);
      return;
    }

    const ordered = [...dueList].sort((a, b) => {
      const pa = priorityKeys.has(a.gameKey) || a.hasAuditHint ? 0 : 1;
      const pb = priorityKeys.has(b.gameKey) || b.hasAuditHint ? 0 : 1;
      return pa - pb || (a.lastAliveAt || 0) - (b.lastAliveAt || 0);
    });

    for (const s of ordered) {
      if (busyJobId) break;
      const res = await probeWechatMpSessionSmart(s.gameKey, s.displayName);
      if (res.ok && res.alive && res.snapshot) {
        const snap = res.snapshot;
        const modeTag =
          res.mode === 'anchor_http'
            ? `ANCHOR-HTTP:${res.anchorGameKey || 'anchor'}`
            : res.mode === 'anchor_headless'
              ? `ANCHOR-HD:${res.anchorGameKey || 'anchor'}`
              : res.mode === 'http'
                ? 'HTTP'
                : 'HEADLESS';
        const syncRes = await pushWechatMpSyncToServer(s.gameKey, {
          sync_source: 'mp_session',
          session_alive: true,
          account_name: snap.account_name || s.displayName,
          online_version: snap.online_version || '',
          audit_version: snap.audit_version || '',
          audit_status_label: snap.audit_status_label || '',
          audit_reject_reason: snap.audit_reject_reason || '',
          audit_empty: snap.audit_empty === true ? true : undefined,
          gray_version: snap.gray_version || undefined,
          gray_percent: typeof snap.gray_percent === 'number' ? snap.gray_percent : undefined,
          exp_version: snap.exp_version || '',
          draft_versions: snap.draft_versions || [],
        });
        const trans = (syncRes?.transitions || []).join(', ');
        const ttlInfo = res.cookieTtl?.summary ? ` | Cookie(${res.cookieTtl.summary}, Set-Cookie=${res.setCookieCount || 0})` : '';
        console.log(
          `[wx-mp-poll][${modeTag}] ✅ ${s.displayName}(${s.gameKey}) 保活成功 | 线上=${snap.online_version || '-'} 审核=${snap.audit_status_label || '无'}${snap.audit_version ? ` v${snap.audit_version}` : ''} 草稿=${snap.exp_version || '-'}${ttlInfo}${trans ? ` | 🚀 状态推进: ${trans}` : ''}`,
        );
      } else if (!res.transient && s.hasOwnAliveSession) {
        await pushWechatMpSyncToServer(s.gameKey, {
          sync_source: 'mp_session',
          session_alive: false,
          error: res.reason || '微信 MP 会话已过期',
        });
        console.warn(`[wx-mp-poll] ⚠️ ${s.displayName}(${s.gameKey}) 会话已过期：${res.reason}`);
      } else if (verbose || priorityKeys.has(s.gameKey)) {
        console.warn(`[wx-mp-poll] ⏳ ${s.displayName}(${s.gameKey}) 本轮跳过：${res.reason || '未取得快照'}`);
      }
    }
  } finally {
    wxMpPolling = false;
  }
}

// 逐游戏回传成功或失败快照；助手可用不代表云端已入库。
async function pollAllGamesViaWxHelper({ targetGameKey = '', verbose = false } = {}) {
  if (wxHelperSyncing || busyJobId) return null;
  wxHelperSyncing = true;
  try {
    const t0 = Date.now();
    const report = async (item) => {
      const ack = await pushWechatMpSyncToServer(item.gameKey, item.live_snapshot);
      if (verbose) {
        const detail = item.ok ? `开发版 v${item.live_snapshot.exp_version}` : item.live_snapshot.error;
        console.log(`[wx-helper-sync] ${item.displayName}：${detail}，${ack?.ok === true ? '已回传' : '回传失败'}`);
      }
      return ack;
    };
    const res = await syncAllStudioGamesViaHelper({
      targetGameKey,
      shouldAbort: () => Boolean(busyJobId),
      onGameSynced: report,
      onGameFailed: report,
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log(
      `[wx-helper-sync] 微信开发版已入库 ${res.synced}/${res.synced + res.failed}，查询成功 ${res.fetched}，回传失败 ${res.reportFailed}（耗时 ${sec}s）`,
    );
    return res;
  } finally {
    wxHelperSyncing = false;
  }
}

/**
 * 电脑端交互式批量扫码登录微信 MP 会话（每款游戏独立隔离保存 Cookie + 立即推回云端三态）。
 * 用法：
 *   npm run runner:wx-login                         # 扫一次自动识别你选的是哪款工作室小游戏！
 *   npm run runner:wx-login-missing                 # 极速连扫模式：自动循环弹码直到剩余未接入游戏全部扫齐（每款仅 ~1.5s 自动切下个码）
 *   npm run runner:wx-login -- petTower biehuang    # 依次为指定多款游戏保存独立 MP 会话
 */
async function runInteractiveWechatMpLogin(targetArgs = []) {
  const missingMode = targetArgs.includes('--missing') || targetArgs.includes('--all-missing');
  const explicitTargets = targetArgs
    .filter((a) => !a.startsWith('--'))
    .map((a) => findStudioWxGame(a) || { gameKey: a, displayName: a, appId: '' });

  const activeStudioGames = STUDIO_WX_GAMES.filter((g) => g.gameKey !== 'train' && Boolean(g.appId));
  const savedAliveSet = new Set(
    listSavedMpSessions()
      .filter((s) => s.alive !== false && s.token && s.storageState?.cookies?.length)
      .map((s) => s.gameKey),
  );

  let remainingQueue = [];
  if (missingMode) {
    remainingQueue = activeStudioGames.filter((g) => !savedAliveSet.has(g.gameKey));
    if (remainingQueue.length === 0) {
      console.log(`🎉 全部 ${activeStudioGames.length} 款工作室微信小游戏均已保活在线，无需重扫！`);
      return;
    }
  } else if (explicitTargets.length > 0) {
    remainingQueue = [...explicitTargets];
  } else {
    remainingQueue = [null];
  }

  console.log('══════════════════════════════════════════════════════════════');
  console.log('🔐 LuckyGua 微信公众平台（MP）极速连续扫码初始化模式');
  console.log(`   会话目录: ${WX_MP_SESSION_DIR}`);
  if (missingMode) {
    console.log(
      `   已保活 ${savedAliveSet.size}/${activeStudioGames.length} 款 · 本次待连扫剩余 ${remainingQueue.length} 款（手机扫码时任选以下任意一款，不限顺序，扫完 ~1.5 秒自动换下个码）：`,
    );
    console.log(`   👉 ${remainingQueue.map((g) => g.displayName).join('、')}`);
  } else if (explicitTargets.length > 0) {
    console.log(
      `   待登录游戏 (${remainingQueue.length}款): ${remainingQueue.map((t) => `${t.displayName}(${t.gameKey})`).join('、')}`,
    );
  } else {
    console.log('   自动识别模式：扫码时选择任意一款工作室小游戏，脚本会自动识别并落盘独立 Cookie！');
  }
  console.log('══════════════════════════════════════════════════════════════');

  const browser = await ensureWxInteractiveBrowser();
  let lastSavedHint = '';
  let scannedCount = 0;

  while (remainingQueue.length > 0) {
    const target = missingMode ? null : remainingQueue[0];
    const ctx = await browser.newContext({
      userAgent: DEFAULT_MAC_CHROME_UA,
      viewport: { width: 1360, height: 900 },
      locale: 'zh-CN',
    });
    try {
      const page = await ctx.newPage();
      await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await page.bringToFront().catch(() => {});

      // 若页面默认落在账号密码框，自动切到「扫码登录」让二维码第一时间居中展示
      const hasQr = await page
        .locator('img[src*="scanloginqrcode"], .login__type__container__scan__qrcode')
        .first()
        .isVisible({ timeout: 1200 })
        .catch(() => false);
      if (!hasQr) {
        await clickFirstVisible(page, ['text=扫码登录', 'text=使用微信扫码登录', '.login__type__container__scan'], 1200);
      }

      const remainingNames = missingMode
        ? remainingQueue.map((g) => g.displayName)
        : target
          ? [target.displayName]
          : ['任意工作室小游戏'];

      // 在登录页顶部注入醒目进度条，方便边拿手机边看还剩哪几款
      await page
        .evaluate(
          ({ doneTotal, allTotal, remNames, lastHint, isMissing }) => {
            const id = 'luckygua-wx-batch-hud';
            document.getElementById(id)?.remove();
            const bar = document.createElement('div');
            bar.id = id;
            bar.style.cssText =
              'position:fixed;top:0;left:0;right:0;z-index:2147483647;background:linear-gradient(90deg,#065f46,#0f766e);color:#fff;padding:12px 20px;font-family:-apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,0.25);line-height:1.5;';
            const line1 = document.createElement('div');
            line1.style.cssText = 'font-size:15px;font-weight:700;';
            line1.textContent = isMissing
              ? `🎯 微信 MP 极速连扫模式：已接入 ${doneTotal}/${allTotal} 款（还剩 ${remNames.length} 款）${lastHint ? ` · ${lastHint}` : ''}`
              : `🎯 微信 MP 扫码接入：请用管理员微信扫码登录「${remNames[0]}」${lastHint ? ` · ${lastHint}` : ''}`;
            const line2 = document.createElement('div');
            line2.style.cssText = 'font-size:13px;opacity:0.95;margin-top:4px;';
            line2.textContent = isMissing
              ? `📱 手机扫码后任选以下未绑定游戏（不限顺序，扫完自动秒切下个码）：${remNames.join('、')}`
              : '📱 手机扫码确认后会自动保存独立 Cookie 并推送三态到经分后台';
            bar.appendChild(line1);
            bar.appendChild(line2);
            document.body?.appendChild(bar);
          },
          {
            doneTotal: savedAliveSet.size,
            allTotal: activeStudioGames.length,
            remNames: remainingNames,
            lastHint: lastSavedHint,
            isMissing: missingMode,
          },
        )
        .catch(() => {});

      console.log(
        `\n[已连扫 ${scannedCount} · 剩余 ${remainingQueue.length} 款] 请用管理员微信扫码${missingMode ? `（任选：${remainingNames.join('、')}）` : target ? `「${target.displayName}」` : '目标小游戏'}…`,
      );

      const deadline = Date.now() + 5 * 60_000;
      let loggedToken = '';
      while (Date.now() < deadline) {
        if (page.isClosed()) {
          console.log('\n⏹ 检测到浏览器窗口已关闭，结束本次批量扫码。');
          return;
        }
        const curTok = extractMpToken(page.url());
        if (curTok) {
          loggedToken = curTok;
          break;
        }
        await page.waitForTimeout(400);
      }
      if (!loggedToken) {
        throw new Error('等待微信扫码登录超时（5 分钟）');
      }

      // 极速快路径：直接凭刚拿到的 Cookie + token 调纯 HTTP getcodepage JSON（~300ms 完成识别+三态提取，免等 12s Vue 页面！）
      await page.waitForTimeout(500);
      const freshState = await ctx.storageState();
      const ua = normalizeChromeUserAgent(await page.evaluate(() => navigator.userAgent).catch(() => DEFAULT_MAC_CHROME_UA));
      const cookieHeader = freshState.cookies
        .filter((c) => c && /weixin\.qq\.com$/i.test(String(c.domain || '')))
        .map((c) => `${c.name}=${c.value}`)
        .join('; ');

      let snapshot = null;
      let detectedName = '';
      try {
        const apiResp = await fetch(buildWechatCodeDataApiUrl(loggedToken), {
          headers: {
            Cookie: cookieHeader,
            'User-Agent': ua,
            Referer: buildWechatVersionPageUrl(loggedToken),
            'X-Requested-With': 'XMLHttpRequest',
          },
        });
        const apiJson = await apiResp.json().catch(() => null);
        detectedName = String(apiJson?.user_nick_name || apiJson?.name_content || '').trim();
        const parsed = parseWechatMpCodeDataJson(apiJson);
        if (parsed.ok && parsed.snapshot) {
          snapshot = parsed.snapshot;
        }
      } catch {}

      // 若快路径遇到审核中/未知态或未拿到账号名，则平滑回退到版本管理页完整渲染提取
      let detectedMatched = detectedName ? STUDIO_WX_GAMES.find((g) => g.displayName === detectedName) || null : null;
      if (!snapshot || !detectedMatched) {
        await page.goto(buildWechatVersionPageUrl(loggedToken), { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
        await waitForWechatVersionPageReady(page, 12_000);
        const det = await detectLoggedInWxGame(page);
        if (det.matched) detectedMatched = det.matched;
        if (!detectedName && det.accountName) detectedName = det.accountName;
        snapshot = await scrapeWechatMpVersionPage(page);
      }

      const resolved =
        detectedMatched ||
        (target && findStudioWxGame(target.gameKey) ? findStudioWxGame(target.gameKey) : target);

      if (!resolved || !resolved.gameKey) {
        console.warn(`⚠️ 未能自动匹配工作室游戏列表（检测到账号名：${detectedName || '未知'}），请重扫工作室小游戏`);
        lastSavedHint = `⚠️ 刚刚扫到「${detectedName || '未知账号'}」不在工作室名单，请重扫`;
        if (!missingMode) remainingQueue.shift();
        continue;
      }

      if (target && detectedMatched && detectedMatched.gameKey !== target.gameKey) {
        console.warn(
          `⚠️ 扫码选中的是「${detectedMatched.displayName}」而非「${target.displayName}」，已自动归档到「${detectedMatched.displayName}」！`,
        );
      }
      const saveTarget = detectedMatched || resolved;
      await persistWxContextSession(ctx, saveTarget.gameKey, {
        displayName: saveTarget.displayName,
        token: loggedToken,
        userAgent: ua,
        snapshot,
      });

      const syncRes = await pushWechatMpSyncToServer(saveTarget.gameKey, {
        sync_source: 'mp_session',
        session_alive: true,
        account_name: snapshot?.account_name || detectedName || saveTarget.displayName,
        online_version: snapshot?.online_version || '',
        audit_version: snapshot?.audit_version || '',
        audit_status_label: snapshot?.audit_status_label || '',
        audit_reject_reason: snapshot?.audit_reject_reason || '',
        audit_empty: snapshot?.audit_empty === true ? true : undefined,
        gray_version: snapshot?.gray_version || undefined,
        gray_percent: typeof snapshot?.gray_percent === 'number' ? snapshot.gray_percent : undefined,
        exp_version: snapshot?.exp_version || '',
        draft_versions: snapshot?.draft_versions || [],
        actor: '电脑极速连扫登录',
      });

      savedAliveSet.add(saveTarget.gameKey);
      scannedCount += 1;
      if (missingMode) {
        remainingQueue = remainingQueue.filter((g) => g.gameKey !== saveTarget.gameKey);
      } else {
        remainingQueue.shift();
      }
      lastSavedHint = `✅ 刚保存「${saveTarget.displayName}」(线上=${snapshot?.online_version || '未上线'}${snapshot?.audit_status_label ? ` · ${snapshot.audit_status_label}` : ''})`;

      console.log(`✅ 已保存「${saveTarget.displayName}」(${saveTarget.gameKey}) 独立 MP Cookie 会话！`);
      console.log(
        `   实时三态: 线上=${snapshot?.online_version || '未上线'} | 审核=${snapshot?.audit_status_label || '无'}${snapshot?.audit_version ? ` v${snapshot.audit_version}` : ''} | 草稿=${snapshot?.exp_version || '-'} (${(snapshot?.draft_versions || []).length}个)`,
      );
      if (syncRes?.transitions?.length) {
        console.log(`   🚀 已自动推进台账状态: ${syncRes.transitions.join(', ')}`);
      }
    } finally {
      await ctx.close().catch(() => {});
    }
  }
  await browser.close().catch(() => {});
  console.log(
    `\n🎉 全部保存完成（当前 ${savedAliveSet.size}/${activeStudioGames.length} 款在线）！常驻后台 Runner 将自动以纯后台 HTTP 模式保活并盯审。\n`,
  );
}

async function syncFeedbackForSavedWechatGames({
  targetGameKey = '',
  verbose = false,
  waitIfBusy = false,
  fastInteractive = false,
  onProgress = null,
} = {}) {
  if (wxFeedbackPolling) {
    if (waitIfBusy && wxFeedbackPollingPromise) {
      const prev = await wxFeedbackPollingPromise.catch(() => null);
      if (prev && (!targetGameKey || prev.targetGameKey === targetGameKey)) return prev;
    } else {
      return { gamesScanned: 0, totalFetched: 0, totalInserted: 0, results: [], skippedBusy: true };
    }
  }
  wxFeedbackPolling = true;
  const runPromise = withGamempLock(async () => {
    const results = [];
    let totalFetched = 0;
    let totalInserted = 0;
    let gatewayError = '';
    try {
      const activeStudioGames = STUDIO_WX_GAMES.filter((g) => g.gameKey !== 'train' && Boolean(g.appId));
      const targetGames = targetGameKey
        ? activeStudioGames.filter((g) => g.gameKey === targetGameKey)
        : activeStudioGames;

      if (!targetGames.length) {
        return { targetGameKey, gamesScanned: 0, totalFetched: 0, totalInserted: 0, results, gatewayError: '未匹配到可同步的微信游戏' };
      }

      const allSaved = listSavedMpSessions();
      const aliveSaved = allSaved.filter((s) => s.alive !== false && s.token);
      let gateway = null;
      let lastGwMsg = '';
      const initGatewayOnce = async () => {
        for (const candidate of aliveSaved) {
          const savedFull = loadMpSession(candidate.gameKey);
          if (!savedFull) continue;
          const g = await initGamempGateway(savedFull);
          if (g.ok) return g;
          lastGwMsg = g.message || 'gamemp 网关初始化失败';
        }
        return null;
      };
      if (!aliveSaved.length) {
        gatewayError = '微信 MP 会话已全部过期，请前往「版本中心 → 微信扫码」续期任意 1 款游戏即可恢复全游游戏圈同步';
        if (verbose) console.warn(`[wx-feedback] ⚠️ ${gatewayError}`);
      } else {
        // 使用任意 1 个存活 MP 会话建立全局 gamemp 网关（可跨全工作室全部微信小游戏拉取游戏圈！）
        gateway = await initGatewayOnce();
        if (!gateway?.ok) {
          gatewayError = lastGwMsg || '微信 MP 游戏圈网关初始化失败，请扫码续期任意 1 款微信 MP 会话';
          if (verbose) console.warn(`[wx-feedback] ⚠️ ${gatewayError}`);
        }
      }

      const maxPages = fastInteractive ? 2 : 4;
      const maxDetailPosts = fastInteractive ? 6 : 10;

      for (let i = 0; i < targetGames.length; i++) {
        const gInfo = targetGames[i];
        const name = gInfo.displayName || gInfo.gameKey;
        if (typeof onProgress === 'function') {
          await onProgress(i + 1, targetGames.length, name).catch(() => {});
        }
        try {
          const items = [];
          const channels = [];

          // 1) 微信游戏圈（跨全游统一网关；遇 40042/会话被互踢自动重签一次；网关彻底失效时如实写入 cookie_expired/error）
          if (gateway?.ok) {
            let gc = await collectGameCircleForApp({
              gateway,
              appId: gInfo.appId,
              displayName: name,
              maxPages,
              pageSize: 25,
              maxDetailPosts,
            });
            if (gc.sessionInvalid) {
              console.warn(`[wx-feedback] ↻ ${name}(${gInfo.gameKey}) 遇到 gamemp 会话失效(40042)，自动重签网关并重试...`);
              const refreshed = await initGatewayOnce();
              if (refreshed?.ok) {
                gateway = refreshed;
                gc = await collectGameCircleForApp({
                  gateway,
                  appId: gInfo.appId,
                  displayName: name,
                  maxPages,
                  pageSize: 25,
                  maxDetailPosts,
                });
              }
            }
            items.push(...gc.items);
            channels.push(gc.channel);
          } else {
            channels.push({
              source: 'wechat_game_circle',
              status: !aliveSaved.length || /过期/.test(gatewayError) ? 'cookie_expired' : 'error',
              fetched_count: 0,
              total_remote: 0,
              message: gatewayError,
            });
          }

          // 2) TapTap 公网玩家评价（本机直采，零登录，规避云主机 IP 限流；微信官方用户反馈已由云端 wxaapi 官方接口直拉）
          const tapAppId = TAPTAP_APP_IDS[gInfo.gameKey];
          if (tapAppId) {
            const tap = await collectTapTapReviewsForApp(tapAppId, 40);
            items.push(...tap.items);
            channels.push(tap.channel);
          }

          if (!channels.length) continue;

          const ingestRes = await apiReq('POST', '/api/manage/feedback/ingest', {
            game_key: gInfo.gameKey,
            items,
            channels,
            auto_ai_triage: true,
          });
          const fetched = items.length;
          const inserted = Number(ingestRes?.inserted || 0);
          totalFetched += fetched;
          totalInserted += inserted;
          const chSummary = channels
            .map((c) => {
              const label =
                c.source === 'wechat_game_circle'
                  ? '游戏圈'
                  : c.source === 'taptap_review'
                    ? 'TapTap'
                    : '用户反馈';
              return `${label}:${c.status}(${c.fetched_count})`;
            })
            .join(' | ');
          const icon = channels.some((c) => c.status === 'error' || c.status === 'cookie_expired') ? '⚠️' : '✅';
          console.log(
            `[wx-feedback] ${icon} ${name}(${gInfo.gameKey}) 同步完成 | ${chSummary} | 新增=${inserted} 更新=${ingestRes?.updated || 0}`,
          );
          results.push({ gameKey: gInfo.gameKey, name, fetched, inserted, channels });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.warn(`[wx-feedback] ⚠️ ${name}(${gInfo.gameKey}) 同步异常: ${msg}`);
          results.push({
            gameKey: gInfo.gameKey,
            name,
            fetched: 0,
            inserted: 0,
            channels: [{ source: 'wechat_game_circle', status: 'error', fetched_count: 0, total_remote: 0, message: msg }],
          });
        }
      }
      return { targetGameKey, gamesScanned: results.length, totalFetched, totalInserted, results, gatewayError };
    } finally {
      wxFeedbackPolling = false;
      wxFeedbackPollingPromise = null;
    }
  });
  wxFeedbackPollingPromise = runPromise;
  return runPromise;
}

async function pushWxChannelsAccountSync(accountKeyOrPayload, maybePayload) {
  const body =
    typeof accountKeyOrPayload === 'object' && accountKeyOrPayload !== null
      ? { runner_id: RUNNER_ID, ...accountKeyOrPayload }
      : { runner_id: RUNNER_ID, account_key: accountKeyOrPayload, ...(maybePayload || {}) };
  try {
    return await apiReq('POST', '/api/publishing/channels/runner/account-sync', body);
  } catch (err) {
    console.warn(`[social-sync] 同步账号 ${body.account_key || body.platform} 状态失败: ${err.message}`);
    return null;
  }
}

async function reportWxChannelsProgress(jobId, patch) {
  try {
    const res = await apiReq('POST', `/api/publishing/channels/runner/jobs/${jobId}/progress`, {
      runner_id: RUNNER_ID,
      ...patch,
    });
    return res.job || null;
  } catch (err) {
    console.warn(`[wx-channels] 上报任务 #${jobId} 进度失败: ${err.message}`);
    return null;
  }
}

async function isWxChannelsJobCancelled(jobId) {
  try {
    const res = await apiReq('GET', `/api/publishing/channels/jobs/${jobId}`);
    return res?.job?.status === 'cancelled';
  } catch {
    return false;
  }
}

async function consumeWxChannelsVerifyCommand(jobId) {
  try {
    const res = await apiReq('POST', `/api/publishing/channels/runner/jobs/${jobId}/consume-verify`, {});
    return res?.command || null;
  } catch {
    return null;
  }
}

async function pollWxChannelsBackground({ verbose = false } = {}) {
  if (wxChannelsPolling) return [];
  wxChannelsPolling = true;
  try {
    const browser = await ensureHeadlessBrowser();
    const isLaneBusy = (platform, accountKey) =>
      activeSocialLanes.has(makeSocialLaneKey(platform, accountKey));
    const wxRes = await pollSavedWxChannelsSessions(browser, {
      pushAccountSync: pushWxChannelsAccountSync,
      isLaneBusy,
      verbose,
    });
    const socialRes = await pollSavedSocialSessions(browser, {
      pushAccountSync: pushWxChannelsAccountSync,
      isLaneBusy,
      verbose,
    });
    return [...(wxRes || []), ...(socialRes || [])];
  } catch (err) {
    console.warn(`[wx-channels-poll] 后台巡检异常: ${err.message}`);
    return [];
  } finally {
    wxChannelsPolling = false;
  }
}

const creatorDmLaneBusy = new Set();
const nextCreatorDmAllowedByPlatform = {
  bilibili: 0,
  douyin: 0,
};

async function pollCreatorDmPlatformLane(platform) {
  if (creatorDmLaneBusy.has(platform)) return;
  if (Date.now() < (nextCreatorDmAllowedByPlatform[platform] || 0)) return;
  creatorDmLaneBusy.add(platform);
  try {
    // 不再硬编码 daily_cap:15，完全以服务端动态策略（B站50/天、抖音35/天 + 自动限流冷却）为准
    const claimed = await apiReq('POST', '/api/publishing/cps/outreach/runner/claim-dm', {
      platforms: [platform],
    }).catch(() => null);
    const job = claimed?.ok ? claimed.job : null;
    if (!job) return;
    console.log(`[creator-dm] 📨 开始发送站内破冰私信 #${job.id} -> [${job.platform}] ${job.creator_name}`);
    const res = await dispatchCreatorDirectDm(job);
    await apiReq('POST', `/api/publishing/cps/outreach/runner/${job.id}/dm-result`, {
      ok: Boolean(res.ok),
      external_msg_id: res.external_msg_id || '',
      error: res.error || '',
    }).catch(() => {});
    // 双平台独立并发冷却：B站纯接口 22–42s、抖音浏览器 30–55s，互不阻塞，综合吞吐翻倍
    const jitterMs =
      platform === 'bilibili'
        ? 22_000 + Math.floor(Math.random() * 20_000)
        : 30_000 + Math.floor(Math.random() * 25_000);
    nextCreatorDmAllowedByPlatform[platform] = Date.now() + jitterMs;
    if (res.ok) {
      console.log(
        `[creator-dm] ✅ 私信已送达 #${job.id} [${platform}] (${job.creator_name}) · 本通道冷却 ${Math.round(jitterMs / 1000)}s`,
      );
    } else {
      console.warn(`[creator-dm] ⚠️ 私信未送达 #${job.id} [${platform}] (${job.creator_name}): ${res.error}`);
    }
  } catch (err) {
    console.warn(`[creator-dm] [${platform}] poll warn: ${err.message}`);
  } finally {
    creatorDmLaneBusy.delete(platform);
  }
}

async function pollCreatorDmQueue() {
  // B站与抖音双通道独立并发推进，互不互相拖慢
  await Promise.all([
    pollCreatorDmPlatformLane('bilibili'),
    pollCreatorDmPlatformLane('douyin'),
  ]);
}

let creatorReplyPolling = false;
async function pollCreatorReplyQueue() {
  if (creatorReplyPolling) return;
  creatorReplyPolling = true;
  try {
    const claimed = await apiReq('POST', '/api/publishing/cps/outreach/runner/claim-reply', {
      platforms: ['bilibili', 'douyin'],
    }).catch(() => null);
    const job = claimed?.ok ? claimed.job : null;
    if (!job?.message || !job?.creator) return;
    console.log(
      `[creator-reply] 💬 发送续聊回复 msg#${job.message.id} -> [${job.creator.platform}] ${job.creator.creator_name}`,
    );
    const res = await dispatchCreatorDirectDm(job.creator, job.message.content);
    await apiReq('POST', `/api/publishing/cps/outreach/runner/reply/${job.message.id}/result`, {
      ok: Boolean(res.ok),
      external_msg_id: res.external_msg_id || '',
      error: res.error || '',
    }).catch(() => {});
    if (res.ok) {
      console.log(`[creator-reply] ✅ 回复已送达 msg#${job.message.id} (${job.creator.creator_name})`);
    } else {
      console.warn(`[creator-reply] ⚠️ 回复失败 msg#${job.message.id}: ${res.error}`);
    }
  } catch (err) {
    console.warn(`[creator-reply] poll warn: ${err.message}`);
  } finally {
    creatorReplyPolling = false;
  }
}

let creatorInboxSyncing = false;
let lastDouyinInboxSyncAt = 0;
async function syncCreatorInboxesBackground({ forceDouyin = false } = {}) {
  if (creatorInboxSyncing) return;
  creatorInboxSyncing = true;
  try {
    const threads = [];
    const biliThreads = await pullBilibiliInboxThreads({ limit: 25 }).catch(() => []);
    threads.push(...biliThreads);

    // 抖音收件箱每 15 分钟巡检一次已联系过的抖音达人（省浏览器资源）
    if (forceDouyin || Date.now() - lastDouyinInboxSyncAt > 15 * 60_000) {
      lastDouyinInboxSyncAt = Date.now();
      const dyOverview = await apiReq('GET', '/api/publishing/cps/outreach?platform=douyin').catch(() => null);
      const contactedDy = (dyOverview?.creators || [])
        .filter((c) => c.status !== 'queued' || c.dm_job_status === 'sent')
        .map((c) => c.creator_name)
        .slice(0, 15);
      if (contactedDy.length) {
        const dyThreads = await pullDouyinInboxThreads({ knownNames: contactedDy }).catch(() => []);
        threads.push(...dyThreads);
      }
    }

    if (threads.length) {
      const synced = await apiReq('POST', '/api/publishing/cps/outreach/runner/sync-inbox', {
        threads,
      }).catch(() => null);
      if (synced?.ok && (synced.new_messages > 0 || synced.new_inbound > 0)) {
        console.log(
          `[creator-inbox] 📥 同步达人收件箱：新消息 ${synced.new_messages} 条（对方新回复 ${synced.new_inbound} 条 · AI分析 ${synced.analyzed} 条）`,
        );
      }
    }
  } catch (err) {
    console.warn(`[creator-inbox] sync warn: ${err.message}`);
  } finally {
    creatorInboxSyncing = false;
  }
}

async function syncWxCpsForAllGames({ days = 30, verbose = false } = {}) {
  if (wxCpsPolling) return null;
  wxCpsPolling = true;
  return withGamempLock(async () => {
    try {
      const res = await collectAllGamesWxCps({ days, verbose });
      if (!res.ok || !res.games?.length) {
        if (verbose) console.warn(`[wx-cps] ⚠️ 采集未成功: ${res.error || 'empty'}`);
        return res;
      }
      const pushed = await apiReq('POST', '/api/publishing/cps/sync', { games: res.games });
      console.log(
        `[wx-cps] ✅ 已同步 ${pushed.games_upserted || res.games.length} 款游戏 CPS 数据（日级 ${pushed.daily_rows_upserted || 0} 条 · 合作方 ${pushed.partners_upserted || 0} 条 · 锚点=${res.master_game}）`,
      );
      return { ...res, pushed };
    } catch (err) {
      console.warn(`[wx-cps] ⚠️ 同步全游 CPS 数据异常: ${err.message}`);
      return null;
    } finally {
      wxCpsPolling = false;
    }
  });
}

async function processWxChannelsJob(job, laneKey) {
  const platform = job.platform || 'wx_channels';
  const resolvedLane = laneKey || makeSocialLaneKey(platform, job.account_key);
  if (!activeSocialLanes.has(resolvedLane)) {
    activeSocialLanes.set(resolvedLane, {
      jobId: job.id,
      platform,
      accountKey: job.account_key || '',
      action: job.action || 'publish_video',
      startedAt: Date.now(),
    });
  }
  await sendHeartbeat();
  console.log(
    `[social-runner] ▶ Claimed job #${job.id}: platform=${platform} lane=${resolvedLane} activeLanes=${activeSocialLanes.size}/${MAX_CONCURRENT_SOCIAL_JOBS} action=${job.action} game=${job.game_key} mode=${job.publish_mode}`,
  );
  const helpers = {
    reportProgress: (patch) => reportWxChannelsProgress(job.id, patch),
    isCancelled: () => isWxChannelsJobCancelled(job.id),
    consumeVerifyCommand: () => consumeWxChannelsVerifyCommand(job.id),
    pushAccountSync: pushWxChannelsAccountSync,
  };
  const maxAttempts = job.action === 'publish_video' ? 2 : 1;
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        // 全程使用无头浏览器在后台运行（零桌面弹窗干扰、不会误关窗口中断，扫码二维码直接推到 GameOS Web 弹窗）
        const browser = await ensureHeadlessBrowser();
        if (platform !== 'wx_channels') {
          if (job.action === 'bind_login' || job.action === 'sync_account') {
            await runSocialAccountJob(browser, job, helpers);
          } else {
            await runSocialPublishJob(browser, job, helpers);
          }
        } else if (job.action === 'bind_login' || job.action === 'sync_account') {
          await runWxChannelsAccountJob(browser, job, helpers);
        } else {
          await runWxChannelsPublishJob(browser, job, helpers);
        }
        console.log(`[social-runner] ✅ Job #${job.id} (${platform}) completed!`);
        return;
      } catch (err) {
        const cls = classifySocialPublishError(err);
        const msg = err instanceof Error ? err.message : String(err);
        const cancelled = cls.category === 'cancelled' || (await isWxChannelsJobCancelled(job.id));

        if (!cancelled && cls.retryable && attempt < maxAttempts) {
          console.warn(
            `[social-runner] ↻ Job #${job.id} (${platform}) 命中可自愈瞬时异常（${cls.category}）：${msg} -> 3s 后自动重试 (${attempt + 1}/${maxAttempts})`,
          );
          if (/Target page, context or browser has been closed|Browser has been closed|disconnected/i.test(msg)) {
            await resetHeadlessBrowser();
          }
          await reportWxChannelsProgress(job.id, {
            status: 'running',
            step_text: `检测到瞬时波动（${msg.slice(0, 70)}），正在自动重建通道重试 (${attempt + 1}/${maxAttempts})…`,
            scan_hint: '',
            qr_image_data_url: '',
          });
          await new Promise((r) => setTimeout(r, 3000));
          continue;
        }

        console.error(`[wx-channels] ❌ Job #${job.id} (${platform}) failed [${cls.category}]: ${msg}`);
        if (!cancelled) {
          await reportWxChannelsProgress(job.id, {
            status: 'failed',
            step_text: `执行失败：${msg.slice(0, 180)}`,
            scan_hint: '',
            qr_image_data_url: '',
            error_message: msg,
            result_screenshot_data_url: err && err.failScreenshot ? err.failScreenshot : undefined,
          });
        }
        return;
      }
    }
  } finally {
    activeSocialLanes.delete(resolvedLane);
    await sendHeartbeat();
  }
}

async function reportWxMpMemberProgress(jobId, patch) {
  await apiReq('POST', `/api/manage/mp-members/runner/jobs/${jobId}/progress`, patch).catch((err) => {
    console.warn(`[wx-mp-member] progress report warn (#${jobId}): ${err.message}`);
  });
}

async function isWxMpMemberJobCancelled(jobId) {
  try {
    const res = await apiReq('GET', `/api/manage/mp-members/jobs/${jobId}`);
    return res?.job?.status === 'cancelled';
  } catch {
    return false;
  }
}

/**
 * 在隔离的无头浏览器上下文中完成单个游戏的「微信 MP 登录（命中持久会话则免扫码）→ 全权限项目成员授权」。
 */
async function processWxMpMemberJob(job) {
  const displayName = job.display_name || job.game_key;
  console.log(`[wx-mp-member] ▶ Claimed job #${job.id}: game=${displayName}(${job.game_key}) wechat_id=${job.wechat_id} mask=${job.target_authority}`);
  const { ctx, saved } = await openIsolatedWechatContext(job.game_key, { headless: true });
  const page = await ctx.newPage();

  const report = (patch) => reportWxMpMemberProgress(job.id, patch);
  const isCancelled = () => isWxMpMemberJobCancelled(job.id);

  try {
    let token = '';

    // 1) 快路径：优先复用该游戏已持久化的 MP Cookie + token（零登录扫码！）
    if (saved?.token) {
      try {
        await page.goto(buildWechatVersionPageUrl(saved.token), { waitUntil: 'domcontentloaded', timeout: 25_000 });
        await page.waitForTimeout(2000);
        const auth = await isMpSessionLoggedIn(page);
        if (auth.ok && auth.token) {
          const detected = await detectLoggedInWxGame(page);
          const mismatch = Boolean(detected.matched && job.game_key && detected.matched.gameKey !== job.game_key);
          if (!mismatch) {
            token = auth.token;
            await persistWxContextSession(ctx, job.game_key, {
              displayName: displayName || detected.accountName,
              token,
            });
            console.log(`[wx-mp-member] ✅ 命中「${displayName}」本地持久 Cookie，免登录直达成员管理页`);
          }
        }
        if (!token) {
          markMpSessionExpired(job.game_key, 'MP 登录态已失效');
          await ctx.clearCookies().catch(() => {});
        }
      } catch {
        await ctx.clearCookies().catch(() => {});
      }
    }

    // 2) 若无有效持久会话，推送官方 MP 登录二维码到连续扫码台（扫完后同时为该游戏持久化 MP 会话）
    if (!token) {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (await isCancelled()) throw new Error('__CANCELLED__');
        await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForTimeout(1800);

        let auth = await isMpSessionLoggedIn(page);
        if (!auth.ok) {
          const hasScanQr = await page
            .locator('img[src*="scanloginqrcode"], .login__type__container__scan__qrcode')
            .first()
            .isVisible({ timeout: 1200 })
            .catch(() => false);
          if (!hasScanQr) {
            await clickFirstVisible(page, ['text=扫码登录', 'text=使用微信扫码登录', '.login__type__container__scan'], 1500);
            await page.waitForTimeout(1200);
          }

          const loginDeadline = Date.now() + 8 * 60_000;
          let lastShotAt = 0;
          while (Date.now() < loginDeadline) {
            if (await isCancelled()) throw new Error('__CANCELLED__');
            auth = await isMpSessionLoggedIn(page);
            if (auth.ok && auth.token) break;

            await clickFirstVisible(page, ['text=刷新', 'text=重新加载', 'text=点击刷新'], 500);
            if (Date.now() - lastShotAt >= 3500) {
              lastShotAt = Date.now();
              const qr = await captureOfficialQr(page);
              await report({
                status: 'awaiting_scan',
                scan_phase: 'login',
                step_text: `① 请用管理员微信扫码登录「${displayName}」公众平台（扫完将自动保存会话并直达成员授权）`,
                scan_hint: `请打开「${displayName}」超级管理员微信「扫一扫」并选择「${displayName}」登录；登录一次后会持久保活，后续发版和授权均免登录`,
                qr_image_data_url: qr,
              });
            }
            await page.waitForTimeout(1200);
          }
          if (!auth.ok || !auth.token) {
            throw new Error(`等待扫码登录「${displayName}」公众平台超时（8 分钟）`);
          }
          await report({
            status: 'running',
            scan_phase: '',
            step_text: `✅ 已登录，正在校验目标游戏「${displayName}」…`,
            scan_hint: '',
            qr_image_data_url: null,
          });
          await page.waitForTimeout(1200);
        }

        const detected = await detectLoggedInWxGame(page);
        const loggedBody = await page.locator('body').innerText().catch(() => '');
        const matchedTarget =
          (detected.matched && detected.matched.gameKey === job.game_key) ||
          !displayName ||
          loggedBody.includes(displayName);

        if (matchedTarget) {
          token = auth.token;
          await persistWxContextSession(ctx, job.game_key, {
            displayName: displayName || detected.accountName,
            token,
          });
          break;
        }

        // 若顺手扫进了工作室其他游戏，先替那款保存独立持久会话再清空重扫目标游戏
        if (detected.matched) {
          await persistWxContextSession(ctx, detected.matched.gameKey, {
            displayName: detected.matched.displayName,
            token: auth.token,
          });
          console.log(`[wx-mp-member] 顺手保存了「${detected.matched.displayName}」MP 会话，继续等待登录「${displayName}」`);
        }
        await ctx.clearCookies().catch(() => {});
      }

      if (!token) {
        throw new Error(`扫码登录的小游戏与目标「${displayName}」不一致，请在微信账号列表中选择「${displayName}」`);
      }
    }

    // 3) 执行「成员管理 → 添加全权限项目成员」闭环
    const result = await runWechatMpMemberGrant(page, job, {
      token,
      reportProgress: report,
      isCancelled,
      fallbackCaptureQr: captureOfficialQr,
      screenshotDataUrl: async (p) => {
        const buf = await p.screenshot({ type: 'jpeg', quality: 68 }).catch(() => null);
        return buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : '';
      },
    });

    await persistWxContextSession(ctx, job.game_key, { displayName, token });
    await report({
      status: 'succeeded',
      scan_phase: '',
      step_text: result.step_text,
      scan_hint: '',
      qr_image_data_url: null,
      granted_authority: result.granted_authority,
      granted_func_permission: result.granted_func_permission ?? 0,
      func_permission_note: result.func_permission_note || '',
      already_bound_role: result.already_bound_role || '',
      member_nickname: result.member_nickname || '',
      member_openid: result.member_openid || '',
      result_screenshot_data_url: result.result_screenshot_data_url || null,
      error_message: '',
    });
    console.log(`[wx-mp-member] ✅ Job #${job.id} (${displayName}) completed!`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === '__CANCELLED__') {
      console.log(`[wx-mp-member] ⏭️ Job #${job.id} (${displayName}) skipped/cancelled by user`);
      return;
    }
    console.error(`[wx-mp-member] ❌ Job #${job.id} (${displayName}) failed: ${msg}`);
    const failBuf = await page.screenshot({ type: 'jpeg', quality: 62 }).catch(() => null);
    const failShot = failBuf ? `data:image/jpeg;base64,${failBuf.toString('base64')}` : null;
    await report({
      status: 'failed',
      scan_phase: '',
      step_text: `授权失败：${msg.slice(0, 180)}`,
      scan_hint: '',
      qr_image_data_url: null,
      error_message: msg,
      result_screenshot_data_url: failShot,
    });
  } finally {
    await ctx.close().catch(() => {});
    busyMpMemberJobId = null;
    await sendHeartbeat();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--queue-status')) {
    const { runner_status: status } = await apiReq('GET', '/api/manage/releases/runner/status');
    const host = status.runners.find(item => item.runner_id === RUNNER_ID);
    console.log(JSON.stringify({ online: !!host?.online, version: host?.version, busy: !!host?.busy_job_id,
      activeJobs: status.active_jobs_count }));
    return;
  }
  if (argv.includes('--capability-status')) {
    const res = await apiReq('GET', '/api/manage/releases/overview');
    if (!res.ok || !res.games?.length || !res.games.every(g => g.wx_capabilities)) {
      throw new Error('经分未返回新版微信能力状态');
    }
    const counts = {};
    for (const key of ['draft', 'submit', 'audit', 'publish']) {
      counts[key] = {};
      for (const game of res.games) {
        const state = game.wx_capabilities[key].state;
        counts[key][state] = (counts[key][state] || 0) + 1;
      }
    }
    console.log(JSON.stringify({ games: res.games.length, counts, activeWrites: res.active_jobs?.length }));
    return;
  }
  if (argv.includes('--login')) {
    await runInteractiveDouyinLogin(argv.includes('--reset-douyin'));
    return;
  }
  if (argv.includes('--wx-login')) {
    await runInteractiveWechatMpLogin(argv.filter((a) => a !== '--wx-login'));
    return;
  }
  if (argv.includes('--wx-status')) {
    await pollSavedWechatMpSessions({ includeExpired: true, verbose: true, forceAll: true });
    if (headlessBrowser) await headlessBrowser.close().catch(() => {});
    return;
  }
  if (argv.includes('--wx-helper-sync')) {
    const gameArg = argv.find((a) => a !== '--wx-helper-sync' && !a.startsWith('-')) || '';
    const resolved = gameArg ? findStudioWxGame(gameArg)?.gameKey || gameArg : '';
    await pollAllGamesViaWxHelper({ targetGameKey: resolved, verbose: true });
    return;
  }
  if (argv.includes('--wx-filing')) {
    const gameArg = argv.find((a) => a !== '--wx-filing' && !a.startsWith('-')) || '';
    const targets = gameArg
      ? [findStudioWxGame(gameArg) || { gameKey: gameArg, displayName: gameArg }]
      : listSavedMpSessions().map((s) => ({ gameKey: s.gameKey, displayName: s.displayName || s.gameKey }));
    if (targets.length === 0) {
      console.log('[wx-filing] 尚无已绑定的微信 MP 会话，请先运行: node scripts/release-runner/runner.mjs --wx-login mohuo');
      return;
    }
    const browser = await ensureHeadlessBrowser();
    for (const t of targets) {
      const res = await probeWechatMpFilingHeadless(browser, t.gameKey, t.displayName);
      if (res.ok) {
        const f = res.filing;
        console.log(
          `[wx-filing] ✅ ${t.displayName} (${t.gameKey}) | 资质=${f.qualification_status} | 小游戏备案=${f.game_filing_status} | 小程序备案=${f.icp_filing_status} | 版本提审=${f.version_submit_ready ? '已解锁' : '未解锁'} | Set-Cookie=${res.setCookieCount} (${res.cookieTtl?.summary || ''})`,
        );
      } else {
        console.log(`[wx-filing] ⚠️  ${t.displayName} (${t.gameKey}) | ${res.reason}`);
      }
    }
    if (headlessBrowser) await headlessBrowser.close().catch(() => {});
    return;
  }
  if (argv.includes('--wx-channels-status')) {
    await pollWxChannelsBackground({ verbose: true });
    if (headlessBrowser) await headlessBrowser.close().catch(() => {});
    return;
  }
  if (argv.includes('--wx-feedback')) {
    const gameArg = argv.find((a) => a !== '--wx-feedback' && !a.startsWith('-')) || '';
    const resolved = gameArg ? findStudioWxGame(gameArg)?.gameKey || gameArg : '';
    await syncFeedbackForSavedWechatGames({ targetGameKey: resolved, verbose: true });
    return;
  }
  if (argv.includes('--wx-cps')) {
    await syncWxCpsForAllGames({ days: 30, verbose: true });
    return;
  }

  console.log('══════════════════════════════════════════════════════════════');
  console.log(`🚀 LuckyGua 双端发版 + 视频号全流程发行执行器已启动 (runner_id=${RUNNER_ID})`);
  console.log(`   后端地址: ${API.baseUrl}`);
  console.log(`   支持平台: ${PLATFORMS.join(', ')}, wx_channels, douyin_creator, kuaishou, xiaohongshu, bilibili`);
  console.log(`   Chrome:   ${fs.existsSync(CHROME_PATH) ? CHROME_PATH : 'Playwright default'}`);
  console.log(`   抖音 Profile: ${PROFILE_DIR}`);
  console.log(`   微信会话仓:   ${WX_MP_SESSION_DIR} (在审每 ${Math.round(WX_MP_POLL_INTERVAL_MS / 60000)}m 纯HTTP盯盘 · 稳态每 ${Math.round(WX_MP_IDLE_POLL_INTERVAL_MS / 60000)}m 轻保活 · 全16游每 ${Math.round(WX_HELPER_SYNC_INTERVAL_MS / 60000)}m 全局1登同步开发版)`);
  console.log(`   视频号会话仓: ${WX_CHANNELS_SESSION_DIR} (每 ${Math.round(WX_CHANNELS_POLL_INTERVAL_MS / 60000)} 分钟保活与同步播放数据)`);
  console.log('══════════════════════════════════════════════════════════════');

  await sendHeartbeat();
  void keepaliveAllBoundGames().catch(() => {});
  // 启动 10 秒后首轮纯 HTTP 静默保活并同步已登录的微信 MP 会话（按需分级频率）
  setTimeout(() => {
    void pollSavedWechatMpSessions({ forceAll: true }).catch(() => {});
  }, 10_000);
  // 启动 20 秒后使用全局 1 次登录（minigame-helper）批量同步全部 16 款游戏最新开发版到云端
  setTimeout(() => {
    void pollAllGamesViaWxHelper().catch(() => {});
  }, 20_000);
  // 启动 35 秒后首轮静默保活并同步已绑定的微信视频号会话与作品播放数据
  setTimeout(() => {
    void pollWxChannelsBackground().catch(() => {});
  }, 35_000);
  // 启动 55 秒后首轮静默拉取游戏圈与用户反馈，之后每 30 分钟自动拉取入库并触发 AI 价值筛选
  setTimeout(() => {
    void syncFeedbackForSavedWechatGames().catch(() => {});
  }, 55_000);
  // 启动 180 秒后首轮静默同步全 16 游微信 CPS 表现数据（与游戏圈采集错峰并共享 gamempMutex，避免互踢 40042），之后每 60 分钟自动刷新
  setTimeout(() => {
    void syncWxCpsForAllGames().catch(() => {});
  }, 180_000);
  setInterval(() => {
    void sendHeartbeat();
  }, 10_000);
  setInterval(() => {
    void pollSavedWechatMpSessions().catch(() => {});
  }, WX_MP_POLL_INTERVAL_MS);
  setInterval(() => {
    void pollAllGamesViaWxHelper().catch(() => {});
  }, WX_HELPER_SYNC_INTERVAL_MS);
  setInterval(() => {
    void pollWxChannelsBackground().catch(() => {});
  }, WX_CHANNELS_POLL_INTERVAL_MS);
  setInterval(() => {
    void syncFeedbackForSavedWechatGames().catch(() => {});
  }, WX_FEEDBACK_POLL_INTERVAL_MS);
  setInterval(() => {
    void syncWxCpsForAllGames().catch(() => {});
  }, WX_CPS_POLL_INTERVAL_MS);
  // 受控拟人化站内达人首轮私信队列（每 15 秒检查首条快速启动，发完后按 45–82 秒随机冷却防风控）
  setInterval(() => {
    void pollCreatorDmQueue().catch(() => {});
  }, 15_000);
  // 达人收件箱续聊回复队列（每 12 秒快速送达负责人确认的回复）
  setInterval(() => {
    void pollCreatorReplyQueue().catch(() => {});
  }, 12_000);
  // 达人收件箱双向回复自动同步（启动 20 秒后首轮同步，此后每 3 分钟静默拉取 B站/抖音新回复）
  setTimeout(() => {
    void syncCreatorInboxesBackground().catch(() => {});
  }, 20_000);
  setInterval(() => {
    void syncCreatorInboxesBackground().catch(() => {});
  }, 3 * 60_000);
  // 休眠唤醒立即抢救保活：若 macOS 休眠导致时钟跳变 > 90 秒，醒来第一时间立刻刷新所有微信 MP / 视频号会话
  setInterval(() => {
    const now = Date.now();
    const gap = now - lastWakeWatchAt;
    lastWakeWatchAt = now;
    if (gap > 90_000) {
      console.log(`[runner] ⏰ 检测到系统休眠唤醒（间隔 ${Math.round(gap / 1000)}s），立即抢救保活全部微信与视频号会话…`);
      void pollSavedWechatMpSessions({ forceAll: true }).catch(() => {});
      void pollAllGamesViaWxHelper().catch(() => {});
      void pollWxChannelsBackground().catch(() => {});
      void keepaliveAllBoundGames().catch(() => {});
    }
  }, 15_000);
  // 每 20 分钟自动保活本机所有已绑定的腾讯官方 minigame-helper 会话
  setInterval(() => {
    void keepaliveAllBoundGames().catch(() => {});
  }, 20 * 60_000);

  while (true) {
    try {
      // 轨道 A：小游戏提审/发外网任务（单通道串行，与微信 MP 成员授权互斥防争抢，不阻塞五平台内容发片）
      if (!busyJobId && !busyMpMemberJobId) {
        const res = await apiReq('POST', '/api/manage/releases/runner/claim', {
          runner_id: RUNNER_ID,
          platforms: PLATFORMS,
        }).catch(() => null);
        if (res && res.ok && res.job) {
          busyJobId = res.job.id;
          void processJob(res.job);
        }
      }

      // 轨道 C：微信 MP 全权限项目成员批量授权（串行单游推进，配合经分连续扫码台无缝逐款放行）
      if (!busyJobId && !busyMpMemberJobId) {
        const memRes = await apiReq('POST', '/api/manage/mp-members/runner/claim', {
          runner_id: RUNNER_ID,
        }).catch(() => null);
        if (memRes && memRes.ok && memRes.job) {
          busyMpMemberJobId = memRes.job.id;
          void processWxMpMemberJob(memRes.job);
        }
      }

      // 轨道 B：五平台内容发行并发车道（视频号/抖音/快手/小红书/B站跨平台并行，同平台同账号严格串行）
      let claimedAnySocial = false;
      while (activeSocialLanes.size < MAX_CONCURRENT_SOCIAL_JOBS) {
        const chRes = await apiReq('POST', '/api/publishing/channels/runner/claim', {
          runner_id: RUNNER_ID,
          busy_lanes: Array.from(activeSocialLanes.keys()),
        }).catch(() => null);
        if (!chRes || !chRes.ok || !chRes.job) break;
        const job = chRes.job;
        const laneKey = makeSocialLaneKey(job.platform, job.account_key);
        activeSocialLanes.set(laneKey, {
          jobId: job.id,
          platform: job.platform || 'wx_channels',
          accountKey: job.account_key || '',
          action: job.action || 'publish_video',
          startedAt: Date.now(),
        });
        claimedAnySocial = true;
        void processWxChannelsJob(job, laneKey);
      }
      if (claimedAnySocial) {
        continue;
      }
    } catch (err) {
      console.warn(`[runner] poll warn: ${err.message}`);
    }
    await new Promise((r) => setTimeout(r, 2500));
  }
}

main().catch((err) => {
  console.error('[runner] fatal:', err);
  process.exit(1);
});
