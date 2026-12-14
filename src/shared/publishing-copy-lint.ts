import type { PublisherPlatform } from './publishing';

export type CopyAngle =
  | 'auto'
  | 'skit_meme'
  | 'oddly_satisfying'
  | 'commute_slice'
  | 'challenge_debate'
  | 'craft_real'
  | 'comparative_substitute';

export interface CopyAngleMeta {
  value: CopyAngle;
  label: string;
  shortLabel: string;
  desc: string;
}

export const COPY_ANGLE_OPTIONS: CopyAngleMeta[] = [
  {
    value: 'auto',
    label: '✨ 智能匹配最优角度',
    shortLabel: '智能匹配',
    desc: '按母片画面基因与目标平台算法自动挑选最高转化角度',
  },
  {
    value: 'skit_meme',
    label: '😂 反差玩梗 · 职场/剧情反转',
    shortLabel: '玩梗反转',
    desc: '情绪代偿 + 水浒反差喜剧，专拉转发与评论区接梗',
  },
  {
    value: 'oddly_satisfying',
    label: '⚡ 强迫症解压 · 视觉多巴胺',
    shortLabel: '解压上头',
    desc: '直给二合升星与满屏清空的感官爽点，零废话抓完播',
  },
  {
    value: 'commute_slice',
    label: '🚇 真实生活切片 · 零广告感',
    shortLabel: '真实切片',
    desc: '具体场景锚点（地铁3站/午休10分钟/睡前单手），像真玩家安利',
  },
  {
    value: 'challenge_debate',
    label: '🔥 评论区挑衅 · 流派/卡关争论',
    shortLabel: '评论挑衅',
    desc: '抛二选一争议或卡关悬念撬动评论盖楼，把自然流量池顶爆',
  },
  {
    value: 'craft_real',
    label: '🎨 审美/机制实录 · 只炫细节不卖惨',
    shortLabel: '细节实录',
    desc: '聊盲盒手办质感、弹道打击感与配阵巧思，绝不提AI、绝不卖惨',
  },
  {
    value: 'comparative_substitute',
    label: '🏷️ 热游/经典玩法平替借势',
    shortLabel: '玩法平替借势',
    desc: '以经典/热游同赛道核心手感做客观平替对比（不拉踩竞品），精准承接垂类搜索与种草流量',
  },
];

export const PLATFORM_COPY_LIMITS: Record<
  PublisherPlatform,
  {
    titleMin: number;
    titleMax: number;
    bodyIdealMin: number;
    bodyIdealMax: number;
    tagMin: number;
    tagMax: number;
  }
> = {
  wx_channels: { titleMin: 6, titleMax: 16, bodyIdealMin: 22, bodyIdealMax: 78, tagMin: 3, tagMax: 5 },
  douyin: { titleMin: 8, titleMax: 30, bodyIdealMin: 18, bodyIdealMax: 65, tagMin: 3, tagMax: 5 },
  kuaishou: { titleMin: 8, titleMax: 30, bodyIdealMin: 18, bodyIdealMax: 75, tagMin: 3, tagMax: 4 },
  xiaohongshu: { titleMin: 10, titleMax: 20, bodyIdealMin: 70, bodyIdealMax: 220, tagMin: 4, tagMax: 6 },
  bilibili: { titleMin: 12, titleMax: 42, bodyIdealMin: 45, bodyIdealMax: 180, tagMin: 4, tagMax: 6 },
};

export interface CopyLintIssue {
  category: 'ai_slop' | 'hard_ad' | 'compliance' | 'cross_platform' | 'length';
  severity: 'error' | 'warn';
  match: string;
  reason: string;
}

export interface CopyLintResult {
  score: number;
  grade: 'S' | 'A' | 'B' | 'C';
  issues: CopyLintIssue[];
}

interface RuleDef {
  category: CopyLintIssue['category'];
  severity: CopyLintIssue['severity'];
  penalty: number;
  pattern: RegExp;
  reason: string;
  bodyOnly?: boolean;
}

const UNIVERSAL_RULES: RuleDef[] = [
  // 1. 致命 AI 味 / 廉价卖惨 / 开发者自嗨
  {
    category: 'ai_slop',
    severity: 'error',
    penalty: 28,
    pattern: /AI\s*死磕|用\s*AI\s*死磕|AI\s*做游戏|AI\s*做的|AI\s*画的|\+\s*AI\b/i,
    reason: '严禁自曝“AI做游戏/AI死磕”：在玩家心智里会瞬间降档成廉价换皮，直接拉低点击与留存',
  },
  {
    category: 'ai_slop',
    severity: 'error',
    penalty: 22,
    pattern: /独立小团队|我们小团队|一个人\s*\+\s*AI|终于上线啦|居然陆续有自然玩家|求试玩|每条都会认真看/,
    reason: '杜绝卖惨求玩式开发者自嗨：顶级发行站在玩家情绪和爽点说话，不搞苦情套路',
  },
  {
    category: 'ai_slop',
    severity: 'warn',
    penalty: 14,
    pattern: /听劝连夜|连夜改完|连夜把|连夜调/,
    reason: '“听劝连夜改”已被低质买量用烂，易被用户秒划；要讲改版请说具体手感/机制变化',
  },

  // 2. 应用商店通稿堆词 / 开头硬广 / 正文塞礼包明细
  {
    category: 'hard_ad',
    severity: 'error',
    penalty: 20,
    pattern: /国风\s*Q\s*萌水浒肉鸽塔防|肉鸽合成塔防/,
    reason: '通稿式 SEO 堆词不是人话，像应用商店简介；请用画面体感替代品类标签堆砌',
  },
  {
    category: 'hard_ad',
    severity: 'error',
    penalty: 18,
    pattern: /免下载微信秒开|免下载微信直接搜就能玩|免下载直接开玩/,
    reason: '正文塞“免下载微信秒开”硬广味极重，极易被算法打标限流；入口指引请轻巧收进置顶评论',
    bodyOnly: true,
  },
  {
    category: 'hard_ad',
    severity: 'error',
    penalty: 18,
    pattern: /领\s*\d+\s*(元宝|招募令|体力|铜钱|精铁)|立领\s*\d+|口令兑换输|左上角头像\s*(?:→|->|>)\s*口令/,
    reason: '正文严禁堆砌“左上角头像→口令兑换领XXX”促销清单！口令与领奖步骤请统一放在置顶首评',
    bodyOnly: true,
  },
  {
    category: 'hard_ad',
    severity: 'warn',
    penalty: 12,
    pattern: /摸鱼神器|解压神器|摸鱼新宠|终于挖到宝|挖到宝|强迫症狂喜|开局军饷|开局福利礼包/,
    reason: '陈词滥调营销词（神器/新宠/挖到宝/狂喜）自带廉价广告感，建议换成真实生活口吻',
    bodyOnly: true,
  },

  // 3. 平台合规红线词
  {
    category: 'compliance',
    severity: 'error',
    penalty: 35,
    pattern: /白嫖|白拿|提现|赚钱|领红包|零充值|全网第一|100%\s*中奖/,
    reason: '命中平台合规违禁词（白嫖/白拿/现金/极限词），存在限流与审核驳回风险，必须删除',
  },
];

export const XHS_EXTERNAL_REDIRECT_RE =
  /微信(?:小游戏|小程序|搜一搜|直接搜|搜|免下载|秒开|里|消息)?|搜一搜|微信小程序|小程序|指路在图\s*\d*|加微|微信号|\bvx\b|v信|站外跳转/i;

export function hasXiaohongshuComplianceRisk(draft: {
  short_title?: string;
  description?: string;
  tags?: string[];
  pinned_comment?: string;
}): { risky: boolean; matches: string[] } {
  const joined = [
    String(draft.short_title || ''),
    String(draft.description || ''),
    Array.isArray(draft.tags) ? draft.tags.join(' ') : '',
    String(draft.pinned_comment || ''),
  ].join('\n');
  const matches = Array.from(
    new Set(
      (joined.match(new RegExp(XHS_EXTERNAL_REDIRECT_RE.source, 'gi')) || []).map((s) => s.trim()).filter(Boolean),
    ),
  );
  return { risky: matches.length > 0, matches };
}

/**
 * 清洗小红书历史/待发文案中的站外引流词（微信/搜一搜/小程序/指路在图等），
 * 保留真实玩法体验与游戏名，防止触发小红书「推广其他平台」未通过处罚。
 */
export function sanitizeXiaohongshuComplianceCopy(draft: {
  short_title?: string;
  description?: string;
  tags?: string[];
  pinned_comment?: string;
}): {
  short_title: string;
  description: string;
  tags: string[];
  pinned_comment: string;
  changed: boolean;
} {
  const origTitle = String(draft.short_title || '').trim();
  const origDesc = String(draft.description || '').trim();
  const origTags = Array.isArray(draft.tags) ? draft.tags.map((t) => String(t).trim()).filter(Boolean) : [];
  const origPin = String(draft.pinned_comment || '').trim();

  const cleanTitle = origTitle
    .replace(/来微信/g, '顺手')
    .replace(/微信(?:搜一搜|直接搜|搜|小游戏|小程序|免下载|秒开|里)?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  const cleanDesc = origDesc
    .replace(/指路在图\s*\d*[^。\n！!]*[。\n！!]?/g, '')
    .replace(/最近(?:沉迷)?在微信里(?:试了|捞|玩)/g, '最近顺手试了')
    .replace(/在微信里/g, '最近')
    .replace(/来微信消息/g, '来消息')
    .replace(/微信免下载秒开[，,]?/g, '打开就能玩，')
    .replace(/微信(?:搜一搜|直接搜|搜)\s*《([^》]+)》[^。\n！!]*[。\n！!]?/g, '《$1》直接开局就行。')
    .replace(/微信(?:小游戏|小程序|搜一搜|直接搜|免下载|秒开)/gi, '轻度小游戏')
    .replace(/微信/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const cleanTags = Array.from(
    new Set(
      origTags
        .map((t) => (/微信|小程序|搜一搜/i.test(t) ? '休闲小游戏' : t))
        .filter(Boolean),
    ),
  );

  // 小红书默认关闭机器自动首评（防「AI托管笔记：发文/互动」风控），同步清空含站外引流的首评
  const cleanPin = XHS_EXTERNAL_REDIRECT_RE.test(origPin) ? '' : origPin;

  const changed =
    cleanTitle !== origTitle ||
    cleanDesc !== origDesc ||
    cleanPin !== origPin ||
    cleanTags.join('|') !== origTags.join('|');

  return {
    short_title: cleanTitle || origTitle,
    description: cleanDesc || origDesc,
    tags: cleanTags,
    pinned_comment: cleanPin,
    changed,
  };
}

export function lintPublishingCopy(
  platform: PublisherPlatform,
  draft: {
    short_title?: string;
    description?: string;
    tags?: string[];
    pinned_comment?: string;
  },
): CopyLintResult {
  const title = String(draft.short_title || '').trim();
  const body = String(draft.description || '').trim();
  const tags = Array.isArray(draft.tags) ? draft.tags : [];
  const tagsText = tags.join(' ');
  const fullNoPin = `${title}\n${body}\n${tagsText}`;
  const allText = `${fullNoPin}\n${String(draft.pinned_comment || '')}`;

  const issues: CopyLintIssue[] = [];
  let penalty = 0;

  for (const rule of UNIVERSAL_RULES) {
    const target = rule.bodyOnly ? `${title}\n${body}` : rule.category === 'compliance' ? allText : fullNoPin;
    const m = target.match(rule.pattern);
    if (m) {
      issues.push({
        category: rule.category,
        severity: rule.severity,
        match: m[0],
        reason: rule.reason,
      });
      penalty += rule.penalty;
    }
  }

  // 4. 跨平台串台检查（防止把 B 站文案粘到抖音、把视频号左下角粘到小红书）
  const crossTarget = `${title}\n${body}\n${String(draft.pinned_comment || '')}`;
  if (platform !== 'bilibili' && /(?:B\s*站|哔哩哔哩|b站水友|UP主)/i.test(crossTarget)) {
    issues.push({
      category: 'cross_platform',
      severity: 'error',
      match: 'B站/水友',
      reason: `当前目标平台是 ${platform}，文案中出现 B 站专属称呼，发生跨平台串台！`,
    });
    penalty += 30;
  }
  if (platform !== 'wx_channels' && /点左下角|左下角直接/.test(crossTarget)) {
    issues.push({
      category: 'cross_platform',
      severity: 'error',
      match: '左下角',
      reason: '只有微信视频号支持左下角挂载小游戏卡片，抖音/快手/小红书/B站不可提“点左下角”',
    });
    penalty += 25;
  }
  if (platform !== 'xiaohongshu' && /小红书姐妹|薯宝|小红书/.test(crossTarget)) {
    issues.push({
      category: 'cross_platform',
      severity: 'error',
      match: '小红书',
      reason: `当前平台是 ${platform}，文案中出现小红书专属称呼，发生跨平台串台！`,
    });
    penalty += 30;
  }

  // 4.5 小红书专属零站外引流红线（实证：标题/正文/标签/首评出现微信/搜一搜/小程序/指路必触发「推广其他平台」限流与审核未通过）
  if (platform === 'xiaohongshu') {
    const xhsMatch = allText.match(XHS_EXTERNAL_REDIRECT_RE);
    if (xhsMatch) {
      issues.push({
        category: 'compliance',
        severity: 'error',
        match: xhsMatch[0],
        reason:
          '小红书严禁标题/正文/标签/评论区出现「微信/搜一搜/小程序/指路」等站外引流词，必触发「推广其他平台」限流与审核未通过！请只聊游戏玩法与游戏名，不提外部平台',
      });
      penalty += 40;
    }
  }

  // 5. 平台字数红线检查
  const limits = PLATFORM_COPY_LIMITS[platform];
  if (title.length > limits.titleMax) {
    issues.push({
      category: 'length',
      severity: 'warn',
      match: `${title.length}/${limits.titleMax}字`,
      reason: `标题超出平台上限（${limits.titleMax}字），发布时会被截断`,
    });
    penalty += 10;
  }
  if (body.length > limits.bodyIdealMax + 55) {
    issues.push({
      category: 'length',
      severity: 'warn',
      match: `正文${body.length}字`,
      reason: `正文偏长（建议 ${limits.bodyIdealMin}–${limits.bodyIdealMax} 字），短视频信息流过长会拉低完播与互动`,
    });
    penalty += 8;
  }

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const grade: CopyLintResult['grade'] =
    score >= 90 ? 'S' : score >= 75 ? 'A' : score >= 55 ? 'B' : 'C';

  return { score, grade, issues };
}
