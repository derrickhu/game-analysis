/**
 * 微信游戏圈（跨全 15 游统一网关：帖子 + 评论 + 二级回复 + 老玩家游玩时长标签）
 * + 微信公众平台官方「用户反馈」（含精确机型/系统/CPU/内存/附件）
 *
 * 突破性实证能力：
 *   任意 1 个已保活的微信 MP 会话（如 petTower / biehuang）经 `plugin_redirect(1029) -> mpadminlogin`
 *   登录后，可凭 `gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/binduseridentity` 依次切换至工作室
 *   **全部 15 款微信小游戏 AppID** 拉取各自的游戏圈主帖、评论与老玩家时长标签（零浏览器冷启、零重复扫码）！
 */

import { DEFAULT_MAC_CHROME_UA } from './wx-mp-session.mjs';

export function stripHtmlToText(html) {
  if (!html) return '';
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function parseMpFeedbackDevice(extJsonRaw) {
  if (!extJsonRaw) return null;
  let obj = null;
  try {
    obj = typeof extJsonRaw === 'string' ? JSON.parse(extJsonRaw) : extJsonRaw;
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object') return null;
  const info = {
    brand: obj.brand ? String(obj.brand) : undefined,
    model: obj.model ? String(obj.model) : undefined,
    system: obj.system ? String(obj.system) : undefined,
    platform: obj.platform ? String(obj.platform) : undefined,
    cpuType: obj.cpuType ? String(obj.cpuType) : undefined,
    memorySize: Number.isFinite(Number(obj.memorySize)) ? Number(obj.memorySize) : undefined,
    wechatVersion: obj.version ? String(obj.version) : undefined,
    sdkVersion: obj.SDKVersion ? String(obj.SDKVersion) : undefined,
    benchmarkLevel: Number.isFinite(Number(obj.benchmarkLevel)) ? Number(obj.benchmarkLevel) : undefined,
  };
  return Object.values(info).some((v) => v !== undefined && v !== '') ? info : null;
}

export function isLowSignalPostText(title, text) {
  const combined = `${title || ''} ${text || ''}`
    .replace(/\[(?:图片\/视频帖|视频帖|图片帖|强|旺柴|捂脸|偷笑|微笑|呲牙|赞|玫瑰|鼓掌|加油|打卡)\]/g, '')
    .replace(/[\s\p{P}\p{S}\d]+/gu, '')
    .trim();
  if (!combined) return true;
  if (/^(打卡|签到|冒泡|路过|顶|来了|第一|沙发|每日打卡)$/.test(combined)) return true;
  return combined.length < 3;
}

function buildCookieJar(storageState) {
  const map = new Map();
  for (const c of storageState?.cookies || []) {
    if (/weixin\.qq\.com$/i.test(c.domain || '')) {
      map.set(c.name, c.value);
    }
  }
  return {
    header() {
      return [...map.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    },
    absorb(res) {
      const list = typeof res.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      for (const line of list) {
        const kv = String(line || '').split(';')[0];
        const eq = kv.indexOf('=');
        if (eq > 0) {
          map.set(kv.slice(0, eq).trim(), kv.slice(eq + 1).trim());
        }
      }
    },
  };
}

async function fetchJsonSafe(url, opts = {}, jar = null) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs || 15_000);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: opts.headers || {},
      body: opts.body,
      signal: controller.signal,
    });
    if (jar) jar.absorb(res);
    const json = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, json };
  } catch (err) {
    return { ok: false, status: 0, json: null, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 使用任意 1 个存活的微信 MP 会话初始化全局 `gamemp.weixin.qq.com` 网关（单次认证，全 15 游复用）。
 */
export async function initGamempGateway(masterSession) {
  const ua = masterSession?.userAgent || DEFAULT_MAC_CHROME_UA;
  if (!masterSession?.token || !masterSession?.storageState?.cookies?.length) {
    return { ok: false, expired: true, message: '尚未保存存活的微信 MP 登录态' };
  }
  const jar = buildCookieJar(masterSession.storageState);
  const pPath = encodeURIComponent(
    `/wxopen/frame?action=plugin_redirect&plugin_uin=1029&f=json&token=${masterSession.token}&lang=zh_CN`,
  );
  const r1 = await fetchJsonSafe(
    `https://mp.weixin.qq.com/wxamp/cgi/route?path=${pPath}&token=${masterSession.token}&lang=zh_CN`,
    { headers: { Cookie: jar.header(), Referer: 'https://mp.weixin.qq.com/', 'User-Agent': ua } },
    jar,
  );
  const thirdUrl = r1.json?.plugin_login_info?.third_url || '';
  if (!thirdUrl) {
    const expired = r1.json?.ret === 200003 || r1.json?.base_resp?.ret === 200003 || r1.status === 401;
    return {
      ok: false,
      expired,
      message: expired
        ? '微信 MP Cookie 已过期，请重新扫码续期'
        : `获取游戏圈插件票据失败 (ret=${r1.json?.ret ?? r1.status})`,
    };
  }
  const u = new URL(thirdUrl);
  const appid = u.searchParams.get('appid') || masterSession.appId || '';
  const openid = u.searchParams.get('openid') || '';
  const plugin_token = u.searchParams.get('plugin_token') || '';

  const rLogin = await fetchJsonSafe(
    'https://gamemp.weixin.qq.com/cgi-bin/gamewxagdatawap/mpadminlogin',
    {
      method: 'POST',
      headers: {
        Cookie: jar.header(),
        Referer: 'https://gamemp.weixin.qq.com/',
        Origin: 'https://gamemp.weixin.qq.com',
        'Content-Type': 'application/json',
        'User-Agent': ua,
      },
      body: JSON.stringify({ appid, openid, plugin_token }),
    },
    jar,
  );
  if (rLogin.json && rLogin.json.errcode && rLogin.json.errcode !== 0) {
    return {
      ok: false,
      expired: false,
      message: `gamemp 登录失败 (${rLogin.json.errcode}: ${rLogin.json.errmsg || ''})`,
    };
  }
  return {
    ok: true,
    jar,
    ua,
    masterGameKey: masterSession.gameKey || '',
  };
}

export function isGamempSessionInvalidError(errcode, errmsg = '') {
  const code = Number(errcode);
  return (
    code === 40042 ||
    code === -10184001 ||
    /invalid plugin session|无效token/i.test(String(errmsg || ''))
  );
}

/**
 * 复用已认证的 `gamemp` 网关，为任意一款工作室微信小游戏 AppID 拉取微信游戏圈全部最新主帖、评论与老玩家时长标签。
 */
export async function collectGameCircleForApp({
  gateway,
  appId,
  displayName = '',
  maxPages = 4,
  pageSize = 25,
  maxDetailPosts = 12,
}) {
  const items = [];
  if (!gateway?.ok || !appId) {
    return {
      items,
      channel: {
        source: 'wechat_game_circle',
        status: gateway?.expired ? 'cookie_expired' : 'error',
        fetched_count: 0,
        total_remote: 0,
        message: gateway?.message || '缺少有效 AppID 或 gamemp 网关',
      },
    };
  }

  const { jar, ua } = gateway;
  try {
    const rBind = await fetchJsonSafe(
      'https://gamemp.weixin.qq.com/cgi-bin/gameopenmpwap/binduseridentity?auth_type=4',
      {
        method: 'POST',
        headers: {
          Cookie: jar.header(),
          Referer: 'https://gamemp.weixin.qq.com/',
          Origin: 'https://gamemp.weixin.qq.com',
          'Content-Type': 'application/json',
          'User-Agent': ua,
        },
        body: JSON.stringify({ biz_type: 1, identity: { mini_game_identity: { appid: appId } }, scene: 1 }),
      },
      jar,
    );

    const gToken = rBind.json?.data?.token || '';
    if (!gToken) {
      const sessionInvalid = isGamempSessionInvalidError(rBind.json?.errcode, rBind.json?.errmsg);
      return {
        items,
        sessionInvalid,
        channel: {
          source: 'wechat_game_circle',
          status: 'error',
          fetched_count: 0,
          total_remote: 0,
          message: `换取 gamemp token 失败 (${rBind.json?.errcode}: ${rBind.json?.errmsg || 'unknown'})`,
        },
      };
    }

    // 识别官方账号 openid，避免把自家官方公告混入玩家痛点
    const officialOpenids = new Set();
    const acctData = encodeURIComponent(JSON.stringify({ need_manage_account: true, need_operate_account: true }));
    const rAcct = await fetchJsonSafe(
      `https://gamemp.weixin.qq.com/cgi-bin/gamewxagcirclemanageweb/getuseraccountinfo?token=${encodeURIComponent(gToken)}&auth_type=4&data=${acctData}`,
      { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
      jar,
    );
    for (const uInfo of rAcct.json?.view_user_info_list || []) {
      if (uInfo?.user_openid) officialOpenids.add(String(uInfo.user_openid));
    }

    const allPosts = [];
    let totalRemote = 0;
    let circleErr = null;
    const boundedPages = Math.max(1, Math.min(6, Number(maxPages || 4)));
    const boundedSize = Math.max(5, Math.min(30, Number(pageSize || 25)));

    for (let pageIdx = 0; pageIdx < boundedPages; pageIdx++) {
      const reqData = encodeURIComponent(
        JSON.stringify({
          req: { page: pageIdx, page_size: boundedSize, skip_check_author: true, order_by: 1, is_desc: true },
        }),
      );
      const rList = await fetchJsonSafe(
        `https://gamemp.weixin.qq.com/cgi-bin/gamecircleopenmpweb/gettopiclist?token=${encodeURIComponent(gToken)}&auth_type=4&data=${reqData}`,
        { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
        jar,
      );
      if (!rList.json || rList.json.errcode !== 0) {
        circleErr = rList.json || { errcode: rList.status, errmsg: rList.error || '请求失败' };
        break;
      }
      totalRemote = Number(rList.json?.rsp?.total || 0);
      const batch = rList.json?.rsp?.topic_list || [];
      allPosts.push(...batch);
      if (batch.length < boundedSize || allPosts.length >= totalRemote) break;
    }

    if (circleErr && allPosts.length === 0) {
      const errMsg = String(circleErr.errmsg || '');
      const sessionInvalid = isGamempSessionInvalidError(circleErr.errcode, errMsg);
      const needsBind = circleErr.errcode === 2024040001 || /绑定官方账号/.test(errMsg);
      const circleNotOpened = circleErr.errcode === -10000400 && officialOpenids.size === 0;
      return {
        items,
        sessionInvalid,
        channel: {
          source: 'wechat_game_circle',
          status: needsBind || circleNotOpened ? 'needs_bind' : 'error',
          fetched_count: 0,
          total_remote: 0,
          message: needsBind
            ? '游戏圈尚未绑定官方管理号：在微信公众平台「游戏能力地图 → 游戏圈 → 基础设置」绑定一次即可自动同步全部玩家帖'
            : circleNotOpened
              ? '游戏圈尚未开通或未绑定官方管理号 (-10000400)：在微信公众平台开通并绑定游戏圈后将自动同步'
              : `拉取游戏圈失败 (${circleErr.errcode}: ${errMsg})`,
        },
      };
    }

    let circleItemCount = 0;
    const validPosts = allPosts.filter((t) => Boolean(t && t.topic_id && !t.deleted));

    // 预分配每帖是否需要补查老玩家标签与评论，同游内并发 4 路加速 3~4x（复用已绑定的同一 gToken）
    let cardBudget = Math.max(0, Number(maxDetailPosts || 0));
    const prepared = validPosts.map((t) => {
      const topicId = String(t.topic_id);
      const creator = t.creater || {};
      const authorOpenid = String(creator.openid || '');
      const authorName = String(creator.nick_name || '').trim();
      const isOfficial = Boolean(
        (authorOpenid && officialOpenids.has(authorOpenid)) ||
          (displayName && authorName === displayName),
      );
      const title = String(t.title || '').trim();
      const cleanText = stripHtmlToText(t.content) || String(t.brief_content || '').trim();
      const mediaUrls = [
        ...(Array.isArray(t.preview_pic_list) ? t.preview_pic_list : []),
        ...(Array.isArray(t.cover_pic_list) ? t.cover_pic_list : []),
      ].filter(Boolean);
      const wantCard = !isOfficial && Boolean(t.content_id) && cardBudget > 0 && !isLowSignalPostText(title, cleanText);
      if (wantCard) cardBudget -= 1;
      const wantReplies = Number(t.reply_count || 0) > 0;
      return { t, topicId, creator, authorOpenid, authorName, isOfficial, title, cleanText, mediaUrls, wantCard, wantReplies, authorTags: [], replies: [] };
    });

    const detailTasks = prepared.filter((p) => p.wantCard || p.wantReplies);
    if (detailTasks.length > 0) {
      let idx = 0;
      const workerCount = Math.min(4, detailTasks.length);
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          while (idx < detailTasks.length) {
            const p = detailTasks[idx++];
            if (p.wantCard) {
              const rCard = await fetchJsonSafe(
                `https://gamemp.weixin.qq.com/cgi-bin/gamecircleopenmpweb/getcontentcarddetail?need_comment=false&content_id=${encodeURIComponent(p.t.content_id)}&preview_key=&token=${encodeURIComponent(gToken)}&auth_type=4`,
                { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
                jar,
              );
              const tagList = rCard.json?.data?.content_card?.base_info?.author?.tag_list || [];
              p.authorTags = tagList.map((x) => String(x?.tag_name || '').trim()).filter(Boolean);
            }
            if (p.wantReplies) {
              const detData = encodeURIComponent(
                JSON.stringify({ topic_id: Number(p.t.topic_id), page_type: 1, cur_page: 0, limit: 30, need_topic: false }),
              );
              const rDet = await fetchJsonSafe(
                `https://gamemp.weixin.qq.com/cgi-bin/gamecircleopenmpweb/topicsearchgetdetail?token=${encodeURIComponent(gToken)}&auth_type=4&data=${detData}`,
                { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
                jar,
              );
              p.replies = [
                ...(Array.isArray(rDet.json?.data?.reply_list) ? rDet.json.data.reply_list : []),
                ...(Array.isArray(rDet.json?.data?.child_reply_list) ? rDet.json.data.child_reply_list : []),
              ];
            }
          }
        }),
      );
    }

    for (const p of prepared) {
      const { t, topicId, creator, authorOpenid, authorName, isOfficial, title, cleanText, mediaUrls, authorTags, replies } = p;
      items.push({
        source: 'wechat_game_circle',
        item_type: 'post',
        external_id: `gc_post_${topicId}`,
        parent_external_id: '',
        title,
        content: cleanText || (mediaUrls.length ? '[图片/视频帖]' : '[打卡/动态帖]'),
        author_name: authorName,
        author_openid: authorOpenid,
        author_avatar: String(creator.head_img_url || ''),
        author_tags: authorTags,
        is_official: isOfficial,
        media_urls: mediaUrls,
        device_info: null,
        view_count: Number(t.view_count || 0),
        like_count: Number(t.love_count || 0),
        reply_count: Number(t.reply_count || 0),
        published_at: Number(t.publish_time || t.create_time || 0) * 1000,
      });
      circleItemCount += 1;

      for (const rep of replies) {
        const rid = String(rep?.reply_id || rep?.local_reply_id || '').trim();
        const repText = stripHtmlToText(rep?.content || '');
        if (!rid || !repText) continue;
        const rc = rep.creator || {};
        const rcOpenid = String(rc.openid || '');
        items.push({
          source: 'wechat_game_circle',
          item_type: 'comment',
          external_id: `gc_reply_${topicId}_${rid}`,
          parent_external_id: `gc_post_${topicId}`,
          title: title || cleanText.slice(0, 40) || `回复帖子 #${topicId}`,
          content: repText,
          author_name: String(rc.nick_name || '').trim(),
          author_openid: rcOpenid,
          author_avatar: String(rc.head_img_url || ''),
          author_tags: [],
          is_official: Boolean(rcOpenid && officialOpenids.has(rcOpenid)),
          media_urls: Array.isArray(rep.pic_url_list) ? rep.pic_url_list.filter(Boolean) : [],
          device_info: null,
          view_count: 0,
          like_count: Number(rep.love_count || 0),
          reply_count: 0,
          published_at: Number(rep.create_time || t.publish_time || 0) * 1000,
        });
        circleItemCount += 1;
      }
    }

    return {
      items,
      channel: {
        source: 'wechat_game_circle',
        status: 'ok',
        fetched_count: circleItemCount,
        total_remote: totalRemote,
        message: `已同步 ${allPosts.length} 篇主帖及评论（圈内累计 ${totalRemote} 帖）`,
      },
    };
  } catch (err) {
    return {
      items,
      channel: {
        source: 'wechat_game_circle',
        status: 'error',
        fetched_count: 0,
        total_remote: 0,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/**
 * 为已保存独立 MP Cookie 的小游戏拉取微信官方「用户反馈」（黑屏/闪退/异常工单 + 精确机型/CPU/系统/内存）。
 */
export async function collectMpUserFeedbackForSession(saved, opts = {}) {
  const items = [];
  const ua = saved?.userAgent || DEFAULT_MAC_CHROME_UA;
  if (!saved?.token || !saved?.storageState?.cookies?.length || saved?.alive === false) {
    return {
      items,
      channel: {
        source: 'wechat_mp_feedback',
        status: 'cookie_expired',
        fetched_count: 0,
        total_remote: 0,
        message: 'MP 登录态待扫码接入/续期（接入后自动拉取黑屏闪退工单与机型参数）',
      },
    };
  }

  const jar = buildCookieJar(saved.storageState);
  const maxPages = Math.max(1, Math.min(3, Number(opts.maxPages || 2)));
  let totalRemote = 0;

  try {
    for (let page = 1; page <= maxPages; page++) {
      const fbPath = encodeURIComponent(
        `/wxopen/reportwxadevlog?action=get_list&f=json&types=1_2_3_4_5_6_7_8&page=${page}&num=30&del_flag=0&ignore_tran=1&token=${saved.token}&lang=zh_CN`,
      );
      const rFb = await fetchJsonSafe(
        `https://mp.weixin.qq.com/wxamp/cgi/route?path=${fbPath}&token=${saved.token}&lang=zh_CN`,
        {
          headers: {
            Cookie: jar.header(),
            Referer: `https://mp.weixin.qq.com/wxamp/manage/feedback?token=${saved.token}&lang=zh_CN`,
            'User-Agent': ua,
          },
        },
        jar,
      );
      if (!rFb.json || rFb.json.ret !== 0) {
        const expired = rFb.json?.ret === 200003 || rFb.status === 401;
        if (page === 1) {
          return {
            items,
            channel: {
              source: 'wechat_mp_feedback',
              status: expired ? 'cookie_expired' : 'error',
              fetched_count: 0,
              total_remote: 0,
              message: expired ? '微信 MP Cookie 已过期，请扫码续期' : `拉取用户反馈失败 (ret=${rFb.json?.ret ?? rFb.status})`,
            },
          };
        }
        break;
      }

      let parsed = { record_list: [], total_num: 0 };
      try {
        parsed = JSON.parse(rFb.json.data || '{}');
      } catch {}
      const list = Array.isArray(parsed.record_list) ? parsed.record_list : [];
      totalRemote = Number(parsed.total_num || totalRemote || list.length);

      for (const rec of list) {
        const d = rec?.detail || {};
        const recId = String(rec?.record_id || '').trim();
        if (!recId) continue;
        const dev = parseMpFeedbackDevice(d.ext_json);
        const mediaUrls = Array.isArray(d.pic_list)
          ? d.pic_list.filter((u) => typeof u === 'string' && /^https?:\/\//.test(u))
          : [];
        items.push({
          source: 'wechat_mp_feedback',
          item_type: 'bug_ticket',
          external_id: `mp_fb_${recId}`,
          parent_external_id: '',
          title: String(d.title || '微信用户异常反馈').trim(),
          content: String(d.content || '').trim() || String(d.title || '微信用户反馈'),
          author_name: String(d.nickname || '微信玩家').trim(),
          author_openid: String(d.openid || ''),
          author_avatar: String(d.head_url || ''),
          author_tags: dev?.brand && dev?.model ? [`${dev.brand} ${dev.model}`] : [],
          is_official: false,
          media_urls: mediaUrls,
          device_info: dev,
          view_count: 0,
          like_count: 0,
          reply_count: 0,
          published_at: Number(rec.create_time || 0) * 1000,
        });
      }
      if (list.length < 30 || items.length >= totalRemote) break;
    }

    return {
      items,
      channel: {
        source: 'wechat_mp_feedback',
        status: 'ok',
        fetched_count: items.length,
        total_remote: totalRemote,
        message: items.length > 0 ? `已同步 ${items.length} 条微信用户反馈工单` : '暂无新的用户异常反馈',
      },
    };
  } catch (err) {
    return {
      items,
      channel: {
        source: 'wechat_mp_feedback',
        status: 'error',
        fetched_count: 0,
        total_remote: 0,
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

/**
 * 从 Mac 本机拉取 TapTap 公网玩家评价（绕开云服务器机房 IP 被 TapTap CDN 拦截的问题，零登录）。
 */
export async function collectTapTapReviewsForApp(appId, maxItems = 30) {
  const xua =
    'V%3D1%26PN%3DTapTap%26VN_CODE%3D20801%26LOC%3DCN%26LANG%3Dzh_CN%26CH%3Ddefault%26UID%3D0';
  const pageLimit = 10;
  const maxPages = Math.max(1, Math.min(5, Math.ceil(maxItems / pageLimit)));
  const items = [];
  let total = 0;

  for (let page = 0; page < maxPages; page++) {
    const from = page * pageLimit;
    const url = `https://www.taptap.cn/webapiv2/review/v2/list-by-app?app_id=${appId}&from=${from}&limit=${pageLimit}&sort=new&X-UA=${xua}`;
    const res = await fetchJsonSafe(url, {
      headers: {
        'User-Agent': DEFAULT_MAC_CHROME_UA,
        Referer: `https://www.taptap.cn/app/${appId}/review`,
      },
      timeoutMs: 12_000,
    });
    if (!res.ok || !res.json || res.json.success === false) {
      if (page === 0) {
        return {
          items: [],
          channel: {
            source: 'taptap_review',
            status: 'error',
            fetched_count: 0,
            total_remote: 0,
            message: `TapTap(#${appId}) 拉取失败 (status=${res.status})`,
          },
        };
      }
      break;
    }
    const list = Array.isArray(res.json?.data?.list) ? res.json.data.list : [];
    total = Number(res.json?.data?.total ?? total ?? list.length);
    for (const row of list) {
      const m = row?.moment;
      if (!m) continue;
      const rev = m.review;
      const revId = String(rev?.id || m.id_str || '').trim();
      if (!revId) continue;
      const rawText = stripHtmlToText(rev?.contents?.raw_text || rev?.contents?.text || '');
      const score = Number(rev?.score || 0);
      if (!rawText && !score) continue;
      const tags = [];
      if (score > 0) tags.push(`TapTap ${score}★`);
      if (rev?.stage_label) tags.push(String(rev.stage_label));
      const playMins = Number(m.stat?.mentioned_app_play_time || 0);
      if (playMins >= 60) tags.push(`已玩${(playMins / 60).toFixed(1)}小时`);
      else if (playMins > 0) tags.push(`已玩${playMins}分钟`);
      const dev = String(m.device || '').trim();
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
        device_info: dev ? { model: dev, platform: 'TapTap' } : null,
        view_count: Number(m.stat?.pv_total || 0),
        like_count: Number(m.stat?.supports || 0),
        reply_count: 0,
        published_at: Number(m.publish_time || m.created_time || 0) * 1000,
      });
    }
    if (list.length < pageLimit || items.length >= total) break;
  }

  return {
    items,
    channel: {
      source: 'taptap_review',
      status: 'ok',
      fetched_count: items.length,
      total_remote: total,
      message: items.length > 0 ? `TapTap(#${appId}) 已同步 ${items.length} 条玩家评价` : `TapTap(#${appId}) 暂无玩家评价`,
    },
  };
}

/**
 * 汇总本轮执行器舆情同步的真实结果，严禁把全量失败或登录态过期伪装成成功。
 */
export function summarizeFeedbackSyncOutcome(summary) {
  const s = summary || {};
  const results = Array.isArray(s.results) ? s.results : [];
  let circleOk = 0;
  let circleNeedsBind = 0;
  let circleFailed = 0;
  let tapOk = 0;
  let tapFailed = 0;
  const failureSamples = [];

  for (const r of results) {
    for (const ch of r?.channels || []) {
      if (ch.source === 'wechat_game_circle') {
        if (ch.status === 'ok') circleOk += 1;
        else if (ch.status === 'needs_bind') circleNeedsBind += 1;
        else {
          circleFailed += 1;
          if (failureSamples.length < 2) {
            failureSamples.push(`${r.name || r.gameKey}：${ch.message || ch.status}`);
          }
        }
      } else if (ch.source === 'taptap_review') {
        if (ch.status === 'ok') tapOk += 1;
        else {
          tapFailed += 1;
          if (failureSamples.length < 2) {
            failureSamples.push(`${r.name || r.gameKey} TapTap：${ch.message || ch.status}`);
          }
        }
      }
    }
  }

  if (s.gatewayError) {
    return {
      status: 'failed',
      partial: false,
      step_text: `❌ 微信游戏圈未更新：${s.gatewayError}`,
      error_message: `微信游戏圈未更新到最新：${s.gatewayError}`,
    };
  }

  if (results.length === 0) {
    return {
      status: 'failed',
      partial: false,
      step_text: '❌ 本轮未扫描到可同步游戏，数据未更新',
      error_message: '本轮未扫描到可同步游戏，当前舆情未更新到最新，请检查微信 MP 登录态或游戏配置',
    };
  }

  if (circleOk === 0 && circleFailed > 0) {
    const sample = failureSamples.join('；');
    return {
      status: 'failed',
      partial: false,
      step_text: `❌ 微信游戏圈全部拉取失败（${circleFailed} 款），当前未更新到最新`,
      error_message: `微信游戏圈全部拉取失败（${circleFailed} 款未更新）：${sample || '请检查微信 MP 登录态或网络'}`,
    };
  }

  const totalErrors = circleFailed + tapFailed;
  if (totalErrors > 0) {
    const sample = failureSamples.join('；');
    return {
      status: 'succeeded',
      partial: true,
      step_text: `⚠️ 部分更新：游戏圈成功 ${circleOk} 款、失败 ${circleFailed} 款（新增 ${s.totalInserted || 0} 条）。异常：${sample}`,
      error_message: '',
    };
  }

  const bindNote = circleNeedsBind > 0 ? `（另有 ${circleNeedsBind} 款待开通/绑游戏圈）` : '';
  return {
    status: 'succeeded',
    partial: false,
    step_text: `✅ 玩家舆情已同步至最新：扫描 ${s.gamesScanned || results.length} 款，游戏圈成功 ${circleOk} 款，拉取 ${s.totalFetched || 0} 条（新增 ${s.totalInserted || 0} 条）${bindNote}`,
    error_message: '',
  };
}

/**
 * 向下兼容的单游采集入口（单游游戏圈 + 官方用户反馈）
 */
export async function collectWechatFeedbackForSession(saved, opts = {}) {
  const gateway = await initGamempGateway(saved);
  const gc = await collectGameCircleForApp({
    gateway,
    appId: opts.appId || saved?.appId || '',
    displayName: saved?.displayName || '',
    maxPages: opts.maxPages || 4,
    pageSize: opts.pageSize || 25,
    maxDetailPosts: opts.maxDetailPosts ?? 12,
  });
  const mp = await collectMpUserFeedbackForSession(saved, { maxPages: 2 });
  return {
    ok: gateway.ok || mp.channel.status === 'ok',
    items: [...gc.items, ...mp.items],
    channels: [gc.channel, mp.channel],
  };
}
