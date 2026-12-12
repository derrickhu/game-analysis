import assert from 'node:assert/strict';
import test from 'node:test';

import {
  adaptWxChannelsCommentForMount,
  evaluateWxChannelsCommentApiResult,
  formatWxChannelsFirstCommentReceipt,
  pickWxChannelsCommentCardIndex,
} from '../wx-channels-publisher.mjs';
import {
  buildXhsExploreCommentUrl,
  evaluatePlatformCommentApiResult,
  findMatchingXhsNote,
  pickDouyinCommentWorkIndex,
} from '../multi-platform-publisher.mjs';

test('WeChat Channels: pickWxChannelsCommentCardIndex matches target video and skips unrelated newer videos', () => {
  const cards = [
    { text: '官兵压境就差最后一个字听牌？直接点「豪赌聚义」搏出 2 级金字 2026/12/13 00:05' },
    { text: '花炊饼点聚义招出汉字兵，凑齐字牌瞬间召出九纹龙史进 2026/12/13 00:04' },
    { text: '熬过前期攒出满屏大招，3 秒清空一整屏的瞬间太治强迫症了 #强迫症舒适 #墨字防线 2026/12/12 23:45' },
  ];

  assert.equal(
    pickWxChannelsCommentCardIndex(cards, {
      description: '熬过前期攒出满屏大招，3 秒清空一整屏的瞬间太治强迫症了',
      shortTitle: '3秒清空一整屏，强迫症看了真舒服',
    }),
    2,
  );

  // Fail-Closed: unrelated video returns -1 instead of commenting on wrong older post
  assert.equal(
    pickWxChannelsCommentCardIndex(cards, {
      description: '完全不存在的另一条新视频文案',
      shortTitle: '不存在的标题',
    }),
    -1,
  );
});

test('WeChat Channels: evaluateWxChannelsCommentApiResult & adaptWxChannelsCommentForMount', () => {
  assert.deepEqual(evaluateWxChannelsCommentApiResult({ errCode: 0, errMsg: 'ok' }), {
    decided: true,
    ok: true,
    reason: '',
  });
  const pending = evaluateWxChannelsCommentApiResult({ errCode: 10023, errMsg: '作品审核中暂不可评' });
  assert.equal(pending.decided, true);
  assert.equal(pending.ok, false);
  assert.equal(pending.reason, '作品审核中暂不可评');
  assert.equal(evaluateWxChannelsCommentApiResult({ foo: 'bar' }).decided, false);

  const raw = '点左下角直接开局，进游戏左上角头像 → 口令兑换输【WXC03】领补给。';
  assert.equal(adaptWxChannelsCommentForMount(raw, { mountStatus: 'mounted', gameName: '墨字防线' }), raw);
  const adapted = adaptWxChannelsCommentForMount(raw, { mountStatus: 'unavailable', gameName: '墨字防线' });
  assert.ok(!adapted.includes('左下角'), `should not mention 左下角: ${adapted}`);
  assert.ok(adapted.includes('《墨字防线》'), `should guide search by game name: ${adapted}`);

  assert.equal(formatWxChannelsFirstCommentReceipt({ ok: true, pinned: true }), ' · 首评已自动发并置顶');
  assert.equal(formatWxChannelsFirstCommentReceipt({ ok: true, pinned: false }), ' · 首评已自动发出');
  assert.equal(
    formatWxChannelsFirstCommentReceipt({ ok: false, reason: '评论管理微前端未就绪' }),
    ' · 首评待补发(评论管理微前端未就绪)',
  );
});

test('Xiaohongshu: buildXhsExploreCommentUrl enforces xsec_token and findMatchingXhsNote resolves note metadata', () => {
  assert.equal(buildXhsExploreCommentUrl('6b1d5ecc000000000d031aea', ''), '');
  assert.equal(buildXhsExploreCommentUrl('', 'tok123'), '');
  assert.equal(
    buildXhsExploreCommentUrl('6b1d5ecc000000000d031aea', 'AB+CD/12=', 'pc_creatormng'),
    'https://www.xiaohongshu.com/explore/6b1d5ecc000000000d031aea?xsec_token=AB%2BCD%2F12%3D&xsec_source=pc_creatormng',
  );

  const now = Date.parse('2026-12-12T22:48:00+08:00');
  const notes = [
    {
      id: '6b1d5ecc000000000d031aea',
      display_title: '睡前刷两把《墨字防线》，强迫症彻底治好了',
      xsec_token: 'TOK_NEW',
      xsec_source: 'pc_creatormng',
      time: '2026-12-12 22:48',
    },
    {
      id: '6b1000000000000000000001',
      display_title: '一周前的旧笔记',
      xsec_token: 'TOK_OLD',
      xsec_source: 'pc_creatormng',
      time: '2026-12-01 12:00',
    },
  ];
  const hitByTitle = findMatchingXhsNote(notes, {
    titleText: '睡前刷两把《墨字防线》，强迫症彻底治好了',
    startedAtMs: now - 30_000,
  });
  assert.equal(hitByTitle?.id, '6b1d5ecc000000000d031aea');
  assert.equal(hitByTitle?.xsec_token, 'TOK_NEW');

  const hitById = findMatchingXhsNote(notes, { noteId: '6b1000000000000000000001' });
  assert.equal(hitById?.xsec_token, 'TOK_OLD');

  const miss = findMatchingXhsNote(notes, { titleText: '不存在的笔记标题', startedAtMs: now });
  assert.equal(miss, null);
});

test('Douyin & Xiaohongshu: pickDouyinCommentWorkIndex and evaluatePlatformCommentApiResult', () => {
  const modalItems = [
    { text: '高俅空降梁山查KPI，武松直接掀桌 发布于 2026年12月12日 19:00' },
    { text: '强迫症停一下！这3秒清屏太舒服了 前面攒了半天就为了最后这 3 秒满屏清空 发布于 2026年12月12日 22:48' },
  ];
  assert.equal(
    pickDouyinCommentWorkIndex(modalItems, {
      titleText: '强迫症停一下！这3秒清屏太舒服了',
    }),
    1,
  );
  assert.equal(pickDouyinCommentWorkIndex(modalItems, { titleText: '未索引的新作品标题' }), -1);

  assert.deepEqual(evaluatePlatformCommentApiResult('douyin', { status_code: 0 }), {
    decided: true,
    ok: true,
    reason: '',
  });
  const dyFail = evaluatePlatformCommentApiResult('douyin', { status_code: 2149, status_msg: '作品审核中暂不可评' });
  assert.equal(dyFail.decided, true);
  assert.equal(dyFail.ok, false);
  assert.equal(dyFail.reason, '作品审核中暂不可评');

  assert.deepEqual(evaluatePlatformCommentApiResult('xiaohongshu', { success: true, code: 0 }), {
    decided: true,
    ok: true,
    reason: '',
  });
  const xhsFail = evaluatePlatformCommentApiResult('xiaohongshu', { success: false, code: -1, msg: '操作太频繁' });
  assert.equal(xhsFail.decided, true);
  assert.equal(xhsFail.ok, false);
  assert.equal(xhsFail.reason, '操作太频繁');
});
