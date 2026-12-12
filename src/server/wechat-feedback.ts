import { ALL_GAMES, getGameDescriptor } from '../shared/games';
import { ingestPlayerFeedbackBatch, type IngestFeedbackItemInput } from './player-feedback';
import { feedbackDeviceInfo, redactFeedbackText } from './wechat-feedback-privacy';
import { getWechatStableToken, resolveWechatGameCredential } from './wechat-open-platform';

// https://developers.weixin.qq.com/miniprogram/dev/server/API/operation/api_getfeedback.html
const PAGE_SIZE = 20;
const MAX_PAGES = 3;
const TYPE_NAMES = ['微信用户反馈', '无法打开小游戏', '小游戏闪退', '卡顿', '黑屏白屏', '死机', '界面错位', '界面加载慢', '其他异常'];

export function wechatFeedbackApiEnabled(): boolean {
  return !/^(0|false|off)$/i.test(process.env.WECHAT_FEEDBACK_API_ENABLED?.trim() || '');
}

const services = {
  async token(gameKey: string) {
    const cred = resolveWechatGameCredential(gameKey);
    if (!cred?.appId || !cred.appSecret) return null;
    return getWechatStableToken(cred.appId, cred.appSecret);
  },
  fetch: globalThis.fetch,
  ingest: ingestPlayerFeedbackBatch,
};

interface GameSyncResult {
  game_key: string;
  status: 'ok' | 'partial' | 'error';
  fetched: number;
  inserted: number;
  updated: number;
  total_remote: number | null;
  message: string;
}

function ticket(value: unknown): IngestFeedbackItemInput | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  const id = typeof row.record_id === 'string' ? row.record_id.trim() : '';
  const time = Number(row.create_time);
  if (!/^[1-9]\d{0,19}$/.test(id) || !Number.isSafeInteger(time) ||
      !((time > 1e9 && time < 1e10) || (time > 1e12 && time < 1e13))) return null;
  const type = Number(row.type);
  return {
    source: 'wechat_mp_feedback',
    item_type: 'bug_ticket',
    external_id: `mp_fb_${id}`,
    title: TYPE_NAMES[type] || TYPE_NAMES[0],
    content: redactFeedbackText(row.content),
    author_name: '微信玩家',
    device_info: feedbackDeviceInfo(row.systemInfo),
    published_at: time > 1e12 ? time : time * 1000,
  };
}

async function syncGame(gameKey: string, deadline: number, deps: typeof services): Promise<GameSyncResult> {
  const items = new Map<string, IngestFeedbackItemInput>();
  let total: number | null = null;
  let problem = '';
  let token: string | null = null;
  // stable_token 自带 12 秒超时。仅限制本次等待，不改变共享缓存和刷新策略。
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    problem = '本轮请求超时，尚未拉取';
  } else {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      token = await Promise.race([
        deps.token(gameKey),
        new Promise<never>((_, reject) => { timer = setTimeout(reject, remaining); }),
      ]);
      if (!token) problem = '未配置该游戏的微信服务端授权';
    } catch {
      problem = '微信服务端授权失败或超时';
    } finally {
      clearTimeout(timer);
    }
  }

  for (let page = 1; token && page <= MAX_PAGES; page++) {
    const timeout = Math.min(5000, deadline - Date.now());
    if (timeout <= 0) {
      problem = '本轮请求超时';
      break;
    }
    const url = new URL('https://api.weixin.qq.com/wxaapi/feedback/list');
    url.search = new URLSearchParams({ access_token: token, page: String(page), num: String(PAGE_SIZE) }).toString();
    const signal = AbortSignal.timeout(timeout);
    try {
      const response = await deps.fetch(url, { signal, redirect: 'error' });
      if (!response.ok) {
        problem = `第 ${page} 页 HTTP ${response.status}`;
        break;
      }
      // Node 20 的 JSON.parse 会舍入长整型；必须在解析前保护 record_id，沿用旧执行器的主键。
      const text = await response.text();
      const data = JSON.parse(text.replace(/"record_id"\s*:\s*(\d+)(?=\s*[,}])/g, '"record_id":"$1"'));
      if (data.errcode !== undefined && data.errcode !== 0) {
        const code = Number.isInteger(data.errcode) ? data.errcode : '未知';
        problem = `第 ${page} 页微信错误码 ${code}`;
        break;
      }
      if (!Number.isSafeInteger(data.total_num) || data.total_num < 0 || data.total_num > 2147483647 ||
          !Array.isArray(data.list) || data.list.length > PAGE_SIZE || data.list.length > data.total_num) {
        problem = `第 ${page} 页响应格式异常`;
        break;
      }
      total = data.total_num;
      const before = items.size;
      for (const entry of data.list) {
        const item = ticket(entry);
        if (!item) problem = '已跳过格式异常的记录';
        else if (!items.has(item.external_id)) items.set(item.external_id, item);
      }
      if (items.size >= data.total_num) break;
      // 微信可能返回短页；以 total_num 和本页是否推进为准，不能把短页误当成末页。
      if (items.size === before) {
        problem ||= '返回记录不足或分页重复';
        break;
      }
      if (page === MAX_PAGES) problem ||= `已达 ${MAX_PAGES} 页上限，未拉取全部记录`;
    } catch {
      // 异常可能带有完整请求 URL，禁止输出原始异常、errmsg 或响应正文。
      problem = `第 ${page} 页${signal.aborted ? '请求超时' : '请求或解析失败'}`;
      break;
    }
  }

  const fetched = items.size;
  const message = `微信官方接口：${problem && fetched ? `已部分同步 ${fetched} 条，` : ''}${problem || `已同步 ${fetched} 条用户反馈`}`;
  const base = { game_key: gameKey, fetched, total_remote: total };
  try {
    const { inserted, updated } = await deps.ingest({
      game_key: gameKey,
      items: [...items.values()],
      channels: [{
        source: 'wechat_mp_feedback',
        status: problem ? 'error' : 'ok',
        fetched_count: fetched,
        total_remote: total ?? 0,
        message,
      }],
    }, { atomic: true });
    return { ...base, status: problem ? (fetched ? 'partial' : 'error') : 'ok', inserted, updated, message };
  } catch {
    return { ...base, status: 'error', inserted: 0, updated: 0, message: '微信官方接口：写入反馈失败' };
  }
}

/** 仅由管理员手动触发；全游共用网络时间预算，不访问网页授权、执行器或 AI。 */
export async function syncWechatFeedbackForStudio(target: string, deps = services) {
  const enabled = wechatFeedbackApiEnabled();
  const targets = target === 'all' ? ALL_GAMES : [getGameDescriptor(target)].filter(g => g !== undefined);
  const details: GameSyncResult[] = [];
  const deadline = Date.now() + 20_000;
  let next = 0;
  if (enabled) {
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
      while (next < targets.length) {
        const index = next++;
        details[index] = await syncGame(targets[index].gameKey, deadline, deps);
      }
    }));
  }
  const succeeded = details.filter(d => d.status === 'ok').length;
  const failed = details.filter(d => d.status === 'error').length;
  const ok = succeeded > 0 && succeeded === details.length;
  const partial = !ok && failed < details.length;
  const inserted = details.reduce((sum, d) => sum + d.inserted, 0);
  const message = !enabled ? '微信官方反馈接口已关闭' : details.length === 1
    ? `${details[0].message}，新增 ${inserted} 条`
    : `微信官方反馈：成功 ${succeeded} 款，部分同步 ${details.length - succeeded - failed} 款，失败 ${failed} 款，新增 ${inserted} 条`;
  return {
    enabled, ok, partial, message,
    games_scanned: details.length,
    total_fetched: details.reduce((sum, d) => sum + d.fetched, 0),
    total_inserted: inserted,
    details,
  };
}
