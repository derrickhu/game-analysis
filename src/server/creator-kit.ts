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
  script_count: number;
  icon_path: string;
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
    tier_badge: 'S 级首推 · 新游冲榜高分佣',
    genre_tag: '国风 Q 萌水浒 · 肉鸽割草塔防',
    one_liner: '免下载点开即玩！把 32 位水浒好汉做成 Q 萌手办，单手一拖二合升星、3 秒满屏清场超级解压。',
    selling_points: [
      '前 3 秒视觉冲击极强：密密麻麻官军压境 → 满星武松/花荣/扈三娘大招 3 秒清屏',
      '操作零门槛：单手大拇指拖同名好汉即可二合升星，地铁/午休 2 分钟打完一局',
      '全手绘 Q 萌水浒手办画风，区别于换皮页游风，评论区天然爱讨论“想看哪位好汉”',
      '新游冲榜期给足达人让利空间，视频号/抖音/小红书/B 站多垂类均易起量',
    ],
    target_audience: '20–45 岁通勤摸鱼打工人、休闲割草塔防爱好者、国风水浒/轻喜剧受众',
    recommended_shortvideo_pct: '50%–60%（新游冷启高返阶梯）',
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
    tier_badge: 'T1 王牌印钞 · 高留存高变现',
    genre_tag: '宋画水墨 · 汉字拼好汉策略塔防',
    one_liner: '花炊饼招汉字兵、凑字召唤108位梁山好汉！还有「聚义豪赌·差3必大吉」与「少华龙蛇阵」双将合体清屏！',
    selling_points: [
      '题材极度差异化：花炊饼点「聚义」招汉字兵，凑齐好汉字牌秒召九纹龙史进/武松/林冲/鲁智深',
      '局内「聚义豪赌」（差3必大吉听牌狙击金字）+ 四组双将合体绝技（少华龙蛇阵/野猪林断风雪）满屏清场',
      '2.5D 宋画水墨青石立体战场 + 忠义酒馆大漆金边 108 将十连聚义，评论区天然高互动',
    ],
    target_audience: '22–50 岁策略益智玩家、国风文化爱好者、汉字解谜/水浒塔防泛用户',
    recommended_shortvideo_pct: '45%–55%',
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
    tier_badge: 'T1 CPS 冠军 · 已验证高 eCPM',
    genre_tag: '汉字防御 · 暗黑水墨策略割草',
    one_liner: '汉字化作刀剑守城！高燃暗黑水墨汉字塔防，已验证全工作室最高 CPS 跑量与高单人产值。',
    selling_points: [
      '全工作室已实证的 CPS 吸金冠军，单用户广告价值与承接力极强',
      '黑底金墨高对比画风，在短视频信息流里极度吸睛、辨识度拉满',
      '快节奏汉字组词释放雷电/剑阵大招，爽感直击策略与肉鸽受众',
    ],
    target_audience: '18–45 岁男性为主策略/肉鸽/汉字脑洞玩家',
    recommended_shortvideo_pct: '45%–55%',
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
    mp_task_title: '【45%-55%已验爆单】暗黑水墨汉字塔防《墨字防线》高单产高转化，0前置纯CPS长线稳赚！',
  },
  {
    game_key: 'dresssort',
    tier_badge: 'T1 女性向主力 · 高转化治愈消除',
    genre_tag: '治愈换装整理 · 轻度解压消除',
    one_liner: '把乱糟糟的衣帽间一条条整理成高定礼服！治愈强迫症的换装收纳消除小游戏。',
    selling_points: [
      '精准切中女性/强迫症收纳解压大盘，小红书/视频号/抖音泛流极易爆',
      '每一关都是“从杂乱到整齐”的视觉治愈，完播率天然高',
      '已验证高单产变现模型，挂链转化顺滑',
    ],
    target_audience: '18–45 岁女性休闲用户、收纳整理/换装/强迫症解压受众',
    recommended_shortvideo_pct: '45%–55%',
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
    mp_task_title: '【45%-55%女性向爆款】治愈衣帽间整理消除《一裙又一裙》强迫症必停滑，纯CPS零风险！',
  },
  {
    game_key: 'huahua',
    tier_badge: 'T1 高单产治愈 · 花店模拟合成',
    genre_tag: '治愈花艺合成 · 轻度模拟经营',
    one_liner: '在微信里开一家属于自己的治愈花店，合成百种鲜花装扮梦幻妙屋。',
    selling_points: [
      '全工作室每百新创收前二梯队，单用户价值非常扎实',
      '清新鲜花美术视觉，极适合小红书、女性向视频号治愈类达人',
    ],
    target_audience: '20–45 岁女性休闲/治愈模拟经营玩家',
    recommended_shortvideo_pct: '45%–55%',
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
    mp_task_title: '【45%-55%高单产治愈】鲜花合成模拟经营《花花妙屋》画风温柔高留存，纯CPS长期分佣！',
  },
  {
    game_key: 'jiancai',
    tier_badge: 'T1 高留存泛流 · 全民解压清场',
    genre_tag: '魔性菜场扫荡 · 轻度消除解压',
    one_liner: '魔性上头的菜场大扫荡！全年龄通吃的高留存轻度解压小游戏。',
    selling_points: [
      '全工作室留存前二（次留超 10%），全年龄段上手即懂零门槛',
      '生活化菜市场题材极接地气，搞笑/生活类账号极易切入',
    ],
    target_audience: '25–55 岁全年龄段休闲消除与生活解压用户',
    recommended_shortvideo_pct: '40%–50%',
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
    mp_task_title: '【40%-50%高留存泛流】全年龄魔性解压《扫荡菜场》上手零门槛留存超高，纯CPS分成！',
  },
  {
    game_key: 'hotpot',
    tier_badge: 'T1 全司 WAU 第一 · 极速解压消除',
    genre_tag: 'Q 弹水果锅 · 三连捞取极速消除',
    one_liner: '五颜六色的 Q 弹水果满锅翻滚！眼疾手快三连捞出清锅，强迫症看了瞬间被治愈。',
    selling_points: [
      '全工作室活跃人数第一的泛用户解压爆款，上手 1 秒即懂零学习成本',
      '色彩鲜亮水彩果蔬质感 + 暴爽连击 x3 音效反馈，前 3 秒极度抓眼球',
      '自带每日限定与果切挑战，适合“测测你第几关会卡住”互动挑战型短视频',
    ],
    target_audience: '18–50 岁全年龄休闲消除与碎片解压人群',
    recommended_shortvideo_pct: '45%–55%',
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
    tier_badge: 'T1 萌宠高单产 · 自由转珠爬塔',
    genre_tag: '国风灵宠 · 7×6 自由转珠消除爬塔',
    one_liner: '爱玩经典自由转珠的看过来！一笔拉珠走位搓出 ×28.4 倍连击炸屏，收集山海国风灵宠一路爬通天塔。',
    selling_points: [
      '真自由拖拽转珠手感（7×6 大盘留足走位空间，双消/十字/五色倍率叠乘至 ×28.4 炸屏），转珠党一秒上手',
      '山海国风手绘灵宠（UR 雷纹玉蝉/剑舞破界斩等）收集进阶 + 五行克制通天塔肉鸽爬塔',
      '单用户变现扎实，免下载 3 分钟一局，小红书「经典转珠平替」实测播放放大 5–30 倍',
    ],
    target_audience: '18–40 岁转珠老玩家、国风萌宠收集与策略消除爬塔玩家',
    recommended_shortvideo_pct: '45%–55%',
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
    mp_task_title: '【45%-55%高单产转珠萌宠】7×6 自由转珠爬塔《灵宠消消塔》老转珠党必停滑，纯CPS零风险！',
  },
];

const SEED_MAP = new Map<string, CreatorKitSeedEntry>(
  CREATOR_KIT_SEEDS.map((entry) => [entry.game_key, entry]),
);

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function listPublicCreatorKitCatalog(): PublicCreatorKitIndexItem[] {
  return CREATOR_KIT_SEEDS.map((seed) => {
    const desc = getGameDescriptor(seed.game_key);
    return {
      game_key: seed.game_key,
      display_name: desc?.displayName || seed.game_key,
      genre_tag: seed.genre_tag,
      tier_badge: seed.tier_badge,
      recommended_shortvideo_pct: seed.recommended_shortvideo_pct,
      video_count: seed.videos.length,
      script_count: seed.scripts.length,
      icon_path: `/game-icons/${seed.game_key}.png`,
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
  const prefix = basePrefix.endsWith('/') ? basePrefix.slice(0, -1) : basePrefix;
  const personas = Array.from(
    new Map(payload.scripts.map((s) => [s.persona_key, s.persona_label])).entries(),
  );

  const switcherHtml = catalog
    .map((item) => {
      const active = item.game_key === payload.game_key;
      return `<a class="game-pill${active ? ' active' : ''}" href="${escapeHtml(prefix)}/creator-kit/${escapeHtml(item.game_key)}">
        <img src="${escapeHtml(prefix + item.icon_path)}" alt="" onerror="this.style.display='none'" />
        <span>${escapeHtml(item.display_name)}</span>
      </a>`;
    })
    .join('');

  const sellingPointsHtml = payload.selling_points
    .map((pt) => `<li><span class="dot">✦</span><span>${escapeHtml(pt)}</span></li>`)
    .join('');

  const videosHtml = payload.videos.length
    ? payload.videos
        .map(
          (v) => `
      <div class="media-card">
        <div class="media-head">
          <span class="badge ${v.watermark_free ? 'badge-emerald' : 'badge-indigo'}">${escapeHtml(v.badge)}</span>
          <span class="meta">${escapeHtml(v.resolution)} · ${escapeHtml(v.duration_hint)}</span>
        </div>
        <h4>${escapeHtml(v.label)}</h4>
        <p class="tip">${escapeHtml(v.usage_tip)}</p>
        <div class="video-wrap">
          <video controls playsinline preload="metadata" src="${escapeHtml(v.url)}"></video>
        </div>
        <div class="btn-row">
          <a class="btn btn-primary" href="${escapeHtml(v.url)}" download target="_blank" rel="noopener">⬇ 下载高清原片</a>
          <button class="btn btn-ghost" type="button" data-copy="${escapeHtml(v.url)}">🔗 复制下载直链</button>
        </div>
      </div>`,
        )
        .join('')
    : `<div class="empty-box">
        <p>🎬 <strong>《${escapeHtml(payload.display_name)}》无水印 30fps 实机母带</strong> 正在由 AI 剪辑工坊批量压制上传中。</p>
        <p class="tip">达人目前可直接微信搜「<strong>${escapeHtml(payload.wechat_search_name)}</strong>」手机录屏 15 秒实机画面，配合下方防查重脚本即可立刻发片拿高分佣！</p>
      </div>`;

  const imagesHtml = payload.images.length
    ? `<div class="section">
        <div class="section-head">
          <h2>🖼️ 高清封面与实机视觉图</h2>
          <span class="muted">适合小红书图文封面、视频封面与置顶展示</span>
        </div>
        <div class="img-grid">
          ${payload.images
            .map(
              (img) => `
            <div class="img-card">
              <img src="${escapeHtml(img.url)}" alt="${escapeHtml(img.label)}" loading="lazy" />
              <div class="img-foot">
                <div>
                  <div class="img-title">${escapeHtml(img.label)}</div>
                  <div class="meta">${escapeHtml(img.aspect)}</div>
                </div>
                <a class="btn btn-mini" href="${escapeHtml(img.url)}" download target="_blank" rel="noopener">下载</a>
              </div>
            </div>`,
            )
            .join('')}
        </div>
      </div>`
    : '';

  const giftCodesHtml = payload.gift_codes.length
    ? `<div class="section">
        <div class="section-head">
          <h2>🎁 玩家专属福利口令（显著拉高评论与搜一搜转化）</h2>
          <span class="muted">口令已在线上版本生效，达人可放视频结尾或置顶首评</span>
        </div>
        <div class="code-grid">
          ${payload.gift_codes
            .map(
              (gc) => `
            <div class="code-card">
              <div class="code-top">
                <span class="code-val">${escapeHtml(gc.code)}</span>
                <button class="btn btn-mini" type="button" data-copy="${escapeHtml(gc.code)}">复制口令</button>
              </div>
              <div class="code-channel">${escapeHtml(gc.channel_hint)}</div>
              <div class="code-reward">礼包：${escapeHtml(gc.reward_desc)}</div>
              <div class="meta">兑换：${escapeHtml(gc.redeem_path)}</div>
            </div>`,
            )
            .join('')}
        </div>
      </div>`
    : '';

  const personaTabsHtml =
    personas.length > 1
      ? `<div class="filter-bar">
          <button class="filter-btn active" type="button" data-persona="all">全部脚本 (${payload.scripts.length})</button>
          ${personas
            .map(
              ([k, label]) =>
                `<button class="filter-btn" type="button" data-persona="${escapeHtml(k)}">${escapeHtml(label)}</button>`,
            )
            .join('')}
        </div>`
      : '';

  const scriptsHtml = payload.scripts
    .map((s) => {
      const fullCopy = [
        `【标题参考】${s.title}`,
        `【0–3 秒开场钩子】${s.hook_0_3s}`,
        `【4–12 秒实机核心】${s.body_4_12s}`,
        `【13–18 秒转化落版】${s.cta_13_18s}`,
        s.recommended_code ? `【推荐置顶口令】${s.recommended_code}` : '',
        `【推荐话题】${s.tags.map((t) => `#${t}`).join(' ')}`,
      ]
        .filter(Boolean)
        .join('\n');

      return `
      <article class="script-card" data-persona="${escapeHtml(s.persona_key)}">
        <div class="script-top">
          <div class="script-badges">
            <span class="badge badge-amber">${escapeHtml(s.id)}</span>
            <span class="badge badge-slate">${escapeHtml(s.persona_label)}</span>
            ${s.recommended_code ? `<span class="badge badge-emerald">口令 ${escapeHtml(s.recommended_code)}</span>` : ''}
          </div>
          <button class="btn btn-mini btn-primary" type="button" data-copy="${escapeHtml(fullCopy)}">📋 一键复制脚本</button>
        </div>
        <h3>${escapeHtml(s.title)}</h3>
        <div class="beat"><strong>0–3s 黄金钩子：</strong>${escapeHtml(s.hook_0_3s)}</div>
        <div class="beat"><strong>4–12s 实机核心：</strong>${escapeHtml(s.body_4_12s)}</div>
        <div class="beat"><strong>13–18s 转化落版：</strong>${escapeHtml(s.cta_13_18s)}</div>
        <div class="tags">${s.tags.map((t) => `<span>#${escapeHtml(t)}</span>`).join('')}</div>
      </article>`;
    })
    .join('');

  const liveSvLabel =
    payload.commission.live_shortvideo_open && (payload.commission.live_shortvideo_reg_pct || 0) > 0
      ? `线上短视频 CPS：${payload.commission.live_shortvideo_reg_pct}%`
      : `推荐阶梯政策：${payload.commission.recommended_shortvideo_pct}`;

  const complianceHtml = payload.compliance_rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('');

  const contact = partnerContact || null;
  const contactChannels: string[] = [];
  if (contact?.wechat_id) {
    contactChannels.push(
      `<button class="btn btn-primary" type="button" data-copy="${escapeHtml(contact.wechat_id)}">💬 复制商务微信：${escapeHtml(contact.wechat_id)}</button>`,
    );
  }
  if (contact?.contact_phone) {
    contactChannels.push(
      `<button class="btn btn-ghost" type="button" data-copy="${escapeHtml(contact.contact_phone)}">📞 商务电话：${escapeHtml(contact.contact_phone)}</button>`,
    );
  }
  if (contact?.contact_email) {
    contactChannels.push(
      `<button class="btn btn-ghost" type="button" data-copy="${escapeHtml(contact.contact_email)}">✉️ 商务邮箱：${escapeHtml(contact.contact_email)}</button>`,
    );
  }
  const bdCardHtml = `
    <section class="section">
      <div class="bd-grid">
        <div class="bd-card">
          <div class="badge badge-emerald" style="margin-bottom:8px;">3 步零押金开赚流程（无需提前签约）</div>
          <h2 style="margin:0 0 10px;font-size:17px;">🎬 达人怎么挂载 & 怎么收钱？</h2>
          <ol class="step-list">
            <li><strong>领料二创（5 分钟）</strong>：下载上方 <code>30fps 无水印纯实机母带</code>，套用下方防查重脚本配自己口播/字幕。</li>
            <li><strong>官方任务广场一键挂载</strong>：在微信「视频号助手 → 创作者变现 → 小游戏推广计划」或抖音「游戏发行人计划」搜<strong>《${escapeHtml(payload.display_name)}》</strong>挂载小游戏组件即可发布。</li>
            <li><strong>官方次日自动结算</strong>：收益由微信/抖音官方按玩家有效活跃自动结算至本人零钱（0 押金、0 账期扯皮）；爆款冲量 / MCN 批量包游联系右侧商务开 <strong>50%–60% 高佣白名单</strong>。</li>
          </ol>
        </div>
        <div class="bd-card bd-card-accent">
          <div class="badge badge-amber" style="margin-bottom:8px;">🤝 官方直联 · 达人找到谁？</div>
          <h2 style="margin:0 0 6px;font-size:17px;">${escapeHtml(contact?.studio_name || '幸运呱科技 · 官方发行商务')}</h2>
          <div class="meta" style="margin-bottom:8px;">对接人：<strong>${escapeHtml(contact?.contact_name || '幸运呱官方达人对接')}</strong> · ${escapeHtml(contact?.response_sla || '工作日 2 小时内对接高佣白名单')}</div>
          <p class="tip" style="color:#d1fae5;margin-bottom:12px;">${escapeHtml(contact?.cooperate_note || '单条破 10 万播、高产垂类达人或 MCN 机构打包推多款，可直联商务申请 50%–60% 高佣白名单、定制实机片段与新游优先抢跑权。')}</p>
          ${
            contactChannels.length > 0
              ? `<div class="btn-row">${contactChannels.join('')}</div>`
              : `<div class="tip" style="padding:8px 10px;border-radius:8px;background:rgba(16,185,129,0.12);border:1px solid rgba(46,204,122,0.3);color:#a7f3d0;">👇 在下方 10 秒登记您的微信号/主页 ID，提交即直达幸运呱发行部 CRM，商务 2 小时内主动加您对接高佣白名单！</div>`
          }
        </div>
      </div>
    </section>`;

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(payload.display_name)} · 官方达人自助领料站 | 幸运呱科技</title>
  <link rel="icon" href="${escapeHtml(prefix)}/brand/favicon.svg" type="image/svg+xml" />
  <style>
    :root {
      --bg: #081210;
      --card: #10201c;
      --card-2: #152924;
      --border: rgba(46, 204, 122, 0.22);
      --text: #ecfdf5;
      --muted: #94b8ac;
      --emerald: #2ecc7a;
      --amber: #f59e0b;
      --indigo: #818cf8;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", Arial, sans-serif;
      background: radial-gradient(circle at top right, rgba(46, 204, 122, 0.14), transparent 42%), var(--bg);
      color: var(--text);
      line-height: 1.6;
    }
    a { color: inherit; text-decoration: none; }
    .container { max-width: 1080px; margin: 0 auto; padding: 20px 16px 64px; }
    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 12px 16px; border-radius: 14px; background: rgba(16, 32, 28, 0.88);
      border: 1px solid var(--border); margin-bottom: 16px; flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 15px; }
    .brand img { width: 28px; height: 28px; border-radius: 7px; }
    .brand small { color: var(--emerald); font-weight: 500; font-size: 12px; display: block; }
    .game-switcher { display: flex; gap: 8px; overflow-x: auto; padding-bottom: 6px; margin-bottom: 18px; }
    .game-pill {
      display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: 999px;
      background: var(--card); border: 1px solid rgba(255,255,255,0.08); font-size: 13px; white-space: nowrap;
      transition: all .15s ease;
    }
    .game-pill img { width: 20px; height: 20px; border-radius: 5px; object-fit: cover; }
    .game-pill.active { background: rgba(46, 204, 122, 0.18); border-color: var(--emerald); color: #fff; font-weight: 600; }
    .hero {
      background: linear-gradient(135deg, rgba(16, 39, 33, 0.96), rgba(14, 24, 34, 0.94));
      border: 1px solid var(--border); border-radius: 18px; padding: 22px; margin-bottom: 22px;
    }
    .hero-top { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
    .hero-icon { width: 72px; height: 72px; border-radius: 16px; object-fit: cover; border: 2px solid rgba(46,204,122,0.45); flex-shrink: 0; }
    .hero-main { flex: 1; min-width: 240px; }
    .hero h1 { margin: 4px 0 6px; font-size: 24px; line-height: 1.25; }
    .hero-sub { color: var(--muted); font-size: 14px; margin: 0 0 12px; }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
    .badge { display: inline-flex; align-items: center; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge-emerald { background: rgba(46, 204, 122, 0.18); color: #6ee7b7; border: 1px solid rgba(46, 204, 122, 0.35); }
    .badge-amber { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.35); }
    .badge-indigo { background: rgba(129, 140, 248, 0.18); color: #c7d2fe; border: 1px solid rgba(129, 140, 248, 0.35); }
    .badge-slate { background: rgba(148, 184, 172, 0.14); color: #cbd5e1; border: 1px solid rgba(148, 184, 172, 0.22); }
    .points { list-style: none; padding: 0; margin: 14px 0 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 8px; }
    .points li { display: flex; gap: 8px; font-size: 13px; color: #d1fae5; background: rgba(255,255,255,0.03); padding: 9px 11px; border-radius: 10px; }
    .points .dot { color: var(--emerald); flex-shrink: 0; }
    .policy-bar {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 10px;
      margin-top: 16px; padding-top: 16px; border-top: 1px solid rgba(255,255,255,0.08);
    }
    .policy-item { background: rgba(0,0,0,0.22); border-radius: 10px; padding: 10px 12px; }
    .policy-item .k { font-size: 11px; color: var(--muted); }
    .policy-item .v { font-size: 14px; font-weight: 700; color: #fff; margin-top: 2px; }
    .section { margin-top: 24px; }
    .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .section-head h2 { margin: 0; font-size: 18px; }
    .muted, .meta { color: var(--muted); font-size: 12px; }
    .media-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
    .media-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
    .media-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .media-card h4 { margin: 0; font-size: 15px; }
    .tip { margin: 0; font-size: 12px; color: var(--muted); }
    .video-wrap { background: #000; border-radius: 10px; overflow: hidden; display: flex; justify-content: center; }
    .video-wrap video { width: 100%; max-height: 360px; display: block; }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 13px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer;
      border: 1px solid transparent; transition: opacity .15s;
    }
    .btn:hover { opacity: 0.9; }
    .btn-primary { background: var(--emerald); color: #052014; }
    .btn-ghost { background: rgba(255,255,255,0.06); color: var(--text); border-color: rgba(255,255,255,0.14); }
    .btn-mini { padding: 5px 10px; font-size: 12px; background: rgba(46,204,122,0.16); color: #a7f3d0; border: 1px solid rgba(46,204,122,0.3); }
    .btn-mini.btn-primary { background: var(--emerald); color: #052014; border-color: transparent; }
    .img-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
    .img-card { background: var(--card); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; overflow: hidden; }
    .img-card img { width: 100%; height: 220px; object-fit: cover; display: block; background: #040908; }
    .img-foot { padding: 10px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .img-title { font-size: 13px; font-weight: 600; }
    .code-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .code-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 12px; }
    .code-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .code-val { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 18px; font-weight: 800; color: var(--emerald); letter-spacing: 0.5px; }
    .code-channel { font-size: 12px; color: #fcd34d; margin-top: 4px; }
    .code-reward { font-size: 13px; margin-top: 4px; }
    .filter-bar { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
    .filter-btn {
      padding: 6px 12px; border-radius: 999px; border: 1px solid rgba(255,255,255,0.12);
      background: var(--card); color: var(--muted); font-size: 12px; cursor: pointer;
    }
    .filter-btn.active { background: rgba(46,204,122,0.18); border-color: var(--emerald); color: #fff; font-weight: 600; }
    .script-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 12px; }
    .script-card { background: var(--card); border: 1px solid rgba(255,255,255,0.09); border-radius: 14px; padding: 14px; display: flex; flex-direction: column; gap: 8px; }
    .script-top { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
    .script-badges { display: flex; gap: 6px; flex-wrap: wrap; }
    .script-card h3 { margin: 2px 0; font-size: 15px; line-height: 1.4; }
    .beat { font-size: 13px; color: #d1fae5; background: rgba(0,0,0,0.2); padding: 8px 10px; border-radius: 8px; }
    .beat strong { color: #6ee7b7; }
    .tags { display: flex; gap: 6px; flex-wrap: wrap; font-size: 12px; color: #93c5fd; }
    .empty-box { background: var(--card); border: 1px dashed var(--border); border-radius: 14px; padding: 18px; }
    .rules-box { background: var(--card-2); border: 1px solid rgba(245,158,11,0.3); border-radius: 14px; padding: 16px 18px; }
    .rules-box ol { margin: 8px 0 0; padding-left: 18px; font-size: 13px; color: #e2e8f0; }
    .rules-box li { margin-bottom: 6px; }
    .bd-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
    .bd-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; }
    .bd-card-accent { background: linear-gradient(135deg, rgba(16, 42, 34, 0.96), rgba(15, 23, 42, 0.92)); border-color: rgba(245, 158, 11, 0.42); }
    .step-list { margin: 0; padding-left: 18px; font-size: 13px; color: #d1fae5; }
    .step-list li { margin-bottom: 7px; }
    .step-list code { background: rgba(46,204,122,0.16); color: #a7f3d0; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
    .toast {
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
      background: #059669; color: #fff; padding: 10px 18px; border-radius: 999px;
      font-size: 13px; font-weight: 600; box-shadow: 0 10px 30px rgba(0,0,0,0.45);
      opacity: 0; pointer-events: none; transition: opacity .2s ease; z-index: 99;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="container">
    <header class="topbar">
      <a class="brand" href="${escapeHtml(prefix)}/creator-kit">
        <img src="${escapeHtml(prefix)}/brand/favicon.svg" alt="" onerror="this.style.display='none'" />
        <div>
          幸运呱科技 · 官方小游戏达人自助领料站
          <small>0 押金纯 CPS 高分成 · 无水印 30fps 实机母带 + 防查重爆款脚本（点此返回全部 8 款总站）</small>
        </div>
      </a>
      <span class="badge badge-emerald">微信游戏发行人计划 / 抖音发行人 通用</span>
    </header>

    <nav class="game-switcher" aria-label="选择推广游戏">${switcherHtml}</nav>

    <section class="hero">
      <div class="hero-top">
        <img class="hero-icon" src="${escapeHtml(prefix + payload.icon_path)}" alt="${escapeHtml(payload.display_name)}" onerror="this.style.display='none'" />
        <div class="hero-main">
          <div class="badges">
            <span class="badge badge-amber">${escapeHtml(payload.tier_badge)}</span>
            <span class="badge badge-indigo">${escapeHtml(payload.genre_tag)}</span>
            <span class="badge badge-emerald">${escapeHtml(liveSvLabel)}</span>
          </div>
          <h1>《${escapeHtml(payload.display_name)}》达人爆款合作包</h1>
          <p class="hero-sub">${escapeHtml(payload.one_liner)}</p>
          <div class="btn-row">
            <button class="btn btn-primary" type="button" data-copy="${escapeHtml(payload.wechat_search_name)}">📋 复制小游戏名称</button>
            ${payload.wechat_app_id ? `<button class="btn btn-ghost" type="button" data-copy="${escapeHtml(payload.wechat_app_id)}">复制 AppID：${escapeHtml(payload.wechat_app_id)}</button>` : ''}
          </div>
        </div>
      </div>

      <ul class="points">${sellingPointsHtml}</ul>

      <div class="policy-bar">
        <div class="policy-item">
          <div class="k">结算模式</div>
          <div class="v">0 押金纯 CPS 分成</div>
        </div>
        <div class="policy-item">
          <div class="k">短视频达人目标分佣</div>
          <div class="v">${escapeHtml(payload.commission.recommended_shortvideo_pct)}</div>
        </div>
        <div class="policy-item">
          <div class="k">目标受众画像</div>
          <div class="v" style="font-size:13px;font-weight:500;">${escapeHtml(payload.target_audience)}</div>
        </div>
      </div>
    </section>

    <section class="section">
      <div class="section-head">
        <h2>🎬 无水印高清实机素材 & 参考样片</h2>
        <span class="muted">直接下载无水印纯实机母带配音二创，5 分钟出一条 100% 原创高转化视频</span>
      </div>
      <div class="media-grid">${videosHtml}</div>
    </section>

    ${imagesHtml}
    ${giftCodesHtml}

    <section class="section">
      <div class="section-head">
        <h2>📝 防查重多垂类达人脚本库（${payload.scripts.length} 套 · 一键复制）</h2>
        <span class="muted">不同开场钩子、人设与情绪反转，天然规避平台查重</span>
      </div>
      ${personaTabsHtml}
      <div class="script-grid" id="scriptGrid">${scriptsHtml}</div>
    </section>

    ${bdCardHtml}

    <section class="section">
      <div class="rules-box" style="border-color:rgba(16,185,129,0.4);background:linear-gradient(135deg,rgba(6,78,59,0.28),rgba(15,23,42,0.85));">
        <div class="section-head" style="margin-bottom:10px;">
          <h2 style="margin:0;font-size:17px;">🤝 10 秒自助领单 · 登记高佣白名单（0 押金纯 CPS）</h2>
          <span class="muted">留个账号昵称与微信/主页号，提交即登记到幸运呱官方合作库，高产达人直通 45%–50% 阶梯分佣</span>
        </div>
        <form id="creatorClaimForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px;align-items:end;">
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
            <span>主发平台</span>
            <select name="platform" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#f8fafc;padding:0 10px;">
              <option value="wx_channels">微信视频号（CPS 直挂）</option>
              <option value="douyin">抖音（发行人计划）</option>
              <option value="kuaishou">快手创作者</option>
              <option value="xiaohongshu">小红书创作号</option>
              <option value="bilibili">B 站 UP 主</option>
            </select>
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
            <span>您的账号昵称 *</span>
            <input name="creator_name" required maxlength="48" placeholder="例如：阿明爱玩小游戏" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#f8fafc;padding:0 10px;" />
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
            <span>微信号 / 达人主页 ID *</span>
            <input name="contact_handle" required maxlength="80" placeholder="方便对接高佣任务与新游优先体验" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#f8fafc;padding:0 10px;" />
          </label>
          <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
            <span>当前粉量区间</span>
            <select name="follower_tier" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0f172a;color:#f8fafc;padding:0 10px;">
              <option value="0-1千（新号冷启）">0-1千（新号冷启）</option>
              <option value="1千-1万（潜力腰尾）" selected>1千-1万（潜力腰尾）</option>
              <option value="1万-10万（垂直中腰）">1万-10万（垂直中腰）</option>
              <option value="10万+（头部/机构MCN）">10万+（头部/机构MCN）</option>
            </select>
          </label>
          <button id="claimSubmitBtn" class="btn btn-primary" type="submit" style="height:36px;justify-content:center;">🚀 一键报名领单</button>
        </form>
        <div id="claimFeedback" style="margin-top:8px;font-size:13px;color:#6ee7b7;min-height:18px;"></div>
      </div>
    </section>

    <section class="section">
      <div class="rules-box">
        <h2 style="margin:0;font-size:16px;">🛡️ 平台挂载与防限流底线</h2>
        <ol>${complianceHtml}</ol>
      </div>
    </section>
  </div>

  <div class="toast" id="toast">已复制到剪贴板</div>

  <script>
    (function () {
      var toast = document.getElementById('toast');
      var timer = null;
      function showToast(msg) {
        toast.textContent = msg || '已复制到剪贴板';
        toast.classList.add('show');
        clearTimeout(timer);
        timer = setTimeout(function () { toast.classList.remove('show'); }, 1800);
      }
      function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { showToast('✅ 已复制，可直接粘贴使用'); }).catch(function () { fallbackCopy(text); });
        } else {
          fallbackCopy(text);
        }
      }
      function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); showToast('✅ 已复制，可直接粘贴使用'); } catch (e) { showToast('请长按手动复制'); }
        document.body.removeChild(ta);
      }
      document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-copy]');
        if (btn) {
          copyText(btn.getAttribute('data-copy') || '');
          return;
        }
        var fbtn = e.target.closest('[data-persona]');
        if (fbtn && fbtn.classList.contains('filter-btn')) {
          var key = fbtn.getAttribute('data-persona');
          document.querySelectorAll('.filter-btn').forEach(function (b) { b.classList.toggle('active', b === fbtn); });
          document.querySelectorAll('#scriptGrid .script-card').forEach(function (card) {
            card.style.display = (key === 'all' || card.getAttribute('data-persona') === key) ? '' : 'none';
          });
        }
      });

      var claimForm = document.getElementById('creatorClaimForm');
      if (claimForm) {
        claimForm.addEventListener('submit', function (e) {
          e.preventDefault();
          var btn = document.getElementById('claimSubmitBtn');
          var fb = document.getElementById('claimFeedback');
          var fd = new FormData(claimForm);
          var body = {
            game_key: ${JSON.stringify(payload.game_key)},
            platform: String(fd.get('platform') || 'wx_channels'),
            creator_name: String(fd.get('creator_name') || '').trim(),
            contact_handle: String(fd.get('contact_handle') || '').trim(),
            follower_tier: String(fd.get('follower_tier') || '1千-1万（潜力腰尾）'),
          };
          if (!body.creator_name || !body.contact_handle) {
            fb.style.color = '#fda4af';
            fb.textContent = '请填写您的账号昵称与微信号/主页 ID';
            return;
          }
          btn.disabled = true;
          btn.textContent = '提交中…';
          fetch(${JSON.stringify(`${prefix}/api/public/creator-kit/claim`)}, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (j && j.ok) {
                fb.style.color = '#6ee7b7';
                var bdExtra = ${JSON.stringify(contact?.wechat_id ? ` 也可直接加官方发行商务微信：${contact.wechat_id}（备注“达人领单”秒通过）` : '')};
                fb.textContent = '✅ ' + (j.message || '报名已登记！') + bdExtra;
                showToast('✅ 报名成功！可直接下载上方 30fps 母带开剪');
                claimForm.reset();
              } else {
                fb.style.color = '#fda4af';
                fb.textContent = '❌ ' + ((j && j.error) || '提交失败，请重试');
              }
            })
            .catch(function () {
              fb.style.color = '#fda4af';
              fb.textContent = '❌ 网络异常，请稍后再试';
            })
            .finally(function () {
              btn.disabled = false;
              btn.textContent = '🚀 一键报名领单';
            });
        });
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * 公开达人合作总站（/creator-kit 根页）：
 * 面向达人 & MCN 机构的一站式 8 游选品大厅 + 3 步零押金挂载说明 + 商务直联卡 + 10 秒报名单。
 */
export function renderPublicCreatorKitIndexHtml(
  catalog: PublicCreatorKitIndexItem[],
  scenesMap: Map<string, Partial<WxCpsGameScenesStatus>>,
  partnerContact?: CreatorPartnerContact | null,
  basePrefix = '/game-analysis',
): string {
  const prefix = basePrefix.endsWith('/') ? basePrefix.slice(0, -1) : basePrefix;
  const contact = partnerContact || null;

  const cardsHtml = catalog
    .map((item) => {
      const scenes = scenesMap.get(item.game_key);
      const livePct = scenes?.shortvideo?.open ? Number(scenes.shortvideo.reg_pct || 0) : 0;
      const commBadge =
        livePct >= 40
          ? `<span class="badge badge-emerald">线上短视频 CPS ${livePct}%</span>`
          : `<span class="badge badge-amber">目标高佣 ${escapeHtml(item.recommended_shortvideo_pct)}</span>`;
      return `
      <a class="game-card" href="${escapeHtml(prefix)}/creator-kit/${escapeHtml(item.game_key)}">
        <div class="game-card-top">
          <img src="${escapeHtml(prefix + item.icon_path)}" alt="${escapeHtml(item.display_name)}" onerror="this.style.display='none'" />
          <div style="flex:1;min-width:0;">
            <div class="badges" style="margin-bottom:4px;">
              ${commBadge}
              <span class="badge badge-slate">${item.video_count} 支视频 · ${item.script_count} 套脚本</span>
            </div>
            <h3>《${escapeHtml(item.display_name)}》</h3>
            <div class="meta">${escapeHtml(item.genre_tag)}</div>
          </div>
        </div>
        <div class="game-card-foot">
          <span class="tier">${escapeHtml(item.tier_badge)}</span>
          <span class="go">进入领料站 →</span>
        </div>
      </a>`;
    })
    .join('');

  const gameOptionsHtml = catalog
    .map((item) => `<option value="${escapeHtml(item.game_key)}">《${escapeHtml(item.display_name)}》· ${escapeHtml(item.genre_tag)}</option>`)
    .join('');

  const contactBtns: string[] = [];
  if (contact?.wechat_id) {
    contactBtns.push(
      `<button class="btn btn-primary" type="button" data-copy="${escapeHtml(contact.wechat_id)}">💬 复制商务微信：${escapeHtml(contact.wechat_id)}</button>`,
    );
  }
  if (contact?.contact_phone) {
    contactBtns.push(
      `<button class="btn btn-ghost" type="button" data-copy="${escapeHtml(contact.contact_phone)}">📞 电话：${escapeHtml(contact.contact_phone)}</button>`,
    );
  }
  if (contact?.contact_email) {
    contactBtns.push(
      `<button class="btn btn-ghost" type="button" data-copy="${escapeHtml(contact.contact_email)}">✉️ 邮箱：${escapeHtml(contact.contact_email)}</button>`,
    );
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>幸运呱科技 · 官方小游戏达人合作总站（0 押金纯 CPS 高分成）</title>
  <link rel="icon" href="${escapeHtml(prefix)}/brand/favicon.svg" type="image/svg+xml" />
  <style>
    :root {
      --bg: #071018;
      --card: #0f1d2a;
      --border: rgba(46, 204, 122, 0.24);
      --text: #ecfdf5;
      --muted: #94a3b8;
      --emerald: #2ecc7a;
      --amber: #f59e0b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Helvetica Neue", Arial, sans-serif;
      background: radial-gradient(circle at top right, rgba(46, 204, 122, 0.14), transparent 45%), var(--bg);
      color: var(--text);
      line-height: 1.6;
    }
    a { color: inherit; text-decoration: none; }
    .container { max-width: 1120px; margin: 0 auto; padding: 24px 16px 64px; }
    .hero {
      background: linear-gradient(135deg, rgba(14, 39, 34, 0.96), rgba(15, 23, 42, 0.96));
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 26px 24px;
      margin-bottom: 22px;
    }
    .hero h1 { margin: 8px 0 8px; font-size: 26px; line-height: 1.25; }
    .hero p { margin: 0; color: #cbd5e1; font-size: 14px; }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; }
    .badge { display: inline-flex; align-items: center; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }
    .badge-emerald { background: rgba(46, 204, 122, 0.18); color: #6ee7b7; border: 1px solid rgba(46, 204, 122, 0.35); }
    .badge-amber { background: rgba(245, 158, 11, 0.18); color: #fcd34d; border: 1px solid rgba(245, 158, 11, 0.35); }
    .badge-slate { background: rgba(148, 163, 184, 0.15); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.25); }
    .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 18px; }
    .step { background: rgba(0,0,0,0.26); border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 12px 14px; font-size: 13px; color: #d1fae5; }
    .step strong { display: block; color: #6ee7b7; margin-bottom: 4px; font-size: 14px; }
    .section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin: 22px 0 12px; }
    .section-head h2 { margin: 0; font-size: 19px; }
    .meta { color: var(--muted); font-size: 12px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 14px; }
    .game-card {
      background: var(--card);
      border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 16px;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      transition: transform .15s ease, border-color .15s ease;
    }
    .game-card:hover { transform: translateY(-2px); border-color: var(--emerald); }
    .game-card-top { display: flex; gap: 12px; align-items: flex-start; }
    .game-card-top img { width: 58px; height: 58px; border-radius: 14px; object-fit: cover; border: 1px solid rgba(46,204,122,0.4); flex-shrink: 0; }
    .game-card h3 { margin: 0 0 2px; font-size: 16px; color: #f8fafc; }
    .game-card-foot { display: flex; justify-content: space-between; align-items: center; padding-top: 10px; border-top: 1px solid rgba(255,255,255,0.07); font-size: 12px; }
    .game-card-foot .tier { color: #fcd34d; }
    .game-card-foot .go { color: #6ee7b7; font-weight: 700; }
    .bd-panel {
      margin-top: 24px;
      background: linear-gradient(135deg, rgba(16, 42, 34, 0.94), rgba(15, 23, 42, 0.94));
      border: 1px solid rgba(245, 158, 11, 0.38);
      border-radius: 18px;
      padding: 20px;
    }
    .btn-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 12px 0; }
    .btn {
      display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      padding: 8px 14px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer;
      border: 1px solid transparent;
    }
    .btn-primary { background: var(--emerald); color: #052014; }
    .btn-ghost { background: rgba(255,255,255,0.06); color: var(--text); border-color: rgba(255,255,255,0.16); }
    .toast {
      position: fixed; bottom: 24px; left: 50%; transform: translateX(-50%);
      background: #059669; color: #fff; padding: 10px 18px; border-radius: 999px;
      font-size: 13px; font-weight: 600; opacity: 0; pointer-events: none; transition: opacity .2s ease;
    }
    .toast.show { opacity: 1; }
  </style>
</head>
<body>
  <div class="container">
    <section class="hero">
      <div class="badges">
        <span class="badge badge-emerald">幸运呱科技 · 官方小游戏达人合作总站</span>
        <span class="badge badge-amber">${escapeHtml(contact?.commission_headline || '0 押金纯 CPS · 现金牛主推 45%–55%（新游冲榜最高 60%）')}</span>
      </div>
      <h1>选一款高单产小游戏，5 分钟二创挂载拿高分成</h1>
      <p>全矩阵 8 款已验变现自研小游戏，全部备齐 <strong>30fps 无水印纯实机母带 + 实测高播防查重脚本 + 小红书 3:4 精排图</strong>，微信视频号 CPS / 抖音游戏发行人计划通用。</p>
      <div class="steps">
        <div class="step"><strong>① 挑游戏 · 领母带</strong>点下方任意卡片，免费下载 30fps 无水印纯实机原片与脚本，免自己录屏。</div>
        <div class="step"><strong>② 官方任务广场挂载</strong>在微信视频号小游戏推广计划 / 抖音发行人计划搜游戏名一键挂组件，0 押金无需提前签约。</div>
        <div class="step"><strong>③ 自动结算 · 高佣加码</strong>官方按有效活跃次日自动结算；高产达人 / MCN 机构打包推多款，直联商务开 50%–60% 白名单。</div>
      </div>
    </section>

    <div class="section-head">
      <h2>🔥 全矩阵 ${catalog.length} 款高单产小游戏选品大厅</h2>
      <span class="meta">点击任意游戏进入专属领料站，直接下载无水印原片与脚本</span>
    </div>
    <div class="grid">${cardsHtml}</div>

    <section class="bd-panel">
      <div class="badges" style="margin-bottom:8px;">
        <span class="badge badge-amber">🤝 达人/MCN 商务直联</span>
        <span class="badge badge-emerald">${escapeHtml(contact?.response_sla || '工作日 2 小时内响应')}</span>
      </div>
      <h2 style="margin:0 0 6px;font-size:19px;">${escapeHtml(contact?.studio_name || '幸运呱科技 · 官方发行商务')}（${escapeHtml(contact?.contact_name || '幸运呱官方达人对接')}）</h2>
      <p style="margin:0;font-size:13px;color:#d1fae5;">${escapeHtml(contact?.cooperate_note || '单条破 10 万播、高产垂类达人或 MCN 机构批量合作，请直接加商务或留联系方式申请 50%–60% 高佣白名单与爆款保底加码。')}</p>
      ${contactBtns.length ? `<div class="btn-row">${contactBtns.join('')}</div>` : ''}

      <form id="indexClaimForm" style="margin-top:14px;display:grid;grid-template-columns:repeat(auto-fit,minmax(185px,1fr));gap:10px;align-items:end;">
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
          <span>意向合作游戏</span>
          <select name="game_key" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0b1322;color:#f8fafc;padding:0 10px;">
            ${gameOptionsHtml}
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
          <span>主发平台</span>
          <select name="platform" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0b1322;color:#f8fafc;padding:0 10px;">
            <option value="wx_channels">微信视频号（CPS 直挂）</option>
            <option value="douyin">抖音（发行人计划）</option>
            <option value="kuaishou">快手创作者</option>
            <option value="xiaohongshu">小红书创作号</option>
            <option value="bilibili">B 站 UP 主</option>
          </select>
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
          <span>您的账号昵称 / 机构名 *</span>
          <input name="creator_name" required maxlength="48" placeholder="例如：阿明爱玩小游戏" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0b1322;color:#f8fafc;padding:0 10px;" />
        </label>
        <label style="display:flex;flex-direction:column;gap:4px;font-size:12px;color:#cbd5e1;">
          <span>微信号 / 联系方式 *</span>
          <input name="contact_handle" required maxlength="80" placeholder="方便商务 2 小时内对接高佣白名单" style="height:36px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:#0b1322;color:#f8fafc;padding:0 10px;" />
        </label>
        <button id="indexSubmitBtn" class="btn btn-primary" type="submit" style="height:36px;">🚀 10 秒登记领高佣</button>
      </form>
      <div id="indexFeedback" style="margin-top:8px;font-size:13px;color:#6ee7b7;min-height:18px;"></div>
    </section>
  </div>

  <div class="toast" id="toast">已复制到剪贴板</div>
  <script>
    (function () {
      var toast = document.getElementById('toast');
      var timer = null;
      function showToast(msg) {
        toast.textContent = msg || '已复制到剪贴板';
        toast.classList.add('show');
        clearTimeout(timer);
        timer = setTimeout(function () { toast.classList.remove('show'); }, 1800);
      }
      document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-copy]');
        if (!btn) return;
        var text = btn.getAttribute('data-copy') || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { showToast('✅ 已复制：' + text); });
        }
      });
      var form = document.getElementById('indexClaimForm');
      if (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var btn = document.getElementById('indexSubmitBtn');
          var fb = document.getElementById('indexFeedback');
          var fd = new FormData(form);
          var body = {
            game_key: String(fd.get('game_key') || 'biehuang'),
            platform: String(fd.get('platform') || 'wx_channels'),
            creator_name: String(fd.get('creator_name') || '').trim(),
            contact_handle: String(fd.get('contact_handle') || '').trim(),
            follower_tier: '领料总站自助报名',
          };
          if (!body.creator_name || !body.contact_handle) return;
          btn.disabled = true;
          btn.textContent = '提交中…';
          fetch(${JSON.stringify(`${prefix}/api/public/creator-kit/claim`)}, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (j && j.ok) {
                fb.style.color = '#6ee7b7';
                fb.textContent = '✅ ' + (j.message || '报名已登记！');
                showToast('✅ 已直达幸运呱发行部 CRM！');
                form.reset();
              } else {
                fb.style.color = '#fda4af';
                fb.textContent = '❌ ' + ((j && j.error) || '提交失败');
              }
            })
            .catch(function () {
              fb.style.color = '#fda4af';
              fb.textContent = '❌ 网络异常，请稍后重试';
            })
            .finally(function () {
              btn.disabled = false;
              btn.textContent = '🚀 10 秒登记领高佣';
            });
        });
      }
    })();
  </script>
</body>
</html>`;
}
