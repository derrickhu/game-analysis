import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildNextEvolvedCreativeId,
  computeCreativeHubVerdict,
  inferCreativeAssetRole,
  inferCreativeVersionTag,
  type CreativeHubCreatorTrack,
  type CreativeHubOfficialTrack,
  type CreativeHubUaTrack,
} from '../creative-hub';
import type { PromoCreativeRecord } from '../publishing';
import {
  buildPublicCreatorKitPayload,
  listPublicCreatorKitCatalog,
} from '../../server/creator-kit';

function emptyOfficial(overrides: Partial<CreativeHubOfficialTrack> = {}): CreativeHubOfficialTrack {
  return {
    enabled: true,
    published_platforms: [],
    queued_platforms: [],
    failed_platforms: [],
    jobs_count: 0,
    total_plays: 0,
    total_likes: 0,
    total_comments: 0,
    total_shares: 0,
    engagement_rate: null,
    last_published_at: null,
    ...overrides,
  };
}

function emptyCreator(overrides: Partial<CreativeHubCreatorTrack> = {}): CreativeHubCreatorTrack {
  return {
    in_creator_kit: false,
    linked_creators_count: 0,
    linked_creators: [],
    gift_codes: [],
    attributed_new_users: 0,
    ...overrides,
  };
}

function emptyUa(overrides: Partial<CreativeHubUaTrack> = {}): CreativeHubUaTrack {
  return {
    enabled: false,
    campaign_count: 0,
    active_campaign_count: 0,
    campaign_ids: [],
    campaign_names: [],
    total_spend_cny: 0,
    total_impressions: 0,
    total_clicks: 0,
    total_conversions: 0,
    d1_revenue_cny: 0,
    d7_revenue_cny: 0,
    roas_d1: null,
    cpi_cny: null,
    ...overrides,
  };
}

test('inferCreativeVersionTag & inferCreativeAssetRole accurately classify raw, master, and evolved assets', () => {
  assert.equal(inferCreativeVersionTag({ creative_id: 'petTower_v11_01_boss' }), 'V11');
  assert.equal(inferCreativeVersionTag({ creative_id: 'bh_pure_gameplay_raw', asset_role: 'raw_gameplay' }), 'RAW');
  assert.equal(inferCreativeAssetRole({ creative_id: 'bh_pure_gameplay_30fps', watermark_free: true }), 'raw_gameplay');
  assert.equal(inferCreativeAssetRole({ creative_id: 'pt_new', parent_creative_id: 'pt_v10_01' }), 'hook_variant');
  assert.equal(inferCreativeAssetRole({ creative_id: 'ad_ocpx_01', channel_group: 'paid_ua' }), 'ad_cut');
});

test('buildNextEvolvedCreativeId bumps V-version cleanly and resolves collisions deterministically', () => {
  const next1 = buildNextEvolvedCreativeId({
    parentCreativeId: 'petTower_v10_01',
    parentVersionTag: 'V10',
    hookSlug: 'Boss Comedy!',
  });
  assert.equal(next1.versionTag, 'V11');
  assert.equal(next1.creativeId, 'petTower_v11_01_boss_comedy');

  const next2 = buildNextEvolvedCreativeId({
    parentCreativeId: 'petTower_v10_01',
    parentVersionTag: 'V10',
    hookSlug: 'Boss Comedy!',
    existingIds: ['petTower_v11_01_boss_comedy'],
  });
  assert.equal(next2.versionTag, 'V11');
  assert.equal(next2.creativeId, 'petTower_v11_01_boss_comedy_r2');
});

test('computeCreativeHubVerdict guides assets across Official -> Creator -> UA -> Evolution tracks', () => {
  // 1) 无水印干净实机母带未上架达人站 -> open_creator_kit
  const rawVerdict = computeCreativeHubVerdict({
    status: 'fresh',
    asset_role: 'raw_gameplay',
    watermark_free: true,
    preview_url: 'https://cdn.example.com/raw.mp4',
    official: emptyOfficial(),
    creator: emptyCreator(),
    ua: emptyUa(),
    children_count: 0,
  });
  assert.equal(rawVerdict.next_action, 'open_creator_kit');
  assert.equal(rawVerdict.coverage_tracks, 0);

  // 2) 未发过官号的新精剪成片 -> push_official
  const freshMaster = computeCreativeHubVerdict({
    status: 'fresh',
    asset_role: 'finished_master',
    watermark_free: false,
    preview_url: 'https://cdn.example.com/m1.mp4',
    official: emptyOfficial(),
    creator: emptyCreator(),
    ua: emptyUa(),
    children_count: 0,
  });
  assert.equal(freshMaster.next_action, 'push_official');

  // 3) 官号跑赢 (>800 播) 但未进 AI 投放 -> promote_ua
  const provenOrganic = computeCreativeHubVerdict({
    status: 'fresh',
    asset_role: 'finished_master',
    watermark_free: false,
    preview_url: 'https://cdn.example.com/m2.mp4',
    official: emptyOfficial({ published_platforms: ['douyin', 'kuaishou'], total_plays: 2500, engagement_rate: 0.03 }),
    creator: emptyCreator({ in_creator_kit: true }),
    ua: emptyUa(),
    children_count: 0,
  });
  assert.equal(provenOrganic.next_action, 'promote_ua');
  assert.equal(provenOrganic.coverage_tracks, 2);
  assert.ok(provenOrganic.asset_score >= 60);

  // 4) 衰减素材 -> evolve_variant
  const fatiguing = computeCreativeHubVerdict({
    status: 'fatiguing',
    asset_role: 'finished_master',
    watermark_free: false,
    preview_url: 'https://cdn.example.com/m3.mp4',
    official: emptyOfficial({ published_platforms: ['douyin'], total_plays: 4000 }),
    creator: emptyCreator({ in_creator_kit: true }),
    ua: emptyUa({ campaign_count: 1, total_spend_cny: 120 }),
    children_count: 0,
  });
  assert.equal(fatiguing.next_action, 'evolve_variant');
  assert.equal(fatiguing.coverage_tracks, 3);

  // 5) 三轨全打通且已派生子代 -> scale_all_tracks
  const scaled = computeCreativeHubVerdict({
    status: 'winning',
    asset_role: 'finished_master',
    watermark_free: false,
    preview_url: 'https://cdn.example.com/m4.mp4',
    official: emptyOfficial({ published_platforms: ['wx_channels', 'douyin', 'kuaishou'], total_plays: 6000 }),
    creator: emptyCreator({ in_creator_kit: true, linked_creators_count: 4 }),
    ua: emptyUa({ campaign_count: 2, active_campaign_count: 1, total_spend_cny: 300, roas_d1: 0.42 }),
    children_count: 2,
  });
  assert.equal(scaled.next_action, 'scale_all_tracks');
  assert.equal(scaled.coverage_tracks, 3);
  assert.ok(scaled.asset_score >= 85);
});

test('Public Creator Kit dynamically fuses distribute_creator_kit hub creatives without duplicates or private assets', () => {
  const hubCreatives: PromoCreativeRecord[] = [
    {
      game_key: 'petTower',
      creative_id: 'pt_v11_boss_hook',
      channel_group: 'creator_content',
      format: 'video_9x16',
      hook_type: 'boss_comedy',
      visual_style: 'v11',
      core_mechanic_tag: '7x6_orb_puzzle',
      title: 'V11 老板查岗反差实机',
      preview_url: 'https://cdn.example.com/pt_v11_boss_hook.mp4',
      asset_source_path: '',
      script_summary: '前3秒老板查岗反转接7x6一笔12连消',
      status: 'winning',
      asset_role: 'hook_variant',
      version_tag: 'V11',
      watermark_free: true,
      distribute_official: true,
      distribute_creator_kit: true,
      distribute_paid_ua: true,
      created_at: 1,
      updated_at: 2,
    },
    {
      game_key: 'petTower',
      creative_id: 'pt_internal_only',
      channel_group: 'paid_ua',
      format: 'video_9x16',
      hook_type: 'ad_test',
      visual_style: '',
      core_mechanic_tag: '',
      title: '内部买量未公开片',
      preview_url: 'https://cdn.example.com/internal_only.mp4',
      asset_source_path: '',
      script_summary: '',
      status: 'fresh',
      distribute_creator_kit: false,
      created_at: 1,
      updated_at: 2,
    },
  ];

  const payload = buildPublicCreatorKitPayload('petTower', null, hubCreatives);
  assert.equal(payload.videos[0].id, 'hub_pt_v11_boss_hook');
  assert.equal(payload.videos[0].badge, '干净实机');
  assert.equal(payload.videos[0].watermark_free, true);
  assert.ok(!payload.videos.some((v) => v.url.includes('internal_only.mp4')));

  const catalogBase = listPublicCreatorKitCatalog();
  const basePet = catalogBase.find((g) => g.game_key === 'petTower')!;
  const catalogWithHub = listPublicCreatorKitCatalog(new Map([['petTower', hubCreatives]]));
  const hubPet = catalogWithHub.find((g) => g.game_key === 'petTower')!;
  assert.equal(hubPet.video_count, basePet.video_count + 1);
});
