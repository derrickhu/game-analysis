/**
 * TapTap 公网玩家评价自动发现与采集器（零登录，云端直跑）
 *
 * 1. 自动扫描工作室 TapTap 开发者主页（深圳幸运呱科技有限公司, developer/407667）并合并 ALL_GAMES 中声明的 taptapAppId；
 * 2. 任意新游戏只要在 TapTap 上架，即自动按游戏名匹配到 ALL_GAMES 并持续拉取评价、星级、设备型号与游玩时长；
 * 3. 直接写入统一玩家舆情闭环（player_feedback_items + player_feedback_sync_runs）并自动触发 AI 筛选评分。
 */

import { ALL_GAMES } from '../shared/games';
import {
  ingestPlayerFeedbackBatch,
  runAiTriageForFeedback,
  type IngestFeedbackItemInput,
} from './player-feedback';

const TAPTAP_DEVELOPER_ID = Number(process.env.TAPTAP_DEVELOPER_ID || 407667);
const TAPTAP_XUA =
  'V%3D1%26PN%3DTapTap%26VN_CODE%3D20801%26LOC%3DCN%26LANG%3Dzh_CN%26CH%3Ddefault%26UID%3D0';
const TAPTAP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface TapTapReviewMoment {
  moment?: {
    id_str?: string;
    created_time?: number;
    publish_time?: number;
    device?: string;
    author?: {
      user?: {
        id?: number;
        name?: string;
        avatar?: string;
        medium_avatar?: string;
      };
    };
    review?: {
      id?: number;
      score?: number;
      contents?: {
        text?: string;
        raw_text?: string;
      };
      stage_label?: string;
    };
    stat?: {
      pv_total?: number;
      supports?: number;
      mentioned_app_play_time?: number;
    };
    app?: {
      id?: number;
      title?: string;
    };
  };
}

async function fetchJsonTimeout<T>(url: string, referer: string, timeoutMs = 12_000): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': TAPTAP_UA,
        Referer: referer,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function discoverStudioTapTapTargets(): Promise<Array<{ gameKey: string; displayName: string; appId: number }>> {
  const map = new Map<string, { gameKey: string; displayName: string; appId: number }>();

  for (const g of ALL_GAMES) {
    if (g.taptapAppId && g.taptapAppId > 0) {
      map.set(g.gameKey, { gameKey: g.gameKey, displayName: g.displayName, appId: g.taptapAppId });
    }
  }

  // 自动扫描厂商主页，自动纳管新上架的 TapTap 游戏
  if (TAPTAP_DEVELOPER_ID > 0) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const rDev = await fetch(`https://www.taptap.cn/developer/${TAPTAP_DEVELOPER_ID}`, {
        headers: { 'User-Agent': TAPTAP_UA },
        signal: controller.signal,
      });
      if (rDev.ok) {
        const html = await rDev.text();
        const foundIds = [...new Set((html.match(/\/app\/(\d+)/g) || []).map((m) => Number(m.replace('/app/', ''))))]
          .filter((n) => Number.isFinite(n) && n > 0)
          .slice(0, 30);
        const knownAppIds = new Set([...map.values()].map((v) => v.appId));

        for (const appId of foundIds) {
          if (knownAppIds.has(appId)) continue;
          const rPage = await fetch(`https://www.taptap.cn/app/${appId}`, {
            headers: { 'User-Agent': TAPTAP_UA },
            signal: controller.signal,
          }).catch(() => null);
          if (!rPage || !rPage.ok) continue;
          const pageHtml = await rPage.text().catch(() => '');
          const titleMatch = pageHtml.match(/<title>([^<]+)<\/title>/i);
          const rawTitle = (titleMatch?.[1] || '').split(/[-_|—]/)[0].trim();
          const matchedGame = ALL_GAMES.find(
            (g) => rawTitle && (rawTitle.includes(g.displayName) || g.displayName.includes(rawTitle)),
          );
          if (matchedGame && !map.has(matchedGame.gameKey)) {
            map.set(matchedGame.gameKey, {
              gameKey: matchedGame.gameKey,
              displayName: matchedGame.displayName,
              appId,
            });
            knownAppIds.add(appId);
          }
        }
      }
    } catch {
      // 网络波动时平滑回退到静态声明列表
    } finally {
      clearTimeout(timer);
    }
  }

  return [...map.values()];
}

export async function fetchTapTapReviewsForApp(
  appId: number,
  maxItems = 30,
): Promise<{ ok: boolean; items: IngestFeedbackItemInput[]; total: number; error?: string }> {
  const pageLimit = 10;
  const maxPages = Math.max(1, Math.min(5, Math.ceil(maxItems / pageLimit)));
  const items: IngestFeedbackItemInput[] = [];
  let total = 0;

  for (let page = 0; page < maxPages; page++) {
    const from = page * pageLimit;
    const url = `https://www.taptap.cn/webapiv2/review/v2/list-by-app?app_id=${appId}&from=${from}&limit=${pageLimit}&sort=new&X-UA=${TAPTAP_XUA}`;
    const data = await fetchJsonTimeout<{
      success?: boolean;
      data?: { list?: TapTapReviewMoment[]; total?: number };
    }>(url, `https://www.taptap.cn/app/${appId}/review`);

    if (!data || data.success === false) {
      if (page === 0) return { ok: false, items: [], total: 0, error: 'TapTap 接口暂不可达' };
      break;
    }

    const list = Array.isArray(data.data?.list) ? data.data!.list! : [];
    total = Number(data.data?.total ?? total ?? list.length);

    for (const row of list) {
      const m = row?.moment;
      if (!m) continue;
      const rev = m.review;
      const revId = String(rev?.id || m.id_str || '').trim();
      if (!revId) continue;

      const rawText = String(rev?.contents?.raw_text || rev?.contents?.text || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, '')
        .trim();
      const score = Number(rev?.score || 0);
      if (!rawText && !score) continue;

      const tags: string[] = [];
      if (score > 0) tags.push(`TapTap ${score}★`);
      if (rev?.stage_label) tags.push(String(rev.stage_label));
      const playMins = Number(m.stat?.mentioned_app_play_time || 0);
      if (playMins >= 60) {
        tags.push(`已玩${(playMins / 60).toFixed(1)}小时`);
      } else if (playMins > 0) {
        tags.push(`已玩${playMins}分钟`);
      }

      const deviceText = String(m.device || '').trim();
      items.push({
        source: 'taptap_review',
        item_type: 'review',
        external_id: `taptap_rev_${appId}_${revId}`,
        parent_external_id: '',
        title: score > 0 ? `TapTap ${score}星评价` : 'TapTap 玩家评价',
        content: rawText || `给出 ${score} 星评价`,
        author_name: String(m.author?.user?.name || 'TapTap 玩家').trim(),
        author_openid: m.author?.user?.id ? `taptap_${m.author.user.id}` : '',
        author_avatar: String(m.author?.user?.medium_avatar || m.author?.user?.avatar || ''),
        author_tags: tags,
        is_official: false,
        media_urls: [],
        device_info: deviceText ? { model: deviceText, platform: 'TapTap' } : null,
        view_count: Number(m.stat?.pv_total || 0),
        like_count: Number(m.stat?.supports || 0),
        reply_count: 0,
        published_at: Number(m.publish_time || m.created_time || 0) * 1000,
      });
    }

    if (list.length < pageLimit || items.length >= total) break;
  }

  return { ok: true, items, total };
}

export async function syncTapTapFeedbackForStudio(targetGameKey?: string): Promise<{
  ok: boolean;
  games_scanned: number;
  total_fetched: number;
  total_inserted: number;
  details: Array<{ game_key: string; app_id: number; fetched: number; inserted: number; status: string }>;
}> {
  const allTargets = await discoverStudioTapTapTargets();
  const targets =
    targetGameKey && targetGameKey !== 'all'
      ? allTargets.filter((t) => t.gameKey === targetGameKey)
      : allTargets;

  let totalFetched = 0;
  let totalInserted = 0;
  const details: Array<{ game_key: string; app_id: number; fetched: number; inserted: number; status: string }> = [];

  for (const t of targets) {
    const res = await fetchTapTapReviewsForApp(t.appId, 40);
    if (!res.ok) {
      await ingestPlayerFeedbackBatch({
        game_key: t.gameKey,
        items: [],
        channels: [
          {
            source: 'taptap_review',
            status: 'error',
            fetched_count: 0,
            total_remote: 0,
            message: res.error || 'TapTap 评价同步失败',
          },
        ],
      });
      details.push({ game_key: t.gameKey, app_id: t.appId, fetched: 0, inserted: 0, status: 'error' });
      continue;
    }

    const ing = await ingestPlayerFeedbackBatch({
      game_key: t.gameKey,
      items: res.items,
      channels: [
        {
          source: 'taptap_review',
          status: 'ok',
          fetched_count: res.items.length,
          total_remote: res.total,
          message:
            res.items.length > 0
              ? `TapTap(#${t.appId}) 已同步 ${res.items.length} 条玩家评价`
              : `TapTap(#${t.appId}) 暂无玩家评价`,
        },
      ],
    });
    totalFetched += res.items.length;
    totalInserted += ing.inserted;
    details.push({
      game_key: t.gameKey,
      app_id: t.appId,
      fetched: res.items.length,
      inserted: ing.inserted,
      status: 'ok',
    });

    if (ing.inserted > 0) {
      void runAiTriageForFeedback({ game_key: t.gameKey, force_recheck: false, limit: 30 }).catch(() => {});
    }
  }

  return {
    ok: true,
    games_scanned: targets.length,
    total_fetched: totalFetched,
    total_inserted: totalInserted,
    details,
  };
}
