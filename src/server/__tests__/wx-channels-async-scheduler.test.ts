import assert from 'node:assert/strict';
import test from 'node:test';

import type { WxChannelsJobStatus, WxChannelsPublishJobRecord } from '../../shared/publishing';
import {
  diffJobTransitions,
  filterEligibleQueuedJobs,
  isActivePublishStatus,
  makeSocialLaneKey,
} from '../../shared/publishing-async-state';

function makeJob(overrides: Partial<WxChannelsPublishJobRecord>): WxChannelsPublishJobRecord {
  return {
    id: 1,
    platform: 'douyin',
    media_type: 'video',
    image_urls: [],
    game_key: 'biehuang',
    account_key: 'luckygua_douyin',
    creative_id: 'cid_1',
    action: 'publish_video',
    publish_mode: 'publish_now',
    scheduled_at: '',
    video_url: 'https://example.com/a.mp4',
    cover_url: '',
    short_title: '测试视频',
    description: '测试描述',
    tags: [],
    gift_code: '',
    pinned_comment: '',
    mount_minigame_name: '',
    mount_minigame_appid: '',
    require_minigame_mount: false,
    declare_original: false,
    status: 'pending_review',
    runner_id: '',
    step_text: '',
    scan_hint: '',
    qr_image_data_url: '',
    result_screenshot_data_url: '',
    published_feed_id: '',
    mount_status: '',
    error_message: '',
    reviewed_by: '',
    review_note: '',
    reviewed_at: null,
    created_at: 1,
    updated_at: 1,
    finished_at: null,
    ...overrides,
  };
}

test('makeSocialLaneKey 规范化平台与默认账号 key', () => {
  assert.equal(makeSocialLaneKey('douyin', 'luckygua_douyin'), 'douyin::luckygua_douyin');
  assert.equal(makeSocialLaneKey('wx_channels', ''), 'wx_channels::luckygua_official');
  assert.equal(makeSocialLaneKey('BILIBILI', '  bili_acc!  '), 'bilibili::bili_acc');
  assert.equal(makeSocialLaneKey('unknown_platform', ''), 'wx_channels::luckygua_official');
});

test('filterEligibleQueuedJobs：同平台同账号严格串行，跨 4 平台全速并行', () => {
  const occupied = new Set<string>([makeSocialLaneKey('douyin', 'luckygua_douyin')]);
  const candidates = [
    { id: 10, platform: 'douyin', account_key: 'luckygua_douyin' }, // 被占用，应跳过
    { id: 11, platform: 'xiaohongshu', account_key: 'luckygua_xhs' }, // 空闲，可选
    { id: 12, platform: 'xiaohongshu', account_key: 'luckygua_xhs' }, // 与 #11 同车道，应去重跳过
    { id: 13, platform: 'bilibili', account_key: 'luckygua_bilibili' }, // 空闲，可选
    { id: 14, platform: 'wx_channels', account_key: 'luckygua_official' }, // 空闲，可选
    { id: 15, platform: 'douyin', account_key: 'douyin_alt_2' }, // 抖音不同账号，独立 Profile，可选
  ];

  const eligible = filterEligibleQueuedJobs(candidates, occupied);
  assert.deepEqual(
    eligible.map((j) => j.id),
    [11, 13, 14, 15],
  );
});

test('diffJobTransitions 仅对真实状态跃迁触发通知与确认队列，不重复打扰历史任务', () => {
  const prev = new Map<number, WxChannelsJobStatus>([
    [1, 'running'],
    [2, 'awaiting_scan'],
    [3, 'running'],
    [4, 'succeeded'], // 历史已完成，不能重复通知
    [5, 'queued'],
  ]);

  const current: WxChannelsPublishJobRecord[] = [
    makeJob({ id: 1, platform: 'douyin', status: 'awaiting_scan' }), // 新进入待确认
    makeJob({ id: 2, platform: 'bilibili', status: 'awaiting_scan' }), // 保持待确认（不重复触发）
    makeJob({ id: 3, platform: 'xiaohongshu', status: 'succeeded' }), // 运行中 -> 成功
    makeJob({ id: 4, platform: 'wx_channels', status: 'succeeded' }), // 历史成功（忽略）
    makeJob({ id: 5, platform: 'douyin', status: 'failed' }), // 排队中 -> 失败
    makeJob({ id: 6, platform: 'wx_channels', status: 'awaiting_scan' }), // 首次出现即待确认
  ];

  const diff = diffJobTransitions(prev, current);
  assert.deepEqual(
    diff.newlyAwaitingScan.map((j) => j.id),
    [1, 6],
  );
  assert.deepEqual(
    diff.newlySucceeded.map((j) => j.id),
    [3],
  );
  assert.deepEqual(
    diff.newlyFailed.map((j) => j.id),
    [5],
  );
  assert.equal(isActivePublishStatus('queued'), true);
  assert.equal(isActivePublishStatus('running'), true);
  assert.equal(isActivePublishStatus('awaiting_scan'), true);
  assert.equal(isActivePublishStatus('succeeded'), false);
  assert.equal(isActivePublishStatus('pending_review'), false);
});
