import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isGamempSessionInvalidError,
  isLowSignalPostText,
  parseMpFeedbackDevice,
  stripHtmlToText,
  summarizeFeedbackSyncOutcome,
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

test('summarizeFeedbackSyncOutcome fails loudly when gateway expired or all game circles fail', () => {
  const expired = summarizeFeedbackSyncOutcome({
    gamesScanned: 16,
    totalFetched: 0,
    totalInserted: 0,
    gatewayError: '微信 MP 会话已全部过期',
    results: [],
  });
  assert.equal(expired.status, 'failed');
  assert.match(expired.error_message, /已全部过期/);

  const allErr = summarizeFeedbackSyncOutcome({
    gamesScanned: 2,
    totalFetched: 0,
    totalInserted: 0,
    results: [
      { gameKey: 'biehuang', name: '宋江别慌张', channels: [{ source: 'wechat_game_circle', status: 'error', message: 'timeout' }] },
      { gameKey: 'huahua', name: '花花妙屋', channels: [{ source: 'wechat_game_circle', status: 'error', message: 'ret=-1' }] },
    ],
  });
  assert.equal(allErr.status, 'failed');
  assert.match(allErr.error_message, /全部拉取失败/);

  const partial = summarizeFeedbackSyncOutcome({
    gamesScanned: 2,
    totalFetched: 12,
    totalInserted: 1,
    results: [
      { gameKey: 'biehuang', name: '宋江别慌张', channels: [{ source: 'wechat_game_circle', status: 'ok', fetched_count: 12 }] },
      { gameKey: 'huahua', name: '花花妙屋', channels: [{ source: 'wechat_game_circle', status: 'error', message: 'HTTP 502' }] },
    ],
  });
  assert.equal(partial.status, 'succeeded');
  assert.equal(partial.partial, true);
  assert.match(partial.step_text, /⚠️ 部分更新/);

  const ok = summarizeFeedbackSyncOutcome({
    gamesScanned: 2,
    totalFetched: 12,
    totalInserted: 2,
    results: [
      { gameKey: 'biehuang', name: '宋江别慌张', channels: [{ source: 'wechat_game_circle', status: 'ok', fetched_count: 12 }] },
      { gameKey: 'sanguozc', name: '三国占城令', channels: [{ source: 'wechat_game_circle', status: 'needs_bind', fetched_count: 0 }] },
    ],
  });
  assert.equal(ok.status, 'succeeded');
  assert.equal(ok.partial, false);
  assert.match(ok.step_text, /已同步至最新/);
});

test('isGamempSessionInvalidError detects 40042 / -10184001 plugin session eviction', () => {
  assert.equal(isGamempSessionInvalidError(40042, 'invalid plugin session'), true);
  assert.equal(isGamempSessionInvalidError(-10184001, '无效token'), true);
  assert.equal(isGamempSessionInvalidError(-10000400, '参数错误，请刷新页面重试'), false);
});
