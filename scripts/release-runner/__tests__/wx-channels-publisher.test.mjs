import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanAccountKey,
  formatMiniGameMountReceipt,
  formatWxChannelsDescription,
  getChannelsProfileDir,
  parseChannelsAuthData,
  parseChannelsPostList,
  sanitizeWxChannelsShortTitle,
  shouldMarkChannelsSessionExpired,
  summarizeChannelsCookieTtl,
} from '../wx-channels-publisher.mjs';

test('sanitizeWxChannelsShortTitle strips disallowed symbols and enforces 6-16 char range', () => {
  const s1 = sanitizeWxChannelsShortTitle('【剧情反转】高俅堵门！武松一拳58K清屏，太解压了🔥');
  assert.ok(s1.length >= 6 && s1.length <= 16, `expected 6..16 got ${s1.length}: ${s1}`);
  assert.doesNotMatch(s1, /[【】！，🔥]/);

  const s2 = sanitizeWxChannelsShortTitle('短');
  assert.equal(s2, '宋江别慌张高燃实机');
});

test('formatWxChannelsDescription appends deduplicated hashtags cleanly', () => {
  const desc = formatWxChannelsDescription('免下载微信秒开！输入 WXC01 #宋江别慌张', [
    '#宋江别慌张',
    '微信小游戏',
    '水浒塔防',
  ]);
  assert.match(desc, /#微信小游戏/);
  assert.match(desc, /#水浒塔防/);
  const occurrences = desc.match(/#宋江别慌张/g) || [];
  assert.equal(occurrences.length, 1);
});

test('parseChannelsAuthData parses valid logged-in finderUser and rejects auth errors', () => {
  const ok = parseChannelsAuthData({
    errCode: 0,
    data: {
      finderUser: {
        nickname: '幸运呱游戏社',
        finderUsername: 'v2_060000231003b20faec8c5e38c10',
        headImgUrl: 'https://wx.qlogo.cn/head.jpg',
        fansCount: 128,
        feedsCount: 6,
      },
    },
  });
  assert.equal(ok.loggedIn, true);
  assert.equal(ok.nickname, '幸运呱游戏社');
  assert.equal(ok.fansCount, 128);
  assert.equal(ok.feedsCount, 6);

  const fail = parseChannelsAuthData({ errCode: 300334, errMsg: 'session timeout' });
  assert.equal(fail.loggedIn, false);
});

test('parseChannelsPostList extracts video feed engagement metrics safely', () => {
  const list = parseChannelsPostList({
    errCode: 0,
    data: {
      list: [
        {
          objectId: '1488991234',
          createTime: 1796750000,
          readCount: 4320,
          likeCount: 156,
          commentCount: 28,
          forwardCount: 19,
          favCount: 42,
          desc: {
            description: '宋江别慌张 58K 暴击清屏 #微信小游戏',
            shortTitle: [{ shortTitle: '武松满星一拳清屏' }],
            media: [{ coverUrl: 'https://finder.video.qq.com/cover.jpg' }],
          },
        },
      ],
    },
  });
  assert.equal(list.length, 1);
  assert.equal(list[0].feed_id, '1488991234');
  assert.equal(list[0].title, '武松满星一拳清屏');
  assert.equal(list[0].play_count, 4320);
  assert.equal(list[0].like_count, 156);
  assert.equal(list[0].create_time, 1796750000 * 1000);
});

test('cleanAccountKey and summarizeChannelsCookieTtl normalize inputs safely', () => {
  assert.equal(cleanAccountKey('../bad key!@#'), 'badkey');
  assert.equal(cleanAccountKey(''), 'luckygua_official');

  const now = 1_700_000_000_000;
  const ttl = summarizeChannelsCookieTtl(
    {
      cookies: [
        { name: 'sessionid', value: 'abc', expires: Math.floor(now / 1000) + 24 * 3600 },
        { name: 'wxuin', value: '123', expires: -1 },
      ],
    },
    now,
  );
  assert.equal(ttl.hasSessionId, true);
  assert.match(ttl.summary, /sessionid=24h/);
  assert.match(ttl.summary, /wxuin=session/);
});

test('formatMiniGameMountReceipt clearly reports available link options when MiniGame mount is missing', () => {
  assert.equal(formatMiniGameMountReceipt('mounted'), '已自动挂载小游戏直链');
  assert.equal(formatMiniGameMountReceipt('skipped'), '未配置小游戏挂载');
  const msgWithOpts = formatMiniGameMountReceipt('unavailable_not_bound', ['公众号文章', '红包封面']);
  assert.match(msgWithOpts, /公众号文章、红包封面/);
  assert.match(msgWithOpts, /暂无「小游戏」入口/);
  const msgFallback = formatMiniGameMountReceipt('unavailable_not_bound', []);
  assert.match(msgFallback, /MP 后台/);
});

test('getChannelsProfileDir binds wx_channels to persistent social-profiles directory', () => {
  const dir = getChannelsProfileDir('luckygua_official');
  assert.match(dir, /social-profiles\/wx_channels__luckygua_official$/);
  const cleaned = getChannelsProfileDir('../bad key!');
  assert.match(cleaned, /social-profiles\/wx_channels__badkey$/);
});

test('shouldMarkChannelsSessionExpired blocks stale poll from overwriting a freshly bound session', () => {
  // 复现 #184 竞态：巡检前 lastAliveAt=1000，期间 bind_login 扫码刷新至 lastAliveAt=2000 -> 严禁写回过期
  assert.equal(
    shouldMarkChannelsSessionExpired({ lastAliveAt: 1000 }, { lastAliveAt: 2000 }, false),
    false,
  );
  // 车道正在执行 bind_login / publish 时严禁标红过期
  assert.equal(
    shouldMarkChannelsSessionExpired({ lastAliveAt: 1000 }, { lastAliveAt: 1000 }, true),
    false,
  );
  // 空闲且无新活态写入 -> 允许标记过期提醒扫码续期
  assert.equal(
    shouldMarkChannelsSessionExpired({ lastAliveAt: 1000 }, { lastAliveAt: 1000 }, false),
    true,
  );
});
