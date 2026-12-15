import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { FeedbackGameOverviewRow } from '../../shared/player-feedback';
import { computeFeedbackSyncHealth, evaluateFeedbackHeuristic } from '../player-feedback';

function makeGame(
  gameKey: string,
  displayName: string,
  channels: FeedbackGameOverviewRow['channels'],
): FeedbackGameOverviewRow {
  return {
    game_key: gameKey,
    display_name: displayName,
    total_items: 0,
    player_items: 0,
    valuable_count: 0,
    p0_bug_count: 0,
    planned_count: 0,
    unread_valuable_count: 0,
    archive_player_items: 0,
    last_feedback_at: null,
    channels,
    mp_session_alive: false,
  };
}

test('computeFeedbackSyncHealth surfaces explicit error when MP cookies expired and no game circle succeeded', () => {
  const now = Date.UTC(2026, 11, 15, 14, 0, 0);
  const health = computeFeedbackSyncHealth({
    games: [
      makeGame('biehuang', '宋江别慌张', [
        {
          game_key: 'biehuang',
          source: 'wechat_game_circle',
          status: 'cookie_expired',
          fetched_count: 0,
          new_count: 0,
          total_remote: 0,
          message: '微信 MP 会话已全部过期',
          synced_at: now - 60_000,
        },
        {
          game_key: 'biehuang',
          source: 'wechat_mp_feedback',
          status: 'ok',
          fetched_count: 0,
          new_count: 0,
          total_remote: 0,
          message: '微信官方接口：已同步 0 条用户反馈',
          synced_at: now - 60_000,
        },
      ]),
    ],
    runnerOnline: true,
    latestItemAt: now - 3_600_000,
    latestValuableAt: now - 3_600_000,
    hiddenNewerCount: 0,
    nowMs: now,
  });

  assert.equal(health.status, 'error');
  assert.match(health.headline, /未更新到最新/);
  assert.equal(health.expired_channels, 1);
  assert.ok(health.reasons.some((r) => /登录态过期/.test(r)));
});

test('computeFeedbackSyncHealth detects stale sync (>2h) and offline runner cleanly', () => {
  const now = Date.UTC(2026, 11, 15, 14, 0, 0);
  const staleHealth = computeFeedbackSyncHealth({
    games: [
      makeGame('jiancai', '扫荡菜场', [
        {
          game_key: 'jiancai',
          source: 'wechat_game_circle',
          status: 'ok',
          fetched_count: 10,
          new_count: 0,
          total_remote: 55,
          message: '已同步',
          synced_at: now - 3 * 3_600_000,
        },
      ]),
    ],
    runnerOnline: false,
    latestItemAt: now - 10 * 60_000,
    latestValuableAt: now - 48 * 3_600_000,
    hiddenNewerCount: 4,
    nowMs: now,
  });

  assert.equal(staleHealth.status, 'stale');
  assert.equal(staleHealth.runner_online, false);
  assert.equal(staleHealth.stale_minutes, 180);
  assert.equal(staleHealth.hidden_newer_count, 4);
  assert.ok(staleHealth.reasons.some((r) => /执行器离线/.test(r)));
  assert.ok(staleHealth.reasons.some((r) => /3 小时/.test(r)));
});

test('evaluateFeedbackHeuristic catches colloquial save-reset and update inquiry posts as valuable', () => {
  const saveReset = evaluateFeedbackHeuristic({
    source: 'wechat_game_circle',
    item_type: 'post',
    title: '',
    content: '怎么个意思，一朝回到解放前了呗？',
    is_official: false,
  });
  assert.equal(saveReset.category, 'save_ad_issue');
  assert.equal(saveReset.priority, 'P0');
  assert.equal(saveReset.is_valuable, true);

  const askUpdate = evaluateFeedbackHeuristic({
    source: 'wechat_game_circle',
    item_type: 'comment',
    title: '游戏还有更新吗',
    content: '[捂脸]',
    is_official: false,
  });
  assert.equal(askUpdate.category, 'feature_praise');
  assert.equal(askUpdate.is_valuable, true);
});
