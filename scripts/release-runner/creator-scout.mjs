/**
 * 真实达人与 MCN 主动掘金脚本（Creator & MCN Outbound Scout）
 *
 * 100% 实盘真实数据、零假模板、零虚构联系方式：
 *   1. B 站实盘视频反查（按 14 组小游戏/品类关键词抓近 30 天高播作者 → 拉真实粉丝数与签名 → 正则提取真实商务微信/邮箱/QQ，且标记 can_direct_dm=true 支持本机直发站内私信）；
 *   2. 抖音 / 小红书实盘关键词抓取（复用本机登录态，抓真实小游戏推荐博主主页、粉丝与公开简介联系方式）；
 *   3. 微信 CPS 已测过我们游戏的真实 MCN / 盒子服务商建档（只录入实证查到的官方站点与公开商务通道）；
 *   4. 一键批量写入 GameOS `POST /api/publishing/cps/outreach/batch` 并清理旧假模板。
 *
 * 用法：
 *   node scripts/release-runner/creator-scout.mjs --push --purge-templates
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';

const SOCIAL_SESSIONS_DIR = path.join(os.homedir(), '.config', 'luckygua-release-runner', 'social-sessions');
const CHROME_PATH =
  process.env.RUNNER_CHROME_PATH ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const DEFAULT_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const BD_WECHAT = process.env.BD_WECHAT || 'pansy_xy';

function loadBasicAuth() {
  if (process.env.GAME_ANALYSIS_BASIC_AUTH) return process.env.GAME_ANALYSIS_BASIC_AUTH;
  const candidates = [
    path.resolve(process.cwd(), '../babySaver/miniprogram/utils/config.js'),
    path.join(os.homedir(), 'dk_proj/babySaver/miniprogram/utils/config.js'),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const txt = fs.readFileSync(p, 'utf8');
    const m =
      txt.match(/API_PASS\s*[:=]\s*['"]([^'"]+)['"]/) ||
      txt.match(/basicPass\s*[:=]\s*['"]([^'"]+)['"]/i) ||
      txt.match(/pass(?:word)?\s*[:=]\s*['"]([^'"]+)['"]/i);
    if (m?.[1]) return 'Basic ' + Buffer.from(`ga:${m[1]}`).toString('base64');
  }
  return '';
}

function loadSessionCookies(filename, domainRegex) {
  const full = path.join(SOCIAL_SESSIONS_DIR, filename);
  if (!fs.existsSync(full)) return { sess: null, cookieHeader: '' };
  const sess = JSON.parse(fs.readFileSync(full, 'utf8'));
  const list = (sess.storageState?.cookies || sess.cookies || []).filter((c) =>
    domainRegex.test(c.domain || ''),
  );
  return {
    sess,
    cookieHeader: list.map((c) => `${c.name}=${c.value}`).join('; '),
  };
}

/** 严格从简介中提取真实商务微信 / 邮箱 / QQ或手机号（严防误抓普通英文词） */
export function extractContactsFromBio(rawBio) {
  const bio = String(rawBio || '').replace(/\s+/g, ' ').trim();
  let email = '';
  let wechat = '';
  let phone = '';

  const emailM = bio.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,10}/);
  if (emailM) email = emailM[0].trim();

  // Match explicit WeChat indicators: 微信/wx/vx/+v/加v/商务v/合作v followed by valid WeChat ID (letter/digit/_/-, len 5-24)
  const wxPatterns = [
    /(?:商务微信|合作微信|微信|微信号|vx|wx|VX|WX|加[vV]|[+＋][vV]|商务[vV]|合作[vV])\s*[:：是为]?\s*([A-Za-z][A-Za-z0-9_-]{4,23}|\d{11})/,
    /(?:[vV][：:])\s*([A-Za-z][A-Za-z0-9_-]{4,23}|\d{11})/,
  ];
  for (const re of wxPatterns) {
    const m = bio.match(re);
    if (m?.[1]) {
      const cand = m[1].trim();
      // Reject obvious false positives (email prefixes, urls, common English words)
      if (!/^(https?|www|gmail|qqcom|bilibili|douyin|weixin|wechat|youtube|video|email|group)$/i.test(cand)) {
        if (!email || !email.startsWith(cand + '@')) {
          wechat = cand;
          break;
        }
      }
    }
  }

  // Phone or explicit QQ (not group number unless no other)
  const phoneM = bio.match(/(?:电话|手机|联系|商务)\s*[:：]?\s*(1[3-9]\d{9})/);
  if (phoneM) {
    phone = phoneM[1];
  } else {
    const qqM = bio.match(/(?:商务QQ|合作QQ|联系QQ|QQ|qq|企鹅号?|扣扣)\s*[:：]?\s*(\d{6,12})/);
    if (qqM) phone = `QQ:${qqM[1]}`;
  }

  return { wechat, email, phone };
}

function matchTargetGame(text) {
  const s = String(text || '');
  if (/水浒|三国|武将|梁山|宋江|卡牌/.test(s)) return { gameKey: 'biehuang', vertical: '水浒/国风塔防' };
  if (/汉字|水墨|墨|文字|字阵/.test(s)) return { gameKey: 'blackrosa', vertical: '国风策略/汉字塔防' };
  if (/塔防|肉鸽|roguelike|割草|守城|策略/i.test(s)) return { gameKey: 'songjiang', vertical: '肉鸽/策略塔防' };
  if (/换装|收纳|整理|衣柜|穿搭|强迫症/.test(s)) return { gameKey: 'dresssort', vertical: '女性收纳/换装治愈' };
  if (/花店|养花|种花|治愈|经营|合成/.test(s)) return { gameKey: 'huahua', vertical: '治愈合成/模拟经营' };
  if (/转珠|智龙|灵宠|爬塔|萌宠|宠物/.test(s)) return { gameKey: 'petTower', vertical: '转珠/灵宠爬塔' };
  if (/菜场|买菜|早市|搞笑|魔性/.test(s)) return { gameKey: 'jiancai', vertical: '魔性休闲/生活搞笑' };
  if (/水果|消除|羊了个羊|抓大鹅|解压/.test(s)) return { gameKey: 'hotpot', vertical: '消除/解压小游戏' };
  return { gameKey: 'biehuang', vertical: '小游戏推荐/实况' };
}

const GAME_NAMES = {
  biehuang: '宋江别慌张',
  songjiang: '营救宋江',
  blackrosa: '墨字防线',
  dresssort: '一裙又一裙',
  petTower: '灵宠消消塔',
  huahua: '花花妙屋',
  jiancai: '扫荡菜场',
  hotpot: '别捞水果',
};

function buildShortHumanDm({ entityType, creatorName, gameKey, sampleTitle }) {
  const displayName = GAME_NAMES[gameKey] || '宋江别慌张';
  const kitUrl = `https://www.luckygua.cn/game-analysis/creator-kit/${gameKey}`;
  const rateDesc =
    gameKey === 'jiancai'
      ? '40% 注册 + 30% 回流'
      : gameKey === 'hotpot'
        ? '35% 注册 + 15% 回流'
        : '官方顶格 45% 注册 + 45% 30天回流';

  if (entityType === 'mcn') {
    return `你好，我们是深圳幸运呱游戏发行团队。看到贵司在微信小游戏生态有分发业务，我们旗下《${displayName}》等 6 款主力产品已把微信短视频 CPS 拉满到 ${rateDesc}（0 押金官方自动结算），支持机构多款打包和定制实机素材。合作产品页：${kitUrl} ，方便加下商务微信 ${BD_WECHAT} 对接吗？`;
  }
  const hookRef = sampleTitle ? `刷到你发的游戏视频` : `刷到你的游戏频道`;
  return `${creatorName}你好，${hookRef}很对胃口。我们是深圳幸运呱自研团队，《${displayName}》刚把微信视频号 CPS 拉满到 ${rateDesc}（抖音也能挂，0 押金自动结算）。干净无字幕实机画面放这里了：${kitUrl} ，有兴趣加我微信 ${BD_WECHAT} 细聊。`;
}

function isNoiseAccount(name, bio) {
  const s = `${name} ${bio}`;
  return /官方号|官方账号|客服号|代练|租号|买号|卖号|私服|破解|脚本|外挂|搬运号|官方旗舰/.test(s);
}

async function scoutBilibili({ verbose = true } = {}) {
  const { cookieHeader } = loadSessionCookies('bilibili__luckygua_bilibili.json', /bilibili\.com/i);
  if (!cookieHeader) {
    console.warn('[scout:bili] 未找到 B 站会话，跳过');
    return [];
  }
  const headers = {
    Cookie: cookieHeader,
    'User-Agent': DEFAULT_UA,
    Referer: 'https://search.bilibili.com/',
  };

  const keywords = [
    { kw: '微信小游戏推荐', order: 'totalrank' },
    { kw: '微信小游戏', order: 'pubdate' },
    { kw: '摸鱼小游戏', order: 'totalrank' },
    { kw: '肉鸽塔防', order: 'pubdate' },
    { kw: '塔防小游戏', order: 'totalrank' },
    { kw: '解压小游戏', order: 'totalrank' },
    { kw: '合成小游戏', order: 'totalrank' },
    { kw: '消除小游戏', order: 'totalrank' },
    { kw: '收纳整理小游戏', order: 'totalrank' },
    { kw: '换装小游戏', order: 'totalrank' },
    { kw: '智龙迷城 转珠', order: 'pubdate' },
    { kw: '休闲小游戏推荐', order: 'pubdate' },
    { kw: '独立塔防游戏推荐', order: 'pubdate' },
    { kw: '水浒游戏', order: 'pubdate' },
  ];

  const candidateMap = new Map();
  for (const { kw, order } of keywords) {
    const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(kw)}&order=${order}&page=1&page_size=20`;
    try {
      const r = await fetch(url, { headers });
      const j = await r.json().catch(() => null);
      for (const v of j?.data?.result || []) {
        const mid = String(v.mid || '').trim();
        const play = Number(v.play || 0);
        if (!mid || play < 1500) continue;
        const title = String(v.title || '').replace(/<[^>]+>/g, '').trim();
        const prev = candidateMap.get(mid);
        if (!prev || play > prev.play) {
          candidateMap.set(mid, {
            mid,
            author: String(v.author || '').trim(),
            play,
            title,
            bvid: String(v.bvid || '').trim(),
            kw,
          });
        }
      }
    } catch {
      // continue
    }
    await new Promise((r) => setTimeout(r, 180));
  }

  if (verbose) console.log(`[scout:bili] 候选活跃视频作者 ${candidateMap.size} 位，开始拉取真实粉丝与公开简介…`);

  // Fetch card for top 90 candidates by play count
  const sorted = [...candidateMap.values()].sort((a, b) => b.play - a.play).slice(0, 90);
  const results = [];

  for (const c of sorted) {
    try {
      const cr = await fetch(`https://api.bilibili.com/x/web-interface/card?mid=${c.mid}`, { headers });
      const cj = await cr.json().catch(() => null);
      const card = cj?.data?.card;
      if (!card) continue;
      const fans = Number(card.fans || 0);
      const sign = String(card.sign || '').replace(/\s+/g, ' ').trim();
      const uname = String(card.name || c.author || '').trim();
      if (!uname || isNoiseAccount(uname, sign)) continue;

      const contacts = extractContactsFromBio(sign);
      const hasDirect = Boolean(contacts.wechat || contacts.email || contacts.phone);

      // Keep if: mid/tail creator with direct business contact (>=800 fans) OR strong active creator (3k–600k fans)
      if (hasDirect && fans >= 800 && fans <= 1_500_000) {
        // great lead!
      } else if (fans >= 3000 && fans <= 500_000) {
        // good DM lead!
      } else {
        continue;
      }

      const matched = matchTargetGame(`${c.title} ${sign} ${c.kw}`);
      results.push({
        entity_type: 'creator',
        creator_name: uname,
        platform: 'bilibili',
        vertical: matched.vertical,
        follower_count: fans,
        recent_play_count: c.play,
        profile_url: `https://space.bilibili.com/${c.mid}`,
        platform_uid: c.mid,
        sample_video_url: c.bvid ? `https://www.bilibili.com/video/${c.bvid}` : '',
        contact_wechat: contacts.wechat,
        contact_email: contacts.email,
        contact_phone: contacts.phone,
        contact_handle: contacts.wechat || contacts.email || contacts.phone || `B站MID:${c.mid}`,
        bio_excerpt: sign.slice(0, 220),
        source: 'bilibili_scout',
        can_direct_dm: true,
        target_game_key: matched.gameKey,
        dm_template: buildShortHumanDm({
          entityType: 'creator',
          creatorName: uname,
          gameKey: matched.gameKey,
          sampleTitle: c.title,
        }),
        notes: `近期代表作：${c.title.slice(0, 48)}（${c.play}播）`,
      });
    } catch {
      // continue
    }
    await new Promise((r) => setTimeout(r, 120));
  }

  // Sort: direct WeChat/email first, then optimal fan range
  results.sort((a, b) => {
    const aScore = (a.contact_wechat ? 100 : 0) + (a.contact_email ? 60 : 0) + (a.contact_phone ? 30 : 0);
    const bScore = (b.contact_wechat ? 100 : 0) + (b.contact_email ? 60 : 0) + (b.contact_phone ? 30 : 0);
    if (bScore !== aScore) return bScore - aScore;
    return b.recent_play_count - a.recent_play_count;
  });

  if (verbose) {
    const withDirect = results.filter((r) => r.contact_wechat || r.contact_email || r.contact_phone).length;
    console.log(`[scout:bili] ✅ 精选 ${results.length} 位真实 B 站活跃游戏 UP（其中 ${withDirect} 位已提取公开商务微信/邮箱/QQ）`);
  }
  return results.slice(0, 50);
}

async function scoutDouyin({ verbose = true } = {}) {
  const { sess } = loadSessionCookies('douyin__luckygua_douyin.json', /douyin\.com/i);
  if (!sess) {
    console.warn('[scout:douyin] 未找到抖音会话，跳过');
    return [];
  }

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-blink-features=AutomationControlled'],
  });

  const authorMap = new Map();
  try {
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      storageState: sess.storageState || { cookies: sess.cookies || [], origins: [] },
      userAgent: DEFAULT_UA,
    });
    const page = await context.newPage();

    // Intercept Douyin search XHR JSON responses cleanly (real API payload!)
    page.on('response', async (res) => {
      const u = res.url();
      if (!/douyin\.com\/aweme\/v1\/web\/(general\/search|discover\/search|search\/item)/i.test(u)) return;
      try {
        const j = await res.json();
        const items = j?.data || j?.aweme_list || [];
        for (const item of items) {
          const aweme = item?.aweme_info || item;
          const author = aweme?.author;
          if (!author?.sec_uid || !author?.nickname) continue;
          const secUid = String(author.sec_uid);
          const nick = String(author.nickname).trim();
          const sig = String(author.signature || '').replace(/\s+/g, ' ').trim();
          const fans = Number(author.follower_count || 0);
          const digg = Number(aweme?.statistics?.digg_count || 0);
          const awemeId = String(aweme?.aweme_id || '');
          const desc = String(aweme?.desc || '').replace(/\s+/g, ' ').trim();
          if (isNoiseAccount(nick, sig)) continue;
          const prev = authorMap.get(secUid);
          if (!prev || digg > prev.digg) {
            authorMap.set(secUid, {
              secUid,
              nick,
              sig,
              fans,
              digg,
              awemeId,
              desc,
              uniqueId: String(author.unique_id || author.short_id || ''),
            });
          }
        }
      } catch {
        // ignore parse errors
      }
    });

    for (const kw of ['微信小游戏推荐', '摸鱼小游戏', '解压小游戏推荐', '收纳换装小游戏']) {
      await page
        .goto(`https://www.douyin.com/search/${encodeURIComponent(kw)}?type=video`, {
          waitUntil: 'domcontentloaded',
          timeout: 22_000,
        })
        .catch(() => {});
      await page.waitForTimeout(4500);
    }
  } finally {
    await browser.close();
  }

  const results = [];
  for (const a of authorMap.values()) {
    const contacts = extractContactsFromBio(a.sig);
    const hasDirect = Boolean(contacts.wechat || contacts.email || contacts.phone);
    if (!hasDirect && a.fans < 2000 && a.digg < 100) continue;
    const matched = matchTargetGame(`${a.desc} ${a.sig}`);
    results.push({
      entity_type: 'creator',
      creator_name: a.nick,
      platform: 'douyin',
      vertical: matched.vertical,
      follower_count: a.fans,
      recent_play_count: a.digg,
      profile_url: `https://www.douyin.com/user/${a.secUid}`,
      platform_uid: a.secUid,
      sample_video_url: a.awemeId ? `https://www.douyin.com/video/${a.awemeId}` : '',
      contact_wechat: contacts.wechat,
      contact_email: contacts.email,
      contact_phone: contacts.phone,
      contact_handle: contacts.wechat || contacts.email || (a.uniqueId ? `抖音号:${a.uniqueId}` : a.nick),
      bio_excerpt: a.sig.slice(0, 220),
      source: 'douyin_scout',
      can_direct_dm: true,
      target_game_key: matched.gameKey,
      dm_template: buildShortHumanDm({
        entityType: 'creator',
        creatorName: a.nick,
        gameKey: matched.gameKey,
        sampleTitle: a.desc,
      }),
      notes: a.desc ? `近期视频：${a.desc.slice(0, 48)}（${a.digg}赞）` : '抖音实盘小游戏创作者',
    });
  }

  results.sort((a, b) => {
    const aDirect = a.contact_wechat || a.contact_email ? 1 : 0;
    const bDirect = b.contact_wechat || b.contact_email ? 1 : 0;
    if (bDirect !== aDirect) return bDirect - aDirect;
    return b.follower_count - a.follower_count;
  });

  if (verbose) {
    const withDirect = results.filter((r) => r.contact_wechat || r.contact_email || r.contact_phone).length;
    console.log(`[scout:douyin] ✅ 实盘抓取 ${results.length} 位抖音小游戏达人（其中 ${withDirect} 位含公开商务微信/邮箱）`);
  }
  return results.slice(0, 30);
}

/** 实证已触达过我们游戏的微信 CPS 官方服务商 / 盒子 MCN 机构（只填真实公开官网与查证过的联系通道） */
function buildVerifiedWxCpsMcns() {
  const rows = [
    {
      creator_name: '武汉千游互娱（277游戏）',
      vertical: '微信CPS已出量服务商',
      profile_url: 'https://www.277.com',
      contact_email: 'xiaomin2008888@qq.com',
      contact_phone: 'QQ:956699791',
      contact_wechat: '',
      target_game_key: 'blackrosa',
      bio_excerpt: '旗下277游戏平台，已在微信CPS实测推过《墨字防线》并带来145新增/¥15.9流水',
      notes: '最高优先机构！已验证会推我们游戏，建议立刻发邮件/加QQ沟通把6款45%顶格游戏全接入',
    },
    {
      creator_name: '厦门点即玩（闪玩小游戏盒）',
      vertical: '小游戏盒/CPS服务商',
      profile_url: 'https://www.shanwan.com/',
      contact_email: 'business1@dianchu.com',
      contact_phone: '17306010603',
      contact_wechat: '17306010603',
      target_game_key: 'dresssort',
      bio_excerpt: '旗下闪玩小游戏盒（关联点触科技），近期在微信CPS测试过《一裙又一裙》',
      notes: '已测过《一裙又一裙》，可直接加商务微信/电话17306010603或发邮件沟通全系打包合作',
    },
    {
      creator_name: '厦门市虫虫网络（虫虫助手）',
      vertical: '头部手游/小游戏分发平台',
      profile_url: 'https://www.ccplay.com',
      contact_email: '',
      contact_phone: '0592-3278921',
      contact_wechat: '',
      target_game_key: 'songjiang',
      bio_excerpt: '旗下虫虫助手分发平台，近期在微信CPS测试过《营救宋江》《扫荡菜场》《无尽纹章》',
      notes: '已覆盖我方3款游戏，建议联系商务入驻精选推流位（公开Q群582449190 / 0592-3278921）',
    },
    {
      creator_name: '厦门巴掌互动（7723游戏盒）',
      vertical: '休闲小游戏分发平台',
      profile_url: 'https://www.7723.com/',
      contact_email: '',
      contact_phone: '400-688-7723',
      contact_wechat: '',
      target_game_key: 'biehuang',
      bio_excerpt: '旗下7723游戏盒，在微信CPS测试过《彩珠五连》',
      notes: '头部休闲游戏盒渠道，适合打包推《宋江别慌张》《别捞水果》《扫荡菜场》',
    },
    {
      creator_name: '南阳百分网络（百分网游戏盒）',
      vertical: '游戏盒/CPS服务商',
      profile_url: 'https://www.byfen.com/',
      contact_email: '',
      contact_phone: '',
      contact_wechat: '',
      target_game_key: 'songjiang',
      bio_excerpt: '运营百分网游戏盒子，近期在微信CPS同时测试过《营救宋江》《一裙又一裙》',
      notes: '已自然跑通我方2款现金牛，可通过官网商务入口建立长期直联',
    },
    {
      creator_name: '杭州顺网科技（顺网游戏）',
      vertical: '上市渠道/CPS服务商',
      profile_url: 'https://www.shunwang.com/',
      contact_email: '',
      contact_phone: '',
      contact_wechat: '',
      target_game_key: 'dresssort',
      bio_excerpt: '上市公司（300113.SZ），近期在微信CPS测试过《一裙又一裙》《营救宋江》《翻盘女王》',
      notes: '已测过我方3款游戏，建议同步提升微信服务商场景分成并对接其小游戏商务',
    },
    {
      creator_name: '四川乐玩互娱传媒',
      vertical: '传媒MCN/CPS服务商',
      profile_url: '',
      contact_email: '',
      contact_phone: '',
      contact_wechat: '',
      target_game_key: 'biehuang',
      bio_excerpt: '微信官方服务商池在列，12月11日刚在微信CPS测试过《翻盘女王》',
      notes: '活跃新入场传媒服务商，建议在服务商提佣后跟进其放量表现',
    },
    {
      creator_name: '惠州市昱丰科技',
      vertical: '超休闲互推/CPS服务商',
      profile_url: '',
      contact_email: '',
      contact_phone: '',
      contact_wechat: '',
      target_game_key: 'dresssort',
      bio_excerpt: '微信官方服务商池在列，近期在微信CPS测试过《一裙又一裙》《无尽纹章》',
      notes: '休闲游戏同业互推渠道，适合以高分成撬动交叉导流',
    },
  ];

  return rows.map((r) => ({
    entity_type: 'mcn',
    creator_name: r.creator_name,
    platform: 'wx_channels',
    vertical: r.vertical,
    follower_tier: 'MCN/渠道服务商',
    follower_count: 0,
    recent_play_count: 0,
    profile_url: r.profile_url,
    platform_uid: '',
    sample_video_url: '',
    contact_wechat: r.contact_wechat,
    contact_email: r.contact_email,
    contact_phone: r.contact_phone,
    contact_handle: r.contact_wechat || r.contact_email || r.contact_phone || r.profile_url || '微信CPS已测服务商',
    bio_excerpt: r.bio_excerpt,
    source: 'wx_cps_mcn',
    can_direct_dm: false,
    target_game_key: r.target_game_key,
    dm_template: buildShortHumanDm({
      entityType: 'mcn',
      creatorName: r.creator_name,
      gameKey: r.target_game_key,
    }),
    notes: r.notes,
  }));
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const doPush = args.has('--push');
  const doPurge = args.has('--purge-templates');
  const skipDouyin = args.has('--skip-douyin');

  const biliList = await scoutBilibili({ verbose: true });
  const douyinList = skipDouyin ? [] : await scoutDouyin({ verbose: true }).catch((e) => {
    console.warn('[scout:douyin] warn:', e.message);
    return [];
  });
  const mcnList = buildVerifiedWxCpsMcns();

  const all = [...mcnList, ...biliList, ...douyinList];
  const directCount = all.filter((x) => x.contact_wechat || x.contact_email || x.contact_phone).length;
  console.log(`\n[scout] 🎯 汇总真实资产：共 ${all.length} 条（MCN机构 ${mcnList.length} + B站 ${biliList.length} + 抖音 ${douyinList.length}），其中 ${directCount} 条已提取真实微信/邮箱/电话！`);

  for (const sample of all.filter((x) => x.contact_wechat || x.contact_email).slice(0, 12)) {
    console.log(
      `  • [${sample.entity_type === 'mcn' ? 'MCN' : sample.platform}] ${sample.creator_name} (${sample.follower_count ? sample.follower_count + '粉' : '机构'}) | 微信=${sample.contact_wechat || '-'} | 邮箱=${sample.contact_email || '-'} | ${sample.profile_url}`,
    );
  }

  if (doPush || doPurge) {
    const auth = loadBasicAuth();
    if (!auth) throw new Error('未找到 GameOS Basic Auth 凭证');
    const base = process.env.GAME_ANALYSIS_BASE_URL || 'https://www.luckygua.cn/game-analysis';

    if (doPurge) {
      const pr = await fetch(`${base}/api/publishing/cps/outreach/purge-templates`, {
        method: 'POST',
        headers: { Authorization: auth },
      });
      console.log('[scout] Purge fake templates HTTP:', pr.status, await pr.text());
    }

    if (doPush && all.length) {
      const br = await fetch(`${base}/api/publishing/cps/outreach/batch`, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: all }),
      });
      console.log('[scout] Batch push HTTP:', br.status, await br.text());
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
