import assert from 'node:assert/strict';
import test from 'node:test';

import { classifyMobileGameHealth } from '../publishing-mobile-brief';

test('classifyMobileGameHealth flags ad leak, leaky high-acq, high-rev, retention seed and scale winner cleanly', () => {
  const adLeak = classifyMobileGameHealth({
    new_users: 262,
    returning_users: 90,
    d1_retention: 0.098,
    d7_retention: 0.019,
    rev_per_100_new_cny: 9.21,
    ad_exposure_rate: 0.062,
  });
  assert.equal(adLeak.tag, '广告漏损');
  assert.equal(adLeak.tone, 'amber');

  const leakyAcq = classifyMobileGameHealth({
    new_users: 674,
    returning_users: 40,
    d1_retention: 0.035,
    d7_retention: 0.021,
    rev_per_100_new_cny: 15.07,
    ad_exposure_rate: 0.55,
  });
  assert.equal(leakyAcq.tag, '吸量·留存漏水');
  assert.equal(leakyAcq.tone, 'red');

  const seed = classifyMobileGameHealth({
    new_users: 69,
    returning_users: 30,
    d1_retention: 0.103,
    d7_retention: 0.037,
    rev_per_100_new_cny: 12.0,
    ad_exposure_rate: 0.88,
  });
  assert.equal(seed.tag, '留存苗子');
  assert.equal(seed.tone, 'green');

  const winner = classifyMobileGameHealth({
    new_users: 500,
    returning_users: 280,
    d1_retention: 0.31,
    d7_retention: 0.11,
    rev_per_100_new_cny: 85.0,
    ad_exposure_rate: 0.91,
  });
  assert.equal(winner.tag, '放量主力');
  assert.equal(winner.tone, 'green');
});
