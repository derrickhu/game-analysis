/**
 * M3.2 双平台 CPS（微信 + 抖音）& 20 位高匹配达人冷启私信建联台账
 * M3.3 全工作室 15 游官方生态与 ASO 就绪度体检中心
 */

import type mysql from 'mysql2/promise';

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import {
  STUDIO_GALAXIES,
  resolveGameGalaxy,
  type CreatorAiIntent,
  type CreatorBatchBlastPreviewItem,
  type CreatorBatchBlastResponse,
  type CreatorDmDailyQuota,
  type CreatorDmJobStatus,
  type CreatorEntityType,
  type CreatorMessageDirection,
  type CreatorMessageSendStatus,
  type CreatorMessagesResponse,
  type CreatorOutreachMessage,
  type CreatorOutreachOverviewResponse,
  type CreatorOutreachRecord,
  type CreatorOutreachStatus,
  type CreatorPartnerContact,
  type DouyinCpsReadinessRow,
  type EcosystemAuditDimension,
  type EcosystemAuditGameRow,
  type LiveCommissionGapRow,
  type PublisherPlatform,
  type StudioEcosystemAuditResponse,
} from '../shared/publishing';
import {
  buildExposureToInstallFunnel,
  type ExposureFunnelReport,
} from '../shared/publishing-exposure-funnel';
import { getConfig } from './config';
import {
  analyzeCreatorConversationWithAi,
  buildVariedIcebreakerDm,
  classifyDmDeliveryError,
  heuristicAnalyzeCreatorReply,
  nextShanghaiMorningMs,
  resolveAutoOutreachStatus,
} from './creator-inbox-ai';
import { listPublicCreatorKitCatalog } from './creator-kit';
import { getMysqlPool, isMysqlMode } from './db';
import { getPublishingPortfolioOverview, listMatrixCrossPromoRules } from './publishing-db';
import { toShanghaiDateKey } from './time';
import { listWxChannelsAccounts } from './wx-channels-db';
import { listWxCpsSceneConfigsMap } from './wx-cps-db';

const CREATOR_KIT_BASE = 'https://www.luckygua.cn/game-analysis/creator-kit';
const VALID_PLATFORMS = new Set<PublisherPlatform>(['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili']);
const VALID_OUTREACH_STATUSES = new Set<CreatorOutreachStatus>([
  'queued',
  'contacted',
  'replied',
  'kit_sent',
  'published',
  'declined',
]);

let ecosystemTablesReady = false;

function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('发行生态体检与达人建联台账仅支持 MySQL 模式');
  }
}

function cleanStr(v: unknown, maxLen = 255): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function addDays(dateKey: string, delta: number): string {
  const ts = new Date(`${dateKey}T00:00:00+08:00`).getTime();
  return toShanghaiDateKey(ts + delta * 86_400_000);
}

// ============================================================================
// 1. M3.2 20 位高匹配冷启达人私信模板库（零 AI 味 · 严禁对无口令游戏编造假口令）
// ============================================================================

export interface CreatorOutreachSeedSpec {
  creator_name: string;
  platform: PublisherPlatform;
  vertical: string;
  follower_tier: string;
  contact_handle: string;
  target_game_key: string;
  dm_template: string;
  notes: string;
}

function kitUrl(gameKey: string): string {
  return `${CREATOR_KIT_BASE}/${gameKey}`;
}

export const COLD_START_CREATOR_SEEDS: CreatorOutreachSeedSpec[] = [
  // ── 微信视频号（7 位：直接挂载微信小游戏 CPS 组件，50%-60% 纯分成）────────
  {
    creator_name: '工位摸鱼小剧场（视频号）',
    platform: 'wx_channels',
    vertical: '打工人摸鱼',
    follower_tier: '1万-5万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'biehuang',
    dm_template: `你好，刷到你几条工位摸鱼小剧场节奏很顺。我们是小游戏研发团队「幸运呱」，新上线一款单手可玩的国风 Q 萌水浒割草《宋江别慌张》，3 秒满屏清怪很适合摸鱼反差题材。视频号官方任务中心纯 CPS 给了 50%-60% 新游冲榜分成，不用押金、直接挂组件；无水印 30fps 实机原片和粉丝口令（WXC01）都整理在领料页：${kitUrl('biehuang')} ，有兴趣的话直接拿去二创就行。`,
    notes: '优先找 1w–5w 职场喜剧/摸鱼短剧视频号，完播与评论互动天然高',
  },
  {
    creator_name: '通勤解压实测君（视频号）',
    platform: 'wx_channels',
    vertical: '打工人摸鱼',
    follower_tier: '5千-3万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'songjiang',
    dm_template: `你好，看你常做通勤免下载小游戏实测。我们自研的国风合成防线《营救宋江》主打“两拖一合、满屏清兵”，单手地铁 2 分钟一把。目前微信小游戏 CPS 任务中心开着 45%-55% 分佣，直接挂载小游戏组件即可按活跃结算。高清无水印实机母带和 3 套防查重脚本放在这里：${kitUrl('songjiang')} ，方便的话看看合不合适搭一条。`,
    notes: '《营救宋江》客户端无口令弹窗，私信聚焦组件直挂与单人高变现',
  },
  {
    creator_name: '水浒冷知识杂谈（视频号）',
    platform: 'wx_channels',
    vertical: '水浒国风',
    follower_tier: '1万-10万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'biehuang',
    dm_template: `你好，你讲梁山好汉那几期评论区特别热闹。我们做了一款手办风 Q 萌水浒塔防小游戏《宋江别慌张》，武松、林冲、鲁智深全做了专属大招特效。现在开放了视频号纯 CPS 50%-60% 分成，挂小游戏链接零门槛；还给观众留了专属兑换码 WXC01。无水印高清实机素材和角色技能片段在这：${kitUrl('biehuang')} ，看有没有机会结合水浒梗玩一期。`,
    notes: '垂类历史/四大名著讲解号，受众与水浒题材 100% 重叠',
  },
  {
    creator_name: '国风汉字书画馆（视频号）',
    platform: 'wx_channels',
    vertical: '水浒国风',
    follower_tier: '1万-8万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'blackrosa',
    dm_template: `你好，很喜欢你拍的宣纸毛笔慢镜头。我们做了一款水墨汉字策略塔防《墨字防线》，“火”字灼烧、“冰”字控场、“雷”字清屏，整个战场就是一张动态水墨卷轴。视频号官方小游戏 CPS 目前开 45%-55% 分成，你的国风粉丝转化会很精准。无水印高清技能实机和脚本在这：${kitUrl('blackrosa')} ，欢迎直接取用。`,
    notes: '书法/国风美学号，与《墨字防线》水墨飞白质感绝配；无口令不提码',
  },
  {
    creator_name: '强迫症清屏实验室（视频号）',
    platform: 'wx_channels',
    vertical: '解压割草',
    follower_tier: '1万-5万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'blackrosa',
    dm_template: `你好，刷到你做强迫症清屏解压剪辑反馈很好。我们自研的《墨字防线》后期汉字大招一笔横扫几十只妖兽，视觉和音效都很解压，而且微信端单用户变现不错。视频号 CPS 直接挂小游戏组件可拿 45%-55% 分成，无水印 30fps 清屏原片都打包在：${kitUrl('blackrosa')} ，点开就能直接下，有兴趣可以试一条。`,
    notes: '强迫症/爽游清屏垂直号，主打视觉爽感 3 秒留人',
  },
  {
    creator_name: '早市魔性休闲局（视频号）',
    platform: 'wx_channels',
    vertical: '解压割草',
    follower_tier: '5千-3万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'jiancai',
    dm_template: `你好，看你平时推全年龄段上头小游戏互动很高。我们有一款菜市场题材的魔性解压消除《扫荡菜场》，上手零门槛、玩家次留很稳，特别适合配搞笑解说。微信视频号官方 CPS 开着 40%-50% 纯分成，免下载挂组件就能结算；素材和参考脚本放在：${kitUrl('jiancai')} ，顺手看下合不合你风格。`,
    notes: '泛年龄生活搞笑号，承接《扫荡菜场》高次留泛流池',
  },
  {
    creator_name: '晚安治愈小游戏屋（视频号）',
    platform: 'wx_channels',
    vertical: '治愈换装',
    follower_tier: '1万-5万',
    contact_handle: '待填真实视频号ID',
    target_game_key: 'dresssort',
    dm_template: `你好，看你经常分享睡前放松的小游戏。我们做了一款换装整理小游戏《一裙又一裙》，把凌乱衣柜按色系一排排理顺，画风很轻快，女性观众次留和完播都不错。视频号小游戏任务中心开着 45%-55% 纯 CPS 分成，领料页里准备了高清无水印素材与脚本：${kitUrl('dresssort')} ，方便的话可以看看。`,
    notes: '女性睡前治愈/整理收纳类视频号，匹配《一裙又一裙》高单产特性',
  },

  // ── 小红书创作号（5 位：治愈换装 / 独立游戏测评 / 摸鱼安利）─────────────
  {
    creator_name: '衣橱收纳美学记（小红书）',
    platform: 'xiaohongshu',
    vertical: '治愈换装',
    follower_tier: '5千-3万',
    contact_handle: '待填真实小红书号',
    target_game_key: 'dresssort',
    dm_template: `哈喽，刷到你的强迫症衣橱色系整理笔记好治愈！我们独立团队做了一款微信免下载换装整理小游戏《一裙又一裙》，玩法就是把五颜六色的小裙子按风格排齐解锁新衣帽间，很适合放进“睡前摸鱼合集”。合作走零门槛 CPS / 置换都可以，无水印高清画面和封面图放在：${kitUrl('dresssort')} ，喜欢的话可以直接拿去配图或拍实录。`,
    notes: '小红书色系收纳/穿搭治愈博主，图文与短视频转化率最高',
  },
  {
    creator_name: '花艺手账日常（小红书）',
    platform: 'xiaohongshu',
    vertical: '治愈换装',
    follower_tier: '5千-2万',
    contact_handle: '待填真实小红书号',
    target_game_key: 'huahua',
    dm_template: `你好呀，看你的手账和鲜花配色超温柔。我们自研了一款鲜花合成开店小游戏《花花妙屋》，两朵小花一合就能装扮一整间玻璃花房，微信搜名字就能直接玩不占内存。我们给创作者准备了无水印实机图集、脚本参考和微信/抖音双端 CPS 分成渠道，资料全在：${kitUrl('huahua')} ，有兴趣可以一起合作一篇合集或单推。`,
    notes: '手账/花店/治愈生活赛道，精准匹配《花花妙屋》受众',
  },
  {
    creator_name: '打工人午休挖宝（小红书）',
    platform: 'xiaohongshu',
    vertical: '打工人摸鱼',
    follower_tier: '1万-5万',
    contact_handle: '待填真实小红书号',
    target_game_key: 'biehuang',
    dm_template: `哈喽，经常看你整理的“不占内存微信小游戏清单”。我们团队刚打磨完一款 Q 萌手办风的水浒割草塔防《宋江别慌张》，午休单手玩 3 分钟刚好解压，还能给你的粉丝开专属礼包口令（例如 XHS01）直接统计转化。高清无水印录屏和实拍钩子参考都放在这里：${kitUrl('biehuang')} ，看下期合集能不能带上我们。`,
    notes: '小红书“不占内存微信小游戏清单”高赞博主，配合 XHS 口令码精准反染归因',
  },
  {
    creator_name: '独立小游试毒官（小红书）',
    platform: 'xiaohongshu',
    vertical: '独立游戏测评',
    follower_tier: '5千-3万',
    contact_handle: '待填真实小红书号',
    target_game_key: 'blackrosa',
    dm_template: `你好，看你点评小众画风游戏特别毒辣。我们最近做了一款纯水墨汉字塔防《墨字防线》，不是换皮三国，而是用“火/冰/雷/盾”汉字组连招守城，美术全用宣纸飞白质感打磨的。不要求吹彩虹屁，欢迎真实测评试玩；无水印高清录屏和游戏卖点整理在：${kitUrl('blackrosa')} ，有兴趣随时聊合作方式。`,
    notes: '真实测评向独立游戏 KOC，突出水墨差异化不硬吹',
  },
  {
    creator_name: '萌宠解压收集控（小红书）',
    platform: 'xiaohongshu',
    vertical: '治愈换装',
    follower_tier: '5千-2万',
    contact_handle: '待填真实小红书号',
    target_game_key: 'petTower',
    dm_template: `哈喽，看你主页经常分享画风可爱的轻休闲游戏。我们有一款萌宠连消爬塔《灵宠消消塔》，微信和抖音免下载都能直接开玩，画风软萌但连消清屏特别爽。我们整理了高清无水印素材和双端 CPS 分佣方案在：${kitUrl('petTower')} ，如果你最近在攒可爱的摸鱼游戏推荐，欢迎随时联系。`,
    notes: '萌宠/可爱画风博主，匹配《灵宠消消塔》微信+抖音双端变现',
  },

  // ── B 站 UP 主（4 位：独立游戏测评 / 国风整活 / 策划向）────────────────
  {
    creator_name: '小游戏考古实验室（B站）',
    platform: 'bilibili',
    vertical: '独立游戏测评',
    follower_tier: '1万-10万',
    contact_handle: '待填真实B站UID',
    target_game_key: 'biehuang',
    dm_template: `UP 主你好，看你做过好几期“微信小游戏里藏着的宝藏”很真实。我们是深圳独立小团队「幸运呱」，最近把 32 位水浒好汉做成 Q 萌潮玩手办塞进了肉鸽塔防《宋江别慌张》，没有强制弹窗。如果做下期试玩或整活视频，可以给 B 站观众配专属口令 BILI01，无水印 1080p 实机原片和开发故事放在：${kitUrl('biehuang')} ，欢迎随便挑着看。`,
    notes: 'B 站游戏试玩/合集 UP，适合 DevLog + 专属 BILI01 口令反向染色',
  },
  {
    creator_name: '国风设计拆解局（B站）',
    platform: 'bilibili',
    vertical: '水浒国风',
    follower_tier: '1万-5万',
    contact_handle: '待填真实B站UID',
    target_game_key: 'blackrosa',
    dm_template: `UP 主你好，很佩服你拆解国风 UI 和水墨特效的视角。我们自研了一款水墨汉字塔防《墨字防线》，把每个汉字笔划做成了可组合触发的战斗技能（火灼/冰冻/落雷），微信搜游戏名免下载即玩。高清无水印实机和特效素材包都在：${kitUrl('blackrosa')} ，如果你对国风小体量创意玩法感兴趣，欢迎合作评测或二创。`,
    notes: '美术/国风玩法拆解 UP，天然契合《墨字防线》美术卖点',
  },
  {
    creator_name: '下班肉鸽爽游单（B站）',
    platform: 'bilibili',
    vertical: '解压割草',
    follower_tier: '5千-5万',
    contact_handle: '待填真实B站UID',
    target_game_key: 'songjiang',
    dm_template: `UP 主你好，经常在你的下班解压游戏合集里找新游。我们做了款竖屏快节奏合成守城《营救宋江》，单手拖两个同名好汉秒升星、30 秒一波大招清屏，非常适合塞进“上班摸鱼/睡前 5 分钟爽游”盘点。无水印 30fps 实机素材已放好在：${kitUrl('songjiang')} ，走 CPS 或联合试玩都可以聊。`,
    notes: '肉鸽/塔防垂直 UP，主打 30 秒高爽感清屏切片',
  },
  {
    creator_name: '独立开发者观察员（B站）',
    platform: 'bilibili',
    vertical: '独立游戏测评',
    follower_tier: '1万-8万',
    contact_handle: '待填真实B站UID',
    target_game_key: 'biehuang',
    dm_template: `UP 主你好，一直追你更新的独立团队幕后故事。我们团队最近在用全手绘+实机调优死磕一款 Q 萌水浒塔防《宋江别慌张》，单手二合升星+满屏好汉大招，刚把第 1–5 关手感和清屏节奏改到很顺。如果你在做小游戏幕后/试玩选题，素材包和观众专属福利码 BILI01 都在：${kitUrl('biehuang')} ，随时欢迎来测。`,
    notes: '独立游戏幕后/测评向 UP，注意避免“AI死磕”等低质话术，聚焦手感与玩法',
  },

  // ── 抖音创作者（4 位：抖音游戏发行人计划 + 微信/抖音双端高返）───────────
  {
    creator_name: '下班解压爽游社（抖音）',
    platform: 'douyin',
    vertical: '解压割草',
    follower_tier: '1万-10万',
    contact_handle: '待填真实抖音号',
    target_game_key: 'huahua',
    dm_template: `你好，刷到你发的几条合成经营小游戏视频播放跑得特别稳。我们自研的治愈鲜花合成《花花妙屋》已在抖音小游戏上线并开通商业化变现，画风温柔、单用户变现高，非常适合挂抖音游戏发行人计划做长尾 CPS。无水印实机原片和 3 套防查重爆款脚本都在：${kitUrl('huahua')} ，有兴趣的话直接看下！`,
    notes: '《花花妙屋》已有抖音 AppID (ttdcecaa51428b884502) 且已跑通抖音流量主变现，优先冷启抖音发行人',
  },
  {
    creator_name: '萌宠合成安利菌（抖音）',
    platform: 'douyin',
    vertical: '治愈换装',
    follower_tier: '1万-5万',
    contact_handle: '待填真实抖音号',
    target_game_key: 'petTower',
    dm_template: `你好，看你推荐的萌宠消除小游戏评论区转化很不错。我们的《灵宠消消塔》已经正式上线抖音小游戏，连消清屏+萌宠合击特效前 3 秒很抓眼，适合发抖音游戏发行人计划按活跃拿长期分成。高清无水印实机素材包放在：${kitUrl('petTower')} ，点开就能下，欢迎试跑一条。`,
    notes: '《灵宠消消塔》已有抖音 AppID (tt64d6126bfab7cc5502) 且抖音流量主已配置',
  },
  {
    creator_name: '办公室爆笑摸鱼局（抖音）',
    platform: 'douyin',
    vertical: '打工人摸鱼',
    follower_tier: '1万-10万',
    contact_handle: '待填真实抖音号',
    target_game_key: 'biehuang',
    dm_template: `你好，你拍的老板查岗反差段子特别上头！我们刚上线的 Q 萌水浒割草小游戏《宋江别慌张》很适合做“老板以为我在摸鱼，凑近一看也上头”的 3 秒实拍钩子，还配了抖音粉丝口令 DY01。高清无水印实机片段和分镜脚本都整理在：${kitUrl('biehuang')} ，有兴趣合作可以随时回我。`,
    notes: '抖音实拍反差短剧号，结合我们验证通过的“老板查岗”爆款钩子母题',
  },
  {
    creator_name: '魔性小游戏挑战王（抖音）',
    platform: 'douyin',
    vertical: '解压割草',
    follower_tier: '5千-5万',
    contact_handle: '待填真实抖音号',
    target_game_key: 'jiancai',
    dm_template: `你好，看你做“你能过第 3 关算我输”这类挑战型小游戏视频互动特别高。我们自研的《扫荡菜场》已上线抖音和微信双端，魔性扫荡连击一秒上手，特别适合做限时挑战和搞笑解说。无水印高清原片与脚本参考都在：${kitUrl('jiancai')} ，方便的话看看合不合你账号调性。`,
    notes: '《扫荡菜场》已备抖音 AppID (tt6fa7191af1dbdcc202)，适合挑战钩子起量',
  },
];

export async function ensureEcosystemTables(): Promise<void> {
  assertMysql();
  if (ecosystemTablesReady) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS cps_creator_outreach (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      entity_type VARCHAR(16) NOT NULL DEFAULT 'creator',
      creator_name VARCHAR(128) NOT NULL,
      platform VARCHAR(32) NOT NULL DEFAULT 'wx_channels',
      vertical VARCHAR(64) NOT NULL DEFAULT '',
      follower_tier VARCHAR(32) NOT NULL DEFAULT '',
      follower_count INT NOT NULL DEFAULT 0,
      recent_play_count INT NOT NULL DEFAULT 0,
      profile_url VARCHAR(512) NOT NULL DEFAULT '',
      platform_uid VARCHAR(128) NOT NULL DEFAULT '',
      sample_video_url VARCHAR(512) NOT NULL DEFAULT '',
      contact_handle VARCHAR(128) NOT NULL DEFAULT '',
      contact_wechat VARCHAR(80) NOT NULL DEFAULT '',
      contact_email VARCHAR(128) NOT NULL DEFAULT '',
      contact_phone VARCHAR(48) NOT NULL DEFAULT '',
      bio_excerpt VARCHAR(255) NOT NULL DEFAULT '',
      source VARCHAR(48) NOT NULL DEFAULT 'manual',
      can_direct_dm TINYINT(1) NOT NULL DEFAULT 0,
      dm_job_status VARCHAR(24) NOT NULL DEFAULT '',
      dm_last_error VARCHAR(255) NOT NULL DEFAULT '',
      dm_sent_at BIGINT NULL,
      target_game_key VARCHAR(32) NOT NULL DEFAULT 'biehuang',
      kit_url VARCHAR(512) NOT NULL DEFAULT '',
      dm_template TEXT NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'queued',
      published_url VARCHAR(512) NOT NULL DEFAULT '',
      notes VARCHAR(255) NOT NULL DEFAULT '',
      last_contacted_at BIGINT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uq_cco_name_platform (creator_name, platform),
      KEY idx_cco_status (status, updated_at),
      KEY idx_cco_game (target_game_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Backward-compatible schema migration for existing deployments
  const [colRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cps_creator_outreach'`,
  );
  const existingCols = new Set(colRows.map((c) => String(c.COLUMN_NAME || '').toLowerCase()));
  const alterSpecs: Array<[string, string]> = [
    ['entity_type', `VARCHAR(16) NOT NULL DEFAULT 'creator'`],
    ['follower_count', `INT NOT NULL DEFAULT 0`],
    ['recent_play_count', `INT NOT NULL DEFAULT 0`],
    ['profile_url', `VARCHAR(512) NOT NULL DEFAULT ''`],
    ['platform_uid', `VARCHAR(128) NOT NULL DEFAULT ''`],
    ['sample_video_url', `VARCHAR(512) NOT NULL DEFAULT ''`],
    ['contact_wechat', `VARCHAR(80) NOT NULL DEFAULT ''`],
    ['contact_email', `VARCHAR(128) NOT NULL DEFAULT ''`],
    ['contact_phone', `VARCHAR(48) NOT NULL DEFAULT ''`],
    ['bio_excerpt', `VARCHAR(255) NOT NULL DEFAULT ''`],
    ['source', `VARCHAR(48) NOT NULL DEFAULT 'manual'`],
    ['can_direct_dm', `TINYINT(1) NOT NULL DEFAULT 0`],
    ['dm_job_status', `VARCHAR(24) NOT NULL DEFAULT ''`],
    ['dm_last_error', `VARCHAR(255) NOT NULL DEFAULT ''`],
    ['dm_sent_at', `BIGINT NULL`],
    ['unread_count', `INT NOT NULL DEFAULT 0`],
    ['last_message_preview', `VARCHAR(255) NOT NULL DEFAULT ''`],
    ['last_message_direction', `VARCHAR(16) NOT NULL DEFAULT ''`],
    ['last_message_at', `BIGINT NULL`],
    ['ai_intent', `VARCHAR(24) NOT NULL DEFAULT ''`],
    ['ai_intent_reason', `VARCHAR(128) NOT NULL DEFAULT ''`],
    ['ai_draft_reply', `TEXT NULL`],
    ['ai_analyzed_at', `BIGINT NULL`],
    ['linked_creative_ids_json', `TEXT NULL`],
  ];
  for (const [col, def] of alterSpecs) {
    if (!existingCols.has(col)) {
      await pool.query(`ALTER TABLE cps_creator_outreach ADD COLUMN ${col} ${def}`);
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS creator_outreach_messages (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      creator_id BIGINT UNSIGNED NOT NULL,
      platform VARCHAR(32) NOT NULL DEFAULT 'bilibili',
      platform_uid VARCHAR(128) NOT NULL DEFAULT '',
      external_msg_id VARCHAR(128) NOT NULL DEFAULT '',
      direction VARCHAR(16) NOT NULL DEFAULT 'outbound',
      sender_name VARCHAR(128) NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      sent_at BIGINT NOT NULL,
      send_status VARCHAR(24) NOT NULL DEFAULT 'sent',
      send_error VARCHAR(255) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      KEY idx_com_creator_time (creator_id, sent_at, id),
      KEY idx_com_status (send_status, platform, created_at),
      KEY idx_com_ext (platform, external_msg_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS publishing_partner_settings (
      setting_key VARCHAR(64) NOT NULL PRIMARY KEY,
      payload_json TEXT NOT NULL,
      updated_at BIGINT NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 一次性幂等自愈：清理早期抖音 DOM 抓取误标为 inbound/outbound 的零宽字符、系统提示横幅与我方自发回声消息
  try {
    const noiseWhereSql = `
      platform = 'douyin'
      AND (
        content LIKE '%对方回复或关注你之前%'
        OR content LIKE '%抖音自律公约%'
        OR content LIKE '%请礼貌发言%'
        OR (
          direction = 'inbound'
          AND (
            CHAR_LENGTH(TRIM(REPLACE(REPLACE(REPLACE(content, CHAR(0xE2808B USING utf8mb4), ''), CHAR(0xEFBBBF USING utf8mb4), ''), '\n', ''))) < 2
            OR content LIKE '%luckygua.cn/game-analysis/creator-kit%'
            OR content LIKE '%深圳幸运呱%'
          )
        )
      )
    `;
    const [badRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT DISTINCT creator_id FROM creator_outreach_messages WHERE ${noiseWhereSql}`,
    );
    if (badRows.length > 0) {
      await pool.query(`DELETE FROM creator_outreach_messages WHERE ${noiseWhereSql}`);
      for (const r of badRows) {
        const cid = Number(r.creator_id);
        const [latest] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT direction, content, sent_at FROM creator_outreach_messages
            WHERE creator_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1`,
          [cid],
        );
        const [inCnt] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT COUNT(1) AS cnt FROM creator_outreach_messages WHERE creator_id = ? AND direction = 'inbound'`,
          [cid],
        );
        const hasRealInbound = Number(inCnt[0]?.cnt || 0) > 0;
        const head = latest[0];
        await pool.query(
          `UPDATE cps_creator_outreach
              SET unread_count = IF(?, unread_count, 0),
                  status = IF(? OR status NOT IN ('replied'), status, 'contacted'),
                  ai_intent = IF(?, ai_intent, ''),
                  ai_intent_reason = IF(?, ai_intent_reason, ''),
                  ai_draft_reply = IF(?, ai_draft_reply, ''),
                  last_message_preview = ?,
                  last_message_direction = ?,
                  last_message_at = ?
            WHERE id = ?`,
          [
            hasRealInbound ? 1 : 0,
            hasRealInbound ? 1 : 0,
            hasRealInbound ? 1 : 0,
            hasRealInbound ? 1 : 0,
            hasRealInbound ? 1 : 0,
            head ? cleanStr(String(head.content || ''), 240) : '',
            head ? String(head.direction || 'outbound') : 'outbound',
            head ? Number(head.sent_at || Date.now()) : null,
            cid,
          ],
        );
      }
    }
  } catch {
    // non-fatal self-heal
  }

  ecosystemTablesReady = true;
}

const PARTNER_CONTACT_KEY = 'creator_partner_contact';

export const DEFAULT_CREATOR_PARTNER_CONTACT: CreatorPartnerContact = {
  studio_name: '深圳幸运呱科技有限公司',
  contact_name: '幸运呱发行商务',
  wechat_id: '',
  contact_phone: '',
  contact_email: '',
  response_sla: '工作日 2 小时内回复',
  commission_headline: '微信官方顶格 45%（另加 45% 30天回流）· 0 押金自动结算',
  cooperate_note:
    '个人达人可在微信视频号「变现任务中心」或抖音「游戏发行人计划」搜游戏名直接挂链结算；高产游戏号与 MCN 机构打包合作，欢迎直接加商务微信沟通额外激励和定制录屏素材。',
  updated_at: 0,
};

export async function getCreatorPartnerContact(): Promise<CreatorPartnerContact> {
  if (!isMysqlMode()) return { ...DEFAULT_CREATOR_PARTNER_CONTACT };
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT payload_json, updated_at FROM publishing_partner_settings WHERE setting_key = ? LIMIT 1`,
    [PARTNER_CONTACT_KEY],
  );
  if (!rows.length) return { ...DEFAULT_CREATOR_PARTNER_CONTACT };
  try {
    const parsed = JSON.parse(String(rows[0].payload_json || '{}')) as Partial<CreatorPartnerContact>;
    return {
      studio_name: String(parsed.studio_name || DEFAULT_CREATOR_PARTNER_CONTACT.studio_name).trim(),
      contact_name: String(parsed.contact_name || DEFAULT_CREATOR_PARTNER_CONTACT.contact_name).trim(),
      wechat_id: String(parsed.wechat_id || '').trim(),
      contact_phone: String(parsed.contact_phone || '').trim(),
      contact_email: String(parsed.contact_email || '').trim(),
      response_sla: String(parsed.response_sla || DEFAULT_CREATOR_PARTNER_CONTACT.response_sla).trim(),
      commission_headline: String(
        parsed.commission_headline || DEFAULT_CREATOR_PARTNER_CONTACT.commission_headline,
      ).trim(),
      cooperate_note: String(parsed.cooperate_note || DEFAULT_CREATOR_PARTNER_CONTACT.cooperate_note).trim(),
      updated_at: Number(rows[0].updated_at || 0),
    };
  } catch {
    return { ...DEFAULT_CREATOR_PARTNER_CONTACT };
  }
}

export async function saveCreatorPartnerContact(
  input: Partial<CreatorPartnerContact>,
): Promise<CreatorPartnerContact> {
  await ensureEcosystemTables();
  const prev = await getCreatorPartnerContact();
  const now = Date.now();
  const next: CreatorPartnerContact = {
    studio_name: String(input.studio_name ?? prev.studio_name).trim().slice(0, 64) || DEFAULT_CREATOR_PARTNER_CONTACT.studio_name,
    contact_name: String(input.contact_name ?? prev.contact_name).trim().slice(0, 48) || DEFAULT_CREATOR_PARTNER_CONTACT.contact_name,
    wechat_id: String(input.wechat_id ?? prev.wechat_id).trim().slice(0, 64),
    contact_phone: String(input.contact_phone ?? prev.contact_phone).trim().slice(0, 32),
    contact_email: String(input.contact_email ?? prev.contact_email).trim().slice(0, 80),
    response_sla: String(input.response_sla ?? prev.response_sla).trim().slice(0, 96) || DEFAULT_CREATOR_PARTNER_CONTACT.response_sla,
    commission_headline: String(input.commission_headline ?? prev.commission_headline).trim().slice(0, 120) || DEFAULT_CREATOR_PARTNER_CONTACT.commission_headline,
    cooperate_note: String(input.cooperate_note ?? prev.cooperate_note).trim().slice(0, 360) || DEFAULT_CREATOR_PARTNER_CONTACT.cooperate_note,
    updated_at: now,
  };
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO publishing_partner_settings (setting_key, payload_json, updated_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json), updated_at = VALUES(updated_at)`,
    [PARTNER_CONTACT_KEY, JSON.stringify(next), now],
  );
  return next;
}

const VALID_DM_JOB_STATUSES = new Set<CreatorDmJobStatus>(['', 'queued', 'sending', 'sent', 'failed']);

export function buildHumanOutreachDm(opts: {
  entityType?: CreatorEntityType;
  creatorName?: string;
  gameKey: string;
  wechatId?: string;
  kitUrl?: string;
}): string {
  const gameKey = resolveCanonicalGameKey(opts.gameKey || 'biehuang');
  const displayName = getGameDescriptor(gameKey)?.displayName || gameKey;
  const link = opts.kitUrl || kitUrl(gameKey);
  const wx = String(opts.wechatId || 'pansy_xy').trim();
  const rateDesc =
    gameKey === 'jiancai'
      ? '40% 注册 + 30% 回流'
      : gameKey === 'hotpot'
        ? '35% 注册 + 15% 回流'
        : '官方顶格 45% 注册 + 45% 30天回流';

  if (opts.entityType === 'mcn') {
    return `你好，我们是深圳幸运呱游戏发行团队。旗下《${displayName}》等 6 款主力小游戏已把微信短视频 CPS 拉到 ${rateDesc}（0 押金官方自动结算），也支持机构多游打包与定制素材。产品与实机素材放这里：${link} ，方便加一下商务微信 ${wx} 沟通合作吗？`;
  }
  const greet = opts.creatorName ? `${opts.creatorName}你好` : '你好';
  return `${greet}，刷到你发的游戏视频很对胃口。我们是深圳幸运呱自研团队，《${displayName}》刚把微信视频号 CPS 拉满到 ${rateDesc}（抖音也能挂，0 押金自动结算）。干净无字幕实机画面整理在这里：${link} ，有兴趣加我微信 ${wx} 细聊。`;
}

const VALID_AI_INTENTS = new Set<CreatorAiIntent>(['', 'high_intent', 'asking_fee', 'declined', 'auto_reply', 'neutral']);

function mapOutreachMessageRow(r: Record<string, unknown>): CreatorOutreachMessage {
  const platRaw = String(r.platform || 'bilibili') as PublisherPlatform;
  const platform: PublisherPlatform = VALID_PLATFORMS.has(platRaw) ? platRaw : 'bilibili';
  const dirRaw = String(r.direction || 'outbound');
  const direction: CreatorMessageDirection = dirRaw === 'inbound' ? 'inbound' : 'outbound';
  const stRaw = String(r.send_status || 'sent');
  const send_status: CreatorMessageSendStatus =
    stRaw === 'queued' || stRaw === 'sending' || stRaw === 'failed' ? stRaw : 'sent';
  return {
    id: Number(r.id),
    creator_id: Number(r.creator_id),
    platform,
    platform_uid: String(r.platform_uid || ''),
    external_msg_id: String(r.external_msg_id || ''),
    direction,
    sender_name: String(r.sender_name || ''),
    content: String(r.content || ''),
    sent_at: Number(r.sent_at || 0),
    send_status,
    send_error: String(r.send_error || ''),
    created_at: Number(r.created_at || 0),
  };
}

function mapOutreachRow(r: Record<string, unknown>): CreatorOutreachRecord {
  const platRaw = String(r.platform || 'wx_channels') as PublisherPlatform;
  const platform: PublisherPlatform = VALID_PLATFORMS.has(platRaw) ? platRaw : 'wx_channels';
  const statusRaw = String(r.status || 'queued') as CreatorOutreachStatus;
  const status: CreatorOutreachStatus = VALID_OUTREACH_STATUSES.has(statusRaw) ? statusRaw : 'queued';
  const dmRaw = String(r.dm_job_status || '') as CreatorDmJobStatus;
  const dmJobStatus: CreatorDmJobStatus = VALID_DM_JOB_STATUSES.has(dmRaw) ? dmRaw : '';
  const intentRaw = String(r.ai_intent || '') as CreatorAiIntent;
  const aiIntent: CreatorAiIntent = VALID_AI_INTENTS.has(intentRaw) ? intentRaw : '';
  const dirRaw = String(r.last_message_direction || '');
  const lastDir: '' | CreatorMessageDirection =
    dirRaw === 'inbound' ? 'inbound' : dirRaw === 'outbound' ? 'outbound' : '';
  const entityType: CreatorEntityType = String(r.entity_type || '') === 'mcn' ? 'mcn' : 'creator';
  const gameKey = resolveCanonicalGameKey(String(r.target_game_key || 'biehuang'));
  return {
    id: Number(r.id),
    entity_type: entityType,
    creator_name: String(r.creator_name || ''),
    platform,
    vertical: String(r.vertical || ''),
    follower_tier: String(r.follower_tier || ''),
    follower_count: Number(r.follower_count || 0),
    recent_play_count: Number(r.recent_play_count || 0),
    profile_url: String(r.profile_url || ''),
    platform_uid: String(r.platform_uid || ''),
    sample_video_url: String(r.sample_video_url || ''),
    contact_handle: String(r.contact_handle || ''),
    contact_wechat: String(r.contact_wechat || ''),
    contact_email: String(r.contact_email || ''),
    contact_phone: String(r.contact_phone || ''),
    bio_excerpt: String(r.bio_excerpt || ''),
    source: String(r.source || 'manual'),
    can_direct_dm: Boolean(r.can_direct_dm),
    dm_job_status: dmJobStatus,
    dm_last_error: String(r.dm_last_error || ''),
    dm_sent_at: r.dm_sent_at != null ? Number(r.dm_sent_at) : null,
    unread_count: Number(r.unread_count || 0),
    last_message_preview: String(r.last_message_preview || ''),
    last_message_direction: lastDir,
    last_message_at: r.last_message_at != null ? Number(r.last_message_at) : null,
    ai_intent: aiIntent,
    ai_intent_reason: String(r.ai_intent_reason || ''),
    ai_draft_reply: String(r.ai_draft_reply || ''),
    ai_analyzed_at: r.ai_analyzed_at != null ? Number(r.ai_analyzed_at) : null,
    target_game_key: gameKey,
    target_display_name: getGameDescriptor(gameKey)?.displayName || gameKey,
    kit_url: String(r.kit_url || kitUrl(gameKey)),
    dm_template: String(r.dm_template || ''),
    status,
    published_url: String(r.published_url || ''),
    notes: String(r.notes || ''),
    linked_creative_ids: (() => {
      if (!r.linked_creative_ids_json) return [];
      try {
        const parsed = JSON.parse(String(r.linked_creative_ids_json));
        return Array.isArray(parsed)
          ? parsed.map((x) => cleanStr(x, 128)).filter(Boolean)
          : [];
      } catch {
        return [];
      }
    })(),
    last_contacted_at: r.last_contacted_at != null ? Number(r.last_contacted_at) : null,
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
}

export interface UpsertCreatorOutreachInput {
  id?: number;
  entity_type?: CreatorEntityType;
  creator_name?: string;
  platform?: PublisherPlatform;
  vertical?: string;
  follower_tier?: string;
  follower_count?: number;
  recent_play_count?: number;
  profile_url?: string;
  platform_uid?: string;
  sample_video_url?: string;
  contact_handle?: string;
  contact_wechat?: string;
  contact_email?: string;
  contact_phone?: string;
  bio_excerpt?: string;
  source?: string;
  can_direct_dm?: boolean;
  target_game_key?: string;
  kit_url?: string;
  dm_template?: string;
  status?: CreatorOutreachStatus;
  published_url?: string;
  notes?: string;
  linked_creative_ids?: string[];
}

export async function upsertCreatorOutreach(
  input: UpsertCreatorOutreachInput,
): Promise<CreatorOutreachRecord> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();

  if (input.id && Number.isInteger(Number(input.id)) && Number(input.id) > 0) {
    const id = Number(input.id);
    const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
      [id],
    );
    if (existingRows.length === 0) {
      throw new Error('达人建联记录不存在');
    }
    const existing = mapOutreachRow(existingRows[0] as Record<string, unknown>);
    const nextPlatform =
      input.platform && VALID_PLATFORMS.has(input.platform) ? input.platform : existing.platform;
    const nextPublishedUrl =
      input.published_url !== undefined ? cleanStr(input.published_url, 512) : existing.published_url;
    let nextStatus =
      input.status && VALID_OUTREACH_STATUSES.has(input.status) ? input.status : existing.status;
    // 填入了上线视频链接时自动流转为已出片，免人工重复切状态
    if (!input.status && nextPublishedUrl && nextPublishedUrl !== existing.published_url) {
      nextStatus = resolveAutoOutreachStatus(nextStatus, { type: 'published_detected' });
    }
    const nextEntity: CreatorEntityType =
      input.entity_type === 'mcn' || input.entity_type === 'creator'
        ? input.entity_type
        : existing.entity_type;
    const nextGameKey = input.target_game_key
      ? resolveCanonicalGameKey(cleanStr(input.target_game_key, 32))
      : existing.target_game_key;
    const nextLastContacted =
      nextStatus !== 'queued' && existing.last_contacted_at === null
        ? now
        : nextStatus !== existing.status && nextStatus !== 'queued'
          ? now
          : existing.last_contacted_at;

    await pool.query(
      `UPDATE cps_creator_outreach
          SET entity_type = ?,
              creator_name = ?,
              platform = ?,
              vertical = ?,
              follower_tier = ?,
              follower_count = ?,
              recent_play_count = ?,
              profile_url = ?,
              platform_uid = ?,
              sample_video_url = ?,
              contact_handle = ?,
              contact_wechat = ?,
              contact_email = ?,
              contact_phone = ?,
              bio_excerpt = ?,
              source = ?,
              can_direct_dm = ?,
              target_game_key = ?,
              kit_url = ?,
              dm_template = ?,
              status = ?,
              published_url = ?,
              notes = ?,
              linked_creative_ids_json = ?,
              last_contacted_at = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        nextEntity,
        input.creator_name !== undefined ? cleanStr(input.creator_name, 128) : existing.creator_name,
        nextPlatform,
        input.vertical !== undefined ? cleanStr(input.vertical, 64) : existing.vertical,
        input.follower_tier !== undefined ? cleanStr(input.follower_tier, 32) : existing.follower_tier,
        input.follower_count !== undefined ? Math.max(0, Math.round(Number(input.follower_count) || 0)) : existing.follower_count,
        input.recent_play_count !== undefined ? Math.max(0, Math.round(Number(input.recent_play_count) || 0)) : existing.recent_play_count,
        input.profile_url !== undefined ? cleanStr(input.profile_url, 512) : existing.profile_url,
        input.platform_uid !== undefined ? cleanStr(input.platform_uid, 128) : existing.platform_uid,
        input.sample_video_url !== undefined ? cleanStr(input.sample_video_url, 512) : existing.sample_video_url,
        input.contact_handle !== undefined ? cleanStr(input.contact_handle, 128) : existing.contact_handle,
        input.contact_wechat !== undefined ? cleanStr(input.contact_wechat, 80) : existing.contact_wechat,
        input.contact_email !== undefined ? cleanStr(input.contact_email, 128) : existing.contact_email,
        input.contact_phone !== undefined ? cleanStr(input.contact_phone, 48) : existing.contact_phone,
        input.bio_excerpt !== undefined ? cleanStr(input.bio_excerpt, 255) : existing.bio_excerpt,
        input.source !== undefined ? cleanStr(input.source, 48) : existing.source,
        input.can_direct_dm !== undefined ? (input.can_direct_dm ? 1 : 0) : existing.can_direct_dm ? 1 : 0,
        nextGameKey,
        input.kit_url !== undefined ? cleanStr(input.kit_url, 512) : kitUrl(nextGameKey),
        input.dm_template !== undefined ? String(input.dm_template).trim() : existing.dm_template,
        nextStatus,
        nextPublishedUrl,
        input.notes !== undefined ? cleanStr(input.notes, 255) : existing.notes,
        JSON.stringify(
          input.linked_creative_ids !== undefined
            ? Array.from(new Set(input.linked_creative_ids.map((x) => cleanStr(x, 128)).filter(Boolean)))
            : existing.linked_creative_ids || [],
        ),
        nextLastContacted,
        now,
        id,
      ],
    );
    const [updated] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
      [id],
    );
    return mapOutreachRow(updated[0] as Record<string, unknown>);
  }

  const creatorName = cleanStr(input.creator_name, 128);
  if (!creatorName) throw new Error('达人或机构名称 creator_name 不能为空');
  const entityType: CreatorEntityType = input.entity_type === 'mcn' ? 'mcn' : 'creator';
  const platform: PublisherPlatform =
    input.platform && VALID_PLATFORMS.has(input.platform) ? input.platform : 'wx_channels';
  const status: CreatorOutreachStatus =
    input.status && VALID_OUTREACH_STATUSES.has(input.status) ? input.status : 'queued';
  const gameKey = resolveCanonicalGameKey(cleanStr(input.target_game_key || 'biehuang', 32));
  const resolvedKitUrl = cleanStr(input.kit_url, 512) || kitUrl(gameKey);
  const partnerContact = await getCreatorPartnerContact().catch(() => DEFAULT_CREATOR_PARTNER_CONTACT);
  const dmTemplate =
    String(input.dm_template || '').trim() ||
    buildHumanOutreachDm({
      entityType,
      creatorName,
      gameKey,
      wechatId: partnerContact.wechat_id || 'pansy_xy',
      kitUrl: resolvedKitUrl,
    });
  const lastContactedAt = status === 'queued' ? null : now;
  const followerCount = Math.max(0, Math.round(Number(input.follower_count) || 0));
  const recentPlayCount = Math.max(0, Math.round(Number(input.recent_play_count) || 0));
  const contactWechat = cleanStr(input.contact_wechat || '', 80);
  const contactEmail = cleanStr(input.contact_email || '', 128);
  const contactPhone = cleanStr(input.contact_phone || '', 48);
  const contactHandle =
    cleanStr(input.contact_handle || '', 128) ||
    contactWechat ||
    contactEmail ||
    contactPhone ||
    cleanStr(input.platform_uid || '', 128);
  const followerTier =
    cleanStr(input.follower_tier || '', 32) ||
    (followerCount >= 100000
      ? `${(followerCount / 10000).toFixed(1)}万粉`
      : followerCount >= 10000
        ? `${(followerCount / 10000).toFixed(1)}万粉`
        : followerCount > 0
          ? `${followerCount}粉`
          : entityType === 'mcn'
            ? 'MCN机构'
            : '待核实');
  const canDirectDm =
    input.can_direct_dm !== undefined
      ? Boolean(input.can_direct_dm)
      : Boolean(input.platform_uid && (platform === 'bilibili' || platform === 'douyin' || platform === 'xiaohongshu' || platform === 'kuaishou'));

  await pool.query(
    `INSERT INTO cps_creator_outreach
      (entity_type, creator_name, platform, vertical, follower_tier, follower_count, recent_play_count,
       profile_url, platform_uid, sample_video_url, contact_handle, contact_wechat, contact_email, contact_phone,
       bio_excerpt, source, can_direct_dm, target_game_key, kit_url, dm_template, status, published_url, notes,
       last_contacted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       entity_type = VALUES(entity_type),
       vertical = IF(VALUES(vertical) <> '', VALUES(vertical), vertical),
       follower_tier = IF(VALUES(follower_tier) <> '', VALUES(follower_tier), follower_tier),
       follower_count = GREATEST(follower_count, VALUES(follower_count)),
       recent_play_count = GREATEST(recent_play_count, VALUES(recent_play_count)),
       profile_url = IF(VALUES(profile_url) <> '', VALUES(profile_url), profile_url),
       platform_uid = IF(VALUES(platform_uid) <> '', VALUES(platform_uid), platform_uid),
       sample_video_url = IF(VALUES(sample_video_url) <> '', VALUES(sample_video_url), sample_video_url),
       contact_handle = IF(VALUES(contact_handle) <> '', VALUES(contact_handle), contact_handle),
       contact_wechat = IF(VALUES(contact_wechat) <> '', VALUES(contact_wechat), contact_wechat),
       contact_email = IF(VALUES(contact_email) <> '', VALUES(contact_email), contact_email),
       contact_phone = IF(VALUES(contact_phone) <> '', VALUES(contact_phone), contact_phone),
       bio_excerpt = IF(VALUES(bio_excerpt) <> '', VALUES(bio_excerpt), bio_excerpt),
       source = IF(VALUES(source) <> 'manual', VALUES(source), source),
       can_direct_dm = GREATEST(can_direct_dm, VALUES(can_direct_dm)),
       target_game_key = VALUES(target_game_key),
       kit_url = VALUES(kit_url),
       dm_template = IF(status = 'queued', VALUES(dm_template), dm_template),
       published_url = IF(VALUES(published_url) <> '', VALUES(published_url), published_url),
       notes = IF(VALUES(notes) <> '', VALUES(notes), notes),
       last_contacted_at = COALESCE(VALUES(last_contacted_at), last_contacted_at),
       updated_at = VALUES(updated_at)`,
    [
      entityType,
      creatorName,
      platform,
      cleanStr(input.vertical || (entityType === 'mcn' ? '小游戏MCN/服务商' : '游戏推荐'), 64),
      followerTier,
      followerCount,
      recentPlayCount,
      cleanStr(input.profile_url || '', 512),
      cleanStr(input.platform_uid || '', 128),
      cleanStr(input.sample_video_url || '', 512),
      contactHandle,
      contactWechat,
      contactEmail,
      contactPhone,
      cleanStr(input.bio_excerpt || '', 255),
      cleanStr(input.source || 'manual', 48),
      canDirectDm ? 1 : 0,
      gameKey,
      resolvedKitUrl,
      dmTemplate,
      status,
      cleanStr(input.published_url || '', 512),
      cleanStr(input.notes || '', 255),
      lastContactedAt,
      now,
      now,
    ],
  );
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE creator_name = ? AND platform = ? LIMIT 1`,
    [creatorName, platform],
  );
  return mapOutreachRow(rows[0] as Record<string, unknown>);
}

export async function batchUpsertCreatorOutreach(
  items: UpsertCreatorOutreachInput[],
): Promise<{ upserted: number; errors: string[] }> {
  let upserted = 0;
  const errors: string[] = [];
  for (const item of items) {
    try {
      await upsertCreatorOutreach(item);
      upserted += 1;
    } catch (err) {
      errors.push(`${item.creator_name || 'unknown'}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { upserted, errors };
}

export async function purgeFakeTemplateCreators(): Promise<{ deleted: number }> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM cps_creator_outreach
      WHERE contact_handle = ''
         OR contact_handle LIKE '待填%'
         OR notes LIKE '%优先找%'`,
  );
  return { deleted: Number(res.affectedRows || 0) };
}

const DM_AUTOPILOT_SETTINGS_KEY = 'creator_dm_autopilot_policy';

export interface PlatformDmPolicy {
  daily_cap: number;
  cooldown_until: number;
  cooldown_reason: string;
}

type DmAutopilotPolicyMap = Record<'bilibili' | 'douyin', PlatformDmPolicy>;

const DEFAULT_DM_AUTOPILOT_POLICY: DmAutopilotPolicyMap = {
  bilibili: { daily_cap: 50, cooldown_until: 0, cooldown_reason: '' },
  douyin: { daily_cap: 35, cooldown_until: 0, cooldown_reason: '' },
};

export async function getDmAutopilotPolicy(): Promise<DmAutopilotPolicyMap> {
  const base: DmAutopilotPolicyMap = {
    bilibili: { ...DEFAULT_DM_AUTOPILOT_POLICY.bilibili },
    douyin: { ...DEFAULT_DM_AUTOPILOT_POLICY.douyin },
  };
  if (!isMysqlMode()) return base;
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT payload_json FROM publishing_partner_settings WHERE setting_key = ? LIMIT 1`,
    [DM_AUTOPILOT_SETTINGS_KEY],
  );
  if (!rows.length) return base;
  try {
    const parsed = JSON.parse(String(rows[0].payload_json || '{}')) as Partial<DmAutopilotPolicyMap>;
    const now = Date.now();
    for (const p of ['bilibili', 'douyin'] as const) {
      if (parsed[p]) {
        const cap = Math.max(5, Math.min(120, Math.round(Number(parsed[p]!.daily_cap) || base[p].daily_cap)));
        const until = Number(parsed[p]!.cooldown_until || 0);
        const activeCooldown = until > now;
        base[p] = {
          daily_cap: cap,
          cooldown_until: activeCooldown ? until : 0,
          cooldown_reason: activeCooldown ? String(parsed[p]!.cooldown_reason || '') : '',
        };
      }
    }
  } catch {
    // ignore malformed json
  }
  return base;
}

async function saveDmAutopilotPolicy(policy: DmAutopilotPolicyMap): Promise<DmAutopilotPolicyMap> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  await pool.query(
    `INSERT INTO publishing_partner_settings (setting_key, payload_json, updated_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE payload_json = VALUES(payload_json), updated_at = VALUES(updated_at)`,
    [DM_AUTOPILOT_SETTINGS_KEY, JSON.stringify(policy), now],
  );
  return policy;
}

export async function updateDmAutopilotPolicy(input: {
  bilibili_cap?: number;
  douyin_cap?: number;
  clear_cooldown?: boolean;
}): Promise<DmAutopilotPolicyMap> {
  const cur = await getDmAutopilotPolicy();
  if (input.bilibili_cap !== undefined) {
    cur.bilibili.daily_cap = Math.max(5, Math.min(120, Math.round(Number(input.bilibili_cap) || 50)));
  }
  if (input.douyin_cap !== undefined) {
    cur.douyin.daily_cap = Math.max(5, Math.min(120, Math.round(Number(input.douyin_cap) || 35)));
  }
  if (input.clear_cooldown) {
    cur.bilibili.cooldown_until = 0;
    cur.bilibili.cooldown_reason = '';
    cur.douyin.cooldown_until = 0;
    cur.douyin.cooldown_reason = '';
  }
  return saveDmAutopilotPolicy(cur);
}

export async function getCreatorDmDailyQuota(): Promise<Partial<Record<PublisherPlatform, CreatorDmDailyQuota>>> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const policy = await getDmAutopilotPolicy();
  const todayStart = new Date(`${toShanghaiDateKey(Date.now())}T00:00:00+08:00`).getTime();

  const [sentRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, COUNT(1) AS cnt
       FROM cps_creator_outreach
      WHERE dm_sent_at >= ?
      GROUP BY platform`,
    [todayStart],
  );
  const [queuedRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, COUNT(1) AS cnt
       FROM cps_creator_outreach
      WHERE dm_job_status IN ('queued', 'sending')
      GROUP BY platform`,
    [],
  );
  const [pendingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, COUNT(1) AS cnt
       FROM cps_creator_outreach
      WHERE can_direct_dm = 1
        AND status = 'queued'
        AND dm_job_status IN ('', 'failed')
        AND (platform_uid <> '' OR profile_url <> '')
      GROUP BY platform`,
    [],
  );

  const sentMap = new Map<string, number>();
  for (const r of sentRows) sentMap.set(String(r.platform || ''), Number(r.cnt || 0));
  const queuedMap = new Map<string, number>();
  for (const r of queuedRows) queuedMap.set(String(r.platform || ''), Number(r.cnt || 0));
  const pendingMap = new Map<string, number>();
  for (const r of pendingRows) pendingMap.set(String(r.platform || ''), Number(r.cnt || 0));

  const out: Partial<Record<PublisherPlatform, CreatorDmDailyQuota>> = {};
  for (const p of ['bilibili', 'douyin'] as const) {
    const sent = sentMap.get(p) || 0;
    const queued = queuedMap.get(p) || 0;
    const cap = policy[p].daily_cap;
    out[p] = {
      sent,
      queued,
      cap,
      remaining: Math.max(0, cap - sent),
      pending_uncontacted: pendingMap.get(p) || 0,
      cooldown_until: policy[p].cooldown_until || 0,
      cooldown_reason: policy[p].cooldown_reason || '',
    };
  }
  return out;
}

export interface BatchBlastCreatorInput {
  ids?: number[];
  platform?: 'all' | PublisherPlatform;
  limit?: number;
  queue_all?: boolean;
  target_game_key?: string;
  copy_mode?: 'auto_varied' | 'custom';
  custom_template?: string;
  dry_run?: boolean;
}

/**
 * 全自动无卡点入队群发引擎：
 * - 绝不因为今日已发满而拒绝入队！支持「一键全入队」（无论剩 30 位还是 500 位），
 * - 今日按平台安全上限（B站 50/天、抖音 35/天）双通道并行全速发出，超出当日配额的自动留队列次日 09:05 自动续发。
 */
export async function batchBlastCreatorIcebreakers(
  input: BatchBlastCreatorInput,
): Promise<CreatorBatchBlastResponse> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const queueAll = Boolean(input.queue_all);
  const limit = queueAll ? 500 : Math.max(1, Math.min(500, Math.round(Number(input.limit) || 500)));
  const dryRun = Boolean(input.dry_run);
  const copyMode = input.copy_mode === 'custom' ? 'custom' : 'auto_varied';
  const customTemplate = copyMode === 'custom' ? String(input.custom_template || '').trim() : '';
  const overrideGameKey = input.target_game_key ? resolveCanonicalGameKey(cleanStr(input.target_game_key, 32)) : '';

  const partner = await getCreatorPartnerContact().catch(() => DEFAULT_CREATOR_PARTNER_CONTACT);
  const bdWechat = partner.wechat_id || 'pansy_xy';
  const quotaBefore = await getCreatorDmDailyQuota();

  let candidateRows: mysql.RowDataPacket[] = [];
  const explicitIds = Array.isArray(input.ids)
    ? input.ids.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];

  if (explicitIds.length > 0) {
    const ph = explicitIds.map(() => '?').join(', ');
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM cps_creator_outreach WHERE id IN (${ph}) ORDER BY FIELD(id, ${ph})`,
      [...explicitIds, ...explicitIds],
    );
    candidateRows = rows;
  } else {
    const platFilter =
      input.platform && (input.platform === 'bilibili' || input.platform === 'douyin')
        ? [input.platform]
        : ['bilibili', 'douyin'];
    const ph = platFilter.map(() => '?').join(', ');
    // 智能择优：优先选 3K–500K 中腰部高响应达人，其次高粉号，严格跳过已发/排队中/已回复/已婉拒
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT * FROM cps_creator_outreach
        WHERE can_direct_dm = 1
          AND platform IN (${ph})
          AND status = 'queued'
          AND dm_job_status IN ('', 'failed')
          AND (platform_uid <> '' OR profile_url <> '')
        ORDER BY
          (follower_count BETWEEN 3000 AND 500000) DESC,
          (contact_wechat <> '' OR contact_email <> '') DESC,
          follower_count DESC,
          id ASC
        LIMIT ?`,
      [...platFilter, limit],
    );
    candidateRows = rows;
  }

  const now = Date.now();
  const preview: CreatorBatchBlastPreviewItem[] = [];
  let queued = 0;
  let skippedIneligible = 0;
  let estimatedToday = 0;
  let estimatedOverflow = 0;

  const todaySpareByPlatform = new Map<PublisherPlatform, number>([
    ['bilibili', Math.max(0, (quotaBefore.bilibili?.remaining ?? 50) - (quotaBefore.bilibili?.queued ?? 0))],
    ['douyin', Math.max(0, (quotaBefore.douyin?.remaining ?? 35) - (quotaBefore.douyin?.queued ?? 0))],
  ]);

  for (let i = 0; i < candidateRows.length; i += 1) {
    if (explicitIds.length === 0 && queued >= limit) break;
    const creator = mapOutreachRow(candidateRows[i] as Record<string, unknown>);
    const dmEligible =
      creator.can_direct_dm &&
      (creator.platform === 'bilibili' || creator.platform === 'douyin') &&
      Boolean(creator.platform_uid || creator.profile_url) &&
      creator.dm_job_status !== 'queued' &&
      creator.dm_job_status !== 'sending' &&
      creator.dm_job_status !== 'sent';
    if (!dmEligible) {
      skippedIneligible += 1;
      continue;
    }

    const gameKey = overrideGameKey || creator.target_game_key || 'biehuang';
    const displayName = getGameDescriptor(gameKey)?.displayName || gameKey;
    const resolvedKitUrl = kitUrl(gameKey);
    const msg = buildVariedIcebreakerDm({
      creatorName: creator.creator_name,
      gameKey,
      displayName,
      kitUrl: resolvedKitUrl,
      bdWechat,
      variantIndex: creator.id + i,
      customTemplate: copyMode === 'custom' ? customTemplate : undefined,
    });

    if (!dryRun) {
      await pool.query(
        `UPDATE cps_creator_outreach
            SET target_game_key = ?,
                kit_url = ?,
                dm_template = ?,
                dm_job_status = 'queued',
                dm_last_error = '',
                updated_at = ?
          WHERE id = ?`,
        [gameKey, resolvedKitUrl, msg, now, creator.id],
      );
    }

    const spare = todaySpareByPlatform.get(creator.platform) ?? 0;
    if (spare > 0) {
      estimatedToday += 1;
      todaySpareByPlatform.set(creator.platform, spare - 1);
    } else {
      estimatedOverflow += 1;
    }

    queued += 1;
    preview.push({
      id: creator.id,
      creator_name: creator.creator_name,
      platform: creator.platform,
      follower_count: creator.follower_count,
      target_game_key: gameKey,
      target_display_name: displayName,
      message: msg,
    });
  }

  const dmQuotaAfter = dryRun ? quotaBefore : await getCreatorDmDailyQuota();
  return {
    ok: true,
    dry_run: dryRun,
    queued,
    skipped_cap: 0,
    skipped_ineligible: skippedIneligible,
    estimated_today: estimatedToday,
    estimated_overflow_next_days: estimatedOverflow,
    preview,
    dm_quota_today: dmQuotaAfter,
  };
}

export async function cancelQueuedCreatorDms(ids?: number[]): Promise<{ cancelled: number }> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const cleanIds = Array.isArray(ids)
    ? ids.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0)
    : [];
  if (cleanIds.length > 0) {
    const ph = cleanIds.map(() => '?').join(', ');
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `UPDATE cps_creator_outreach
          SET dm_job_status = '', dm_last_error = '', updated_at = ?
        WHERE dm_job_status = 'queued' AND id IN (${ph})`,
      [now, ...cleanIds],
    );
    return { cancelled: Number(res.affectedRows || 0) };
  }
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE cps_creator_outreach
        SET dm_job_status = '', dm_last_error = '', updated_at = ?
      WHERE dm_job_status = 'queued'`,
    [now],
  );
  return { cancelled: Number(res.affectedRows || 0) };
}

export async function queueCreatorDirectDm(
  ids: number[],
  customMessage?: string,
): Promise<{ queued: number; skipped: number; reason?: string }> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const cleanIds = ids.map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
  if (!cleanIds.length) return { queued: 0, skipped: 0, reason: '未选择达人' };
  const now = Date.now();
  let queued = 0;
  let skipped = 0;
  for (const id of cleanIds) {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, can_direct_dm, platform_uid, profile_url, dm_job_status FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
      [id],
    );
    if (!rows.length) {
      skipped += 1;
      continue;
    }
    const r = rows[0];
    if (!r.can_direct_dm || (!r.platform_uid && !r.profile_url) || r.dm_job_status === 'sending') {
      skipped += 1;
      continue;
    }
    if (customMessage && customMessage.trim()) {
      await pool.query(
        `UPDATE cps_creator_outreach
            SET dm_template = ?, dm_job_status = 'queued', dm_last_error = '', updated_at = ?
          WHERE id = ?`,
        [customMessage.trim(), now, id],
      );
    } else {
      await pool.query(
        `UPDATE cps_creator_outreach
            SET dm_job_status = 'queued', dm_last_error = '', updated_at = ?
          WHERE id = ?`,
        [now, id],
      );
    }
    queued += 1;
  }
  return { queued, skipped };
}

export async function claimNextCreatorDmJob(
  platforms?: PublisherPlatform[],
  dailyCapOverride?: number,
): Promise<CreatorOutreachRecord | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const todayStart = new Date(`${toShanghaiDateKey(now)}T00:00:00+08:00`).getTime();
  const policy = await getDmAutopilotPolicy();

  // Recover stale sending jobs > 5 minutes back to queued so nothing is lost on runner restart
  await pool.query(
    `UPDATE cps_creator_outreach
        SET dm_job_status = 'queued', dm_last_error = '执行器重启自动重排', updated_at = ?
      WHERE dm_job_status = 'sending' AND updated_at < ?`,
    [now, now - 5 * 60_000],
  );

  const allowed = (platforms && platforms.length ? platforms : ['bilibili', 'douyin']) as PublisherPlatform[];
  const [sentCounts] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT platform, COUNT(1) AS cnt
       FROM cps_creator_outreach
      WHERE dm_sent_at >= ?
      GROUP BY platform`,
    [todayStart],
  );
  const countMap = new Map<string, number>();
  for (const row of sentCounts) {
    countMap.set(String(row.platform || ''), Number(row.cnt || 0));
  }
  const eligiblePlatforms = allowed.filter((p) => {
    const platPolicy = p === 'bilibili' || p === 'douyin' ? policy[p] : null;
    if (platPolicy && platPolicy.cooldown_until > now) return false;
    const cap =
      dailyCapOverride && dailyCapOverride > 0
        ? dailyCapOverride
        : platPolicy
          ? platPolicy.daily_cap
          : 35;
    return (countMap.get(p) || 0) < cap;
  });
  if (!eligiblePlatforms.length) return null;

  const placeholders = eligiblePlatforms.map(() => '?').join(', ');
  const [candidates] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach
      WHERE dm_job_status = 'queued'
        AND can_direct_dm = 1
        AND platform IN (${placeholders})
      ORDER BY updated_at ASC, id ASC
      LIMIT 1`,
    eligiblePlatforms,
  );
  if (!candidates.length) return null;
  const targetId = Number(candidates[0].id);
  const [upd] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE cps_creator_outreach
        SET dm_job_status = 'sending', updated_at = ?
      WHERE id = ? AND dm_job_status = 'queued'`,
    [now, targetId],
  );
  if (!upd.affectedRows) return null;
  const [fresh] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [targetId],
  );
  return fresh.length ? mapOutreachRow(fresh[0] as Record<string, unknown>) : null;
}

export async function completeCreatorDmJob(
  id: number,
  result: { ok: boolean; error?: string; external_msg_id?: string },
): Promise<CreatorOutreachRecord | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  const [beforeRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!beforeRows.length) return null;
  const before = mapOutreachRow(beforeRows[0] as Record<string, unknown>);

  if (result.ok) {
    const extId = cleanStr(result.external_msg_id || `init_dm_${id}_${now}`, 128);
    const preview = cleanStr(before.dm_template || '', 240);
    const nextStatus = resolveAutoOutreachStatus(before.status, { type: 'dm_sent' });
    await pool.query(
      `INSERT INTO creator_outreach_messages
        (creator_id, platform, platform_uid, external_msg_id, direction, sender_name, content, sent_at, send_status, send_error, created_at)
       VALUES (?, ?, ?, ?, 'outbound', '我方', ?, ?, 'sent', '', ?)`,
      [id, before.platform, before.platform_uid, extId, before.dm_template || '', now, now],
    );
    await pool.query(
      `UPDATE cps_creator_outreach
          SET dm_job_status = 'sent',
              dm_last_error = '',
              dm_sent_at = ?,
              last_message_preview = ?,
              last_message_direction = 'outbound',
              last_message_at = ?,
              status = ?,
              last_contacted_at = COALESCE(last_contacted_at, ?),
              updated_at = ?
        WHERE id = ?`,
      [now, preview, now, nextStatus, now, now, id],
    );
  } else {
    const classified = classifyDmDeliveryError(before.platform, result.error || '');
    if (
      (classified.category === 'daily_limit' || classified.category === 'temp_throttle') &&
      (before.platform === 'bilibili' || before.platform === 'douyin')
    ) {
      // 命中真实平台限流/上限：自动把该平台转入冷却，并把当前达人原样退回 queued 队列，绝不丢单！
      const policy = await getDmAutopilotPolicy();
      policy[before.platform].cooldown_until =
        classified.category === 'daily_limit'
          ? nextShanghaiMorningMs(now, 9, 5)
          : now + Math.max(10, classified.cooldownMinutes) * 60_000;
      policy[before.platform].cooldown_reason = classified.reason;
      await saveDmAutopilotPolicy(policy).catch(() => {});

      await pool.query(
        `UPDATE cps_creator_outreach
            SET dm_job_status = 'queued',
                dm_last_error = ?,
                updated_at = ?
          WHERE id = ?`,
        [cleanStr(classified.reason, 255), now, id],
      );
    } else {
      await pool.query(
        `UPDATE cps_creator_outreach
            SET dm_job_status = 'failed',
                dm_last_error = ?,
                updated_at = ?
          WHERE id = ?`,
        [cleanStr(result.error || '发送失败', 255), now, id],
      );
    }
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [id],
  );
  return rows.length ? mapOutreachRow(rows[0] as Record<string, unknown>) : null;
}

export async function getCreatorMessages(
  creatorId: number,
  markRead = true,
): Promise<CreatorMessagesResponse | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [cRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [creatorId],
  );
  if (!cRows.length) return null;
  if (markRead && Number(cRows[0].unread_count || 0) > 0) {
    await pool.query(
      `UPDATE cps_creator_outreach SET unread_count = 0 WHERE id = ?`,
      [creatorId],
    );
    cRows[0].unread_count = 0;
  }
  const [mRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM creator_outreach_messages
      WHERE creator_id = ?
      ORDER BY sent_at ASC, id ASC
      LIMIT 120`,
    [creatorId],
  );
  return {
    ok: true,
    creator: mapOutreachRow(cRows[0] as Record<string, unknown>),
    messages: mRows.map((m) => mapOutreachMessageRow(m as Record<string, unknown>)),
  };
}

export async function queueCreatorReplyMessage(
  creatorId: number,
  content: string,
): Promise<{ message: CreatorOutreachMessage; creator: CreatorOutreachRecord }> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const cleanContent = String(content || '').trim();
  if (!cleanContent) throw new Error('回复内容不能为空');

  const [cRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [creatorId],
  );
  if (!cRows.length) throw new Error('达人记录不存在');
  const creator = mapOutreachRow(cRows[0] as Record<string, unknown>);
  if (!creator.can_direct_dm && creator.platform !== 'bilibili' && creator.platform !== 'douyin') {
    throw new Error(`平台 ${creator.platform} 暂不支持站内自动回复，请加商务微信或发邮件`);
  }
  const now = Date.now();
  const partner = await getCreatorPartnerContact().catch(() => DEFAULT_CREATOR_PARTNER_CONTACT);
  const nextStatus = resolveAutoOutreachStatus(creator.status, {
    type: 'outbound_reply',
    content: cleanContent,
    bdWechat: partner.wechat_id || 'pansy_xy',
  });
  const [ins] = await pool.query<mysql.ResultSetHeader>(
    `INSERT INTO creator_outreach_messages
      (creator_id, platform, platform_uid, external_msg_id, direction, sender_name, content, sent_at, send_status, send_error, created_at)
     VALUES (?, ?, ?, '', 'outbound', '我方', ?, ?, 'queued', '', ?)`,
    [creatorId, creator.platform, creator.platform_uid, cleanContent, now, now],
  );
  await pool.query(
    `UPDATE cps_creator_outreach
        SET unread_count = 0,
            last_message_preview = ?,
            last_message_direction = 'outbound',
            last_message_at = ?,
            status = ?,
            last_contacted_at = COALESCE(last_contacted_at, ?),
            updated_at = ?
      WHERE id = ?`,
    [cleanStr(cleanContent, 240), now, nextStatus, now, now, creatorId],
  );
  const [mRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM creator_outreach_messages WHERE id = ? LIMIT 1`,
    [ins.insertId],
  );
  const [freshC] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [creatorId],
  );
  return {
    message: mapOutreachMessageRow(mRows[0] as Record<string, unknown>),
    creator: mapOutreachRow(freshC[0] as Record<string, unknown>),
  };
}

export interface ClaimedReplyJob {
  message: CreatorOutreachMessage;
  creator: CreatorOutreachRecord;
}

export async function claimNextCreatorReplyMessage(
  platforms?: PublisherPlatform[],
): Promise<ClaimedReplyJob | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();

  await pool.query(
    `UPDATE creator_outreach_messages
        SET send_status = 'failed', send_error = '执行器超时未回执'
      WHERE send_status = 'sending' AND created_at < ?`,
    [now - 5 * 60_000],
  );

  const allowed = (platforms && platforms.length ? platforms : ['bilibili', 'douyin', 'wx_channels']) as PublisherPlatform[];
  const placeholders = allowed.map(() => '?').join(', ');
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM creator_outreach_messages
      WHERE send_status = 'queued' AND direction = 'outbound' AND platform IN (${placeholders})
      ORDER BY created_at ASC, id ASC
      LIMIT 1`,
    allowed,
  );
  if (!rows.length) return null;
  const msgId = Number(rows[0].id);
  const [upd] = await pool.query<mysql.ResultSetHeader>(
    `UPDATE creator_outreach_messages SET send_status = 'sending' WHERE id = ? AND send_status = 'queued'`,
    [msgId],
  );
  if (!upd.affectedRows) return null;
  const [freshM] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM creator_outreach_messages WHERE id = ? LIMIT 1`,
    [msgId],
  );
  const msg = mapOutreachMessageRow(freshM[0] as Record<string, unknown>);
  const [cRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [msg.creator_id],
  );
  if (!cRows.length) return null;
  return {
    message: msg,
    creator: mapOutreachRow(cRows[0] as Record<string, unknown>),
  };
}

export async function completeCreatorReplyMessage(
  msgId: number,
  result: { ok: boolean; external_msg_id?: string; error?: string },
): Promise<CreatorOutreachMessage | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  if (result.ok) {
    await pool.query(
      `UPDATE creator_outreach_messages
          SET send_status = 'sent',
              send_error = '',
              external_msg_id = IF(? <> '', ?, external_msg_id),
              sent_at = ?
        WHERE id = ?`,
      [cleanStr(result.external_msg_id || '', 128), cleanStr(result.external_msg_id || '', 128), now, msgId],
    );
  } else {
    await pool.query(
      `UPDATE creator_outreach_messages
          SET send_status = 'failed', send_error = ?
        WHERE id = ?`,
      [cleanStr(result.error || '发送失败', 255), msgId],
    );
  }
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM creator_outreach_messages WHERE id = ? LIMIT 1`,
    [msgId],
  );
  return rows.length ? mapOutreachMessageRow(rows[0] as Record<string, unknown>) : null;
}

export interface SyncInboxThreadInput {
  platform: PublisherPlatform;
  platform_uid?: string;
  creator_name: string;
  profile_url?: string;
  messages: Array<{
    external_msg_id: string;
    direction: CreatorMessageDirection;
    sender_name?: string;
    content: string;
    sent_at: number;
  }>;
}

export async function refreshCreatorAiDraft(creatorId: number): Promise<CreatorOutreachRecord | null> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [cRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [creatorId],
  );
  if (!cRows.length) return null;
  const creator = mapOutreachRow(cRows[0] as Record<string, unknown>);
  const [mRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT direction, content, sent_at FROM creator_outreach_messages
      WHERE creator_id = ? ORDER BY sent_at ASC, id ASC LIMIT 20`,
    [creatorId],
  );
  const partner = await getCreatorPartnerContact().catch(() => DEFAULT_CREATOR_PARTNER_CONTACT);
  const analysis = await analyzeCreatorConversationWithAi({
    creatorName: creator.creator_name,
    platform: creator.platform,
    gameKey: creator.target_game_key,
    displayName: creator.target_display_name,
    kitUrl: creator.kit_url,
    bdWechat: partner.wechat_id || 'pansy_xy',
    messages: mRows.map((m) => ({
      direction: m.direction === 'inbound' ? 'inbound' : 'outbound',
      content: String(m.content || ''),
      sent_at: Number(m.sent_at || 0),
    })),
  });
  const now = Date.now();
  const nextStatus = resolveAutoOutreachStatus(creator.status, {
    type: 'ai_analyzed',
    intent: analysis.intent,
    extractedWechat: analysis.extracted_wechat,
    extractedEmail: analysis.extracted_email,
  });
  await pool.query(
    `UPDATE cps_creator_outreach
        SET ai_intent = ?,
            ai_intent_reason = ?,
            ai_draft_reply = ?,
            ai_analyzed_at = ?,
            status = ?,
            contact_wechat = IF(contact_wechat = '' AND ? <> '', ?, contact_wechat),
            contact_email = IF(contact_email = '' AND ? <> '', ?, contact_email),
            updated_at = ?
      WHERE id = ?`,
    [
      analysis.intent,
      cleanStr(analysis.reason, 128),
      analysis.draft_reply,
      now,
      nextStatus,
      analysis.extracted_wechat,
      analysis.extracted_wechat,
      analysis.extracted_email,
      analysis.extracted_email,
      now,
      creatorId,
    ],
  );
  const [fresh] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
    [creatorId],
  );
  return fresh.length ? mapOutreachRow(fresh[0] as Record<string, unknown>) : null;
}

export async function syncCreatorInboxBatch(
  threads: SyncInboxThreadInput[],
): Promise<{ threads_synced: number; new_messages: number; new_inbound: number; analyzed: number }> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  let threadsSynced = 0;
  let newMessages = 0;
  let newInbound = 0;
  let analyzed = 0;

  for (const t of threads) {
    const platRaw = String(t.platform || 'bilibili') as PublisherPlatform;
    const platform: PublisherPlatform = VALID_PLATFORMS.has(platRaw) ? platRaw : 'bilibili';
    const uid = cleanStr(t.platform_uid || '', 128);
    const name = cleanStr(t.creator_name || '', 128);
    const msgs = Array.isArray(t.messages) ? t.messages.filter((m) => String(m.content || '').trim()) : [];
    if (!msgs.length || (!uid && !name)) continue;

    // 1. Find matching CRM record by (platform, platform_uid) first, then (platform, creator_name)
    let creatorRow: Record<string, unknown> | null = null;
    if (uid) {
      const [byUid] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT * FROM cps_creator_outreach WHERE platform = ? AND platform_uid = ? LIMIT 1`,
        [platform, uid],
      );
      if (byUid.length) creatorRow = byUid[0] as Record<string, unknown>;
    }
    if (!creatorRow && name) {
      const [byName] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT * FROM cps_creator_outreach WHERE platform = ? AND creator_name = ? LIMIT 1`,
        [platform, name],
      );
      if (byName.length) creatorRow = byName[0] as Record<string, unknown>;
    }

    // Only auto-create unknown inbound threads if they look like a real conversation with us (have outbound or non-spam content)
    if (!creatorRow) {
      const hasOurMsg = msgs.some((m) => m.direction === 'outbound');
      if (!hasOurMsg) continue; // Ignore unsolicited spam ads (like hair care/luxury recycle spam in Douyin inbox!)
      const created = await upsertCreatorOutreach({
        entity_type: 'creator',
        creator_name: name || `${platform}_${uid}`,
        platform,
        platform_uid: uid,
        profile_url: cleanStr(t.profile_url || '', 512),
        source: `${platform}_inbox`,
        can_direct_dm: platform === 'bilibili' || platform === 'douyin',
        target_game_key: 'biehuang',
        status: 'contacted',
        notes: '从站内收件箱自动同步的历史沟通会话',
      });
      const [fresh] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT * FROM cps_creator_outreach WHERE id = ? LIMIT 1`,
        [created.id],
      );
      creatorRow = fresh[0] as Record<string, unknown>;
    }

    const creatorId = Number(creatorRow.id);
    let addedForThread = 0;
    let addedInboundForThread = 0;

    for (const m of msgs) {
      const extId = cleanStr(m.external_msg_id || '', 128);
      const content = String(m.content || '')
        .replace(/[\u200B-\u200D\uFEFF\u00A0]/g, '')
        .trim();
      if (!content || content.length < 1) continue;
      // 过滤抖音/B站聊天框内置系统提醒横幅，严禁进入收件箱产生假未读
      if (
        /对方回复或关注你之前|抖音自律公约|请礼貌发言|自觉遵守《|谨防诈骗|防诈骗提示|未关注对方前/.test(
          content,
        )
      ) {
        continue;
      }
      // 防御兜底：我方含合作页链接或工作室自报家门的文本绝不允许被误标为对方回复
      const looksLikeOurSelfEcho =
        content.includes('luckygua.cn/game-analysis/creator-kit') ||
        (content.includes('深圳幸运呱') && content.includes('pansy_xy'));
      const direction: CreatorMessageDirection =
        m.direction === 'inbound' && !looksLikeOurSelfEcho ? 'inbound' : 'outbound';
      const sentAt = Number(m.sent_at || now);

      // Dedupe by external_msg_id OR (creator_id, direction, content, ~120s window)
      if (extId) {
        const [dup] = await pool.query<mysql.RowDataPacket[]>(
          `SELECT id FROM creator_outreach_messages WHERE platform = ? AND external_msg_id = ? LIMIT 1`,
          [platform, extId],
        );
        if (dup.length) continue;
      }
      const [nearDup] = await pool.query<mysql.RowDataPacket[]>(
        `SELECT id FROM creator_outreach_messages
          WHERE creator_id = ? AND direction = ? AND content = ? AND ABS(sent_at - ?) < 180000
          LIMIT 1`,
        [creatorId, direction, content, sentAt],
      );
      if (nearDup.length) {
        if (extId) {
          await pool.query(
            `UPDATE creator_outreach_messages SET external_msg_id = ? WHERE id = ? AND external_msg_id = ''`,
            [extId, nearDup[0].id],
          );
        }
        continue;
      }

      await pool.query(
        `INSERT INTO creator_outreach_messages
          (creator_id, platform, platform_uid, external_msg_id, direction, sender_name, content, sent_at, send_status, send_error, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'sent', '', ?)`,
        [
          creatorId,
          platform,
          uid || String(creatorRow.platform_uid || ''),
          extId,
          direction,
          cleanStr(m.sender_name || (direction === 'outbound' ? '我方' : name), 128),
          content,
          sentAt,
          now,
        ],
      );
      addedForThread += 1;
      newMessages += 1;
      if (direction === 'inbound') {
        addedInboundForThread += 1;
        newInbound += 1;
      }
    }

    // Recompute thread head from latest stored message + auto-advance status (filtering auto-reply noise!)
    const [latestRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT direction, content, sent_at FROM creator_outreach_messages
        WHERE creator_id = ? ORDER BY sent_at DESC, id DESC LIMIT 1`,
      [creatorId],
    );
    let hasSubstantiveInbound = false;
    if (latestRows.length) {
      const latest = latestRows[0];
      const latestContent = String(latest.content || '');
      const latestDir = String(latest.direction || 'outbound');
      const currentStatus = (VALID_OUTREACH_STATUSES.has(String(creatorRow.status) as CreatorOutreachStatus)
        ? String(creatorRow.status)
        : 'queued') as CreatorOutreachStatus;

      let unreadDelta = 0;
      let nextStatus = currentStatus;
      if (addedInboundForThread > 0) {
        const fast = heuristicAnalyzeCreatorReply({
          creatorName: String(creatorRow.creator_name || name),
          gameKey: String(creatorRow.target_game_key || 'biehuang'),
          displayName: getGameDescriptor(String(creatorRow.target_game_key || 'biehuang'))?.displayName || '宋江别慌张',
          kitUrl: String(creatorRow.kit_url || kitUrl('biehuang')),
          bdWechat: 'pansy_xy',
          latestInbound: latestDir === 'inbound' ? latestContent : '',
        });
        if (fast.intent !== 'auto_reply') {
          hasSubstantiveInbound = true;
          unreadDelta = addedInboundForThread;
          nextStatus = resolveAutoOutreachStatus(currentStatus, {
            type: 'inbound_message',
            intent: fast.intent,
            extractedWechat: fast.extracted_wechat,
            extractedEmail: fast.extracted_email,
          });
        }
      }

      await pool.query(
        `UPDATE cps_creator_outreach
            SET unread_count = unread_count + ?,
                last_message_preview = ?,
                last_message_direction = ?,
                last_message_at = ?,
                status = ?,
                updated_at = ?
          WHERE id = ?`,
        [
          unreadDelta,
          cleanStr(latestContent, 240),
          latestDir,
          Number(latest.sent_at || now),
          nextStatus,
          now,
          creatorId,
        ],
      );
    }

    if (addedInboundForThread > 0 && hasSubstantiveInbound) {
      await refreshCreatorAiDraft(creatorId).catch(() => null);
      analyzed += 1;
    }
    if (addedForThread > 0) threadsSynced += 1;
  }

  return { threads_synced: threadsSynced, new_messages: newMessages, new_inbound: newInbound, analyzed };
}

export async function deleteCreatorOutreach(id: number): Promise<boolean> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM cps_creator_outreach WHERE id = ?`,
    [Number(id)],
  );
  return res.affectedRows > 0;
}

async function reconcileAutoPublishedFromWxCps(pool: mysql.Pool): Promise<void> {
  try {
    const [activePartners] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT partner_name, MAX(last_seen_date) AS latest_date
         FROM wx_cps_partners
        WHERE partner_name <> ''
          AND (video_count > 0 OR reg_new_users > 0 OR total_revenue_cny > 0)
        GROUP BY partner_name`,
    );
    if (!activePartners.length) return;
    const latestByName = new Map<string, string>();
    for (const row of activePartners) {
      const key = String(row.partner_name || '').trim().toLowerCase();
      const dt = String(row.latest_date || '').trim();
      if (key && dt) latestByName.set(key, dt);
    }
    const [contactedRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT id, creator_name, last_contacted_at
         FROM cps_creator_outreach
        WHERE status IN ('contacted', 'replied', 'kit_sent')
          AND last_contacted_at IS NOT NULL`,
    );
    const now = Date.now();
    for (const c of contactedRows) {
      const key = String(c.creator_name || '').trim().toLowerCase();
      const latestSeen = latestByName.get(key);
      if (!latestSeen) continue;
      const contactedDay = toShanghaiDateKey(Number(c.last_contacted_at));
      // 仅当建联日期当天或之后在微信 CPS 实结表中出现真实跑量，才自动升级为「已出片」
      if (latestSeen >= contactedDay) {
        await pool.query(
          `UPDATE cps_creator_outreach SET status = 'published', updated_at = ? WHERE id = ?`,
          [now, Number(c.id)],
        );
      }
    }
  } catch {
    // non-fatal background reconciliation
  }
}

export async function getCreatorOutreachOverview(filters?: {
  platform?: string;
  status?: string;
  gameKey?: string;
}): Promise<CreatorOutreachOverviewResponse> {
  await ensureEcosystemTables();
  const pool = await getMysqlPool();
  await reconcileAutoPublishedFromWxCps(pool);

  const [allRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM cps_creator_outreach
      ORDER BY
        (unread_count > 0) DESC,
        FIELD(status, 'replied', 'published', 'kit_sent', 'contacted', 'queued', 'declined'),
        COALESCE(last_message_at, 0) DESC,
        (contact_wechat <> '' OR contact_email <> '' OR contact_phone <> '') DESC,
        (entity_type = 'mcn') DESC,
        follower_count DESC,
        id DESC`,
  );
  const allCreators = allRows.map((r) => mapOutreachRow(r as Record<string, unknown>));

  const summaryByStatus: Record<CreatorOutreachStatus, number> = {
    queued: 0,
    contacted: 0,
    replied: 0,
    kit_sent: 0,
    published: 0,
    declined: 0,
  };
  for (const c of allCreators) {
    summaryByStatus[c.status] += 1;
  }

  let filtered = allCreators;
  if (filters?.platform && filters.platform !== 'all') {
    filtered = filtered.filter((c) => c.platform === filters.platform);
  }
  if (filters?.status && filters.status !== 'all') {
    filtered = filtered.filter((c) => c.status === filters.status);
  }
  if (filters?.gameKey && filters.gameKey !== 'all') {
    const gk = resolveCanonicalGameKey(filters.gameKey);
    filtered = filtered.filter((c) => c.target_game_key === gk);
  }

  // 双平台（微信 + 抖音）CPS 联合概览
  const today = toShanghaiDateKey(Date.now());
  const d7Start = addDays(today, -6);
  const d30Start = addDays(today, -29);

  const wxScenesMap = await listWxCpsSceneConfigsMap().catch(() => new Map());
  let wechatEnabledGames = 0;
  for (const [, scenes] of wxScenesMap.entries()) {
    if (scenes.fuwu.open || scenes.shortvideo.open || scenes.public_account.open) {
      wechatEnabledGames += 1;
    }
  }

  let wechatActiveGames = 0;
  let wechatRev7d = 0;
  try {
    const [wxRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT COUNT(DISTINCT CASE WHEN reg_new_users > 0 OR total_revenue_cny > 0 THEN game_key END) AS active_games,
              ROUND(SUM(total_revenue_cny), 2) AS rev_7d
         FROM wx_cps_daily_metrics
        WHERE date_key BETWEEN ? AND ?
          AND scene = 'all'`,
      [d7Start, today],
    );
    wechatActiveGames = Number(wxRows[0]?.active_games || 0);
    wechatRev7d = round2(Number(wxRows[0]?.rev_7d || 0));
  } catch {
    // ignore
  }

  // 抖音 CPS / 发行人计划就绪度（来自 ALL_GAMES.douyinAppId + DOUYIN_PUBLISHER_GAME_MAPPINGS + business_daily_inputs）
  const douyinConfiguredSet = new Set(
    getConfig().douyinPublisher.gameMappings.map((m) => resolveCanonicalGameKey(m.gameKey)),
  );
  const dyRevMap = new Map<string, { rev7d: number; rev30d: number }>();
  try {
    const [dyBizRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key,
              ROUND(SUM(CASE WHEN date_key BETWEEN ? AND ? THEN IFNULL(douyin_ad_revenue_cny, 0) ELSE 0 END), 2) AS rev_7d,
              ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS rev_30d
         FROM business_daily_inputs
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [d7Start, today, d30Start, today],
    );
    for (const r of dyBizRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      dyRevMap.set(gk, {
        rev7d: round2(Number(r.rev_7d || 0)),
        rev30d: round2(Number(r.rev_30d || 0)),
      });
    }
  } catch {
    // ignore
  }

  const dyActiveMap = new Map<string, number>();
  try {
    const [dyUserRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, COUNT(DISTINCT user_key) AS active_7d
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
          AND is_active = 1
        GROUP BY game_key`,
      [d7Start, today],
    );
    for (const r of dyUserRows) {
      const gk = resolveCanonicalGameKey(String(r.game_key || ''));
      dyActiveMap.set(gk, (dyActiveMap.get(gk) || 0) + Number(r.active_7d || 0));
    }
  } catch {
    // ignore
  }

  const douyinGames: DouyinCpsReadinessRow[] = ALL_GAMES.filter((g) => Boolean(g.douyinAppId))
    .map((g) => {
      const configured = douyinConfiguredSet.has(g.gameKey);
      const rev = dyRevMap.get(g.gameKey) || { rev7d: 0, rev30d: 0 };
      const status: DouyinCpsReadinessRow['status'] =
        rev.rev30d > 0 ? 'live_monetizing' : configured ? 'configured_ready' : 'pending_bind';
      const nextAction =
        status === 'live_monetizing'
          ? '抖音变现已跑通，立即在抖音游戏发行人计划开 45%–55% 纯 CPS 任务并派发领料站'
          : status === 'configured_ready'
            ? '已接入抖音流量主拉数，确认游戏发行人计划任务开启后对接抖音达人'
            : '已持有抖音 AppID，待补齐抖音流量主密钥与发行人计划纯 CPS 任务';
      return {
        game_key: g.gameKey,
        display_name: g.displayName,
        douyin_app_id: g.douyinAppId || '',
        publisher_configured: configured,
        rev_7d_cny: rev.rev7d,
        rev_30d_cny: rev.rev30d,
        active_users_7d: dyActiveMap.get(g.gameKey) || 0,
        status,
        next_action: nextAction,
      };
    })
    .sort((a, b) => b.rev_30d_cny - a.rev_30d_cny || Number(b.publisher_configured) - Number(a.publisher_configured));

  const douyinRev7d = round2(douyinGames.reduce((s, x) => s + x.rev_7d_cny, 0));
  const douyinRev30d = round2(douyinGames.reduce((s, x) => s + x.rev_30d_cny, 0));

  // 区分真实可联资产（MCN/个人、有直联微信邮箱、可派站内私信、未读回复、分平台汇总）
  let realCreatorsCount = 0;
  let templateSlotsCount = 0;
  let mcnCount = 0;
  let directContactCount = 0;
  let dmReadyCount = 0;
  let dmQueuedCount = 0;
  let dmSentCount = 0;
  let totalUnreadMessages = 0;
  let repliedThreadsCount = 0;
  const platformCounts: Partial<Record<PublisherPlatform, { total: number; unread: number; dm_ready: number; direct: number }>> = {};

  for (const c of allCreators) {
    const handle = String(c.contact_handle || '').trim();
    const hasDirect = Boolean(c.contact_wechat || c.contact_email || c.contact_phone);
    const isTemplate = !hasDirect && !c.profile_url && (!handle || handle.startsWith('待填'));
    if (isTemplate) {
      templateSlotsCount += 1;
    } else {
      realCreatorsCount += 1;
      if (c.entity_type === 'mcn') mcnCount += 1;
      if (hasDirect) directContactCount += 1;
      if (c.can_direct_dm) dmReadyCount += 1;
      if (c.dm_job_status === 'queued' || c.dm_job_status === 'sending') dmQueuedCount += 1;
      if (c.dm_job_status === 'sent') dmSentCount += 1;
      totalUnreadMessages += Number(c.unread_count || 0);
      if (c.status === 'replied' || c.last_message_direction === 'inbound') repliedThreadsCount += 1;

      const pc = platformCounts[c.platform] || { total: 0, unread: 0, dm_ready: 0, direct: 0 };
      pc.total += 1;
      pc.unread += Number(c.unread_count || 0);
      if (c.can_direct_dm) pc.dm_ready += 1;
      if (hasDirect) pc.direct += 1;
      platformCounts[c.platform] = pc;
    }
  }

  // Top 8 现金牛实测微信 CPS 分佣雷达（实时对照：线上当前挂几成 vs 目标高佣，防话术与后台错位）
  const svAuthorsMap = new Map<string, number>();
  try {
    const [svRows] = await pool.query<mysql.RowDataPacket[]>(
      `SELECT game_key, MAX(video_authors) AS max_authors
         FROM wx_cps_daily_metrics
        WHERE date_key BETWEEN ? AND ? AND scene = 'shortvideo'
        GROUP BY game_key`,
      [d30Start, today],
    );
    for (const r of svRows) {
      svAuthorsMap.set(resolveCanonicalGameKey(String(r.game_key || '')), Number(r.max_authors || 0));
    }
  } catch {
    // ignore
  }

  const rev100Map = new Map<string, number | null>();
  try {
    const portfolio14 = await getPublishingPortfolioOverview({ days: 14 });
    for (const g of portfolio14.games || []) {
      rev100Map.set(g.game_key, g.rev_per_100_new_cny ?? null);
    }
  } catch {
    // ignore
  }

  const targetCommissionSeeds: Array<{
    game_key: string;
    target_pct: number;
    target_label: string;
    task_title: string;
  }> = [
    {
      game_key: 'songjiang',
      target_pct: 45,
      target_label: '微信官方顶格 45%（+30天回流）',
      task_title: '【微信顶格45%高变现王牌】水墨汉字×麻将听牌塔防《营救宋江》附30fps无水印母带与B站60s参考',
    },
    {
      game_key: 'dresssort',
      target_pct: 45,
      target_label: '微信官方顶格 45%（+30天回流）',
      task_title: '【微信顶格45%强迫症治愈爆款】高定衣帽间整理换装《一裙又一裙》小红书/视频号女性向高转化',
    },
    {
      game_key: 'petTower',
      target_pct: 45,
      target_label: '微信顶格 45% / 抖音 50%-55%',
      task_title: '【微信顶格45%经典转珠平替】7×6自由转珠国风灵宠爬塔《灵宠消消塔》老转珠党高完播高留存',
    },
    {
      game_key: 'huahua',
      target_pct: 45,
      target_label: '微信顶格 45% / 抖音 50%-55%',
      task_title: '【微信顶格45%治愈模拟高单产】手绘阳光玻璃花房《花花妙屋》附30fps实机+小红书4图参考',
    },
    {
      game_key: 'biehuang',
      target_pct: 45,
      target_label: '微信官方顶格 45%（+30天回流）',
      task_title: '【微信顶格45%新游冲榜】Q萌手办水浒二合清屏《宋江别慌张》附10套防查重脚本+真福利口令',
    },
    {
      game_key: 'blackrosa',
      target_pct: 45,
      target_label: '微信官方顶格 45%（+30天回流）',
      task_title: '【微信顶格45%高eCPM割草】汉字当炮弹守城《墨字防线》附30fps清屏母带与60s机制拆解',
    },
    {
      game_key: 'jiancai',
      target_pct: 40,
      target_label: '40%–45% 高留存泛流',
      task_title: '【40%-45%高次留泛流】河沿早市狂扫解压《扫荡菜场》全年龄零门槛高留存，纯CPS稳赚',
    },
    {
      game_key: 'hotpot',
      target_pct: 35,
      target_label: '35%–45% 全司泛流头牌',
      task_title: '【高转化泛流解压爆款】Q弹水果锅×果茶店《别捞水果》上手1秒即懂高转化，纯CPS零风险',
    },
  ];

  const commissionRadar: LiveCommissionGapRow[] = targetCommissionSeeds.map((item) => {
    const desc = getGameDescriptor(item.game_key);
    const scenes = wxScenesMap.get(item.game_key);
    const liveSvOpen = Boolean(scenes?.shortvideo?.open);
    const liveSvPct = Number(scenes?.shortvideo?.reg_pct || 0);
    const liveFuwuPct = Number(scenes?.fuwu?.reg_pct || 0);
    return {
      game_key: item.game_key,
      display_name: desc?.displayName || item.game_key,
      wechat_app_id: desc?.wechatAppId || '',
      rev_per_100_new_cny: rev100Map.get(item.game_key) ?? null,
      live_shortvideo_open: liveSvOpen,
      live_shortvideo_pct: liveSvPct,
      live_fuwu_pct: liveFuwuPct,
      target_shortvideo_pct: item.target_pct,
      target_label: item.target_label,
      needs_raise: !liveSvOpen || liveSvPct < item.target_pct,
      sv_authors_30d: svAuthorsMap.get(item.game_key) || 0,
      kit_url: kitUrl(item.game_key),
      task_title: item.task_title,
    };
  });

  const partnerContact = await getCreatorPartnerContact().catch(() => ({ ...DEFAULT_CREATOR_PARTNER_CONTACT }));
  const dmQuotaToday: Partial<Record<PublisherPlatform, CreatorDmDailyQuota>> =
    await getCreatorDmDailyQuota().catch(() => ({}));
  const dmPendingUncontactedCount =
    Number(dmQuotaToday.bilibili?.pending_uncontacted || 0) +
    Number(dmQuotaToday.douyin?.pending_uncontacted || 0);

  return {
    ok: true,
    total_creators: allCreators.length,
    real_creators_count: realCreatorsCount,
    template_slots_count: templateSlotsCount,
    mcn_count: mcnCount,
    direct_contact_count: directContactCount,
    dm_ready_count: dmReadyCount,
    dm_queued_count: dmQueuedCount,
    dm_sent_count: dmSentCount,
    dm_pending_uncontacted_count: dmPendingUncontactedCount,
    total_unread_messages: totalUnreadMessages,
    replied_threads_count: repliedThreadsCount,
    platform_counts: platformCounts,
    dm_quota_today: dmQuotaToday,
    summary_by_status: summaryByStatus,
    creators: filtered,
    partner_contact: partnerContact,
    commission_radar: commissionRadar,
    dual_platform_cps: {
      wechat_enabled_games: wechatEnabledGames,
      wechat_active_games: wechatActiveGames,
      wechat_rev_7d_cny: wechatRev7d,
      douyin_total_apps: douyinGames.length,
      douyin_configured_games: douyinGames.filter((d) => d.publisher_configured).length,
      douyin_rev_7d_cny: douyinRev7d,
      douyin_rev_30d_cny: douyinRev30d,
      douyin_games: douyinGames,
    },
  };
}

// ============================================================================
// 2. M3.3 全工作室 15 游官方生态与 ASO 就绪度体检（0–100 确定性打分）
// ============================================================================

export function computeEcosystemReadinessScore(checks: EcosystemAuditDimension[]): {
  score: number;
  grade: 'S' | 'A' | 'B' | 'C';
} {
  const maxTotal = checks.reduce((s, c) => s + c.max_score, 0);
  const rawScore = checks.reduce((s, c) => s + c.score, 0);
  const score = maxTotal > 0 ? Math.max(0, Math.min(100, Math.round((rawScore / maxTotal) * 100))) : 0;
  const grade: 'S' | 'A' | 'B' | 'C' = score >= 85 ? 'S' : score >= 70 ? 'A' : score >= 50 ? 'B' : 'C';
  return { score, grade };
}

export async function getStudioEcosystemAudit(): Promise<StudioEcosystemAuditResponse> {
  assertMysql();
  const pool = await getMysqlPool();
  const today = toShanghaiDateKey(Date.now());
  const d7Start = addDays(today, -6);

  async function safeQuery(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
    try {
      const [rows] = await pool.query<mysql.RowDataPacket[]>(sql, params);
      return rows as Array<Record<string, unknown>>;
    } catch {
      return [];
    }
  }

  const [
    wxScenesMap,
    matrixRules,
    userRows,
    bizRows,
    jobRows,
    creativeRows,
  ] = await Promise.all([
    listWxCpsSceneConfigsMap().catch(() => new Map()),
    listMatrixCrossPromoRules({ enabledOnly: true }).catch(() => []),
    safeQuery(
      `SELECT game_key,
              COUNT(DISTINCT CASE WHEN is_active = 1 THEN user_key END) AS wau_7d,
              COUNT(DISTINCT CASE WHEN first_seen_date BETWEEN ? AND ? THEN user_key END) AS new_7d,
              SUM(CASE WHEN is_active = 1 THEN IFNULL(share_cnt, 0) ELSE 0 END) AS share_7d
         FROM analytics_user_daily
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [d7Start, today, d7Start, today],
    ),
    safeQuery(
      `SELECT game_key,
              ROUND(SUM(IFNULL(wechat_ad_revenue_cny, 0) + IFNULL(douyin_ad_revenue_cny, 0)), 2) AS real_rev_7d
         FROM business_daily_inputs
        WHERE date_key BETWEEN ? AND ?
        GROUP BY game_key`,
      [d7Start, today],
    ),
    safeQuery(
      `SELECT game_key,
              SUM(CASE WHEN status = 'succeeded' THEN 1 ELSE 0 END) AS published_cnt,
              SUM(CASE WHEN status = 'pending_review' THEN 1 ELSE 0 END) AS pending_cnt
         FROM wx_channels_publish_jobs
        WHERE action = 'publish_video'
        GROUP BY game_key`,
    ),
    safeQuery(
      `SELECT game_key, COUNT(1) AS creative_cnt
         FROM promo_creatives
        GROUP BY game_key`,
    ),
  ]);

  const kitMap = new Map(listPublicCreatorKitCatalog().map((k) => [k.game_key, k]));
  const outboundSet = new Set(matrixRules.map((r) => r.source_game_key));
  const inboundSet = new Set(matrixRules.map((r) => r.target_game_key));

  const userMap = new Map<string, { wau: number; new7d: number; share7d: number }>();
  for (const r of userRows) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    const cur = userMap.get(gk) || { wau: 0, new7d: 0, share7d: 0 };
    cur.wau += Number(r.wau_7d || 0);
    cur.new7d += Number(r.new_7d || 0);
    cur.share7d += Number(r.share_7d || 0);
    userMap.set(gk, cur);
  }

  const revMap = new Map<string, number>();
  for (const r of bizRows) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    revMap.set(gk, round2((revMap.get(gk) || 0) + Number(r.real_rev_7d || 0)));
  }

  const jobMap = new Map<string, { published: number; pending: number }>();
  for (const r of jobRows) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    const cur = jobMap.get(gk) || { published: 0, pending: 0 };
    cur.published += Number(r.published_cnt || 0);
    cur.pending += Number(r.pending_cnt || 0);
    jobMap.set(gk, cur);
  }

  const creativeMap = new Map<string, number>();
  for (const r of creativeRows) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    creativeMap.set(gk, (creativeMap.get(gk) || 0) + Number(r.creative_cnt || 0));
  }

  const galaxyLabelMap = new Map(STUDIO_GALAXIES.map((g) => [g.id, g.shortLabel]));

  const games: EcosystemAuditGameRow[] = ALL_GAMES.map((g) => {
    const galaxy = resolveGameGalaxy(g.gameKey);
    const scenes = wxScenesMap.get(g.gameKey);
    const fuwuOpen = Boolean(scenes?.fuwu?.open);
    const svOpen = Boolean(scenes?.shortvideo?.open);
    const oaOpen = Boolean(scenes?.public_account?.open);
    const cpsScore = fuwuOpen && svOpen ? 20 : fuwuOpen || svOpen || oaOpen ? 10 : 0;

    const hasOut = outboundSet.has(g.gameKey);
    const hasIn = inboundSet.has(g.gameKey);
    const matrixScore = hasOut && hasIn ? 15 : hasOut || hasIn ? 10 : 0;

    const kit = kitMap.get(g.gameKey);
    const kitScore = kit && kit.video_count > 0 ? 20 : kit ? 10 : 0;

    const jobs = jobMap.get(g.gameKey) || { published: 0, pending: 0 };
    const creativeCnt = creativeMap.get(g.gameKey) || 0;
    const contentScore = jobs.published > 0 ? 15 : jobs.pending > 0 || creativeCnt > 0 ? 8 : 0;

    const u = userMap.get(g.gameKey) || { wau: 0, new7d: 0, share7d: 0 };
    const hasMultiPlatform = Boolean(g.douyinAppId || g.taptapAppId);
    const communityScore =
      u.share7d > 0 && hasMultiPlatform ? 15 : u.share7d > 0 || hasMultiPlatform ? 10 : g.wechatAppId ? 5 : 0;

    const rev7d = revMap.get(g.gameKey) || 0;
    const monScore = u.wau >= 30 && rev7d > 0 ? 15 : u.wau > 0 || rev7d > 0 ? 8 : 0;

    const checks: EcosystemAuditDimension[] = [
      {
        key: 'cps_ready',
        label: '微信 CPS 开通',
        score: cpsScore,
        max_score: 20,
        status: cpsScore === 20 ? 'pass' : cpsScore > 0 ? 'partial' : 'missing',
        detail:
          cpsScore === 20
            ? `服务商(${scenes.fuwu.reg_pct}%) + 短视频(${scenes.shortvideo.reg_pct}%) 双开`
            : cpsScore > 0
              ? `仅部分场景开启（服务商:${fuwuOpen ? '开' : '关'} / 短视频:${svOpen ? '开' : '关'}）`
              : '尚未开通微信小游戏 CPS 任务分成',
      },
      {
        key: 'matrix_ready',
        label: '15游矩阵互推',
        score: matrixScore,
        max_score: 15,
        status: matrixScore === 15 ? 'pass' : matrixScore > 0 ? 'partial' : 'missing',
        detail:
          hasOut && hasIn
            ? '已双向接入（既外导又承接新客）'
            : hasOut
              ? '已接入外导源游，可补承接互推'
              : hasIn
                ? '正在承接矩阵导流，可补外导回环'
                : '尚未启用任何矩阵互推连线',
      },
      {
        key: 'creator_kit_ready',
        label: '达人领料站',
        score: kitScore,
        max_score: 20,
        status: kitScore === 20 ? 'pass' : kitScore > 0 ? 'partial' : 'missing',
        detail:
          kit && kit.video_count > 0
            ? `已上线免登录领料站（${kit.video_count} 条实机素材 · ${kit.script_count} 套脚本）`
            : kit
              ? `已建领料站（${kit.script_count} 套脚本），缺无水印实机母带`
              : '尚未入驻达人领料站，外部达人无素材可拿',
      },
      {
        key: 'content_ready',
        label: '五平台成片分发',
        score: contentScore,
        max_score: 15,
        status: contentScore === 15 ? 'pass' : contentScore > 0 ? 'partial' : 'missing',
        detail:
          jobs.published > 0
            ? `已实发 ${jobs.published} 条 · 待审 ${jobs.pending} 条 · 创意库 ${creativeCnt} 条`
            : jobs.pending > 0 || creativeCnt > 0
              ? `已有待审 ${jobs.pending} 条 / 创意 ${creativeCnt} 条，待一键批准发片`
              : '五平台自动发片队列为空',
      },
      {
        key: 'community_ready',
        label: '社交裂变 & 多端生态',
        score: communityScore,
        max_score: 15,
        status: communityScore === 15 ? 'pass' : communityScore >= 10 ? 'partial' : 'missing',
        detail: `7日分享 ${u.share7d} 次 · ${g.douyinAppId ? '抖音已建' : '仅微信'}${g.taptapAppId ? ' · TapTap已挂' : ''}`,
      },
      {
        key: 'monetization_180d',
        label: '活跃与商业化/180天激励',
        score: monScore,
        max_score: 15,
        status: monScore === 15 ? 'pass' : monScore > 0 ? 'partial' : 'missing',
        detail: `7日 WAU ${u.wau} 人 · 实结流水 ¥${rev7d.toFixed(2)}`,
      },
    ];

    const { score, grade } = computeEcosystemReadinessScore(checks);

    // 找出失分最多的一项作为 1-click 修复入口
    const worst = [...checks].sort((a, b) => (b.max_score - b.score) - (a.max_score - a.score))[0];
    const gapToTab: Record<EcosystemAuditDimension['key'], { label: string; tab: string }> = {
      cps_ready: { label: '去开通 CPS', tab: 'cps_hub' },
      matrix_ready: { label: '去连矩阵互推', tab: 'matrix_evolution' },
      creator_kit_ready: { label: '补实机领料包', tab: 'cps_hub' },
      content_ready: { label: '去五平台发片', tab: 'official_studio' },
      community_ready: { label: '查社交与流量', tab: 'traffic_ledger' },
      monetization_180d: { label: '查营收与回本', tab: 'traffic_ledger' },
    };
    const actionMeta = worst && worst.score < worst.max_score
      ? gapToTab[worst.key]
      : { label: '全绿 · 扩量巡检', tab: 'cps_hub' };

    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      galaxy,
      galaxy_label: galaxyLabelMap.get(galaxy) || galaxy,
      wechat_app_id: g.wechatAppId || '',
      douyin_app_id: g.douyinAppId || '',
      taptap_app_id: g.taptapAppId ?? null,
      score,
      grade,
      wau_7d: u.wau,
      new_users_7d: u.new7d,
      real_rev_7d_cny: rev7d,
      checks,
      top_gap: worst && worst.score < worst.max_score ? `${worst.label}：${worst.detail}` : '核心生态 6 项全达标，可重点冲量',
      action_label: actionMeta.label,
      target_tab: actionMeta.tab,
    };
  }).sort((a, b) => b.score - a.score || b.wau_7d - a.wau_7d);

  const gradeCounts: Record<'S' | 'A' | 'B' | 'C', number> = { S: 0, A: 0, B: 0, C: 0 };
  for (const g of games) gradeCounts[g.grade] += 1;
  const avgScore = games.length > 0 ? Math.round(games.reduce((s, g) => s + g.score, 0) / games.length) : 0;

  return {
    ok: true,
    generated_at: Date.now(),
    avg_score: avgScore,
    grade_counts: gradeCounts,
    ready_count: gradeCounts.S + gradeCounts.A,
    total_games: games.length,
    games,
  };
}

/**
 * 内容效果排行与曝光→进游转化聚合：
 * 将五平台官方实时作品曝光与互动、已发表任务归属、口令/创意直归因、48h 实时新增/搜一搜、
 * 14 天百新变现及达人领料站素材完备度打通，产出可排序的单条视频榜与跨平台母片榜。
 */
export async function getPublishingExposureFunnel(days = 14): Promise<ExposureFunnelReport> {
  assertMysql();
  const safeDays = Math.max(2, Math.min(30, Math.round(Number(days) || 14)));
  const pool = await getMysqlPool();
  const [accounts, portfolio, jobRows, creativeAttrRows, codeAttrRows] = await Promise.all([
    listWxChannelsAccounts(),
    getPublishingPortfolioOverview({ days: safeDays }),
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT id, game_key, platform, creative_id, short_title, published_feed_id, gift_code, cover_url, finished_at
           FROM wx_channels_publish_jobs
          WHERE action = 'publish_video' AND status = 'succeeded' AND publish_mode <> 'draft'
          ORDER BY id DESC LIMIT 400`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT game_key, creative_id, COUNT(*) AS users
           FROM user_attribution
          WHERE creative_id IS NOT NULL AND creative_id <> ''
          GROUP BY game_key, creative_id`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
    pool
      .query<mysql.RowDataPacket[]>(
        `SELECT game_key,
                UPPER(TRIM(COALESCE(
                  NULLIF(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.gift_code')), 'null'),
                  NULLIF(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$.backfill_code')), 'null'),
                  ''
                ))) AS gift_code,
                COUNT(*) AS users
           FROM user_attribution
          WHERE raw_json IS NOT NULL
            AND (
              JSON_EXTRACT(raw_json, '$.gift_code') IS NOT NULL
              OR JSON_EXTRACT(raw_json, '$.backfill_code') IS NOT NULL
            )
          GROUP BY game_key, gift_code`,
      )
      .then(([rows]) => rows)
      .catch(() => [] as mysql.RowDataPacket[]),
  ]);

  const publishedJobs = (jobRows || []).map((r) => ({
    id: Number(r.id),
    game_key: resolveCanonicalGameKey(String(r.game_key || '')),
    platform: (VALID_PLATFORMS.has(String(r.platform) as PublisherPlatform)
      ? String(r.platform)
      : 'wx_channels') as PublisherPlatform,
    creative_id: String(r.creative_id || ''),
    short_title: String(r.short_title || ''),
    published_feed_id: String(r.published_feed_id || ''),
    gift_code: String(r.gift_code || '').trim().toUpperCase(),
    cover_url: String(r.cover_url || '').trim(),
    finished_at: r.finished_at != null ? Number(r.finished_at) : null,
  }));

  const attributedByCreative: Record<string, number> = {};
  for (const r of creativeAttrRows || []) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    const cid = String(r.creative_id || '').trim();
    const users = Number(r.users || 0);
    if (gk && cid && users > 0) {
      attributedByCreative[`${gk}::${cid}`] = (attributedByCreative[`${gk}::${cid}`] || 0) + users;
    }
  }

  const attributedByGiftCode: Record<string, number> = {};
  for (const r of codeAttrRows || []) {
    const gk = resolveCanonicalGameKey(String(r.game_key || ''));
    const code = String(r.gift_code || '').trim().toUpperCase();
    const users = Number(r.users || 0);
    if (gk && code && users > 0) {
      attributedByGiftCode[`${gk}::${code}`] = (attributedByGiftCode[`${gk}::${code}`] || 0) + users;
    }
  }

  const pulse = portfolio.realtime_pulse;
  return buildExposureToInstallFunnel({
    windowDays: safeDays,
    accounts,
    publishedJobs,
    portfolioGames: (portfolio.games || []).map((g) => ({
      game_key: g.game_key,
      display_name: g.display_name,
      new_users: g.new_users,
      real_revenue_cny: g.real_revenue_cny,
      rev_per_100_new_cny: Number(g.rev_per_100_new_cny || 0),
      exposure_verdict: g.exposure_verdict,
    })),
    pulseSummary: {
      today_new_users: pulse?.today_new_users ?? 0,
      yesterday_same_hour_new_users: pulse?.yesterday_same_hour_new_users ?? 0,
      today_wx_search_users: pulse?.today_wx_search_users ?? 0,
      yesterday_wx_search_users: pulse?.yesterday_wx_search_users ?? 0,
    },
    gamePulse48h: (pulse?.game_pulse_48h || []).map((gp) => ({
      game_key: gp.game_key,
      today_new: gp.today_new,
      yesterday_new: gp.yesterday_new,
      today_wx_search: gp.today_wx_search,
      yesterday_wx_search: gp.yesterday_wx_search,
    })),
    creatorKitCatalog: listPublicCreatorKitCatalog().map((k) => ({
      game_key: k.game_key,
      video_count: k.video_count,
      script_count: k.script_count,
    })),
    attributedByCreative,
    attributedByGiftCode,
  });
}
