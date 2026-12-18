import { ALL_GAMES } from '../../../shared/games';
import type {
  UaCampaignRecord,
  UaCreativeAssetIndexItem,
  UaCreativeRaceItem,
  UaCreativeRaceVerdict,
  UaRemoteReviewBadge,
} from '../../../shared/ua-ad-center';

export interface UaVideoPreviewPlaylistItem {
  key: string;
  variantLabel?: string;
  creative_id: string;
  game_key: string;
  display_name?: string;
  title: string;
  preview_url: string;
  cover_url?: string;
  version_tag?: string;
  hook_type?: string;
  review_badge?: UaRemoteReviewBadge;
  review_label?: string;
  remote_creative_id?: string;
  organic_plays?: number;
  organic_engagement_rate?: number | null;
  impressions?: number;
  clicks?: number;
  ctr?: number | null;
  spend_cny?: number;
  conversions?: number;
  cpa_cny?: number | null;
  ai_verdict?: UaCreativeRaceVerdict;
  ai_suggestion?: string;
}

export interface UaVideoPreviewState {
  items: UaVideoPreviewPlaylistItem[];
  activeIndex: number;
  contextTitle?: string;
}

function extractVariantLetter(name: string, index: number): string {
  const m = name.match(/_([A-Z])_\d{4}$/);
  if (m) return `${m[1]}版`;
  if (index >= 0 && index < 26) return `${String.fromCharCode(65 + index)}版`;
  return `版${index + 1}`;
}

/**
 * 将计划下的远端动态创意（或草稿 creative_ids）统一解析为可原地播放的 A/B/C 播放列表。
 * 所有视频实体保存在素材库，通过 creative_index 按 creative_id 索引直连播放，不触发文件下载。
 */
export function buildCampaignVideoPlaylist(
  campaign: UaCampaignRecord,
  creativeIndex: Record<string, UaCreativeAssetIndexItem>,
  creativeRace: UaCreativeRaceItem[] = [],
): UaVideoPreviewPlaylistItem[] {
  const displayName = ALL_GAMES.find((g) => g.gameKey === campaign.game_key)?.displayName || campaign.game_key;
  const raceByCid = new Map<string, UaCreativeRaceItem>();
  const raceByDcId = new Map<string, UaCreativeRaceItem>();
  for (const r of creativeRace) {
    if (r.creative_id) raceByCid.set(r.creative_id, r);
    if (r.remote_dynamic_creative_id) raceByDcId.set(r.remote_dynamic_creative_id, r);
  }

  const rd = campaign.remote_delivery;
  if (rd && rd.creatives.length > 0) {
    const out: UaVideoPreviewPlaylistItem[] = [];
    for (let i = 0; i < rd.creatives.length; i += 1) {
      const cr = rd.creatives[i];
      const variantLabel = extractVariantLetter(cr.name, i);
      const letterMatch = cr.name.match(/_([A-Z])_\d{4}$/);
      const letterIdx = letterMatch ? letterMatch[1].charCodeAt(0) - 65 : i;
      const fallbackCid =
        letterIdx >= 0 && letterIdx < campaign.creative_ids.length
          ? campaign.creative_ids[letterIdx]
          : campaign.creative_ids[i] || '';
      const cid = cr.creative_id || fallbackCid;
      const asset = cid ? creativeIndex[cid] : undefined;
      const race = raceByDcId.get(cr.dynamic_creative_id) || (cid ? raceByCid.get(cid) : undefined);
      const previewUrl = cr.preview_url || asset?.preview_url || race?.preview_url || '';
      if (!previewUrl) continue;
      out.push({
        key: cr.dynamic_creative_id || cid || `${campaign.id}:${i}`,
        variantLabel,
        creative_id: cid || cr.dynamic_creative_id,
        game_key: campaign.game_key,
        display_name: displayName,
        title: cr.title || asset?.title || race?.title || cr.name,
        preview_url: previewUrl,
        cover_url: cr.cover_url || asset?.cover_url || '',
        version_tag: cr.version_tag || asset?.version_tag || '',
        hook_type: asset?.hook_type,
        review_badge: cr.review_badge,
        review_label: cr.review_label,
        remote_creative_id: cr.dynamic_creative_id,
        organic_plays: asset?.organic_plays,
        organic_engagement_rate: asset?.organic_engagement_rate ?? null,
        impressions: race?.impressions,
        clicks: race?.clicks,
        ctr: race?.ctr ?? null,
        spend_cny: race?.spend_cny,
        conversions: race?.conversions,
        cpa_cny: race?.cpa_cny ?? null,
        ai_verdict: race?.ai_verdict,
        ai_suggestion: race?.ai_suggestion,
      });
    }
    if (out.length > 0) return out;
  }

  const draftOut: UaVideoPreviewPlaylistItem[] = [];
  for (let i = 0; i < campaign.creative_ids.length; i += 1) {
    const cid = campaign.creative_ids[i];
    const asset = creativeIndex[cid];
    const race = raceByCid.get(cid);
    const previewUrl = asset?.preview_url || race?.preview_url || '';
    if (!previewUrl) continue;
    draftOut.push({
      key: `${campaign.id}:${cid}:${i}`,
      variantLabel: `${String.fromCharCode(65 + (i % 26))}版`,
      creative_id: cid,
      game_key: campaign.game_key,
      display_name: displayName,
      title: asset?.title || race?.title || cid,
      preview_url: previewUrl,
      cover_url: asset?.cover_url || '',
      version_tag: asset?.version_tag || '',
      hook_type: asset?.hook_type,
      organic_plays: asset?.organic_plays,
      organic_engagement_rate: asset?.organic_engagement_rate ?? null,
      impressions: race?.impressions,
      clicks: race?.clicks,
      ctr: race?.ctr ?? null,
      spend_cny: race?.spend_cny,
      conversions: race?.conversions,
      cpa_cny: race?.cpa_cny ?? null,
      ai_verdict: race?.ai_verdict,
      ai_suggestion: race?.ai_suggestion,
    });
  }
  return draftOut;
}
