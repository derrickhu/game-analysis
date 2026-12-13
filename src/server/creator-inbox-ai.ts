/**
 * AI 达人私信意图识别 + 真人感一键回复起草器
 *
 * 1. 先跑确定性规则引擎：毫秒识别自动回复、对方主动留微信/邮箱、明确问报价、礼貌婉拒；
 * 2. 若配置了 DEEPSEEK_API_KEY 且属于真人实质回复，则调用 DeepSeek 生成 1–2 句自然真人回复草稿；
 * 3. 严禁虚构高佣或承诺未审批的坑位费：严格锚定线上实设比例与商务微信（pansy_xy）。
 */

import type { CreatorAiIntent, CreatorOutreachMessage } from '../shared/publishing';

export interface CreatorReplyAnalysis {
  intent: CreatorAiIntent;
  reason: string;
  draft_reply: string;
  extracted_wechat: string;
  extracted_email: string;
  model: string;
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
