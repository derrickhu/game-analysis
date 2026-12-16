/**
 * 全渠道发行归因、创意基因台账、成本总账与口令码反向染色共享协议。
 *
 * 与以下三处保持 1:1 字段与枚举对齐：
 * - game-skills: publishing-attribution-loop/references/four-track-attribution-spec.md
 * - game-skills: publishing-attribution-loop/scripts/wechat_scene_map.json
 * - publish_sdk: packages/sdk-ts/src/analytics/PublishAnalytics.ts
 */

export type ChannelGroup =
  | 'paid_ua'
  | 'official_pool'
  | 'creator_content'
  | 'cps_partner'
  | 'studio_matrix'
  | 'social_viral'
  | 'organic_other';

export const CHANNEL_GROUP_ORDER: ChannelGroup[] = [
  'paid_ua',
  'official_pool',
  'creator_content',
  'cps_partner',
  'studio_matrix',
  'social_viral',
  'organic_other',
];

export const CHANNEL_GROUP_META: Record<
  ChannelGroup,
  { label: string; shortLabel: string; color: string; description: string }
> = {
  paid_ua: {
    label: '付费买量',
    shortLabel: '付费买量',
    color: '#2563EB',
    description: '腾讯广告（朋友圈/视频号/优量汇）、巨量引擎、TikTok/Meta',
  },
  official_pool: {
    label: '平台官方池与搜一搜',
    shortLabel: '官方池/搜索',
    color: '#059669',
    description: '微信推广池、搜一搜、游戏圈、PC 发现页、TapTap 推荐位',
  },
  creator_content: {
    label: '视频号/达人/内容种草',
    shortLabel: '视频号/达人',
    color: '#7C3AED',
    description: '微信视频号短视频/直播、抖音发行人/星图、公众号、小红书 KOC、B站 UP 主',
  },
  cps_partner: {
    label: 'CPS联运与生态换量',
    shortLabel: 'CPS/换量',
    color: '#D97706',
    description: '微信 CPS 组件、第三方分销、非竞品 1:1 联盟换量、外部 App 跳转',
  },
  studio_matrix: {
    label: '工作室跨游矩阵互推',
    shortLabel: '矩阵互推',
    color: '#0D9488',
    description: '工作室自有 15 款小游戏互推浮窗/试玩任务墙（共享 UnionID）',
  },
  social_viral: {
    label: '社交分享与裂变',
    shortLabel: '社交裂变',
    color: '#DB2777',
    description: '单聊/群聊求助卡片、炫耀战绩卡、朋友圈单页分享',
  },
  organic_other: {
    label: '其他自然流量与复访',
    shortLabel: '自然/复访',
    color: '#64748B',
    description: '扫码、最近使用/我的小程序/桌面快捷图标、其他未标明自然量',
  },
};

export interface WechatSceneSemantic {
  channel_group: ChannelGroup;
  channel: string;
  label: string;
}

/** 微信/抖音小游戏 launch_scene → 语义渠道字典（与 wechat_scene_map.json 1:1 同步） */
export const WECHAT_SCENE_MAP: Record<string, WechatSceneSemantic> = {
  '1001': { channel_group: 'organic_other', channel: 'wx_discover_recent', label: '发现栏小程序主入口' },
  '1005': { channel_group: 'official_pool', channel: 'wx_search', label: '微信顶部搜索结果' },
  '1006': { channel_group: 'official_pool', channel: 'wx_search', label: '发现栏小程序搜索' },
  '1007': { channel_group: 'social_viral', channel: 'wx_share_single', label: '单人聊天分享卡片' },
  '1008': { channel_group: 'social_viral', channel: 'wx_share_group', label: '群聊分享卡片' },
  '1011': { channel_group: 'organic_other', channel: 'wx_qrcode', label: '扫描二维码' },
  '1012': { channel_group: 'organic_other', channel: 'wx_qrcode', label: '长按图片识别二维码' },
  '1013': { channel_group: 'organic_other', channel: 'wx_qrcode', label: '相册选取二维码' },
  '1020': { channel_group: 'creator_content', channel: 'wx_official_account', label: '公众号资料页相关小程序' },
  '1023': { channel_group: 'organic_other', channel: 'wx_desktop_revisit', label: '安卓桌面图标复访' },
  '1027': { channel_group: 'official_pool', channel: 'wx_search_recent', label: '顶部搜索使用过的小程序' },
  '1030': { channel_group: 'organic_other', channel: 'wx_test_entry', label: '自动化测试/体验入口' },
  '1035': { channel_group: 'creator_content', channel: 'wx_official_account', label: '公众号自定义菜单' },
  '1037': { channel_group: 'cps_partner', channel: 'wx_miniprogram_jump', label: '其他小程序/小游戏跳转' },
  '1038': { channel_group: 'cps_partner', channel: 'wx_miniprogram_jump', label: '从其他小程序返回' },
  '1042': { channel_group: 'official_pool', channel: 'wx_search', label: '搜一搜添加好友/搜索' },
  '1044': { channel_group: 'social_viral', channel: 'wx_share_group', label: '带shareTicket群分享卡片' },
  '1045': { channel_group: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告' },
  '1046': { channel_group: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告详情页' },
  '1047': { channel_group: 'organic_other', channel: 'wx_wxacode', label: '扫描小程序码' },
  '1048': { channel_group: 'organic_other', channel: 'wx_wxacode', label: '长按识别小程序码' },
  '1049': { channel_group: 'organic_other', channel: 'wx_wxacode', label: '相册识别小程序码' },
  '1053': { channel_group: 'official_pool', channel: 'wx_search', label: '搜一搜结果页' },
  '1055': { channel_group: 'official_pool', channel: 'wx_game_center', label: '微信官方网页/游戏中心入口' },
  '1058': { channel_group: 'creator_content', channel: 'wx_official_account', label: '公众号文章' },
  '1067': { channel_group: 'paid_ua', channel: 'wx_oa_ad', label: '公众号文章广告' },
  '1069': { channel_group: 'cps_partner', channel: 'wx_app_jump', label: '外部App跳转' },
  '1074': { channel_group: 'creator_content', channel: 'wx_official_account', label: '公众号会话下发' },
  '1079': { channel_group: 'official_pool', channel: 'wx_game_center', label: '微信游戏中心' },
  '1082': { channel_group: 'creator_content', channel: 'wx_official_account', label: '公众号模板消息' },
  '1084': { channel_group: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告原生页' },
  '1089': { channel_group: 'organic_other', channel: 'wx_revisit_bar', label: '聊天主界面下拉最近使用' },
  '1095': { channel_group: 'paid_ua', channel: 'wx_ad_component', label: '小程序广告组件' },
  '1103': { channel_group: 'organic_other', channel: 'wx_revisit_bar', label: '发现栏我的小程序' },
  '1104': { channel_group: 'organic_other', channel: 'wx_revisit_bar', label: '聊天主界面下拉我的小程序' },
  '1106': { channel_group: 'official_pool', channel: 'wx_search', label: '聊天主界面下拉顶部搜索打开' },
  '1117': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推荐流' },
  '1131': { channel_group: 'organic_other', channel: 'wx_revisit_float', label: '浮窗打开' },
  '1145': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '发现页推荐/服务入口' },
  '1154': { channel_group: 'social_viral', channel: 'wx_moments_share', label: '朋友圈单页模式' },
  '1155': { channel_group: 'social_viral', channel: 'wx_moments_share', label: '朋友圈单页打开小游戏' },
  '1157': { channel_group: 'creator_content', channel: 'wx_official_account', label: '服务号跳转' },
  '1158': { channel_group: 'creator_content', channel: 'wx_official_account', label: '群工具/公众号消息' },
  '1168': { channel_group: 'cps_partner', channel: 'wx_app_jump', label: '外部移动应用直达' },
  '1175': { channel_group: 'creator_content', channel: 'wx_channels_profile', label: '视频号主页' },
  '1176': { channel_group: 'creator_content', channel: 'wx_channels_live', label: '视频号直播间挂载' },
  '1177': { channel_group: 'creator_content', channel: 'wx_channels_live', label: '视频号直播商品/游戏组件' },
  '1184': { channel_group: 'creator_content', channel: 'wx_channels_video', label: '视频号短视频挂载' },
  '1187': { channel_group: 'official_pool', channel: 'wx_game_circle', label: '微信游戏圈/发现游戏' },
  '1193': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '小游戏推广池/发现页' },
  '1194': { channel_group: 'creator_content', channel: 'wx_channels_video', label: '视频号短视频扩展链接' },
  '1195': { channel_group: 'creator_content', channel: 'wx_channels_video', label: '视频号主页扩展链接' },
  '1200': { channel_group: 'creator_content', channel: 'wx_channels_live', label: '视频号直播间游戏挂载' },
  '1201': { channel_group: 'creator_content', channel: 'wx_channels_video', label: '视频号活动/推广挂载' },
  '1216': { channel_group: 'creator_content', channel: 'wx_channels_video', label: '视频号推广组件' },
  '1228': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推广池入口' },
  '1230': { channel_group: 'official_pool', channel: 'wx_game_circle', label: '微信游戏圈内容直达' },
  '1231': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信游戏推荐卡片' },
  '1232': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏官方推广推荐组件' },
  '1256': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '小游戏PC端/发现推荐' },
  '1257': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '小游戏官方任务/活动池' },
  '1271': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏发现流推荐' },
  '1273': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推荐入口' },
  '1274': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏官方推广池入口' },
  '1278': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏发现页卡片' },
  '1281': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推广池/官方发现页' },
  '1295': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推广位入口' },
  '1297': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏官方推荐位' },
  '1400': { channel_group: 'official_pool', channel: 'wx_game_center', label: 'PC微信游戏中心' },
  '1428': { channel_group: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏官方推荐卡片' },
  '021020': { channel_group: 'organic_other', channel: 'dy_desktop_revisit', label: '抖音桌面快捷方式复访' },
  '021036': { channel_group: 'organic_other', channel: 'dy_sidebar_revisit', label: '抖音首页侧边栏复访' },
  '021043': { channel_group: 'official_pool', channel: 'dy_search', label: '抖音搜索入口' },
  '022001': { channel_group: 'organic_other', channel: 'dy_sidebar_revisit', label: '抖音首页侧边栏复访' },
  '141043': { channel_group: 'official_pool', channel: 'dy_game_center', label: '番茄畅听小游戏中心' },
  '261012': { channel_group: 'official_pool', channel: 'dy_game_center', label: '红果短剧游戏中心' },
  '263042': { channel_group: 'official_pool', channel: 'dy_game_center', label: '红果短剧生态推荐' },
};

const VALID_CHANNEL_GROUPS = new Set<string>(CHANNEL_GROUP_ORDER);

export function normalizeChannelGroup(value: unknown): ChannelGroup | null {
  const s = String(value || '').trim().toLowerCase();
  if (VALID_CHANNEL_GROUPS.has(s)) return s as ChannelGroup;
  return null;
}

export function resolveWechatSceneSemantic(scene: unknown): WechatSceneSemantic | null {
  const raw = String(scene || '').trim().replace(/^scene_/i, '');
  if (!raw) return null;
  return WECHAT_SCENE_MAP[raw] || null;
}

/**
 * 统一四轨渠道归类器：严格按「显式 channel_group → 付费点击 → 合作/矩阵/裂变参数 → 微信 scene 语义字典 → 兜底」判定。
 */
export function classifyChannelGroup(input: {
  channelGroup?: string;
  provider?: string;
  channel?: string;
  launchScene?: string;
  clickId?: string;
  gdtVid?: string;
  fromGame?: string;
  cpsId?: string;
  creatorId?: string;
  inviterId?: string;
  attributionType?: string;
}): ChannelGroup {
  const explicit = normalizeChannelGroup(input.channelGroup);
  // 若已显式归入具体渠道组则直接尊重；若仅为兜底 organic_other，允许按最新 scene 字典与确定性参数自动升级
  if (explicit && explicit !== 'organic_other') return explicit;

  if (input.clickId || input.gdtVid) return 'paid_ua';
  if (input.fromGame) return 'studio_matrix';
  if (input.cpsId) return 'cps_partner';
  if (input.creatorId) return 'creator_content';
  if (input.inviterId || input.attributionType === 'share') return 'social_viral';

  const combined = `${input.provider || ''} ${input.channel || ''}`.toLowerCase();
  if (
    combined.includes('tencent_ads') ||
    combined.includes('ocean') ||
    combined.includes('qianchuan') ||
    combined.includes('gdt') ||
    combined.includes('wx_oa_ad') ||
    combined.includes('moments_ad') ||
    combined.includes('ad_component') ||
    combined.includes('paid') ||
    combined.includes('meta') ||
    combined.includes('tiktok_ads')
  ) {
    return 'paid_ua';
  }
  if (combined.includes('studio_matrix') || combined.includes('matrix')) return 'studio_matrix';
  if (combined.includes('cps') || combined.includes('alliance') || combined.includes('swap') || combined.includes('miniprogram_jump') || combined.includes('app_jump')) {
    return 'cps_partner';
  }
  if (
    combined.includes('wx_channels') ||
    combined.includes('official_account') ||
    combined.includes('kol') ||
    combined.includes('koc') ||
    combined.includes('creator') ||
    combined.includes('xhs') ||
    combined.includes('xiaohongshu') ||
    combined.includes('bili') ||
    combined.includes('douyin') ||
    combined.includes('kuaishou')
  ) {
    return 'creator_content';
  }
  if (
    combined.includes('wx_search') ||
    combined.includes('dy_search') ||
    combined.includes('game_pool') ||
    combined.includes('game_circle') ||
    combined.includes('game_center') ||
    combined.includes('taptap') ||
    combined.includes('official_pool')
  ) {
    return 'official_pool';
  }
  if (combined.includes('share') || combined.includes('viral')) return 'social_viral';

  const byScene = resolveWechatSceneSemantic(input.launchScene || input.channel);
  if (byScene) return byScene.channel_group;

  return 'organic_other';
}

// ── 发行实时转化细分流量来源（把「主动搜一搜」和「扫码/口令/缺scene」从大桶里拆出来） ──

export type GranularTrafficSourceKey =
  | 'wx_search'
  | 'creator_and_code'
  | 'cps_partner'
  | 'studio_matrix'
  | 'wx_game_pool'
  | 'wx_qrcode'
  | 'social_viral'
  | 'paid_ua'
  | 'revisit_bar'
  | 'unknown_missing_scene';

export const GRANULAR_SOURCE_ORDER: GranularTrafficSourceKey[] = [
  'wx_search',
  'creator_and_code',
  'cps_partner',
  'studio_matrix',
  'wx_game_pool',
  'wx_qrcode',
  'social_viral',
  'paid_ua',
  'revisit_bar',
  'unknown_missing_scene',
];

export const GRANULAR_SOURCE_META: Record<
  GranularTrafficSourceKey,
  { label: string; shortLabel: string; color: string; description: string; highlight?: boolean }
> = {
  wx_search: {
    label: '微信/抖音主动搜一搜',
    shortLabel: '🔍 主动搜一搜',
    color: '#10B981',
    description: '玩家看完短视频/口碑推荐后主动在微信顶部/搜一搜检索游戏名进入（scene 1005/1006/1042/1053/1106）',
    highlight: true,
  },
  creator_and_code: {
    label: '视频号挂链 / 达人 / 专属口令',
    shortLabel: '🎬 视频号/口令',
    color: '#8B5CF6',
    description: '视频号直挂小游戏、抖音/小红书/B站/快手专属口令码反向染色、公众号跳转',
    highlight: true,
  },
  cps_partner: {
    label: 'CPS 联运与生态互跳',
    shortLabel: '🤝 CPS/互跳',
    color: '#F59E0B',
    description: '微信 CPS 推荐组件、第三方分销、其他小程序/App 跳转',
  },
  studio_matrix: {
    label: '工作室跨游矩阵互推',
    shortLabel: '🔁 矩阵互推',
    color: '#14B8A6',
    description: '工作室自有 15 款小游戏互推浮窗/任务墙导流',
  },
  wx_game_pool: {
    label: '微信官方推广池与游戏中心',
    shortLabel: '🎯 官方推荐池',
    color: '#06B6D4',
    description: '微信发现流推荐卡片、游戏中心、游戏圈官方自然分配',
  },
  wx_qrcode: {
    label: '扫码 / 识别小程序码',
    shortLabel: '📱 扫码进游',
    color: '#6366F1',
    description: '线下/海报/评论区二维码与小程序码识别进入（scene 1011-1013/1047-1049）',
  },
  social_viral: {
    label: '好友单聊/群聊/朋友圈裂变',
    shortLabel: '💬 好友分享',
    color: '#EC4899',
    description: '战败求助卡、炫耀战绩卡、朋友圈单页打开',
  },
  paid_ua: {
    label: '付费买量广告',
    shortLabel: '💰 付费买量',
    color: '#2563EB',
    description: '腾讯广告朋友圈/视频号/优量汇、巨量引擎付费投放',
  },
  revisit_bar: {
    label: '下拉最近使用 / 发现页 / 桌面复访',
    shortLabel: '📌 入口复访',
    color: '#94A3B8',
    description: '微信下拉最近使用、我的小程序、发现栏入口、抖音侧边栏、开发测试入口',
  },
  unknown_missing_scene: {
    label: '未上报 scene / 未知自然量',
    shortLabel: '❓ 缺scene自然',
    color: '#CBD5E1',
    description: '老版 SDK 未上报 launch_scene 或无任何归因参数的自然新客',
  },
};

const SEARCH_SCENES = new Set(['1005', '1006', '1027', '1042', '1053', '1106', '021043']);
const QRCODE_SCENES = new Set(['1011', '1012', '1013', '1047', '1048', '1049']);
const REVISIT_SCENES = new Set(['1001', '1023', '1030', '1089', '1103', '1104', '1131', '021020', '021036', '022001']);

/**
 * 将归因新客细拆为 10 类高可读来源：
 * - 优先识别口令码反染色 / 视频号挂链（creator_and_code）与付费点击 / 矩阵互推；
 * - 单独把「微信/抖音主动搜一搜（wx_search）」从官方大池里拆出来，便于发片后 15 分钟观察搜索转化脉冲；
 * - 单独标识「缺 launch_scene」方便定位埋点盲区。
 */
export function classifyGranularTrafficSource(input: {
  channelGroup?: string;
  provider?: string;
  channel?: string;
  launchScene?: string;
  clickId?: string;
  gdtVid?: string;
  attributionType?: string;
}): GranularTrafficSourceKey {
  const scene = String(input.launchScene || '').trim().replace(/^scene_/i, '');
  const ch = String(input.channel || '').trim().toLowerCase();
  const attrType = String(input.attributionType || '').trim().toLowerCase();
  const group = classifyChannelGroup(input);

  if (group === 'paid_ua') return 'paid_ua';
  if (group === 'studio_matrix') return 'studio_matrix';
  if (attrType === 'code_backfill' || group === 'creator_content') return 'creator_and_code';
  if (SEARCH_SCENES.has(scene) || ch === 'wx_search' || ch === 'wx_search_recent' || ch === 'dy_search') {
    return 'wx_search';
  }
  if (group === 'cps_partner') return 'cps_partner';
  if (group === 'social_viral') return 'social_viral';
  if (group === 'official_pool') return 'wx_game_pool';
  if (QRCODE_SCENES.has(scene) || ch === 'wx_qrcode' || ch === 'wx_wxacode') return 'wx_qrcode';
  if (
    REVISIT_SCENES.has(scene) ||
    ch === 'wx_revisit_bar' ||
    ch === 'wx_discover_recent' ||
    ch === 'wx_desktop_revisit' ||
    ch === 'wx_revisit_float' ||
    ch === 'wx_test_entry' ||
    ch === 'dy_sidebar_revisit' ||
    ch === 'dy_desktop_revisit'
  ) {
    return 'revisit_bar';
  }
  if (!scene || scene === '0') return 'unknown_missing_scene';
  return 'revisit_bar';
}

export type CreativeFormat =
  | 'video_9x16'
  | 'video_16x9'
  | 'playable'
  | 'image_card'
  | 'kol_script'
  | 'other';

export type CreativeStatus = 'fresh' | 'winning' | 'fatiguing' | 'retired';

export interface PromoCreativeRecord {
  game_key: string;
  creative_id: string;
  channel_group: ChannelGroup;
  format: CreativeFormat;
  hook_type: string;
  visual_style: string;
  core_mechanic_tag: string;
  title: string;
  preview_url: string;
  asset_source_path: string;
  script_summary: string;
  status: CreativeStatus;
  /** 资产分层角色（干净实机 / 官方成片 / 钩子演化变体 / 达人示范 / 买量专版） */
  asset_role?: 'raw_gameplay' | 'finished_master' | 'hook_variant' | 'creator_kit_ref' | 'ad_cut';
  /** 演化血统：上一代父素材 creative_id */
  parent_creative_id?: string;
  /** 演化版本标签（如 RAW / V10 / V11） */
  version_tag?: string;
  /** 封面图直链 */
  cover_url?: string;
  /** 视频时长（秒） */
  duration_sec?: number;
  /** 是否无水印无字幕干净素材（达人二创/买量剪辑关键属性） */
  watermark_free?: boolean;
  /** 三轨分发资格：是否允许官号矩阵分发 */
  distribute_official?: boolean;
  /** 三轨分发资格：是否实时上架公开达人领料站 */
  distribute_creator_kit?: boolean;
  /** 三轨分发资格：是否已晋升 AI 付费投放池 */
  distribute_paid_ua?: boolean;
  /** 演化改动说明（对比父版本改了什么钩子/节奏） */
  evolution_note?: string;
  created_at: number;
  updated_at: number;
}

export type ChannelCostType =
  | 'ad_spend'
  | 'video_boost'
  | 'kol_fee'
  | 'koc_fee'
  | 'cps_payable'
  | 'other';

export interface ChannelCostRecord {
  id: number;
  game_key: string;
  date_key: string;
  channel_group: ChannelGroup;
  channel: string;
  campaign_id: string;
  creative_id: string;
  cost_cny: number;
  cost_type: ChannelCostType;
  note: string;
  source: string;
  created_at: number;
  updated_at: number;
}

export interface GiftCodeAttributionRecord {
  game_key: string;
  gift_code: string;
  provider: string;
  channel_group: ChannelGroup;
  channel: string;
  campaign_id: string;
  creator_id: string;
  creative_id: string;
  cost_cny: number;
  note: string;
  status: 'active' | 'paused' | 'expired';
  expires_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface PublishingChannelGroupRow {
  channel_group: ChannelGroup;
  label: string;
  new_users: number;
  cost_cny: number;
  cpi_cny: number | null;
  d1_retained_users: number;
  d1_retention_rate: number | null;
  ad_show_cnt: number;
  avg_ad_show_per_user: number | null;
  revenue_estimated_cny: number;
  avg_ltv_estimated_cny: number | null;
  estimated_roas: number | null;
  estimated_roas_with_incentive: number | null;
}

export interface PublishingCreativeRankRow {
  creative_id: string;
  title: string;
  channel_group: ChannelGroup;
  hook_type: string;
  format: string;
  visual_style: string;
  status: CreativeStatus;
  new_users: number;
  cost_cny: number;
  cpi_cny: number | null;
  d1_retention_rate: number | null;
  avg_ad_show_per_user: number | null;
  avg_ltv_estimated_cny: number | null;
  estimated_roas: number | null;
}

export interface PublishingCodeBackfillRow {
  code: string;
  gift_code: string;
  provider: string;
  channel_group: ChannelGroup;
  channel: string;
  campaign_id: string;
  creator_id: string;
  creative_id: string;
  cost_cny: number;
  users: number;
  backfilled_users: number;
  cpi_cny: number | null;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
}

export interface OcpxGateCheckItem {
  key: 'click_id_coverage' | 'level1_clear_rate' | 'ad_exposure_rate';
  label: string;
  threshold_label: string;
  actual_value: number | null;
  sample_size: number;
  passed: boolean;
  detail: string;
}

export interface OcpxGateReport {
  game_key: string;
  window_days: number;
  mode: 'dry_run' | 'live';
  ready_for_live: boolean;
  checks: OcpxGateCheckItem[];
}

export interface PublishingDigestResponse {
  ok: true;
  game_key: string;
  from_date: string;
  to_date: string;
  meta: {
    generated_at: number;
    data_source: 'user_attribution' | 'analytics_fallback';
    wechat_incentive_multiplier: number;
  };
  summary: {
    total_new_users: number;
    known_channel_users: number;
    code_backfill_users: number;
    organic_users: number;
    total_cost_cny: number;
    paid_ad_spend_cny: number;
    ledger_cost_cny: number;
    blended_cpi_cny: number | null;
    total_revenue_cny: number;
    real_publisher_revenue_cny: number;
    estimated_cohort_revenue_cny: number;
    blended_roas: number | null;
    blended_roas_with_incentive: number | null;
  };
  channel_groups: PublishingChannelGroupRow[];
  creative_rankings: PublishingCreativeRankRow[];
  code_backfills: PublishingCodeBackfillRow[];
  ocpx_gate: OcpxGateReport;
}

// ============================================================================
// 工作室 15 游矩阵中控台 & AI 48h 作战决策卡共享协议（AI Publishing OS v1）
// ============================================================================

export type StudioGalaxyId = 'strategy_td' | 'casual_puzzle' | 'narrative_dress';

export interface StudioGalaxyMeta {
  id: StudioGalaxyId;
  label: string;
  shortLabel: string;
  color: string;
  audience: string;
  gameKeys: string[];
}

export const STUDIO_GALAXIES: StudioGalaxyMeta[] = [
  {
    id: 'strategy_td',
    label: '星系 A · 策略塔防 / 割草爽游',
    shortLabel: '塔防割草群',
    color: '#2563EB',
    audience: '泛男/策略解压、长局高 eCPM',
    gameKeys: ['biehuang', 'songjiang', 'blackrosa', 'mohuo', 'wujin_wenzhang', 'cunkou', 'sanguozc'],
  },
  {
    id: 'casual_puzzle',
    label: '星系 B · 轻度休闲 / 摸鱼消除',
    shortLabel: '轻度休闲群',
    color: '#0D9488',
    audience: '全年龄泛用户、高自然裂变',
    gameKeys: ['jiancai', 'hotpot', 'petTower', 'caizhu', 'naiyou'],
  },
  {
    id: 'narrative_dress',
    label: '星系 C · 治愈装扮 / 剧情经营',
    shortLabel: '治愈剧情群',
    color: '#DB2777',
    audience: '女性向/强情绪/小红书高转化',
    gameKeys: ['huahua', 'dresssort', 'duanju', 'mori'],
  },
];

export function resolveGameGalaxy(gameKey: string): StudioGalaxyId {
  for (const g of STUDIO_GALAXIES) {
    if (g.gameKeys.includes(gameKey)) return g.id;
  }
  return 'casual_puzzle';
}

export interface MatrixCrossPromoRuleRecord {
  id: number;
  source_game_key: string;
  target_game_key: string;
  target_app_id: string;
  slot: string;
  title: string;
  subtitle: string;
  badge_text: string;
  gift_code: string;
  creative_id: string;
  campaign_id: string;
  utm_query: string;
  weight: number;
  min_cleared_stage: number;
  enabled: boolean;
  created_at: number;
  updated_at: number;
}

export type CannibalizationStatus = 'safe' | 'watch' | 'alert' | 'no_data';

export interface MatrixCannibalizationAlertRow {
  source_game_key: string;
  source_display_name: string;
  recent_d1: number | null;
  baseline_d1: number | null;
  delta_pp: number | null;
  recent_sample: number;
  baseline_sample: number;
  status: CannibalizationStatus;
  enabled_rule_count: number;
  advice: string;
}

export interface MatrixFunnelRuleRow extends MatrixCrossPromoRuleRecord {
  source_display_name: string;
  target_display_name: string;
  source_galaxy: StudioGalaxyId;
  target_galaxy: StudioGalaxyId;
  source_wau: number;
  clicks: number;
  attributed_installs: number;
  click_to_install_rate: number | null;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
  source_d1_recent: number | null;
  source_d1_baseline: number | null;
  source_d1_delta_pp: number | null;
  source_d1_recent_sample: number;
  source_d1_baseline_sample: number;
  cannibalization_status: CannibalizationStatus;
}

export interface MatrixGamePoolRow {
  game_key: string;
  display_name: string;
  galaxy: StudioGalaxyId;
  wechat_app_id: string;
  wau: number;
  active_outbound_rules: number;
  active_inbound_rules: number;
}

export interface StudioMatrixOverviewResponse {
  ok: true;
  window_days: number;
  target_game_key: string;
  total_studio_wau: number;
  non_target_wau: number;
  active_rule_count: number;
  galaxies: Array<StudioGalaxyMeta & { total_wau: number; games: MatrixGamePoolRow[] }>;
  rules: MatrixFunnelRuleRow[];
  opportunities: MatrixGamePoolRow[];
  cannibalization_alerts: MatrixCannibalizationAlertRow[];
}

export interface PublishingDecisionAction {
  id: string;
  category: 'channel_dispatch' | 'matrix_scale' | 'product_fix' | 'creative_evolve' | 'paid_gate';
  priority: 'P0' | 'P1' | 'P2' | 'GUARD';
  title: string;
  rationale: string;
  owner: string;
}

export interface PublishingDecisionCardRecord {
  id: number;
  game_key: string;
  date_key: string;
  window_days: number;
  verdict_level: 'cold_start' | 'growing' | 'scale_ready';
  headline: string;
  summary: Record<string, unknown>;
  actions: PublishingDecisionAction[];
  gene_verdicts: Array<Record<string, unknown>>;
  markdown: string;
  approval_status: 'pending' | 'approved' | 'rejected';
  approved_by: string;
  approved_note: string;
  approved_at: number | null;
  created_at: number;
  updated_at: number;
}

// ── 全平台（视频号 / 抖音 / 快手 / 小红书 / B站）AI 原生全流程自动发行管线协议 ───────────

export type PublisherPlatform = 'wx_channels' | 'douyin' | 'kuaishou' | 'xiaohongshu' | 'bilibili';

export type PublisherMediaType = 'video' | 'images';

export const PUBLISHER_PLATFORM_ORDER: PublisherPlatform[] = [
  'wx_channels',
  'douyin',
  'kuaishou',
  'xiaohongshu',
  'bilibili',
];

export const PUBLISHER_PLATFORM_META: Record<
  PublisherPlatform,
  {
    label: string;
    shortLabel: string;
    color: string;
    tagColor: string;
    defaultAccountKey: string;
    scanAppName: string;
    creatorHomeUrl: string;
    supportsImages: boolean;
    supportsMiniGameMount: boolean;
  }
> = {
  wx_channels: {
    label: '微信视频号',
    shortLabel: '视频号',
    color: '#07C160',
    tagColor: 'green',
    defaultAccountKey: 'luckygua_official',
    scanAppName: '微信',
    creatorHomeUrl: 'https://channels.weixin.qq.com/platform/post/list',
    supportsImages: false,
    supportsMiniGameMount: true,
  },
  douyin: {
    label: '抖音创作者',
    shortLabel: '抖音',
    color: '#111827',
    tagColor: 'purple',
    defaultAccountKey: 'luckygua_douyin',
    scanAppName: '抖音 App',
    creatorHomeUrl: 'https://creator.douyin.com/creator-micro/content/manage',
    supportsImages: false,
    supportsMiniGameMount: false,
  },
  kuaishou: {
    label: '快手创作者',
    shortLabel: '快手',
    color: '#FF4906',
    tagColor: 'volcano',
    defaultAccountKey: 'luckygua_kuaishou',
    scanAppName: '快手 App',
    creatorHomeUrl: 'https://cp.kuaishou.com/article/manage/video',
    supportsImages: false,
    supportsMiniGameMount: false,
  },
  xiaohongshu: {
    label: '小红书创作号',
    shortLabel: '小红书',
    color: '#FF2442',
    tagColor: 'magenta',
    defaultAccountKey: 'luckygua_xhs',
    scanAppName: '小红书 App',
    creatorHomeUrl: 'https://creator.xiaohongshu.com/new/note-manager',
    supportsImages: true,
    supportsMiniGameMount: false,
  },
  bilibili: {
    label: 'B 站 UP 主',
    shortLabel: 'B 站',
    color: '#00A1D6',
    tagColor: 'blue',
    defaultAccountKey: 'luckygua_bilibili',
    scanAppName: '哔哩哔哩 App',
    creatorHomeUrl: 'https://member.bilibili.com/platform/upload-manager/article',
    supportsImages: false,
    supportsMiniGameMount: false,
  },
};

export type WxChannelsJobAction = 'bind_login' | 'sync_account' | 'publish_video';

export type WxChannelsPublishMode = 'draft' | 'publish_now' | 'schedule';

export type WxChannelsJobStatus =
  | 'pending_review'
  | 'queued'
  | 'running'
  | 'awaiting_scan'
  | 'succeeded'
  | 'failed'
  | 'rejected'
  | 'cancelled';

export interface WxChannelsPostSummary {
  feed_id: string;
  title: string;
  description: string;
  create_time: number;
  status_label: string;
  play_count: number;
  like_count: number;
  comment_count: number;
  forward_count: number;
  fav_count: number;
  cover_url?: string;
  /** 持久化作品台账稳定主键（跨翻页、跨微信加密 export/ token 轮换不变） */
  post_key?: string;
  /** 持久化绑定的内部发布任务 ID（wx_channels_publish_jobs.id） */
  linked_job_id?: number | null;
  /** 持久化绑定的游戏 key */
  linked_game_key?: string;
  /** 持久化绑定的母片 creative_id */
  linked_creative_id?: string;
  /** 首次在平台观测到的时间戳 */
  first_seen_at?: number;
  /** 最近一次在平台观测到的时间戳 */
  last_seen_at?: number;
  /** 连续全量翻页扫描均未观测到的次数（>=2 才判定疑似平台下架/删除） */
  missed_full_sync_count?: number;
}

export interface WxChannelsJobCachedMetrics {
  feed_id: string;
  post_key: string;
  status_label: string;
  play_count: number;
  like_count: number;
  comment_count: number;
  forward_count: number;
  fav_count: number;
  synced_at: number;
}

import type { ChannelSessionHealth } from './channel-session-health';

export interface WxChannelsAccountRecord {
  platform: PublisherPlatform;
  account_key: string;
  nickname: string;
  finder_username: string;
  avatar_url: string;
  fans_count: number;
  feeds_count: number;
  session_alive: boolean;
  runner_id: string;
  cookie_ttl_summary: string;
  recent_posts: WxChannelsPostSummary[];
  last_synced_at: number;
  last_alive_at: number | null;
  last_login_at?: number | null;
  next_scheduled_job_at?: string;
  queued_jobs_count?: number;
  session_health?: ChannelSessionHealth;
  last_error: string;
  updated_at: number;
}

export interface WxChannelsPublishJobRecord {
  id: number;
  platform: PublisherPlatform;
  media_type: PublisherMediaType;
  image_urls: string[];
  game_key: string;
  account_key: string;
  creative_id: string;
  action: WxChannelsJobAction;
  publish_mode: WxChannelsPublishMode;
  scheduled_at: string;
  video_url: string;
  cover_url: string;
  short_title: string;
  description: string;
  tags: string[];
  gift_code: string;
  pinned_comment: string;
  mount_minigame_name: string;
  mount_minigame_appid: string;
  require_minigame_mount: boolean;
  declare_original: boolean;
  status: WxChannelsJobStatus;
  runner_id: string;
  step_text: string;
  scan_hint: string;
  qr_image_data_url: string;
  result_screenshot_data_url: string;
  published_feed_id: string;
  /** 持久化绑定的作品台账稳定主键（social_published_posts.post_key） */
  verified_post_key?: string;
  /** 最近一次经平台作品库实证确认存在的时间戳（防翻页/短暂同步失败误报未发） */
  last_verified_on_platform_at?: number | null;
  /** 持久化的最新真实表现快照（即使作品翻到第 2/3 页也能稳定保留播放与互动数据） */
  cached_metrics?: WxChannelsJobCachedMetrics | null;
  mount_status: string;
  error_message: string;
  reviewed_by: string;
  review_note: string;
  reviewed_at: number | null;
  created_at: number;
  updated_at: number;
  finished_at: number | null;
}

export interface WxChannelsOverviewResponse {
  ok: true;
  runner_online: boolean;
  online_runners: Array<{
    runner_id: string;
    hostname: string;
    platforms: string[];
    busy_job_id: number | null;
    last_heartbeat_at: number;
  }>;
  accounts: WxChannelsAccountRecord[];
  jobs: WxChannelsPublishJobRecord[];
}

// ── 微信小游戏 CPS 合作（服务商 / 短视频 / 公众号）跨游表现协议 ───────────────────

export type WxCpsSceneType = 'all' | 'fuwu' | 'shortvideo' | 'public_account';

export interface WxCpsSceneConfig {
  open: boolean;
  reg_pct: number;
  backflow_pct: number;
  last_update_time: number;
  effective_from: string;
}

export interface WxCpsGameScenesStatus {
  fuwu: WxCpsSceneConfig;
  shortvideo: WxCpsSceneConfig;
  public_account: WxCpsSceneConfig;
}

export interface WxCpsDailyMetricRecord {
  game_key: string;
  date_key: string;
  scene: WxCpsSceneType;
  active_users: number;
  reg_active_users: number;
  reg_new_users: number;
  backflow_active_users: number;
  backflow_new_users: number;
  iap_revenue_cny: number;
  ad_revenue_cny: number;
  ad_impressions: number;
  ad_ecpm_cny: number;
  total_revenue_cny: number;
  ltv1_cny: number;
  ltv7_cny: number;
  video_authors: number;
  video_count: number;
  video_plays: number;
  video_likes: number;
  video_shares: number;
  video_completes: number;
  component_exposures: number;
  component_clicks: number;
  half_layer_exposures: number;
  half_layer_clicks: number;
  article_reads: number;
  article_clicks: number;
}

export interface WxCpsPartnerRecord {
  game_key: string;
  scene: 'fuwu' | 'shortvideo' | 'public_account';
  partner_id: string;
  partner_name: string;
  first_seen_date: string;
  last_seen_date: string;
  active_days: number;
  video_count: number;
  video_plays: number;
  component_clicks: number;
  reg_new_users: number;
  ad_revenue_cny: number;
  iap_revenue_cny: number;
  total_revenue_cny: number;
}

export interface WxCpsGameSummaryRow {
  game_key: string;
  display_name: string;
  app_id: string;
  scenes: WxCpsGameScenesStatus;
  last_synced_at: number;
  sync_status: string;
  reg_new_users: number;
  reg_active_users: number;
  backflow_new_users: number;
  iap_revenue_cny: number;
  ad_revenue_cny: number;
  total_revenue_cny: number;
  ad_impressions: number;
  avg_ecpm_cny: number;
  rev_per_new_user_cny: number;
  sv_video_authors: number;
  sv_video_count: number;
  sv_video_plays: number;
  sv_component_clicks: number;
  sv_half_layer_clicks: number;
  sv_reg_new_users: number;
  fuwu_reg_new_users: number;
  fuwu_revenue_cny: number;
  oa_reads: number;
  oa_clicks: number;
  oa_reg_new_users: number;
  partner_count: number;
  top_partners: string[];
  dominant_scene: WxCpsSceneType | 'none';
}

export interface WxCpsInsightItem {
  level: 'success' | 'warning' | 'info';
  title: string;
  detail: string;
  action: string;
}

export interface WxCpsOverviewResponse {
  ok: true;
  game_key: string;
  from_date: string;
  to_date: string;
  last_synced_at: number;
  current_game: WxCpsGameSummaryRow | null;
  daily_series: WxCpsDailyMetricRecord[];
  partners: WxCpsPartnerRecord[];
  studio_partners: Array<WxCpsPartnerRecord & { display_name: string }>;
  studio_games: WxCpsGameSummaryRow[];
  studio_totals: {
    synced_games: number;
    enabled_games: number;
    active_games: number;
    total_reg_new: number;
    total_reg_active: number;
    total_backflow_new: number;
    total_ad_rev: number;
    total_iap_rev: number;
    total_rev: number;
    total_ad_impressions: number;
    avg_ecpm_cny: number;
    total_sv_plays: number;
    total_sv_clicks: number;
    total_sv_reg_new: number;
    total_fuwu_reg_new: number;
    total_oa_reads: number;
    total_partners: number;
  };
  insights: WxCpsInsightItem[];
}

// ── 全公司 15 游发行大盘总览（老板视角默认首页，GET /api/publishing/portfolio）───

export type PortfolioExposureVerdict = 'scale_now' | 'fix_monetization' | 'cold_start' | 'watch';

export interface PublishingPortfolioGameRow {
  game_key: string;
  display_name: string;
  galaxy: StudioGalaxyId;
  galaxy_label: string;
  wechat_app_id: string;
  new_users: number;
  prev_new_users: number;
  new_users_delta_pct: number | null;
  avg_daily_new: number;
  active_users: number;
  d1_cohort_users: number;
  d1_retained_users: number;
  d1_retention_rate: number | null;
  ad_show_cnt: number;
  share_cnt: number;
  wechat_revenue_cny: number;
  douyin_revenue_cny: number;
  real_revenue_cny: number;
  estimated_revenue_cny: number;
  total_revenue_cny: number;
  revenue_source: 'real' | 'estimated' | 'none';
  /** 每 100 名新客赚多少钱（大白话盈利效率：窗口总收入 ÷ 窗口新增 × 100，样本 < 5 记 null） */
  rev_per_100_new_cny: number | null;
  /** 纯新客群组估算每 100 名新客广告变现（辅助验证新客变现力） */
  cohort_est_per_100_new_cny: number | null;
  total_cost_cny: number;
  cps_enabled: boolean;
  cps_pending_tomorrow: boolean;
  cps_effective_from: string;
  cps_new_users: number;
  cps_revenue_cny: number;
  cps_sv_plays: number;
  dominant_channel_group: ChannelGroup;
  dominant_channel_label: string;
  dominant_channel_share: number | null;
  pending_video_reviews: number;
  active_outbound_matrix_rules: number;
  active_inbound_matrix_rules: number;
  exposure_verdict: PortfolioExposureVerdict;
  verdict_label: string;
  verdict_reason: string;
}

export interface PublishingPortfolioDailyPoint {
  date_key: string;
  new_users: number;
  active_users: number;
  wechat_revenue_cny: number;
  douyin_revenue_cny: number;
  real_revenue_cny: number;
  total_cost_cny: number;
}

export interface PublishingPortfolioChannelRow {
  channel_group: ChannelGroup;
  label: string;
  short_label: string;
  color: string;
  new_users: number;
  share_pct: number;
  cost_cny: number;
}

export interface PublishingPortfolioActionItem {
  level: 'success' | 'warning' | 'info';
  tag: string;
  title: string;
  detail: string;
  target_game_key?: string;
  target_tab?: string;
}

export interface PublishingGranularSourceRow {
  source_key: GranularTrafficSourceKey;
  label: string;
  short_label: string;
  color: string;
  description: string;
  highlight?: boolean;
  new_users: number;
  share_pct: number;
  top_games: Array<{ game_key: string; display_name: string; users: number }>;
}

export interface PublishingHourlyPulsePoint {
  hour_key: string; // YYYY-MM-DDTHH (Asia/Shanghai)
  label: string; // MM-DD HH:00
  new_users: number;
  wx_search_users: number;
  creator_or_code_users: number;
  cps_matrix_users: number;
}

export interface PublishingGamePulse48hRow {
  game_key: string;
  display_name: string;
  today_new: number;
  yesterday_new: number;
  today_active: number;
  yesterday_active: number;
  today_wx_search: number;
  yesterday_wx_search: number;
  code_or_creator_48h: number;
  cps_48h: number;
  matrix_48h: number;
  missing_scene_48h: number;
  top_source_label: string;
  est_rev_today_cny: number;
  real_rev_yesterday_cny: number;
}

export interface PublishingRecentPostRow {
  platform: PublisherPlatform;
  account_nickname: string;
  feed_id: string;
  title: string;
  create_time: number;
  status_label: string;
  play_count: number;
  like_count: number;
  comment_count: number;
  inferred_game_key: string;
  inferred_game_name: string;
  game_wx_search_48h: number;
  game_new_48h: number;
}

export interface PublishingRealtimePulse {
  last_event_ts: number | null;
  last_attr_ts: number | null;
  today_date: string;
  yesterday_date: string;
  current_hour_cst: number;
  today_new_users: number;
  yesterday_same_hour_new_users: number;
  yesterday_full_new_users: number;
  today_active_users: number;
  yesterday_active_users: number;
  today_wx_search_users: number;
  yesterday_wx_search_users: number;
  today_creator_or_code_users: number;
  yesterday_creator_or_code_users: number;
  today_estimated_rev_cny: number;
  yesterday_real_rev_cny: number;
  missing_scene_users_48h: number;
  total_users_48h: number;
  scene_coverage_48h: number | null;
  hourly_series: PublishingHourlyPulsePoint[];
  game_pulse_48h: PublishingGamePulse48hRow[];
  recent_posts_48h: PublishingRecentPostRow[];
}

export interface PublishingPortfolioResponse {
  ok: true;
  from_date: string;
  to_date: string;
  window_days: number;
  generated_at: number;
  summary: {
    total_games: number;
    active_games: number;
    total_new_users: number;
    prev_total_new_users: number;
    new_users_delta_pct: number | null;
    avg_daily_new: number;
    total_active_users: number;
    weighted_d1_retention: number | null;
    total_share_cnt: number;
    wechat_revenue_cny: number;
    douyin_revenue_cny: number;
    real_revenue_cny: number;
    estimated_revenue_cny: number;
    total_revenue_cny: number;
    avg_rev_per_100_new_cny: number | null;
    total_cost_cny: number;
    paid_ad_spend_cny: number;
    ledger_cost_cny: number;
    blended_roas: number | null;
    blended_roas_with_incentive: number | null;
    cps_enabled_games: number;
    cps_active_games: number;
    cps_new_users: number;
    cps_revenue_cny: number;
    cps_sv_plays: number;
    official_account_alive: boolean;
    official_fans_count: number;
    official_feeds_count: number;
    official_video_plays: number;
    pending_video_reviews: number;
    active_matrix_rules: number;
    scale_now_count: number;
    fix_monetization_count: number;
    cold_start_count: number;
  };
  headline: {
    type: 'success' | 'info' | 'warning';
    title: string;
    detail: string;
  };
  executive_actions: PublishingPortfolioActionItem[];
  daily_series: PublishingPortfolioDailyPoint[];
  channel_breakdown: PublishingPortfolioChannelRow[];
  granular_sources: PublishingGranularSourceRow[];
  realtime_pulse: PublishingRealtimePulse;
  games: PublishingPortfolioGameRow[];
}

// ── M3.2 双平台 CPS + 主动达人/MCN 建联作战台（全真数据 · 零假模板）──────────────────

export type CreatorOutreachStatus =
  | 'queued'
  | 'contacted'
  | 'replied'
  | 'kit_sent'
  | 'published'
  | 'declined';

export type CreatorEntityType = 'creator' | 'mcn';
export type CreatorDmJobStatus = '' | 'queued' | 'sending' | 'sent' | 'failed';
export type CreatorAiIntent = '' | 'high_intent' | 'asking_fee' | 'declined' | 'auto_reply' | 'neutral';
export type CreatorMessageDirection = 'outbound' | 'inbound';
export type CreatorMessageSendStatus = 'queued' | 'sending' | 'sent' | 'failed';

export interface CreatorOutreachMessage {
  id: number;
  creator_id: number;
  platform: PublisherPlatform;
  platform_uid: string;
  external_msg_id: string;
  direction: CreatorMessageDirection;
  sender_name: string;
  content: string;
  sent_at: number;
  send_status: CreatorMessageSendStatus;
  send_error: string;
  created_at: number;
}

export interface CreatorOutreachRecord {
  id: number;
  entity_type: CreatorEntityType;
  creator_name: string;
  platform: PublisherPlatform;
  vertical: string;
  follower_tier: string;
  follower_count: number;
  recent_play_count: number;
  profile_url: string;
  platform_uid: string;
  sample_video_url: string;
  contact_handle: string;
  contact_wechat: string;
  contact_email: string;
  contact_phone: string;
  bio_excerpt: string;
  source: string;
  can_direct_dm: boolean;
  dm_job_status: CreatorDmJobStatus;
  dm_last_error: string;
  dm_sent_at: number | null;
  unread_count: number;
  last_message_preview: string;
  last_message_direction: '' | CreatorMessageDirection;
  last_message_at: number | null;
  ai_intent: CreatorAiIntent;
  ai_intent_reason: string;
  ai_draft_reply: string;
  ai_analyzed_at: number | null;
  target_game_key: string;
  target_display_name: string;
  kit_url: string;
  dm_template: string;
  status: CreatorOutreachStatus;
  published_url: string;
  notes: string;
  /** 关联母库素材 creative_id 列表（推给达人参考/领料/二创的母片） */
  linked_creative_ids?: string[];
  last_contacted_at: number | null;
  created_at: number;
  updated_at: number;
}

export interface DouyinCpsReadinessRow {
  game_key: string;
  display_name: string;
  douyin_app_id: string;
  publisher_configured: boolean;
  rev_7d_cny: number;
  rev_30d_cny: number;
  active_users_7d: number;
  status: 'live_monetizing' | 'configured_ready' | 'pending_bind';
  next_action: string;
}

export interface CreatorPartnerContact {
  studio_name: string;
  contact_name: string;
  wechat_id: string;
  contact_phone: string;
  contact_email: string;
  response_sla: string;
  commission_headline: string;
  cooperate_note: string;
  updated_at: number;
}

export interface LiveCommissionGapRow {
  game_key: string;
  display_name: string;
  wechat_app_id: string;
  rev_per_100_new_cny: number | null;
  live_shortvideo_open: boolean;
  live_shortvideo_pct: number;
  live_fuwu_pct: number;
  target_shortvideo_pct: number;
  target_label: string;
  needs_raise: boolean;
  sv_authors_30d: number;
  kit_url: string;
  task_title: string;
}

export interface CreatorDmDailyQuota {
  sent: number;
  queued: number;
  cap: number;
  remaining: number;
  pending_uncontacted?: number;
  cooldown_until?: number;
  cooldown_reason?: string;
}

export interface CreatorBatchBlastPreviewItem {
  id: number;
  creator_name: string;
  platform: PublisherPlatform;
  follower_count: number;
  target_game_key: string;
  target_display_name: string;
  message: string;
}

export interface CreatorBatchBlastResponse {
  ok: true;
  dry_run: boolean;
  queued: number;
  skipped_cap: number;
  skipped_ineligible: number;
  estimated_today?: number;
  estimated_overflow_next_days?: number;
  preview: CreatorBatchBlastPreviewItem[];
  dm_quota_today: Partial<Record<PublisherPlatform, CreatorDmDailyQuota>>;
}

export interface CreatorOutreachOverviewResponse {
  ok: true;
  total_creators: number;
  real_creators_count?: number;
  template_slots_count?: number;
  mcn_count?: number;
  direct_contact_count?: number;
  dm_ready_count?: number;
  dm_queued_count?: number;
  dm_sent_count?: number;
  dm_pending_uncontacted_count?: number;
  total_unread_messages?: number;
  replied_threads_count?: number;
  platform_counts?: Partial<Record<PublisherPlatform, { total: number; unread: number; dm_ready: number; direct: number }>>;
  dm_quota_today?: Partial<Record<PublisherPlatform, CreatorDmDailyQuota>>;
  summary_by_status: Record<CreatorOutreachStatus, number>;
  creators: CreatorOutreachRecord[];
  partner_contact?: CreatorPartnerContact;
  commission_radar?: LiveCommissionGapRow[];
  dual_platform_cps: {
    wechat_enabled_games: number;
    wechat_active_games: number;
    wechat_rev_7d_cny: number;
    douyin_total_apps: number;
    douyin_configured_games: number;
    douyin_rev_7d_cny: number;
    douyin_rev_30d_cny: number;
    douyin_games: DouyinCpsReadinessRow[];
  };
}

export interface CreatorMessagesResponse {
  ok: true;
  creator: CreatorOutreachRecord;
  messages: CreatorOutreachMessage[];
}

// ── M3.3 全工作室 15 游官方生态与 ASO 体检中心 ────────────────────────────────────

export type EcosystemAuditCheckStatus = 'pass' | 'partial' | 'missing';

export interface EcosystemAuditDimension {
  key: 'cps_ready' | 'matrix_ready' | 'creator_kit_ready' | 'content_ready' | 'community_ready' | 'monetization_180d';
  label: string;
  score: number;
  max_score: number;
  status: EcosystemAuditCheckStatus;
  detail: string;
}

export interface EcosystemAuditGameRow {
  game_key: string;
  display_name: string;
  galaxy: StudioGalaxyId;
  galaxy_label: string;
  wechat_app_id: string;
  douyin_app_id: string;
  taptap_app_id: number | null;
  score: number;
  grade: 'S' | 'A' | 'B' | 'C';
  wau_7d: number;
  new_users_7d: number;
  real_rev_7d_cny: number;
  checks: EcosystemAuditDimension[];
  top_gap: string;
  action_label: string;
  target_tab: string;
}

export interface StudioEcosystemAuditResponse {
  ok: true;
  generated_at: number;
  avg_score: number;
  grade_counts: Record<'S' | 'A' | 'B' | 'C', number>;
  ready_count: number;
  total_games: number;
  games: EcosystemAuditGameRow[];
}

// ── M4.1 + M4.2 每日 09:00 无人值守 AI 发行晨报 + 48h 基因进化 + oCPX 草稿测算 ──────

export interface CreativeGeneEvolutionAction {
  game_key: string;
  display_name: string;
  creative_id: string;
  title: string;
  prev_status: CreativeStatus;
  next_status: CreativeStatus;
  reason: string;
  new_users_7d: number;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
  applied: boolean;
}

export interface OcpxPaybackDraft {
  game_key: string;
  display_name: string;
  ready_for_live: boolean;
  passed_gate_count: number;
  total_gate_count: number;
  blocking_reasons: string[];
  checks: OcpxGateCheckItem[];
  sample_new_users_7d: number;
  d1_retention_rate: number | null;
  avg_ad_per_user_7d: number | null;
  est_ecpm_cny: number;
  est_d1_ltv_cny: number | null;
  est_d7_ltv_cash_cny: number | null;
  est_d7_ltv_with_incentive_cny: number | null;
  daily_test_budget_cny: number;
  recommended_test_days: number;
  breakeven_cpi_cash_cny: number | null;
  breakeven_cpi_incentive_cny: number | null;
  stop_loss_48h_rule: string;
  draft_mode: 'draft_only';
  verdict: 'ready_draft_only' | 'blocked_by_gates';
}

export interface StudioAutopilotBriefResponse {
  ok: true;
  date_key: string;
  generated_at: number;
  trigger: 'cron' | 'manual' | 'cached';
  cron_expression: string;
  webhook_configured: boolean;
  webhook_sent: boolean;
  webhook_error: string;
  card: PublishingDecisionCardRecord | null;
  gene_evolution: {
    evaluated: number;
    promoted_winning: number;
    flagged_fatiguing: number;
    actions: CreativeGeneEvolutionAction[];
  };
  ocpx_drafts: OcpxPaybackDraft[];
  cannibalization_alerts: MatrixCannibalizationAlertRow[];
  recent_cards: PublishingDecisionCardRecord[];
}
