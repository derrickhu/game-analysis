import assert from 'node:assert/strict';
import test from 'node:test';

import type { WxChannelsPostSummary } from '../../shared/publishing';
import { evaluatePublishDuplicateGuard } from '../wx-channels-db';

const NOW = Date.UTC(2026, 11, 13, 8, 0, 0);
const BASE_VIDEO = 'https://cdn.example.com/publishing/review/biehuang/v4/biehuang_cinema_h2_wxc02_v3.mp4';

function makeLivePost(overrides: Partial<WxChannelsPostSummary>): WxChannelsPostSummary {
  return {
    feed_id: 'feed_default',
    title: '',
    description: '',
    create_time: NOW,
    play_count: 100,
    like_count: 10,
    comment_count: 2,
    forward_count: 1,
    fav_count: 3,
    status_label: '已发布',
    ...overrides,
  };
}

test('Layer 1: 自身或同片兄弟任务处于 running/queued/awaiting_scan 时绝对拦截，即使 forceRepublish=true 也不可并发重发', () => {
  const selfQueued = evaluatePublishDuplicateGuard(
    {
      id: 201,
      game_key: 'biehuang',
      platform: 'kuaishou',
      creative_id: 'cid_01',
      video_url: BASE_VIDEO,
      short_title: '宋江别慌张满屏清场太解压了',
      status: 'queued',
    },
    [],
    [],
    { forceRepublish: true, nowMs: NOW },
  );
  assert.equal(selfQueued.blocked, true);
  assert.equal(selfQueued.category, 'already_active');

  const siblingRunningByUrl = evaluatePublishDuplicateGuard(
    {
      id: 202,
      game_key: 'biehuang',
      platform: 'douyin',
      creative_id: 'cid_alias_new',
      video_url: `${BASE_VIDEO}?sign=fresh_token_123`,
      short_title: '换了个全新标题的同片测试',
      status: 'pending_review',
    },
    [
      {
        id: 199,
        game_key: 'biehuang',
        platform: 'douyin',
        creative_id: 'cid_original',
        video_url: `${BASE_VIDEO}?sign=old_token_999`,
        short_title: '原标题',
        status: 'running',
        publish_mode: 'publish_now',
        updated_at: NOW - 10_000,
      },
    ],
    [],
    { forceRepublish: true, nowMs: NOW },
  );
  assert.equal(siblingRunningByUrl.blocked, true);
  assert.equal(siblingRunningByUrl.category, 'already_active');
  assert.equal(siblingRunningByUrl.existing_job_id, 199);
});

test('Layer 2: 本单或同片兄弟单已在同平台正式发表（按 creative_id 或 video_url 命中）时拦截，跨平台与草稿不误拦', () => {
  const selfPublished = evaluatePublishDuplicateGuard(
    {
      id: 135,
      game_key: 'biehuang',
      platform: 'kuaishou',
      creative_id: 'biehuang_cinema_h2_wxc02_v3',
      video_url: BASE_VIDEO,
      short_title: '快手已发测试作品标题',
      status: 'succeeded',
      publish_mode: 'publish_now',
    },
    [],
    [],
    { nowMs: NOW },
  );
  assert.equal(selfPublished.blocked, true);
  assert.equal(selfPublished.category, 'already_published');

  const siblingPublishedByUrl = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'kuaishou',
      creative_id: 'different_cid',
      video_url: BASE_VIDEO,
      short_title: '完全不同的标题但片源相同',
    },
    [
      {
        id: 135,
        game_key: 'biehuang',
        platform: 'kuaishou',
        creative_id: 'biehuang_cinema_h2_wxc02_v3',
        video_url: `${BASE_VIDEO}?v=2`,
        short_title: '满屏炸裂清场',
        status: 'succeeded',
        publish_mode: 'publish_now',
        published_feed_id: '3xccupuvka62iju',
        updated_at: NOW - 3_600_000,
      },
    ],
    [],
    { nowMs: NOW },
  );
  assert.equal(siblingPublishedByUrl.blocked, true);
  assert.equal(siblingPublishedByUrl.category, 'already_published');
  assert.equal(siblingPublishedByUrl.existing_job_id, 135);
  assert.equal(siblingPublishedByUrl.existing_feed_id, '3xccupuvka62iju');

  // 其他未发平台（如 bilibili）不受快手已发影响，放行一键补发
  const otherPlatformAllowed = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'bilibili',
      creative_id: 'biehuang_cinema_h2_wxc02_v3',
      video_url: BASE_VIDEO,
      short_title: 'B站水浒二合肉鸽全屏清场实机',
    },
    [
      {
        id: 135,
        game_key: 'biehuang',
        platform: 'kuaishou',
        creative_id: 'biehuang_cinema_h2_wxc02_v3',
        video_url: BASE_VIDEO,
        short_title: '满屏炸裂清场',
        status: 'succeeded',
        publish_mode: 'publish_now',
        updated_at: NOW - 3_600_000,
      },
    ],
    [],
    { nowMs: NOW },
  );
  assert.equal(otherPlatformAllowed.blocked, false);

  // 之前仅存草稿（publish_mode=draft）允许正式发表
  const draftAllowed = evaluatePublishDuplicateGuard(
    {
      id: 140,
      game_key: 'biehuang',
      platform: 'wx_channels',
      creative_id: 'cid_draft',
      video_url: 'https://cdn.example.com/draft.mp4',
      short_title: '宋江别慌张草稿转正标题',
      status: 'succeeded',
      publish_mode: 'draft',
    },
    [],
    [],
    { nowMs: NOW },
  );
  assert.equal(draftAllowed.blocked, false);
});

test('Layer 3: 官方账号实时作品库 recent_posts 命中 feed_id 或高相似标题时防重拦截，已删/草稿/未通过作品不拦截', () => {
  // 即使 DB 里的发布记录被删除，只要官方作品库有同名/高度相似作品就防重拦截
  const hitLiveTitle = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'xiaohongshu',
      creative_id: 'cid_brand_new',
      video_url: 'https://cdn.example.com/new.mp4',
      short_title: '午休玩宋江别慌张满屏清场太解压了',
    },
    [],
    [
      makeLivePost({
        feed_id: 'xhs_note_9988',
        title: '午休玩宋江别慌张满屏清场太解压啦！',
        status_label: '已发布',
      }),
    ],
    { nowMs: NOW },
  );
  assert.equal(hitLiveTitle.blocked, true);
  assert.equal(hitLiveTitle.category, 'live_feed_exists');
  assert.equal(hitLiveTitle.existing_feed_id, 'xhs_note_9988');

  // 若官方作品库里这条是草稿/未通过/已删除，则不阻拦重发
  const ignoredDeletedLive = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'xiaohongshu',
      creative_id: 'cid_brand_new',
      video_url: 'https://cdn.example.com/new.mp4',
      short_title: '午休玩宋江别慌张满屏清场太解压了',
    },
    [],
    [
      makeLivePost({
        feed_id: 'xhs_note_deleted',
        title: '午休玩宋江别慌张满屏清场太解压了',
        status_label: '未通过',
      }),
      makeLivePost({
        feed_id: 'xhs_note_draft',
        title: '午休玩宋江别慌张满屏清场太解压了',
        status_label: '草稿',
      }),
    ],
    { nowMs: NOW },
  );
  assert.equal(ignoredDeletedLive.blocked, false);
});

test('Layer 4: 同平台近 14 天完全同名标题拦截，超过 14 天放行；失败/取消任务不拦截', () => {
  const recentDupTitle = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'douyin',
      creative_id: 'cid_v2',
      video_url: 'https://cdn.example.com/v2.mp4',
      short_title: '攒了一整局就为了最后这3秒满屏清场！',
    },
    [
      {
        id: 88,
        game_key: 'biehuang',
        platform: 'douyin',
        creative_id: 'cid_v1',
        video_url: 'https://cdn.example.com/v1.mp4',
        short_title: '攒了一整局就为了最后这3秒满屏清场',
        status: 'succeeded',
        publish_mode: 'publish_now',
        updated_at: NOW - 2 * 86_400_000,
      },
    ],
    [],
    { nowMs: NOW },
  );
  assert.equal(recentDupTitle.blocked, true);
  assert.equal(recentDupTitle.category, 'duplicate_title');

  const oldSameTitleAllowed = evaluatePublishDuplicateGuard(
    {
      game_key: 'biehuang',
      platform: 'douyin',
      creative_id: 'cid_v3',
      video_url: 'https://cdn.example.com/v3.mp4',
      short_title: '攒了一整局就为了最后这3秒满屏清场',
    },
    [
      {
        id: 12,
        game_key: 'biehuang',
        platform: 'douyin',
        creative_id: 'cid_v1',
        video_url: 'https://cdn.example.com/v1.mp4',
        short_title: '攒了一整局就为了最后这3秒满屏清场',
        status: 'succeeded',
        publish_mode: 'publish_now',
        updated_at: NOW - 20 * 86_400_000,
      },
    ],
    [],
    { nowMs: NOW },
  );
  assert.equal(oldSameTitleAllowed.blocked, false);

  // 失败/已取消的同片历史任务允许一键重试
  const failedRetryAllowed = evaluatePublishDuplicateGuard(
    {
      id: 301,
      game_key: 'biehuang',
      platform: 'kuaishou',
      creative_id: 'cid_fail',
      video_url: 'https://cdn.example.com/fail.mp4',
      short_title: '上次上传超时失败的片子',
      status: 'failed',
    },
    [
      {
        id: 300,
        game_key: 'biehuang',
        platform: 'kuaishou',
        creative_id: 'cid_fail',
        video_url: 'https://cdn.example.com/fail.mp4',
        short_title: '上次上传超时失败的片子',
        status: 'cancelled',
        publish_mode: 'publish_now',
        updated_at: NOW - 60_000,
      },
    ],
    [],
    { nowMs: NOW },
  );
  assert.equal(failedRetryAllowed.blocked, false);
});

test('人工二次确认 forceRepublish=true 时可越过 Layer 2/3/4（用于平台吞稿重发），但仍受 Layer 1 并发保护', () => {
  const forcedAllowed = evaluatePublishDuplicateGuard(
    {
      id: 135,
      game_key: 'biehuang',
      platform: 'kuaishou',
      creative_id: 'biehuang_cinema_h2_wxc02_v3',
      video_url: BASE_VIDEO,
      short_title: '被平台吞稿人工确认重发标题',
      status: 'succeeded',
      publish_mode: 'publish_now',
    },
    [
      {
        id: 135,
        game_key: 'biehuang',
        platform: 'kuaishou',
        creative_id: 'biehuang_cinema_h2_wxc02_v3',
        video_url: BASE_VIDEO,
        short_title: '被平台吞稿人工确认重发标题',
        status: 'succeeded',
        publish_mode: 'publish_now',
        published_feed_id: '3xccupuvka62iju',
        updated_at: NOW - 1000,
      },
    ],
    [
      makeLivePost({
        feed_id: '3xccupuvka62iju',
        title: '被平台吞稿人工确认重发标题',
        status_label: '已发布',
      }),
    ],
    { forceRepublish: true, nowMs: NOW },
  );
  assert.equal(forcedAllowed.blocked, false);
});
