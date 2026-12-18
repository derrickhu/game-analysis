import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildCampaignVideoPlaylist } from './ua-ad-center/videoPlaylist';
import type { UaCampaignRecord, UaCreativeAssetIndexItem } from '../../shared/ua-ad-center';

test('AI 投放中心严禁使用 <a href=preview_url> 触发 COS 下载，全部视频必须走原地在线播放', () => {
  const dir = path.resolve(process.cwd(), 'src/client/components/ua-ad-center');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));
  for (const file of files) {
    const content = fs.readFileSync(path.join(dir, file), 'utf8');
    assert.equal(
      /<a\s[^>]*href=\{[^}]*preview_url[^}]*\}/i.test(content),
      false,
      `发现 ${file} 仍使用 <a href={preview_url}>，COS attachment 头会导致浏览器强制下载而非在线播放`,
    );
  }
  const modalCode = fs.readFileSync(path.join(dir, 'UaVideoPreviewModal.tsx'), 'utf8');
  assert.match(modalCode, /<video[\s\S]*controls[\s\S]*autoPlay[\s\S]*playsInline/);
});

test('buildCampaignVideoPlaylist 按素材库索引解析远端 A/B/C 动态创意与草稿 creative_ids', () => {
  const index: Record<string, UaCreativeAssetIndexItem> = {
    hotpot_v6_h1_office_pool: {
      creative_id: 'hotpot_v6_h1_office_pool',
      game_key: 'hotpot',
      display_name: '别捞水果',
      title: 'A片标题',
      version_tag: 'V6',
      hook_type: 'H2_SATISFY',
      preview_url: 'https://example.com/a.mp4',
      cover_url: '',
      organic_plays: 3333,
      organic_engagements: 10,
      organic_engagement_rate: 0.003,
      created_at: 1,
    },
    hotpot_v6_m4_milktea_rush: {
      creative_id: 'hotpot_v6_m4_milktea_rush',
      game_key: 'hotpot',
      display_name: '别捞水果',
      title: 'B片标题',
      version_tag: 'V6',
      hook_type: 'H2_SATISFY',
      preview_url: 'https://example.com/b.mp4',
      cover_url: '',
      organic_plays: 12,
      organic_engagements: 5,
      organic_engagement_rate: 0.4167,
      created_at: 2,
    },
  };

  const baseCamp = {
    id: 3,
    account_id: 2,
    platform: 'tencent_ads',
    game_key: 'hotpot',
    campaign_name: '别捞水果测款',
    remote_campaign_id: '179443300365',
    pool_type: 'test_pool',
    funding_source: 'cash',
    bid_strategy: 'IAA_D1_ROI',
    target_cpi_cny: 0.2,
    target_d1_roas: 0.6,
    daily_budget_cny: 50,
    creative_ids: ['hotpot_v6_h1_office_pool', 'hotpot_v6_m4_milktea_rush'],
    targeting: {},
    status: 'approved_paused',
    ocpx_gate_snapshot: null,
    notes: '',
    last_scaled_at: null,
    launched_at: null,
    created_by: 'test',
    approved_by: '',
    approved_at: null,
    created_at: 1,
    updated_at: 1,
    remote_delivery: {
      platform: 'tencent_ads',
      remote_campaign_id: '179443300365',
      configured_status: 'AD_STATUS_SUSPEND',
      system_status: 'ADGROUP_STATUS_SUSPEND',
      delivery_badge: 'paused',
      delivery_label: '已暂停',
      daily_budget_cny: 50,
      begin_date: '2026-12-18',
      end_date: '2026-12-21',
      bid_amount_fen: 12,
      creatives_total: 2,
      creatives_approved: 0,
      creatives_pending: 2,
      creatives_rejected: 0,
      creatives: [
        {
          dynamic_creative_id: '16157479404',
          name: '别捞水果_A_1218',
          video_id: 'v1',
          configured_status: 'AD_STATUS_SUSPEND',
          system_status: 'PENDING',
          review_badge: 'pending',
          review_label: '审核中',
          pending_elements: ['视频'],
          rejected_elements: [],
          creative_id: 'hotpot_v6_h1_office_pool',
          preview_url: 'https://example.com/a.mp4',
        },
        {
          dynamic_creative_id: '16157479844',
          name: '别捞水果_B_1218',
          video_id: 'v2',
          configured_status: 'AD_STATUS_SUSPEND',
          system_status: 'PENDING',
          review_badge: 'pending',
          review_label: '审核中',
          pending_elements: ['视频'],
          rejected_elements: [],
        },
      ],
      fetched_at: 1,
    },
  } as UaCampaignRecord;

  const list = buildCampaignVideoPlaylist(baseCamp, index);
  assert.equal(list.length, 2);
  assert.equal(list[0].variantLabel, 'A版');
  assert.equal(list[0].preview_url, 'https://example.com/a.mp4');
  assert.equal(list[1].variantLabel, 'B版');
  assert.equal(list[1].preview_url, 'https://example.com/b.mp4');

  // 草稿态（无 remote_delivery）也能从 creative_ids 解析出 A/B 播放列表
  const draftCamp = { ...baseCamp, remote_delivery: null };
  const draftList = buildCampaignVideoPlaylist(draftCamp, index);
  assert.equal(draftList.length, 2);
  assert.equal(draftList[0].variantLabel, 'A版');
  assert.equal(draftList[1].variantLabel, 'B版');
});
