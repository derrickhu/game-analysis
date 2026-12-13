import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildVariedIcebreakerDm,
  classifyDmDeliveryError,
  extractContactFromReply,
  heuristicAnalyzeCreatorReply,
  nextShanghaiMorningMs,
  resolveAutoOutreachStatus,
} from '../creator-inbox-ai';

test('extractContactFromReply extracts real WeChat ID and email without false positives', () => {
  const r1 = extractContactFromReply('有兴趣，加我微信 wx_gamer889 备注小游戏');
  assert.equal(r1.wechat, 'wx_gamer889');
  assert.equal(r1.email, '');

  const r2 = extractContactFromReply('把资料发我邮箱 bd_test@studio.cn 吧');
  assert.equal(r2.email, 'bd_test@studio.cn');
  assert.equal(r2.wechat, '');

  const r3 = extractContactFromReply('谢谢你的喜欢～');
  assert.equal(r3.wechat, '');
  assert.equal(r3.email, '');
});

test('heuristicAnalyzeCreatorReply classifies auto_reply, high_intent, asking_fee & declined cleanly', () => {
  const auto = heuristicAnalyzeCreatorReply({
    creatorName: '测试UP',
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/biehuang',
    bdWechat: 'pansy_xy',
    latestInbound: '谢谢你的喜欢～',
  });
  assert.equal(auto.intent, 'auto_reply');
  assert.equal(auto.draft_reply, '');

  const wechatLead = heuristicAnalyzeCreatorReply({
    creatorName: '龙眼皮',
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/biehuang',
    bdWechat: 'pansy_xy',
    latestInbound: '看着不错，加我微信 longyan_888 聊',
  });
  assert.equal(wechatLead.intent, 'high_intent');
  assert.equal(wechatLead.extracted_wechat, 'longyan_888');
  assert.ok(wechatLead.draft_reply.includes('pansy_xy'));

  const fee = heuristicAnalyzeCreatorReply({
    creatorName: '老芒果OL',
    gameKey: 'songjiang',
    displayName: '营救宋江',
    kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/songjiang',
    bdWechat: 'pansy_xy',
    latestInbound: '你们这个给坑位费报价吗？',
  });
  assert.equal(fee.intent, 'asking_fee');
  assert.ok(fee.draft_reply.includes('45% 注册 + 45% 30天回流'));
  assert.ok(fee.draft_reply.includes('pansy_xy'));

  const declined = heuristicAnalyzeCreatorReply({
    creatorName: '测试UP2',
    gameKey: 'hotpot',
    displayName: '别捞水果',
    kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/hotpot',
    bdWechat: 'pansy_xy',
    latestInbound: '不好意思最近档期满了暂不接广',
  });
  assert.equal(declined.intent, 'declined');
});

test('resolveAutoOutreachStatus drives full lifecycle automatically without manual dropdown edits', () => {
  assert.equal(resolveAutoOutreachStatus('queued', { type: 'dm_sent' }), 'contacted');
  assert.equal(resolveAutoOutreachStatus('queued', { type: 'copy_contact' }), 'contacted');

  // Auto-reply greetings must NEVER flip contacted -> replied
  assert.equal(
    resolveAutoOutreachStatus('contacted', { type: 'inbound_message', intent: 'auto_reply' }),
    'contacted',
  );

  // Real reply advances to replied
  assert.equal(
    resolveAutoOutreachStatus('contacted', { type: 'inbound_message', intent: 'high_intent' }),
    'replied',
  );

  // Sending kit URL or WeChat pansy_xy automatically advances to kit_sent
  assert.equal(
    resolveAutoOutreachStatus('replied', {
      type: 'outbound_reply',
      content: '干净实机素材在 https://www.luckygua.cn/game-analysis/creator-kit/biehuang ，加微信 pansy_xy 聊',
      bdWechat: 'pansy_xy',
    }),
    'kit_sent',
  );

  // Explicit decline flips to declined, unless already published
  assert.equal(resolveAutoOutreachStatus('contacted', { type: 'ai_analyzed', intent: 'declined' }), 'declined');
  assert.equal(resolveAutoOutreachStatus('published', { type: 'ai_analyzed', intent: 'declined' }), 'published');

  // Published URL or live CPS traffic upgrades to published
  assert.equal(resolveAutoOutreachStatus('kit_sent', { type: 'published_detected' }), 'published');
});

test('buildVariedIcebreakerDm generates 6 distinct anti-spam human copies and expands custom placeholders', () => {
  const seen = new Set<string>();
  const banned = /(母带|防查重|赋能|矩阵|S级)/;
  for (let i = 0; i < 6; i += 1) {
    const msg = buildVariedIcebreakerDm({
      creatorName: '老芒果OL',
      gameKey: 'biehuang',
      displayName: '宋江别慌张',
      kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/biehuang',
      bdWechat: 'pansy_xy',
      variantIndex: i,
    });
    assert.ok(msg.includes('老芒果OL'));
    assert.ok(msg.includes('宋江别慌张'));
    assert.ok(msg.includes('pansy_xy'));
    assert.ok(!banned.test(msg), `unexpected AI jargon in variant ${i}: ${msg}`);
    seen.add(msg);
  }
  assert.equal(seen.size, 6);

  const custom = buildVariedIcebreakerDm({
    creatorName: '阿虚-Kurv',
    gameKey: 'jiancai',
    displayName: '扫荡菜场',
    kitUrl: 'https://www.luckygua.cn/game-analysis/creator-kit/jiancai',
    bdWechat: 'pansy_xy',
    customTemplate: '你好{达人名}，{游戏名}比例{比例}，链接{合作页}，微信{微信}',
  });
  assert.equal(
    custom,
    '你好阿虚-Kurv，《扫荡菜场》比例40% 注册 + 30% 回流，链接https://www.luckygua.cn/game-analysis/creator-kit/jiancai，微信pansy_xy',
  );
});

test('classifyDmDeliveryError distinguishes daily_limit, temp_throttle & permanent_target cleanly', () => {
  const daily = classifyDmDeliveryError('bilibili', 'B站私信返回(21020): 今日陌生人私信已达上限');
  assert.equal(daily.category, 'daily_limit');

  const throttle = classifyDmDeliveryError('douyin', 'douyin 平台提示：发送过于频繁，请稍后再试');
  assert.equal(throttle.category, 'temp_throttle');
  assert.equal(throttle.cooldownMinutes, 20);

  const privacy = classifyDmDeliveryError('bilibili', 'B站私信返回(21026): 对方设置了不接收陌生人私信');
  assert.equal(privacy.category, 'permanent_target');

  // Morning schedule always lands in future at 09:05 CST (01:05 UTC)
  const nightMs = Date.parse('2026-12-13T14:30:00Z'); // 22:30 CST
  const nextMorning = nextShanghaiMorningMs(nightMs, 9, 5);
  assert.equal(new Date(nextMorning).toISOString(), '2026-12-14T01:05:00.000Z');
});
