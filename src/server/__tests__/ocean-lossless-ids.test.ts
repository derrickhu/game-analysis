import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOceanJson, stringifyOceanJson } from '../ua-ad-center/ocean-json';
import {
  classifyOceanPromotionStatus,
  classifyTencentAdgroupStatus,
  classifyTencentCreativeStatus,
  evaluateCreativeRaceVerdict,
} from '../../shared/ua-ad-center';

test('parseOceanJson preserves 19-digit OceanEngine int64 IDs without IEEE-754 rounding', () => {
  const raw =
    '{"code":0,"data":{"list":[{"instance_id":7697505441156251674,"project_id":7697829269884420106,"promotion_id":7697902907349467179,"cdp_project_id":7720863376759390227,"cdp_promotion_id":7720880767912296484,"asset_id":1884974445273300}],"ids":[7697902907349467179,7697505441156251674]}}';
  const parsed = parseOceanJson<{
    code: number;
    data: {
      list: Array<{
        instance_id: string;
        project_id: string;
        promotion_id: string;
        cdp_project_id: string;
        cdp_promotion_id: string;
        asset_id: string;
      }>;
      ids: string[];
    };
  }>(raw);

  assert.equal(parsed.data.list[0].instance_id, '7697505441156251674');
  assert.equal(parsed.data.list[0].project_id, '7697829269884420106');
  assert.equal(parsed.data.list[0].promotion_id, '7697902907349467179');
  assert.equal(parsed.data.list[0].cdp_project_id, '7720863376759390227');
  assert.equal(parsed.data.list[0].cdp_promotion_id, '7720880767912296484');
  assert.equal(parsed.data.list[0].asset_id, '1884974445273300');
  assert.deepEqual(parsed.data.ids, ['7697902907349467179', '7697505441156251674']);
});

test('stringifyOceanJson serializes 19-digit ID strings as raw unquoted JSON integers', () => {
  const json = stringifyOceanJson({
    advertiser_id: '1875957370022019',
    project_id: '7697829269884420106',
    data: [{ promotion_id: '7697902907349467179', opt_status: 'DISABLE' }],
    filtering: { ids: ['7697902907349467179'] },
    promotion_materials: {
      mini_program_info: {
        app_id: 'tt64d6126bfab7cc5502',
        instance_id: '7697505441156251674',
      },
    },
  });

  assert.match(json, /"advertiser_id":1875957370022019/);
  assert.match(json, /"project_id":7697829269884420106/);
  assert.match(json, /"promotion_id":7697902907349467179/);
  assert.match(json, /"ids":\[7697902907349467179\]/);
  assert.match(json, /"instance_id":7697505441156251674/);
  assert.match(json, /"app_id":"tt64d6126bfab7cc5502"/);
});

test('classifyTencent AIM+ SMART_ADGROUP_STATUS_USING and SMART_DYNAMIC_CREATIVE_STATUS_USING map cleanly', () => {
  const dc = classifyTencentCreativeStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'SMART_DYNAMIC_CREATIVE_STATUS_USING',
  });
  assert.equal(dc.badge, 'approved');

  const ag = classifyTencentAdgroupStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'SMART_ADGROUP_STATUS_USING',
    creativesTotal: 1,
    creativesApproved: 1,
    creativesPending: 0,
    creativesRejected: 0,
  });
  assert.equal(ag.badge, 'approved');
});

test('classifyOceanPromotionStatus handles non-array statusSecond and evaluateCreativeRaceVerdict rejects Pangle misclick & runaway CPM', () => {
  const oceanPaused = classifyOceanPromotionStatus({
    optStatus: 'DISABLE',
    statusFirst: 'PROMOTION_STATUS_DISABLE',
    statusSecond: 'PROMOTION_STATUS_DISABLE',
  });
  assert.equal(oceanPaused.badge, 'paused');

  const pangleMisclick = evaluateCreativeRaceVerdict({
    impressions: 358,
    clicks: 252,
    spend_cny: 144,
    conversions: 128,
    revenue_cny: 2.86,
  });
  assert.equal(pangleMisclick.verdict, 'loser');
  assert.match(pangleMisclick.suggestion, /误触|CPM/);

  const runawayCpm = evaluateCreativeRaceVerdict({
    impressions: 84,
    clicks: 16,
    spend_cny: 63,
    conversions: 29,
    revenue_cny: 0.06,
  });
  assert.equal(runawayCpm.verdict, 'loser');
  assert.match(runawayCpm.suggestion, /CPM/);
});
