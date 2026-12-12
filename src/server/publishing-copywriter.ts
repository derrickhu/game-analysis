import { ALL_GAMES, resolveCanonicalGameKey } from '../shared/games';
import {
  COPY_ANGLE_OPTIONS,
  lintPublishingCopy,
  PLATFORM_COPY_LIMITS,
  type CopyAngle,
  type CopyLintResult,
} from '../shared/publishing-copy-lint';
import { PUBLISHER_PLATFORM_META, type PublisherPlatform } from '../shared/publishing';

export interface GenerateCopyInput {
  game_key: string;
  platform: PublisherPlatform;
  creative_id?: string;
  media_type?: 'video' | 'images';
  piece_title?: string;
  piece_summary?: string;
  current_title?: string;
  current_description?: string;
  gift_code?: string;
  angle?: CopyAngle;
  /** 是否跳过大模型直接用确定性顶配引擎（如批量秒级预览时可选） */
  prefer_fast?: boolean;
}

export interface GeneratedPlatformCopy {
  ok: boolean;
  model: string;
  platform: PublisherPlatform;
  angle: CopyAngle;
  short_title: string;
  description: string;
  tags: string[];
  gift_code: string;
  pinned_comment: string;
  rationale: string;
  lint: CopyLintResult;
}

interface GameCopyProfile {
  displayName: string;
  theme: string;
  coreHook: string;
  signatureElements: string[];
  sessionPace: string;
  audienceTone: string;
}

const GAME_COPY_PROFILES: Record<string, GameCopyProfile> = {
  biehuang: {
    displayName: '宋江别慌张',
    theme: 'Q版国风盲盒手办水浒 · 竖屏单手二合升星清屏塔防',
    coreHook: '同名梁山好汉一拖二合升星，满星觉醒全屏大招3秒清场，伴随宋江慌张求援喜剧反差',
    signatureElements: [
      '32位Q版手办质感梁山好汉（武松、林冲、扈三娘、花荣、卢俊义、鲁智深、李逵等）',
      '二合一升星质变 + 三选一肉鸽词条构筑 + 满屏58K暴击清场',
      '高俅兵临城下/查KPI职场反差喜剧，宋江急得跺脚、武松压哨救场掀桌',
      '第5关手感节奏、第8波高压极限反杀、擂鼓抽金将',
    ],
    sessionPace: '单手竖屏3分钟一局，通勤地铁/午休/睡前随时可停',
    audienceTone: '幽默接地气、节奏利落、强画面爽感、绝不说教不卖惨',
  },
  songjiang: {
    displayName: '营救宋江',
    theme: '2.5D宋画水墨 · 花炊饼招汉字兵、凑字召唤108位水浒好汉塔防',
    coreHook: '花炊饼点「聚义」招汉字兵，凑齐好汉字牌秒召九纹龙史进/武松/林冲/鲁智深，还能触发「聚义豪赌·差3必大吉」与「少华龙蛇阵」双将合体绝技清场',
    signatureElements: [
      '花炊饼点聚义招汉字兵，凑字召唤史进、朱武、武松、鲁智深等108位水浒好汉',
      '局内「聚义豪赌」（15炊饼·差3必大吉）精准听牌狙击金字翻盘',
      '双将合体绝技「少华龙蛇阵」「野猪林断风雪」满屏水墨大招横扫官兵',
      '忠义酒馆十连聚义红金大爆，宋画青绿立体战场',
    ],
    sessionPace: '单手竖屏3分钟一局，通勤午休随手开打',
    audienceTone: '国风有梗、节奏爽快、强策略反杀感、绝不卖惨',
  },
  blackrosa: {
    displayName: '墨字防线',
    theme: '粗线手绘水墨漫画 · 汉字当炮弹、组词变弹道策略割草塔防',
    coreHook: '抽汉字装上木炮，子弹穿过字牌立刻变身：万+箭=万箭齐发、冰+火=霜火双杀、秒+杀=秒杀清屏，清一波射速翻倍，关底大魔王8秒蒸发',
    signatureElements: [
      '汉字当炮弹：火、冰、炸、雷、万、箭、秒、杀随心搭配改变炮弹形态',
      '经典汉字组合：万+箭=万箭齐发箭雨铺满全屏，冰+火=霜火双杀冻住再引爆',
      '魔化无尽50波 + 每周词缀冲榜 + 关底大魔王8秒蒸发',
      '木炮/龙炮/糖果炮/黄金炮多炮台皮肤与自动道具清屏',
    ],
    sessionPace: '单手竖屏快节奏3分钟一局，怪越多越解压',
    audienceTone: '脑洞大开、爽感直接、挑衅互动感强、绝不硬广',
  },
  huahua: {
    displayName: '花花世界',
    theme: '治愈系合成/花艺经营小游戏',
    coreHook: '轻快合成连消，打造满屏治愈花园',
    signatureElements: ['满屏连消治愈感', '碎片时间放松', '高颜值花艺图鉴'],
    sessionPace: '单手随时开局，零压力放松',
    audienceTone: '温暖松弛、高颜值种草',
  },
};

function getGameCopyProfile(gameKey: string): GameCopyProfile {
  const canonical = resolveCanonicalGameKey(gameKey);
  if (GAME_COPY_PROFILES[canonical]) return GAME_COPY_PROFILES[canonical];
  const meta = ALL_GAMES.find((g) => g.gameKey === canonical);
  const name = meta?.displayName || gameKey;
  return {
    displayName: name,
    theme: '竖屏轻度休闲微信小游戏',
    coreHook: '上手零门槛、单手竖屏快节奏爽感反馈',
    signatureElements: ['3分钟轻快对局', '强正反馈爽感画面', '碎片时间解压'],
    sessionPace: '单手随时开玩、随时可停',
    audienceTone: '真实玩家口吻、克制不浮夸',
  };
}

export function inferDefaultGiftCode(platform: PublisherPlatform, creativeId = '', gameKey = 'biehuang'): string {
  const canonical = resolveCanonicalGameKey(gameKey || 'biehuang');
  if (canonical !== 'biehuang') return '';
  const num = creativeId.match(/h(\d)|wxc0(\d)|xhs0(\d)|bili0(\d)|ks0(\d)/i);
  const idx = num ? (num[1] || num[2] || num[3] || num[4] || num[5] || '1') : '1';
  if (platform === 'wx_channels') return `WXC0${idx}`;
  if (platform === 'kuaishou') return `KS0${idx}`;
  if (platform === 'xiaohongshu') return `XHS0${idx}`;
  if (platform === 'bilibili') return `BILI0${idx}`;
  return 'SONGJIANG666';
}

function inferAngle(creativeId = '', title = '', summary = ''): Exclude<CopyAngle, 'auto'> {
  const blob = `${creativeId} ${title} ${summary}`.toLowerCase();
  if (/workplace|skit|kpi|掀桌|高俅查/.test(blob)) return 'skit_meme';
  if (/devlog|手办|盲盒|画质|32\s*位|h4/.test(blob)) return 'craft_real';
  if (/desk|午休|地铁|通勤|h3_desk/.test(blob)) return 'commute_slice';
  if (/satisfy|清场|清屏|强迫症|h2/.test(blob)) return 'oddly_satisfying';
  if (/comedy|反杀|堵门|h1/.test(blob)) return 'challenge_debate';
  return 'oddly_satisfying';
}

interface CuratedPlatformPiece {
  short_title: string;
  description: string;
  tags: string[];
  pinned_comment: (code: string) => string;
}

interface CuratedBundle {
  angle: Exclude<CopyAngle, 'auto'>;
  rationale: string;
  byPlatform: Partial<Record<PublisherPlatform, CuratedPlatformPiece>> & {
    wx_channels: CuratedPlatformPiece;
    douyin: CuratedPlatformPiece;
    xiaohongshu: CuratedPlatformPiece;
    bilibili: CuratedPlatformPiece;
  };
}

/**
 * 业界顶级人工打磨级 S-Grade 母片文案母库（《宋江别慌张》首批 6 支核心母片 × 四平台完全原生异构）
 * 规则：零AI自曝、零卖惨、零通稿堆词、零正文促销清单、零跨平台串台、口令与入口全部轻巧收进置顶首评。
 */
const BIEHUANG_CURATED_PIECES: Record<string, CuratedBundle> = {
  biehuang_cinema_h3_workplace_v3: {
    angle: 'skit_meme',
    rationale: '职场反差喜剧起号：用「高俅查KPI/武松掀桌」情绪代偿抓完播与转发，正文绝不卖货，靠评论区职场共鸣撬自然流',
    byPlatform: {
      wx_channels: {
        short_title: '高俅查岗，武松当场把桌掀了',
        description:
          '高俅这波查岗简直演我老板，宋江改方案改到发疯，还好武松脾气够爆直接掀桌清场。你们上班最想让哪位好汉替你开会？',
        tags: ['水浒', '打工人日常', '职场反转', '宋江别慌张'],
        pinned_comment: (code) =>
          `想亲自掀桌解压的直接点左下角开局，进游戏左上角头像 → 口令兑换输【${code}】，领开局招募令与军饷，把第 8 波一口气推平。`,
      },
      douyin: {
        short_title: '高俅空降梁山查KPI，武松直接掀桌',
        description: '宋江改了一宿方案还是被打回，武松实在忍不了了😂 职场里最需要这种同事',
        tags: ['打工人日常', '水浒', '职场搞笑', '解压', '宋江别慌张'],
        pinned_comment: (code) =>
          `评论区好多人问游戏名：微信搜《宋江别慌张》直接可玩，左上角头像 → 口令兑换输【${code}】有开局补给，直接冲满星武松。`,
      },
      xiaohongshu: {
        short_title: '如果梁山也有KPI，武松能忍到第几秒',
        description:
          '周一早会刚被画完大饼，刷到高俅来梁山查岗这段直接笑出声。\n\n本来只是看个乐子，顺手试了两把《宋江别慌张》，发现两个一样的好汉拖到一起升星、武松满星一拳把对面清干净的那几秒，真有点解气。\n\n午休十分钟单手就能推完一局，也不用下包。你们要是宋江，会先派武松还是鲁智深去应付甲方？\n\nps. 暗号放评论区置顶了。',
        tags: ['打工人日常', '水浒', '午休解压', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信直接搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领一波开局军饷，午休刚好刷几把。`,
      },
      bilibili: {
        short_title: '当高俅空降梁山查KPI，宋江连夜改PPT，武松直接掀桌！',
        description:
          '如果梁山是个草台班子，宋江大概就是那个天天被甲方折磨的项目经理。好在武松不惯着，攒满星一拳清场看着是真解压。顺手问一句：打第 8 波你们习惯主养武松还是花荣？',
        tags: ['水浒', '整活', '打工人', '肉鸽', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接可玩，左上角头像 → 口令兑换输【${code}】领开局补给。你们打第 8 波最顺手的阵容可以甩评论区抄作业。`,
      },
    },
  },
  biehuang_cinema_h4_devlog_v3: {
    angle: 'craft_real',
    rationale: '彻底去掉“AI死磕/独立小团队连夜改”的廉价感，转为炫盲盒手办质感 + 真实手感打磨 + 评论区选角投票，拉满收藏与评论率',
    byPlatform: {
      wx_channels: {
        short_title: '32位梁山好汉做成手办太戳了',
        description:
          '扈三娘、林冲、鲁智深摆在桌面上个个像潮玩手办，拖到一起二合升星瞬间满屏清场。32位好汉里，你第一个想抽到谁？',
        tags: ['水浒', '国风潮玩', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `点左下角直接开局，进游戏左上角头像 → 口令兑换输【${code}】领开局招募令，欢迎回来晒晒你十连出的第一个金将。`,
      },
      douyin: {
        short_title: '把32位梁山好汉做成盲盒手办会怎样？',
        description:
          '扈三娘、林冲、鲁智深摆一桌真有点想收实体了。动起来打架更离谱，二合升满星直接满屏剑气。',
        tags: ['水浒', '盲盒手办', '国风', '解压瞬间', '宋江别慌张'],
        pinned_comment: (code) =>
          `问最多的游戏名放这里：微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局招募令，试试能不能一发抽到扈三娘。`,
      },
      xiaohongshu: {
        short_title: '谁把水浒好汉做成桌面盲盒手办了！！',
        description:
          '本来对水浒题材无感，结果被这组桌面手办质感硬控了十秒。\n\n扈三娘、林冲、鲁智深圆滚滚的细节做得太精致了，进战斗后两个一样的好汉往一块一拖就能升星，满屏弹幕清场特别治强迫症。\n\n顺手把第 5 关节奏也推过去了，居然完全停不下来。你们最吃哪位好汉的颜值？评论区投一票。\n\nps. 暗号放评论区置顶了。',
        tags: ['国风手办', '水浒', '颜值游戏', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局招募令，试试先抽到哪位好汉。`,
      },
      bilibili: {
        short_title: '把32位梁山好汉做成盲盒手办塔防！满星清屏这手感有点上头',
        description:
          '把第 5 关之后的二合拖拽手感和暴击反馈重新调了一遍，满星大招叠起来终于有清屏那味儿了。目前 32 位好汉里，扈三娘、林冲、鲁智深、李逵各有各的弹道套路——下个版本你们最想先看谁的新奥义？评论区直接投票。',
        tags: ['水浒', '国风', '塔防', '肉鸽', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开玩，左上角头像 → 口令兑换输【${code}】领开局补给，顺手帮我测测新版第 5 关手感够不够丝滑。`,
      },
    },
  },
  biehuang_cinema_h2_wxc02_v3: {
    angle: 'oddly_satisfying',
    rationale: '纯感官多巴胺钩：聚焦「满星三好汉3秒清空一整屏」，正文极简让位于画面解压冲击，绝不用“神器/狂喜”等廉价营销词',
    byPlatform: {
      wx_channels: {
        short_title: '3秒满屏清场，强迫症直接舒服了',
        description:
          '花荣穿云箭、卢俊义金枪、武松烈焰拳同时拉满星是什么画面？满屏官军3秒清空，下班放空看一遍真解压。',
        tags: ['强迫症舒适', '极度解压', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `点左下角直接体验满屏清场，进游戏左上角头像 → 口令兑换输【${code}】领开局招募令，凑齐三好汉直接起飞。`,
      },
      douyin: {
        short_title: '强迫症别划走！3秒清空满屏有多爽',
        description: '攒了半局就为了最后这 3 秒全屏齐射，满屏数字炸开的瞬间脑子彻底放空了。',
        tags: ['强迫症舒适', '极度解压', '视觉享受', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `同款解压游戏：微信搜《宋江别慌张》，左上角头像 → 口令兑换输【${code}】领开局补给，先拉满花荣和武松清场最快。`,
      },
      xiaohongshu: {
        short_title: '下班脑子不想转，看这3秒直接解压',
        description:
          '每天下班回家就想看点不用动脑、纯粹让人舒服的画面。\n\n把同名好汉拖一块升满星，花荣穿云箭加武松大招一齐砸下去，密密麻麻一整屏 3 秒清空，强迫症看了真的极度舒适。\n\n单手竖屏随手点两下就能玩，睡前刷两把比刷手机助眠多了。\n\nps. 暗号放评论区置顶了。',
        tags: ['极度解压', '强迫症舒适', '下班放空', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接可玩，左上角头像 → 口令兑换输【${code}】领开局招募令，三好汉齐射流谁用谁知道。`,
      },
      bilibili: {
        short_title: '强迫症慎入！把花荣、卢俊义、武松同时升满星清屏有多解压？',
        description:
          '塔防最爽的瞬间从来不是开头，而是熬过前期把主力全合到满星，三路弹幕叠在一起 3 秒清屏那一刻。目前实测花荣+武松清场效率最高，有更离谱的配阵欢迎评论区踢我。',
        tags: ['极度解压', '肉鸽塔防', '水浒', '强迫症', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局补给，顺便看看有没有老哥打出比 58K 更高的单发暴击。`,
      },
    },
  },
  biehuang_cinema_h1_wxc01_v3: {
    angle: 'challenge_debate',
    rationale: '极限残血翻盘 + 抽卡欧气钩：用「城墙剩一丝血压哨合满星武松」造紧张感与情绪释放，彻底删除违禁词“白嫖”',
    byPlatform: {
      wx_channels: {
        short_title: '高俅堵门，满星武松一拳清场',
        description:
          '高俅大军都压到城门底下了，宋江急得直跺脚，结果最后1秒合成满星武松，一拳直接反杀清屏！这波逆转真过瘾。',
        tags: ['水浒', '极限反杀', '解压瞬间', '宋江别慌张'],
        pinned_comment: (code) =>
          `点左下角直接上梁山救宋江，左上角头像 → 口令兑换输【${code}】领开局招募令，试试能不能抽到传说好汉扈三娘。`,
      },
      douyin: {
        short_title: '高俅都堵门了，满星武松一拳直接逆转',
        description: '眼看城墙只剩一丝血，最后 1 秒拖出满星武松清屏那一刻，手心全是汗。',
        tags: ['水浒', '极限反杀', '翻盘瞬间', '解压', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开局，左上角头像 → 口令兑换输【${code}】领开局招募令，第 8 波记得留大招反杀。`,
      },
      xiaohongshu: {
        short_title: '城墙剩一丝血翻盘，差点在地铁喊出来',
        description:
          '刚才通勤玩《宋江别慌张》，高俅一波冲到城门口我以为稳寄了，宋江在城楼上急得直跳脚。\n\n结果压哨拖出两个武松合了满星，一拳砸下去整屏瞬间清干净，顺手还把扈三娘抽出来了，肾上腺素直接拉满。\n\n三分钟一局随时能暂停，唯一缺点是太容易坐过站。\n\nps. 暗号放评论区置顶了。',
        tags: ['通勤消遣', '极限翻盘', '水浒', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局补给，祝你第一发就出扈三娘。`,
      },
      bilibili: {
        short_title: '高俅兵临城下城墙只剩一丝血？压哨合成满星武松一拳反杀！',
        description:
          '这把前期脸黑差点第 8 波翻车，宋江在上面已经慌得不行了，硬靠最后两秒凑出满星武松把全场清空，紧接着擂鼓还出了扈三娘。你们平时翻盘靠武松暴击流还是林冲贯穿流？',
        tags: ['水浒', '极限翻盘', '肉鸽', '塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局招募令，来试试第 8 波能不能无伤过。`,
      },
    },
  },
  bh_h3_desk_01: {
    angle: 'commute_slice',
    rationale: '小红书真实通勤/午休场景切片：去“新宠/挖到宝”广告味，用“坐过两站/单手2倍速/切消息不掉档”具体细节赢得自然收藏',
    byPlatform: {
      wx_channels: {
        short_title: '地铁三站刚好一把，单手真顺手',
        description: '通勤最怕占内存还要双手横屏的游戏，这种单手拖两下就能二合清场的水浒小游戏，午休来一把刚刚好。',
        tags: ['通勤日常', '午休放松', '水浒', '宋江别慌张'],
        pinned_comment: (code) => `点左下角直接开局，左上角头像 → 口令兑换输【${code}】领开局体力与招募令。`,
      },
      douyin: {
        short_title: '地铁三站打完一把，单手二合太顺手',
        description: '一只手扶地铁把手，另一只手就能合出满星好汉清屏，唯一缺点是容易坐过站。',
        tags: ['通勤日常', '单手游戏', '解压', '水浒', '宋江别慌张'],
        pinned_comment: (code) => `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      xiaohongshu: {
        short_title: '地铁坐过两站…这单手水浒塔防太上头',
        description:
          '午休和坐地铁最怕那种占好几个 G、还要双手横屏死盯的游戏。\n\n最近随手点开《宋江别慌张》，画风意外耐看，单手拖两个同名好汉二合升星就能推关，赶时间开 2 倍速看满屏弹幕清场特别解压，来消息随时切走也不怕掉档。\n\n唯一的问题是午休 15 分钟不知不觉就刷完了，你们通勤都在玩什么单手游戏？\n\nps. 暗号放评论区置顶了。',
        tags: ['通勤日常', '午休放松', '单手游戏', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局体力与招募令，午休刷几把刚刚好。`,
      },
      bilibili: {
        short_title: '通勤单手就能玩的竖屏水浒肉鸽，午休10分钟刚好推一局',
        description:
          '不占内存、随时暂停、单手拖拽二合升星加 2 倍速清场，属于地铁和午休随手点开最不容易累的那一档。你们平时通勤摸鱼都备了哪些轻度游戏？',
        tags: ['通勤游戏', '水浒', '肉鸽', '塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
    },
  },
  bh_h4_devlog_01: {
    angle: 'craft_real',
    rationale: '彻底删除“小团队用AI死磕国风画质/求试玩”的低档卖惨，改为纯审美种草 + 角色投票互动，贴合小红书真实高赞笔记气质',
    byPlatform: {
      wx_channels: {
        short_title: '这组水浒手办画风真有点耐看',
        description: '扈三娘、林冲、鲁智深、李逵个个像国风盲盒手办，二合升满星后的大招特效也很利落，32位好汉你最眼缘哪位？',
        tags: ['国风美学', '水浒', '盲盒手办', '宋江别慌张'],
        pinned_comment: (code) => `点左下角直接开局，左上角头像 → 口令兑换输【${code}】领开局招募令，试试先抽到哪位好汉。`,
      },
      douyin: {
        short_title: '这组水浒手办画风，第一眼就被硬控了',
        description: '把梁山好汉做成盲盒手办质感，进战斗二合升星满屏放招，32位里你最想先抽谁？',
        tags: ['国风美学', '盲盒手办', '水浒', '宋江别慌张'],
        pinned_comment: (code) => `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
      xiaohongshu: {
        short_title: '把32位梁山好汉做成手办风也太绝了',
        description:
          '滑到这组水浒角色图直接被画风戳中，扈三娘、林冲、鲁智深、李逵每个都像精致的国风盲盒手办。\n\n点进《宋江别慌张》试了几关，没想到玩法也很利落：同名好汉一拖二合升星，高星觉醒后的满屏招式特效看着很过瘾，三分钟一局完全不肝。\n\n这 32 位好汉里，你第一眼最喜欢谁的造型？\n\nps. 暗号放评论区置顶了。',
        tags: ['国风美学', '水浒', '盲盒手办', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局招募令，看看你第一个抽到哪位好汉。`,
      },
      bilibili: {
        short_title: '把32位水浒好汉做成Q版盲盒手办，进游戏动起来什么效果？',
        description:
          '从扈三娘、林冲到鲁智深、李逵，每个好汉的造型、兵器弹道和满星大招都做了区分，单手二合升星的节奏很利落。你们最想先看哪位好汉的满星实机演示？',
        tags: ['国风', '水浒', '手办', '肉鸽塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开玩，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
    },
  },

  // S 级 v4 新母片映射：《宋江别慌张》4 支 + 《营救宋江》3 支 + 《墨字防线》3 支
  biehuang_sgrade_h1_v4: {
    angle: 'challenge_debate',
    rationale: 'S级v4残血反转母片：14.3s紧凑节奏，零黑屏弹窗，靠第8波极限翻盘与主C之争撬评论盖楼',
    byPlatform: {
      wx_channels: {
        short_title: '城墙剩1%？武松压哨一拳清屏',
        description: '高俅兵临城下眼看就要翻车，最后两秒拖出满星武松一拳把整屏官军清空。第 8 波你们主养武松还是花荣？',
        tags: ['水浒', '极限翻盘', '塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `点左下角直接开局，进游戏左上角头像 → 口令兑换输【${code}】领开局招募令，试试你能不能一次过第 8 波。`,
      },
      douyin: {
        short_title: '城墙只剩一丝血，满星武松压哨一拳反杀',
        description: '眼看高俅都堵门了，最后两秒凑出满星武松直接满屏反杀。这波手心全是汗。',
        tags: ['极限反杀', '水浒', '解压瞬间', '宋江别慌张'],
        pinned_comment: (code) =>
          `问游戏名的直接看这里：微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      xiaohongshu: {
        short_title: '城墙剩一丝血翻盘，差点在地铁喊出来',
        description:
          '前面连着两把都卡在高俅第 8 波，差点以为今天过不去了。\n\n结果把铜钱全砸出来压哨拖出满星武松，一拳把满屏官军清干净那一秒，心里那口气瞬间顺了。\n\n单手竖屏三分钟一局刚好坐三站地铁，你们后期习惯主养武松还是扈三娘？\n\nps. 暗号放评论区置顶了。',
        tags: ['通勤日常', '水浒', '通关攻略', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信直接搜《宋江别慌张》就能开局，左上角头像 → 口令兑换输【${code}】领一波开局补给。`,
      },
      bilibili: {
        short_title: '高俅堵门城墙只剩1%？压哨满星武松一拳清屏反杀实录！',
        description:
          '这把前期牌运拉胯差点直接寄在第 8 波，最后两秒硬靠集中资源凑出满星武松，一拳砸下去把满屏官军清得干干净净。实测单核拉满比平均升星稳太多——武松流和花荣流你们站哪一派？',
        tags: ['水浒', '极限翻盘', '肉鸽塔防', '攻略', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接可玩，左上角头像 → 口令兑换输【${code}】领开局补给，欢迎评论区晒过关阵容。`,
      },
    },
  },
  biehuang_sgrade_h2_v4: {
    angle: 'oddly_satisfying',
    rationale: 'S级v4极度解压母片：14.6s满屏暴击割草，零废话抓完播，主打下班放空视觉多巴胺',
    byPlatform: {
      wx_channels: {
        short_title: '3秒清空满屏官军，强迫症舒服了',
        description: '下班脑子不想转？花荣穿云箭加满星武松一齐砸下去，密密麻麻一整屏 3 秒清空，看着太解压了。',
        tags: ['极度解压', '强迫症舒适', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `想自己体验 3 秒清屏的点左下角开局，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      douyin: {
        short_title: '强迫症别划走！3秒清空满屏官军有多爽',
        description: '前面攒了半局就为了最后这 3 秒全屏暴击清空，强迫症看了真的极度舒适。',
        tags: ['强迫症舒适', '极度解压', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接可玩，左上角头像 → 口令兑换输【${code}】领开局补给，前期优先合花荣配武松。`,
      },
      xiaohongshu: {
        short_title: '下班脑子不想转，看这3秒直接被治愈',
        description:
          '下班回家只想放空，不想再碰又肝又费脑子的重度游戏。\n\n随手点开《宋江别慌张》，把同名好汉拖到一起升满星，花荣穿云箭加武松大招一齐落下，一整屏官军 3 秒清干净，真的极度舒适。\n\n睡前单手刷两把很放松，你们最喜欢看哪位好汉放大招？\n\nps. 暗号放评论区置顶了。',
        tags: ['下班放空', '极度解压', '强迫症舒适', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信直接搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领一波开局补给。`,
      },
      bilibili: {
        short_title: '强迫症慎入！花荣武松卢俊义满星齐射3秒清屏有多解压？',
        description:
          '玩割草塔防最爽的从来不是前两波，而是熬过前期把三大主力拉满星，弹幕和陨石叠在一起 3 秒把满屏清空的那一刻。实测花荣配武松效率拉满，有更爽的清场阵容评论区踢我。',
        tags: ['极度解压', '强迫症舒适', '肉鸽塔防', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
    },
  },
  biehuang_sgrade_h3_v4: {
    angle: 'commute_slice',
    rationale: 'S级v4打工人解压母片：开场高燃直切单手真机清屏，零静帧废话，切中通勤午休场景',
    byPlatform: {
      wx_channels: {
        short_title: '午休单手3秒清屏，太解气了',
        description: '刚开完冗长早会脑子发胀？单手拖两个同名好汉二合升星，3 秒满屏清场，午休十分钟推两局刚刚好。',
        tags: ['打工人日常', '午休放松', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `午休想单手解压的点左下角直接开局，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      douyin: {
        short_title: '开场直接掀桌！单手摸鱼3秒清屏太上头',
        description: '一只手抓地铁扶手，另一只手就能合出满星武松清场，唯一缺点是太容易坐过站。',
        tags: ['打工人日常', '通勤日常', '解压瞬间', '宋江别慌张'],
        pinned_comment: (code) =>
          `评论区问游戏名的：微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      xiaohongshu: {
        short_title: '午休十分钟单手刷两把，差点忘记打卡',
        description:
          '坐地铁和午休最怕那种占好几个 G、还要双手横屏死盯的游戏。\n\n最近摸鱼顺手点开《宋江别慌张》，单手把两个同名好汉拖一块就能二合升星，开 2 倍速看满屏清场特别解气，来工作消息随时切走也不会掉进度。\n\n你们午休都在玩什么单手轻度小游戏？\n\nps. 暗号放评论区置顶了。',
        tags: ['午休放松', '打工人日常', '通勤日常', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信直接搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
      bilibili: {
        short_title: '午休单手就能爽推一局的竖屏水浒肉鸽，3秒满屏清场实机',
        description:
          '不用下大包、随时能暂停、单手拖拽二合升星直接看满屏大招清场，属于地铁通勤和午休放空最顺手的那一档。你们平时通勤摸鱼手机里常备啥单手小游戏？评论区安利一下。',
        tags: ['通勤游戏', '打工人', '水浒', '肉鸽塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开玩，左上角头像 → 口令兑换输【${code}】领开局补给。`,
      },
    },
  },
  biehuang_sgrade_h4_v4: {
    angle: 'craft_real',
    rationale: 'S级v4潮玩手办种草母片：13.3s盲盒手办开场直切满星大招，高颜值+评论选角投票',
    byPlatform: {
      wx_channels: {
        short_title: '32位水浒好汉做成手办太戳了',
        description: '把扈三娘、林冲、鲁智深做成圆滚滚的国风桌面盲盒手办，合满星满屏大招太带感了。你最想先抽哪位？',
        tags: ['国风潮玩', '水浒', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `点左下角进游戏抽你的第一位梁山手办，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
      douyin: {
        short_title: '把32位水浒好汉做成盲盒手办，动起来太帅',
        description: '扈三娘、林冲、鲁智深摆一桌像真手办，拖一块升满星直接满屏大招清场。',
        tags: ['盲盒手办', '国风', '水浒', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》即点即玩，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
      xiaohongshu: {
        short_title: '谁把32位水浒好汉做成桌面盲盒手办了！！',
        description:
          '本来对水浒题材无感，结果被这组圆滚滚的国风手办质感硬控了十秒。\n\n扈三娘、林冲、鲁智深的兵器细节都很精致，进局后两个一样的好汉拖到一起就能升星，满屏剑气清场特别治强迫症。\n\n32 位好汉里你最吃谁的颜值？评论区投一票。\n\nps. 暗号放评论区置顶了。',
        tags: ['国风手办', '盲盒', '颜值游戏', '微信小游戏', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接玩，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
      bilibili: {
        short_title: '把32位水浒好汉做成桌面盲盒手办塔防！满星大招实机展示',
        description:
          '每个好汉从造型、兵器弹道到满星清屏大招都做了独立区分，桌面盲盒的圆润质感配快节奏二合升星意外契合。评论区点菜：32 位梁山好汉里你最想先看谁的满星实机演示？',
        tags: ['水浒', '盲盒手办', '国风', '肉鸽塔防', '宋江别慌张'],
        pinned_comment: (code) =>
          `微信搜《宋江别慌张》直接开玩，左上角头像 → 口令兑换输【${code}】领开局招募令。`,
      },
    },
  },

  // 《营救宋江》S 级 v4 首批 3 支母片（真实 v1.3.5 玩法）
  songjiang_sgrade_h1_v4: {
    angle: 'oddly_satisfying',
    rationale: '《营救宋江》核心差异化钩子：花炊饼招汉字兵→凑字秒召九纹龙史进横扫官兵，前2秒抓好奇心与猜字互动',
    byPlatform: {
      wx_channels: {
        short_title: '花炊饼招汉字兵，凑字召史进！',
        description: '花炊饼点聚义招出汉字兵，凑齐字牌瞬间召出九纹龙史进一枪横扫官兵！你能猜出哪两个字能拼出武松吗？',
        tags: ['汉字游戏', '水浒', '国风塔防', '营救宋江'],
        pinned_comment: () =>
          '点左下角直接开一局，花炊饼凑字召唤你的第一位梁山大将！评论区猜猜哪几个字能凑出林冲？',
      },
      douyin: {
        short_title: '把水浒好汉拆成汉字兵？凑齐一枪横扫官兵',
        description: '花炊饼招汉字兵凑出九纹龙史进，一枪清场这水墨手感太带劲了。',
        tags: ['汉字游戏', '水浒', '国风', '营救宋江'],
        pinned_comment: () =>
          '问游戏名的看这里：微信直接搜《营救宋江》免下载就能开局，第一回直接凑九纹龙史进推图！',
      },
      xiaohongshu: {
        short_title: '把水浒好汉做成宋画水墨字牌，太有巧思了',
        description:
          '刷到这款《营救宋江》第一眼就被它的宋画青绿水墨战场吸引住了。\n\n玩法也很新鲜：花炊饼点聚义招汉字兵，把对应汉字凑齐就能直接召出九纹龙史进、朱武这些梁山好汉上阵，一枪扫平对面官兵特别解压。\n\n三分钟一局随时可停，你们最先凑出来的是哪位好汉？',
        tags: ['水墨国风', '汉字游戏', '水浒', '微信小游戏', '营救宋江'],
        pinned_comment: () =>
          '微信直接搜《营救宋江》即点即玩，开局进第一回就能体验凑字召史进！',
      },
      bilibili: {
        short_title: '花炊饼招汉字兵凑108好汉？这宋画水墨水浒塔防有点东西！',
        description:
          '把水浒名将做成汉字拼合机制：攒炊饼点聚义抽字兵，凑出史进、鲁智深、武松直接下场横扫官兵，宋画青绿青石阶的美术辨识度拉满。问一句，108 将里你们最先凑齐的是哪一位？',
        tags: ['水浒', '汉字游戏', '水墨国风', '塔防', '营救宋江'],
        pinned_comment: () =>
          '微信搜《营救宋江》直接可玩，不用下载安装包。你们第一回最快几波凑出九纹龙史进？评论区报个战绩。',
      },
    },
  },
  songjiang_sgrade_h2_v4: {
    angle: 'challenge_debate',
    rationale: '《营救宋江》高压翻盘钩子：豪赌聚义听牌出金字 + 双将合体绝技「少华龙蛇阵」瞬间清屏，拉高完播与策略讨论',
    byPlatform: {
      wx_channels: {
        short_title: '差一字就翻车？豪赌合体技清场',
        description: '官兵压境就差最后一个字听牌？直接点「豪赌聚义」搏出 2 级金字，史进加朱武双将合体少华龙蛇阵瞬间翻盘！',
        tags: ['极限翻盘', '水浒', '策略塔防', '营救宋江'],
        pinned_comment: () =>
          '点左下角亲自试试「豪赌聚义 + 少华龙蛇阵」翻盘手感，你最多连赢过几回？',
      },
      douyin: {
        short_title: '听牌差最后一字！豪赌出金字合体技直接清屏',
        description: '15 炊饼搏一把豪赌聚义直接出金字，史进朱武合体少华龙蛇阵清场太解气。',
        tags: ['极限翻盘', '水浒', '策略塔防', '营救宋江'],
        pinned_comment: () =>
          '微信搜《营救宋江》直接可玩！凑齐史进 + 朱武立刻解锁右下角「少华龙蛇阵」合体大招。',
      },
      xiaohongshu: {
        short_title: '听牌差一个字差点翻车！合体技清屏太爽了',
        description:
          '玩《营救宋江》最让人心跳加速的瞬间，绝对是官兵快冲到城门、好汉听牌只差最后一个字的时候。\n\n咬牙花 15 炊饼点一把「豪赌聚义」直接搏出 2 级金字，凑齐史进和朱武瞬间点亮右下角「少华龙蛇阵」，双将合体一发清屏真的浑身舒畅。\n\n你们打到后面更爱用少华龙蛇阵还是野猪林断风雪？',
        tags: ['极限翻盘', '水墨国风', '策略小游戏', '微信小游戏', '营救宋江'],
        pinned_comment: () =>
          '微信直接搜《营救宋江》即点即玩，记得攒炊饼试试豪赌听牌狙击金字！',
      },
      bilibili: {
        short_title: '官兵压境听牌差一字！豪赌出金字触发「少华龙蛇阵」满屏翻盘',
        description:
          '这波差点被宿敌王进直接冲穿防线，靠局内「豪赌聚义」差三必大吉搏出 2 级金字，凑出史进+朱武触发双将合体绝技「少华龙蛇阵」直接逆转清场。四组双将合体技里你们最顺手哪一套？',
        tags: ['极限翻盘', '水浒', '策略塔防', '国风', '营救宋江'],
        pinned_comment: () =>
          '微信搜《营救宋江》即可开局，四组水浒双将合体绝技都在局内可以直接凑，欢迎评论区聊流派。',
      },
    },
  },
  songjiang_sgrade_h3_v4: {
    angle: 'craft_real',
    rationale: '《营救宋江》收集与审美钩子：宋画水墨108将 + 忠义酒馆十连聚义红金大爆，撬动收藏率与点将投票',
    byPlatform: {
      wx_channels: {
        short_title: '忠义酒馆十连双红金，关胜燕青！',
        description: '大漆金边卡面配上宋画水墨 108 好汉，忠义酒馆十连聚义一发双红金炸出关胜和燕青！你最想点哪位大将？',
        tags: ['水墨国风', '水浒', '十连抽卡', '营救宋江'],
        pinned_comment: () =>
          '点左下角进忠义酒馆试试今天手气，通关第一回还送十连聚义券，评论区晒晒你出了哪位天罡绝品！',
      },
      douyin: {
        short_title: '宋画水墨108将！忠义酒馆十连一发双红金',
        description: '关胜加燕青双天罡绝品一起蹦出来，这大漆金边卡面质感真耐看。',
        tags: ['水浒', '国风', '欧气瞬间', '营救宋江'],
        pinned_comment: () =>
          '微信搜《营救宋江》直接可玩，首通第一回就领迎新十连聚义券，来试试能出几位天罡绝品！',
      },
      xiaohongshu: {
        short_title: '这水墨大漆金边108将卡面也太精致了吧',
        description:
          '本来只是冲着汉字塔防点开《营救宋江》，结果被忠义酒馆这组宋画水墨大漆金边卡面惊艳到了。\n\n通关第一回领到迎新十连聚义券，随手一抽直接红金大爆出了关胜和燕青，旁边还有林冲和萧让，集邮控直接走不动道。\n\n一百单八将里你最想先把谁升到满星？',
        tags: ['水墨国风', '水浒', '颜值游戏', '微信小游戏', '营救宋江'],
        pinned_comment: () =>
          '微信直接搜《营救宋江》即点即玩，过完第一回就能去忠义酒馆免费来一发十连聚义！',
      },
      bilibili: {
        short_title: '把108位水浒好汉做成宋画大漆金边卡！忠义酒馆十连双红金实录',
        description:
          '从青石厚阶的水墨战场到忠义酒馆的大漆金边立绘，整套宋代国风审美非常统一。十连直接出了关胜、燕青双天罡绝品外加林冲，全图鉴 108 将慢慢养很有收集欲。评论区晒晒你们第一发十连出了谁？',
        tags: ['水墨国风', '水浒', '抽卡', '策略塔防', '营救宋江'],
        pinned_comment: () =>
          '微信搜《营救宋江》直接开玩，通关第一回直接领十连聚义券，来评论区比比欧气。',
      },
    },
  },

  // 《墨字防线》S 级 v4 首批 3 支母片（真实 30fps 实机）
  blackrosa_sgrade_h1_v4: {
    angle: 'oddly_satisfying',
    rationale: '《墨字防线》王牌爆款公式：汉字当炮弹 + 万+箭=万箭齐发铺满全屏，前2秒强脑洞+极度解压清场',
    byPlatform: {
      wx_channels: {
        short_title: '汉字当炮弹！万+箭直接万箭齐发',
        description: '抽个汉字往炮台前一摆，子弹穿过就变身！「万」加「箭」直接万箭齐发铺满全屏，怪越多清得越爽。',
        tags: ['汉字塔防', '极度解压', '强迫症舒适', '墨字防线'],
        pinned_comment: () =>
          '点左下角亲自试试「万+箭=万箭齐发」，你们还试出过哪些离谱的汉字组合？评论区分享一下！',
      },
      douyin: {
        short_title: '用汉字当炮弹守城？万加箭直接万箭齐发清屏',
        description: '子弹穿过字牌就变形态，凑出万箭齐发铺满一整屏，强迫症直接看呆。',
        tags: ['汉字塔防', '极度解压', '强迫症舒适', '墨字防线'],
        pinned_comment: () =>
          '问游戏名的看这里：微信直接搜《墨字防线》免下载即玩，局内试试万+箭、冰+火、秒+杀！',
      },
      xiaohongshu: {
        short_title: '把汉字做成炮弹清屏！这脑洞也太解压了',
        description:
          '第一次见到把汉字直接摆在炮台前面当强化词条的塔防，脑洞大到离谱。\n\n普通子弹穿过「火」字立刻变成火海，凑出「万」加「箭」直接满屏万箭齐发，清掉一整波小墨人射速还会翻倍，看着特别解压。\n\n单手竖屏三分钟一局，你们玩出过最离谱的汉字组合是哪两个字？',
        tags: ['汉字游戏', '极度解压', '强迫症舒适', '微信小游戏', '墨字防线'],
        pinned_comment: () =>
          '微信直接搜《墨字防线》就能玩，推荐开局先凑万+箭或者火+炸，清屏手感绝了！',
      },
      bilibili: {
        short_title: '用汉字当炮弹守城有多离谱？「万+箭=万箭齐发」满屏箭雨清场实录！',
        description:
          '机制简单但脑洞拉满：抽字牌往炮道前一放，子弹穿过汉字立刻质变。实测「万+箭」触发万箭齐发铺满全屏，清完一波射速还会叠着翻倍，后期满屏开花根本停不下来。评论区说说你们最爱的字牌组合！',
        tags: ['汉字塔防', '肉鸽割草', '极度解压', '创意游戏', '墨字防线'],
        pinned_comment: () =>
          '微信搜《墨字防线》直接开玩，不占内存。万箭齐发流、霜火流、雷电秒杀流你们站哪一派？',
      },
    },
  },
  blackrosa_sgrade_h2_v4: {
    angle: 'challenge_debate',
    rationale: '《墨字防线》魔潮霜火反杀钩子：冰字冻住+火字引爆=霜火双杀 + 关底大魔王8秒蒸发，强反差与流派争论',
    byPlatform: {
      wx_channels: {
        short_title: '冰+火=霜火！关底魔王8秒蒸发',
        description: '魔潮压境铁甲魔王都冲到脸上了？一排冰字冻住再塞个火字，冰火霜火双杀，关底大魔王 8 秒直接蒸发！',
        tags: ['极限反杀', '汉字塔防', '策略割草', '墨字防线'],
        pinned_comment: () =>
          '点左下角试试「冰+火=霜火」打关底 Boss 有多快！评论区报一下你打第 8 章用了几秒？',
      },
      douyin: {
        short_title: '魔潮大魔王冲到脸上了？冰加火霜火8秒蒸发',
        description: '冰字全屏冻住再接火字引爆，关底大魔王血条直接像雪一样融化。',
        tags: ['极限反杀', '汉字塔防', '解压瞬间', '墨字防线'],
        pinned_comment: () =>
          '微信搜《墨字防线》即点即玩！第一排铺满冰字再补火字凑霜火，打 Boss 直接起飞。',
      },
      xiaohongshu: {
        short_title: '魔潮Boss冲脸别慌！冰+火霜火8秒直接融化',
        description:
          '打到后期魔潮波次本来以为防线肯定守不住了，铁甲大魔王带着一群小墨人直接压过来。\n\n结果前排摆满「冰」字把全场冻成冰雕，紧接着塞进「火」字凑出霜火双杀，关底大魔王 8 秒直接蒸发，掉了一地宝箱。\n\n你们打 Boss 更喜欢冰火霜火流还是万箭齐发流？',
        tags: ['通关攻略', '汉字塔防', '极度解压', '微信小游戏', '墨字防线'],
        pinned_comment: () =>
          '微信直接搜《墨字防线》免下载开玩，霜火流打高血量 Boss 真的太顺手了！',
      },
      bilibili: {
        short_title: '铁甲墨王带着魔潮压境？前排冰字+后排火字凑出霜火，8秒直接蒸发！',
        description:
          '很多人打到高难关底总觉得输出不够，其实是字牌组合没搭对。实测前排三星「冰」字控死全场，3 秒后补「火」字触发霜火连爆，关底大魔王 8 秒融化拿满三星宝箱。霜火流和万箭流你们觉得谁后期上限更高？',
        tags: ['汉字塔防', '极限翻盘', '攻略', '肉鸽割草', '墨字防线'],
        pinned_comment: () =>
          '微信搜《墨字防线》直接可玩，评论区欢迎交流无尽高波次配字思路。',
      },
    },
  },
  blackrosa_sgrade_h3_v4: {
    angle: 'craft_real',
    rationale: '《墨字防线》水墨剑意+无尽50波挑战钩子：Flow Veo 3.1 水墨开场无缝切无尽魔潮连杀，拉满点击与冲榜挑战欲',
    byPlatform: {
      wx_channels: {
        short_title: '无尽50波魔潮，你能撑到第几波？',
        description: '水墨笔锋一落炮火齐鸣，无尽模式每清一波射速翻倍，每周还换新词缀冲榜。评论区晒晒你最高撑到第几波？',
        tags: ['水墨国风', '无尽挑战', '汉字塔防', '墨字防线'],
        pinned_comment: () =>
          '点左下角直接挑战无尽魔潮，看看你的字阵能扛到第几波！',
      },
      douyin: {
        short_title: '号称90%的人过不了无尽30波？这水墨汉字太上头',
        description: '清一波射速翻倍，怪越多弹幕越密，每周换词缀全服一起冲榜根本停不下来。',
        tags: ['硬核挑战', '水墨国风', '汉字塔防', '墨字防线'],
        pinned_comment: () =>
          '微信直接搜《墨字防线》免下载开局，不服来挑战无尽 50 波，评论区报一下最高波数！',
      },
      xiaohongshu: {
        short_title: '这暗黑水墨汉字塔防也太酷了，越往后越上头',
        description:
          '原本是被黑金水墨的画风吸引进来的，没想到《墨字防线》的无尽模式居然这么耐玩。\n\n满屏小墨人冲下来的时候，看着木炮、龙炮穿过一排排发光汉字把整屏弹幕拉满，清掉一波射速还会翻倍，压力越大越解压。\n\n每周还会换不同词缀，你们最高打到无尽第几波了？',
        tags: ['水墨国风', '汉字塔防', '硬核小游戏', '微信小游戏', '墨字防线'],
        pinned_comment: () =>
          '微信直接搜《墨字防线》即点即玩，每周无尽词缀都会轮换，欢迎晒最高战绩！',
      },
      bilibili: {
        short_title: '水墨笔锋化炮台！《墨字防线》无尽50波魔潮连杀冲榜实录',
        description:
          '把国风水墨字牌和快节奏割草弹幕揉在一起，辨识度直接拉满。无尽模式从第 30 波往后魔气越来越浓，但清完一波射速翻倍加道具自动齐放的爽感也彻底拉爆。有打穿无尽 50 波的大佬在评论区晒一下配阵吗？',
        tags: ['水墨国风', '汉字塔防', '肉鸽割草', '无尽挑战', '墨字防线'],
        pinned_comment: () =>
          '微信搜《墨字防线》直接可玩，欢迎各位在评论区晒出你的无尽最高波次和毕业字阵。',
      },
    },
  },
};

function clampTitle(title: string, platform: PublisherPlatform): string {
  const max = PLATFORM_COPY_LIMITS[platform].titleMax;
  const cleaned = String(title || '')
    .replace(/^【[^】]{1,12}】\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= max) return cleaned;
  return cleaned.slice(0, max).trim();
}

function buildDeterministicFallback(
  input: GenerateCopyInput,
  resolvedAngle: Exclude<CopyAngle, 'auto'>,
  giftCode: string,
): GeneratedPlatformCopy {
  const canonicalKey = resolveCanonicalGameKey(input.game_key);
  const profile = getGameCopyProfile(canonicalKey);
  const name = profile.displayName;
  const plat = input.platform;

  // 1) 若命中精选母片（兼容 _v4/_v6 等版本号迭代后缀）且用户未强制切换成别的角度，直接给人工级 S-Grade 原生文案
  const curated = input.creative_id
    ? BIEHUANG_CURATED_PIECES[input.creative_id] ||
      BIEHUANG_CURATED_PIECES[input.creative_id.replace(/_v\d+$/i, '_v4')]
    : undefined;
  if (curated && (!input.angle || input.angle === 'auto' || input.angle === curated.angle)) {
    const p = curated.byPlatform[plat] || curated.byPlatform.douyin;
    const short_title = clampTitle(p.short_title, plat);
    const pinned_comment = p.pinned_comment(giftCode);
    const lint = lintPublishingCopy(plat, {
      short_title,
      description: p.description,
      tags: p.tags,
      pinned_comment,
    });
    return {
      ok: true,
      model: 'tier0-curated',
      platform: plat,
      angle: curated.angle,
      short_title,
      description: p.description,
      tags: p.tags,
      gift_code: giftCode,
      pinned_comment,
      rationale: curated.rationale,
      lint,
    };
  }

  // 2) 通用 5 角度 × 4 平台顶级模板（零 AI 味、零跨平台串台、零正文促销清单）
  const isBiehuang = canonicalKey === 'biehuang';
  const templates: Record<
    Exclude<CopyAngle, 'auto'>,
    Record<PublisherPlatform, { title: string; body: string; tags: string[] }>
  > = {
    skit_meme: {
      wx_channels: {
        title: isBiehuang ? '高俅查岗，武松当场把桌掀了' : `玩${name}笑到拍桌，这反转太绝`,
        body: isBiehuang
          ? '高俅这波查岗简直演我老板，宋江急得直跳脚，还好武松够暴躁直接一拳清场。你们上班最想让哪位好汉替你开会？'
          : `本来只是随手点开《${name}》消遣两分钟，结果剧情反转直接把我看精神了，你们平时摸鱼最容易被哪种反转戳中笑点？`,
        tags: isBiehuang ? ['水浒', '打工人日常', '职场反转', name] : ['反转剧情', '打工人日常', '微信小游戏', name],
      },
      douyin: {
        title: isBiehuang ? '高俅来梁山查KPI，武松实在忍不了了' : `玩${name}玩到血压反降，这反转太离谱`,
        body: isBiehuang
          ? '方案改了一宿还是被打回，武松直接掀桌满星清场😂 职场里真需要这种同事'
          : `前面有多憋屈，后面反杀清场就有多解气😂 专治周一不想上班`,
        tags: isBiehuang ? ['打工人日常', '水浒', '职场搞笑', '解压', name] : ['打工人日常', '反转', '解压', name],
      },
      kuaishou: {
        title: isBiehuang ? '高俅来梁山查KPI，武松直接把桌掀了' : `这波反转太解气了！玩${name}直接笑出声`,
        body: isBiehuang
          ? '天天被画大饼谁受得了？武松满星一拳清场看着太痛快了，换你先派谁上？'
          : `前几秒还在憋屈，后几秒一拳反杀全屏清空，下班来一把真解气！`,
        tags: isBiehuang ? ['搞笑日常', '水浒', '解压小游戏', name] : ['搞笑反转', '解压', '小游戏推荐', name],
      },
      xiaohongshu: {
        title: isBiehuang ? '梁山也有KPI的话，武松能忍几秒' : `笑出声！玩${name}居然治好了周一烦躁`,
        body: isBiehuang
          ? `刚开完冗长早会，刷到高俅查梁山 KPI 这段直接笑清醒了。\n\n顺手试了两把《${name}》，两个一样的好汉一拖升满星、满屏反杀清场那一秒真挺解气，午休单手玩一局刚好。\n\n换你是宋江，会先派武松还是鲁智深去应付甲方？\n\nps. 暗号放评论区置顶了。`
          : `周一本来憋着一肚子气，结果刷到《${name}》这个反转段子直接笑出声。\n\n点进去试了两把，单手操作很顺手，三分钟推完一局解压又解气。\n\nps. 暗号放评论区置顶了。`,
        tags: isBiehuang ? ['打工人日常', '水浒', '午休解压', '微信小游戏', name] : ['打工人日常', '午休解压', '微信小游戏', name],
      },
      bilibili: {
        title: isBiehuang ? '当高俅空降梁山查KPI，宋江改方案崩溃，武松直接掀桌！' : `这反转离谱但解压！《${name}》三分钟实机整活`,
        body: isBiehuang
          ? '如果梁山也是草台班子，宋江就是那个天天被改需求的苦命项目经理。好在武松不惯着，攒满星一拳把全场清干净看着是真舒坦。打第 8 波你们主养武松还是花荣？'
          : `前几秒还在血压飙升，后几秒反手满屏清场直接把情绪拉满。《${name}》这节奏拿捏得挺毒，有玩过的老哥评论区聊聊你们最顺手的套路。`,
        tags: isBiehuang ? ['水浒', '整活', '打工人', '肉鸽', name] : ['整活', '小游戏', '解压', name],
      },
    },
    oddly_satisfying: {
      wx_channels: {
        title: isBiehuang ? '3秒满屏清场，强迫症直接舒服了' : `3秒清空一整屏，强迫症看了真舒服`,
        body: isBiehuang
          ? '花荣穿云箭、卢俊义金枪、武松大招同时升满星是什么画面？满屏官军 3 秒清空，下班放空看一遍太解压了。'
          : `熬过前期攒出满屏大招，3 秒清空一整屏的瞬间太治强迫症了，下班脑子不想转的时候刷两把真舒服。`,
        tags: isBiehuang ? ['强迫症舒适', '极度解压', '水浒', name] : ['强迫症舒适', '极度解压', '微信小游戏', name],
      },
      douyin: {
        title: isBiehuang ? '强迫症别划走！3秒满屏清场有多爽' : `强迫症停一下！这3秒清屏太舒服了`,
        body: isBiehuang
          ? '攒了半局就为了最后这 3 秒三好汉齐射，满屏暴击炸开的瞬间脑子彻底放空了。'
          : '前面攒了半天就为了最后这 3 秒满屏清空，看着数字一串炸开真的停不下来。',
        tags: isBiehuang ? ['强迫症舒适', '极度解压', '水浒', name] : ['强迫症舒适', '极度解压', '视觉享受', name],
      },
      kuaishou: {
        title: isBiehuang ? '看着真解压！三好汉满星3秒清屏' : `强迫症必看！3秒清空一整屏太舒服了`,
        body: isBiehuang
          ? '两个同名好汉一拖升星，攒满大招 3 秒把满屏官军清得干干净净，越玩越上头。'
          : '不用费脑子，攒满大招一瞬间把整屏清干净，下班放空刷两把太舒坦了。',
        tags: isBiehuang ? ['极度解压', '强迫症舒适', '水浒', name] : ['极度解压', '强迫症舒适', '休闲游戏', name],
      },
      xiaohongshu: {
        title: isBiehuang ? '下班脑子不想转，看这3秒直接解压' : `睡前刷两把《${name}》，强迫症彻底治好了`,
        body: isBiehuang
          ? `下班回家只想看点不用动脑、纯粹让人舒服的画面。\n\n把同名好汉拖一块升满星，花荣穿云箭加武松大招一齐砸下去，密密麻麻一整屏 3 秒清空，强迫症看了真的极度舒适。\n\n单手竖屏随手点两下就能玩，睡前刷两把特别放松。\n\nps. 暗号放评论区置顶了。`
          : `下班后不想碰重度肝游，就想看点纯粹解压的画面。\n\n《${name}》这种三分钟一局、最后 3 秒满屏清空的节奏真的太舒服了，单手竖屏随手点两下就行。\n\nps. 暗号放评论区置顶了。`,
        tags: isBiehuang ? ['极度解压', '强迫症舒适', '下班放空', '微信小游戏', name] : ['极度解压', '强迫症舒适', '下班放空', name],
      },
      bilibili: {
        title: isBiehuang ? '强迫症慎入！三好汉同时拉满星3秒清屏有多解压？' : `强迫症极度舒适！《${name}》后期满屏清场实录`,
        body: isBiehuang
          ? '塔防最爽的瞬间从来不是开头，而是熬过前期把主力合满星，三路弹幕叠在一起 3 秒清场那一刻。实测花荣+武松效率拉满，有更离谱的配阵评论区踢我。'
          : `前期铺垫都是为了后期满屏瞬间清空那一刻的多巴胺，你们平时打这种快节奏肉鸽最偏爱哪套清场流派？`,
        tags: isBiehuang ? ['极度解压', '肉鸽塔防', '水浒', '强迫症', name] : ['极度解压', '肉鸽', '强迫症', name],
      },
    },
    commute_slice: {
      wx_channels: {
        title: isBiehuang ? '地铁三站刚好一把，单手真顺手' : `通勤三站刚好一把，单手太顺手`,
        body: isBiehuang
          ? '坐地铁最怕要双手横屏死盯的游戏，这种单手拖两下就能二合升星清场的水浒小游戏，午休来一把刚刚好。'
          : `坐地铁和午休最需要这种不占内存、随时能暂停的轻度游戏，单手点两下三分钟推完一局刚刚好。`,
        tags: isBiehuang ? ['通勤日常', '午休放松', '水浒', name] : ['通勤日常', '午休放松', '微信小游戏', name],
      },
      douyin: {
        title: isBiehuang ? '地铁三站打完一把，差点坐过站' : `午休10分钟刚好两把，太适合单手了`,
        body: isBiehuang
          ? '一只手扶地铁把手，另一只手就能合出满星好汉清屏，唯一缺点是太容易坐过站。'
          : `一只手就能玩，三分钟推完一局随时可停，午休刷两把刚好续命。`,
        tags: isBiehuang ? ['通勤日常', '单手游戏', '解压', '水浒', name] : ['通勤日常', '单手游戏', '午休', name],
      },
      kuaishou: {
        title: isBiehuang ? '单手三分钟一局，午休刷两把太顺手' : `不占内存单手玩，三分钟刚好推一局`,
        body: isBiehuang
          ? '不用下大包，单手拖两个同名好汉就能升星清场，坐车午休打发时间刚刚好。'
          : `不用下大包也不挑手机，单手点两下就能开局，三分钟推完一局随时能停。`,
        tags: isBiehuang ? ['休闲小游戏', '单手操作', '水浒', name] : ['休闲小游戏', '单手游戏', '打发时间', name],
      },
      xiaohongshu: {
        title: isBiehuang ? '地铁坐过两站…这单手水浒塔防太上头' : `通勤差点坐过站…这单手小游戏有点上头`,
        body: isBiehuang
          ? `午休和坐地铁最怕那种占好几个 G、还要双手横屏死盯的游戏。\n\n最近随手点开《${name}》，画风意外耐看，单手拖两个同名好汉二合升星就能推关，赶时间开 2 倍速看满屏清场特别解压，来消息随时切走也不怕掉档。\n\n你们通勤都在玩什么单手轻度游戏？\n\nps. 暗号放评论区置顶了。`
          : `通勤路上最怕又肝又占内存的游戏。\n\n最近随手点开《${name}》，单手竖屏就能操作，三分钟一局随时可暂停，来微信消息切出去也不影响进度，午休刷两把特别放松。\n\nps. 暗号放评论区置顶了。`,
        tags: isBiehuang ? ['通勤日常', '午休放松', '单手游戏', '微信小游戏', name] : ['通勤日常', '午休放松', '单手游戏', name],
      },
      bilibili: {
        title: isBiehuang ? '地铁单手就能玩的竖屏水浒肉鸽，午休10分钟刚好推一局' : `不占内存随时可停，《${name}》通勤单手实测`,
        body: isBiehuang
          ? '不用下大包、随时暂停、单手拖拽二合升星加 2 倍速清场，属于地铁和午休随手点开最不费脑的那一档。你们通勤摸鱼手机里都常备啥轻度游戏？'
          : `实测通勤单手操作很顺滑，三分钟一局随时切消息不掉线，适合下班和午休碎片时间放空。你们平时通勤都玩什么？`,
        tags: isBiehuang ? ['通勤游戏', '水浒', '肉鸽', '塔防', name] : ['通勤游戏', '小游戏', '解压', name],
      },
    },
    challenge_debate: {
      wx_channels: {
        title: isBiehuang ? '第8波卡住了？满星武松一拳翻盘' : `最后1秒极限翻盘，这关你过得了吗`,
        body: isBiehuang
          ? '城墙只剩一丝血以为稳寄了，压哨拖出满星武松一拳把第 8 波清空！先升满武松还是先养花荣，你们实测哪个稳？'
          : `最后 1 秒残血极限反杀清场，手心全是汗！打到第 8 波你们都靠哪套搭配过关的？评论区支个招。`,
        tags: isBiehuang ? ['极限反杀', '水浒', '策略塔防', name] : ['极限翻盘', '策略小游戏', '微信小游戏', name],
      },
      douyin: {
        title: isBiehuang ? '第8波谁能无伤过？我靠满星武松险胜' : `残血最后一秒翻盘，这关真有点东西`,
        body: isBiehuang
          ? '城墙剩一丝血硬靠压哨满星武松清场反杀，林冲和武松你们到底先拉满谁？'
          : '眼看要翻车，最后 1 秒压哨清屏手心全是汗。这关有一次过的吗？评论区报个战绩。',
        tags: isBiehuang ? ['极限反杀', '水浒', '塔防', name] : ['极限翻盘', '小游戏挑战', name],
      },
      kuaishou: {
        title: isBiehuang ? '城墙剩一丝血反杀！第8波你能过吗' : `最后1秒残血翻盘，这关真有意思`,
        body: isBiehuang
          ? '高俅大军都堵门口了，硬靠最后 1 秒合出满星武松一拳清场！你们第 8 波怎么过的？'
          : '差一点就守不住了，压哨一招清屏直接翻盘！有一次过关的兄弟评论区亮个战绩。',
        tags: isBiehuang ? ['极限翻盘', '水浒', '塔防游戏', name] : ['极限翻盘', '塔防', '游戏挑战', name],
      },
      xiaohongshu: {
        title: isBiehuang ? '第8波卡了三把！换这套阵容秒过' : `卡了三把终于无伤过了！这配阵真顺手`,
        body: isBiehuang
          ? `前面傻傻平均升级，每次到第 8 波都被高俅大军压到城门口。\n\n后来把资源全集中拖出满星武松配花荣，压哨一拳清屏直接丝滑通关，顺手还把扈三娘抽出来了！\n\n问下通关的姐妹和搭子，林冲和武松后期到底留谁当主 C 更好打？\n\nps. 暗号放评论区置顶了。`
          : `前面卡了好几把以为数值过不去，结果换了个主升核心的思路，最后 1 秒直接满屏反杀通关，爽感一下就上来了。\n\n你们玩到第几关了？有没有更省心的过关套路？\n\nps. 暗号放评论区置顶了。`,
        tags: isBiehuang ? ['通关攻略', '水浒', '微信小游戏', name] : ['通关攻略', '微信小游戏', name],
      },
      bilibili: {
        title: isBiehuang ? '第8波残血极限翻盘！武松暴击流 vs 花荣弹幕流谁更强？' : `残血1秒极限反杀！《${name}》高难波次破局实录`,
        body: isBiehuang
          ? '这把前期脸黑差点翻车，靠最后两秒凑出满星武松把整屏清空，顺带出了扈三娘。实测单核拉满比平均升星稳太多——评论区说说，武松流、花荣流、林冲流你们站哪一派？'
          : `实测前期别平均铺摊子，优先合成单核满星清场效率高一截。打到后半程你们觉得哪套流派容错率最高？评论区抄下作业。`,
        tags: isBiehuang ? ['极限翻盘', '水浒', '肉鸽塔防', name] : ['极限翻盘', '攻略', '肉鸽', name],
      },
    },
    craft_real: {
      wx_channels: {
        title: isBiehuang ? '32位梁山好汉做成手办太戳了' : `这画风和满屏手感真的有点耐看`,
        body: isBiehuang
          ? '扈三娘、林冲、鲁智深个个像潮玩手办，拖到一起二合升星瞬间满屏清场。32位梁山好汉里，你最想先抽到谁？'
          : `角色细节和满屏打击感做得都很利落，三分钟一局轻松解压，你第一眼最喜欢里面哪个角色？`,
        tags: isBiehuang ? ['水浒', '国风潮玩', '微信小游戏', name] : ['国风美学', '微信小游戏', name],
      },
      douyin: {
        title: isBiehuang ? '把32位梁山好汉做成盲盒手办会怎样？' : `这盲盒手办画风动起来也太带感了`,
        body: isBiehuang
          ? '扈三娘、林冲、鲁智深摆一桌真有点想收实体了。动起来打架更离谱，二合升满星直接满屏剑气。'
          : '本来是被角色质感硬控进来的，结果上手一玩，这满屏清场的手感比画风还上头。',
        tags: isBiehuang ? ['水浒', '盲盒手办', '国风', '解压瞬间', name] : ['国风', '手办质感', '解压', name],
      },
      kuaishou: {
        title: isBiehuang ? '32位水浒好汉做成手办，打架还这么爽' : `这国风画风配满屏清场，越玩越上头`,
        body: isBiehuang
          ? '扈三娘、林冲、鲁智深个个像手办摆件，合成满星之后满屏大招特效看着真带劲！你最喜欢哪位好汉？'
          : '本来是冲着画风点进来的，没想到二合清场的手感这么干脆，三分钟一局停不下来。',
        tags: isBiehuang ? ['水浒', '国风', '解压游戏', name] : ['国风', '手办画风', '休闲游戏', name],
      },
      xiaohongshu: {
        title: isBiehuang ? '谁把水浒好汉做成桌面盲盒手办了！！' : `被这组国风手办画风硬控了十秒！！`,
        body: isBiehuang
          ? `本来对水浒题材无感，结果被这组桌面手办质感硬控了十秒。\n\n扈三娘、林冲、鲁智深圆滚滚的细节做得太精致了，进战斗后两个一样的好汉往一块一拖就能升星，满屏弹幕清场特别治强迫症。\n\n你们最吃哪位好汉的颜值？评论区投一票。\n\nps. 暗号放评论区置顶了。`
          : `本来只是随便滑滑，结果被《${name}》这组圆滚滚的国风手办画风戳中了。\n\n点进去玩了几局，打击感和清屏节奏居然都很干脆，三分钟一局完全不肝。\n\nps. 暗号放评论区置顶了。`,
        tags: isBiehuang ? ['国风手办', '水浒', '颜值游戏', '微信小游戏', name] : ['国风手办', '颜值游戏', '微信小游戏', name],
      },
      bilibili: {
        title: isBiehuang ? '把32位梁山好汉做成盲盒手办塔防！满星清屏这手感有点上头' : `这国风手办质感配满屏清场，《${name}》实机手感实测`,
        body: isBiehuang
          ? '把第 5 关之后的二合拖拽手感和暴击反馈重新调了一遍，满星大招叠起来终于有清屏那味儿了。目前 32 位好汉各有各的弹道套路——下个版本你们最想先看谁的新奥义？评论区直接投票。'
          : `画面细节和二合清场的打击反馈都调得很顺手，三分钟一局节奏紧凑。你们试玩下来最喜欢哪个角色的技能表现？评论区聊聊。`,
        tags: isBiehuang ? ['水浒', '国风', '塔防', '肉鸽', name] : ['国风', '肉鸽', '塔防', name],
      },
    },
  };

  const chosen = templates[resolvedAngle][plat];
  const short_title = clampTitle(chosen.title, plat);
  const pinned_comment = giftCode
    ? plat === 'wx_channels'
      ? `点左下角直接开局，进游戏左上角头像 → 口令兑换输【${giftCode}】领开局招募令与补给。`
      : `微信搜《${name}》即点即玩，左上角头像 → 口令兑换输【${giftCode}】领开局补给。`
    : plat === 'wx_channels'
      ? `点左下角直接开一局《${name}》，评论区聊聊你最高打到第几关！`
      : `评论区问游戏名的：微信直接搜《${name}》即点即玩，欢迎晒战绩！`;

  const angleMeta = COPY_ANGLE_OPTIONS.find((a) => a.value === resolvedAngle);
  const lint = lintPublishingCopy(plat, {
    short_title,
    description: chosen.body,
    tags: chosen.tags,
    pinned_comment,
  });

  return {
    ok: true,
    model: 'tier0-playbook',
    platform: plat,
    angle: resolvedAngle,
    short_title,
    description: chosen.body,
    tags: chosen.tags,
    gift_code: giftCode,
    pinned_comment,
    rationale: `按「${angleMeta?.shortLabel || resolvedAngle} × ${PUBLISHER_PLATFORM_META[plat].shortLabel}原生算法」生成：去广告感、无AI自曝、口令轻收置顶首评`,
    lint,
  };
}

interface DeepSeekCopyPayload {
  short_title?: string;
  description?: string;
  tags?: string[];
  pinned_comment?: string;
  rationale?: string;
}

const PLATFORM_STYLE_BRIEF: Record<PublisherPlatform, string> = {
  wx_channels: `目标平台：【微信视频号】
- 核心受众：25-45岁微信主力用户，熟人推荐+左下角挂载小游戏直玩。
- 短标题：严格 6-16 个字（不含书名号、不加【】前缀），一眼戳中反差/爽点/好奇心。
- 正文：28-68 字，自然口语，用画面感和生活共鸣勾住人，末尾抛 1 个低门槛互动问句；严禁写“免下载微信秒开”“口令兑换领XXX元宝”！
- 置顶首评：自然引导「点左下角直接开局，进游戏左上角头像 → 口令兑换输【口令】领开局补给」，不得出现具体夸张数字促销体。
- 标签：3-5 个自然垂类词（严禁 #AI做游戏 #独立游戏开发）。`,

  douyin: `目标平台：【抖音】
- 核心受众：快节奏短视频流，算法极其看重前 2 秒完播与评论区争论/接梗。
- 标题：严格 8-28 个字，像爆款热梗/神反转/挑衅悬念。
- 正文：极短！严格 18-52 字（最多 2 句），像真玩家随手发的神吐槽或反问，**绝不推销游戏、绝不提微信搜、绝不放口令、绝不提左下角、绝不提B站**！
- 置顶首评：像被评论区问爆后的自然回复——「微信搜《游戏名》直接可玩，左上角头像 → 口令兑换输【口令】有开局补给」。
- 标签：3-5 个大流量情绪/垂类标签（如 水浒/打工人日常/解压瞬间/强迫症舒适 + 游戏名）。`,

  kuaishou: `目标平台：【快手】
- 核心受众：下沉及泛娱乐休闲玩家，极度喜欢直接爽快、接地气、不绕弯子的反差搞笑与满屏解压，反感端着装高级和硬广推销。
- 标题：严格 8-28 个字，直给爽点、反差冲突或挑战悬念（如“城墙剩一丝血翻盘”“3秒清屏真解压”）。
- 正文：短而有力！严格 18-65 字，接地气口语 + 末尾抛出接地气互动问句（如“换你先派谁上？”“这关你能过吗？”），**绝不提左下角、绝不在正文写微信搜和口令明细**！
- 置顶首评：真诚实在的回复——「问游戏名的兄弟看这里：微信搜《游戏名》免下载直接玩，左上角头像 → 口令兑换输【口令】领开局补给」。
- 标签：3-5 个接地气高流量标签（如 搞笑日常/极度解压/水浒/塔防游戏 + 游戏名）。`,

  xiaohongshu: `目标平台：【小红书】
- 核心受众：看重真实生活切片、审美细节、搭子安利，极度反感官方硬广与“新宠/挖到宝/神器/求试玩”。
- 标题：严格 10-20 个字，有真实生活场景感或审美惊叹（如“地铁坐过两站…”“谁把水浒好汉做成手办了”）。
- 正文：90-175 字，第一人称真实体感细节，分 3 个短自然段（用 \\n\\n 留白），最多 1-2 个克制 emoji，文末抛 1 个真实互动问题 + 一句极轻的「ps. 暗号放评论区置顶了。」；严禁在正文写口令兑换路径和奖励明细！
- 置顶首评：亲切自然——「微信搜《游戏名》即点即玩，左上角头像 → 口令兑换输【口令】领开局补给」。
- 标签：4-6 个真实小红书搜索词（严禁 #AI做游戏 #独立游戏开发）。`,

  bilibili: `目标平台：【B站】
- 核心受众：年轻玩家与硬核/整活受众，极度反感营销号、“AI做的”和“小团队连夜听劝卖惨”，最吃反套路整活、机制实测与真诚探讨。
- 标题：严格 14-36 个字，高信息密度、整活反差或挑战感，绝不写【独立开发日志】听劝连夜改完！
- 简介：55-130 字，真 UP 主唠嗑口吻，聊具体画面细节/关卡手感/流派配阵，抛出二选一或流派争议让老哥在评论区盖楼，绝不提 AI、绝不卖惨、绝不放口令兑换明细！
- 置顶首评：自然友好——「微信搜《游戏名》直接开玩，左上角头像 → 口令兑换输【口令】领开局补给，欢迎评论区晒阵容/抄作业」。
- 标签：4-6 个 B 站分区高匹配标签（水浒/整活/肉鸽/塔防/国风 + 游戏名）。`,
};

const TIER0_SYSTEM_PROMPT = `你是中国顶级小游戏发行操盘手兼爆款内容总监（操盘过《向僵尸开炮》《保卫向日葵》《咸鱼之王》《寻道大千》量级自然流爆发）。

你的任务是把素材改写成「零广告感、零AI味、高完播、高评论互动」的平台原生顶级文案。

## 必须死守的 6 条反降智铁律（违反任何一条即判不及格）
1. **严禁自曝 AI 与卖惨**：绝对禁止出现“AI死磕 / AI做游戏 / AI做的 / 用AI / 独立小团队 / 我们小团队 / 连夜改完 / 听劝连夜 / 求试玩 / 终于上线啦 / 每条都会认真看”。顶级作品只炫画面爽点、反差梗与真实体感，绝不卖惨求怜。
2. **严禁应用商店 SEO 堆词**：绝对禁止“国风Q萌水浒肉鸽塔防《XX》”“免下载微信秒开！”这种通稿句式；必须用活生生的玩家人话。
3. **严禁正文塞礼包促销清单**：正文绝不写“左上角头像 → 口令兑换输【XXX】领 200 元宝 + 2 招募令 + 150 精铁”！口令兑换与搜索入口**一律收进 pinned_comment（置顶首评）**，正文最多在小红书末尾轻带一句“ps. 暗号放评论区置顶了。”。
4. **严禁陈词滥调与违禁词**：禁止“白嫖 / 白拿 / 提现 / 赚钱 / 领红包 / 零充值 / 全网第一 / 100% / 摸鱼神器 / 解压神器 / 新宠 / 挖到宝 / 强迫症狂喜”。
5. **严禁跨平台串台**：抖音/视频号/小红书绝不能提“B站/水友/UP主”；抖音/小红书/B站绝不能提“点左下角”；非小红书绝不能提“小红书姐妹”。
6. **必须忠于游戏真实机制与画面**：只写提供的游戏核心亮点与母片画面，不得编造不存在的玩法。

只输出严格合法的 JSON 对象，不要 markdown 代码块，结构如下：
{
  "short_title": "符合该平台字数红线的标题",
  "description": "该平台原生高质量正文（小红书可用 \\n\\n 分段）",
  "tags": ["3到6个纯标签词，不带#号"],
  "pinned_comment": "自然克制的置顶首评（含指定口令与入口指引）",
  "rationale": "一句35字以内的顶级发行策略说明（为什么这样写能拉高完播/评论）"
}`;

async function callDeepSeekCopy(
  userPrompt: string,
  maxTimeoutMs = 22_000,
): Promise<{ ok: boolean; model: string; data?: DeepSeekCopyPayload; error?: string }> {
  const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim();
  const baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  const model = (process.env.DEEPSEEK_MODEL || 'deepseek-chat').trim();
  const timeoutMs = Math.max(10_000, Math.min(maxTimeoutMs, Number(process.env.DEEPSEEK_TIMEOUT_MS || maxTimeoutMs)));
  if (!apiKey) {
    return { ok: false, model: 'tier0-playbook', error: 'DEEPSEEK_API_KEY 未配置' };
  }

  const tryModels = model === 'deepseek-chat' ? ['deepseek-chat'] : ['deepseek-chat', model];
  let lastErr = '';

  for (const m of tryModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: m,
          temperature: 0.72,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: TIER0_SYSTEM_PROMPT },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        lastErr = `HTTP ${res.status}: ${txt.slice(0, 160)}`;
        continue;
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = json?.choices?.[0]?.message?.content || '';
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned) as DeepSeekCopyPayload;
      return { ok: true, model: m, data: parsed };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  return { ok: false, model: 'tier0-playbook', error: lastErr || 'DeepSeek 调用失败' };
}

/**
 * 顶级发行文案主引擎：
 * 1. 若 prefer_fast 或未配置 DeepSeek，直接输出经过 S-Grade 校验的平台原生精编文案；
 * 2. 否则调用 DeepSeek 按「目标平台算法 + 指定爆款角度 + 真实游戏亮点」实时创作，
 *    并用 lintPublishingCopy 自动把关（若模型偶发飘出 AI 味/违禁词/串台得分 < 85，自动回退 S-Grade 精编引擎保底）。
 */
export async function generateTier0PlatformCopy(input: GenerateCopyInput): Promise<GeneratedPlatformCopy> {
  const canonicalKey = resolveCanonicalGameKey(input.game_key);
  const profile = getGameCopyProfile(canonicalKey);
  const platform = input.platform;
  const giftCode = (input.gift_code || '').trim() || inferDefaultGiftCode(platform, input.creative_id || '', canonicalKey);
  const resolvedAngle: Exclude<CopyAngle, 'auto'> =
    input.angle && input.angle !== 'auto'
      ? input.angle
      : inferAngle(input.creative_id, input.piece_title || input.current_title, input.piece_summary || input.current_description);

  const fallback = buildDeterministicFallback(input, resolvedAngle, giftCode);
  if (input.prefer_fast) {
    return fallback;
  }

  const angleMeta = COPY_ANGLE_OPTIONS.find((a) => a.value === resolvedAngle);
  const userPrompt = [
    `## 游戏真实档案（严禁编造不存在的玩法）`,
    `- 游戏名：《${profile.displayName}》`,
    `- 核心定位：${profile.theme}`,
    `- 30秒核心爽点：${profile.coreHook}`,
    `- 真实画面与机制亮点：\n  * ${profile.signatureElements.join('\n  * ')}`,
    `- 体验节奏：${profile.sessionPace}`,
    `- 语气人设：${profile.audienceTone}`,
    ``,
    `## 本支母片素材信息`,
    `- 母片类型：${input.media_type === 'images' ? '4张精排图文卡片' : '1080p 竖屏短视频'}`,
    `- 母片编号：${input.creative_id || '未命名'}`,
    `- 画面主题参考：${(input.piece_title || input.current_title || '核心实机清屏').replace(/AI\s*死磕|独立小团队/gi, '').trim()}`,
    `- 画面补充线索：${(input.piece_summary || '').replace(/AI\s*死磕|独立小团队|听劝连夜/gi, '').trim() || '以游戏真实亮点为主'}`,
    `- 本次必须绑定的专属归因口令（只放进 pinned_comment，不要塞在正文里列道具明细）：【${giftCode}】`,
    ``,
    `## 指定创作角度`,
    `- ${angleMeta?.label || resolvedAngle}：${angleMeta?.desc || ''}`,
    ``,
    `## 目标平台算法规则`,
    PLATFORM_STYLE_BRIEF[platform],
    ``,
    `请立刻输出一套让玩家想停下来看完、忍不住在评论区接梗/投票的高质感平台原生文案 JSON！`,
  ].join('\n');

  const llm = await callDeepSeekCopy(userPrompt);
  if (llm.ok && llm.data?.short_title && llm.data?.description) {
    const short_title = clampTitle(llm.data.short_title, platform);
    const description = String(llm.data.description).trim();
    const tags = Array.isArray(llm.data.tags)
      ? llm.data.tags
          .map((t) => String(t).replace(/^#+/, '').trim())
          .filter((t) => t && !/AI做游戏|AI死磕|独立游戏开发/i.test(t))
          .slice(0, PLATFORM_COPY_LIMITS[platform].tagMax)
      : fallback.tags;
    let pinned_comment = String(llm.data.pinned_comment || '').trim() || fallback.pinned_comment;
    if (giftCode && !pinned_comment.includes(giftCode)) {
      pinned_comment = `${pinned_comment} 暗号【${giftCode}】`;
    }
    const lint = lintPublishingCopy(platform, {
      short_title,
      description,
      tags,
      pinned_comment,
    });
    // Fail-closed 品质门禁：AI 生成结果必须 >= 85 分且无 error 级红线问题，否则保底走 S-Grade 精编模板
    const hasFatal = lint.issues.some((i) => i.severity === 'error');
    if (lint.score >= 85 && !hasFatal) {
      return {
        ok: true,
        model: llm.model,
        platform,
        angle: resolvedAngle,
        short_title,
        description,
        tags: tags.length >= 2 ? tags : fallback.tags,
        gift_code: giftCode,
        pinned_comment,
        rationale: String(llm.data.rationale || '').trim() || fallback.rationale,
        lint,
      };
    }
  }

  return fallback;
}
