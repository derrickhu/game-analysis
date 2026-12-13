import assert from 'node:assert/strict';
import test from 'node:test';

import {
  evaluateChannelSessionHealth,
  parseBeijingScheduledMs,
  parseMinAuthCookieHours,
} from '../channel-session-health';

test('parseBeijingScheduledMs parses YYYY-MM-DD HH:mm accurately in CST', () => {
  const ms = parseBeijingScheduledMs('2026-12-13 20:20');
  assert.equal(ms, Date.UTC(2026, 11, 13, 12, 20, 0));
});

test('parseMinAuthCookieHours extracts minimum critical auth cookie TTL', () => {
  assert.equal(
    parseMinAuthCookieHours('kuaishou', 'kuaishou.web.cp.api_st=355.9h, userId=499.9h'),
    355.9,
  );
  assert.equal(
    parseMinAuthCookieHours('bilibili', 'SESSDATA=145.2h, bili_jct=145.2h, DedeUserID=145.2h'),
    145.2,
  );
});

test('wx_channels rejects fake 400-day cookie and raises expiring_soon after 2h or upcoming scheduled slot', () => {
  const now = Date.UTC(2026, 11, 13, 9, 30, 0); // 17:30 CST
  const login2h15mAgo = now - 2.25 * 3600_000;

  const h = evaluateChannelSessionHealth({
    platform: 'wx_channels',
    session_alive: true,
    cookie_ttl_summary: 'sessionid=9597.8h, wxuin=9597.8h',
    last_login_at: login2h15mAgo,
    last_synced_at: now - 5 * 60_000,
    next_scheduled_job_at: '2026-12-13 20:20',
    queued_jobs_count: 2,
    nowMs: now,
  });

  assert.equal(h.is_server_short_window, true);
  assert.equal(h.status, 'expiring_soon');
  assert.equal(h.blocks_upcoming_job, true);
  assert.ok((h.remaining_hours ?? 99) < 1.0);
  assert.ok(h.countdown_text.includes('建议提前续期'));
});

test('wx_channels stays healthy right after fresh QR login when no out-of-window job exists', () => {
  const now = Date.UTC(2026, 11, 13, 9, 30, 0);
  const h = evaluateChannelSessionHealth({
    platform: 'wx_channels',
    session_alive: true,
    cookie_ttl_summary: 'sessionid=9599.5h, wxuin=9599.5h',
    last_login_at: now - 0.5 * 3600_000,
    last_synced_at: now - 2 * 60_000,
    queued_jobs_count: 0,
    nowMs: now,
  });

  assert.equal(h.status, 'healthy');
  assert.equal(h.blocks_upcoming_job, false);
  assert.equal(h.remaining_hours, 2.5);
});

test('bilibili flags expiring_soon accurately when SESSDATA < 24h', () => {
  const now = Date.UTC(2026, 11, 13, 9, 30, 0);
  const h = evaluateChannelSessionHealth({
    platform: 'bilibili',
    session_alive: true,
    cookie_ttl_summary: 'SESSDATA=18.0h, bili_jct=18.0h',
    last_synced_at: now,
    queued_jobs_count: 1,
    next_scheduled_job_at: '2026-12-14 00:20',
    nowMs: now,
  });

  assert.equal(h.status, 'expiring_soon');
  assert.equal(h.remaining_hours, 18);
  assert.ok(h.countdown_text.includes('18.0 小时'));
  assert.ok(h.expires_at_label.includes('到期'));
});

test('expired session with queued scheduled job marks blocks_upcoming_job=true', () => {
  const now = Date.UTC(2026, 11, 13, 9, 30, 0);
  const h = evaluateChannelSessionHealth({
    platform: 'wx_channels',
    session_alive: false,
    last_login_at: now - 3.3 * 3600_000,
    last_synced_at: now - 60_000,
    last_error: '微信视频号会话已过期',
    next_scheduled_job_at: '2026-12-13 20:20',
    queued_jobs_count: 2,
    nowMs: now,
  });

  assert.equal(h.status, 'expired');
  assert.equal(h.blocks_upcoming_job, true);
  assert.ok(h.renew_advice.includes('20:20'));
});
