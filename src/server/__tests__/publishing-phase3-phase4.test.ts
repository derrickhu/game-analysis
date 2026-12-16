import assert from 'node:assert/strict';
import test from 'node:test';

import type { EcosystemAuditDimension } from '../../shared/publishing';
import { evaluateSourceD1Cannibalization } from '../publishing-db';
import { computeEcosystemReadinessScore } from '../publishing-ecosystem';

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
