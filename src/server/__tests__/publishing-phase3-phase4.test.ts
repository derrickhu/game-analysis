import assert from 'node:assert/strict';
import test from 'node:test';

import type { EcosystemAuditDimension, OcpxGateReport } from '../../shared/publishing';
import { classifyCreativeGene48h, evaluateOcpxPaybackDraft } from '../publishing-autopilot';
import { evaluateSourceD1Cannibalization } from '../publishing-db';
import { COLD_START_CREATOR_SEEDS, computeEcosystemReadinessScore } from '../publishing-ecosystem';

test('M3.1 evaluateSourceD1Cannibalization enforces -2.0pp alert, -1.0pp watch, and >=10 sample floor', () => {
  const red = evaluateSourceD1Cannibalization(0.15, 0.18, 45, 50);
  assert.equal(red.status, 'alert');
  assert.equal(red.delta_pp, -3);

  const watch = evaluateSourceD1Cannibalization(0.165, 0.18, 30, 35);
  assert.equal(watch.status, 'watch');
  assert.equal(watch.delta_pp, -1.5);

  const safe = evaluateSourceD1Cannibalization(0.185, 0.18, 30, 35);
  assert.equal(safe.status, 'safe');
  assert.equal(safe.delta_pp, 0.5);

  // 低样本严禁误报红警
  const lowSample = evaluateSourceD1Cannibalization(0.05, 0.25, 6, 40);
  assert.equal(lowSample.status, 'no_data');
});

test('M3.2 COLD_START_CREATOR_SEEDS has 20 authentic multi-platform creators with live kit links and zero fake gift codes', () => {
  assert.equal(COLD_START_CREATOR_SEEDS.length, 20);
  const platforms = new Set(COLD_START_CREATOR_SEEDS.map((s) => s.platform));
  assert.deepEqual(
    [...platforms].sort(),
    ['bilibili', 'douyin', 'wx_channels', 'xiaohongshu'],
  );

  for (const seed of COLD_START_CREATOR_SEEDS) {
    assert.ok(
      seed.dm_template.includes(`https://www.luckygua.cn/game-analysis/creator-kit/${seed.target_game_key}`),
      `${seed.creator_name} must embed live creator-kit URL`,
    );
    assert.ok(!seed.dm_template.includes('AI死磕'), `${seed.creator_name} must not contain low-quality AI-slop copy`);
    assert.ok(!seed.dm_template.includes('AI 死磕'), `${seed.creator_name} must not contain low-quality AI-slop copy`);

    // 严禁对无客户端口令弹窗的游戏编造假口令
    if (seed.target_game_key === 'songjiang' || seed.target_game_key === 'blackrosa') {
      assert.ok(
        !/口令|兑换码|礼包码/.test(seed.dm_template),
        `${seed.creator_name} (${seed.target_game_key}) must NOT fabricate gift codes`,
      );
    }
  }
});

test('M3.3 computeEcosystemReadinessScore computes deterministic 0-100 score and S/A/B/C grade', () => {
  const fullChecks: EcosystemAuditDimension[] = [
    { key: 'cps_ready', label: 'CPS', score: 20, max_score: 20, status: 'pass', detail: '' },
    { key: 'matrix_ready', label: 'Matrix', score: 15, max_score: 15, status: 'pass', detail: '' },
    { key: 'creator_kit_ready', label: 'Kit', score: 20, max_score: 20, status: 'pass', detail: '' },
    { key: 'content_ready', label: 'Content', score: 15, max_score: 15, status: 'pass', detail: '' },
    { key: 'community_ready', label: 'Community', score: 15, max_score: 15, status: 'pass', detail: '' },
    { key: 'monetization_180d', label: 'Mon', score: 15, max_score: 15, status: 'pass', detail: '' },
  ];
  assert.deepEqual(computeEcosystemReadinessScore(fullChecks), { score: 100, grade: 'S' });

  const midChecks = fullChecks.map((c, i) => ({ ...c, score: i < 3 ? c.max_score : 0 }));
  assert.deepEqual(computeEcosystemReadinessScore(midChecks), { score: 55, grade: 'B' });

  const coldChecks = fullChecks.map((c) => ({ ...c, score: 0 }));
  assert.deepEqual(computeEcosystemReadinessScore(coldChecks), { score: 0, grade: 'C' });
});

test('M4.1 classifyCreativeGene48h respects 48h window, sample floor, winning promotion, fatiguing alert, and retired lock', () => {
  // 未满 48h 不提前改态
  const tooYoung = classifyCreativeGene48h({
    currentStatus: 'fresh',
    newUsers: 50,
    d1RetentionRate: 0.32,
    avgLtvEstimatedCny: 0.6,
    ageHours: 24,
  });
  assert.equal(tooYoung.changed, false);
  assert.equal(tooYoung.nextStatus, 'fresh');

  // 满 48h 且高留存晋升赢家基因
  const winner = classifyCreativeGene48h({
    currentStatus: 'fresh',
    newUsers: 22,
    d1RetentionRate: 0.24,
    avgLtvEstimatedCny: 0.28,
    ageHours: 60,
  });
  assert.equal(winner.changed, true);
  assert.equal(winner.nextStatus, 'winning');

  // 满 48h 且大样本低留存低 LTV 标为衰减预警
  const fatigue = classifyCreativeGene48h({
    currentStatus: 'fresh',
    newUsers: 45,
    d1RetentionRate: 0.07,
    avgLtvEstimatedCny: 0.08,
    ageHours: 72,
  });
  assert.equal(fatigue.changed, true);
  assert.equal(fatigue.nextStatus, 'fatiguing');

  // 已人工停用永不覆盖
  const retired = classifyCreativeGene48h({
    currentStatus: 'retired',
    newUsers: 100,
    d1RetentionRate: 0.4,
    avgLtvEstimatedCny: 1.2,
    ageHours: 120,
  });
  assert.equal(retired.changed, false);
  assert.equal(retired.nextStatus, 'retired');
});

test('M4.2 evaluateOcpxPaybackDraft enforces strict Draft-Only, 3-green blocking, and 1.35x WeChat 180d incentive math', () => {
  const blockedGate: OcpxGateReport = {
    game_key: 'biehuang',
    window_days: 7,
    mode: 'dry_run',
    ready_for_live: false,
    checks: [
      { key: 'click_id_coverage', label: 'click_id', threshold_label: '>=90%', actual_value: null, sample_size: 0, passed: false, detail: 'no paid' },
      { key: 'level1_clear_rate', label: 'L1', threshold_label: '>=75%', actual_value: 0.82, sample_size: 60, passed: true, detail: 'ok' },
      { key: 'ad_exposure_rate', label: 'ad_exp', threshold_label: '>=85%', actual_value: 0.91, sample_size: 200, passed: true, detail: 'ok' },
    ],
  };

  const blocked = evaluateOcpxPaybackDraft({
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    ocpxGate: blockedGate,
    sampleNewUsers7d: 80,
    d1RetentionRate: 0.25,
    avgAdPerUser7d: 6,
    estEcpmCny: 30,
    realRev7dCny: 25,
  });
  assert.equal(blocked.draft_mode, 'draft_only');
  assert.equal(blocked.verdict, 'blocked_by_gates');
  assert.equal(blocked.daily_test_budget_cny, 300);
  assert.equal(blocked.passed_gate_count, 2);
  assert.equal(blocked.est_d1_ltv_cny, 0.18);
  assert.equal(blocked.est_d7_ltv_cash_cny, 0.28); // 0.18 * (1 + 2.2 * 0.25) = 0.18 * 1.55 = 0.279 -> 0.28
  assert.equal(blocked.est_d7_ltv_with_incentive_cny, 0.38); // 0.28 * 1.35 = 0.378 -> 0.38

  const greenGate: OcpxGateReport = {
    ...blockedGate,
    ready_for_live: true,
    checks: blockedGate.checks.map((c) => ({ ...c, passed: true })),
  };
  const ready = evaluateOcpxPaybackDraft({
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    ocpxGate: greenGate,
    sampleNewUsers7d: 120,
    d1RetentionRate: 0.25,
    avgAdPerUser7d: 6,
    estEcpmCny: 30,
    realRev7dCny: 40,
  });
  assert.equal(ready.draft_mode, 'draft_only');
  assert.equal(ready.verdict, 'ready_draft_only');
  assert.equal(ready.blocking_reasons.length, 0);
  assert.equal(ready.breakeven_cpi_incentive_cny, 0.38);
});
