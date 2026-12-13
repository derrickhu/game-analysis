import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildPublicCreatorKitPayload,
  listPublicCreatorKitCatalog,
  renderPublicCreatorKitHtml,
} from '../creator-kit';

test('M1.1/M5.2 Public Creator Kit catalog lists all 8 T1 flagship games with valid metadata', () => {
  const catalog = listPublicCreatorKitCatalog();
  assert.equal(catalog.length, 8);
  const keys = catalog.map((c) => c.game_key);
  for (const expected of ['biehuang', 'songjiang', 'blackrosa', 'dresssort', 'huahua', 'jiancai', 'hotpot', 'petTower']) {
    assert.ok(keys.includes(expected), `missing expected T1 game: ${expected}`);
  }
  for (const gk of ['biehuang', 'songjiang', 'blackrosa', 'huahua', 'jiancai', 'hotpot']) {
    const p = buildPublicCreatorKitPayload(gk);
    assert.ok(p.videos.some((v) => v.watermark_free), `${gk} must include watermark-free pure gameplay master`);
  }
  for (const item of catalog) {
    assert.ok(item.display_name.length > 0);
    assert.ok(item.script_count >= 1);
    assert.match(item.icon_path, /^\/game-icons\/.+\.png$/);
  }
});

test('M1.1 biehuang creator kit ships watermark-free 30fps footage, 10 anti-duplication scripts, and live gift codes', () => {
  const payload = buildPublicCreatorKitPayload('biehuang', {
    fuwu: { open: true, reg_pct: 30, backflow_pct: 0, last_update_time: 0, effective_from: '2026-12-13' },
    shortvideo: { open: false, reg_pct: 0, backflow_pct: 0, last_update_time: 0, effective_from: '' },
    public_account: { open: true, reg_pct: 30, backflow_pct: 0, last_update_time: 0, effective_from: '2026-12-13' },
  });

  assert.equal(payload.game_key, 'biehuang');
  assert.equal(payload.display_name, '宋江别慌张');
  assert.equal(payload.wechat_app_id, 'wxde332003e4d0ef23');
  assert.ok(
    payload.videos.some((v) => v.watermark_free && v.url.endsWith('store_pure_gameplay_720x1280.mp4')),
    'must include verified watermark-free pure gameplay video',
  );
  assert.equal(payload.scripts.length, 10);
  assert.equal(new Set(payload.scripts.map((s) => s.id)).size, 10);
  assert.equal(new Set(payload.scripts.map((s) => s.persona_key)).size, 5);
  assert.ok(payload.gift_codes.map((g) => g.code).includes('WXC05'));
  assert.equal(payload.commission.live_fuwu_open, true);
  assert.equal(payload.commission.live_fuwu_reg_pct, 30);
  assert.equal(payload.commission.live_shortvideo_open, false);
  assert.ok(
    payload.mp_task_template.creator_brief.includes('https://www.luckygua.cn/game-analysis/creator-kit/biehuang'),
  );
});

test('M1.1 Public Creator Kit never leaks internal BI metrics (revenue, DAU, eCPM, ROAS, cost)', () => {
  const catalog = listPublicCreatorKitCatalog();
  const forbiddenTerms = [
    'total_revenue_cny',
    'ad_revenue_cny',
    'avg_ecpm_cny',
    'blended_roas',
    'paid_ad_spend',
    'reg_new_users',
  ];

  for (const item of catalog) {
    const payload = buildPublicCreatorKitPayload(item.game_key);
    const jsonStr = JSON.stringify(payload);
    const htmlStr = renderPublicCreatorKitHtml(payload, catalog, '/game-analysis');

    for (const term of forbiddenTerms) {
      assert.ok(!jsonStr.includes(term), `JSON leaked forbidden metric ${term} for ${item.game_key}`);
      assert.ok(!htmlStr.includes(term), `HTML leaked forbidden metric ${term} for ${item.game_key}`);
    }
    assert.ok(htmlStr.includes('<!DOCTYPE html>'));
    assert.ok(htmlStr.includes('/game-analysis/creator-kit/'));
    assert.ok(htmlStr.includes('data-copy='));
    assert.ok(htmlStr.includes('id="creatorClaimForm"'));
    assert.ok(htmlStr.includes('/game-analysis/api/public/creator-kit/claim'));
  }
});

test('M1.1 Unknown gameKey falls back cleanly to biehuang', () => {
  const payload = buildPublicCreatorKitPayload('unknown_game_xyz');
  assert.equal(payload.game_key, 'biehuang');
  const html = renderPublicCreatorKitHtml(payload, listPublicCreatorKitCatalog(), '/game-analysis');
  assert.ok(html.includes('宋江别慌张'));
  assert.ok(!html.includes('<script>alert('));
});
