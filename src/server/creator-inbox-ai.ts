/**
 * AI 达人私信意图识别 + 真人感一键回复起草器
 *
 * 1. 先跑确定性规则引擎：毫秒识别自动回复、对方主动留微信/邮箱、明确问报价、礼貌婉拒；
 * 2. 若配置了 DEEPSEEK_API_KEY 且属于真人实质回复，则调用 DeepSeek 生成 1–2 句自然真人回复草稿；
 * 3. 严禁虚构高佣或承诺未审批的坑位费：严格锚定线上实设比例与商务微信（pansy_xy）。
 */

import type { CreatorAiIntent, CreatorOutreachMessage, CreatorOutreachStatus } from '../shared/publishing';

export interface CreatorReplyAnalysis {
  intent: CreatorAiIntent;
  reason: string;
  draft_reply: string;
  extracted_wechat: string;
  extracted_email: string;
  model: string;
}

export type AutoOutreachStatusEvent =
  | { type: 'dm_sent' }
  | { type: 'copy_contact' }
  | { type: 'inbound_message'; intent?: CreatorAiIntent; extractedWechat?: string; extractedEmail?: string }
  | { type: 'ai_analyzed'; intent: CreatorAiIntent; extractedWechat?: string; extractedEmail?: string }
  | { type: 'outbound_reply'; content: string; bdWechat?: string }
  | { type: 'published_detected' };

/**
 * 全自动达人建联状态机（无需人工逐条改下拉框）：
 * queued(待破冰) -> contacted(已触达) -> replied(对方已回) -> kit_sent(已发资料/推进中) -> published(已出片)
 * 任何未出片状态收到明确婉拒自动流转 -> declined(暂不合作)
 */
export function resolveAutoOutreachStatus(
  current: CreatorOutreachStatus,
  event: AutoOutreachStatusEvent,
): CreatorOutreachStatus {
  if (event.type === 'published_detected') {
    return 'published';
  }
  if (current === 'published') {
    return 'published';
  }

  if (event.type === 'dm_sent' || event.type === 'copy_contact') {
    return current === 'queued' ? 'contacted' : current;
  }

  if (event.type === 'inbound_message' || event.type === 'ai_analyzed') {
    const intent = event.intent || '';
    if (intent === 'auto_reply') {
      return current;
    }
    if (intent === 'declined') {
      return 'declined';
    }
    if (current === 'queued' || current === 'contacted' || current === 'declined') {
      return 'replied';
    }
    return current;
  }

  if (event.type === 'outbound_reply') {
    const text = String(event.content || '').trim();
    const wx = String(event.bdWechat || 'pansy_xy').trim();
    const sentResourceOrContact =
      /creator-kit|luckygua\.cn|变现任务|发行人计划|素材|挂载|录屏/i.test(text) ||
      (wx.length >= 4 && text.toLowerCase().includes(wx.toLowerCase()));
    if (sentResourceOrContact && (current === 'replied' || current === 'contacted' || current === 'queued')) {
      return 'kit_sent';
    }
    if (current === 'queued') {
      return 'contacted';
    }
    return current;
  }

  return current;
}

/**
 * 批量破冰防风控差异化真人话术生成器：
 * - 自动按 creatorId/variantIndex 轮换 6 套自然口语模板，避免一字不差群发被平台限流；
 * - 支持自定义群发模板并自动替换 {达人名} / {游戏名} / {比例} / {合作页} / {微信}。
 */
export function buildVariedIcebreakerDm(opts: {
  creatorName: string;
  gameKey: string;
  displayName: string;
  kitUrl: string;
  bdWechat?: string;
  variantIndex?: number;
  customTemplate?: string;
}): string {
  const name = String(opts.creatorName || '').trim() || '你好';
  const gameName = String(opts.displayName || opts.gameKey || '宋江别慌张').trim();
  const wx = String(opts.bdWechat || 'pansy_xy').trim();
  const link = String(opts.kitUrl || '').trim();
  const rateShort =
    opts.gameKey === 'jiancai'
      ? '40% 注册 + 30% 回流'
      : opts.gameKey === 'hotpot'
        ? '35% 注册 + 15% 回流'
        : '45% 注册 + 45% 30天回流';

  if (opts.customTemplate && opts.customTemplate.trim()) {
    return opts.customTemplate
      .trim()
      .replace(/\{达人名\}/g, name)
      .replace(/\{游戏名\}/g, `《${gameName}》`)
      .replace(/\{比例\}/g, rateShort)
      .replace(/\{合作页\}/g, link)
      .replace(/\{微信\}/g, wx);
  }

  const variants: string[] = [
    `${name}你好，刷到你平时发的游戏内容很对口。我们是深圳幸运呱研发团队，新出的小游戏《${gameName}》刚把微信视频号 CPS 拉满到 ${rateShort}（0 押金官方次日结算），想问下近期接小游戏挂链合作吗？方便的话加我微信 ${wx}，实机素材放这里：${link}`,
    `哈喽 ${name}，打扰一下～我们自家做了一款休闲小游戏《${gameName}》，目前微信视频号直接搜就能挂，比例给到顶格 ${rateShort}（抖音也能挂，不用垫资）。如果你平时有做小游戏推荐，可以看看实机画面 ${link} ，感兴趣加微 ${wx} 聊呀。`,
    `${name}你好呀，看你频道游戏向内容质量很高！我们是深圳幸运呱工作室，《${gameName}》最近刚开最高档纯 CPS 分成（${rateShort}，微信官方自动结算），素材和实机录屏都备好了：${link} 。有空合作的话直接回我或者加微信 ${wx} 都行。`,
    `你好 ${name}，冒昧私信！我们团队自研的《${gameName}》刚上线小游戏推广，微信视频号变现任务给到 ${rateShort}，纯官方结算不收任何费用。不知道你这边平时接不接这类休闲小游戏？干净录屏在 ${link} ，加我微信 ${wx} 随时发你。`,
    `${name}老师好，关注到你经常分享有趣的小游戏～我们是深圳幸运呱团队，刚把《${gameName}》的微信 CPS 比例调到了 ${rateShort}（满级官方分成，30天回流也算）。有兴趣体验下吗？实机介绍页：${link} ，商务微信 ${wx}。`,
    `嗨 ${name}，刷到你的游戏视频来碰碰运气合作！我们自研的《${gameName}》现在微信视频号挂载给到 ${rateShort}，0 押金官方自动打款，剪辑用的干净实机画面都整理好了（${link}）。如果近期有档期，欢迎加微信 ${wx} 细聊～`,
  ];
  const idx = Math.abs(Math.trunc(opts.variantIndex ?? 0)) % variants.length;
  return variants[idx];
}

export type DmErrorCategory = 'daily_limit' | 'temp_throttle' | 'permanent_target';

/**
 * 精准识别平台真实风控/限流信号 vs 单达人隐私关闭：
 * - daily_limit：命中平台当日上限 → 自动休眠至次日 09:05 CST 并把当前达人退回队列不丢单；
 * - temp_throttle：命中短时频率保护/验证码 → 自动冷却 20 分钟后原队列继续，不丢单；
 * - permanent_target：对方关陌生人私信/拉黑/找不到按钮 → 只标失败这 1 位，其余队列照常推进。
 */
export function classifyDmDeliveryError(platform: string, errorText: string): {
  category: DmErrorCategory;
  cooldownMinutes: number;
  reason: string;
} {
  const err = String(errorText || '').trim();
  const label = platform === 'bilibili' ? 'B站' : platform === 'douyin' ? '抖音' : platform;

  // 1. 平台当日私信上限
  if (
    /\((?:21015|21020|21018)\)/.test(err) ||
    /今日.*上限|当日.*上限|达到上限|明天再试|次日再试|陌生人私信.*上限|超过.*次数限制/i.test(err)
  ) {
    return {
      category: 'daily_limit',
      cooldownMinutes: 0, // caller uses nextShanghaiMorningMs()
      reason: `${label}已触及今日平台发送上限，剩余队列已保底，明日 09:05 自动续发`,
    };
  }

  // 2. 平台短时频率过快 / 验证码 / 临时风控
  if (
    /\((?:21016|21046|21047|-509|-412)\)/.test(err) ||
    /频率过快|过于频繁|操作频繁|发送太快|稍后再试|风控|验证码|安全验证|请求过于频繁|HTTP 429/i.test(err)
  ) {
    return {
      category: 'temp_throttle',
      cooldownMinutes: 20,
      reason: `${label}触发短时频率保护，自动冷却 20 分钟后继续发送剩余队列`,
    };
  }

  // 3. 单个目标达人关闭陌生人私信或会话问题，不中断整个队列
  return {
    category: 'permanent_target',
    cooldownMinutes: 0,
    reason: err || '发送失败',
  };
}

/**
 * 计算下一次北京时间 09:05 的毫秒时间戳（用于命中当日平台上限后跨天自动续发）
 */
export function nextShanghaiMorningMs(nowMs = Date.now(), hour = 9, minute = 5): number {
  const cstOffsetMs = 8 * 3600_000;
  const cstNow = new Date(nowMs + cstOffsetMs);
  const y = cstNow.getUTCFullYear();
  const m = cstNow.getUTCMonth();
  const d = cstNow.getUTCDate();
  const todayTargetUtc = Date.UTC(y, m, d, hour, minute, 0, 0) - cstOffsetMs;
  if (todayTargetUtc > nowMs + 60_000) {
    return todayTargetUtc;
  }
  return Date.UTC(y, m, d + 1, hour, minute, 0, 0) - cstOffsetMs;
}

export function extractContactFromReply(text: string): { wechat: string; email: string } {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  let email = '';
  let wechat = '';

  const emailM = s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,10}/);
  if (emailM) email = emailM[0].trim();

  const wxPatterns = [
    /(?:微信|微信号|vx|wx|VX|WX|加我|加v|加V|[+＋][vV])\s*[:：是为]?\s*([A-Za-z][A-Za-z0-9_-]{4,23}|1[3-9]\d{9})/,
    /(?:^|[\s，,。])([A-Za-z][A-Za-z0-9_-]{5,22})(?:\s*(?:备注|加我|微))/,
  ];
  for (const re of wxPatterns) {
    const m = s.match(re);
    if (m?.[1]) {
      const cand = m[1].trim();
      if (!/^(https?|www|gmail|qqcom|bilibili|douyin|weixin|wechat|luckygua|pansy_xy)$/i.test(cand)) {
        if (!email || !email.startsWith(cand + '@')) {
          wechat = cand;
          break;
        }
      }
    }
  }
  return { wechat, email };
}

function rateLabelForGame(gameKey: string): string {
  if (gameKey === 'jiancai') return '40% 注册 + 30% 30天回流';
  if (gameKey === 'hotpot') return '35% 注册 + 15% 30天回流';
  return '微信官方顶格 45% 注册 + 45% 30天回流';
}

export function heuristicAnalyzeCreatorReply(opts: {
  creatorName: string;
  gameKey: string;
  displayName: string;
  kitUrl: string;
  bdWechat: string;
  latestInbound: string;
}): CreatorReplyAnalysis {
  const txt = String(opts.latestInbound || '').trim();
  const bdWx = opts.bdWechat || 'pansy_xy';
  const rate = rateLabelForGame(opts.gameKey);
  const extracted = extractContactFromReply(txt);

  // 1. 常见平台自动回复
  if (
    /^(谢谢你的喜欢|感谢关注|你好，谢谢关注|欢迎关注|已收到你的消息|目前不在电脑旁|自动回复)/i.test(txt) ||
    (/谢谢.*喜欢|感谢.*支持|自动回复/.test(txt) && txt.length <= 40)
  ) {
    return {
      intent: 'auto_reply',
      reason: '平台自动欢迎语，无需立即打扰',
      draft_reply: '',
      extracted_wechat: extracted.wechat,
      extracted_email: extracted.email,
      model: 'heuristic',
    };
  }

  // 2. 对方直接给了微信/邮箱
  if (extracted.wechat || extracted.email) {
    const target = extracted.wechat ? `微信 ${extracted.wechat}` : `邮箱 ${extracted.email}`;
    return {
      intent: 'high_intent',
      reason: `对方主动留了联系方式（${target}），高意向立刻建联`,
      draft_reply: extracted.wechat
        ? `收到！我马上用商务微信 ${bdWx} 加你，通过后把《${opts.displayName}》的实机素材和挂载说明直接发你。`
        : `收到，我马上发一封合作简介到 ${extracted.email}，也可以直接加我微信 ${bdWx} 沟通更快。`,
      extracted_wechat: extracted.wechat,
      extracted_email: extracted.email,
      model: 'heuristic',
    };
  }

  // 3. 明确婉拒
  if (/暂不接|不接广|不接推广|没时间|不感兴趣|不需要|不合作|婉拒|算了/.test(txt)) {
    return {
      intent: 'declined',
      reason: '对方表示暂不接推广或暂无档期',
      draft_reply: `好的明白，打扰啦！以后有空想试休闲小游戏随时找我们，祝账号越来越火～`,
      extracted_wechat: '',
      extracted_email: '',
      model: 'heuristic',
    };
  }

  // 4. 询问报价/坑位费/保底
  if (/报价|坑位|多少钱|预算|保底|费用|一口价|星图|花火|商单价/.test(txt)) {
    return {
      intent: 'asking_fee',
      reason: '对方询问商单报价或保底费用',
      draft_reply: `我们目前主力是官方纯 CPS（《${opts.displayName}》已拉满 ${rate}，0 押金官方自动结算）；如果你这边播放比较稳，加我微信 ${bdWx} 发下近期数据，单条起量可以聊保底加码。`,
      extracted_wechat: '',
      extracted_email: '',
      model: 'heuristic',
    };
  }

  // 5. 询问合作细节 / 怎么挂 / 要链接 / 有兴趣
  if (/怎么|可以|有兴趣|看看|聊聊|发我|链接|加你|微信|怎么挂|结算|分成|试玩|合作/.test(txt)) {
    return {
      intent: 'high_intent',
      reason: '对方主动询问合作方式或表达兴趣',
      draft_reply: `很简单，在微信视频号「变现任务中心」直接搜《${opts.displayName}》就能挂（现已拉满 ${rate}，官方次日自动结算，不用押金）。干净实机画面在 ${opts.kitUrl} ，加我微信 ${bdWx} 我把常用剪辑素材打包发你～`,
      extracted_wechat: '',
      extracted_email: '',
      model: 'heuristic',
    };
  }

  return {
    intent: 'neutral',
    reason: '收到新回复，建议人工确认后回复',
    draft_reply: `谢谢回复！《${opts.displayName}》现在微信视频号拉满了 ${rate}（官方自动结算），素材都在 ${opts.kitUrl} ，方便的话加我微信 ${bdWx} 细聊。`,
    extracted_wechat: '',
    extracted_email: '',
    model: 'heuristic',
  };
}

export async function analyzeCreatorConversationWithAi(opts: {
  creatorName: string;
  platform: string;
  gameKey: string;
  displayName: string;
  kitUrl: string;
  bdWechat: string;
  messages: Pick<CreatorOutreachMessage, 'direction' | 'content' | 'sent_at'>[];
}): Promise<CreatorReplyAnalysis> {
  const inboundMsgs = opts.messages.filter((m) => m.direction === 'inbound');
  const latestInbound = inboundMsgs.length ? inboundMsgs[inboundMsgs.length - 1].content : '';
  const base = heuristicAnalyzeCreatorReply({
    creatorName: opts.creatorName,
    gameKey: opts.gameKey,
    displayName: opts.displayName,
    kitUrl: opts.kitUrl,
    bdWechat: opts.bdWechat,
    latestInbound,
  });

  // 自动回复或明确留了微信号的无需浪费 LLM 调用，直接毫秒出结果
  if (!latestInbound || base.intent === 'auto_reply' || base.extracted_wechat || base.extracted_email) {
    return base;
  }

  const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim();
  if (!apiKey) return base;

  const baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  const model = (process.env.DEEPSEEK_MODEL || 'deepseek-chat').trim();
  const tryModels = model === 'deepseek-chat' ? ['deepseek-chat'] : ['deepseek-chat', model];
  const rate = rateLabelForGame(opts.gameKey);
  const bdWx = opts.bdWechat || 'pansy_xy';

  const historyText = opts.messages
    .slice(-6)
    .map((m) => `${m.direction === 'outbound' ? '我方' : '达人'}：${m.content}`)
    .join('\n');

  const systemPrompt = [
    '你是深圳幸运呱游戏发行商务，正在跟短视频/B站达人聊小游戏 CPS 合作。',
    '请根据聊天记录判断达人意向，并起草一句简短、真诚、像真人打字的回复（不超过 95 字）。',
    `硬约束：只能承诺真实政策——《${opts.displayName}》微信视频号 CPS 实设 ${rate}（0押金官方自动结算），合作页 ${opts.kitUrl}，商务微信 ${bdWx}；严禁承诺未授权固定坑位费，严禁使用“母带”“防查重”“赋能”“矩阵”等 AI/研发黑话。`,
    '只输出严格 JSON：{"intent":"high_intent|asking_fee|declined|auto_reply|neutral","reason":"不超过24字中文理由","draft_reply":"真人感回复"}',
  ].join('\n');

  for (const m of tryModels) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12_000);
      const res = await fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: m,
          temperature: 0.4,
          max_tokens: 260,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: `平台：${opts.platform}\n达人：${opts.creatorName}\n对话记录：\n${historyText}` },
          ],
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const json = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const raw = json?.choices?.[0]?.message?.content?.trim() || '';
      const parsed = JSON.parse(raw) as { intent?: string; reason?: string; draft_reply?: string };
      const validIntents = new Set<CreatorAiIntent>(['high_intent', 'asking_fee', 'declined', 'auto_reply', 'neutral']);
      const intent: CreatorAiIntent = validIntents.has(parsed.intent as CreatorAiIntent)
        ? (parsed.intent as CreatorAiIntent)
        : base.intent;
      return {
        intent,
        reason: String(parsed.reason || base.reason).trim().slice(0, 60),
        draft_reply: String(parsed.draft_reply || base.draft_reply).trim().slice(0, 260),
        extracted_wechat: base.extracted_wechat,
        extracted_email: base.extracted_email,
        model: m,
      };
    } catch {
      // fallback to next model or heuristic
    }
  }
  return base;
}
