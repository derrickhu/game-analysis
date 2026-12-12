import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isLowSignalPostText,
  parseMpFeedbackDevice,
  stripHtmlToText,
} from '../wx-feedback-collector.mjs';

test('stripHtmlToText converts WeChat Game Circle HTML cleanly into readable lines', () => {
  const html =
    '<div class="circle-detail-wrapper_v1"><p><span>老翁玩灵宠消消塔过关登顶<br />过关斩将美名扬&nbsp;老将赵云亮银枪。</span></p></div>';
  const text = stripHtmlToText(html);
  assert.equal(text, '老翁玩灵宠消消塔过关登顶\n过关斩将美名扬 老将赵云亮银枪。');
});

test('parseMpFeedbackDevice extracts hardware & WeChat metadata from ext_json', () => {
  const raw = JSON.stringify({
    brand: 'HUAWEI',
    model: 'ART-AL00m',
    cpuType: 'vendor Kirin710',
    system: 'Android 10',
    platform: 'android',
    memorySize: 3688,
    version: '8.0.76',
    SDKVersion: '3.17.0',
    benchmarkLevel: 18,
  });
  const dev = parseMpFeedbackDevice(raw);
  assert.equal(dev.brand, 'HUAWEI');
  assert.equal(dev.model, 'ART-AL00m');
  assert.equal(dev.cpuType, 'vendor Kirin710');
  assert.equal(dev.memorySize, 3688);
  assert.equal(dev.wechatVersion, '8.0.76');
  assert.equal(dev.sdkVersion, '3.17.0');
});

test('parseMpFeedbackDevice returns null cleanly for invalid JSON', () => {
  assert.equal(parseMpFeedbackDevice(''), null);
  assert.equal(parseMpFeedbackDevice('{bad'), null);
});

test('isLowSignalPostText skips empty check-ins while preserving real player feedback', () => {
  assert.equal(isLowSignalPostText('', '打卡'), true);
  assert.equal(isLowSignalPostText('', '[强]'), true);
  assert.equal(isLowSignalPostText('', '1'), true);
  assert.equal(isLowSignalPostText('', '这游戏攻略好少啊'), false);
  assert.equal(isLowSignalPostText('黑屏', '进去玩不了'), false);
});
