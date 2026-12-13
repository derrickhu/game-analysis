import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildExposureToInstallFunnel,
  classifyPostHookGene,
} from '../../shared/publishing-exposure-funnel';

test('题材归类器：准确区分玩法平替 / 实录拆解 / 日常反差 / 解压清屏', () => {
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

test('内容效果排行与归因漏斗：排除未归属旧贴污染、正确按游戏效果排序并聚合跨平台母片', () => {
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
      {
        platform: 'douyin',
        nickname: '游戏人生',
        last_error: '',
        recent_posts: [
          { feed_id: 'd1', title: '3秒清空一整屏，强迫症看了真舒服', description: '', status_label: '已发表', play_count: 140, like_count: 2, comment_count: 1, forward_count: 0, fav_count: 0, create_time: 1004 },
        ],
      },
    ],
    publishedJobs: [
      { id: 1, game_key: 'petTower', platform: 'xiaohongshu', creative_id: 'petTower_xhs_v7', short_title: '爱玩智龙迷城的看过来', published_feed_id: 'x1', gift_code: 'XHS01' },
      { id: 2, game_key: 'blackrosa', platform: 'wx_channels', creative_id: 'br_h2', short_title: '3秒清空一整屏，强迫症看了真舒服', published_feed_id: 'w1' },
      { id: 3, game_key: 'blackrosa', platform: 'douyin', creative_id: 'br_h2', short_title: '3秒清空一整屏，强迫症看了真舒服', published_feed_id: 'd1' },
    ],
    portfolioGames: [
      { game_key: 'dresssort', display_name: '一裙又一裙', new_users: 12, real_revenue_cny: 2.66, rev_per_100_new_cny: 22.17, exposure_verdict: 'cold_start' },
      { game_key: 'petTower', display_name: '灵宠消消塔', new_users: 90, real_revenue_cny: 16.4, rev_per_100_new_cny: 18.22, exposure_verdict: 'scale_now' },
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
      { game_key: 'petTower', today_new: 12, yesterday_new: 9, today_wx_search: 4, yesterday_wx_search: 2 },
    ],
    creatorKitCatalog: [
      { game_key: 'dresssort', video_count: 0, script_count: 1 },
      { game_key: 'blackrosa', video_count: 4, script_count: 2 },
    ],
    attributedByGiftCode: {
      'petTower::XHS01': 5,
    },
  });

  assert.equal(report.ok, true);
  assert.equal(report.totals.total_posts, 5);
  assert.equal(report.totals.studio_posts, 4);
  assert.equal(report.totals.studio_plays, 981);
  assert.equal(report.totals.unmapped_posts, 1);
  assert.equal(report.totals.unmapped_plays, 2631);
  assert.equal(report.totals.direct_attributed_users, 5);
  assert.equal(report.totals.wx_search_48h, 20);
  assert.ok(report.totals.yod_growth_pct && report.totals.yod_growth_pct > 0.2);
  assert.equal(report.totals.offline_platforms.some((p) => p.platform === 'wx_channels'), true);

  // 未归属旧贴（洛克王国手游 2631 播）绝不能污染工作室题材均值与榜首
  const h6 = report.hook_leaderboard.find((h) => h.gene_key === 'H6_COMPARATIVE_SUBSTITUTE');
  assert.ok(h6);
  assert.equal(h6.posts, 1);
  assert.equal(h6.total_plays, 349);
  assert.equal(h6.top_post?.game_key, 'petTower');

  // 单条视频榜：带真实口令直归因 +5 人的 petTower 视频综合排第 1，未归属旧贴排在工作室视频之后
  assert.equal(report.video_leaderboard[0].feed_id, 'x1');
  assert.equal(report.video_leaderboard[0].attributed_users, 5);
  assert.equal(report.video_leaderboard[0].is_studio_game, true);
  const unmappedVideo = report.video_leaderboard.find((v) => v.feed_id === 'x2');
  assert.ok(unmappedVideo);
  assert.equal(unmappedVideo.is_studio_game, false);
  assert.equal(report.video_leaderboard[report.video_leaderboard.length - 1].feed_id, 'x2');

  // 跨平台母片聚合榜：br_h2 正确合并 wx_channels(381) + douyin(140) = 521 播，且标出缺失平台
  const brPiece = report.piece_leaderboard.find((p) => p.creative_id === 'br_h2');
  assert.ok(brPiece);
  assert.equal(brPiece.total_plays, 521);
  assert.deepEqual(brPiece.published_platforms, ['wx_channels', 'douyin']);
  assert.equal(brPiece.missing_platforms.length, 3);
  assert.equal(brPiece.best_platform, 'wx_channels');

  // 高单产缺曝光游戏 dresssort 必须排在机会矩阵第 1 位
  assert.equal(report.game_opportunity_matrix[0].game_key, 'dresssort');
  assert.equal(report.game_opportunity_matrix[0].leverage_tag, 'ignite_cashcow');

  // 已起量游戏 blackrosa 必须判为 scale_winner 且汇总 381+140+111 = 632 播
  const br = report.game_opportunity_matrix.find((g) => g.game_key === 'blackrosa');
  assert.ok(br);
  assert.equal(br.leverage_tag, 'scale_winner');
  assert.equal(br.official_plays, 632);

  // 绝不包含浮夸 AI 话术（百倍/翻倍/现金牛/赢家繁殖/顶级）
  const blob = JSON.stringify({
    insights: report.executive_insights,
    hooks: report.hook_leaderboard,
    games: report.game_opportunity_matrix,
  });
  assert.doesNotMatch(blob, /百倍|翻倍|现金牛|赢家繁殖|顶级|破池|点火/);
});
