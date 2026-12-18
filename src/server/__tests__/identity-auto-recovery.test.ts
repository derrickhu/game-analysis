import assert from 'node:assert/strict';
import test from 'node:test';

import {
  defaultStaggerHoursForPlatform,
  isAuthSessionFailureError,
} from '../wx-channels/scheduling';

test('defaultStaggerHoursForPlatform enforces per-platform account growth pacing', () => {
  assert.equal(defaultStaggerHoursForPlatform('douyin'), 22);
  assert.equal(defaultStaggerHoursForPlatform('kuaishou'), 6);
  assert.equal(defaultStaggerHoursForPlatform('xiaohongshu'), 10);
  assert.equal(defaultStaggerHoursForPlatform('bilibili'), 24);
  assert.equal(defaultStaggerHoursForPlatform('wx_channels'), 4);
});

test('isAuthSessionFailureError classifies QR, cookie, and SMS/security verification timeouts as auto-recoverable', () => {
  assert.equal(
    isAuthSessionFailureError('等待快手创作者发布安全验证超时（10 分钟），作品尚未发布'),
    true,
  );
  assert.equal(isAuthSessionFailureError('B站短信验证超时，请重试'), true);
  assert.equal(isAuthSessionFailureError('微信视频号登录态已失效，请重新扫码'), true);
  assert.equal(isAuthSessionFailureError('视频素材 CDN 404 不存在'), false);
});
