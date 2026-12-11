/**
 * 微信游戏圈（帖子 + 评论 + 老玩家游玩时长标签）与微信官方「用户反馈」（含机型/系统/CPU）
 * 纯 HTTP 采集模块：直接复用 wx-mp-sessions/<gameKey>.json 持久化 Cookie，零浏览器冷启、单游 ~2-4 秒。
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
 * 为单款已登录 MP 会话的小游戏采集：
 *   1) 微信游戏圈全部最新帖子 + 评论/子回复 + 玩家游玩时长标签
 *   2) 微信公众平台官方「用户反馈」工单（含设备机型/CPU/系统/内存）
 */
export async function collectWechatFeedbackForSession(saved, opts = {}) {
  const maxPages = Math.max(1, Math.min(5, Number(opts.maxPages || 3)));
  const pageSize = Math.max(5, Math.min(30, Number(opts.pageSize || 20)));
  const maxDetailPosts = Math.max(0, Math.min(20, Number(opts.maxDetailPosts ?? 12)));
  const ua = saved?.userAgent || DEFAULT_MAC_CHROME_UA;

  if (!saved?.token || !saved?.storageState?.cookies?.length) {
    return {
      ok: false,
      items: [],
      channels: [
        { source: 'wechat_game_circle', status: 'cookie_expired', fetched_count: 0, total_remote: 0, message: '尚未保存微信 MP 登录态' },
        { source: 'wechat_mp_feedback', status: 'cookie_expired', fetched_count: 0, total_remote: 0, message: '尚未保存微信 MP 登录态' },
      ],
    };
  }

  const jar = buildCookieJar(saved.storageState);
  const items = [];
  const channels = [];

  // =========================================================================
  // 渠道 1：微信游戏圈（plugin_uin=1029 -> gamemp.weixin.qq.com 纯 HTTP）
  // =========================================================================
  try {
    const pPath = encodeURIComponent(
      `/wxopen/frame?action=plugin_redirect&plugin_uin=1029&f=json&token=${saved.token}&lang=zh_CN`,
    );
    const r1 = await fetchJsonSafe(
      `https://mp.weixin.qq.com/wxamp/cgi/route?path=${pPath}&token=${saved.token}&lang=zh_CN`,
      { headers: { Cookie: jar.header(), Referer: 'https://mp.weixin.qq.com/', 'User-Agent': ua } },
      jar,
    );
    const thirdUrl = r1.json?.plugin_login_info?.third_url || '';
    if (!thirdUrl) {
      const expired = r1.json?.ret === 200003 || r1.json?.base_resp?.ret === 200003 || r1.status === 401;
      channels.push({
        source: 'wechat_game_circle',
        status: expired ? 'cookie_expired' : 'error',
        fetched_count: 0,
        total_remote: 0,
        message: expired ? '微信 MP Cookie 已过期，请重新扫码续期' : `获取游戏圈插件票据失败 (ret=${r1.json?.ret ?? r1.status})`,
      });
    } else {
      const u = new URL(thirdUrl);
      const appid = u.searchParams.get('appid') || opts.appId || '';
      const openid = u.searchParams.get('openid') || '';
      const plugin_token = u.searchParams.get('plugin_token') || '';

      await fetchJsonSafe(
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
          body: JSON.stringify({ biz_type: 1, identity: { mini_game_identity: { appid } }, scene: 1 }),
        },
        jar,
      );

      const gToken = rBind.json?.data?.token || '';
      if (!gToken) {
        channels.push({
          source: 'wechat_game_circle',
          status: 'error',
          fetched_count: 0,
          total_remote: 0,
          message: `换取 gamemp token 失败 (${rBind.json?.errcode}: ${rBind.json?.errmsg || 'unknown'})`,
        });
      } else {
        // 获取官方账号 openid 列表，精准识别自家官方公告贴，避免污染玩家痛点统计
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

        for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
          const reqData = encodeURIComponent(
            JSON.stringify({
              req: { page: pageIdx, page_size: pageSize, skip_check_author: true, order_by: 1, is_desc: true },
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
          if (batch.length < pageSize || allPosts.length >= totalRemote) break;
        }

        if (circleErr && allPosts.length === 0) {
          const needsBind = circleErr.errcode === 2024040001 || /绑定官方账号/.test(String(circleErr.errmsg || ''));
          channels.push({
            source: 'wechat_game_circle',
            status: needsBind ? 'needs_bind' : 'error',
            fetched_count: 0,
            total_remote: 0,
            message: needsBind
              ? '该游戏圈尚未绑定官方管理账号：前往微信公众平台「游戏能力地图 → 游戏圈 → 基础设置」绑定一次后即可自动同步全部玩家帖'
              : `拉取游戏圈失败 (${circleErr.errcode}: ${circleErr.errmsg || ''})`,
          });
        } else {
          let circleItemCount = 0;
          let cardEnriched = 0;

          for (const t of allPosts) {
            if (!t || !t.topic_id || t.deleted) continue;
            const topicId = String(t.topic_id);
            const creator = t.creater || {};
            const authorOpenid = String(creator.openid || '');
            const authorName = String(creator.nick_name || '').trim();
            const isOfficial = Boolean(
              (authorOpenid && officialOpenids.has(authorOpenid)) ||
                (saved.displayName && authorName === saved.displayName),
            );
            const cleanText = stripHtmlToText(t.content) || String(t.brief_content || '').trim();
            const mediaUrls = [
              ...(Array.isArray(t.preview_pic_list) ? t.preview_pic_list : []),
              ...(Array.isArray(t.cover_pic_list) ? t.cover_pic_list : []),
            ].filter(Boolean);

            let authorTags = [];
            if (!isOfficial && t.content_id && cardEnriched < maxDetailPosts) {
              cardEnriched += 1;
              const rCard = await fetchJsonSafe(
                `https://gamemp.weixin.qq.com/cgi-bin/gamecircleopenmpweb/getcontentcarddetail?need_comment=false&content_id=${encodeURIComponent(t.content_id)}&preview_key=&token=${encodeURIComponent(gToken)}&auth_type=4`,
                { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
                jar,
              );
              const tagList = rCard.json?.data?.content_card?.base_info?.author?.tag_list || [];
              authorTags = tagList.map((x) => String(x?.tag_name || '').trim()).filter(Boolean);
            }

            items.push({
              source: 'wechat_game_circle',
              item_type: 'post',
              external_id: `gc_post_${topicId}`,
              parent_external_id: '',
              title: String(t.title || '').trim(),
              content: cleanText || (mediaUrls.length ? '[图片/视频帖]' : ''),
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

            // 拉取带评论帖子的全部一级/二级回复
            if (Number(t.reply_count || 0) > 0) {
              const detData = encodeURIComponent(
                JSON.stringify({ topic_id: Number(t.topic_id), page_type: 1, cur_page: 0, limit: 30, need_topic: false }),
              );
              const rDet = await fetchJsonSafe(
                `https://gamemp.weixin.qq.com/cgi-bin/gamecircleopenmpweb/topicsearchgetdetail?token=${encodeURIComponent(gToken)}&auth_type=4&data=${detData}`,
                { headers: { Cookie: jar.header(), Referer: 'https://gamemp.weixin.qq.com/', 'User-Agent': ua } },
                jar,
              );
              const replies = [
                ...(Array.isArray(rDet.json?.data?.reply_list) ? rDet.json.data.reply_list : []),
                ...(Array.isArray(rDet.json?.data?.child_reply_list) ? rDet.json.data.child_reply_list : []),
              ];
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
                  title: String(t.title || cleanText.slice(0, 40) || `回复帖子 #${topicId}`),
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
          }

          channels.push({
            source: 'wechat_game_circle',
            status: 'ok',
            fetched_count: circleItemCount,
            total_remote: totalRemote,
            message: `已同步 ${allPosts.length} 篇主帖及评论（圈内累计 ${totalRemote} 帖）`,
          });
        }
      }
    }
  } catch (err) {
    channels.push({
      source: 'wechat_game_circle',
      status: 'error',
      fetched_count: 0,
      total_remote: 0,
      message: err instanceof Error ? err.message : String(err),
    });
  }

  // =========================================================================
  // 渠道 2：微信公众平台官方「用户反馈」（黑屏/闪退/异常工单 + 精确机型参数）
  // =========================================================================
  try {
    const fbPath = encodeURIComponent(
      `/wxopen/reportwxadevlog?action=get_list&f=json&types=1_2_3_4_5_6_7_8&page=1&num=30&del_flag=0&ignore_tran=1&token=${saved.token}&lang=zh_CN`,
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
      channels.push({
        source: 'wechat_mp_feedback',
        status: expired ? 'cookie_expired' : 'error',
        fetched_count: 0,
        total_remote: 0,
        message: expired ? '微信 MP Cookie 已过期' : `拉取用户反馈失败 (ret=${rFb.json?.ret ?? rFb.status})`,
      });
    } else {
      let parsed = { record_list: [], total_num: 0 };
      try {
        parsed = JSON.parse(rFb.json.data || '{}');
      } catch {}
      const list = Array.isArray(parsed.record_list) ? parsed.record_list : [];
      for (const rec of list) {
        const d = rec?.detail || {};
        const recId = String(rec?.record_id || '').trim();
        if (!recId) continue;
        const dev = parseMpFeedbackDevice(d.ext_json);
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
          media_urls: [],
          device_info: dev,
          view_count: 0,
          like_count: 0,
          reply_count: 0,
          published_at: Number(rec.create_time || 0) * 1000,
        });
      }
      channels.push({
        source: 'wechat_mp_feedback',
        status: 'ok',
        fetched_count: list.length,
        total_remote: Number(parsed.total_num || list.length),
        message: list.length > 0 ? `已同步 ${list.length} 条微信用户反馈工单` : '暂无新的用户异常反馈',
      });
    }
  } catch (err) {
    channels.push({
      source: 'wechat_mp_feedback',
      status: 'error',
      fetched_count: 0,
      total_remote: 0,
      message: err instanceof Error ? err.message : String(err),
    });
  }

  return { ok: true, items, channels };
}
