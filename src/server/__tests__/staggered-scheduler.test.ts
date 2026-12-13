import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildStaggeredPreviewSummary,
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

test('M7.1 排期预演汇总器：输出分平台窗口摘要、跨游戏穿插集合并按发射时间升序排列', () => {
  const nowMs = parseCstDateTimeMs('2026-12-13 21:00')!;
  const inputJobs = [
    { id: 101, platform: 'xiaohongshu' as const, game_key: 'petTower', short_title: '爱玩智龙迷城的看过来！国风转珠平替', media_type: 'images' as const, creative_id: 'pettower_xhs_v7', publish_mode: 'publish_now' as const },
    { id: 102, platform: 'xiaohongshu' as const, game_key: 'songjiang', short_title: '爱玩合成塔防的看过来！水墨汉字平替', media_type: 'images' as const, creative_id: 'songjiang_xhs_v7', publish_mode: 'publish_now' as const },
    { id: 103, platform: 'bilibili' as const, game_key: 'songjiang', short_title: '把108位水浒好汉做成汉字兵实录', media_type: 'video' as const, creative_id: 'songjiang_bili_v7', publish_mode: 'publish_now' as const },
  ];
  const plan = planStaggeredBatchSchedule(inputJobs, { nowMs, staggerHours: 4, skipDuplicateTitles: true });
  const preview = buildStaggeredPreviewSummary({
    assignments: plan.assignments,
    candidatesById: new Map(inputJobs.map((j) => [j.id, j])),
    totalSelected: 4,
    staggerHours: 4,
    nowMs,
    skippedDuplicates: [{ id: 104, platform: 'douyin', short_title: '重复片', reason: '已发布过同母片' }],
  });

  assert.equal(preview.total_selected, 4);
  assert.equal(preview.approved_count, 3);
  assert.equal(preview.stagger_hours, 4);
  assert.equal(preview.now_cst, '2026-12-13 21:00');
  assert.equal(preview.skipped_duplicates.length, 1);

  // 小红书第 2 条 21:00+4h=01:00 -> 自动顺延至次日 09:00，且两条立即发射排在前面
  assert.equal(preview.assignments[0].scheduledAt, '');
  assert.equal(preview.assignments[1].scheduledAt, '');
  assert.equal(preview.assignments[2].id, 102);
  assert.equal(preview.assignments[2].scheduledAt, '2026-12-14 09:00');

  const xhsSum = preview.per_platform_summary.find((s) => s.platform === 'xiaohongshu');
  assert.ok(xhsSum);
  assert.equal(xhsSum.count, 2);
  assert.equal(xhsSum.immediate_count, 1);
  assert.equal(xhsSum.staggered_count, 1);
  assert.equal(xhsSum.first_at, '立即发送');
  assert.equal(xhsSum.last_at, '2026-12-14 09:00');
  assert.deepEqual(xhsSum.game_keys, ['petTower', 'songjiang']);
});

test('跨批次防撞车：平台近期刚发片或已有未来错峰队列时，新批次自动顺接在最新槽位之后绝不紧贴连发', () => {
  const nowMs = parseCstDateTimeMs('2026-12-13 16:25')!;
  const existingLatest = new Map<string, number>([
    // 例如《别捞水果》已在抖音排队至 20:20，在小红书排队至 00:20，而 B 站 6 小时前发过已冷却完毕
    ['douyin', parseCstDateTimeMs('2026-12-13 20:20')!],
    ['xiaohongshu', parseCstDateTimeMs('2026-12-14 00:20')!],
    ['bilibili', parseCstDateTimeMs('2026-12-13 10:00')!],
  ]);

  const plan = planStaggeredBatchSchedule(
    [
      { id: 201, platform: 'douyin', game_key: 'biehuang', short_title: '抖音新批次第1条', publish_mode: 'publish_now' },
      { id: 202, platform: 'douyin', game_key: 'blackrosa', short_title: '抖音新批次第2条', publish_mode: 'publish_now' },
      { id: 203, platform: 'xiaohongshu', game_key: 'petTower', short_title: '小红书新批次第1条', publish_mode: 'publish_now' },
      { id: 204, platform: 'bilibili', game_key: 'songjiang', short_title: 'B站已冷却立即发', publish_mode: 'publish_now' },
    ],
    {
      nowMs,
      staggerHours: 4,
      existingPlatformLatestSlotMs: existingLatest,
      skipDuplicateTitles: true,
    },
  );

  const byId = new Map(plan.assignments.map((a) => [a.id, a.scheduledAt || 'NOW']));
  // 抖音接在 20:20 后 -> 00:20，再 +4h 落入凌晨窗顺延至 09:00
  assert.equal(byId.get(201), '2026-12-14 00:20');
  assert.equal(byId.get(202), '2026-12-14 09:00');
  // 小红书接在 00:20 后 -> +4h 落入凌晨窗自动顺延至次日 09:00
  assert.equal(byId.get(203), '2026-12-14 09:00');
  // B 站距离上次发表已超过 4h（10:00 -> 16:25）-> 第 1 条立即发射
  assert.equal(byId.get(204), 'NOW');
});
