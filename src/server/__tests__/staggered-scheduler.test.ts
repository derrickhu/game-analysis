import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeGoldenHourSlotMs,
  formatCstDateTime,
  isQueuedJobReadyToClaim,
  parseCstDateTimeMs,
  planStaggeredBatchSchedule,
  resolveEffectiveScheduledAt,
} from '../wx-channels-db';

test('M6.1 黄金时段排期器：跳过凌晨 [00:30, 08:30) CST 并精确解析/格式化上海时间', () => {
  // 2026-12-13 21:00 CST
  const baseMs = parseCstDateTimeMs('2026-12-13 21:00')!;
  assert.ok(baseMs > 0);
  assert.equal(formatCstDateTime(baseMs), '2026-12-13 21:00');

  // slot 0 = 立即
  assert.equal(formatCstDateTime(computeGoldenHourSlotMs(baseMs, 0, 4)), '2026-12-13 21:00');
  // slot 1 = +4h -> 2026-12-14 01:00 CST（落入凌晨禁发窗）-> 自动顺延至 2026-12-14 09:00 CST
  assert.equal(formatCstDateTime(computeGoldenHourSlotMs(baseMs, 1, 4)), '2026-12-14 09:00');
  // slot 2 = 再 +4h -> 2026-12-14 13:00 CST
  assert.equal(formatCstDateTime(computeGoldenHourSlotMs(baseMs, 2, 4)), '2026-12-14 13:00');
});

test('M6.1 错峰规划器：跨游戏穿插 + 同平台近 14 天重复标题自动防判重跳过', () => {
  const nowMs = parseCstDateTimeMs('2026-12-13 14:00')!;
  const existing = new Map<string, Set<string>>([
    ['douyin', new Set(['强迫症停一下！这3秒清屏太舒服了'])],
  ]);

  const res = planStaggeredBatchSchedule(
    [
      { id: 1, platform: 'douyin', game_key: 'biehuang', short_title: '老板查岗反差真香！单手清屏太爽', publish_mode: 'publish_now' },
      { id: 2, platform: 'douyin', game_key: 'biehuang', short_title: '睡前说好玩两分钟，结果抢手机打十把', publish_mode: 'publish_now' },
      { id: 3, platform: 'douyin', game_key: 'jiancai', short_title: '早市狂扫一整摊蔬菜，越玩越上头', publish_mode: 'publish_now' },
      { id: 4, platform: 'douyin', game_key: 'blackrosa', short_title: '强迫症停一下！这3秒清屏太舒服了', publish_mode: 'publish_now' },
      { id: 5, platform: 'douyin', game_key: 'biehuang', short_title: '老板查岗反差真香！单手清屏太爽', publish_mode: 'publish_now' },
    ],
    { nowMs, staggerHours: 4, existingPlatformTitles: existing, skipDuplicateTitles: true },
  );

  // id=4 撞库历史重复标题，id=5 撞批内重复标题 -> 全部自动拦截
  assert.equal(res.skippedDuplicates.length, 2);
  assert.deepEqual(
    res.skippedDuplicates.map((d) => d.id),
    [4, 5],
  );

  // 跨游戏穿插顺序：biehuang(1) -> jiancai(3) -> biehuang(2)，绝不连续同游
  assert.deepEqual(
    res.assignments.map((a) => `${a.id}:${a.game_key}:${a.scheduledAt || 'NOW'}`),
    [
      '1:biehuang:NOW',
      '3:jiancai:2026-12-13 18:00',
      '2:biehuang:2026-12-13 22:00',
    ],
  );
});

test('M6.1 认领门禁：未到错峰时间的任务保持 queued 等待，到点立即放行，微信原生定时直通', () => {
  const nowMs = parseCstDateTimeMs('2026-12-13 14:00')!;
  // 未来错峰时间 -> 暂不认领
  assert.equal(
    isQueuedJobReadyToClaim(
      { platform: 'douyin', action: 'publish_video', publish_mode: 'publish_now', scheduled_at: '2026-12-13 18:00' },
      nowMs,
    ),
    false,
  );
  // 已到错峰时间 -> 立即认领
  assert.equal(
    isQueuedJobReadyToClaim(
      { platform: 'douyin', action: 'publish_video', publish_mode: 'publish_now', scheduled_at: '2026-12-13 13:55' },
      nowMs,
    ),
    true,
  );
  // 微信原生定时发表 -> 立即认领交由视频号后台定时
  assert.equal(
    isQueuedJobReadyToClaim(
      { platform: 'wx_channels', action: 'publish_video', publish_mode: 'schedule', scheduled_at: '2026-12-14 09:00' },
      nowMs,
    ),
    true,
  );
  // 扫码/同步永远优先放行
  assert.equal(
    isQueuedJobReadyToClaim(
      { platform: 'kuaishou', action: 'bind_login', publish_mode: 'publish_now', scheduled_at: '2099-01-01 00:00' },
      nowMs,
    ),
    true,
  );
});

test('人工点击立即发布/重试时一律清空残留或抽屉默认预填的 scheduled_at，仅显式定时或错峰排期保留', () => {
  // 复现 Job #141 故障：抽屉默认预填了 2 小时后时间，用户点「立即发布」绝不可把 17:00 写进库导致卡 queued 2 小时
  assert.equal(resolveEffectiveScheduledAt('publish_now', '2026-12-13 17:00', '2026-12-13 17:00', false), '');
  assert.equal(resolveEffectiveScheduledAt('publish_now', undefined, '2026-12-13 17:00', false), '');
  assert.equal(resolveEffectiveScheduledAt('draft', '2026-12-13 17:00', '', false), '');
  // 显式选择「定时发表」正常保留
  assert.equal(resolveEffectiveScheduledAt('schedule', '2026-12-13 18:00', '', false), '2026-12-13 18:00');
  // 智能错峰批量排期显式传 allowStaggeredSchedule=true 时保留错峰窗口
  assert.equal(resolveEffectiveScheduledAt('publish_now', '2026-12-13 18:00', '', true), '2026-12-13 18:00');
});
