import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildExposureToInstallFunnel,
  classifyPostHookGene,
} from '../../shared/publishing-exposure-funnel';

test('M8.3 爆款基因归类器：精准区分 H6 平替借势 / H4 开发实录 / H1 职场喜剧 / H2 强迫症清屏', () => {
  assert.equal(
    classifyPostHookGene({ title: '爱玩智龙迷城的看过来！国风转珠爬塔真香' }),
    'H6_COMPARATIVE_SUBSTITUTE',
  );
  assert.equal(
    classifyPostHookGene({ title: '抓大鹅玩累了？来微信捞一锅水果太解压了' }),
    'H6_COMPARATIVE_SUBSTITUTE',
  );
  assert.equal(
    classifyPostHookGene({ title: '把麻将听牌揉进水浒水墨塔防！《营救宋江》实机拆解' }),
    'H6_COMPARATIVE_SUBSTITUTE',
  );
  assert.equal(
    classifyPostHookGene({ title: '《墨字防线》独立开发日志：下个合体词条你们投票定', creative_id: 'blackrosa_bili_devlog_v8' }),
    'H4_CRAFT_DEVLOG',
  );
  assert.equal(
    classifyPostHookGene({ title: '摸鱼被老板抓包，他看完比我还上头' }),
    'H1_SKIT_MEME',
  );
  assert.equal(
    classifyPostHookGene({ title: '3秒满屏清场，强迫症直接舒服了' }),
    'H2_ODDLY_SATISFYING',
  );
});

test('M8.3 曝光→进游转化赛马漏斗：精准识别 H6 赢家基因、高单产零曝光现金牛与离线平台预警', () => {
  const report = buildExposureToInstallFunnel({
    windowDays: 14,
    accounts: [
      {
        platform: 'xiaohongshu',
        nickname: '树二',
        last_error: '',
        recent_posts: [
          { feed_id: 'x1', title: '爱玩智龙迷城的看过来', description: '', status_label: '已发表', play_count: 349, like_count: 3, comment_count: 2, forward_count: 0, fav_count: 1, create_time: 1000 },
          { feed_id: 'x2', title: '等了15年的洛克王国手游平替体验', description: '', status_label: '已发表', play_count: 2631, like_count: 7, comment_count: 5, forward_count: 1, fav_count: 2, create_time: 1001 },
          { feed_id: 'x3', title: '睡前刷两把《墨字防线》，强迫症彻底治好了', description: '', status_label: '已发表', play_count: 111, like_count: 2, comment_count: 0, forward_count: 0, fav_count: 1, create_time: 1002 },
        ],
      },
      {
        platform: 'wx_channels',
        nickname: '幸运呱呱哒',
        last_error: '微信视频号会话已过期，请扫码续期',
        recent_posts: [
          { feed_id: 'w1', title: '3秒清空一整屏，强迫症看了真舒服', description: '', status_label: '已发表', play_count: 381, like_count: 4, comment_count: 1, forward_count: 0, fav_count: 0, create_time: 1003 },
        ],
      },
    ],
    publishedJobs: [
      { id: 1, game_key: 'petTower', platform: 'xiaohongshu', creative_id: 'petTower_xhs_v7', short_title: '爱玩智龙迷城的看过来', published_feed_id: 'x1' },
      { id: 2, game_key: 'blackrosa', platform: 'wx_channels', creative_id: 'br_h2', short_title: '3秒清空一整屏，强迫症看了真舒服', published_feed_id: 'w1' },
    ],
    portfolioGames: [
      { game_key: 'dresssort', display_name: '一裙又一裙', new_users: 12, real_revenue_cny: 2.66, rev_per_100_new_cny: 22.17, exposure_verdict: 'cold_start' },
      { game_key: 'blackrosa', display_name: '墨字防线', new_users: 166, real_revenue_cny: 22.96, rev_per_100_new_cny: 13.83, exposure_verdict: 'scale_now' },
      { game_key: 'hotpot', display_name: '别捞水果', new_users: 320, real_revenue_cny: 3.2, rev_per_100_new_cny: 1.0, exposure_verdict: 'fix_monetization' },
    ],
    pulseSummary: {
      today_new_users: 47,
      yesterday_same_hour_new_users: 38,
      today_wx_search_users: 8,
      yesterday_wx_search_users: 12,
    },
    gamePulse48h: [
      { game_key: 'blackrosa', today_new: 10, yesterday_new: 8, today_wx_search: 3, yesterday_wx_search: 2 },
    ],
    creatorKitCatalog: [
      { game_key: 'dresssort', video_count: 0, script_count: 1 },
      { game_key: 'blackrosa', video_count: 4, script_count: 2 },
    ],
  });

  assert.equal(report.ok, true);
  assert.equal(report.totals.total_posts, 4);
  assert.equal(report.totals.total_plays, 3472);
  assert.equal(report.totals.wx_search_48h, 20);
  assert.ok(report.totals.yod_growth_pct && report.totals.yod_growth_pct > 0.2);
  assert.equal(report.totals.offline_platforms.some((p) => p.platform === 'wx_channels'), true);

  // H6 平替借势必须排第 1 且判定为 winning
  assert.equal(report.hook_leaderboard[0].gene_key, 'H6_COMPARATIVE_SUBSTITUTE');
  assert.equal(report.hook_leaderboard[0].verdict, 'winning');
  assert.equal(report.hook_leaderboard[0].avg_plays, 1490);

  // 高单产零曝光现金牛 dresssort 必须排在机会矩阵第 1 位
  assert.equal(report.game_opportunity_matrix[0].game_key, 'dresssort');
  assert.equal(report.game_opportunity_matrix[0].leverage_tag, 'ignite_cashcow');

  // 已验证赢家 blackrosa 必须判为 scale_winner
  const br = report.game_opportunity_matrix.find((g) => g.game_key === 'blackrosa');
  assert.ok(br);
  assert.equal(br.leverage_tag, 'scale_winner');
  assert.equal(br.official_plays, 492);
});
