/**
 * GameOS 统一素材资产母库（Creative-First Foundational Asset Hub）共享契约与纯函数演化引擎。
 *
 * 顶层设计思想：
 *   「素材母库（promo_creatives）」是所有上层发行流量的唯一基础底座（Single Source of Truth）：
 *     1) 上层轨 1：官号矩阵（微信视频号 / 抖音 / 快手 / 小红书 / B站 自动发片与自然流播放回流）
 *     2) 上层轨 2：达人 / CPS 生态（公开达人领料站动态出片 + 达人建联 CRM 绑定素材 + 专属口令码归因）
 *     3) 上层轨 3：AI 付费投放（测款池/放量池计划绑定 + 消耗/CTR/CPI/D1/ROAS 双口径归因）
 *   上层三轨的真实数据统一回流到同一支 `creative_id` 及其血统谱系（parent_creative_id → V+1 演化变体），
 *   驱动「自然流验证 → 达人裂变 → 付费放大 → 派生下一代钩子变体」的无尽增长飞轮。
 */

import type {
  ChannelGroup,
  CreativeFormat,
  CreativeStatus,
  PublisherPlatform,
} from './publishing';

export type CreativeAssetRole =
  | 'raw_gameplay'
  | 'finished_master'
  | 'hook_variant'
  | 'creator_kit_ref'
  | 'ad_cut';

export const CREATIVE_ASSET_ROLE_META: Record<
  CreativeAssetRole,
  { label: string; shortLabel: string; color: string; description: string }
> = {
  raw_gameplay: {
    label: '干净实机母带',
    shortLabel: '干净实机',
    color: 'cyan',
    description: '无水印无字幕纯实机录屏，供达人二次剪辑、AI 拼接前 3 秒钩子与多端复用',
  },
  finished_master: {
    label: '官方精剪成片',
    shortLabel: '官方成片',
    color: 'blue',
    description: '完整故事线+配音+字幕的标准成片，直接用于官号五端发布与自然流测款',
  },
  hook_variant: {
    label: '钩子演化变体',
    shortLabel: '演化变体',
    color: 'purple',
    description: '基于既有母片/赢家片替换前 3 秒钩子或节奏衍生出的新一代赛马变体',
  },
  creator_kit_ref: {
    label: '达人领料示范片',
    shortLabel: '达人示范',
    color: 'gold',
    description: '面向微信/抖音 CPS 达人的标杆样片或拆解参考片',
  },
  ad_cut: {
    label: '买量专供剪辑版',
    shortLabel: '买量专版',
    color: 'magenta',
    description: '针对广点通/巨量引擎高转化 CTA 节奏精剪的付费投放素材',
  },
};

export type CreativeNextActionCode =
  | 'push_official'
  | 'open_creator_kit'
  | 'promote_ua'
  | 'evolve_variant'
  | 'scale_all_tracks'
  | 'retire';

export const CREATIVE_NEXT_ACTION_META: Record<
  CreativeNextActionCode,
  { label: string; color: string; summary: string }
> = {
  push_official: {
    label: '铺官号测自然流',
    color: 'blue',
    summary: '尚未覆盖官号矩阵，先铺多端自然流验证前 3 秒完播与互动',
  },
  open_creator_kit: {
    label: '上架达人领料站',
    color: 'gold',
    summary: '自然流或干净实机已就绪，开放给达人领料站与建联私信放大 CPS 杠杆',
  },
  promote_ua: {
    label: '晋升 AI 投放测款',
    color: 'green',
    summary: '自然流/互动已验证跑赢，送入 AI 投放中心测款池建草稿单验证买量 CPI',
  },
  evolve_variant: {
    label: '派生 V+1 演化变体',
    color: 'purple',
    summary: '已有投放或曝光沉淀，保留高转化实机后段、换前 3 秒钩子持续赛马抗衰减',
  },
  scale_all_tracks: {
    label: '三轨全开持续放量',
    color: 'success',
    summary: '官号 + 达人 + 投放三轨协同跑通，保持放量并监控 48h 衰减红线',
  },
  retire: {
    label: '归档淘汰',
    color: 'default',
    summary: '多轨表现持续低于门槛或已标记停用，归档避免占用配额',
  },
};

export interface CreativeHubOfficialTrack {
  enabled: boolean;
  published_platforms: PublisherPlatform[];
  queued_platforms: PublisherPlatform[];
  failed_platforms: PublisherPlatform[];
  jobs_count: number;
  total_plays: number;
  total_likes: number;
  total_comments: number;
  total_shares: number;
  engagement_rate: number | null;
  last_published_at: number | null;
}

export interface CreativeHubLinkedCreator {
  id: number;
  creator_name: string;
  platform: PublisherPlatform;
  status: string;
  follower_count: number;
}

export interface CreativeHubCreatorTrack {
  in_creator_kit: boolean;
  linked_creators_count: number;
  linked_creators: CreativeHubLinkedCreator[];
  gift_codes: string[];
  attributed_new_users: number;
}

export interface CreativeHubUaTrack {
  enabled: boolean;
  campaign_count: number;
  active_campaign_count: number;
  campaign_ids: number[];
  campaign_names: string[];
  total_spend_cny: number;
  total_impressions: number;
  total_clicks: number;
  total_conversions: number;
  d1_revenue_cny: number;
  d7_revenue_cny: number;
  roas_d1: number | null;
  cpi_cny: number | null;
}

export interface CreativeHubAssetItem {
  game_key: string;
  display_name: string;
  creative_id: string;
  title: string;
  channel_group: ChannelGroup;
  format: CreativeFormat;
  asset_role: CreativeAssetRole;
  version_tag: string;
  parent_creative_id: string;
  children_creative_ids: string[];
  evolution_note: string;
  hook_type: string;
  visual_style: string;
  core_mechanic_tag: string;
  preview_url: string;
  cover_url: string;
  asset_source_path: string;
  duration_sec: number;
  watermark_free: boolean;
  script_summary: string;
  status: CreativeStatus;
  created_at: number;
  updated_at: number;
  /** 三轨实绩：官号 × 达人 × 付费投放 */
  official: CreativeHubOfficialTrack;
  creator: CreativeHubCreatorTrack;
  ua: CreativeHubUaTrack;
  /** 统一资产评分与跨轨演化决策 */
  asset_score: number;
  coverage_tracks: number;
  next_action: CreativeNextActionCode;
  next_action_reason: string;
}

export interface CreativeHubSummary {
  total_assets: number;
  previewable_assets: number;
  winning_assets: number;
  evolved_variants: number;
  official_covered_assets: number;
  creator_kit_assets: number;
  ua_linked_assets: number;
  all_three_tracks_assets: number;
  total_official_plays: number;
  total_ua_spend_cny: number;
  total_creator_links: number;
}

export interface CreativeHubOverviewResponse {
  ok: true;
  generated_at: number;
  window_days: number;
  summary: CreativeHubSummary;
  assets: CreativeHubAssetItem[];
  by_game: Array<{
    game_key: string;
    display_name: string;
    total_assets: number;
    official_covered: number;
    creator_kit_count: number;
    ua_linked_count: number;
    total_plays: number;
    total_ua_spend_cny: number;
  }>;
}

/**
 * 从 creative_id / visual_style / title 推断版本号标签（如 V11 / V10 / RAW）。
 */
export function inferCreativeVersionTag(input: {
  version_tag?: string;
  creative_id?: string;
  visual_style?: string;
  asset_role?: CreativeAssetRole;
}): string {
  const explicit = String(input.version_tag || '').trim();
  if (explicit) return explicit.slice(0, 32);
  const combined = `${input.creative_id || ''} ${input.visual_style || ''}`;
  const m = combined.match(/\bv(\d{1,2})\b/i) || combined.match(/[_-]v(\d{1,2})(?:[_-]|$)/i);
  if (m) return `V${m[1]}`;
  if (input.asset_role === 'raw_gameplay' || /raw|pure_gameplay/i.test(combined)) return 'RAW';
  return 'V1';
}

/**
 * 根据字段特征推断素材资产分层角色。
 */
export function inferCreativeAssetRole(input: {
  asset_role?: string;
  creative_id?: string;
  parent_creative_id?: string;
  title?: string;
  watermark_free?: boolean;
  channel_group?: string;
}): CreativeAssetRole {
  const valid = new Set<CreativeAssetRole>([
    'raw_gameplay',
    'finished_master',
    'hook_variant',
    'creator_kit_ref',
    'ad_cut',
  ]);
  const explicit = String(input.asset_role || '').trim() as CreativeAssetRole;
  if (valid.has(explicit)) return explicit;
  const text = `${input.creative_id || ''} ${input.title || ''}`.toLowerCase();
  if (input.watermark_free || /pure_gameplay|raw_gameplay|干净实机|无字幕/.test(text)) {
    return 'raw_gameplay';
  }
  if (String(input.parent_creative_id || '').trim() || /variant|remix|v11|v12|_evolve/.test(text)) {
    return 'hook_variant';
  }
  if (input.channel_group === 'paid_ua' && /ad_|ua_|ocpx/.test(text)) {
    return 'ad_cut';
  }
  return 'finished_master';
}

/**
 * 基于父素材生成规范的下一代演化子素材 creative_id 与 version_tag（如 v10_01 → v11_01_e1）。
 */
export function buildNextEvolvedCreativeId(params: {
  parentCreativeId: string;
  parentVersionTag?: string;
  hookSlug?: string;
  existingIds?: Iterable<string>;
}): { creativeId: string; versionTag: string } {
  const existing = new Set(Array.from(params.existingIds || []).map((x) => x.toLowerCase()));
  const rawParent = String(params.parentCreativeId || 'asset').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
  const currentVer = inferCreativeVersionTag({
    version_tag: params.parentVersionTag,
    creative_id: rawParent,
  });
  const verNumMatch = currentVer.match(/^V(\d+)$/i);
  const nextVerNum = verNumMatch ? Number(verNumMatch[1]) + 1 : 2;
  const versionTag = `V${nextVerNum}`;
  const cleanHook = String(params.hookSlug || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 20);

  // 如果父 ID 本身含 _v10 / -v10，先升级版本号段；否则追加 _v{N}
  const upgradedBase = /([_-])v\d{1,2}(?=[_-]|$)/i.test(rawParent)
    ? rawParent.replace(/([_-])v\d{1,2}(?=[_-]|$)/i, `$1v${nextVerNum}`)
    : `${rawParent}_v${nextVerNum}`;

  const stem = cleanHook ? `${upgradedBase}_${cleanHook}` : upgradedBase;
  let candidate = stem.slice(0, 120);
  let seq = 2;
  while (existing.has(candidate.toLowerCase())) {
    const suffix = `_r${seq}`;
    candidate = `${stem.slice(0, 120 - suffix.length)}${suffix}`;
    seq += 1;
  }
  return { creativeId: candidate, versionTag };
}

/**
 * 纯函数：跨三轨（官号 × 达人 × 付费投放）统一评估素材得分、覆盖轨数与下一步演化指令。
 */
export function computeCreativeHubVerdict(input: {
  status: CreativeStatus;
  asset_role: CreativeAssetRole;
  watermark_free: boolean;
  preview_url: string;
  official: CreativeHubOfficialTrack;
  creator: CreativeHubCreatorTrack;
  ua: CreativeHubUaTrack;
  children_count: number;
}): {
  asset_score: number;
  coverage_tracks: number;
  next_action: CreativeNextActionCode;
  next_action_reason: string;
} {
  const officialActive = input.official.published_platforms.length > 0;
  const creatorActive = input.creator.in_creator_kit || input.creator.linked_creators_count > 0;
  const uaActive = input.ua.campaign_count > 0 || input.ua.total_spend_cny > 0;
  const coverage_tracks = (officialActive ? 1 : 0) + (creatorActive ? 1 : 0) + (uaActive ? 1 : 0);

  let score = 30;
  if (input.preview_url) score += 10;
  if (input.status === 'winning') score += 20;
  else if (input.status === 'fatiguing') score -= 12;
  else if (input.status === 'retired') score = Math.min(score, 15);

  if (input.official.total_plays >= 5000) score += 20;
  else if (input.official.total_plays >= 1000) score += 14;
  else if (input.official.total_plays >= 200) score += 7;
  if (input.official.engagement_rate !== null && input.official.engagement_rate >= 0.015) score += 8;

  if (input.creator.in_creator_kit) score += 6;
  if (input.creator.linked_creators_count >= 3) score += 8;
  else if (input.creator.linked_creators_count >= 1) score += 4;
  if (input.creator.attributed_new_users >= 20) score += 10;

  if (input.ua.roas_d1 !== null && input.ua.roas_d1 >= 0.35) score += 18;
  else if (input.ua.total_conversions >= 10) score += 8;
  else if (input.ua.total_spend_cny >= 100 && (input.ua.roas_d1 ?? 0) < 0.15) score -= 10;

  const asset_score = Math.max(0, Math.min(100, Math.round(score)));

  if (input.status === 'retired') {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'retire',
      next_action_reason: '素材已标记停用归档，保留历史数据作基因对照',
    };
  }

  // 衰减预警 → 优先派生 V+1 演化变体抗衰减
  if (input.status === 'fatiguing') {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'evolve_variant',
      next_action_reason: '素材进入衰减期，建议保留核心实机片段并替换前 3 秒钩子派生 V+1 变体',
    };
  }

  // 干净实机母带 → 最适合直接上架达人领料站
  if (input.asset_role === 'raw_gameplay' && !input.creator.in_creator_kit && input.preview_url) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'open_creator_kit',
      next_action_reason: '无水印干净实机母带尚未上架达人领料站，一键开放即可供全网 CPS 达人二创',
    };
  }

  // 尚未发布官号且非纯买量切片 → 先发官号低成本测自然流
  if (!officialActive && input.asset_role !== 'ad_cut' && input.preview_url) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'push_official',
      next_action_reason: '母片尚未发过官号矩阵，先一键铺 5 端测自然流完播与搜一搜转化',
    };
  }

  // 自然流跑赢或标为赢家但未进 AI 投放 → 晋升买量测款池
  const organicProven =
    input.status === 'winning' ||
    input.official.total_plays >= 800 ||
    (input.official.engagement_rate !== null && input.official.engagement_rate >= 0.02);
  if (organicProven && !uaActive) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'promote_ua',
      next_action_reason: `自然流已验证（${input.official.total_plays.toLocaleString()} 播），建议送入 AI 投放中心测款池验证买量 CPI`,
    };
  }

  // 已发官号但未开放达人领料 → 补齐达人轨杠杆
  if (officialActive && !input.creator.in_creator_kit && input.preview_url) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'open_creator_kit',
      next_action_reason: '官号已跑出数据但尚未开放给达人领料站，一键上架即可复用同一支母片撬动 CPS',
    };
  }

  // 跑赢但还没有派生子变体 → 主动演化下一代
  if (organicProven && input.children_count === 0) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'evolve_variant',
      next_action_reason: '赢家母片尚未派生下一代变体，建议基于本片迭代前 3 秒钩子做双片赛马',
    };
  }

  if (coverage_tracks === 3) {
    return {
      asset_score,
      coverage_tracks,
      next_action: 'scale_all_tracks',
      next_action_reason: '官号 × 达人 × 投放三轨已全部打通，按 48h 脉冲数据持续放量或迭代',
    };
  }

  return {
    asset_score,
    coverage_tracks,
    next_action: 'evolve_variant',
    next_action_reason: '持续收集跨三轨反馈，择机派生新钩子版本拉高转化上限',
  };
}
