import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeContentPipelineAnalytics,
  pickPreferredPlatformJob,
  resolveContentDirection,
  type ContentPieceLike,
} from '../publishing-content-analytics';
import type {
  PublishingCodeBackfillRow,
  WxChannelsAccountRecord,
  WxChannelsPublishJobRecord,
} from '../publishing';

function makeJob(overrides: Partial<WxChannelsPublishJobRecord>): WxChannelsPublishJobRecord {
  return {
    id: 1,
    platform: 'wx_channels',
    media_type: 'video',
    image_urls: [],
    game_key: 'biehuang',
    account_key: 'luckygua_official',
    creative_id: 'piece_1',
    action: 'publish_video',
    publish_mode: 'publish_now',
    scheduled_at: '',
    video_url: 'https://example.com/v.mp4',
    cover_url: '',
    short_title: '把32位梁山好汉做成盲盒手办会怎样',
    description: '扈三娘、林冲、鲁智深摆一桌真有点想收实体了。',
    tags: ['水浒', '解压'],
    gift_code: 'WXC01',
    pinned_comment: '',
    mount_minigame_name: '宋江别慌张',
    mount_minigame_appid: 'wxde332003e4d0ef23',
    require_minigame_mount: false,
    declare_original: false,
    status: 'succeeded',
    runner_id: 'mac',
    step_text: '已发布',
    scan_hint: '',
    qr_image_data_url: '',
    result_screenshot_data_url: '',
    published_feed_id: '',
    mount_status: '',
    error_message: '',
    reviewed_by: 'boss',
    review_note: '',
    reviewed_at: 1_797_070_000_000,
    created_at: 1_797_070_000_000,
    updated_at: 1_797_071_600_000,
    finished_at: 1_797_071_600_000,
    ...overrides,
  };
}

test('resolveContentDirection classifies core game promo hooks accurately', () => {
  assert.equal(
    resolveContentDirection({ hook_type: 'H1_COMEDY', creative_id: 'c1', title: '高俅兵临城下', summary: '', media_type: 'video' }).key,
    'H1_COMEDY',
  );
  assert.equal(
    resolveContentDirection({ hook_type: '', creative_id: 'c2', title: '满屏清屏治好强迫症', summary: '', media_type: 'video' }).key,
    'H2_SATISFY',
  );
  assert.equal(
    resolveContentDirection({ hook_type: 'H4_DEVLOG', creative_id: 'c4', title: '把32位梁山好汉做成手办', summary: '', media_type: 'images' }).key,
    'H4_DEVLOG',
  );
  // Regression: bh_h3_desk_01 contains "解压" in summary, must still resolve to H3_DESK (午休摸鱼)
  assert.equal(
    resolveContentDirection({
      hook_type: '',
      creative_id: 'bh_h3_desk_01',
      title: '【小红书4图】打工人午休/地铁摸鱼新宠 (XHS03)',
      summary: '免下载单手竖屏3分钟解压4图精排',
      media_type: 'images',
    }).key,
    'H3_DESK',
  );
});

test('computeContentPipelineAnalytics performs 1-to-1 post matching, detects private-only warnings, and ranks directions', () => {
  const pieceA: ContentPieceLike = {
    piece_key: 'biehuang_h4_figurine',
    creative_id: 'biehuang_h4_figurine',
    title: '把32位梁山好汉做成盲盒手办会怎样？',
    summary: '独立团队死磕国风手办建模',
    hook_type: 'H4_DEVLOG',
    media_type: 'video',
    creative_status: 'winning',
    applicable_platforms: ['wx_channels', 'douyin', 'xiaohongshu', 'bilibili'],
    jobs_by_platform: {
      douyin: makeJob({
        id: 10,
        platform: 'douyin',
        creative_id: 'biehuang_h4_figurine',
        short_title: '把32位梁山好汉做成盲盒手办会怎样？',
        gift_code: 'SONGJIANG666',
        finished_at: 1_797_071_658_000,
      }),
      xiaohongshu: makeJob({
        id: 11,
        platform: 'xiaohongshu',
        creative_id: 'biehuang_h4_figurine',
        short_title: '把32位梁山好汉做成手办风也太绝了',
        gift_code: 'XHS04',
        finished_at: 1_797_072_365_000,
      }),
      bilibili: makeJob({
        id: 12,
        platform: 'bilibili',
        creative_id: 'biehuang_h4_figurine',
        short_title: '一个人+AI把32位水浒好汉做成桌面盲盒手办',
        gift_code: 'BILI04',
        published_feed_id: 'BV1TEST001',
        finished_at: 1_797_072_000_000,
      }),
    },
  };

  const accounts: WxChannelsAccountRecord[] = [
    {
      platform: 'douyin',
      account_key: 'luckygua_douyin',
      nickname: '幸运呱抖音',
      finder_username: '',
      avatar_url: '',
      fans_count: 12,
      feeds_count: 2,
      session_alive: true,
      runner_id: 'mac',
      cookie_ttl_summary: '',
      last_synced_at: Date.now(),
      last_alive_at: Date.now(),
      last_error: '',
      updated_at: Date.now(),
      recent_posts: [
        {
          feed_id: '7718363954875026728',
          title: '把32位梁山好汉做成盲盒手办会怎样？',
          description: '扈三娘、林冲、鲁智深摆一桌真有点想收实体了。',
          create_time: 1_797_071_658_000,
          status_label: '已发布',
          play_count: 420,
          like_count: 18,
          comment_count: 4,
          forward_count: 6,
          fav_count: 9,
        },
        {
          feed_id: '7629179942639349672',
          title: '以前爱玩智龙迷城',
          description: '#经典游戏 宠物搭配爆炸伤害',
          create_time: 1_776_306_877_000,
          status_label: '已发布',
          play_count: 9999,
          like_count: 100,
          comment_count: 10,
          forward_count: 5,
          fav_count: 5,
        },
      ],
    },
    {
      platform: 'xiaohongshu',
      account_key: 'luckygua_xhs',
      nickname: '树二',
      finder_username: '',
      avatar_url: '',
      fans_count: 20,
      feeds_count: 2,
      session_alive: true,
      runner_id: 'mac',
      cookie_ttl_summary: '',
      last_synced_at: Date.now(),
      last_alive_at: Date.now(),
      last_error: '',
      updated_at: Date.now(),
      recent_posts: [
        {
          feed_id: '6b1d25bc000000001203a34a',
          title: '把32位梁山好汉做成手办风也太绝了',
          description: '',
          create_time: 1_797_072_365_000,
          status_label: '仅自己可见',
          play_count: 4,
          like_count: 0,
          comment_count: 0,
          forward_count: 0,
          fav_count: 0,
        },
      ],
    },
    {
      platform: 'bilibili',
      account_key: 'luckygua_bilibili',
      nickname: '幸运呱UP',
      finder_username: '',
      avatar_url: '',
      fans_count: 50,
      feeds_count: 1,
      session_alive: true,
      runner_id: 'mac',
      cookie_ttl_summary: '',
      last_synced_at: Date.now(),
      last_alive_at: Date.now(),
      last_error: '',
      updated_at: Date.now(),
      recent_posts: [
        {
          feed_id: 'BV1TEST001',
          title: '随便改过的B站标题',
          description: '',
          create_time: 1_797_072_000_000,
          status_label: '已投稿',
          play_count: 1850,
          like_count: 92,
          comment_count: 24,
          forward_count: 18,
          fav_count: 45,
        },
      ],
    },
  ];

  const backfills: PublishingCodeBackfillRow[] = [
    {
      code: 'BILI04',
      gift_code: 'BILI04',
      provider: 'bilibili',
      channel_group: 'creator_content',
      channel: 'bili_video',
      campaign_id: 'c',
      creator_id: 'u',
      creative_id: 'biehuang_h4_figurine',
      cost_cny: 0,
      users: 14,
      backfilled_users: 14,
      cpi_cny: 0,
      d1_retention_rate: 0.42,
      avg_ltv_estimated_cny: 1.8,
    },
  ];

  const analytics = computeContentPipelineAnalytics({
    pieces: [pieceA],
    accounts,
    codeBackfills: backfills,
  });

  const perf = analytics.piecePerfByKey['biehuang_h4_figurine'];
  assert.ok(perf);
  // Historical unrelated post (9999 plays) must NOT falsely match
  assert.equal(perf.platforms.douyin?.plays, 420);
  assert.equal(perf.platforms.xiaohongshu?.plays, 4);
  assert.equal(perf.platforms.xiaohongshu?.visibility_warning.includes('仅自己可见'), true);
  assert.equal(perf.platforms.bilibili?.plays, 1850);
  assert.equal(perf.platforms.bilibili?.match_confidence, 'exact_id');
  assert.equal(perf.platforms.bilibili?.attributed_users, 14);
  assert.equal(perf.total_plays, 2274);
  assert.equal(perf.best_platform, 'bilibili');
  assert.equal(perf.tier, 'S');
  assert.equal(analytics.unmatchedPostsCount, 1);

  // Directives should include P0 visibility warning AND P1 scale direction
  assert.equal(analytics.directives.some((d) => d.kind === 'alert' && d.priority === 'P0'), true);
  assert.equal(analytics.directives.some((d) => d.kind === 'scale'), true);
});

test('computeContentPipelineAnalytics flags missing_on_platform when synced platform work list lacks a supposedly published video', () => {
  const finishedAt = 1_797_075_000_000;
  const pieceMissing: ContentPieceLike = {
    piece_key: 'bh_kpi_short',
    creative_id: 'bh_kpi_short',
    title: '高俅空降梁山查 KPI，宋江改 PPT 崩溃',
    summary: '职场微短剧',
    hook_type: 'H3_DESK',
    media_type: 'video',
    creative_status: 'winning',
    applicable_platforms: ['douyin'],
    jobs_by_platform: {
      douyin: makeJob({
        id: 9,
        platform: 'douyin',
        creative_id: 'bh_kpi_short',
        short_title: '高俅空降梁山查KPI，宋江改PPT崩溃',
        status: 'succeeded',
        publish_mode: 'publish_now',
        finished_at: finishedAt,
        updated_at: finishedAt,
      }),
    },
  };

  // Account synced cleanly 10 minutes AFTER job finished, and only has 2 unrelated works
  const accounts: WxChannelsAccountRecord[] = [
    {
      platform: 'douyin',
      account_key: 'luckygua_douyin',
      nickname: '游戏人生',
      finder_username: '',
      avatar_url: '',
      fans_count: 3,
      feeds_count: 2,
      session_alive: true,
      runner_id: 'mac',
      cookie_ttl_summary: 'ok',
      last_synced_at: finishedAt + 10 * 60_000,
      last_alive_at: finishedAt + 10 * 60_000,
      last_error: '',
      updated_at: finishedAt + 10 * 60_000,
      recent_posts: [
        {
          feed_id: '7718363954875026728',
          title: '把32位梁山好汉做成盲盒手办会怎样？',
          description: '',
          create_time: finishedAt - 30 * 60_000,
          status_label: '已发布',
          play_count: 9,
          like_count: 0,
          comment_count: 0,
          forward_count: 0,
          fav_count: 0,
        },
      ],
    },
  ];

  const analytics = computeContentPipelineAnalytics({ pieces: [pieceMissing], accounts });
  const dy = analytics.piecePerfByKey['bh_kpi_short']?.platforms.douyin;
  assert.equal(dy?.missing_on_platform, true);
  assert.match(dy?.visibility_warning || '', /平台作品库未查到此片/);
  assert.equal(analytics.totals.warning_slots, 1);

  // If the account has NOT synced yet (only 1 minute after publish), must NOT falsely flag missing_on_platform
  const freshSyncAccounts: WxChannelsAccountRecord[] = [
    { ...accounts[0], last_synced_at: finishedAt + 60_000 },
  ];
  const freshAnalytics = computeContentPipelineAnalytics({ pieces: [pieceMissing], accounts: freshSyncAccounts });
  assert.equal(freshAnalytics.piecePerfByKey['bh_kpi_short']?.platforms.douyin?.missing_on_platform, false);
});

test('pickPreferredPlatformJob preserves succeeded job over newer accidental pending_review draft and prefers active/feed_id', () => {
  const succeededWx = makeJob({
    id: 8,
    platform: 'wx_channels',
    creative_id: 'biehuang_cinema_h4_devlog_v3',
    status: 'succeeded',
    published_feed_id: 'export/UzFfBgAAxNiKOEkadEP_old',
  });
  const duplicatePending = makeJob({
    id: 132,
    platform: 'wx_channels',
    creative_id: 'biehuang_cinema_h4_devlog_v3',
    status: 'pending_review',
    published_feed_id: '',
  });
  const activeRepublish = makeJob({
    id: 140,
    platform: 'wx_channels',
    creative_id: 'biehuang_cinema_h4_devlog_v3',
    status: 'running',
    published_feed_id: '',
  });
  const failedRetry = makeJob({
    id: 139,
    platform: 'wx_channels',
    creative_id: 'biehuang_cinema_h4_devlog_v3',
    status: 'failed',
    published_feed_id: '',
  });

  // Regardless of scan order (id DESC or ASC), succeeded #8 must NOT be masked by newer pending_review #132 or failed #139
  assert.equal(pickPreferredPlatformJob(duplicatePending, succeededWx).id, 8);
  assert.equal(pickPreferredPlatformJob(succeededWx, duplicatePending).id, 8);
  assert.equal(pickPreferredPlatformJob(failedRetry, succeededWx).id, 8);
  assert.equal(pickPreferredPlatformJob(succeededWx, failedRetry).id, 8);

  // Active in-flight republish must take precedence so live progress is visible
  assert.equal(pickPreferredPlatformJob(succeededWx, activeRepublish).id, 140);
  assert.equal(pickPreferredPlatformJob(activeRepublish, succeededWx).id, 140);

  // Between two succeeded jobs, prefer the one with real published_feed_id
  const succNoFeed = makeJob({ id: 18, platform: 'xiaohongshu', status: 'succeeded', published_feed_id: '' });
  const succWithFeed = makeJob({ id: 95, platform: 'xiaohongshu', status: 'succeeded', published_feed_id: '6b1d7a7900' });
  assert.equal(pickPreferredPlatformJob(succNoFeed, succWithFeed).id, 95);
  assert.equal(pickPreferredPlatformJob(succWithFeed, succNoFeed).id, 95);
});

test('computeContentPipelineAnalytics matches WeChat Channels posts by title when export/ feed_id rotates', () => {
  const piece: ContentPieceLike = {
    piece_key: 'biehuang_cinema_h4_devlog_v3',
    creative_id: 'biehuang_cinema_h4_devlog_v3',
    title: '【旧v3已归档】32位梁山好汉做成潮玩手办！满屏清屏实机展示',
    summary: '把32位水浒好汉做成Q萌手办',
    hook_type: 'H4_DEVLOG',
    media_type: 'video',
    creative_status: 'archived',
    applicable_platforms: ['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili'],
    jobs_by_platform: {
      wx_channels: makeJob({
        id: 8,
        platform: 'wx_channels',
        creative_id: 'biehuang_cinema_h4_devlog_v3',
        short_title: '把32位水浒好汉做成Q萌手办',
        gift_code: 'WXC04',
        status: 'succeeded',
        published_feed_id: 'export/UzFfBgAAxNiKOEkadEP_old_session_token',
      }),
    },
  };

  const accounts: WxChannelsAccountRecord[] = [
    {
      platform: 'wx_channels',
      account_key: 'luckygua_official',
      nickname: '幸运呱呱哒',
      finder_username: '',
      avatar_url: '',
      fans_count: 10,
      feeds_count: 11,
      session_alive: true,
      runner_id: 'mac',
      cookie_ttl_summary: 'ok',
      last_synced_at: 1_797_142_000_000,
      last_alive_at: 1_797_142_000_000,
      last_error: '',
      updated_at: 1_797_142_000_000,
      recent_posts: [
        {
          feed_id: 'export/UzFfBgAAxMeKEAl4c0P_new_session_token',
          title: '把32位水浒好汉做成Q萌手办',
          description: '昨天收到好几位玩家吐槽第 5 关有点卡手',
          create_time: 1_797_054_500_000,
          status_label: '已发表',
          play_count: 289,
          like_count: 0,
          comment_count: 0,
          forward_count: 0,
          fav_count: 0,
        },
      ],
    },
  ];

  const res = computeContentPipelineAnalytics({ pieces: [piece], accounts });
  const wxPerf = res.piecePerfByKey['biehuang_cinema_h4_devlog_v3']?.platforms.wx_channels;
  assert.equal(wxPerf?.job_id, 8);
  assert.equal(wxPerf?.plays, 289);
  assert.equal(wxPerf?.match_confidence, 'title');
  assert.equal(wxPerf?.missing_on_platform, false);
  const wxAffinity = res.platformAffinities.find((r) => r.platform === 'wx_channels');
  assert.equal(wxAffinity?.published_slots, 1);
  assert.equal(wxAffinity?.tracked_slots, 1);
  assert.equal(wxAffinity?.total_plays, 289);
});
