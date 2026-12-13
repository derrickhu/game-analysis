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
import type { CreatorPartnerContact, WxCpsGameScenesStatus } from '../shared/publishing';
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
  '视频时长建议 ≥ 10 秒，发布时挂载官方微信/抖音小游戏组件（纯 CPS 按真实活跃后付，0 押金 0 风险）。',
  '严禁直接搬运他人成片或重复上传同一画面；请使用下方无水印纯实机母带自行配音/加字幕/拼实拍开场，轻松通过原创校验。',
  '严禁出现“领现金红包”“提现到微信”“刷视频赚钱”等虚假诱导或夸大承诺，文案须与游戏真实画面一致。',
  '评论区可置顶一条自然互动首评（附上游戏名与下方专属口令），可显著提升观众搜索点击转化率。',
];

const CREATOR_KIT_SEEDS: CreatorKitSeedEntry[] = [
  {
    game_key: 'biehuang',
    tier_badge: '新游重点推荐 · 开放高比例分成',
    genre_tag: '国风 Q 萌水浒 · 肉鸽割草塔防',
    one_liner: '免下载点开即玩！把 32 位水浒好汉做成 Q 萌手办，单手一拖二合升星、3 秒满屏清场超级解压。',
    selling_points: [
      '前 3 秒视觉冲击极强：密密麻麻官军压境 → 满星武松/花荣/扈三娘大招 3 秒清屏',
      '操作零门槛：单手大拇指拖同名好汉即可二合升星，地铁/午休 2 分钟打完一局',
      '全手绘 Q 萌水浒手办画风，区别于换皮页游风，评论区天然爱讨论“想看哪位好汉”',
      '新游冲榜期给足达人让利空间，视频号/抖音/小红书/B 站多垂类均易起量',
    ],
    target_audience: '20–45 岁通勤摸鱼打工人、休闲割草塔防爱好者、国风水浒/轻喜剧受众',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '微信官方纯 CPS 结算，无前置门槛；出片破 10 万播放的优质合作达人可申请定向保底加码。',
    videos: [
      {
        id: 'bh_pure_raw',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '16.4s · 6.7 MB',
        watermark_free: true,
        usage_tip: '无字幕无遮挡，达人可直接配自己口播、表情包开场或实拍镜头，防查重率最高！',
        url: `${CDN_BASE}/publishing/review/biehuang/storefront/store_pure_gameplay_720x1280.mp4`,
      },
      {
        id: 'bh_ref_h1_v6',
        label: '【S 级爆款样片 v6】摸鱼被老板抓包反转 + 满星武松 3 秒清场',
        badge: '实拍老梗钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.4s · 14.0 MB',
        watermark_free: false,
        usage_tip: '实拍职场反差 3 秒抓完播 + 真 30fps 战斗清屏 + SSR 扈三娘抽卡高潮，适合达人模仿实拍开场。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h1_v6.mp4`,
      },
      {
        id: 'bh_ref_h2_v6',
        label: '【S 级爆款样片 v6】桌面水浒盲盒手办雷电觉醒 + 全屏暴击',
        badge: '手办微距钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.1s · 13.6 MB',
        watermark_free: false,
        usage_tip: '小红书/B 站审美种草率最高题材，潮玩手办觉醒直切满屏技能连发。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h2_v6.mp4`,
      },
      {
        id: 'bh_ref_h3_v6',
        label: '【S 级爆款样片 v6】睡前情侣抢手机老梗 + 第 8 波残血翻盘',
        badge: '睡前上头钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.1s · 13.2 MB',
        watermark_free: false,
        usage_tip: '晚间黄金流量段最强共鸣钩子，真实情侣反差接第 28 关 58K 暴击清屏。',
        url: `${CDN_BASE}/publishing/review/biehuang/v6/biehuang_sgrade_h3_v6.mp4`,
      },
      {
        id: 'bh_ref_h2',
        label: '【S 级样片 v4】极度解压流 · 满屏暴击 3 秒清空官军',
        badge: '强迫症解压 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '14.6s · 12.0 MB',
        watermark_free: false,
        usage_tip: '无黑屏弹窗、无营销贴片、极简原生浮条收尾；可参考 14 秒快节奏剪辑，切勿直接原片搬运。',
        url: `${CDN_BASE}/publishing/review/biehuang/v5/biehuang_sgrade_h2_v4.mp4`,
      },
      {
        id: 'bh_ref_h1',
        label: '【S 级样片 v4】残血反转流 · 高俅堵门满星武松反杀',
        badge: '剧情反转 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '14.3s · 11.8 MB',
        watermark_free: false,
        usage_tip: '适合搞笑配音/历史整活达人参考“3 秒危急开场 → 满星极限反杀”紧凑结构。',
        url: `${CDN_BASE}/publishing/review/biehuang/v5/biehuang_sgrade_h1_v4.mp4`,
      },
      {
        id: 'bh_ref_h3',
        label: '【S 级样片 v4】打工人解压流 · 零废话开场直接满屏割草',
        badge: '泛娱乐破圈 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '14.6s · 11.6 MB',
        watermark_free: false,
        usage_tip: '适合打工人摸鱼/通勤解压人设，前 3 秒强情绪抓停滑，第 4 秒切真 30fps 实机清屏。',
        url: `${CDN_BASE}/publishing/review/biehuang/v5/biehuang_sgrade_h3_v4.mp4`,
      },
      {
        id: 'bh_bili_devlog_v6',
        label: '【B 站横屏 60s 开发实录 v6】听劝连夜重画 32 位武器 + 58K 清屏实机',
        badge: '16:9 横屏 DevLog',
        resolution: '1920×1080 · 30fps',
        duration_hint: '59.5s · 19.5 MB',
        watermark_free: false,
        usage_tip: '专供 B 站/长视频 UP 主参考的诚恳独立开发实录结构（含新旧武器重绘对比、58K 高光与评论区投票互动）。',
        url: `${CDN_BASE}/publishing/review/biehuang/bili_devlog_v6/biehuang_bili_devlog_v6.mp4`,
      },
      {
        id: 'bh_ref_h4',
        label: '【S 级样片 v4】Q 萌手办种草 · 32 位水浒好汉实机大招',
        badge: '高评论种草 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '13.3s · 10.5 MB',
        watermark_free: false,
        usage_tip: '小红书/B 站评论率最高题材，潮玩手办开场直切满屏大招，无跨平台串台口令。',
        url: `${CDN_BASE}/publishing/review/biehuang/v5/biehuang_sgrade_h4_v4.mp4`,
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
    mp_task_title: '【50%-60%高分佣新游】国风Q萌水浒割草塔防《宋江别慌张》3秒清屏高转化，送无水印30fps实机母带+10套爆款脚本！',
  },
  {
    game_key: 'songjiang',
    tier_badge: '旗舰主力 · 国风策略塔防',
    genre_tag: '宋画水墨 · 汉字拼好汉策略塔防',
    one_liner: '花炊饼招汉字兵、凑字召唤108位梁山好汉！还有「聚义豪赌·差3必大吉」与「少华龙蛇阵」双将合体清屏！',
    selling_points: [
      '题材极度差异化：花炊饼点「聚义」招汉字兵，凑齐好汉字牌秒召九纹龙史进/武松/林冲/鲁智深',
      '局内「聚义豪赌」（差3必大吉听牌狙击金字）+ 四组双将合体绝技（少华龙蛇阵/野猪林断风雪）满屏清场',
      '2.5D 宋画水墨青石立体战场 + 忠义酒馆大漆金边 108 将十连聚义，评论区天然高互动',
    ],
    target_audience: '22–50 岁策略益智玩家、国风文化爱好者、汉字解谜/水浒塔防泛用户',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '已验证高留存与高单人产值，服务商渠道已持续出量，短视频达人蓝海红利期。',
    videos: [
      {
        id: 'sj_pure_raw_1080p',
        label: '【首选二创母带】纯实机高清 1080p 30fps 无水印无字幕原片（含原声）',
        badge: '无水印纯实机',
        resolution: '1080×1920 · 30fps',
        duration_hint: '15.8s · 11.1 MB',
        watermark_free: true,
        usage_tip: '100% 实机排字召史进/朱武、豪赌大吉、3 层玄雷 + 少华龙蛇阵满屏清场，无字幕无遮挡，达人二创防查重率最高！',
        url: `${CDN_BASE}/publishing/review/songjiang/v2/songjiang_pure_gameplay_1080x1920.mp4`,
      },
      {
        id: 'sj_ref_h1',
        label: '【S 级样片 v6】老梗钩子·摸鱼被老板抓包真香 → 棋盘排字召九纹龙',
        badge: '老板真香 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '18.4s · 14.3 MB',
        watermark_free: false,
        usage_tip: '前 4.8s 真人影视级「工位摸鱼被老板抓包反差真香」强钩子，秒切零抖动真机排字化将 + 玄雷清屏，请二创切勿搬运。',
        url: `${CDN_BASE}/publishing/review/songjiang/v3/songjiang_sgrade_h1_v4.mp4`,
      },
      {
        id: 'sj_ref_h2',
        label: '【S 级样片 v6】古营帐大将拍双金字炸雷火 → 3 层玄雷合体反杀',
        badge: '影视短剧 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.9s · 14.4 MB',
        watermark_free: false,
        usage_tip: '前 5.3s 影视级宋代大将拍桌爆雷电闪切真机 3 层玄雷 + 少华龙蛇阵清屏，留存与完播极高。',
        url: `${CDN_BASE}/publishing/review/songjiang/v3/songjiang_sgrade_h2_v4.mp4`,
      },
      {
        id: 'sj_bili_devlog_v7',
        label: '【B 站横屏 59s 开发实录 v7】把麻将听牌揉进宋画水墨塔防 + 少华龙蛇阵清屏 & 评论投票',
        badge: '16:9 横屏 DevLog',
        resolution: '1920×1080 · 30fps',
        duration_hint: '58.8s · 18.4 MB',
        watermark_free: false,
        usage_tip: '专供 B 站/中长视频 UP 主参考的深度机制拆解结构（麻将听牌博弈 × 汉字召好汉 × 少华龙蛇阵清屏 + 评论区合体技投票）。',
        url: `${CDN_BASE}/publishing/review/songjiang/bili_devlog_v7/songjiang_bili_devlog_v7.mp4`,
      },
      {
        id: 'sj_ref_h3',
        label: '【S 级样片 v6】千万别让对象碰 · 抢手机十连爆红金 → 桃花村宿命对决',
        badge: '情侣真香 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '18.9s · 15.1 MB',
        watermark_free: false,
        usage_tip: '前 5.5s 睡衣抢手机红金闪脸直切忠义酒馆 2×5 十连红金 + 桃花村宿命对决，极易在评论区起互动。',
        url: `${CDN_BASE}/publishing/review/songjiang/v3/songjiang_sgrade_h3_v4.mp4`,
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
    mp_task_title: '【45%-55%高变现王牌】水墨汉字拼好汉《营救宋江》题材稀缺评论率爆表，0前置纯CPS分成！',
  },
  {
    game_key: 'blackrosa',
    tier_badge: '人气畅销 · 暗黑水墨塔防',
    genre_tag: '汉字防御 · 暗黑水墨策略割草',
    one_liner: '以水墨汉字化作兵刃词条组合守城，冰火雷箭连携清屏，策略深度与解压爽感兼备。',
    selling_points: [
      '全工作室已实证的 CPS 吸金冠军，单用户广告价值与承接力极强',
      '黑底金墨高对比画风，在短视频信息流里极度吸睛、辨识度拉满',
      '快节奏汉字组词释放雷电/剑阵大招，爽感直击策略与肉鸽受众',
    ],
    target_audience: '18–45 岁男性为主策略/肉鸽/汉字脑洞玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '全工作室 CPS 实证单人变现最强产品之一，达人挂链出单效率最高。',
    videos: [
      {
        id: 'br_pure_raw_30fps',
        label: '【首选二创母带】纯实机高清 1080p 30fps 无水印无字幕原片（含原声）',
        badge: '无水印纯实机',
        resolution: '1080×1920 · 30fps',
        duration_hint: '15.8s · 12.7 MB',
        watermark_free: true,
        usage_tip: '直录第 38 波满屏魔潮 + 第 8 章关底 Boss 秒杀全过程（18 块三星金字火力全开），无字幕无遮挡，达人二创防查重率最高！',
        url: `${CDN_BASE}/publishing/review/blackrosa/v2/blackrosa_pure_gameplay_720x1280.mp4`,
      },
      {
        id: 'br_ref_h1',
        label: '【S 级样片 v6】地铁单手刷屏俩大哥看傻 → 38 波魔潮万箭穿云洗地',
        badge: '地铁大神 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '19.7s · 15.2 MB',
        watermark_free: false,
        usage_tip: '前 4.7s 地铁实拍乘客伸头看傻强钩子，秒切 38 波魔潮万箭穿云 + 紫轮九连杀，请自行二创切勿搬运。',
        url: `${CDN_BASE}/publishing/review/blackrosa/v3/blackrosa_sgrade_h1_v4.mp4`,
      },
      {
        id: 'br_ref_h2',
        label: '【S 级样片 v6】宣纸挥毫破次元炸出冰火 → 手把手「火贴水」3 秒秒 Boss',
        badge: '破次元特效 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '18.8s · 14.5 MB',
        watermark_free: false,
        usage_tip: '前 5.6s 实拍狼毫落纸炸出冰蓝寒霜+赤金烈焰，白闪无缝匹配真机「火贴水」冰火连爆与秒杀 Boss！',
        url: `${CDN_BASE}/publishing/review/blackrosa/v3/blackrosa_sgrade_h2_v4.mp4`,
      },
      {
        id: 'br_bili_devlog_v8',
        label: '【B 站横屏 58s 开发实录 v8】把汉字当炮弹装进炮台 + 18 格字阵连击 & 新词条评论投票',
        badge: '16:9 横屏 DevLog',
        resolution: '1920×1080 · 30fps',
        duration_hint: '58.2s · 60.5 MB',
        watermark_free: false,
        usage_tip: '专供 B 站/中长视频 UP 主参考的深度机制拆解结构（冰+火霜火清屏、万+箭金箭雨、无尽 38 波魔潮 + 评论区下版本双字合击投票）。',
        url: `${CDN_BASE}/publishing/review/blackrosa/bili_devlog_v8/blackrosa_bili_devlog_v8.mp4`,
      },
      {
        id: 'br_ref_h3',
        label: '【S 级样片 v6】咖啡馆兄弟嘴硬说无聊 → 看一眼抢手机真香九连杀',
        badge: '打脸真香 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.7s · 14.0 MB',
        watermark_free: false,
        usage_tip: '经典“朋友嘴硬不信 → 看一眼惊掉下巴抢手机”打脸老梗，无缝切入关底 Boss 爆烟花与风火紫轮九连杀。',
        url: `${CDN_BASE}/publishing/review/blackrosa/v3/blackrosa_sgrade_h3_v4.mp4`,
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
    mp_task_title: '【微信顶格45%已验爆单】暗黑水墨汉字塔防《墨字防线》高单产高转化，0前置纯CPS长线稳赚！',
  },
  {
    game_key: 'dresssort',
    tier_badge: '女性向主力 · 治愈收纳换装',
    genre_tag: '治愈换装整理 · 轻度解压消除',
    one_liner: '把乱糟糟的衣帽间一条条整理成高定礼服！治愈强迫症的换装收纳消除小游戏。',
    selling_points: [
      '精准切中女性/强迫症收纳解压大盘，小红书/视频号/抖音泛流极易爆',
      '每一关都是“从杂乱到整齐”的视觉治愈，完播率天然高',
      '已验证高单产变现模型，挂链转化顺滑',
    ],
    target_audience: '18–45 岁女性休闲用户、收纳整理/换装/强迫症解压受众',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '女性向治愈消除赛道常青树（全司百新变现 #2 ¥22+），小红书图文 + 视频号/抖音双端吃香。',
    videos: [
      {
        id: 'ds_pure_raw_30fps',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片（整理清列→拆盲盒→换装试穿）',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '16.4s · 4.9 MB',
        watermark_free: true,
        usage_tip: '100% 实机连贯录屏（同色归位清列 + 神秘礼盒拆出薄荷蝴蝶结裙 + 仙裙羽翼舞台试穿），含 47 轨原声效，达人配自己口播防查重率最高！',
        url: `${CDN_BASE}/publishing/review/dresssort/v8/dresssort_pure_30fps.mp4`,
      },
      {
        id: 'ds_sgrade_h1_v8',
        label: '【S 级爆款样片 v8】强迫症衣柜三连清屏 + 拆盒换高定仙裙（100 分配音成片）',
        badge: '强迫症治愈 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '15.3s · 10.7 MB',
        watermark_free: false,
        usage_tip: '0 秒直切衣架三连归位高潮，结尾自然引导微信搜《一裙又一裙》免下载即玩，供达人参考节奏切勿搬运。',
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
    mp_task_title: '【微信顶格45%女性向爆款】治愈衣帽间整理消除《一裙又一裙》强迫症必停滑，纯CPS零风险！',
  },
  {
    game_key: 'huahua',
    tier_badge: '治愈系主力 · 模拟合成经营',
    genre_tag: '治愈花艺合成 · 轻度模拟经营',
    one_liner: '在微信里开一家属于自己的治愈花店，合成百种鲜花装扮梦幻妙屋。',
    selling_points: [
      '全工作室每百新创收前二梯队，单用户价值非常扎实',
      '清新鲜花美术视觉，极适合小红书、女性向视频号治愈类达人',
    ],
    target_audience: '20–45 岁女性休闲/治愈模拟经营玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '高单产长线治愈赛道，用户留存稳健；微信+抖音双端均可挂 CPS。',
    videos: [
      {
        id: 'hh_pure_raw',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '16.5s · 3.6 MB',
        watermark_free: true,
        usage_tip: '无字幕无遮挡，含 7×9 鲜花合成、熟客订单交付与阳光玻璃花房展示，适合达人配治愈口播/BGM！',
        url: `${CDN_BASE}/publishing/review/huahua/v6/huahua_pure_30fps.mp4`,
      },
      {
        id: 'hh_ref_h1_v6',
        label: '【S 级爆款样片 v6】阳光花房花瓣实拍钩 + 鲜花合成装扮实机',
        badge: '实拍治愈钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '16.9s · 12.6 MB',
        watermark_free: false,
        usage_tip: '阳光花房花瓣飞舞实拍 3.5 秒开场 + 合成交单 + 粉色花屋装扮实机，切勿直接原片搬运。',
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
    mp_task_title: '【微信顶格45%高单产治愈】鲜花合成模拟经营《花花妙屋》画风温柔高留存，纯CPS长期分佣！',
  },
  {
    game_key: 'jiancai',
    tier_badge: '全民向主力 · 轻度解压消除',
    genre_tag: '魔性菜场扫荡 · 轻度消除解压',
    one_liner: '魔性上头的菜场大扫荡！全年龄通吃的高留存轻度解压小游戏。',
    selling_points: [
      '全工作室留存前二（次留超 10%），全年龄段上手即懂零门槛',
      '生活化菜市场题材极接地气，搞笑/生活类账号极易切入',
    ],
    target_audience: '25–55 岁全年龄段休闲消除与生活解压用户',
    recommended_shortvideo_pct: '微信官方 40%–45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '高次留泛流量池（全司次留第一 15.8%），适合生活/搞笑/摸鱼类达人批量起量。',
    videos: [
      {
        id: 'jc_pure_raw',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '16.5s · 4.2 MB',
        watermark_free: true,
        usage_tip: '含厨房升级、河沿早市翻菜扫荡连击与压箱尾货篓开宝，无字幕无遮挡，防查重率最高！',
        url: `${CDN_BASE}/publishing/review/jiancai/v6/jiancai_pure_30fps.mp4`,
      },
      {
        id: 'jc_ref_h1_v6',
        label: '【S 级爆款样片 v6】早市清菜实拍钩 + 河沿早市狂扫实机',
        badge: '实拍生活钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '16.2s · 10.1 MB',
        watermark_free: false,
        usage_tip: '早市生鲜摊实拍 3.4 秒开场 + 极速扫菜连击 + 厨房升级，适合生活搞笑达人参考剪辑节奏。',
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
    mp_task_title: '【40%-45%高留存泛流】全年龄魔性解压《扫荡菜场》上手零门槛留存超高，纯CPS分成！',
  },
  {
    game_key: 'hotpot',
    tier_badge: '人气常青 · 极速解压消除',
    genre_tag: 'Q 弹水果锅 · 三连捞取极速消除',
    one_liner: '五颜六色的 Q 弹水果满锅翻滚！眼疾手快三连捞出清锅，强迫症看了瞬间被治愈。',
    selling_points: [
      '全工作室活跃人数第一的泛用户解压爆款，上手 1 秒即懂零学习成本',
      '色彩鲜亮水彩果蔬质感 + 暴爽连击 x3 音效反馈，前 3 秒极度抓眼球',
      '自带每日限定与果切挑战，适合“测测你第几关会卡住”互动挑战型短视频',
    ],
    target_audience: '18–50 岁全年龄休闲消除与碎片解压人群',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '全司流量盘子最大的泛休闲游戏，微信官方纯 CPS 零门槛按活跃结算。',
    videos: [
      {
        id: 'hp_pure_raw',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '16.5s · 8.4 MB',
        watermark_free: true,
        usage_tip: '满屏高清 Q 弹水果锅实机连捞 + 暴爽连击 x3 实录，无字幕无遮挡，二创配音直接起飞！',
        url: `${CDN_BASE}/publishing/review/hotpot/v6/hotpot_pure_30fps.mp4`,
      },
      {
        id: 'hp_ref_h1_v6',
        label: '【S 级爆款样片 v6】果茶真香反转实拍钩 + 暴爽连击清锅实机',
        badge: '实拍真香钩 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '15.9s · 11.9 MB',
        watermark_free: false,
        usage_tip: '前 3.5 秒怀疑→真香实拍反转，紧接高节奏水果三连捞取清锅，适合泛娱乐/挑战类达人参考。',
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
    mp_task_title: '【45%-55%泛流爆量】Q弹水果锅三连解压《别捞水果》上手1秒即懂高转化，纯CPS零风险！',
  },
  {
    game_key: 'petTower',
    tier_badge: '策略进阶 · 国风转珠爬塔',
    genre_tag: '国风灵宠 · 7×6 自由转珠消除爬塔',
    one_liner: '爱玩经典自由转珠的看过来！一笔拉珠走位搓出 ×28.4 倍连击炸屏，收集山海国风灵宠一路爬通天塔。',
    selling_points: [
      '真自由拖拽转珠手感（7×6 大盘留足走位空间，双消/十字/五色倍率叠乘至 ×28.4 炸屏），转珠党一秒上手',
      '山海国风手绘灵宠（UR 雷纹玉蝉/剑舞破界斩等）收集进阶 + 五行克制通天塔肉鸽爬塔',
      '单用户变现扎实，免下载 3 分钟一局，小红书「经典转珠平替」实测播放放大 5–30 倍',
    ],
    target_audience: '18–40 岁转珠老玩家、国风萌宠收集与策略消除爬塔玩家',
    recommended_shortvideo_pct: '微信官方顶格 45%（+30天回流分成）',
    recommended_fuwu_pct: '30%–40%',
    incentive_note: '经典转珠平替 + 国风灵宠双钩子高转化（全司百新变现 #3 ¥19+），极适合小红书图文种草与策略/萌宠类短视频达人。',
    videos: [
      {
        id: 'pt_pure_raw_30fps',
        label: '【首选二创母带】纯实机高清 30fps 无水印无字幕原片（自由拉珠 6 连无双 ×9.65 爆伤）',
        badge: '无水印纯实机',
        resolution: '720×1280 · 30fps',
        duration_hint: '17.0s · 16.8 MB',
        watermark_free: true,
        usage_tip: '100% 实机 10 步丝滑自由走珠 + 4 连击齐射清波 + UR 焚天魔将全排化火 + 6 连无双 ×9.65（14,615 爆伤），含 55 轨原声效，转珠/手游测评达人二创首选！',
        url: `${CDN_BASE}/publishing/review/petTower/v8/pettower_pure_30fps.mp4`,
      },
      {
        id: 'pt_sgrade_h1_v8',
        label: '【S 级爆款样片 v8】一笔自由拉珠 6 连无双清屏 + UR 神兽大招（100 分配音成片）',
        badge: '经典转珠平替 · 100分',
        resolution: '1080×1920 · 30fps',
        duration_hint: '17.0s · 14.0 MB',
        watermark_free: false,
        usage_tip: '0 秒直切高能转珠连击与 UR 灵宠齐射，结尾口播微信搜《灵宠消消塔》免下载直玩，供达人参考剪辑切勿直接搬运。',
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
    mp_task_title: '【微信顶格45%高单产转珠萌宠】7×6 自由转珠爬塔《灵宠消消塔》老转珠党必停滑，纯CPS零风险！',
  },
];

const SEED_MAP = new Map<string, CreatorKitSeedEntry>(
  CREATOR_KIT_SEEDS.map((entry) => [entry.game_key, entry]),
);

export function listPublicCreatorKitCatalog(): PublicCreatorKitIndexItem[] {
  return CREATOR_KIT_SEEDS.map((seed) => {
    const desc = getGameDescriptor(seed.game_key);
    const horizontalCover = seed.images.find((img) => {
      const m = img.aspect.match(/(\d+)\s*[×x]\s*(\d+)/i);
      return m ? Number(m[1]) > Number(m[2]) : false;
    });
    const coverUrl = horizontalCover?.url || seed.images[0]?.url || '';
    return {
      game_key: seed.game_key,
      display_name: desc?.displayName || seed.game_key,
      genre_tag: seed.genre_tag,
      tier_badge: seed.tier_badge,
      recommended_shortvideo_pct: seed.recommended_shortvideo_pct,
      video_count: seed.videos.length,
      image_count: seed.images.length,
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
      live_public_account_open: pa ? Boolean(pa.open) : null,
      live_public_account_reg_pct: pa ? Number(pa.reg_pct || 0) : null,
      incentive_note: seed.incentive_note,
    },
    videos: seed.videos.map((v) => ({ ...v })),
    images: seed.images.map((img) => ({ ...img })),
    gift_codes: seed.gift_codes.map((gc) => ({ ...gc })),
    scripts: seed.scripts.map((s) => ({ ...s, tags: [...s.tags] })),
    compliance_rules: [...DEFAULT_COMPLIANCE_RULES],
    mp_task_template: {
      task_title: seed.mp_task_title,
      recommended_commission: seed.recommended_shortvideo_pct,
      creator_brief: [
        `【游戏名称】${displayName}（微信搜一搜直达，AppID：${appId || '待补充'}）`,
        `【核心卖点】${seed.one_liner}`,
        `【官方达人自助领料站（无水印实机素材 + 防查重爆款脚本 + 专属福利口令）】${publicUrl}`,
        '【合作底线】请使用无水印纯实机素材二创配音/剪辑（视频 ≥ 10 秒并挂载官方小游戏组件），严禁搬运原片及虚假红包诱导。',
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
