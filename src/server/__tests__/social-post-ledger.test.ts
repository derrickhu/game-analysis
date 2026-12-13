import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  WxChannelsAccountRecord,
  WxChannelsPostSummary,
  WxChannelsPublishJobRecord,
} from '../../shared/publishing';
import {
  buildStablePostKey,
  computeContentPipelineAnalytics,
  isStablePlatformFeedId,
  mergeAccountPostSnapshots,
  reconcileAccountPostsWithJobsPure,
  type ContentPieceLike,
} from '../../shared/publishing-content-analytics';

function makePost(overrides: Partial<WxChannelsPostSummary>): WxChannelsPostSummary {
  return {
    feed_id: '6b1d7a79000000000902d64f',
    title: '默认测试标题',
    description: '',
    create_time: 1_797_070_000_000,
    status_label: '已发布',
    play_count: 100,
    like_count: 3,
    comment_count: 1,
    forward_count: 0,
    fav_count: 2,
    cover_url: '',
    ...overrides,
  };
}

function makeJob(overrides: Partial<WxChannelsPublishJobRecord>): WxChannelsPublishJobRecord {
  return {
    id: 1,
    platform: 'xiaohongshu',
    media_type: 'video',
    image_urls: [],
    game_key: 'biehuang',
    account_key: 'luckygua_xhs',
    creative_id: 'biehuang_cinema_h2_wxc02_v3',
    action: 'publish_video',
    publish_mode: 'publish_now',
    scheduled_at: '',
    video_url: 'https://example.com/v.mp4',
    cover_url: '',
    short_title: '下班脑子不想转，看这3秒直接解压',
    description: '满屏清屏太解压了',
    tags: ['解压', '宋江别慌张'],
    gift_code: 'XHS02',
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
    updated_at: 1_797_070_500_000,
    finished_at: 1_797_070_500_000,
    ...overrides,
  };
}

test('buildStablePostKey keeps stable IDs across XHS/Douyin/Bili/KS and stays invariant across WeChat export/ token rotation', () => {
  assert.equal(
    buildStablePostKey('xiaohongshu', makePost({ feed_id: '6b1e3c29000000001b02943b' })),
    'id:6b1e3c29000000001b02943b',
  );
  assert.equal(isStablePlatformFeedId('xiaohongshu', '6b1e3c29000000001b02943b'), true);
  assert.equal(isStablePlatformFeedId('wx_channels', 'export/UzFfBgAAxNiKOEkadEP_sessionA'), false);

  const wxKeySessionA = buildStablePostKey(
    'wx_channels',
    makePost({
      feed_id: 'export/UzFfBgAAxNiKOEkadEP_sessionA',
      title: '把32位水浒好汉做成Q萌手办',
      create_time: 1_797_054_500_000,
    }),
  );
  const wxKeySessionB = buildStablePostKey(
    'wx_channels',
    makePost({
      feed_id: 'export/UzFfBgAAxMeKEAl4c0P_sessionB_ROTATED',
      title: '把32位水浒好汉做成Q萌手办',
      create_time: 1_797_054_500_000,
    }),
  );
  assert.equal(wxKeySessionA, wxKeySessionB);
  assert.match(wxKeySessionA, /^wx:/);
});

test('mergeAccountPostSnapshots never wipes older XHS posts when Page-1 sync only returns 10 newer notes, nor on empty [] glitch', () => {
  const now = 1_797_144_000_000;
  const oldBiehuangPosts = [
    makePost({ feed_id: 'old_bh_1', title: '下班脑子不想转，看这3秒直接解压', play_count: 105, like_count: 4, create_time: 1_797_070_000_000 }),
    makePost({ feed_id: 'old_bh_2', title: '城墙剩一丝血翻盘，差点在地铁喊出来', play_count: 42, like_count: 1, create_time: 1_797_069_000_000 }),
    makePost({ feed_id: 'old_bh_3', title: '如果梁山也有KPI，武松能忍到第几秒', play_count: 35, like_count: 2, create_time: 1_797_068_000_000 }),
    makePost({ feed_id: 'old_bh_4', title: '地铁坐过两站…这单手水浒塔防太上头', play_count: 88, like_count: 5, create_time: 1_797_066_000_000 }),
  ];

  // Simulate XHS Page 1 returning ONLY 10 newer notes from other games (huahua/jiancai/songjiang/blackrosa)
  const page1NewerNotes = Array.from({ length: 10 }, (_, idx) =>
    makePost({
      feed_id: `new_other_${idx}`,
      title: `其他游戏新笔记 #${idx}`,
      play_count: 10 + idx,
      create_time: 1_797_090_000_000 + idx * 1000,
    }),
  );

  const afterPage1 = mergeAccountPostSnapshots(oldBiehuangPosts, page1NewerNotes, {
    platform: 'xiaohongshu',
    now,
    syncIsComplete: false,
  });
  assert.equal(afterPage1.merged.length, 14);
  for (const old of oldBiehuangPosts) {
    const kept = afterPage1.merged.find((p) => p.feed_id === old.feed_id);
    assert.ok(kept, `old post ${old.feed_id} must NOT be evicted by Page-1 sync`);
    assert.equal(kept.play_count, old.play_count);
    assert.equal(kept.missed_full_sync_count, 0);
  }

  // Empty scrape glitch must preserve everything
  const afterGlitch = mergeAccountPostSnapshots(afterPage1.merged, [], {
    platform: 'xiaohongshu',
    now: now + 60_000,
    syncIsComplete: false,
  });
  assert.equal(afterGlitch.merged.length, 14);

  // Play count high-water-mark guard: a transient 0 play_count response must NOT zero out 105 plays / 4 likes
  const afterZeroGlitch = mergeAccountPostSnapshots(
    afterPage1.merged,
    [makePost({ feed_id: 'old_bh_1', title: '下班脑子不想转，看这3秒直接解压', play_count: 0, like_count: 0, comment_count: 0, fav_count: 0 })],
    { platform: 'xiaohongshu', now: now + 120_000, syncIsComplete: false },
  );
  const guarded = afterZeroGlitch.merged.find((p) => p.feed_id === 'old_bh_1');
  assert.equal(guarded?.play_count, 105);
  assert.equal(guarded?.like_count, 4);

  // Full scan absence increments missed_full_sync_count ONLY when syncIsComplete=true, and resets to 0 when seen again
  const fullScanMissing = mergeAccountPostSnapshots(afterPage1.merged, page1NewerNotes, {
    platform: 'xiaohongshu',
    now: now + 180_000,
    syncIsComplete: true,
  });
  assert.equal(fullScanMissing.merged.find((p) => p.feed_id === 'old_bh_1')?.missed_full_sync_count, 1);

  const fullScanRecovered = mergeAccountPostSnapshots(fullScanMissing.merged, [...page1NewerNotes, oldBiehuangPosts[0]], {
    platform: 'xiaohongshu',
    now: now + 240_000,
    syncIsComplete: true,
  });
  assert.equal(fullScanRecovered.merged.find((p) => p.feed_id === 'old_bh_1')?.missed_full_sync_count, 0);
});

test('reconcileAccountPostsWithJobsPure binds unbound historical jobs 1-to-1 and respects locked bindings', () => {
  const posts = [
    makePost({ feed_id: 'xhs_id_26', title: '下班脑子不想转，看这3秒直接解压', play_count: 105, create_time: 1_797_070_520_000 }),
    makePost({ feed_id: 'xhs_id_24', title: '城墙剩一丝血翻盘，差点在地铁喊出来', play_count: 42, create_time: 1_797_069_520_000 }),
    makePost({
      feed_id: 'xhs_id_locked',
      title: '睡前刷两把《墨字防线》，强迫症彻底治好了',
      play_count: 111,
      linked_job_id: 36,
      linked_game_key: 'blackrosa',
      linked_creative_id: 'blackrosa_sgrade_h2_v4',
    }),
  ];
  const jobs = [
    makeJob({ id: 26, creative_id: 'biehuang_cinema_h2_wxc02_v3', short_title: '下班脑子不想转，看这3秒直接解压', published_feed_id: '' }),
    makeJob({ id: 24, creative_id: 'biehuang_cinema_h1_wxc01_v3', short_title: '城墙剩一丝血翻盘，差点在地铁喊出来', published_feed_id: '' }),
    makeJob({ id: 36, game_key: 'blackrosa', creative_id: 'blackrosa_sgrade_h2_v4', short_title: '睡前刷两把《墨字防线》，强迫症彻底治好了' }),
    makeJob({ id: 99, game_key: 'biehuang', creative_id: 'other_piece', short_title: '睡前刷两把《墨字防线》，强迫症彻底治好了' }),
  ];

  const bindings = reconcileAccountPostsWithJobsPure(posts, jobs, 'xiaohongshu');
  const b26 = bindings.find((b) => b.job_id === 26);
  const b24 = bindings.find((b) => b.job_id === 24);
  const b36 = bindings.find((b) => b.job_id === 36);
  const b99 = bindings.find((b) => b.job_id === 99);

  assert.equal(b26?.feed_id, 'xhs_id_26');
  assert.equal(b26?.post_key, 'id:xhs_id_26');
  assert.equal(b24?.feed_id, 'xhs_id_24');
  assert.equal(b36?.feed_id, 'xhs_id_locked');
  assert.equal(b99, undefined, 'job #99 must NOT steal a post already locked to job #36');
});

test('computeContentPipelineAnalytics does not falsely flag XHS older posts as missing_on_platform on 10-post Page-1 sync and uses cached_metrics fallback', () => {
  const finishedAt = 1_797_070_000_000;
  const pieceOldUnverified: ContentPieceLike = {
    piece_key: 'biehuang_cinema_h1_wxc01_v3',
    creative_id: 'biehuang_cinema_h1_wxc01_v3',
    title: '高俅堵门反杀',
    summary: '',
    hook_type: 'H1_COMEDY',
    media_type: 'video',
    creative_status: 'archived',
    applicable_platforms: ['xiaohongshu'],
    jobs_by_platform: {
      xiaohongshu: makeJob({
        id: 24,
        creative_id: 'biehuang_cinema_h1_wxc01_v3',
        short_title: '城墙剩一丝血翻盘，差点在地铁喊出来',
        finished_at: finishedAt,
      }),
    },
  };
  const pieceWithCachedMetrics: ContentPieceLike = {
    piece_key: 'biehuang_cinema_h2_wxc02_v3',
    creative_id: 'biehuang_cinema_h2_wxc02_v3',
    title: '满屏清屏解压',
    summary: '',
    hook_type: 'H2_SATISFY',
    media_type: 'video',
    creative_status: 'archived',
    applicable_platforms: ['xiaohongshu'],
    jobs_by_platform: {
      xiaohongshu: makeJob({
        id: 26,
        creative_id: 'biehuang_cinema_h2_wxc02_v3',
        short_title: '下班脑子不想转，看这3秒直接解压',
        finished_at: finishedAt,
        last_verified_on_platform_at: finishedAt + 600_000,
        cached_metrics: {
          feed_id: 'xhs_id_26',
          post_key: 'id:xhs_id_26',
          status_label: '已发布',
          play_count: 105,
          like_count: 4,
          comment_count: 1,
          forward_count: 0,
          fav_count: 2,
          synced_at: finishedAt + 600_000,
        },
      }),
    },
  };

  // XHS Page 1 only has 10 NEWER notes (all create_time > finishedAt)
  const page1OnlyAccount: WxChannelsAccountRecord = {
    platform: 'xiaohongshu',
    account_key: 'luckygua_xhs',
    nickname: '树二',
    finder_username: '',
    avatar_url: '',
    fans_count: 1,
    feeds_count: 14,
    session_alive: true,
    runner_id: 'mac',
    cookie_ttl_summary: 'web_session=8739h',
    last_synced_at: finishedAt + 70_000_000,
    last_alive_at: finishedAt + 70_000_000,
    last_error: '',
    updated_at: finishedAt + 70_000_000,
    recent_posts: Array.from({ length: 10 }, (_, idx) =>
      makePost({
        feed_id: `newer_${idx}`,
        title: `新发其他游戏作品 #${idx}`,
        create_time: finishedAt + 20_000_000 + idx * 1000,
        play_count: 15,
      }),
    ),
  };

  const res = computeContentPipelineAnalytics({
    pieces: [pieceOldUnverified, pieceWithCachedMetrics],
    accounts: [page1OnlyAccount],
  });

  // Neither piece may be falsely flagged missing_on_platform because Page 1 didn't reach finishedAt!
  const perf24 = res.piecePerfByKey['biehuang_cinema_h1_wxc01_v3']?.platforms.xiaohongshu;
  const perf26 = res.piecePerfByKey['biehuang_cinema_h2_wxc02_v3']?.platforms.xiaohongshu;
  assert.equal(perf24?.missing_on_platform, false);
  assert.equal(perf26?.missing_on_platform, false);
  assert.equal(perf26?.plays, 105, 'cached_metrics fallback must preserve historical plays');
  assert.equal(perf26?.has_metrics, true);
  assert.equal(res.totals.warning_slots, 0);
});
