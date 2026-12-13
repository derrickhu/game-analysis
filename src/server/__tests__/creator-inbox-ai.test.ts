import assert from 'node:assert/strict';
import test from 'node:test';

import { extractContactFromReply, heuristicAnalyzeCreatorReply } from '../creator-inbox-ai';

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
