/**
 * 多平台账号登录态鉴权、二维码绑定、主页作品数据回流与后台会话轮询保活模块。
 */
import { tryWithSocialProfileLock, withSocialProfileLock } from '../social-profile-lock.mjs';
import {
  DEFAULT_MAC_CHROME_UA,
  HUMAN_CONFIRM_TIMEOUT_MS,
  SOCIAL_PLATFORMS,
  capturePlatformQrDataUrl,
  capturePlatformQrDetail,
  cleanSocialAccountKey,
  clickFirstVisible,
  createSocialContext,
  dedupeStorageCookies,
  findFirstVisibleLocator,
  listSavedSocialSessions,
  loadSocialSession,
  normalizePublisherPlatform,
  saveSocialSession,
  screenshotDataUrl,
  sleep,
  summarizeSocialCookieTtl,
} from './session-and-browser.mjs';
import { resolveKuaishouFeedsCount, resolveXhsPostStatus } from './platform-parsers.mjs';

export function evaluatePlatformAuthTruth(platform, probe = {}) {
  const url = String(probe.url || '');
  const bodyText = String(probe.bodyText || '');
  const apiJson = probe.apiJson && typeof probe.apiJson === 'object' ? probe.apiJson : null;
  const hasAuthCookie = Boolean(probe.hasAuthCookie);

  if (platform === 'douyin') {
    const hasLoginDom =
      /我是创作者[\s\S]{0,120}(扫码登录|验证码登录|打开「抖音APP」)/.test(bodyText) ||
      /扫码登录[\s\S]{0,120}验证码登录[\s\S]{0,120}密码登录/.test(bodyText);
    if (url.includes('/login') || hasLoginDom) {
      return { loggedIn: false, reason: '抖音页面处于未登录/扫码登录态' };
    }
    if (apiJson) {
      const code = Number(apiJson.status_code ?? apiJson.code ?? -1);
      if (code === 0 && apiJson.status_msg !== '用户未登录') {
        return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.status_msg || apiJson.message || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `抖音服务端鉴权未通过：${msg} (code=${code})` : `抖音服务端鉴权未通过 (code=${code})`,
      };
    }
    const onCreator = url.includes('creator.douyin.com/creator-micro') && !url.includes('/login');
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少抖音登录 Cookie') : '未处于抖音创作者工作台',
    };
  }

  if (platform === 'kuaishou') {
    const onPassport = url.includes('passport.kuaishou.com') || url.includes('/login');
    const hasLoginDom =
      /(?:扫码登录|快手APP[，,\s]*扫(?:一扫|码登录)|打开\s*快手APP\s*扫一扫|短信登录[\s\S]{0,80}获取验证码|立即登录)/.test(bodyText) &&
      !/(?:发布作品|作品管理|高清发布|创作者服务平台[\s\S]{0,200}首页)/.test(bodyText);
    if (onPassport || hasLoginDom) {
      return { loggedIn: false, reason: '快手创作者页面处于未登录/扫码登录态' };
    }
    if (apiJson) {
      const resCode = Number(apiJson.result ?? apiJson.code ?? -1);
      if (resCode === 1 || resCode === 0) {
        const hasUser = Boolean(
          apiJson.data?.userId ||
            apiJson.data?.userName ||
            apiJson.userId ||
            apiJson.userInfo?.userId ||
            apiJson.userInfo?.userName,
        );
        if (hasUser || resCode === 1) return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.message || apiJson.error_msg || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `快手服务端鉴权未通过：${msg} (result=${resCode})` : `快手服务端鉴权未通过 (result=${resCode})`,
      };
    }
    const onCreator = url.includes('cp.kuaishou.com') && !onPassport;
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少快手创作者登录 Cookie') : '未处于快手创作者服务平台',
    };
  }

  if (platform === 'xiaohongshu') {
    const hasLoginDom =
      /APP扫一扫登录|打开小红书.*扫一扫|短信登录[\s\S]{0,80}获取验证码/.test(bodyText) &&
      !/发布笔记|笔记管理|上传视频|上传图文/.test(bodyText);
    if (url.includes('/login') || hasLoginDom) {
      return { loggedIn: false, reason: '小红书页面处于未登录态' };
    }
    if (apiJson) {
      const code = Number(apiJson.code ?? apiJson.result ?? -1);
      const ok = (code === 0 || apiJson.success === true) && Boolean(apiJson.data?.userId || apiJson.data?.userName || apiJson.data?.redId);
      if (ok) return { loggedIn: true, reason: '' };
      const msg = String(apiJson.msg || apiJson.message || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `小红书服务端鉴权未通过：${msg} (code=${code})` : `小红书服务端鉴权未通过 (code=${code})`,
      };
    }
    const onCreator = url.includes('creator.xiaohongshu.com') && !url.includes('/login');
    return {
      loggedIn: onCreator && hasAuthCookie && !hasLoginDom,
      reason: onCreator ? (hasAuthCookie ? '' : '缺少小红书登录 Cookie') : '未处于小红书创作后台',
    };
  }

  if (platform === 'bilibili') {
    const onPassport = url.includes('passport.bilibili.com');
    if (onPassport) {
      return { loggedIn: false, reason: '页面已跳转至 B 站登录页' };
    }
    if (apiJson) {
      const code = Number(apiJson.code ?? -1);
      if (code === 0 && apiJson.data?.isLogin === true) {
        return { loggedIn: true, reason: '' };
      }
      const msg = String(apiJson.message || apiJson.msg || '').trim();
      return {
        loggedIn: false,
        reason: msg ? `B 站服务端鉴权未通过：${msg} (code=${code})` : `B 站服务端鉴权未通过 (code=${code})`,
      };
    }
    return {
      loggedIn: hasAuthCookie && !onPassport,
      reason: hasAuthCookie ? '' : '缺少 B 站 SESSDATA 登录 Cookie',
    };
  }

  return { loggedIn: false, reason: `不支持的平台: ${platform}` };
}

/**
 * 统一错误分类器：精准区分可自动退避重试的瞬时故障（网络/浏览器闪断）与不可盲试的硬错误（校验拒稿/用户取消），
 * 为 24/7 定时发片与无人值守稳定节奏提供 Fail-Closed + Self-Healing 底座。
 */
export function classifySocialPublishError(err) {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/任务已取消|任务已被管理员取消/.test(msg)) {
    return { category: 'cancelled', retryable: false, summary: msg };
  }
  if (
    /Target page, context or browser has been closed|Browser has been closed|browser has disconnected|Execution context was destroyed|frame was detached|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|ERR_EMPTY_RESPONSE|ERR_HTTP2|ECONNRESET|ETIMEDOUT|EAI_AGAIN|fetch failed|Navigation timeout|Timeout \d+ms exceeded.*goto|下载媒体失败 \(HTTP 5\d\d\)|下载素材失败 HTTP 5\d\d/i.test(
      msg,
    )
  ) {
    return { category: 'transient', retryable: true, summary: msg };
  }
  if (/安全验证超时|扫码超时|扫码登录超时/.test(msg)) {
    return { category: 'security_timeout', retryable: false, summary: msg };
  }
  if (/校验拦阻|接口返回拒绝|上传校验未通过|标题不能超过|简介不能超过|字数超出限制|涉嫌违规|敏感词|操作过于频繁|必须挂载小游戏/.test(msg)) {
    return { category: 'platform_reject', retryable: false, summary: msg };
  }
  if (/登录态已过期|用户未登录|尚未绑定|登录态已失效/.test(msg)) {
    return { category: 'auth', retryable: false, summary: msg };
  }
  return { category: 'unknown', retryable: false, summary: msg };
}

/**
 * 核验当前页面是否真正处于服务端认可的创作者登录态（官方同源接口真校验 + DOM 登录卡互斥检验）。
 */
export async function checkPlatformLoggedIn(platform, page, context) {
  const url = page.url();
  const cookies = dedupeStorageCookies(await context.cookies().catch(() => []));
  const ttl = summarizeSocialCookieTtl(platform, { cookies });

  const bodyText = await page
    .evaluate(() => (document.body?.innerText || '').slice(0, 2000))
    .catch(() => '');

  let apiJson = null;
  const fetchAuthJson = async (apiUrl, reqOpts = {}) => {
    try {
      return await page.evaluate(
        async ({ u, method, body }) => {
          const ctrl = new AbortController();
          const t = setTimeout(() => ctrl.abort(), 8000);
          try {
            const init = { method: method || 'GET', credentials: 'include', signal: ctrl.signal };
            if (body !== undefined) {
              init.headers = { 'Content-Type': 'application/json' };
              init.body = typeof body === 'string' ? body : JSON.stringify(body);
            }
            const r = await fetch(u, init);
            if (!r.ok) return null;
            return await r.json();
          } catch {
            return null;
          } finally {
            clearTimeout(t);
          }
        },
        { u: apiUrl, method: reqOpts.method || 'GET', body: reqOpts.body },
      );
    } catch {
      return null;
    }
  };

  if (platform === 'douyin' && url.includes('creator.douyin.com')) {
    apiJson =
      (await fetchAuthJson('https://creator.douyin.com/web/api/media/user/info/')) ||
      (await fetchAuthJson('https://creator.douyin.com/aweme/v1/creator/pc/user/info/'));
  } else if (platform === 'kuaishou' && url.includes('cp.kuaishou.com')) {
    // 快手创作者后台鉴权接口必须使用 POST {}（GET 会固定返回 result=10001 "网络不畅"）
    apiJson = await fetchAuthJson('https://cp.kuaishou.com/rest/pc/authority/account/current', {
      method: 'POST',
      body: '{}',
    });
  } else if (platform === 'xiaohongshu' && url.includes('creator.xiaohongshu.com')) {
    apiJson = await fetchAuthJson('https://creator.xiaohongshu.com/api/galaxy/user/info');
  } else if (platform === 'bilibili' && url.includes('bilibili.com') && !url.includes('passport.bilibili.com')) {
    apiJson = await fetchAuthJson('https://api.bilibili.com/x/web-interface/nav');
  }

  const hasAuthCookie =
    platform === 'douyin'
      ? ttl.hasAuthCookie ||
        cookies.some(
          (c) =>
            c.domain.includes('douyin.com') &&
            Boolean(c.value) &&
            /^(sessionid|sessionid_ss|sid_tt|uid_tt|sid_guard)$/i.test(c.name),
        )
      : platform === 'kuaishou'
        ? ttl.hasAuthCookie ||
          cookies.some(
            (c) =>
              c.domain.includes('kuaishou.com') &&
              Boolean(c.value) &&
              /^(kuaishou\.web\.cp\.api_st|kuaishou\.web\.cp\.api_ph|userId|passToken)$/i.test(c.name),
          )
        : platform === 'xiaohongshu'
        ? ttl.hasAuthCookie ||
          cookies.some(
            (c) => c.domain.includes('xiaohongshu.com') && Boolean(c.value) && /session|token|sid/i.test(c.name),
          )
        : platform === 'bilibili'
          ? cookies.some((c) => c.name === 'SESSDATA' && Boolean(c.value))
          : false;

  const verdict = evaluatePlatformAuthTruth(platform, {
    url,
    bodyText,
    apiJson,
    hasAuthCookie,
  });

  return { loggedIn: verdict.loggedIn, reason: verdict.reason, ttl, url, apiJson };
}

/**
 * 抓取各平台创作者昵称、粉丝数、作品数与近期播放数据（尽量走页面内同源官方接口或 DOM 文本，失败优雅降级）。
 */
export async function scrapePlatformAccountStats(platform, page) {
  const stats = {
    nickname: '',
    finder_username: '',
    avatar_url: '',
    fans_count: 0,
    feeds_count: 0,
    recent_posts: [],
    sync_is_complete: false,
  };

  const scrollAndAdvanceManageList = async (p) => {
    return p
      .evaluate(() => {
        let clicked = false;
        // 1) 优先点击「加载更多 / 下一页」或分页器的下一跳按钮（小红书/抖音/快手通用）
        const btns = [...document.querySelectorAll('button, a, div[role="button"], li, span')];
        for (const el of btns) {
          const txt = (el.textContent || '').replace(/\s+/g, '').trim();
          const cls = String(el.className || '');
          const r = el.getBoundingClientRect();
          if (r.width < 12 || r.height < 12 || r.width > 360 || r.height > 72) continue;
          const isDisabled =
            el.hasAttribute('disabled') ||
            el.getAttribute('aria-disabled') === 'true' ||
            /disabled/i.test(cls);
          if (isDisabled) continue;
          if (/^(加载更多|查看更多|下一页)$/.test(txt) || (/next/i.test(cls) && /page|pagination|pager/i.test(cls))) {
            el.click();
            clicked = true;
            break;
          }
        }
        // 2) 同时把 window 与所有可滚动主列表容器滚动到底部，触发无限滚动下一页请求
        window.scrollTo(0, document.documentElement.scrollHeight || document.body.scrollHeight || 99999);
        const allEls = document.querySelectorAll('div, main, section');
        for (const el of allEls) {
          const st = window.getComputedStyle(el);
          if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 80) {
            el.scrollTop = el.scrollHeight;
          }
        }
        return clicked;
      })
      .catch(() => false);
  };

  try {
    if (platform === 'bilibili') {
      await page.goto(SOCIAL_PLATFORMS.bilibili.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const data = await page.evaluate(async () => {
        const out = { nickname: '', uid: '', avatar: '', fans: 0, feeds: 0, posts: [], isComplete: false };
        try {
          const nav = await fetch('https://api.bilibili.com/x/web-interface/nav', { credentials: 'include' }).then((r) => r.json());
          if (nav?.code === 0 && nav.data) {
            out.nickname = String(nav.data.uname || '');
            out.uid = String(nav.data.mid || '');
            out.avatar = String(nav.data.face || '');
          }
        } catch {}
        try {
          const st = await fetch('https://member.bilibili.com/x/web/index/stat', { credentials: 'include' }).then((r) => r.json());
          if (st?.code === 0 && st.data) {
            out.fans = Number(st.data.total_fans || 0);
          }
        } catch {}
        try {
          const seen = new Set();
          const pageSize = 30;
          let totalCount = 0;
          let fetchedOk = false;
          for (let pn = 1; pn <= 4; pn += 1) {
            const arc = await fetch(
              `https://member.bilibili.com/x/web/archives?status=is_pubing,pubed,not_pubed&pn=${pn}&ps=${pageSize}`,
              { credentials: 'include' },
            ).then((r) => r.json());
            if (arc?.code !== 0 || !arc.data) break;
            fetchedOk = true;
            const list = arc.data.arc_audits || [];
            totalCount = Math.max(totalCount, Number(arc.data.page?.count || list.length || 0));
            for (const item of list) {
              const a = item.Archive || {};
              const s = item.stat || {};
              const fid = String(a.bvid || a.aid || '');
              if (fid && seen.has(fid)) continue;
              if (fid) seen.add(fid);
              out.posts.push({
                feed_id: fid,
                title: String(a.title || ''),
                description: String(a.desc || ''),
                create_time: Number(a.ptime || a.ctime || 0) * 1000,
                status_label: String(a.state_desc || '已投稿'),
                play_count: Number(s.view || 0),
                like_count: Number(s.like || 0),
                comment_count: Number(s.reply || 0),
                forward_count: Number(s.share || 0),
                fav_count: Number(s.favorite || 0),
                cover_url: String(a.cover || ''),
              });
            }
            if (list.length < pageSize || (totalCount > 0 && out.posts.length >= totalCount)) {
              out.isComplete = true;
              break;
            }
          }
          out.feeds = Math.max(totalCount, out.posts.length);
          if (fetchedOk && totalCount === 0 && out.posts.length === 0) {
            out.isComplete = true;
          }
        } catch {}
        return out;
      });
      stats.nickname = data.nickname || '';
      stats.finder_username = data.uid || '';
      stats.avatar_url = data.avatar || '';
      stats.fans_count = data.fans || 0;
      stats.feeds_count = data.feeds || 0;
      stats.recent_posts = data.posts || [];
      stats.sync_is_complete = Boolean(data.isComplete);
      return stats;
    }

    if (platform === 'douyin') {
      // 1) 首页获取昵称、粉丝数、总作品数
      await page.goto(SOCIAL_PLATFORMS.douyin.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const homeData = await page.evaluate(() => {
        const txt = document.body?.innerText || '';
        const pickNum = (re) => {
          const m = txt.match(re);
          if (!m) return 0;
          const raw = m[1].replace(/,/g, '');
          if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
          return Math.round(parseFloat(raw) || 0);
        };
        const nameEl =
          document.querySelector('[class*="name-"], [class*="nickname"], [class*="user-name"], .avatar-name') ||
          document.querySelector('header [class*="name"]');
        return {
          nickname: (nameEl?.textContent || '').trim().slice(0, 40),
          fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝[^\d]{0,6}([0-9.,万w]+)/),
          feeds: pickNum(/([0-9.,万w]+)\s*作品/) || pickNum(/全部作品[^\d]{0,6}([0-9.,万w]+)/),
        };
      });

      // 2) 进入内容管理页，拦截多页 /janus/douyin/creator/pc/work_list 累收全量作品（防翻页丢失旧游作品）
      const workMap = new Map();
      let dyTotalCount = 0;
      let dyHasMore = null;
      const onWorkList = async (res) => {
        const u = res.url();
        if (u.includes('/janus/douyin/creator/pc/work_list') && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.aweme_list || j?.items || [];
            if (Number(j?.total || 0) > dyTotalCount) dyTotalCount = Number(j.total);
            if (j && 'has_more' in j) dyHasMore = Boolean(j.has_more);
            for (const it of arr) {
              const id = String(it.aweme_id || it.item_id || '').trim();
              if (id) workMap.set(id, it);
            }
          } catch {}
        }
      };
      page.on('response', onWorkList);
      try {
        await page.goto(SOCIAL_PLATFORMS.douyin.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let staleScrolls = 0;
        for (let step = 0; step < 5 && workMap.size < 100; step += 1) {
          if (dyHasMore === false || (dyTotalCount > 0 && workMap.size >= dyTotalCount)) break;
          const before = workMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(1900);
          if (workMap.size === before) {
            staleScrolls += 1;
            if (staleScrolls >= 2) break;
          } else {
            staleScrolls = 0;
          }
        }
      } finally {
        page.off('response', onWorkList);
      }

      const rawItems = Array.from(workMap.values());
      const posts = [];
      for (const it of rawItems.slice(0, 100)) {
        const st = it.statistics || {};
        const desc = String(it.desc || '').trim();
        const title = String(it.item_title || '').trim() || desc.split(/\r?\n/)[0].slice(0, 48);
        const statusObj = it.status || {};
        const statusLabel =
          statusObj.in_reviewing || (statusObj.reviewed === false && statusObj.self_see === true)
            ? '审核中'
            : statusObj.is_prohibited
              ? '未通过'
              : statusObj.is_private
                ? '仅自己可见'
                : '已发布';
        const ct = Number(it.create_time || 0);
        posts.push({
          feed_id: String(it.aweme_id || it.item_id || ''),
          title,
          description: desc,
          create_time: ct > 1e12 ? ct : ct * 1000,
          status_label: statusLabel,
          play_count: Number(st.play_count || 0),
          like_count: Number(st.digg_count || 0),
          comment_count: Number(st.comment_count || 0),
          forward_count: Number(st.share_count || st.forward_count || 0),
          fav_count: Number(st.collect_count || 0),
          cover_url: String(it.video?.cover?.url_list?.[0] || ''),
        });
      }

      stats.nickname = homeData.nickname || '抖音创作者';
      stats.fans_count = homeData.fans || 0;
      stats.feeds_count = Math.max(homeData.feeds || 0, dyTotalCount, posts.length);
      stats.recent_posts = posts;
      stats.sync_is_complete =
        posts.length > 0 && (dyHasMore === false || (dyTotalCount > 0 && posts.length >= dyTotalCount));
      return stats;
    }

    if (platform === 'xiaohongshu') {
      // 1) 首页获取粉丝数
      await page.goto(SOCIAL_PLATFORMS.xiaohongshu.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(2500);
      const homeData = await page.evaluate(() => {
        const txt = document.body?.innerText || '';
        const pickNum = (re) => {
          const m = txt.match(re);
          if (!m) return 0;
          const raw = m[1].replace(/,/g, '');
          if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
          return Math.round(parseFloat(raw) || 0);
        };
        const nameEl = document.querySelector('.account-name, [class*="account-name"], [class*="user-name"], .name-box');
        return {
          nickname: (nameEl?.textContent || '').trim().slice(0, 40),
          fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝数[^\d]{0,6}([0-9.,万w]+)/),
          feeds: pickNum(/([0-9.,万w]+)\s*笔记/) || pickNum(/全部笔记[^\d]{0,6}([0-9.,万w]+)/),
        };
      });

      // 2) 进入笔记管理页，自动滚动/翻页累收全部 /api/galaxy/v2/creator/note/user/posted 分页（小红书每页仅 10 篇！）
      let userInfoJson = null;
      const xhsNoteMap = new Map();
      let xhsNextPageCursor = null;
      let xhsSawResponse = false;
      const onXhsResp = async (res) => {
        const u = res.url();
        if (res.status() !== 200 || !u.includes('creator.xiaohongshu.com')) return;
        if (u.includes('/api/galaxy/user/info')) {
          try {
            userInfoJson = await res.json();
          } catch {}
        } else if (u.includes('/api/galaxy/v2/creator/note/user/posted')) {
          try {
            const j = await res.json();
            if (Array.isArray(j?.data?.notes)) {
              xhsSawResponse = true;
              if (j.data.page !== undefined && j.data.page !== null) {
                xhsNextPageCursor = Number(j.data.page);
              }
              for (const n of j.data.notes) {
                const nid = String(n?.id || '').trim();
                if (nid) xhsNoteMap.set(nid, n);
              }
            }
          } catch {}
        }
      };
      page.on('response', onXhsResp);
      try {
        await page.goto(SOCIAL_PLATFORMS.xiaohongshu.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let stalePages = 0;
        for (let step = 0; step < 8 && xhsNoteMap.size < 120; step += 1) {
          if (xhsNextPageCursor === -1) break;
          const before = xhsNoteMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(2200);
          if (xhsNoteMap.size === before) {
            stalePages += 1;
            if (stalePages >= 2) break;
          } else {
            stalePages = 0;
          }
        }
      } finally {
        page.off('response', onXhsResp);
      }

      const uData = userInfoJson?.data || {};
      const rawNotes = Array.from(xhsNoteMap.values());
      const posts = [];
      for (const n of rawNotes.slice(0, 120)) {
        const vt = Number(n.visible_time || 0);
        const parsedTime = vt > 0 ? (vt > 1e12 ? vt : vt * 1000) : Date.parse(String(n.time || '').replace(' ', 'T')) || 0;
        const resolved = resolveXhsPostStatus(n);
        posts.push({
          feed_id: String(n.id || ''),
          title: String(n.display_title || '').trim(),
          description: resolved.punishSummary,
          create_time: Number.isFinite(parsedTime) ? parsedTime : 0,
          status_label: resolved.statusLabel,
          play_count: Number(n.view_count || 0),
          like_count: Number(n.likes || 0),
          comment_count: Number(n.comments_count || 0),
          forward_count: Number(n.shared_count || 0),
          fav_count: Number(n.collected_count || 0),
          cover_url: String(n.images_list?.[0]?.url || ''),
        });
      }

      stats.nickname = String(uData.userName || homeData.nickname || '小红书创作号').trim();
      stats.finder_username = String(uData.redId || uData.userId || '');
      stats.avatar_url = String(uData.userAvatar || '');
      stats.fans_count = homeData.fans || 0;
      stats.feeds_count = Math.max(homeData.feeds || 0, posts.length);
      stats.recent_posts = posts;
      stats.sync_is_complete = Boolean(xhsSawResponse && xhsNextPageCursor === -1);
      return stats;
    }

    if (platform === 'kuaishou') {
      let ksAccountJson = null;
      let ksCoreUser = null;
      let ksHomeInfo = null;
      let ksPhotoListTotal = 0;
      const ksWorkMap = new Map();
      let ksHasMore = null;
      const onKsResp = async (res) => {
        const u = res.url();
        if (res.status() !== 200) return;
        try {
          if (/\/rest\/(?:v2\/creator\/|cp\/creator\/)?pc\/authority\/account\/current/i.test(u)) {
            const j = await res.json();
            if (j && j.result === 1 && j.data) ksAccountJson = j;
          } else if (/\/rest\/cp\/creator\/pc\/home\/userInfo/i.test(u)) {
            const j = await res.json();
            if (j?.result === 1 && j?.data?.coreUserInfo) ksCoreUser = j.data.coreUserInfo;
          } else if (/\/rest\/cp\/creator\/pc\/home\/infoV2/i.test(u)) {
            const j = await res.json();
            if (j?.result === 1 && j?.data) ksHomeInfo = j.data;
          } else if (/\/rest\/cp\/works\/.*\/photo\/list/i.test(u)) {
            const j = await res.json();
            const arr = j?.data?.list || j?.data?.works || j?.list || [];
            const totalCandidate = Number(
              j?.data?.totalCount ?? j?.data?.total ?? j?.data?.workCount ?? j?.data?.allCount ?? 0,
            );
            if (Number.isFinite(totalCandidate) && totalCandidate > ksPhotoListTotal) {
              ksPhotoListTotal = Math.round(totalCandidate);
            }
            if (j?.data && 'pcursor' in j.data) {
              ksHasMore = String(j.data.pcursor || '') !== 'no_more' && String(j.data.pcursor || '') !== '';
            }
            if (Array.isArray(arr)) {
              for (const it of arr) {
                const pid = String(it.photoId || it.workId || it.id || '').trim();
                if (pid) ksWorkMap.set(pid, it);
              }
            }
          }
        } catch {}
      };
      page.on('response', onKsResp);
      try {
        await page.goto(SOCIAL_PLATFORMS.kuaishou.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(2800);
        if (!ksAccountJson) {
          ksAccountJson = await page
            .evaluate(async () => {
              try {
                const r = await fetch('https://cp.kuaishou.com/rest/pc/authority/account/current', {
                  method: 'POST',
                  credentials: 'include',
                  headers: { 'Content-Type': 'application/json' },
                  body: '{}',
                });
                return r.ok ? await r.json() : null;
              } catch {
                return null;
              }
            })
            .catch(() => null);
        }
        const homeData = await page.evaluate(() => {
          const txt = document.body?.innerText || '';
          const pickNum = (re) => {
            const m = txt.match(re);
            if (!m) return 0;
            const raw = m[1].replace(/,/g, '');
            if (raw.includes('w') || raw.includes('万')) return Math.round(parseFloat(raw) * 10000);
            return Math.round(parseFloat(raw) || 0);
          };
          const pickExactInt = (re) => {
            const m = txt.match(re);
            if (!m) return 0;
            const n = parseInt(String(m[1] || '').replace(/,/g, ''), 10);
            return Number.isFinite(n) && n > 0 ? n : 0;
          };
          const nameEl = document.querySelector('[class*="user-name"], [class*="nickname"], [class*="name"], .header-user-name');
          return {
            nickname: (nameEl?.textContent || '').trim().slice(0, 40),
            fans: pickNum(/([0-9.,万w]+)\s*粉丝/) || pickNum(/粉丝[^\d]{0,6}([0-9.,万w]+)/),
            // 严禁用宽泛的 `([0-9.,万w]+)\s*作品` 正则，避免误抓首页活动横幅里的「61万 作品激励」导致作品数暴涨成 610000
            feeds: pickExactInt(/全部作品\s*[（(]?\s*(\d{1,5})\s*[）)]?/) || pickExactInt(/已发布\s*[（(]?\s*(\d{1,5})\s*[）)]?/),
          };
        });

        await page.goto(SOCIAL_PLATFORMS.kuaishou.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3600);
        let staleScrolls = 0;
        for (let step = 0; step < 5 && ksWorkMap.size < 100; step += 1) {
          if (ksHasMore === false) break;
          const before = ksWorkMap.size;
          await scrollAndAdvanceManageList(page);
          await sleep(1900);
          if (ksWorkMap.size === before) {
            staleScrolls += 1;
            if (staleScrolls >= 2) break;
          } else {
            staleScrolls = 0;
          }
        }
        const manageDomFeeds = await page
          .evaluate(() => {
            const txt = document.body?.innerText || '';
            const m =
              txt.match(/全部作品\s*[（(]?\s*(\d{1,5})\s*[）)]?/) ||
              txt.match(/已发布\s*[（(]?\s*(\d{1,5})\s*[）)]?/) ||
              txt.match(/共\s*(\d{1,5})\s*个作品/);
            return m ? parseInt(m[1], 10) || 0 : 0;
          })
          .catch(() => 0);

        const acct = ksAccountJson?.data || ksAccountJson?.userInfo || {};
        const posts = Array.from(ksWorkMap.values())
          .slice(0, 100)
          .map((it) => {
            const ct = Number(it.uploadTime || it.createTime || it.publishTime || it.timestamp || 0);
            const caption = String(it.caption || it.title || it.workTitle || '').trim();
            return {
              feed_id: String(it.photoId || it.workId || it.id || ''),
              title: caption.split(/\r?\n/)[0].slice(0, 60),
              description: caption,
              create_time: ct > 0 ? (ct > 1e12 ? ct : ct * 1000) : 0,
              status_label: String(it.statusDesc || it.statusText || (it.isDraft ? '草稿' : '已发布')),
              play_count: Number(it.playCount || it.viewCount || it.stat?.playCount || 0),
              like_count: Number(it.likeCount || it.stat?.likeCount || 0),
              comment_count: Number(it.commentCount || it.stat?.commentCount || 0),
              forward_count: Number(it.shareCount || it.forwardCount || it.stat?.shareCount || 0),
              fav_count: Number(it.collectCount || it.stat?.collectCount || 0),
              cover_url: String(it.publishCoverUrl || it.coverUrl || it.cover || ''),
            };
          });

        const syncIsComplete = posts.length > 0 && ksHasMore === false;
        stats.nickname = String(
          ksCoreUser?.userName || ksHomeInfo?.userName || acct.userName || acct.nickName || homeData.nickname || '快手创作者',
        ).trim();
        stats.finder_username = String(ksCoreUser?.userId || ksHomeInfo?.userId || acct.userId || acct.kwaiId || '');
        stats.avatar_url = String(ksCoreUser?.headUrl || acct.userAvatar || acct.avatar || acct.headUrl || '');
        stats.fans_count = Number(ksCoreUser?.fansNum ?? ksHomeInfo?.fansCnt ?? acct.fansCount ?? homeData.fans ?? 0);
        stats.feeds_count = resolveKuaishouFeedsCount({
          acctWorkCount: Number(acct.workCount || 0),
          coreWorkCount: Number(ksCoreUser?.workCount ?? ksCoreUser?.photoCount ?? ksCoreUser?.workNum ?? 0),
          homeWorkCount: Number(ksHomeInfo?.workCount ?? ksHomeInfo?.photoCount ?? ksHomeInfo?.workNum ?? 0),
          photoListTotal: ksPhotoListTotal,
          domFeedsCount: manageDomFeeds || homeData.feeds || 0,
          syncedPostsCount: posts.length,
          syncIsComplete,
        });
        stats.recent_posts = posts;
        stats.sync_is_complete = syncIsComplete;
      } finally {
        page.off('response', onKsResp);
      }
      return stats;
    }
  } catch {
    // 采集指标失败不影响登录态保存
  }
  return stats;
}

/**
 * 确保登录页切换到「扫码登录」模式并尽量拉取原生无损二维码。
 */
async function ensurePlatformQrMode(platform, page) {
  const pre = await capturePlatformQrDetail(platform, page);
  if (pre.isRealQr) return pre;

  if (platform === 'xiaohongshu') {
    const alreadyQrText = await page
      .evaluate(() => /APP扫一扫登录|打开小红书.*扫一扫/i.test(document.body?.innerText || ''))
      .catch(() => false);
    if (!alreadyQrText) {
      let toggled = await clickFirstVisible(page, [
        '.login-box-container img.css-wemwzq',
        '.sso-login-wrapper img.css-wemwzq',
        'img.css-wemwzq',
        '.login-box-container [class*="qr-icon"]',
        { text: '扫码登录' },
      ]);
      if (!toggled) {
        toggled = await page
          .evaluate(() => {
            const box = document.querySelector('.login-box-container, .sso-login-wrapper');
            if (!box) return false;
            const br = box.getBoundingClientRect();
            for (const el of box.querySelectorAll('img, svg')) {
              const r = el.getBoundingClientRect();
              if (
                r.width >= 28 &&
                r.width <= 96 &&
                r.height >= 28 &&
                r.height <= 96 &&
                r.x >= br.x + br.width * 0.55 &&
                r.y <= br.y + 90
              ) {
                el.click();
                return true;
              }
            }
            return false;
          })
          .catch(() => false);
      }
      if (toggled) await sleep(1800);
    }
    for (let i = 0; i < 6; i += 1) {
      const cur = await capturePlatformQrDetail(platform, page);
      if (cur.isRealQr) return cur;
      await sleep(1000);
    }
  } else if (platform === 'bilibili') {
    await page.waitForSelector('img[alt="Scan me!"]', { timeout: 10_000 }).catch(() => {});
    await sleep(600);
  } else if (platform === 'douyin') {
    const clickedLogin = await clickFirstVisible(page, [
      { text: '我是创作者' },
      'button:has-text("登录")',
    ]);
    if (clickedLogin) await sleep(2000);
    const clickedQr = await clickFirstVisible(page, [
      { text: '扫码登录' },
      '[class*="qrcode-tab"]',
    ]);
    if (clickedQr) await sleep(1500);
  } else if (platform === 'kuaishou') {
    const clickedLogin = await clickFirstVisible(page, [
      'button:has-text("立即登录")',
      { text: '立即登录' },
      'a:has-text("立即登录")',
    ]);
    if (clickedLogin) {
      await page.waitForURL(/passport\.kuaishou\.com/i, { timeout: 6000 }).catch(() => {});
      await sleep(1500);
    }
    const clickedQr = await clickFirstVisible(page, [
      { text: '扫码登录' },
      '.platform-switch-qrcode',
      '[class*="qrcode-tab"]',
      '[class*="scan-login"]',
      '[class*="qr-switch"]',
    ]);
    if (clickedQr) await sleep(1500);
    for (let i = 0; i < 4; i += 1) {
      const cur = await capturePlatformQrDetail(platform, page);
      if (cur.isRealQr) return cur;
      await sleep(800);
    }
  }
  return capturePlatformQrDetail(platform, page);
}

/**
 * 统一扫码登录 / 断点续传式就地续签状态机（供 bind_login 与 publish_video 共享）：
 * - 当发片途中发现登录态失效时，绝不直接判失败，而是原地推送高清官方二维码进异步确认队列；
 * - 老板扫码确认后立即落盘持久化 Profile + 去重 Cookie 并同步账号在线状态，随后无缝续传当前发布任务！
 */
export async function waitForPlatformQrLogin(
  platform,
  page,
  context,
  accountKey,
  helpers,
  { purpose = 'bind', timeoutMs = HUMAN_CONFIRM_TIMEOUT_MS, navigateToLoginIfNeeded = true } = {},
) {
  const meta = SOCIAL_PLATFORMS[platform];
  const isRenew = purpose === 'publish_renew';

  if (navigateToLoginIfNeeded) {
    let curQr = await ensurePlatformQrMode(platform, page);
    if (!curQr.isRealQr) {
      await helpers.reportProgress({
        status: 'running',
        step_text: isRenew
          ? `${meta.label}登录态已失效，正在打开官方扫码页准备就地续期…`
          : `正在打开${meta.label}官方登录页拉取高清二维码…`,
      });
      await page.goto(meta.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await sleep(3000);
      await ensurePlatformQrMode(platform, page);
    }
  } else {
    await ensurePlatformQrMode(platform, page);
  }

  const deadline = Date.now() + timeoutMs;
  let lastShotAt = 0;
  const timeoutMin = Math.round(timeoutMs / 60_000);

  while (Date.now() < deadline) {
    if (await helpers.isCancelled()) {
      if (!isRenew) {
        await helpers.reportProgress({ status: 'cancelled', step_text: '用户已取消扫码绑定' });
        return { cancelled: true };
      }
      throw new Error('任务已取消');
    }

    const chk = await checkPlatformLoggedIn(platform, page, context);
    if (chk.loggedIn) {
      await helpers.reportProgress({
        status: 'running',
        step_text: isRenew
          ? `${meta.label}扫码续期成功！正在保存持久化设备登录态并继续发布本视频…`
          : `${meta.label}扫码成功！正在保存持久化登录态并拉取账号数据…`,
        qr_image_data_url: '',
        scan_hint: '',
      });
      const stats = isRenew ? null : await scrapePlatformAccountStats(platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(platform, storageState);
      const savedPrev = loadSocialSession(platform, accountKey);
      saveSocialSession(platform, accountKey, {
        storageState,
        nickname: stats?.nickname || savedPrev?.nickname || meta.label,
        finderUsername: stats?.finder_username || savedPrev?.finderUsername || '',
        userAgent: DEFAULT_MAC_CHROME_UA,
      });
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        nickname: stats?.nickname || savedPrev?.nickname || meta.label,
        finder_username: stats?.finder_username || savedPrev?.finderUsername || '',
        avatar_url: stats?.avatar_url || '',
        fans_count: stats?.fans_count,
        feeds_count: stats?.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats?.recent_posts,
        last_error: '',
      });
      return { cancelled: false, stats, ttl };
    }

    // 二维码过期自动点刷新
    const refreshed = await clickFirstVisible(page, [
      { text: '刷新二维码' },
      { text: '点击刷新' },
      { text: '二维码已失效' },
      { text: '二维码已过期' },
      '.login-scan__qrcode [class*="refresh"]',
      '.login-scan__qrcode [class*="mask"]',
    ]);
    if (refreshed) {
      await sleep(1500);
      lastShotAt = 0;
    }

    if (Date.now() - lastShotAt >= 5500) {
      let detail = await capturePlatformQrDetail(platform, page);
      if (!detail.isRealQr) {
        detail = await ensurePlatformQrMode(platform, page);
      }
      const scannedWaitingConfirm = await page
        .evaluate(() => /扫描成功|已扫码|请在手机上确认|手机确认登录/.test(document.body?.innerText || ''))
        .catch(() => false);
      lastShotAt = Date.now();
      await helpers.reportProgress({
        status: 'awaiting_scan',
        step_text: scannedWaitingConfirm
          ? `手机已扫码！请在【${meta.scanAppName}】上点击「确认登录」…`
          : isRenew
            ? `${meta.label}登录态已失效，请用【${meta.scanAppName}】扫码续期（扫码后将自动继续发布）`
            : `等待手机【${meta.scanAppName}】扫码登录${meta.label}…`,
        scan_hint: detail.isRealQr
          ? isRenew
            ? `请打开手机【${meta.scanAppName}】扫一扫下方高清二维码完成续期，扫码后当前视频与后续队列将自动继续发布（无需手动重试）`
            : `请打开手机【${meta.scanAppName}】扫一扫下方官方高清二维码（扫完请在手机上点「确认登录」）`
          : `正在加载${meta.label}官方二维码，如未清晰展示请稍候数秒自动刷新`,
        qr_image_data_url: detail.dataUrl,
      });
    }
    await sleep(2000);
  }

  throw new Error(`等待${meta.label}扫码超时（${timeoutMin} 分钟），请重试`);
}

/**
 * 执行账号绑定（bind_login）或数据同步（sync_account）。
 */
export async function runSocialAccountJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);
  return withSocialProfileLock(platform, accountKey, async () => {
    const saved = loadSocialSession(platform, accountKey);
    const context = await createSocialContext(browser, job.action === 'sync_account' ? saved : null, {
      platform,
      accountKey,
      persistent: true,
      resetCookies: job.action === 'bind_login',
    });
    const page = context.pages()[0] || (await context.newPage());

    try {
    if (job.action === 'sync_account') {
      await helpers.reportProgress({ status: 'running', step_text: `正在核验${meta.label}服务端登录态并拉取播放数据…` });
      await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await sleep(3000);
      let chk = await checkPlatformLoggedIn(platform, page, context);
      if (!chk.loggedIn && !/\/login|passport\./i.test(String(chk.url || ''))) {
        await sleep(3000);
        await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3000);
        chk = await checkPlatformLoggedIn(platform, page, context);
      }
      if (!chk.loggedIn) {
        const reason = chk.reason || `${meta.label}会话已过期，请点击「扫码绑定」续期`;
        await helpers.pushAccountSync({
          platform,
          account_key: accountKey,
          session_alive: false,
          last_error: reason,
        });
        await helpers.reportProgress({
          status: 'failed',
          step_text: `${meta.label}会话已过期`,
          error_message: `${reason}（下次发片也会自动弹码续期，或直接点「扫码绑定」）`,
        });
        return;
      }
      const stats = await scrapePlatformAccountStats(platform, page);
      const storageState = await context.storageState();
      const ttl = summarizeSocialCookieTtl(platform, storageState);
      saveSocialSession(platform, accountKey, {
        storageState,
        nickname: stats.nickname || saved?.nickname,
        finderUsername: stats.finder_username || saved?.finderUsername,
        userAgent: DEFAULT_MAC_CHROME_UA,
      });
      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        nickname: stats.nickname || saved?.nickname || meta.label,
        finder_username: stats.finder_username || saved?.finderUsername || '',
        avatar_url: stats.avatar_url || '',
        fans_count: stats.fans_count,
        feeds_count: stats.feeds_count,
        session_alive: true,
        cookie_ttl_summary: ttl.summary,
        recent_posts: stats.recent_posts,
        sync_is_complete: Boolean(stats.sync_is_complete),
        last_error: '',
      });
      const shot = await screenshotDataUrl(page);
      await helpers.reportProgress({
        status: 'succeeded',
        step_text: `${meta.label}同步完成（粉丝 ${stats.fans_count} · 作品 ${stats.feeds_count}）`,
        result_screenshot_data_url: shot,
      });
      return;
    }

    // ── bind_login：拉起官方无损高清二维码并推送至 GameOS 扫码弹窗 ────────────────
    await helpers.reportProgress({
      status: 'running',
      step_text: `正在打开${meta.label}官方登录页拉取高清二维码…`,
    });
    await page.goto(meta.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await sleep(3200);

    const loginRes = await waitForPlatformQrLogin(platform, page, context, accountKey, helpers, {
      purpose: 'bind',
      navigateToLoginIfNeeded: false,
    });
    if (loginRes.cancelled) return;

    const shot = await screenshotDataUrl(page);
    await helpers.reportProgress({
      status: 'succeeded',
      step_text: `✅ ${meta.label}（${loginRes.stats?.nickname || accountKey}）绑定成功，后台每 10 分钟自动保活`,
      result_screenshot_data_url: shot,
      qr_image_data_url: '',
      scan_hint: '',
    });
    } finally {
      await context.close().catch(() => {});
    }
  });
}

/**
 * 后台每 10 分钟静默巡检所有已绑定的抖音/小红书/B站会话并回流最新粉丝与播放数据：
 * - 与发片任务共享完全相同的持久化 Profile 目录（杜绝设备指纹分裂导致服务端踢下线）；
 * - 按车道感知 `isLaneBusy` 跳过正在发片的账号（不抢 Profile 锁，其余空闲平台照常保活）；
 * - 使用官方服务端鉴权 API 真校验，彻底杜绝「假在线」。
 */
export async function pollSavedSocialSessions(browser, { pushAccountSync, isLaneBusy, verbose = false } = {}) {
  const sessions = listSavedSocialSessions();
  const results = [];
  for (const s of sessions) {
    const meta = SOCIAL_PLATFORMS[s.platform];
    if (!meta) continue;
    if (typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey)) {
      if (verbose) console.log(`[social-poll] 跳过忙碌车道 ${s.platform}/${s.accountKey}`);
      continue;
    }
    const locked = await tryWithSocialProfileLock(s.platform, s.accountKey, async () => {
      if (typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey)) {
        if (verbose) console.log(`[social-poll] 跳过忙碌车道 ${s.platform}/${s.accountKey}`);
        return null;
      }
      const beforeSession = loadSocialSession(s.platform, s.accountKey) || s;
      const context = await createSocialContext(browser, beforeSession, {
        platform: s.platform,
        accountKey: s.accountKey,
        persistent: true,
      });
      const page = context.pages()[0] || (await context.newPage());
      try {
        await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
        await sleep(3000);
        let chk = await checkPlatformLoggedIn(s.platform, page, context);
        if (!chk.loggedIn && !/\/login|passport\./i.test(String(chk.url || ''))) {
          await sleep(3000);
          await page.goto(meta.homeUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
          await sleep(3000);
          chk = await checkPlatformLoggedIn(s.platform, page, context);
        }
        if (!chk.loggedIn) {
          const busyNow = typeof isLaneBusy === 'function' && isLaneBusy(s.platform, s.accountKey);
          const latestAfter = loadSocialSession(s.platform, s.accountKey);
          if (busyNow || Number(latestAfter?.updatedAt || 0) > Number(beforeSession?.updatedAt || 0)) {
            if (verbose) console.log(`[social-poll] 跳过离线回写（会话已被并发任务刷新）${s.platform}/${s.accountKey}`);
            return null;
          }
          const reason = chk.reason || `${meta.label}会话已过期，请在 GameOS 点击「扫码绑定」续期`;
          console.warn(`[social-poll] ⚠️ ${meta.label}(${s.accountKey}) 真鉴权离线：${reason}`);
          await pushAccountSync?.({
            platform: s.platform,
            account_key: s.accountKey,
            session_alive: false,
            last_error: reason,
          });
          return { platform: s.platform, accountKey: s.accountKey, alive: false, reason };
        }
        const stats = await scrapePlatformAccountStats(s.platform, page);
        const storageState = await context.storageState();
        const ttl = summarizeSocialCookieTtl(s.platform, storageState);
        saveSocialSession(s.platform, s.accountKey, {
          storageState,
          nickname: stats.nickname || beforeSession.nickname,
          finderUsername: stats.finder_username || beforeSession.finderUsername,
        });
        await pushAccountSync?.({
          platform: s.platform,
          account_key: s.accountKey,
          nickname: stats.nickname || beforeSession.nickname || meta.label,
          finder_username: stats.finder_username || beforeSession.finderUsername || '',
          avatar_url: stats.avatar_url || '',
          fans_count: stats.fans_count,
          feeds_count: stats.feeds_count,
          session_alive: true,
          cookie_ttl_summary: ttl.summary,
          recent_posts: stats.recent_posts,
          sync_is_complete: Boolean(stats.sync_is_complete),
          last_error: '',
        });
        console.log(
          `[social-poll] ✅ ${meta.label}(${stats.nickname || s.accountKey}) 保活成功 | 粉丝=${stats.fans_count} 作品=${stats.feeds_count} 近期同步=${(stats.recent_posts || []).length}条(full=${Boolean(stats.sync_is_complete)}) | ${ttl.summary}`,
        );
        return { platform: s.platform, accountKey: s.accountKey, alive: true, stats };
      } catch (err) {
        if (verbose) console.warn(`[social-poll] ${meta.label} 巡检异常: ${err.message}`);
        return null;
      } finally {
        await context.close().catch(() => {});
      }
    });
    if (!locked.acquired) {
      if (verbose) console.log(`[social-poll] 跳过锁占用车道 ${s.platform}/${s.accountKey}`);
      continue;
    }
    if (locked.value) results.push(locked.value);
  }
  return results;
}

