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
        ? await pageOrLocator.screenshot(
            fullPage ? { type: 'jpeg', quality: 78, fullPage: true } : { type: 'png' },
          )
        : null;
    if (!buf) return '';
    const mime = fullPage ? 'image/jpeg' : 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * 在页面中精准定位官方二维码（登录码或管理员确认码）并截图为 Base64 PNG，供手机小程序直接展示扫码。
 */
async function captureOfficialQr(page) {
  const selectors = [
    'img[src*="scanloginqrcode"]',
    'img[src*="qrcode"]',
    'img[src*="qr_code"]',
    'img[alt*="二维码"]',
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
    const pickAfter = (label) => {
      const re = new RegExp(`${label}[\\s\\S]{0,180}?v?(\\d+\\.\\d+\\.\\d+)`, 'i');
      const m = text.match(re);
      return m ? m[1] : '';
    };
    const onlineVer = pickAfter('线上版本');
    const auditVer = pickAfter('审核版本');
    const expVer = pickAfter('测试版本');
    let auditLabel = '';
    if (/审核通过/.test(text)) auditLabel = '过审待发外网';
    else if (/审核中|正在审核/.test(text)) auditLabel = '抖音审核中';
    else if (/审核不通过|审核驳回/.test(text)) auditLabel = '审核被驳回';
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

async function executeDouyinJob(page, job) {
  const appId = job.app_id;
  if (!appId) throw new Error(`游戏 ${job.display_name} 尚未配置抖音 AppID`);
  const versionUrl = `https://developer.open-douyin.com/microapp/${encodeURIComponent(appId)}/version`;

  await reportProgress(job.id, {
    status: 'running',
    step_text: `正在打开抖音开放平台（${job.display_name} 版本管理）…`,
  });

  await page.goto(versionUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForTimeout(2500);

  // 检查是否需要扫码登录
  const needLogin = async () => {
    const u = page.url();
    if (/\/login/i.test(u)) return true;
    const body = await page.locator('body').innerText().catch(() => '');
    return /请登录|扫码登录|账号密码登录/.test(body) && !/版本管理|测试版本|线上版本/.test(body);
  };

  if (await needLogin()) {
    // 自动切换到「扫码登录 / 抖音扫码」Tab，方便老板手机直接扫
    await clickFirstVisible(
      page,
      [
        'text=扫码登录',
        'text=抖音扫码登录',
        'text=抖音授权登录',
        '[class*="qr-switch"]',
        '[class*="qrcode-icon"]',
      ],
      2000,
    );
    await page.waitForTimeout(1200);
    await waitForScanCompletion(page, job.id, {
      stepText: '需要抖音管理员扫码登录开放平台',
      scanHint: '点击二维码放大/保存，用抖音 App 扫一扫确认登录，登录后将自动继续执行发版',
      isDone: async () => !(await needLogin()),
      refreshQrCheck: async () => {
        await clickFirstVisible(page, ['text=刷新', 'text=重新获取', 'text=点击刷新'], 800);
      },
    });
    if (!page.url().includes(`/microapp/${appId}/version`)) {
      await page.goto(versionUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    }
    await page.waitForTimeout(2500);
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
    const autoPublish = Boolean(job.options?.auto_publish);
    await reportProgress(job.id, {
      status: 'running',
      step_text: `正在定位测试版 v${job.version || ''} 并点击「提交审核」…`,
    });

    // 优先在匹配版本号所在卡片里点击提交审核，否则点页面第一个可见「提交审核」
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
        'text=提交审核',
      ]);
    }
    if (!clicked) {
      const shot = await screenshotDataUrl(page, false);
      throw Object.assign(new Error('在抖音版本管理页未找到「提交审核」按钮（可能当前已有审核中版本或测试包尚未上传）'), {
        screenshot: shot,
      });
    }

    await page.waitForTimeout(1800);

    // 若弹窗有更新说明文本框且为空，自动填入版本描述
    if (job.description) {
      try {
        const ta = page.locator('textarea').first();
        if (await ta.isVisible({ timeout: 1500 }).catch(() => false)) {
          const cur = await ta.inputValue().catch(() => '');
          if (!cur.trim()) await ta.fill(job.description.slice(0, 120));
        }
      } catch {}
    }

    // 勾选「审核通过后自动发布」（若老板在小程序里选择了过审自动发外网）
    if (autoPublish) {
      await clickFirstVisible(
        page,
        [
          'label:has-text("自动发布")',
          'text=审核通过后自动发布',
          'text=过审自动发布',
        ],
        1500,
      );
      await page.waitForTimeout(400);
    }

    // 点击弹窗确认提交按钮
    await clickFirstVisible(
      page,
      [
        '.semi-modal button:has-text("提交审核")',
        '.semi-modal button:has-text("确定")',
        '.semi-modal button:has-text("确认提交")',
        '.arco-modal button:has-text("提交审核")',
        '.arco-modal button:has-text("确定")',
        'button:has-text("确认提交")',
        'button:has-text("确定提交")',
      ],
      2500,
    );
    await page.waitForTimeout(2500);

    // 若抖音弹出扫码/二次核验窗，停机中继给手机扫码确认（绝不绕过）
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

    await page.waitForTimeout(1800);
    const snapshotAfter = await scrapeDouyinSnapshot(page);
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: autoPublish
        ? `抖音 v${job.version} 已提交审核（已勾选过审自动发外网）`
        : `抖音 v${job.version} 已提交审核，请查看控制台回执截图`,
      live_snapshot: snapshotAfter || snapshotBefore,
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'undo_audit') {
    const clicked = await clickFirstVisible(page, ['button:has-text("撤回审核")', 'text=撤回审核']);
    if (!clicked) throw new Error('抖音后台未找到「撤回审核」按钮（当前可能无审核中版本）');
    await page.waitForTimeout(1200);
    await clickFirstVisible(page, ['.semi-modal button:has-text("确定")', '.arco-modal button:has-text("确定")', 'button:has-text("确认撤回")', 'button:has-text("确定")'], 2000);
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
      ['.semi-modal button:has-text("确定")', '.semi-modal button:has-text("确认发布")', '.arco-modal button:has-text("确定")', 'button:has-text("确认发布")', 'button:has-text("确定")'],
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

async function executeWechatJob(page, job) {
  await reportProgress(job.id, {
    status: 'running',
    step_text: `正在打开微信公众平台（${job.display_name} 版本管理）…`,
  });

  await page.goto('https://mp.weixin.qq.com/', { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForTimeout(2000);

  let token = extractMpToken(page.url());
  // 若已登录但不是目标游戏账号，检查右上角账号名是否匹配
  if (token && job.display_name) {
    const headerText = await page.locator('body').innerText().catch(() => '');
    if (!headerText.includes(job.display_name)) {
      // 点击切换账号/退出，弹出目标游戏的管理员登录二维码
      await clickFirstVisible(page, ['text=退出', 'text=切换账号', '.weui-desktop-account__logout'], 1500);
      await page.waitForTimeout(1500);
      token = extractMpToken(page.url());
    }
  }

  if (!token) {
    // 切换微信扫码登录（MP 首页如是账号密码态则切换到扫码）
    await clickFirstVisible(page, ['text=扫码登录', 'text=使用微信扫码登录', '.login__type__container__scan'], 1500);
    await page.waitForTimeout(1200);
    await waitForScanCompletion(page, job.id, {
      stepText: `请微信扫码登录「${job.display_name}」公众平台`,
      scanHint: `微信内长按识别二维码，选择「${job.display_name}」确认登录，登录后将自动进入版本管理继续执行`,
      isDone: async () => Boolean(extractMpToken(page.url())),
      refreshQrCheck: async () => {
        await clickFirstVisible(page, ['text=刷新', 'text=重新加载'], 800);
      },
    });
    token = extractMpToken(page.url());
  }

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
      return /请使用管理员微信扫码|扫码确认|扫描二维码|身份验证/.test(t);
    };
    if (await hasQr()) {
      await waitForScanCompletion(page, job.id, {
        stepText: stepTitle,
        scanHint: hint,
        isDone: async () => !(await hasQr()),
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
    if (!clicked) throw new Error('微信版本管理页未找到「提交审核」按钮');

    await page.waitForTimeout(1500);
    // 勾选平台提审提示确认框并下一步
    await clickFirstVisible(page, ['label:has-text("我已阅读")', 'input[type="checkbox"]'], 1200);
    await clickFirstVisible(page, ['button:has-text("下一步")', 'button:has-text("继续提交")', 'button:has-text("确定")'], 2000);
    await page.waitForTimeout(1800);

    // 填版本描述（如页面有文本框）
    if (job.description) {
      try {
        const ta = page.locator('textarea').first();
        if (await ta.isVisible({ timeout: 1500 }).catch(() => false)) {
          await ta.fill(job.description.slice(0, 120));
        }
      } catch {}
    }

    await clickFirstVisible(page, ['button:has-text("提交审核")', 'button:has-text("确认提交")'], 2500);
    await waitForWechatConfirmQr(
      `微信提审 v${job.version} 需管理员扫码确认`,
      '微信内长按识别二维码，确认提交审核',
    );
    const shot = await screenshotDataUrl(page, false);
    await reportProgress(job.id, {
      status: 'succeeded',
      step_text: `微信 v${job.version} 已提交审核`,
      live_snapshot: await scrapeWechatSnapshot(page),
      result_screenshot_data_url: shot,
    });
    return;
  }

  if (job.action === 'undo_audit') {
    const clicked = await clickFirstVisible(page, ['button:has-text("撤回审核")', 'text=撤回审核']);
    if (!clicked) throw new Error('微信后台未找到「撤回审核」按钮');
    await page.waitForTimeout(1000);
    await clickFirstVisible(page, ['button:has-text("确定")', 'button:has-text("确认撤回")'], 2000);
    await waitForWechatConfirmQr('撤回审核需管理员扫码确认', '微信内长按识别二维码完成撤回');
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
    await clickFirstVisible(page, ['button:has-text("确定")', 'button:has-text("提交发布")', 'button:has-text("确认发布")'], 2000);
    await waitForWechatConfirmQr(
      `微信${isGray ? '灰度' : '全量'}发外网 v${job.version} 需管理员扫码`,
      '微信内长按识别官方发布二维码，扫码后立即全网生效！',
    );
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
    await clickFirstVisible(page, ['button:has-text("确定")', 'button:has-text("确认回退")'], 2000);
    await waitForWechatConfirmQr('微信版本回退需管理员扫码确认', '微信内长按识别二维码完成回退');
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
  try {
    const ctx = await ensureBrowserContext();
    page = await ctx.newPage();
    if (job.platform === 'douyin') {
      await executeDouyinJob(page, job);
    } else {
      await executeWechatJob(page, job);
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

async function main() {
  console.log('══════════════════════════════════════════════════════════════');
  console.log(`🚀 LuckyGua 双端发版执行器已启动 (runner_id=${RUNNER_ID})`);
  console.log(`   后端地址: ${API.baseUrl}`);
  console.log(`   支持平台: ${PLATFORMS.join(', ')}`);
  console.log(`   Chrome:   ${fs.existsSync(CHROME_PATH) ? CHROME_PATH : 'Playwright default'}`);
  console.log(`   Profile:  ${PROFILE_DIR}`);
  console.log('══════════════════════════════════════════════════════════════');

  await sendHeartbeat();
  setInterval(() => {
    void sendHeartbeat();
  }, 10_000);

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
