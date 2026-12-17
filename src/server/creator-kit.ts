/**
 * 幸运呱科技 · 官方小游戏达人自助领料站（公开免登录，零内网 BI 数据泄露）
 *
 * 设计铁律：
 * 1. 本模块所有公开输出严格只包含「对外可公开的达人合作信息」：
 *    游戏卖点、微信搜一搜名、AppID、对外分佣政策、无水印 30fps 实机素材下载链、防查重脚本、玩家福利口令、挂载合规说明；
 * 2. 严禁出现任何内网经营数据（营收、DAU、新增数、eCPM、ROAS、买量成本、服务商流水等）；
 * 3. 页面零外部 JS/CDN 依赖，确保微信/抖音手机内置浏览器秒开（<150ms）且一键复制可用。
 */

import { getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import { CREATIVE_ASSET_ROLE_META } from '../shared/creative-hub';
import type { CreatorPartnerContact, PromoCreativeRecord, WxCpsGameScenesStatus } from '../shared/publishing';
import { renderSingleGameCreatorKitHtml, renderStudioCreatorKitIndexHtml } from './creator-kit-render';

export interface CreatorKitVideoAsset {
  id: string;
  label: string;
  badge: string;
  resolution: string;
  duration_hint: string;
  watermark_free: boolean;
  usage_tip: string;
  url: string;
}

export interface CreatorKitImageAsset {
  id: string;
  label: string;
  aspect: string;
  url: string;
}

export interface CreatorKitScriptItem {
  id: string;
  persona_key: string;
  persona_label: string;
  title: string;
  hook_0_3s: string;
  body_4_12s: string;
  cta_13_18s: string;
  recommended_code: string;
  tags: string[];
}

export interface CreatorKitGiftCode {
  code: string;
  channel_hint: string;
  reward_desc: string;
  redeem_path: string;
}

export interface CreatorKitCommissionPolicy {
  settlement_mode: string;
  recommended_shortvideo_pct: string;
  recommended_fuwu_pct: string;
  live_fuwu_open: boolean | null;
  live_fuwu_reg_pct: number | null;
  live_shortvideo_open: boolean | null;
  live_shortvideo_reg_pct: number | null;
  live_shortvideo_backflow_pct?: number | null;
  live_public_account_open: boolean | null;
  live_public_account_reg_pct: number | null;
  incentive_note: string;
}

export interface PublicCreatorKitPayload {
  game_key: string;
  display_name: string;
  wechat_app_id: string;
  wechat_search_name: string;
  tier_badge: string;
  genre_tag: string;
  one_liner: string;
  selling_points: string[];
  target_audience: string;
  commission: CreatorKitCommissionPolicy;
  videos: CreatorKitVideoAsset[];
  images: CreatorKitImageAsset[];
  gift_codes: CreatorKitGiftCode[];
  scripts: CreatorKitScriptItem[];
  compliance_rules: string[];
  mp_task_template: {
    task_title: string;
    recommended_commission: string;
    creator_brief: string;
  };
  icon_path: string;
}

export interface PublicCreatorKitIndexItem {
  game_key: string;
  display_name: string;
  genre_tag: string;
  tier_badge: string;
  recommended_shortvideo_pct: string;
  video_count: number;
  image_count?: number;
  script_count: number;
  icon_path: string;
  cover_image_url?: string;
  one_liner?: string;
}

interface CreatorKitSeedEntry {
  game_key: string;
  tier_badge: string;
  genre_tag: string;
  one_liner: string;
  selling_points: string[];
  target_audience: string;
  recommended_shortvideo_pct: string;
  recommended_fuwu_pct: string;
  incentive_note: string;
  videos: CreatorKitVideoAsset[];
  images: CreatorKitImageAsset[];
  gift_codes: CreatorKitGiftCode[];
  scripts: CreatorKitScriptItem[];
  mp_task_title: string;
}

const CDN_BASE = 'https://726f-rosa-env-d7grf78r5dbd37323-1414200063.tcb.qcloud.la';

const DEFAULT_COMPLIANCE_RULES = [
  '视频时长建议 10 秒以上，发布时在微信视频号或抖音挂载对应官方小游戏组件，平台按有效活跃自动结算，无需垫资或押金。',
  '请使用未加字幕的干净实机录屏自由剪辑配音，不要直接搬运他人成片，避免触发平台重复内容限流。',
  '文案和口播请与游戏实际玩法保持一致，不要使用“领现金”“提现”等平台违规诱导词。',
  '视频发布后可在评论区置顶一条自然互动留言（附游戏名或福利口令），有助于提升观众点击和搜索转化。',
];

const CREATOR_KIT_SEEDS: CreatorKitSeedEntry[] = [
  {
    game_key: 'biehuang',
    tier_badge: '重点主推 · 新游冲榜',
    genre_tag: '国风 Q 萌水浒 · 割草塔防',
    one_liner: '微信点开即玩的 Q 萌水浒塔防：单手拖拽同名好汉二合升星，满屏大招 3 秒清场。',
    selling_points: [
      '画面节奏爽快：官军压境后，武松、花荣、扈三娘等好汉大招 3 秒清屏，前 3 秒容易留住观众',
      '上手零门槛：单手拖拽同名好汉即可合成升星，通勤和午休 2 分钟一局',
      '全手绘 Q 萌水浒角色，自带经典名著讨论度，评论区容易聊起来',
      '配备真实玩家兑换口令（WXC05 / SONGJIANG666），方便评论区互动转化',
    ],
    target_audience: '20–45 岁通勤休闲玩家、塔防割草及国风水浒受众',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '微信官方纯 CPS 自动结算，0 押金直挂；单条高播达人或 MCN 打包合作可联系商务申请额外激励。',
    videos: [
      {
        id: 'bh_pure_raw',
        label: '无字幕干净实机录屏（适合自行配音剪辑）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '16.4s · 6.7 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯游戏画面，可直接叠口播、加字幕或接实拍开场。',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/store_pure_gameplay_720x1280.mp4`,
      },
      {
        id: 'bh_ref_h1_v6',
        label: '参考成片 · 职场摸鱼反转接满星武松清场',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '17.4s · 14.0 MB',
        watermark_free: false,
        usage_tip: '适合参考“日常场景开场 + 切入战斗清屏”的节奏，请自行二次剪辑配音。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h1_v6.mp4`,
      },
      {
        id: 'bh_ref_h2_v6',
        label: '参考成片 · Q 萌水浒手办风开场接全屏暴击',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '17.1s · 13.6 MB',
        watermark_free: false,
        usage_tip: '适合手办/国风审美类账号参考画面切入方式。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h2_v6.mp4`,
      },
      {
        id: 'bh_ref_h3_v6',
        label: '参考成片 · 睡前抢手机接残血翻盘',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '17.1s · 13.2 MB',
        watermark_free: false,
        usage_tip: '生活日常口吻切入高光清屏，适合晚间档和情侣/日常号参考。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h3_v6.mp4`,
      },
      {
        id: 'bh_bili_devlog_v6',
        label: '横屏 60 秒开发实录 · 32 位好汉重绘与高光演示',
        badge: '横屏参考',
        resolution: '1920×1080',
        duration_hint: '59.5s · 19.5 MB',
        watermark_free: false,
        usage_tip: '适合 B 站、中长视频 UP 主参考游戏机制拆解和武器展示。',
        url: `${CDN_BASE}/publishing/review/biehuang/bili_devlog_v6/biehuang_bili_devlog_v6.mp4`,
      },
    ],
    images: [
      {
        id: 'bh_xhs_v6_1',
        label: '小红书 3:4 精排图 1 · 睡前盲盒塔防封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/biehuang/xhs_v6/slide_1.jpg`,
      },
      {
        id: 'bh_xhs_v6_2',
        label: '小红书 3:4 精排图 2 · 95 刮痧 vs 58K 满屏暴击',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/biehuang/xhs_v6/slide_2.jpg`,
      },
      {
        id: 'bh_xhs_v6_3',
        label: '小红书 3:4 精排图 3 · 通勤 3 分钟单手随时停',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/biehuang/xhs_v6/slide_3.jpg`,
      },
      {
        id: 'bh_xhs_v6_4',
        label: '小红书 3:4 精排图 4 · 微信搜一搜直达 + 真口令',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/biehuang/xhs_v6/slide_4.jpg`,
      },
      {
        id: 'bh_img_v01',
        label: '竖版高清封面 · 满屏暴击割草',
        aspect: '720×1280',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/v01_mowing_720x1280.jpg`,
      },
      {
        id: 'bh_img_v02',
        label: '竖版高清实机 · 单手二合升星',
        aspect: '720×1280',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/v02_merge_720x1280.jpg`,
      },
      {
        id: 'bh_img_v03',
        label: '竖版高清阵容 · Q 萌水浒群像',
        aspect: '720×1280',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/v03_heroes_720x1280.jpg`,
      },
      {
        id: 'bh_img_cover',
        label: '横版主视觉封面',
        aspect: '650×250',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/cover_650x250.jpg`,
      },
    ],
    gift_codes: [
      {
        code: 'WXC05',
        channel_hint: '微信视频号达人专属',
        reward_desc: '2 招募令 + 150 元宝 + 2000 铜钱',
        redeem_path: '进游戏 → 左上角头像 → 口令兑换',
      },
      {
        code: 'SONGJIANG666',
        channel_hint: '全平台通用欢迎码',
        reward_desc: '开荒招募令 + 元宝大礼包',
        redeem_path: '进游戏 → 左上角头像 → 口令兑换',
      },
      {
        code: 'XHS05',
        channel_hint: '小红书种草专属',
        reward_desc: '2 招募令 + 150 元宝 + 2000 铜钱',
        redeem_path: '进游戏 → 左上角头像 → 口令兑换',
      },
      {
        code: 'BILI05',
        channel_hint: 'B 站 UP 主专属',
        reward_desc: '2 招募令 + 150 元宝 + 2000 铜钱',
        redeem_path: '进游戏 → 左上角头像 → 口令兑换',
      },
    ],
    scripts: [
      {
        id: 'KOL01',
        persona_key: 'workplace',
        persona_label: '打工人摸鱼 / 职场解压',
        title: '老板画大饼，我在工位单手清屏 58K',
        hook_0_3s: '手机斜拍键盘/电脑 PPT，叹气口播：「老板刚说下周 KPI 翻倍，血压直接飙到 180…」',
        body_4_12s: '切纯实机夜战满屏暴击 + 同名好汉二合升星：「好在我挖到这个免下载摸鱼塔防，把同名水浒好汉拖一块就觉醒大招，三秒清空满屏官军太解气了！」',
        cta_13_18s: '指左下角小游戏组件 + 评论区置顶口令 WXC05（开局白领 2 招募令 + 150 元宝）。',
        recommended_code: 'WXC05',
        tags: ['打工人摸鱼', '解压小游戏', '宋江别慌张'],
      },
      {
        id: 'KOL02',
        persona_key: 'workplace',
        persona_label: '打工人摸鱼 / 职场解压',
        title: '坐三站地铁刚好打完一局，不占 1M 手机内存',
        hook_0_3s: '展示手机存储空间爆满提示：「256G 手机又红了，但通勤路上实在无聊怎么办？」',
        body_4_12s: '单手大拇指拖屏二合升星 + 2 倍速自动清场：「微信里免下载秒开的 Q 萌水浒塔防，单手就能玩，随时切微信回消息也不丢进度。」',
        cta_13_18s: '左下角即点即玩 + 置顶口令 WXC05（小红书可用 XHS05）。',
        recommended_code: 'WXC05',
        tags: ['通勤必备', '免下载小游戏', '单手游戏'],
      },
      {
        id: 'KOL03',
        persona_key: 'comedy',
        persona_label: '水浒整活 / 搞笑配音',
        title: '如果梁山 108 将进了现代大厂开周会',
        hook_0_3s: '搞笑配音/表情包定格：「高俅当总监查考勤，宋江连夜改 PPT，武松忍了 3 秒直接把会议桌掀了！」',
        body_4_12s: '切入实机武松/花荣/卢俊义大招齐射清场：「还好在这游戏里高俅敢堵门，拖出满星武松一拳教他做人！」',
        cta_13_18s: '左下角进梁山 + 评论互动「你最想让哪位好汉当同事？」+ 口令 WXC05。',
        recommended_code: 'WXC05',
        tags: ['水浒整活', '搞笑配音', '反转剧情'],
      },
      {
        id: 'KOL04',
        persona_key: 'comedy',
        persona_label: '水浒整活 / 搞笑配音',
        title: '全网最惨宋江：开局被十万官军堵门口',
        hook_0_3s: '定格城墙残血危急瞬间：「我就问这局宋江还有救吗？90% 的人第一波就顶不住了！」',
        body_4_12s: '极限二合出高星花荣穿云箭 + 轰天雷反杀 + 金鼓抽出一丈青扈三娘：「关键时刻合出满星好汉，局势瞬间两极反转！」',
        cta_13_18s: '挑战语气「不服点左下角试试你能撑到第几关」+ 口令 WXC05。',
        recommended_code: 'WXC05',
        tags: ['残血翻盘', '塔防挑战', '宋江别慌张'],
      },
      {
        id: 'KOL05',
        persona_key: 'satisfy',
        persona_label: '强迫症解压 / ASMR 割草',
        title: '治好强迫症的 15 秒：看满屏官军 3 秒归零',
        hook_0_3s: '0.0 秒直接上密密麻麻敌军 + 满屏金色暴击炸裂，放大清脆打击音效。',
        body_4_12s: '每 2 秒快切一个英雄必杀特效（箭雨 → 火焰拳 → 轰天雷 → 金鼓出金），全程无尿点。',
        cta_13_18s: '极简口播「下班脑子不想转就刷这个，左下角免下载开刷」+ 口令 WXC05。',
        recommended_code: 'WXC05',
        tags: ['强迫症福音', '极致解压', '割草塔防'],
      },
      {
        id: 'KOL06',
        persona_key: 'satisfy',
        persona_label: '强迫症解压 / ASMR 割草',
        title: '一发入魂！擂鼓抽出一丈青扈三娘是什么体验',
        hook_0_3s: '从金光法阵擂鼓抽卡瞬间切入，制造“要出金了！”的屏息期待感。',
        body_4_12s: '展示扈三娘降世特效 + 拉进战场满屏控场割草，输出数字满屏跳动。',
        cta_13_18s: '「进游戏输口令 WXC05 开局白领两张招募令，测测你今天欧不欧！」',
        recommended_code: 'WXC05',
        tags: ['欧气爆棚', '抽卡爽感', '国风塔防'],
      },
      {
        id: 'KOL07',
        persona_key: 'review',
        persona_label: '游戏测评 / 避坑安利',
        title: '实测 5 款微信水浒小游戏，只有这款画风像手办！',
        hook_0_3s: '「最近刷到一堆换皮页游风塔防，我连测 5 款居然挖到一款全手绘宋风 Q 萌好汉！」',
        body_4_12s: '逐一展示 Q 萌好汉立绘、清爽无强制弹窗体验、单手二合策略深度。',
        cta_13_18s: '「喜欢塔防肉鸽的朋友直接点左下角试玩，开局福利口令 WXC05（小红书 XHS05）。」',
        recommended_code: 'XHS05',
        tags: ['宝藏小游戏', '游戏测评', '国风手办'],
      },
      {
        id: 'KOL08',
        persona_key: 'review',
        persona_label: '游戏测评 / 避坑安利',
        title: '把 32 位水浒好汉做成 Q 萌盲盒手办，这手感真上头',
        hook_0_3s: '特写 Q 萌水浒好汉队列：「谁能拒绝把武松、鲁智深、扈三娘摆在桌上打怪？」',
        body_4_12s: '展示拖拽二合升星、神兵词条构筑和满屏大招清屏手感。',
        cta_13_18s: '「评论区说说你最想要哪位梁山好汉，左下角免下载直接开局，口令 BILI05 / WXC05。」',
        recommended_code: 'BILI05',
        tags: ['盲盒手办', '肉鸽塔防', '微信小游戏'],
      },
      {
        id: 'KOL09',
        persona_key: 'social',
        persona_label: '情侣日常 / 硬核攻略',
        title: '千万别让对象玩这个，抢我手机打了一晚上',
        hook_0_3s: '日常对话口吻：「本来想安利给对象打发时间，结果她合出满星武松后手机根本要不回来了…」',
        body_4_12s: '演示超简单的拖拽二合（「两只一样的拖一块就变大招，确实谁上手都停不下来」）。',
        cta_13_18s: '「左下角直接玩，顺手领个口令 WXC05 开局轻松推前十关。」',
        recommended_code: 'WXC05',
        tags: ['情侣日常', '上头小游戏', '摸鱼神器'],
      },
      {
        id: 'KOL10',
        persona_key: 'social',
        persona_label: '情侣日常 / 硬核攻略',
        title: '萌新少走弯路！前期最稳“箭雷清屏流”阵容教学',
        hook_0_3s: '「刚进《宋江别慌张》别乱合！照这套前期阵容摆，一路平推到第 20 关不卡关！」',
        body_4_12s: '指着战场讲解「前排武松抗线 + 后排花荣远程穿云箭 + 优先二合主 C 升星」。',
        cta_13_18s: '「先点收藏防走丢，左下角进游戏领口令 WXC05 直接按这套开荒！」',
        recommended_code: 'WXC05',
        tags: ['新手攻略', '阵容推荐', '塔防教学'],
      },
    ],
    mp_task_title: '《宋江别慌张》微信顶格 45%+45%回流纯 CPS · Q萌水浒二合割草塔防',
  },
  {
    game_key: 'songjiang',
    tier_badge: '旗舰主推 · 国风策略',
    genre_tag: '宋画水墨 · 汉字拼好汉塔防',
    one_liner: '用汉字牌凑出 108 位梁山好汉守城，带听牌博弈与双将合体清屏绝技。',
    selling_points: [
      '玩法辨识度高：汉字排字凑出史进、武松、林冲、鲁智深等水浒名将，比传统塔防更有话题感',
      '局内「聚义听牌」与双将合体绝技（少华龙蛇阵等）反杀感强，适合做反转/挑战类内容',
      '2.5D 宋画水墨美术风格，在短视频信息流里区别度很明显',
    ],
    target_audience: '22–50 岁策略塔防玩家、国风文化与汉字解谜受众',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '策略题材玩家付费与广告转化稳健，短视频渠道目前竞争很小，微信官方 45%+45% 顶格结算。',
    videos: [
      {
        id: 'sj_pure_raw_1080p',
        label: '无字幕干净实机录屏（排字召将与合体清屏）',
        badge: '干净实机',
        resolution: '1080×1920',
        duration_hint: '15.8s · 11.1 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机画面（含游戏原声），适合直接配口播或字幕二次创作。',
        url: `${CDN_BASE}/publishing/review/songjiang/v2/songjiang_pure_gameplay_1080x1920.mp4`,
      },
      {
        id: 'sj_ref_h1',
        label: '参考成片 · 摸鱼反转接棋盘排字召九纹龙',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '18.4s · 14.3 MB',
        watermark_free: false,
        usage_tip: '供参考剪辑节奏和玩法展示顺序，请勿直接搬运原片。',
        url: `${CDN_BASE}/publishing/review/songjiang/v3/songjiang_sgrade_h1_v4.mp4`,
      },
      {
        id: 'sj_ref_h2',
        label: '参考成片 · 营帐金字合体技清屏演示',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '17.9s · 14.4 MB',
        watermark_free: false,
        usage_tip: '重点展示玄雷和少华龙蛇阵满屏清场，适合策略/高燃风格参考。',
        url: `${CDN_BASE}/publishing/review/songjiang/v3/songjiang_sgrade_h2_v4.mp4`,
      },
      {
        id: 'sj_bili_devlog_v7',
        label: '横屏 59 秒玩法拆解 · 听牌博弈与水墨塔防',
        badge: '横屏参考',
        resolution: '1920×1080',
        duration_hint: '58.8s · 18.4 MB',
        watermark_free: false,
        usage_tip: '适合 B 站和中长视频测评 UP 主参考机制拆解。',
        url: `${CDN_BASE}/publishing/review/songjiang/bili_devlog_v7/songjiang_bili_devlog_v7.mp4`,
      },
    ],
    images: [
      {
        id: 'sj_xhs_v7_1',
        label: '小红书 3:4 对比图文 1 · 麻将听牌 × 水墨塔防封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/songjiang/xhs_v7/slide_1.jpg`,
      },
      {
        id: 'sj_xhs_v7_2',
        label: '小红书 3:4 对比图文 2 · 听牌豪赌金字 × 少华龙蛇阵清屏',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/songjiang/xhs_v7/slide_2.jpg`,
      },
      {
        id: 'sj_xhs_v7_3',
        label: '小红书 3:4 对比图文 3 · 108 将大漆金边好汉谱 & 十连聚义',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/songjiang/xhs_v7/slide_3.jpg`,
      },
      {
        id: 'sj_xhs_v7_4',
        label: '小红书 3:4 对比图文 4 · 微信搜一搜直达体验指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/songjiang/xhs_v7/slide_4.jpg`,
      },
      {
        id: 'sj_bili_devlog_v7_cover',
        label: 'B 站 16:9 横屏开发日志封面 · 麻将听牌 × 宋画水墨塔防',
        aspect: '1920×1080',
        url: `${CDN_BASE}/publishing/review/songjiang/bili_devlog_v7/songjiang_bili_devlog_v7_cover.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'SJ01',
        persona_key: 'comedy',
        persona_label: '汉字脑洞 / 高评论互动',
        title: '这游戏把水浒好汉全变成了汉字偏旁，你能猜出几个？',
        hook_0_3s: '特写两个偏旁拖到一起瞬间爆出一位水墨水浒大将：「这俩字合一起居然是武松？！」',
        body_4_12s: '连续展示 3 组汉字合成好汉 + 水墨技能扫清官兵，制造“原来还能这么拼”的惊喜感。',
        cta_13_18s: '「考考你评论区：哪两个字能拼出林冲？左下角微信免下载直接玩！」',
        recommended_code: '',
        tags: ['汉字游戏', '水浒传', '营救宋江'],
      },
      {
        id: 'SJ02',
        persona_key: 'satisfy',
        persona_label: '水墨国风 / 烧脑策略',
        title: '别再玩换皮塔防了，试试这款水墨汉字拼好汉！',
        hook_0_3s: '开场展示官兵压境 + 水墨笔触炸裂清屏：「国风审美直接拉满！」',
        body_4_12s: '演示汉字排兵布阵、偏旁合体觉醒大招，一局 3 分钟爽感十足。',
        cta_13_18s: '「免下载占内存为 0，左下角直接开一局！」',
        recommended_code: '',
        tags: ['水墨国风', '益智塔防', '微信小游戏'],
      },
    ],
    mp_task_title: '《营救宋江》微信顶格 45%+45%回流纯 CPS · 宋画水墨汉字拼好汉塔防',
  },
  {
    game_key: 'blackrosa',
    tier_badge: '主力畅销 · 暗黑水墨塔防',
    genre_tag: '汉字守城 · 暗黑水墨割草',
    one_liner: '把汉字装进炮台组词守城，冰火雷箭连携清屏，策略和割草爽感兼顾。',
    selling_points: [
      '黑底金墨高对比视觉，在短视频信息流里辨识度极强',
      '汉字组合触发冰火连爆、万箭齐发、剑阵清屏，后半段波次爽感密集',
      '单局节奏紧凑，适合硬核策略测评、肉鸽挑战与解压清屏类账号',
    ],
    target_audience: '18–45 岁策略塔防、肉鸽与国风汉字脑洞玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '微信官方顶格 45%+45% 回流自动结算，支持微信与抖音双端挂载。',
    videos: [
      {
        id: 'br_pure_raw_30fps',
        label: '无字幕干净实机录屏（第 38 波满屏魔潮与 Boss 清场）',
        badge: '干净实机',
        resolution: '1080×1920',
        duration_hint: '15.8s · 12.7 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机录屏（含原声），方便按自己的风格剪辑配音。',
        url: `${CDN_BASE}/publishing/review/blackrosa/v2/blackrosa_pure_gameplay_720x1280.mp4`,
      },
      {
        id: 'br_ref_h1',
        label: '参考成片 · 通勤单手清屏魔潮与九连杀',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '19.7s · 15.2 MB',
        watermark_free: false,
        usage_tip: '供参考画面节奏与技能镜头切换，请自行二创切勿搬运。',
        url: `${CDN_BASE}/publishing/review/blackrosa/v3/blackrosa_sgrade_h1_v4.mp4`,
      },
      {
        id: 'br_ref_h2',
        label: '参考成片 · 冰火双字连爆秒杀 Boss',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '18.8s · 14.5 MB',
        watermark_free: false,
        usage_tip: '突出“火贴水”元素连击，适合讲解玩法机制的达人参考。',
        url: `${CDN_BASE}/publishing/review/blackrosa/v3/blackrosa_sgrade_h2_v4.mp4`,
      },
      {
        id: 'br_bili_devlog_v8',
        label: '横屏 58 秒玩法拆解 · 18 格汉字炮台连击',
        badge: '横屏参考',
        resolution: '1920×1080',
        duration_hint: '58.2s · 60.5 MB',
        watermark_free: false,
        usage_tip: '适合 B 站及中长视频测评 UP 主参考。',
        url: `${CDN_BASE}/publishing/review/blackrosa/bili_devlog_v8/blackrosa_bili_devlog_v8.mp4`,
      },
    ],
    images: [
      {
        id: 'br_xhs_v7_1',
        label: '小红书 3:4 对比图文 1 · 汉字当炮弹守城强迫症解压封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/blackrosa/xhs_v7/slide_1.jpg`,
      },
      {
        id: 'br_xhs_v7_2',
        label: '小红书 3:4 对比图文 2 · 冰+火霜火清屏 / 万+箭满屏箭雨',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/blackrosa/xhs_v7/slide_2.jpg`,
      },
      {
        id: 'br_xhs_v7_3',
        label: '小红书 3:4 对比图文 3 · 无尽 70 波 × 关底 Boss 六炮齐射',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/blackrosa/xhs_v7/slide_3.jpg`,
      },
      {
        id: 'br_xhs_v7_4',
        label: '小红书 3:4 对比图文 4 · 微信搜一搜直达体验指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/blackrosa/xhs_v7/slide_4.jpg`,
      },
      {
        id: 'br_bili_devlog_v8_cover',
        label: 'B 站 16:9 横屏开发日志封面 · 汉字当炮弹守城 & 新词条投票',
        aspect: '1920×1080',
        url: `${CDN_BASE}/publishing/review/blackrosa/bili_devlog_v8/blackrosa_bili_devlog_v8_cover.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'BR01',
        persona_key: 'satisfy',
        persona_label: '暗黑高燃 / 割草爽感',
        title: '用汉字当炮台守城？满屏水墨剑阵清场太帅了！',
        hook_0_3s: '黑金水墨大字轰然砸下清空整排敌军：「把汉字做成塔防炮台，设计师脑洞太大了！」',
        body_4_12s: '展示汉字进化升级、雷电剑雨连击，节奏紧凑全程高燃。',
        cta_13_18s: '「不用下载，点左下角直接守住你的第一波！」',
        recommended_code: '',
        tags: ['汉字塔防', '墨字防线', '肉鸽割草'],
      },
      {
        id: 'BR02',
        persona_key: 'review',
        persona_label: '硬核策略 / 挑战流',
        title: '号称 90% 的人过不了第 3 波？我来试试这款汉字塔防',
        hook_0_3s: '定格防线告急画面：「别被它极简画风骗了，后面几波压力拉满！」',
        body_4_12s: '讲解核心汉字组合搭配，一波反杀清屏。',
        cta_13_18s: '「不服点左下角挑战，评论区晒晒你撑到第几关！」',
        recommended_code: '',
        tags: ['策略塔防', '硬核小游戏', '墨字防线'],
      },
    ],
    mp_task_title: '《墨字防线》微信顶格 45%+45%回流纯 CPS · 暗黑水墨汉字塔防',
  },
  {
    game_key: 'dresssort',
    tier_badge: '女性向主推 · 收纳换装',
    genre_tag: '治愈换装整理 · 轻度消除',
    one_liner: '把凌乱衣帽间按色系整理成高定礼服秀场，拆礼盒换装，非常适合强迫症和睡前解压。',
    selling_points: [
      '切中女性向收纳整理 + 换装审美，视频号、小红书、抖音女性受众非常吃香',
      '每一关都是“从杂乱到整齐”的视觉治愈过程，完播率高',
      '过关拆礼盒解锁高定礼服与衣帽间试穿，画面精致出片',
    ],
    target_audience: '18–45 岁女性休闲用户、收纳整理与换装类受众',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '女性向治愈消除赛道，微信官方 45%+45% 回流自动结算，图文与短视频均适合带量。',
    videos: [
      {
        id: 'ds_pure_raw_30fps',
        label: '无字幕干净实机录屏（衣柜三连整理 → 拆礼盒 → 换装试穿）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '16.4s · 4.9 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机录屏（含清脆整理原声），适合直接配治愈 BGM 或口播。',
        url: `${CDN_BASE}/publishing/review/dresssort/v8/dresssort_pure_30fps.mp4`,
      },
      {
        id: 'ds_sgrade_h1_v8',
        label: '参考成片 · 强迫症衣柜三连清屏与拆盒换装',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '15.3s · 10.7 MB',
        watermark_free: false,
        usage_tip: '供参考剪辑节奏与配乐氛围，请勿直接搬运原片。',
        url: `${CDN_BASE}/publishing/review/dresssort/v8/dresssort_sgrade_h1_v8.mp4`,
      },
    ],
    images: [
      {
        id: 'ds_xhs_v8_1',
        label: '小红书 3:4 对比图文 1 · 收纳强迫症福音 · 高定衣帽间秀场封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/dresssort/xhs_v8/slide_1.jpg`,
      },
      {
        id: 'ds_xhs_v8_2',
        label: '小红书 3:4 对比图文 2 · 同色三连归位清货架 + 包裹机关拆箱',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/dresssort/xhs_v8/slide_2.jpg`,
      },
      {
        id: 'ds_xhs_v8_3',
        label: '小红书 3:4 对比图文 3 · 聚光灯开波点礼盒 + 法式衣帽间换装试穿',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/dresssort/xhs_v8/slide_3.jpg`,
      },
      {
        id: 'ds_xhs_v8_4',
        label: '小红书 3:4 对比图文 4 · 微信搜一搜直达体验指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/dresssort/xhs_v8/slide_4.jpg`,
      },
      {
        id: 'ds_sgrade_h1_v8_cover',
        label: '竖版 9:16 爆款视频封面 · 强迫症衣柜三连清屏',
        aspect: '1080×1920',
        url: `${CDN_BASE}/publishing/review/dresssort/v8/dresssort_sgrade_h1_v8_cover.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'DS01',
        persona_key: 'comparative',
        persona_label: '收纳强迫症 / 衣帽间治愈平替',
        title: '收纳强迫症看过来！把乱糟糟衣柜三连理成高定秀场',
        hook_0_3s: '满屏五颜六色凌乱礼服挂架 → 手指轻点把同色小裙子一列叠满瞬间清屏，配清脆归位音效。',
        body_4_12s: '连续演示清空货架 + 过关拆粉红波点礼盒开出薄荷蝴蝶结仙裙 + 法式衣帽间随心换装试穿。',
        cta_13_18s: '「微信搜《一裙又一裙》免下载直接玩，评论区晒晒你拆出的第一条仙裙！」',
        recommended_code: '',
        tags: ['收纳解压', '强迫症舒适', '一裙又一裙'],
      },
      {
        id: 'DS02',
        persona_key: 'satisfy',
        persona_label: '睡前放松 / 女性向种草',
        title: '睡前看 15 秒整理高定衣帽间，强迫症直接原地被治愈',
        hook_0_3s: '把凌乱衣帽间按色系整理成法式精品店：「不用下大包，躺被窝 3 分钟就能理完一整排高定礼服！」',
        body_4_12s: '展示包裹机关顶落拆箱与自由搭发型羽翼的成就感循环。',
        cta_13_18s: '「微信直接搜《一裙又一裙》点开就能玩，看看你能解锁多少套高定裙装！」',
        recommended_code: '',
        tags: ['治愈系游戏', '换装小游戏', '一裙又一裙'],
      },
    ],
    mp_task_title: '《一裙又一裙》微信顶格 45%+45%回流纯 CPS · 治愈衣帽间整理换装',
  },
  {
    game_key: 'huahua',
    tier_badge: '治愈系主推 · 鲜花合成',
    genre_tag: '花艺合成 · 玻璃花房经营',
    one_liner: '微信里开一家阳光玻璃花房，两两合成百种鲜花交付订单、装扮小屋。',
    selling_points: [
      '手绘阳光花房与清新鲜花画风，天然契合女性向、手账与治愈生活类账号',
      '二合玩法轻松无压力，长线留存稳，适合做睡前放松、摸鱼推荐合集',
    ],
    target_audience: '20–45 岁女性休闲与治愈模拟经营玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '微信官方 45%+45% 回流自动结算，同时支持抖音游戏发行人计划挂载。',
    videos: [
      {
        id: 'hh_pure_raw',
        label: '无字幕干净实机录屏（鲜花合成与花房装扮）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '16.5s · 3.6 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机画面，包含合成、交单和花房装扮，方便配治愈系 BGM。',
        url: `${CDN_BASE}/publishing/review/huahua/v6/huahua_pure_30fps.mp4`,
      },
      {
        id: 'hh_ref_h1_v6',
        label: '参考成片 · 阳光花房氛围开场接鲜花合成',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '16.9s · 12.6 MB',
        watermark_free: false,
        usage_tip: '供参考氛围转场节奏，请自行二次剪辑。',
        url: `${CDN_BASE}/publishing/review/huahua/v6/huahua_sgrade_h1_v6.mp4`,
      },
    ],
    images: [
      {
        id: 'hh_xhs_v6_1',
        label: '小红书 3:4 精排图 1 · 阳光玻璃花房治愈封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/huahua/xhs_v6/slide_1.jpg`,
      },
      {
        id: 'hh_xhs_v6_2',
        label: '小红书 3:4 精排图 2 · 7×9 清爽合成板实机',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/huahua/xhs_v6/slide_2.jpg`,
      },
      {
        id: 'hh_xhs_v6_3',
        label: '小红书 3:4 精排图 3 · 空木屋变身鲜花玻璃房对比',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/huahua/xhs_v6/slide_3.jpg`,
      },
      {
        id: 'hh_xhs_v6_4',
        label: '小红书 3:4 精排图 4 · 微信搜一搜免下载秒开指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/huahua/xhs_v6/slide_4.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'HH01',
        persona_key: 'satisfy',
        persona_label: '治愈日常 / 摸鱼养花',
        title: '打工累了？来微信里开一间零成本的治愈花店',
        hook_0_3s: '两朵小花一合绽放出满屋鲜花特效：「这画风也太温柔了吧！」',
        body_4_12s: '展示合成稀有花束、装扮温馨花屋，节奏舒缓解压。',
        cta_13_18s: '「点左下角秒开你的专属花屋，完全不占手机内存。」',
        recommended_code: '',
        tags: ['治愈小游戏', '模拟经营', '花花妙屋'],
      },
    ],
    mp_task_title: '《花花妙屋》微信顶格 45%+45%回流纯 CPS · 手绘玻璃花房鲜花合成',
  },
  {
    game_key: 'jiancai',
    tier_badge: '全民泛流 · 解压消除',
    genre_tag: '早市扫菜 · 轻度解压消除',
    one_liner: '接地气的早市扫菜解压小游戏，全年龄段 1 秒上手，刷着停不下来。',
    selling_points: [
      '生活化菜市场题材极接地气，搞笑、生活日常和全年龄泛娱乐账号都很容易切入',
      '单手操作零门槛，连扫清空菜摊反馈爽快，玩家粘性高',
    ],
    target_audience: '25–55 岁全年龄段休闲消除与生活解压用户',
    recommended_shortvideo_pct: '微信官方 40%（+30% 30天回流）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '全年龄泛流盘子大，微信官方 40%+30% 回流自动结算，适合生活和搞笑类达人起量。',
    videos: [
      {
        id: 'jc_pure_raw',
        label: '无字幕干净实机录屏（早市狂扫连击与厨房升级）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '16.5s · 4.2 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机画面，适合配搞笑解说或生活化口播。',
        url: `${CDN_BASE}/publishing/review/jiancai/v6/jiancai_pure_30fps.mp4`,
      },
      {
        id: 'jc_ref_h1_v6',
        label: '参考成片 · 早市实拍转场接扫菜连击',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '16.2s · 10.1 MB',
        watermark_free: false,
        usage_tip: '供生活搞笑类账号参考开场和剪辑节奏。',
        url: `${CDN_BASE}/publishing/review/jiancai/v6/jiancai_sgrade_h1_v6.mp4`,
      },
    ],
    images: [
      {
        id: 'jc_xhs_v6_1',
        label: '小红书 3:4 精排图 1 · 河沿早市狂扫封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/jiancai/xhs_v6/slide_1.jpg`,
      },
      {
        id: 'jc_xhs_v6_2',
        label: '小红书 3:4 精排图 2 · 清空蔬菜摊 + 拆朝天椒盲袋',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/jiancai/xhs_v6/slide_2.jpg`,
      },
      {
        id: 'jc_xhs_v6_3',
        label: '小红书 3:4 精排图 3 · 回家开炒升级烹饪台循环',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/jiancai/xhs_v6/slide_3.jpg`,
      },
      {
        id: 'jc_xhs_v6_4',
        label: '小红书 3:4 精排图 4 · 微信搜一搜免下载直接扫',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/jiancai/xhs_v6/slide_4.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'JC01',
        persona_key: 'workplace',
        persona_label: '生活搞笑 / 极度上头',
        title: '谁发明的菜市场扫荡游戏，我妈玩了一晚上不肯睡',
        hook_0_3s: '展示满满一摊菜品连续狂扫清空：「这爽感比逛早市抢特价菜还上头！」',
        body_4_12s: '演示单手爽快扫荡连击，关卡节奏明快一秒上手。',
        cta_13_18s: '「左下角免下载直接开扫，看看你第几关会卡住！」',
        recommended_code: '',
        tags: ['魔性小游戏', '解压消除', '扫荡菜场'],
      },
    ],
    mp_task_title: '《扫荡菜场》微信 40%+30%回流纯 CPS · 全年龄早市解压消除',
  },
  {
    game_key: 'hotpot',
    tier_badge: '全民解压 · 快速上手',
    genre_tag: 'Q 弹水果锅 · 三连捞取消除',
    one_liner: '满锅 Q 弹鲜果翻滚，三连捞出快速清锅，1 秒看懂、上手解压。',
    selling_points: [
      '全年龄零门槛，1 秒看懂玩法，点击进游转化阻力极低',
      '水彩鲜果视觉明亮，连击清锅音效清脆，前 3 秒容易吸睛',
      '很适合做“看看你第几关会卡住”类互动挑战短视频',
    ],
    target_audience: '18–50 岁全年龄休闲消除与碎片解压人群',
    recommended_shortvideo_pct: '微信官方 35%（+15% 30天回流）',
    recommended_fuwu_pct: '30%–35%',
    incentive_note: '泛休闲大盘玩法，点击率高、上手无门槛，微信官方 35%+15% 回流自动结算。',
    videos: [
      {
        id: 'hp_pure_raw',
        label: '无字幕干净实机录屏（水果锅三连连击清锅）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '16.5s · 8.4 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机画面，适合配口播挑战或解压音效。',
        url: `${CDN_BASE}/publishing/review/hotpot/v6/hotpot_pure_30fps.mp4`,
      },
      {
        id: 'hp_ref_h1_v6',
        label: '参考成片 · 真香反转接连击清锅实机',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '15.9s · 11.9 MB',
        watermark_free: false,
        usage_tip: '供泛娱乐/挑战类达人参考节奏，请勿直接搬运。',
        url: `${CDN_BASE}/publishing/review/hotpot/v6/hotpot_sgrade_h1_v6.mp4`,
      },
    ],
    images: [
      {
        id: 'hp_xhs_v7_1',
        label: '小红书 3:4 对比图文 1 · 抓大鹅轻松平替 · 水果锅三连捞封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/hotpot/xhs_v7/slide_1.jpg`,
      },
      {
        id: 'hp_xhs_v7_2',
        label: '小红书 3:4 对比图文 2 · 神勺连捞 ×6! 暴爽连击爆金币实机',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/hotpot/xhs_v7/slide_2.jpg`,
      },
      {
        id: 'hp_xhs_v7_3',
        label: '小红书 3:4 对比图文 3 · 手绘水彩鲜果 × 3 分钟零压力解压',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/hotpot/xhs_v7/slide_3.jpg`,
      },
      {
        id: 'hp_xhs_v7_4',
        label: '小红书 3:4 对比图文 4 · 微信搜一搜直达体验指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/hotpot/xhs_v7/slide_4.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'HP01',
        persona_key: 'challenge',
        persona_label: '真香反转 / 手速挑战',
        title: '本来以为平平无奇，结果捞水果清锅直接真香了',
        hook_0_3s: '先嫌弃一眼水果锅，上手三秒连消触发暴爽连击：「好家伙，这手感也太上头了吧！」',
        body_4_12s: '连续演示从满满一锅草莓/猕猴桃/葡萄一口气三连清到见底的解压全过程。',
        cta_13_18s: '「点左下角免下载直接开捞，敢不敢测测你第几关会卡住！」',
        recommended_code: '',
        tags: ['极度解压', '强迫症舒适', '别捞水果'],
      },
    ],
    mp_task_title: '《别捞水果》微信 35%+15%回流纯 CPS · Q弹水果锅解压消除',
  },
  {
    game_key: 'petTower',
    tier_badge: '策略主推 · 国风转珠爬塔',
    genre_tag: '国风灵宠 · 7×6 自由转珠爬塔',
    one_liner: '微信里就能单手玩 7×6 自由转珠：一笔走位拉出多连高倍暴击，收集国风灵宠爬通天塔。',
    selling_points: [
      '真自由拖拽转珠手感（7×6 大盘走位空间足，多连叠倍清屏），老转珠玩家天然高共鸣',
      '国风手绘灵宠收集养成 + 五行克制爬塔，内容讲点丰富',
      '微信与抖音双端均已上线，适合手游测评、转珠怀旧与萌宠休闲账号',
    ],
    target_audience: '18–40 岁转珠老玩家、萌宠养成与策略消除玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+45% 30天回流）',
    recommended_fuwu_pct: '30%–45%',
    incentive_note: '经典转珠 + 国风灵宠双题材，微信 45%+45% 顶格自动结算，抖音发行人计划同步开放。',
    videos: [
      {
        id: 'pt_pad_v12_kurokane',
        label: 'v2.40.37 旗舰成片 · 智龙迷城地铁爽搓（6×5自由斜拉 + 7×6天元28.4倍 + 十连破天）',
        badge: '最新旗舰',
        resolution: '1080×1920',
        duration_hint: '23.9s · 19.3 MB',
        watermark_free: false,
        usage_tip: '真人地铁开场 + 最新版自由转珠、6连灵耀三色雷火灌注、7×6 42格大盘28.4倍与十连破天终结参考片。',
        url: `${CDN_BASE}/publishing/review/petTower/v12/pettower_pad_v12_kurokane.mp4`,
      },
      {
        id: 'pt_pad_v12_ur_boss',
        label: 'v2.40.37 旗舰成片 · 零氪天雷出UR锋芒剑姬 + 四拍「剑舞破界斩」满屏62,480暴击',
        badge: '最新旗舰',
        resolution: '1080×1920',
        duration_hint: '22.7s · 17.0 MB',
        watermark_free: false,
        usage_tip: '深夜抽卡逆袭变金钩子 + 真5幕鸿蒙天雷出UR、四拍裂空奥义、满屏暴击与百宠图鉴/排行榜一键抄阵容。',
        url: `${CDN_BASE}/publishing/review/petTower/v12/pettower_pad_v12_ur_boss.mp4`,
      },
      {
        id: 'pt_pad_v12_pure_showcase',
        label: 'v2.40.37 旗舰成片 · 0秒纯炫酷实机挑战（7×6大盘开屏 + 天机指路斜拉 + 总伤27万）',
        badge: '最新纯实机',
        resolution: '1080×1920',
        duration_hint: '22.0s · 17.8 MB',
        watermark_free: false,
        usage_tip: '0秒直入7×6天元大盘28.4倍纯炫酷实机，专为硬核智龙迷城/转珠老玩家打造的高密度视觉冲击参考片。',
        url: `${CDN_BASE}/publishing/review/petTower/v12/pettower_pad_v12_pure_showcase.mp4`,
      },
      {
        id: 'pt_pure_raw_30fps',
        label: '无字幕干净实机录屏（自由拉珠 6 连无双与神兽技能）',
        badge: '干净实机',
        resolution: '720×1280',
        duration_hint: '17.0s · 16.8 MB',
        watermark_free: true,
        usage_tip: '无水印无字幕纯实机画面（含连击原声），适合转珠和手游测评类达人配音剪辑。',
        url: `${CDN_BASE}/publishing/review/petTower/v8/pettower_pure_30fps.mp4`,
      },
      {
        id: 'pt_pad_v9',
        label: '参考成片 · 智龙迷城老转珠主题（真人开场 + 整排化火 6 连无双）',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '22.3s · 18.0 MB',
        watermark_free: false,
        usage_tip: '智龙迷城老玩家共鸣钩子 + 实机整排化火与 6 连无双爆发节奏参考，请勿直接搬运原片。',
        url: `${CDN_BASE}/publishing/review/petTower/v9/pettower_pad_v9.mp4`,
      },
      {
        id: 'pt_sgrade_h1_v8',
        label: '参考成片 · 一笔自由拉珠清屏与灵宠大招',
        badge: '参考成片',
        resolution: '1080×1920',
        duration_hint: '17.0s · 14.0 MB',
        watermark_free: false,
        usage_tip: '供参考节奏与高光切点，请勿直接搬运原片。',
        url: `${CDN_BASE}/publishing/review/petTower/v8/pettower_sgrade_h1_v8.mp4`,
      },
    ],
    images: [
      {
        id: 'pt_xhs_v7_1',
        label: '小红书 3:4 对比图文 1 · 经典转珠手感党必看国风爬塔封面',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/petTower/xhs_v7/slide_1.jpg`,
      },
      {
        id: 'pt_xhs_v7_2',
        label: '小红书 3:4 对比图文 2 · 7×6 自由走珠 ×28.4 连击 + UR 破界斩',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/petTower/xhs_v7/slide_2.jpg`,
      },
      {
        id: 'pt_xhs_v7_3',
        label: '小红书 3:4 对比图文 3 · UR 雷纹玉蝉觉醒 & 通天塔肉鸽爬塔',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/petTower/xhs_v7/slide_3.jpg`,
      },
      {
        id: 'pt_xhs_v7_4',
        label: '小红书 3:4 对比图文 4 · 微信搜一搜直达体验指南',
        aspect: '1080×1440',
        url: `${CDN_BASE}/publishing/review/petTower/xhs_v7/slide_4.jpg`,
      },
    ],
    gift_codes: [],
    scripts: [
      {
        id: 'PT01',
        persona_key: 'comparative',
        persona_label: '经典转珠平替 / 高意向精准种草',
        title: '爱玩智龙迷城的看过来！微信里就能单手搓 7×6 国风自由转珠',
        hook_0_3s: '特写手指一笔拖着灵珠在 7×6 大盘丝滑走位拉出 8 连击：「老转珠党懂这个一笔走全场的手感含金量吧！」',
        body_4_12s: '展示双消/十字/五色倍率叠乘 ×28.4 炸屏，紧接 UR 灵宠觉醒奥义清场与通天塔爬塔构筑。',
        cta_13_18s: '「不占内存 3 分钟一把，微信搜《灵宠消消塔》直接开搓，评论区晒晒你最高一笔几连！」',
        recommended_code: '',
        tags: ['转珠游戏', '智龙迷城', '灵宠消消塔'],
      },
      {
        id: 'PT02',
        persona_key: 'satisfy',
        persona_label: '萌宠解压 / 连消爬塔',
        title: '这群国风小灵宠一边卖萌一边帮你连消爬塔，太解压了',
        hook_0_3s: '满屏萌宠连消触发彩虹技能清屏：「又萌又爽的国风转珠小游戏终于找到了！」',
        body_4_12s: '展示解锁新灵宠与层层闯关快感。',
        cta_13_18s: '「微信搜《灵宠消消塔》即点即玩，领你的第一只国风小灵宠！」',
        recommended_code: '',
        tags: ['萌宠游戏', '消除爬塔', '灵宠消消塔'],
      },
    ],
    mp_task_title: '《灵宠消消塔》微信顶格 45%+45%回流纯 CPS · 7×6 自由转珠爬塔',
  },
];

const SEED_MAP = new Map<string, CreatorKitSeedEntry>(
  CREATOR_KIT_SEEDS.map((entry) => [entry.game_key, entry]),
);

function buildDynamicHubMediaForKit(hubCreatives?: PromoCreativeRecord[]): {
  videos: CreatorKitVideoAsset[];
  images: CreatorKitImageAsset[];
} {
  const videos: CreatorKitVideoAsset[] = [];
  const images: CreatorKitImageAsset[] = [];
  if (!Array.isArray(hubCreatives) || hubCreatives.length === 0) return { videos, images };

  for (const cr of hubCreatives) {
    if (!cr.distribute_creator_kit) continue;
    const url = String(cr.preview_url || '').trim();
    if (!/^https?:\/\//.test(url)) continue;
    const isImage =
      cr.format === 'image_card' || /\.(png|jpe?g|webp)(\?.*)?$/i.test(url);
    if (isImage) {
      images.push({
        id: `hub_${cr.creative_id}`,
        label: `${cr.title || cr.creative_id}${cr.version_tag ? ` (${cr.version_tag})` : ''}`,
        aspect: '3:4 / 竖版图',
        url,
      });
    } else {
      const roleMeta = cr.asset_role ? CREATIVE_ASSET_ROLE_META[cr.asset_role] : null;
      const badge = cr.watermark_free
        ? '干净实机'
        : cr.status === 'winning'
          ? '官方爆款参考'
          : roleMeta?.shortLabel || '母库精选';
      videos.push({
        id: `hub_${cr.creative_id}`,
        label: `${cr.title || cr.creative_id}${cr.version_tag ? ` · ${cr.version_tag}` : ''}`,
        badge,
        resolution: cr.format === 'video_16x9' ? '1920×1080' : '1080×1920',
        duration_hint: cr.duration_sec && cr.duration_sec > 0 ? `${cr.duration_sec.toFixed(1)}s` : '高清直链',
        watermark_free: Boolean(cr.watermark_free || cr.asset_role === 'raw_gameplay'),
        usage_tip:
          cr.evolution_note ||
          cr.script_summary ||
          (cr.watermark_free
            ? '素材母库无水印干净实机，可直接二次配音剪辑并挂载官方小游戏组件。'
            : '素材母库开放给达人的参考成片，建议借鉴前 3 秒钩子与节奏进行二次创作。'),
        url,
      });
    }
  }
  return { videos, images };
}

export function listPublicCreatorKitCatalog(
  hubCreativesByGame?: Map<string, PromoCreativeRecord[]>,
): PublicCreatorKitIndexItem[] {
  return CREATOR_KIT_SEEDS.map((seed) => {
    const desc = getGameDescriptor(seed.game_key);
    const dynamicMedia = buildDynamicHubMediaForKit(hubCreativesByGame?.get(seed.game_key));
    const mergedVideoUrls = new Set(seed.videos.map((v) => v.url));
    const extraVideos = dynamicMedia.videos.filter((v) => !mergedVideoUrls.has(v.url)).length;
    const mergedImageUrls = new Set(seed.images.map((i) => i.url));
    const extraImages = dynamicMedia.images.filter((i) => !mergedImageUrls.has(i.url)).length;
    const horizontalCover = seed.images.find((img) => {
      const m = img.aspect.match(/(\d+)\s*[×x]\s*(\d+)/i);
      return m ? Number(m[1]) > Number(m[2]) : false;
    });
    const coverUrl = horizontalCover?.url || seed.images[0]?.url || dynamicMedia.images[0]?.url || '';
    return {
      game_key: seed.game_key,
      display_name: desc?.displayName || seed.game_key,
      genre_tag: seed.genre_tag,
      tier_badge: seed.tier_badge,
      recommended_shortvideo_pct: seed.recommended_shortvideo_pct,
      video_count: seed.videos.length + extraVideos,
      image_count: seed.images.length + extraImages,
      script_count: seed.scripts.length,
      icon_path: `/game-icons/${seed.game_key}.png`,
      cover_image_url: coverUrl,
      one_liner: seed.one_liner,
    };
  });
}

export function buildPublicCreatorKitPayload(
  rawGameKey: string,
  liveScenes?: Partial<WxCpsGameScenesStatus> | null,
  hubCreatives?: PromoCreativeRecord[],
): PublicCreatorKitPayload {
  const canonical = resolveCanonicalGameKey(rawGameKey || 'biehuang');
  const seed = SEED_MAP.get(canonical) || SEED_MAP.get('biehuang')!;
  const desc = getGameDescriptor(seed.game_key);
  const displayName = desc?.displayName || seed.game_key;
  const appId = desc?.wechatAppId || '';

  const fuwu = liveScenes?.fuwu;
  const sv = liveScenes?.shortvideo;
  const pa = liveScenes?.public_account;

  const publicUrl = `https://www.luckygua.cn/game-analysis/creator-kit/${seed.game_key}`;

  // 合并来自「素材母库（promo_creatives）」开放给达人的最新视频/图文，自动按 URL 去重并置顶展示
  const dynamicMedia = buildDynamicHubMediaForKit(hubCreatives);
  const seenVideoUrls = new Set<string>();
  const mergedVideos: CreatorKitVideoAsset[] = [];
  for (const v of [...dynamicMedia.videos, ...seed.videos.map((x) => ({ ...x }))]) {
    if (seenVideoUrls.has(v.url)) continue;
    seenVideoUrls.add(v.url);
    mergedVideos.push(v);
  }
  const seenImageUrls = new Set<string>();
  const mergedImages: CreatorKitImageAsset[] = [];
  for (const img of [...dynamicMedia.images, ...seed.images.map((x) => ({ ...x }))]) {
    if (seenImageUrls.has(img.url)) continue;
    seenImageUrls.add(img.url);
    mergedImages.push(img);
  }

  return {
    game_key: seed.game_key,
    display_name: displayName,
    wechat_app_id: appId,
    wechat_search_name: displayName,
    tier_badge: seed.tier_badge,
    genre_tag: seed.genre_tag,
    one_liner: seed.one_liner,
    selling_points: [...seed.selling_points],
    target_audience: seed.target_audience,
    commission: {
      settlement_mode: '官方纯 CPS 收益分成（0 押金 / 0 前置门槛，按有效新增后付）',
      recommended_shortvideo_pct: seed.recommended_shortvideo_pct,
      recommended_fuwu_pct: seed.recommended_fuwu_pct,
      live_fuwu_open: fuwu ? Boolean(fuwu.open) : null,
      live_fuwu_reg_pct: fuwu ? Number(fuwu.reg_pct || 0) : null,
      live_shortvideo_open: sv ? Boolean(sv.open) : null,
      live_shortvideo_reg_pct: sv ? Number(sv.reg_pct || 0) : null,
      live_shortvideo_backflow_pct: sv ? Number(sv.backflow_pct || 0) : null,
      live_public_account_open: pa ? Boolean(pa.open) : null,
      live_public_account_reg_pct: pa ? Number(pa.reg_pct || 0) : null,
      incentive_note: seed.incentive_note,
    },
    videos: mergedVideos,
    images: mergedImages,
    gift_codes: seed.gift_codes.map((gc) => ({ ...gc })),
    scripts: seed.scripts.map((s) => ({ ...s, tags: [...s.tags] })),
    compliance_rules: [...DEFAULT_COMPLIANCE_RULES],
    mp_task_template: {
      task_title: seed.mp_task_title,
      recommended_commission: seed.recommended_shortvideo_pct,
      creator_brief: [
        `【游戏名称】${displayName}（微信搜一搜直达，AppID：${appId || '待补充'}）`,
        `【玩法简介】${seed.one_liner}`,
        `【合作资料与素材页】${publicUrl}`,
        '【合作说明】页面内提供干净无字幕实机画面，请按个人风格剪辑配音并挂载官方小游戏组件，勿直接搬运原片。',
      ].join('\n'),
    },
    icon_path: `/game-icons/${seed.game_key}.png`,
  };
}

export function renderPublicCreatorKitHtml(
  payload: PublicCreatorKitPayload,
  catalog: PublicCreatorKitIndexItem[],
  basePrefix = '/game-analysis',
  partnerContact?: CreatorPartnerContact | null,
): string {
  return renderSingleGameCreatorKitHtml(payload, catalog, basePrefix, partnerContact);
}

export function renderPublicCreatorKitIndexHtml(
  catalog: PublicCreatorKitIndexItem[],
  scenesMap: Map<string, Partial<WxCpsGameScenesStatus>>,
  partnerContact?: CreatorPartnerContact | null,
  basePrefix = '/game-analysis',
): string {
  return renderStudioCreatorKitIndexHtml(catalog, scenesMap, partnerContact, basePrefix);
}
