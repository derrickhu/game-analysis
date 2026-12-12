import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCpsTimeWindow,
  formatUnixToDateKey,
  parseCpsDailyRows,
  parseCpsPartnerTable,
} from '../wx-cps-collector.mjs';

test('buildCpsTimeWindow aligns 30d window cleanly to Shanghai midnight', () => {
  const win = buildCpsTimeWindow(30, Date.parse('2026-12-12T07:30:00Z'));
  assert.equal(win.duration_seconds, 30 * 86400);
  assert.equal(formatUnixToDateKey(win.yesterday_start_time), '2026-12-11');
  assert.equal(formatUnixToDateKey(win.start_time), '2026-11-12');
});

test('parseCpsDailyRows aggregates multi-metric sequence data by date and filters empty days', () => {
  const sample = {
    data: {
      sequence_data_list: [
        {
          index: { stat_type: 1000310, data_field_id: 8, filter_list: [] },
          point_list: [
            { label: '2026-12-10', value: 0 },
            { label: '2026-12-11', value: 18 },
          ],
        },
        {
          index: { stat_type: 1000315, data_field_id: 6, filter_list: [] },
          point_list: [
            { label: '2026-12-10', value: 0 },
            { label: '2026-12-11', value: 2.45 },
          ],
        },
      ],
    },
  };
  const rows = parseCpsDailyRows('blackrosa', 'all', sample, [
    { stat_type: 1000310, data_field_id: 8, field: 'reg_new_users' },
    { stat_type: 1000315, data_field_id: 6, field: 'ad_revenue_cny' },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date_key, '2026-12-11');
  assert.equal(rows[0].reg_new_users, 18);
  assert.equal(rows[0].ad_revenue_cny, 2.45);
});

test('parseCpsPartnerTable deduplicates providers across dates and tracks active_days', () => {
  const sample = {
    data: {
      table_data_list: [
        {
          row_list: [
            {
              time_label: '2026-11-26',
              key_field_list: [
                { value: 'sq_360', label: 'sq_360' },
                { value: '三六零科技集团有限公司', label: '三六零科技集团有限公司' },
              ],
              point_list: [{ value: 0 }],
            },
            {
              time_label: '2026-12-02',
              key_field_list: [
                { value: 'sq_360', label: 'sq_360' },
                { value: '三六零科技集团有限公司', label: '三六零科技集团有限公司' },
              ],
              point_list: [{ value: 0 }],
            },
          ],
        },
      ],
    },
  };
  const partners = parseCpsPartnerTable(sample, 'fuwu');
  assert.equal(partners.length, 1);
  assert.equal(partners[0].partner_id, 'sq_360');
  assert.equal(partners[0].partner_name, '三六零科技集团有限公司');
  assert.equal(partners[0].active_days, 2);
  assert.equal(partners[0].first_seen_date, '2026-11-26');
  assert.equal(partners[0].last_seen_date, '2026-12-02');
});
