import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SOCIAL_PLATFORMS,
  cleanSocialAccountKey,
  clickFirstVisible,
  computeXhsPublishBtnClickPoint,
  formatPlatformCaption,
  matchesFileInputAccept,
  normalizePublisherPlatform,
  sanitizePlatformTitle,
  summarizeSocialCookieTtl,
} from '../multi-platform-publisher.mjs';

test('normalizePublisherPlatform maps supported social platforms and defaults safely', () => {
  assert.equal(normalizePublisherPlatform('douyin'), 'douyin');
  assert.equal(normalizePublisherPlatform('XIAOHONGSHU'), 'xiaohongshu');
  assert.equal(normalizePublisherPlatform('bilibili'), 'bilibili');
  assert.equal(normalizePublisherPlatform('wx_channels'), 'wx_channels');
  assert.equal(normalizePublisherPlatform('unknown_platform'), 'wx_channels');
});

test('sanitizePlatformTitle enforces platform title length limits cleanly', () => {
  const longTitle = '这是一个超级超级长的小红书测试标题用来验证超过二十个字之后会自动截断不报错';
  assert.equal(sanitizePlatformTitle('xiaohongshu', longTitle).length <= 20, true);
  assert.equal(sanitizePlatformTitle('douyin', longTitle).length <= 30, true);
  assert.equal(sanitizePlatformTitle('bilibili', longTitle).length <= 80, true);
  assert.equal(sanitizePlatformTitle('douyin', '   ', '默认标题'), '默认标题');
});

test('formatPlatformCaption appends deduplicated hashtags for douyin/xhs and keeps bilibili tags separate', () => {
  const dy = formatPlatformCaption('douyin', '武松掀桌清屏 #水浒', ['水浒', '#解压小游戏', '摸鱼']);
  assert.equal(dy.body.includes('#解压小游戏 #摸鱼'), true);
  assert.equal((dy.body.match(/#水浒/g) || []).length, 1);

  const bili = formatPlatformCaption('bilibili', '独立开发手办日志', ['独立游戏', '#水浒']);
  assert.equal(bili.body, '独立开发手办日志');
  assert.deepEqual(bili.tags, ['独立游戏', '水浒']);
});

test('summarizeSocialCookieTtl detects valid auth cookies per platform', () => {
  const now = 1_700_000_000_000;
  const bili = summarizeSocialCookieTtl(
    'bilibili',
    { cookies: [{ name: 'SESSDATA', value: 'abc', expires: now / 1000 + 3600 * 12 }] },
    now,
  );
  assert.equal(bili.hasAuthCookie, true);
  assert.equal(bili.summary.includes('SESSDATA=12h'), true);

  const emptyDy = summarizeSocialCookieTtl('douyin', { cookies: [{ name: 'foo', value: 'bar' }] }, now);
  assert.equal(emptyDy.hasAuthCookie, false);
  assert.equal(cleanSocialAccountKey('xiaohongshu', ''), SOCIAL_PLATFORMS.xiaohongshu.defaultAccountKey);
});

test('multi-platform-publisher never mixes comma CSS selectors with text= engine', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const src = fs.readFileSync(path.join(dir, '..', 'multi-platform-publisher.mjs'), 'utf-8');
  const locatorMatches = [...src.matchAll(/\.locator\(\s*(['"`])([^'"`]+)\1\s*\)/g)].map((m) => m[2]);
  for (const sel of locatorMatches) {
    if (sel.includes(',') && /\btext=/.test(sel)) {
      assert.fail(`Invalid Playwright mixed CSS + text= selector found: ${sel}`);
    }
  }
  assert.equal(
    SOCIAL_PLATFORMS.bilibili.loginUrl.includes('member.bilibili.com'),
    true,
    'Bilibili loginUrl should redirect to creator center via gourl',
  );
});

test('clickFirstVisible safely skips throwing or hidden locators and clicks first visible match', async () => {
  let clicked = '';
  const fakeRoot = {
    locator(sel) {
      return {
        first() {
          return {
            async isVisible() {
              if (sel === 'bad') throw new Error('syntax error');
              return sel === 'good';
            },
            async click() {
              clicked = sel;
            },
          };
        },
      };
    },
    getByText(txt) {
      return {
        first() {
          return {
            async isVisible() {
              return txt === '扫码登录';
            },
            async click() {
              clicked = `text:${txt}`;
            },
          };
        },
      };
    },
  };
  assert.equal(await clickFirstVisible(fakeRoot, ['bad', 'hidden', 'good']), true);
  assert.equal(clicked, 'good');
  assert.equal(await clickFirstVisible(fakeRoot, ['hidden', { text: '扫码登录' }]), true);
  assert.equal(clicked, 'text:扫码登录');
});

test('matchesFileInputAccept recognizes Xiaohongshu extension-only video/image accept lists', () => {
  const xhsVideoAccept = '.mp4,.mov,.flv,.f4v,.mkv,.rm,.rmvb,.m4v,.mpg,.mpeg,.ts';
  const xhsImageAccept = '.jpg,.jpeg,.png,.webp';
  assert.equal(matchesFileInputAccept(xhsVideoAccept, 'video'), true);
  assert.equal(matchesFileInputAccept(xhsVideoAccept, 'image'), false);
  assert.equal(matchesFileInputAccept(xhsImageAccept, 'image'), true);
  assert.equal(matchesFileInputAccept(xhsImageAccept, 'video'), false);
  assert.equal(matchesFileInputAccept('video/*', 'video'), true);
  assert.equal(matchesFileInputAccept('', 'video'), true);
});

test('computeXhsPublishBtnClickPoint targets red Publish pill and white Draft pill inside closed shadow bar', () => {
  const rect = { x: 331, y: 810, width: 680, height: 90 };
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: false, hasSaveDraft: true }), { x: 742, y: 855 });
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: true, hasSaveDraft: true }), { x: 600, y: 855 });
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: false, hasSaveDraft: false }), { x: 671, y: 855 });
});
