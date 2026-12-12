import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SOCIAL_PLATFORMS,
  cleanSocialAccountKey,
  formatPlatformCaption,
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
