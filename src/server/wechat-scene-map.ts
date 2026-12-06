export type ChannelGroup =
  | 'paid_ua'
  | 'official_pool'
  | 'creator_content'
  | 'cps_partner'
  | 'studio_matrix'
  | 'social_viral'
  | 'organic_other';

export const CHANNEL_GROUP_LABELS: Record<ChannelGroup, string> = {
  paid_ua: '付费买量',
  official_pool: '平台官方池与搜一搜',
  creator_content: '视频号/达人/内容种草',
  cps_partner: 'CPS联运与生态换量',
  studio_matrix: '工作室跨游矩阵互推',
  social_viral: '社交分享与裂变',
  organic_other: '其他自然流量与复访',
};

export const VALID_CHANNEL_GROUPS = new Set<ChannelGroup>([
  'paid_ua',
  'official_pool',
  'creator_content',
  'cps_partner',
  'studio_matrix',
  'social_viral',
  'organic_other',
]);

export interface WeChatSceneInfo {
  channelGroup: ChannelGroup;
  channel: string;
  label: string;
}

export const WECHAT_SCENE_MAP: Record<string, WeChatSceneInfo> = {
  '1001': { channelGroup: 'organic_other', channel: 'wx_discover_recent', label: '发现栏小程序主入口' },
  '1005': { channelGroup: 'official_pool', channel: 'wx_search', label: '微信顶部搜索结果' },
  '1006': { channelGroup: 'official_pool', channel: 'wx_search', label: '发现栏小程序搜索' },
  '1007': { channelGroup: 'social_viral', channel: 'wx_share_single', label: '单人聊天分享卡片' },
  '1008': { channelGroup: 'social_viral', channel: 'wx_share_group', label: '群聊分享卡片' },
  '1011': { channelGroup: 'organic_other', channel: 'wx_qrcode', label: '扫描二维码' },
  '1012': { channelGroup: 'organic_other', channel: 'wx_qrcode', label: '长按图片识别二维码' },
  '1013': { channelGroup: 'organic_other', channel: 'wx_qrcode', label: '相册选取二维码' },
  '1023': { channelGroup: 'organic_other', channel: 'wx_desktop_revisit', label: '安卓桌面图标复访' },
  '1027': { channelGroup: 'official_pool', channel: 'wx_search_recent', label: '顶部搜索使用过的小程序' },
  '1035': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '公众号自定义菜单' },
  '1037': { channelGroup: 'cps_partner', channel: 'wx_miniprogram_jump', label: '其他小程序/小游戏跳转' },
  '1038': { channelGroup: 'cps_partner', channel: 'wx_miniprogram_jump', label: '从其他小程序返回' },
  '1042': { channelGroup: 'official_pool', channel: 'wx_search', label: '搜一搜搜索结果' },
  '1044': { channelGroup: 'social_viral', channel: 'wx_share_group', label: '带shareTicket群分享卡片' },
  '1045': { channelGroup: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告' },
  '1046': { channelGroup: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告详情页' },
  '1047': { channelGroup: 'organic_other', channel: 'wx_wxacode', label: '扫描小程序码' },
  '1048': { channelGroup: 'organic_other', channel: 'wx_wxacode', label: '长按识别小程序码' },
  '1049': { channelGroup: 'organic_other', channel: 'wx_wxacode', label: '相册识别小程序码' },
  '1053': { channelGroup: 'official_pool', channel: 'wx_search', label: '搜一搜结果页' },
  '1058': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '公众号文章' },
  '1069': { channelGroup: 'cps_partner', channel: 'wx_app_jump', label: '外部App跳转' },
  '1074': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '公众号会话下发' },
  '1079': { channelGroup: 'official_pool', channel: 'wx_game_center', label: '微信游戏中心' },
  '1082': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '公众号模板消息' },
  '1084': { channelGroup: 'paid_ua', channel: 'wx_moments_ad', label: '朋友圈广告原生页' },
  '1089': { channelGroup: 'organic_other', channel: 'wx_revisit_bar', label: '下拉最近使用' },
  '1095': { channelGroup: 'paid_ua', channel: 'wx_ad_component', label: '小程序广告组件' },
  '1103': { channelGroup: 'organic_other', channel: 'wx_revisit_bar', label: '发现栏我的小程序' },
  '1104': { channelGroup: 'organic_other', channel: 'wx_revisit_bar', label: '下拉我的小程序' },
  '1117': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '小游戏推荐流' },
  '1131': { channelGroup: 'organic_other', channel: 'wx_revisit_float', label: '浮窗打开' },
  '1154': { channelGroup: 'social_viral', channel: 'wx_moments_share', label: '朋友圈单页模式' },
  '1155': { channelGroup: 'social_viral', channel: 'wx_moments_share', label: '朋友圈单页打开小游戏' },
  '1157': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '服务号跳转' },
  '1158': { channelGroup: 'creator_content', channel: 'wx_official_account', label: '公众号/群工具消息' },
  '1168': { channelGroup: 'cps_partner', channel: 'wx_app_jump', label: '外部移动应用直达' },
  '1175': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号主页' },
  '1176': { channelGroup: 'creator_content', channel: 'wx_channels_live', label: '视频号直播间挂载' },
  '1177': { channelGroup: 'creator_content', channel: 'wx_channels_live', label: '视频号直播游戏组件' },
  '1184': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号短视频挂载' },
  '1187': { channelGroup: 'official_pool', channel: 'wx_game_circle', label: '微信游戏圈/发现游戏' },
  '1193': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '小游戏推广池/发现页' },
  '1194': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号短视频扩展链接' },
  '1195': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号主页扩展链接' },
  '1200': { channelGroup: 'creator_content', channel: 'wx_channels_live', label: '视频号直播间游戏挂载' },
  '1201': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号活动推广挂载' },
  '1216': { channelGroup: 'creator_content', channel: 'wx_channels_video', label: '视频号推广组件' },
  '1228': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '微信小游戏推广池入口' },
  '1230': { channelGroup: 'official_pool', channel: 'wx_game_circle', label: '微信游戏圈内容直达' },
  '1231': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '微信游戏推荐卡片' },
  '1256': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '小游戏PC端/发现推荐' },
  '1257': { channelGroup: 'official_pool', channel: 'wx_game_pool', label: '小游戏官方任务/活动池' },
};

export function resolveWeChatScene(scene?: string | null): WeChatSceneInfo | null {
  const key = String(scene || '').trim();
  if (!key) return null;
  return WECHAT_SCENE_MAP[key] || null;
}

export function normalizeChannelGroup(val?: string | null): ChannelGroup | null {
  const v = String(val || '').trim().toLowerCase() as ChannelGroup;
  return VALID_CHANNEL_GROUPS.has(v) ? v : null;
}

export function classifyChannelGroup(input: {
  provider?: string;
  channel?: string;
  launchScene?: string;
  rawChannelGroup?: string;
  attributionType?: string;
}): ChannelGroup {
  const explicit = normalizeChannelGroup(input.rawChannelGroup);
  if (explicit) return explicit;

  const prov = String(input.provider || '').trim().toLowerCase();
  const ch = String(input.channel || '').trim().toLowerCase();
  const combined = `${prov} ${ch}`;

  if (prov === 'studio_matrix' || combined.includes('studio_matrix')) return 'studio_matrix';
  if (prov === 'tencent_ads' || prov === 'oceanengine' || prov === 'gdt' || combined.includes('moments_ad') || combined.includes('ad_component')) {
    return 'paid_ua';
  }
  if (prov === 'cps' || prov === 'referrer_app' || combined.includes('cps') || combined.includes('alliance') || combined.includes('miniprogram_jump') || combined.includes('app_jump')) {
    return 'cps_partner';
  }
  if (prov === 'share' || input.attributionType === 'share' || combined.includes('wx_share') || combined.includes('moments_share')) {
    return 'social_viral';
  }
  if (
    combined.includes('wx_channels') ||
    combined.includes('xiaohongshu') ||
    combined.includes('xhs') ||
    combined.includes('bilibili') ||
    combined.includes('bili') ||
    combined.includes('douyin_creator') ||
    combined.includes('kol') ||
    combined.includes('creator') ||
    combined.includes('official_account') ||
    combined.includes('wx_oa')
  ) {
    return 'creator_content';
  }
  if (
    combined.includes('wx_search') ||
    combined.includes('wx_game_pool') ||
    combined.includes('wx_game_circle') ||
    combined.includes('wx_game_center') ||
    combined.includes('taptap')
  ) {
    return 'official_pool';
  }

  // Fallback to launch_scene or scene_XXXX channel suffix
  const sceneCode = String(input.launchScene || '').trim() || (ch.startsWith('scene_') ? ch.slice(6) : '');
  const mapped = resolveWeChatScene(sceneCode);
  if (mapped) return mapped.channelGroup;

  return 'organic_other';
}
