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
  keepaliveAllBoundGames,
  submitWechatAuditViaHelper,
  syncWechatStatusViaHelper,
} from './wx-helper-registry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNNER_VERSION = '1.0.0';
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
let busyJobId = null;
let sharedContext = null;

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
      busy_job_id: busyJobId,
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

  const selectors = [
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
        const box = await el.boundingBox().catch(() => null);
        if (!box) continue;
        const ratio = box.width / Math.max(1, box.height);
        if (box.width >= 110 && box.width <= 460 && box.height >= 110 && box.height <= 460 && ratio >= 0.65 && ratio <= 1.55) {
          // 稍微外扩 14px 保留白边，便于微信/抖音识别
          const pad = 14;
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
    await page.waitForTimeout(1800);
  }
  throw new Error('等待手机扫码确认超时（4 分钟），请重新点击发起');
}

async function clickFirstVisible(page, selectors, timeout = 3000) {
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if (await loc.isVisible({ timeout }).catch(() => false)) {
        await loc.click();
        return true;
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

async function clearWechatCookies(context) {
  try {
    const cookies = await context.cookies();
    const keep = cookies.filter((c) => !/(weixin\.qq\.com|wechat\.com)/i.test(c.domain || ''));
    await context.clearCookies();
    if (keep.length > 0) await context.addCookies(keep);
  } catch {}
}

function extractMpToken(url) {
  const m = String(url || '').match(/[?&]token=(\d+)/);
  return m ? m[1] : '';
}

async function scrapeWechatSnapshot(page) {
  try {
    const text = await page.locator('body').innerText();
    const pickAfter = (label) => {
      const re = new RegExp(`${label}[\\s\\S]{0,180}?v?(\\d+\\.\\d+\\.\\d+)`, 'i');
      const m = text.match(re);
      return m ? m[1] : '';
    };
    const onlineVer = pickAfter('线上版本');
    const auditVer = pickAfter('审核版本');
    const expVer = pickAfter('开发版本');
    let auditLabel = '';
    if (/审核通过/.test(text)) auditLabel = '过审待发外网';
    else if (/审核中/.test(text)) auditLabel = '微信审核中';
    else if (/审核不通过/.test(text)) auditLabel = '审核被驳回';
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

async function ensureWechatLoginForGame(page, job) {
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
  };

  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.waitForTimeout(2000);

    let token = extractMpToken(page.url());
    if (token && job.display_name) {
      const bodyText = await page.locator('body').innerText().catch(() => '');
      if (!bodyText.includes(job.display_name)) {
        console.log(`[runner] 微信公众平台当前登录的不是「${job.display_name}」，自动清理 MP Cookie 切换账号…`);
        await clearWechatCookies(page.context());
        await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
        await page.waitForTimeout(1800);
        token = extractMpToken(page.url());
      }
    }

    if (!token) {
      await ensureQrMode();
      await waitForScanCompletion(page, job.id, {
        stepText: `请用手机微信「扫一扫」摄像头对准电脑/经分 Web 屏幕扫码登录「${job.display_name}」`,
        scanHint: `微信官方禁止相册识别/长按识别：请用管理员微信「扫一扫」摄像头对准电脑 Chrome 或经分 Web 屏幕扫码，选择「${job.display_name}」确认登录（或先在 Mac 绑定官方小游戏助手即可永久免扫码提审）`,
        isDone: async () => Boolean(extractMpToken(page.url())),
        refreshQrCheck: async () => {
          await clickFirstVisible(page, ['text=刷新', 'text=重新加载', 'text=点击刷新'], 800);
        },
      });
      token = extractMpToken(page.url());
      await page.waitForTimeout(1800);
    }

    if (!token) {
      throw new Error('微信公众平台登录失败，未获取到有效 token');
    }

    // 登录完成后严格复核目标游戏名，防止误选其它小游戏后误提审/误发外网
    const loggedBody = await page.locator('body').innerText().catch(() => '');
    if (!job.display_name || loggedBody.includes(job.display_name)) {
      return token;
    }

    console.warn(`[runner] 扫码后进入的账号不匹配目标游戏「${job.display_name}」，准备重试扫码…`);
    await clearWechatCookies(page.context());
  }

  throw new Error(`扫码登录的微信小游戏账号与目标「${job.display_name}」不一致，请重新点击并在微信里选择「${job.display_name}」`);
}

async function executeWechatJob(ensurePage, job) {
  // 优先走腾讯官方 @weadmin/minigame-helper Agent 网关（已绑定游戏 100% 免摄像头扫码、免开 Chrome，~2 秒直提审核/同步状态！）
  if (job.action === 'sync_status') {
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在通过腾讯官方小游戏助手同步「${job.display_name}」状态…`,
    });
    const helperRes = await syncWechatStatusViaHelper(job).catch((err) => ({
      available: false,
      reason: err?.message || String(err),
    }));
    if (helperRes.available && helperRes.ok) {
      await reportProgress(job.id, {
        status: 'succeeded',
        step_text: helperRes.step_text,
        live_snapshot: helperRes.live_snapshot,
      });
      return;
    }
    console.log(`[runner] ${job.display_name} sync_status 未命中官方助手免扫码通道 (${helperRes.reason})，降级走公众平台浏览器`);
  }

  if (job.action === 'submit_audit') {
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在通过腾讯官方小游戏助手免扫码提审「${job.display_name}」v${job.version}…`,
    });
    const helperRes = await submitWechatAuditViaHelper(job).catch((err) => ({
      available: false,
      reason: err?.message || String(err),
    }));
    if (helperRes.available) {
      if (helperRes.ok) {
        await reportProgress(job.id, {
          status: 'succeeded',
          step_text: helperRes.step_text,
          live_snapshot: helperRes.live_snapshot,
        });
        return;
      }
      throw new Error(helperRes.error || '腾讯官方代理提审失败');
    }
    console.log(`[runner] ${job.display_name} submit_audit 尚未绑定官方助手 (${helperRes.reason})，降级走公众平台扫码流程`);
  }

  const page = await ensurePage();
  await reportProgress(job.id, {
    status: 'running',
    step_text: `正在打开微信公众平台（${job.display_name} 版本管理）…`,
  });

  const token = await ensureWechatLoginForGame(page, job);

  // 直接进入微信版本管理页
  const versionPageUrl = `https://mp.weixin.qq.com/wxamp/wacodepage/getcodepage?token=${token}&lang=zh_CN`;
  await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForTimeout(2500);

  await reportProgress(job.id, {
    status: 'running',
    step_text: `已进入微信「${job.display_name}」版本管理页…`,
    qr_image_data_url: null,
  });

  const snapshotBefore = await scrapeWechatSnapshot(page);

  if (job.action === 'sync_status') {
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `已同步微信后台三态（线上 ${snapshotBefore?.online_version || '未上线'} · 开发/体验 ${snapshotBefore?.exp_version || '-'}）`,
      live_snapshot: snapshotBefore,
      result_screenshot_data_url: shot,
    });
    return;
  }

  const waitForWechatConfirmQr = async (stepTitle, hint) => {
    await page.waitForTimeout(1500);
    const hasQr = async () => {
      const t = await page.locator('body').innerText().catch(() => '');
      if (/请使用.*微信扫|扫码确认|扫码验证|扫描二维码|身份验证|安全验证|用微信扫一扫|请扫码/.test(t)) {
        return true;
      }
      const qrImg = await page
        .locator('.weui-desktop-dialog img[src*="qr"], img[src*="qrcheck"], img[src*="scanloginqrcode"]')
        .first()
        .isVisible({ timeout: 500 })
        .catch(() => false);
      return qrImg;
    };
    if (await hasQr()) {
      await waitForScanCompletion(page, job.id, {
        stepText: stepTitle,
        scanHint: hint,
        isDone: async () => !(await hasQr()),
        refreshQrCheck: async () => {
          await clickFirstVisible(page, ['.weui-desktop-dialog text=刷新', 'text=点击刷新', 'text=重新加载'], 600);
        },
      });
      await page.waitForTimeout(2000);
    }
  };

  if (job.action === 'submit_audit') {
    let clicked = false;
    if (job.version) {
      const rowBtn = page
        .locator(`xpath=//*[contains(text(), "${job.version}")]/ancestor::*[.//button[contains(., "提交审核")]][1]//button[contains(., "提交审核")]`)
        .first();
      if (await rowBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
        await rowBtn.click();
        clicked = true;
      }
    }
    if (!clicked) {
      clicked = await clickFirstVisible(page, ['button:has-text("提交审核")', 'text=提交审核']);
    }
    if (!clicked) throw new Error('微信版本管理页未找到「提交审核」按钮（请确认是否已有开发版本或已有版本在审核中）');

    await page.waitForTimeout(1500);
    // 1. 若弹出提审须知/确认框，勾选并点击继续提交/下一步
    await clickFirstVisible(page, ['label:has-text("我已阅读")', '.weui-desktop-dialog input[type="checkbox"]', 'input[type="checkbox"]'], 1200);
    await clickFirstVisible(page, ['.weui-desktop-dialog button:has-text("继续提交")', '.weui-desktop-dialog button:has-text("下一步")', 'button:has-text("下一步")', 'button:has-text("继续提交")', 'button:has-text("确定")'], 2000);
    await page.waitForTimeout(1800);

    // 2. 部分小游戏在进入提审表单前会先弹一次管理员安全扫码
    await waitForWechatConfirmQr(
      `微信提审 v${job.version} 需管理员扫码验证`,
      '请用该小游戏管理员微信扫描二维码，验证通过后自动填写并提交审核',
    );

    // 3. 填版本描述（如页面有文本框）
    if (job.description) {
      try {
        const ta = page.locator('textarea').first();
        if (await ta.isVisible({ timeout: 1500 }).catch(() => false)) {
          await ta.fill(job.description.slice(0, 120));
        }
      } catch {}
    }

    await clickFirstVisible(page, ['button:has-text("提交审核")', 'button:has-text("确认提交")', 'button:has-text("提交")'], 2500);
    await waitForWechatConfirmQr(
      `微信提审 v${job.version} 需管理员扫码确认`,
      '请用该小游戏管理员微信扫描确认二维码，扫码后立即提交审核',
    );

    // 4. 严格验真：回到版本管理页确认「审核版本」已进入审核中
    await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const snapAfter = await scrapeWechatSnapshot(page);
    const bodyAfter = await page.locator('body').innerText().catch(() => '');
    const shot = await screenshotDataUrl(page, false);
    const verified = Boolean(snapAfter?.audit_version || /审核中|审核通过/.test(bodyAfter));
    if (!verified) {
      throw Object.assign(
        new Error('已执行提审操作，但刷新微信版本管理页未检测到「审核中」版本，请查看现场截图确认是否有必填项未填写'),
        { screenshot: shot },
      );
    }
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `微信 v${job.version} 已真实提交审核`,
      live_snapshot: snapAfter,
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'undo_audit') {
    const clicked = await clickFirstVisible(page, ['button:has-text("撤回审核")', 'text=撤回审核']);
    if (!clicked) throw new Error('微信后台未找到「撤回审核」按钮');
    await page.waitForTimeout(1000);
    await clickFirstVisible(page, ['.weui-desktop-dialog button:has-text("确定")', 'button:has-text("确定")', 'button:has-text("确认撤回")'], 2000);
    await waitForWechatConfirmQr('撤回审核需管理员扫码确认', '请用管理员微信扫码确认撤回审核');
    await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `微信 v${job.version} 已撤回审核`,
      live_snapshot: await scrapeWechatSnapshot(page),
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'publish_full' || job.action === 'publish_gray') {
    const isGray = job.action === 'publish_gray';
    const clicked = await clickFirstVisible(
      page,
      isGray
        ? ['button:has-text("分阶段发布")', 'button:has-text("灰度发布")', 'text=分阶段发布']
        : ['button:has-text("提交发布")', 'button:has-text("全量发布")', 'text=提交发布'],
    );
    if (!clicked) throw new Error(`微信后台未找到「${isGray ? '分阶段发布' : '提交发布'}」按钮（请确认审核是否已通过）`);
    await page.waitForTimeout(1200);
    if (isGray && job.options?.gray_percent) {
      try {
        const inp = page.locator('input[type="number"], input[placeholder*="比例"]').first();
        if (await inp.isVisible({ timeout: 1500 }).catch(() => false)) {
          await inp.fill(String(job.options.gray_percent));
        }
      } catch {}
    }
    await clickFirstVisible(page, ['.weui-desktop-dialog button:has-text("确定")', 'button:has-text("确定")', 'button:has-text("提交发布")', 'button:has-text("确认发布")'], 2000);
    await waitForWechatConfirmQr(
      `微信${isGray ? '灰度' : '全量'}发外网 v${job.version} 需管理员扫码`,
      '请用管理员微信扫描官方发布二维码，扫码确认后立即外网生效！',
    );
    await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(2200);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: isGray
        ? `微信 v${job.version} 已开启 ${job.options?.gray_percent || 10}% 灰度发布`
        : `微信 v${job.version} 已全量发布上线`,
      live_snapshot: await scrapeWechatSnapshot(page),
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'rollback') {
    const clicked = await clickFirstVisible(page, ['button:has-text("版本回退")', 'text=版本回退']);
    if (!clicked) throw new Error('微信后台未找到「版本回退」按钮');
    await page.waitForTimeout(1000);
    await clickFirstVisible(page, ['.weui-desktop-dialog button:has-text("确定")', 'button:has-text("确定")', 'button:has-text("确认回退")'], 2000);
    await waitForWechatConfirmQr('微信版本回退需管理员扫码确认', '请用管理员微信扫码完成回退');
    await page.goto(versionPageUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 }).catch(() => {});
    await page.waitForTimeout(2000);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: '微信线上版本回退已完成',
      live_snapshot: await scrapeWechatSnapshot(page),
      result_screenshot_data_url: shot,
    });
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
      await executeWechatJob(ensurePage, job);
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

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--login')) {
    await runInteractiveDouyinLogin(argv.includes('--reset-douyin'));
    return;
  }

  console.log('══════════════════════════════════════════════════════════════');
  console.log(`🚀 LuckyGua 双端发版执行器已启动 (runner_id=${RUNNER_ID})`);
  console.log(`   后端地址: ${API.baseUrl}`);
  console.log(`   支持平台: ${PLATFORMS.join(', ')}`);
  console.log(`   Chrome:   ${fs.existsSync(CHROME_PATH) ? CHROME_PATH : 'Playwright default'}`);
  console.log(`   Profile:  ${PROFILE_DIR}`);
  console.log('══════════════════════════════════════════════════════════════');

  await sendHeartbeat();
  void keepaliveAllBoundGames().catch(() => {});
  setInterval(() => {
    void sendHeartbeat();
  }, 10_000);
  // 每 20 分钟自动保活本机所有已绑定的腾讯官方 minigame-helper 会话
  setInterval(() => {
    void keepaliveAllBoundGames().catch(() => {});
  }, 20 * 60_000);

  while (true) {
    try {
      if (!busyJobId) {
        const res = await apiReq('POST', '/api/manage/releases/runner/claim', {
          runner_id: RUNNER_ID,
          platforms: PLATFORMS,
        });
        if (res && res.ok && res.job) {
          await processJob(res.job);
          continue;
        }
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
