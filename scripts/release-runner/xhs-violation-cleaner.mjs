#!/usr/bin/env node
/**
 * 小红书「未通过」违规笔记安全分批清理工具（防批量删帖二次限流）
 *
 * 设计原则：
 * 1. 只处理「未通过」Tab（tab_status = 3）里的违规笔记，绝不触碰任何「已发布」正常笔记；
 * 2. 强制单次上限（默认 --max=4，绝对上限 6），且每删 1 条随机停顿 8–13 秒模拟真人操作，
 *    杜绝 1 分钟内暴力删光十几篇触发小红书「异常批量删帖」二次风控；
 * 3. 优先级：站外引流（「推广其他平台」）优先 → 其次最早 / 仅自己可见 / 最低曝光的「AI托管笔记」；
 * 4. 严格检测持久化 Profile `SingletonLock`，若本机执行器正在使用小红书车道则优雅等待，绝不硬撞锁。
 *
 * 用法：
 *   node scripts/release-runner/xhs-violation-cleaner.mjs --dry-run --max=4
 *   node scripts/release-runner/xhs-violation-cleaner.mjs --apply --max=4
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require(path.resolve(path.dirname(new URL(import.meta.url).pathname), 'node_modules/playwright-core'));

const SOCIAL_PROFILE_DIR = path.join(os.homedir(), '.config/luckygua-release-runner/social-profiles');
const XHS_PROFILE_DIR = path.join(SOCIAL_PROFILE_DIR, 'xiaohongshu__luckygua_xhs');
const MAC_CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isProfileBusy(profileDir) {
  try {
    const lockPath = path.join(profileDir, 'SingletonLock');
    const linkTarget = fs.readlinkSync(lockPath);
    const m = String(linkTarget || '').match(/-(\d+)$/);
    if (!m) return false;
    const pid = Number(m[1]);
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      // stale lock from dead process
      try {
        fs.unlinkSync(lockPath);
      } catch {}
      return false;
    }
  } catch {
    return false;
  }
}

function parseArgs(argv) {
  const apply = argv.includes('--apply');
  const maxArg = argv.find((a) => a.startsWith('--max='));
  const maxCount = Math.max(1, Math.min(6, Number(maxArg ? maxArg.split('=')[1] : 4) || 4));
  return { apply, maxCount };
}

function scorePriority(note) {
  const punish = String(note.punish_reason || '');
  const isExternalRedirect = /推广其他平台|引导他人前往其他平台/.test(punish);
  const isSelfOnly = /仅自己可见/.test(String(note.permission_msg || ''));
  const views = Number(note.view_count || 0);
  // 站外引流最先清，其次仅自己可见，其次按曝光升序（先删 1–6 曝光的）
  return (isExternalRedirect ? 0 : isSelfOnly ? 1000 : 2000) + Math.min(views, 999);
}

async function main() {
  const { apply, maxCount } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(XHS_PROFILE_DIR)) {
    throw new Error(`未找到小红书持久化登录目录：${XHS_PROFILE_DIR}`);
  }

  let workProfile = XHS_PROFILE_DIR;
  let tmpClone = '';

  if (!apply) {
    tmpClone = `/tmp/xhs_cleaner_dryrun_${Date.now()}`;
    execSync(`cp -cR "${XHS_PROFILE_DIR}" "${tmpClone}"`);
    for (const f of ['SingletonLock', 'SingletonCookie', 'SingletonSocket']) {
      try { fs.unlinkSync(path.join(tmpClone, f)); } catch {}
    }
    workProfile = tmpClone;
  } else {
    // 最多等待 90 秒让正在执行的草稿上传任务释放 Profile 锁
    const waitDeadline = Date.now() + 90_000;
    while (isProfileBusy(XHS_PROFILE_DIR)) {
      if (Date.now() > waitDeadline) {
        throw new Error('小红书浏览器 Profile 持续被执行器占用超过 90 秒，请稍后重试');
      }
      console.log('[xhs-cleaner] 小红书车道忙碌中，等待 3 秒释放锁…');
      await sleep(3000);
    }
  }

  let ctx;
  try {
    ctx = await chromium.launchPersistentContext(workProfile, {
      headless: true,
      executablePath: MAC_CHROME_PATH,
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      args: ['--disable-blink-features=AutomationControlled'],
    });
    const page = ctx.pages()[0] || (await ctx.newPage());

    const tab3Notes = new Map();
    page.on('response', async (res) => {
      const u = res.url();
      if (res.status() !== 200 || !u.includes('/note/user/posted')) return;
      if (!u.includes('tab=3')) return;
      try {
        const j = await res.json();
        for (const n of j?.data?.notes || []) {
          if (n?.id) tab3Notes.set(String(n.id), n);
        }
      } catch {}
    });

    await page.goto('https://creator.xiaohongshu.com/new/note-manager', {
      waitUntil: 'domcontentloaded',
      timeout: 25_000,
    });
    await sleep(3000);
    if (page.url().includes('/login')) {
      throw new Error('小红书创作者登录态已失效，请先在 GameOS 扫码续期');
    }

    // 关掉偶发的新手引导气泡
    const knowBtn = page.locator('text=我知道了').first();
    if (await knowBtn.isVisible().catch(() => false)) {
      await knowBtn.click().catch(() => {});
      await sleep(400);
    }

    // 切换到「未通过」Tab
    await page.locator('text=未通过').first().click();
    await sleep(2800);

    // 滚动加载全部未通过笔记
    for (let i = 0; i < 4; i += 1) {
      await page.evaluate(() => window.scrollBy(0, 1200));
      await sleep(900);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    await sleep(600);

    const allViolated = Array.from(tab3Notes.values()).sort((a, b) => scorePriority(a) - scorePriority(b));
    const batch = allViolated.slice(0, maxCount);

    console.log(
      JSON.stringify(
        {
          mode: apply ? 'APPLY' : 'DRY_RUN',
          total_violated_found: allViolated.length,
          selected_batch_count: batch.length,
          remaining_after_batch: Math.max(0, allViolated.length - batch.length),
          selected: batch.map((n) => ({
            id: n.id,
            title: n.display_title,
            time: n.time,
            views: n.view_count,
            category: /其他平台|引导他人前往/.test(String(n.punish_reason || '')) ? '推广其他平台' : 'AI托管笔记',
          })),
        },
        null,
        2,
      ),
    );

    if (!apply || batch.length === 0) {
      return;
    }

    const deleted = [];
    const failed = [];

    for (let idx = 0; idx < batch.length; idx += 1) {
      const target = batch[idx];
      const title = String(target.display_title || '').trim();
      const timeStr = String(target.time || '').trim();
      try {
        // 精准定位匹配标题 + 发布时间的 .note-card，防止同标题误删
        const cards = page.locator('.note-card');
        const totalCards = await cards.count();
        let matchedCard = null;
        for (let c = 0; c < totalCards; c += 1) {
          const card = cards.nth(c);
          const txt = await card.innerText().catch(() => '');
          if (txt.includes(title) && (!timeStr || txt.includes(timeStr))) {
            matchedCard = card;
            break;
          }
        }
        if (!matchedCard) {
          failed.push({ id: target.id, title, reason: '未在当前未通过列表中定位到对应卡片' });
          continue;
        }

        await matchedCard.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(500);
        await matchedCard.hover();
        await sleep(600);

        const delBtn = matchedCard.locator('.note-card__action-btn--del').first();
        await delBtn.click({ timeout: 5000 });
        await sleep(800);

        // 等待删除二次确认弹窗并监听删除接口回执
        let deleteApiOk = false;
        const onDelResp = async (res) => {
          const u = res.url();
          if (res.request().method() === 'POST' && /\/note\/delete|delete_note/i.test(u)) {
            try {
              const j = await res.json();
              if (j?.success === true || Number(j?.code) === 0) deleteApiOk = true;
            } catch {}
          }
        };
        page.on('response', onDelResp);
        try {
          const confirmBtn = page
            .locator(
              '[role="dialog"] button:has-text("确定"), [role="dialog"] button:has-text("确认"), .d-modal button:has-text("确定"), .d-modal button:has-text("删除"), button.d-button--danger:has-text("确定"), button:has-text("确认删除")',
            )
            .first();
          await confirmBtn.waitFor({ state: 'visible', timeout: 6000 });
          await confirmBtn.click({ timeout: 5000 });
          await sleep(2200);
        } finally {
          page.off('response', onDelResp);
        }

        // 复核卡片是否已从「未通过」列表中消失
        const stillExists = await page
          .evaluate(
            ({ t, tm }) => {
              const els = Array.from(document.querySelectorAll('.note-card'));
              return els.some((el) => {
                const txt = el.innerText || '';
                return txt.includes(t) && (!tm || txt.includes(tm));
              });
            },
            { t: title, tm: timeStr },
          )
          .catch(() => false);

        if (deleteApiOk || !stillExists) {
          deleted.push({
            id: target.id,
            title,
            time: timeStr,
            category: /其他平台|引导他人前往/.test(String(target.punish_reason || '')) ? '推广其他平台' : 'AI托管笔记',
            verified_api: deleteApiOk,
            verified_gone: !stillExists,
          });
        } else {
          failed.push({ id: target.id, title, reason: '点击确认后卡片仍在列表，未确认删除' });
        }

        // 真人节拍间隔 7–11 秒，防批量删除风控
        if (idx < batch.length - 1) {
          const pauseMs = 7000 + Math.floor(Math.random() * 4000);
          await sleep(pauseMs);
        }
      } catch (err) {
        failed.push({ id: target.id, title, reason: err instanceof Error ? err.message : String(err) });
      }
    }

    // 读取清理后剩余「未通过」数量
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
    await sleep(2500);
    await page.locator('text=未通过').first().click().catch(() => {});
    await sleep(2500);
    const remainingVisible = await page.locator('.note-card').count().catch(() => -1);

    console.log(
      '=== CLEANUP RESULT ===\n' +
        JSON.stringify(
          {
            deleted_count: deleted.length,
            failed_count: failed.length,
            remaining_violated_on_first_screen: remainingVisible,
            deleted,
            failed,
          },
          null,
          2,
        ),
    );
  } finally {
    if (ctx) await ctx.close().catch(() => {});
    if (tmpClone) fs.rmSync(tmpClone, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[xhs-cleaner] ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
