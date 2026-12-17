/**
 * 微信公众平台（mp.weixin.qq.com）一游一独立持久化 Cookie 会话仓 + 定时保活自动巡检器
 *
 * 合规与设计原则：
 *   1. 每款微信小游戏在 `~/.config/luckygua-release-runner/wx-mp-sessions/<gameKey>.json`
 *      维护完全独立的 Playwright storageState（Cookie）与 URL token，16 款小游戏互不顶号、永不互相清 Cookie；
 *   2. 严禁绕过微信任何登录鉴权或管理员确认扫码——仅在管理员本人显式扫码登录后，持久化其本机合法浏览器会话；
 *   3. 后台定时（默认每 4 分钟）以独立无头上下文静默访问 `getcodepage?token=...`：
 *      - 一举两得：既刷新续活 MP 会话 Cookie（回写最新 Set-Cookie），又精准抓取线上/审核/草稿三态；
 *      - 一旦微信审核通过（页面出现「审核通过」或「提交发布」按钮），自动推回后端把经分小程序/Web 翻成绿色「待发外网」；
 *      - 若微信服务端绝对超时回收会话，如实标记 `session_alive=false`，绝不死循环弹窗打扰用户。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STUDIO_WX_GAMES, findStudioWxGame } from './wx-helper-registry.mjs';

export const WX_MP_SESSION_DIR = path.join(os.homedir(), '.config', 'luckygua-release-runner', 'wx-mp-sessions');

export const DEFAULT_MAC_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function normalizeChromeUserAgent(ua) {
  const s = String(ua || '').trim();
  if (!s) return DEFAULT_MAC_CHROME_UA;
  return s.replace(/HeadlessChrome\//gi, 'Chrome/');
}

/**
 * 统计微信 MP 核心会话 Cookie（slave_sid / data_ticket / rand_info / bizuin）的到期时间，
 * 便于在日志中直观验证微信服务端是否持续滑动续期。
 */
export function summarizeWxCookieTtl(storageState, nowMs = Date.now()) {
  const cookies = Array.isArray(storageState?.cookies) ? storageState.cookies : [];
  const keyNames = ['slave_sid', 'data_ticket', 'rand_info', 'bizuin', 'slave_user'];
  const found = {};
  let earliestSec = Infinity;
  let sessionOnlyCount = 0;

  for (const c of cookies) {
    if (!c || !keyNames.includes(c.name)) continue;
    const exp = Number(c.expires);
    if (!Number.isFinite(exp) || exp <= 0) {
      found[c.name] = 'session';
      sessionOnlyCount++;
    } else {
      const remHours = Math.max(0, Math.round(((exp * 1000 - nowMs) / 3_600_000) * 10) / 10);
      found[c.name] = `${remHours}h`;
      if (exp < earliestSec) earliestSec = exp;
    }
  }

  const earliestHours =
    earliestSec < Infinity ? Math.max(0, Math.round(((earliestSec * 1000 - nowMs) / 3_600_000) * 10) / 10) : null;
  const summary = Object.entries(found)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  return {
    hasCoreCookies: Boolean(found.slave_sid || found.data_ticket),
    earliestHours,
    sessionOnlyCount,
    summary: summary || '无核心MP Cookie',
  };
}

function ensureSessionDir() {
  fs.mkdirSync(WX_MP_SESSION_DIR, { recursive: true, mode: 0o700 });
}

export function getMpSessionFilePath(gameKey) {
  const safe = String(gameKey || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safe) throw new Error(`无效的 gameKey: ${gameKey}`);
  return path.join(WX_MP_SESSION_DIR, `${safe}.json`);
}

export function loadMpSession(gameKey) {
  try {
    const file = getMpSessionFilePath(gameKey);
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
    if (!data || !data.storageState || !Array.isArray(data.storageState.cookies)) return null;
    return data;
  } catch {
    return null;
  }
}

export function saveMpSession(gameKey, patch) {
  ensureSessionDir();
  const file = getMpSessionFilePath(gameKey);
  const existing = loadMpSession(gameKey) || {};
  const entry = findStudioWxGame(gameKey);
  const next = {
    ...existing,
    ...patch,
    gameKey,
    displayName: patch.displayName || existing.displayName || entry?.displayName || gameKey,
    appId: patch.appId || existing.appId || entry?.appId || '',
    updatedAt: Date.now(),
  };
  fs.writeFileSync(file, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
  return next;
}

export function markMpSessionExpired(gameKey, reason = '微信公众平台登录态已超时失效，请重新扫码一次') {
  const existing = loadMpSession(gameKey);
  if (!existing) return null;
  return saveMpSession(gameKey, {
    alive: false,
    expiredAt: Date.now(),
    lastError: reason,
  });
}

export function listSavedMpSessions() {
  ensureSessionDir();
  const out = [];
  for (const fname of fs.readdirSync(WX_MP_SESSION_DIR)) {
    if (!fname.endsWith('.json')) continue;
    const gameKey = fname.slice(0, -5);
    const s = loadMpSession(gameKey);
    if (s) out.push(s);
  }
  return out;
}

export function extractMpToken(url) {
  const m = String(url || '').match(/[?&]token=(\d+)/);
  return m ? m[1] : '';
}

export function buildWechatVersionPageUrl(token) {
  return `https://mp.weixin.qq.com/wxamp/wacodepage/getcodepage?token=${encodeURIComponent(token)}&lang=zh_CN`;
}

export function buildWechatCodeDataApiUrl(token) {
  const innerPath = encodeURIComponent(`/wxopen/wacodepage?action=getcodepage&f=json&token=${token}&lang=zh_CN`);
  return `https://mp.weixin.qq.com/wxamp/cgi/route?path=${innerPath}&token=${encodeURIComponent(token)}&lang=zh_CN`;
}

function formatUnixSecShanghai(sec) {
  const n = Number(sec || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n * 1000 + 8 * 3600_000);
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

export function mergeSetCookiesIntoStorageState(storageState, setCookieLines = [], nowMs = Date.now()) {
  const baseCookies = Array.isArray(storageState?.cookies) ? storageState.cookies.map((c) => ({ ...c })) : [];
  const lines = Array.isArray(setCookieLines) ? setCookieLines : [];
  let updatedCount = 0;

  for (const rawLine of lines) {
    const parts = String(rawLine || '')
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) continue;
    const eqIdx = parts[0].indexOf('=');
    if (eqIdx <= 0) continue;
    const name = parts[0].slice(0, eqIdx).trim();
    const value = parts[0].slice(eqIdx + 1).trim();
    if (!name) continue;

    let domain = 'mp.weixin.qq.com';
    let cookiePath = '/';
    let expires = -1;
    let httpOnly = false;
    let secure = true;

    for (let i = 1; i < parts.length; i++) {
      const attr = parts[i];
      const lower = attr.toLowerCase();
      if (lower === 'httponly') {
        httpOnly = true;
      } else if (lower === 'secure') {
        secure = true;
      } else if (lower.startsWith('domain=')) {
        domain = attr.slice(7).trim() || domain;
      } else if (lower.startsWith('path=')) {
        cookiePath = attr.slice(5).trim() || cookiePath;
      } else if (lower.startsWith('max-age=')) {
        const secs = Number(attr.slice(8).trim());
        if (Number.isFinite(secs)) expires = Math.floor(nowMs / 1000) + secs;
      } else if (lower.startsWith('expires=')) {
        const ts = Date.parse(attr.slice(8).trim());
        if (Number.isFinite(ts)) expires = Math.floor(ts / 1000);
      }
    }

    const idx = baseCookies.findIndex(
      (c) => c && c.name === name && /weixin\.qq\.com$/i.test(String(c.domain || '')),
    );
    if (idx >= 0) {
      baseCookies[idx] = {
        ...baseCookies[idx],
        value,
        domain: domain || baseCookies[idx].domain,
        path: cookiePath || baseCookies[idx].path,
        expires: expires > 0 ? expires : baseCookies[idx].expires,
        httpOnly: httpOnly || Boolean(baseCookies[idx].httpOnly),
        secure: secure || Boolean(baseCookies[idx].secure),
      };
    } else {
      baseCookies.push({
        name,
        value,
        domain,
        path: cookiePath,
        expires,
        httpOnly,
        secure,
        sameSite: 'Lax',
      });
    }
    updatedCount += 1;
  }

  return {
    storageState: {
      ...(storageState || {}),
      cookies: baseCookies,
    },
    updatedCount,
  };
}

/**
 * 纯函数解析微信公众平台 `/wxopen/wacodepage?action=getcodepage&f=json` 返回的结构化 JSON，
 * 支持 0 无头浏览器、~300ms 极速后台保活与精准三态提取；
 * 对尚未实证锁定的审核状态码采用 Fail-Closed 策略（返回 needsHeadless=true 交由无头页面二次确认）。
 */
export function parseWechatMpCodeDataJson(apiJson) {
  if (!apiJson || typeof apiJson !== 'object') {
    return { ok: false, expired: false, unknown: true, reason: '微信 MP 接口返回非 JSON 响应' };
  }
  const ret = Number(apiJson.ret ?? apiJson.base_resp?.ret ?? -1);
  if (ret === 200003 || ret === 200040) {
    return {
      ok: false,
      expired: true,
      reason: `微信公众平台提示登录态已过期 (ret=${ret})，请重新扫码一次`,
    };
  }
  if (ret !== 0 || !apiJson.code_data) {
    return {
      ok: false,
      expired: false,
      unknown: true,
      reason: `微信 MP 版本接口返回异常 (ret=${ret})`,
    };
  }

  let cd = null;
  try {
    cd = typeof apiJson.code_data === 'string' ? JSON.parse(apiJson.code_data) : apiJson.code_data;
  } catch {
    return { ok: false, expired: false, unknown: true, reason: 'code_data JSON 解析失败' };
  }

  const cleanVer = (v) => String(v || '').trim().replace(/^v/i, '');
  const accountName = String(apiJson.user_nick_name || apiJson.name_content || '').trim();
  const onlineVer = cleanVer(cd?.online_info?.basic_info?.version);

  const rawDevList = Array.isArray(cd?.develop_info?.info_list) ? cd.develop_info.info_list : [];
  let experVer = '';
  const draftVersions = rawDevList
    .map((item) => {
      const b = item?.basic_info || {};
      const ver = cleanVer(b.version);
      if (!ver) return null;
      if (item?.is_exper && !experVer) experVer = ver;
      return {
        version: ver,
        desc: String(b.describe || '').trim().slice(0, 180),
        uploader: String(b.nick_name || '').trim().slice(0, 64),
        submit_time: formatUnixSecShanghai(b.time),
        _timeNum: Number(b.time || 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => compareSemver(b.version, a.version) || b._timeNum - a._timeNum)
    .map(({ _timeNum, ...rest }) => rest);

  if (!experVer && draftVersions.length > 0) {
    experVer = draftVersions[0].version;
  }

  const expBasic = cd?.experience_info?.basic_info || null;
  const expAuditVer = cleanVer(expBasic?.version);
  const expStatus = Number(expBasic?.status ?? 0);
  const expAuditStatus = expBasic?.audit_status != null ? Number(expBasic.audit_status) : null;
  const failReason = String(expBasic?.fail_reason || '').trim();

  let auditVer = undefined;
  let auditLabel = undefined;
  let auditRejectReason = undefined;
  let auditEmpty = undefined;

  if (!expAuditVer || expStatus === 0 || expStatus === 6) {
    // 实证（biehuang/cunkou/songjiang）：status=6 表示上次审核版本已上线，当前审核区明确为空；status=0/无 expAuditVer 亦为空
    if (cd && typeof cd === 'object' && ('experience_info' in cd || 'online_info' in cd)) {
      auditEmpty = true;
    }
  } else if (failReason) {
    auditVer = expAuditVer;
    auditLabel = '审核被驳回';
    auditRejectReason = failReason.slice(0, 500);
  } else if (expStatus === 3) {
    // 实证（petTower/hotpot）：status=3 且无 fail_reason 表示「审核通过，待提交发布」
    auditVer = expAuditVer;
    auditLabel = '过审待发外网';
  } else {
    // Fail-Closed：遇到其它审核态（如审核中 / 分阶段发布中 / 未知码）无缝回落无头页面渲染确认，绝不误判！
    return {
      ok: false,
      expired: false,
      needsHeadless: true,
      rawStatus: expStatus,
      rawAuditStatus: expAuditStatus,
      reason: `发现需页面精确核验的审核态 (status=${expStatus}, audit_status=${expAuditStatus ?? 'null'}, ver=${expAuditVer})`,
    };
  }

  return {
    ok: true,
    snapshot: {
      session_alive: true,
      account_name: accountName,
      online_version: onlineVer || undefined,
      audit_version: auditVer,
      audit_status_label: auditLabel,
      audit_reject_reason: auditRejectReason,
      audit_empty: auditEmpty,
      exp_version: experVer || undefined,
      draft_versions: draftVersions,
    },
  };
}

export function buildWechatFilingGuideUrl(token) {
  return `https://mp.weixin.qq.com/wxamp/subApp/game/minigame_new_setting/record/step?token=${encodeURIComponent(token)}&lang=zh_CN`;
}

/**
 * 解析微信公众平台「小游戏备案&发布流程指引」（/minigame_new_setting/record/step）四项核心门禁状态：
 *   1. 资质提交（已完成 / 审核中 / 已驳回 / 未提交）
 *   2. 小游戏备案（已完成 / 平台审核中 / 主管部门审核中 / 审核中 / 已驳回 / 未提交）
 *   3. 小程序备案（已完成 / 审核中 / 已驳回 / 可开始备案 / 未解锁）
 *   4. 版本提审（是否已解锁「前往提交」）
 */
export function parseWechatFilingGuideText(fullText = '') {
  const text = String(fullText || '').replace(/\r/g, '');
  const idxQual = text.indexOf('资质提交');
  const idxGameFiling = text.indexOf('小游戏备案', idxQual >= 0 ? idxQual + 4 : 0);
  const idxIcp = text.indexOf('小程序备案', idxGameFiling >= 0 ? idxGameFiling + 5 : 0);
  const idxVer = text.indexOf('版本提审', idxIcp >= 0 ? idxIcp + 5 : 0);

  const sliceSec = (start, end) => {
    if (start < 0) return '';
    return end > start ? text.slice(start, end) : text.slice(start, start + 420);
  };

  const qualSec = sliceSec(idxQual, idxGameFiling > idxQual ? idxGameFiling : idxIcp);
  const gameSec = sliceSec(idxGameFiling, idxIcp > idxGameFiling ? idxIcp : idxVer);
  const icpSec = sliceSec(idxIcp, idxVer > idxIcp ? idxVer : text.length);
  const verSec = sliceSec(idxVer, text.length);

  const detectStatus = (sec, isIcp = false) => {
    if (!sec) return '未知';
    if (/已完成|已通过|备案已完成|审核通过/.test(sec)) return '已完成';
    if (/已驳回|审核不通过|未通过|被驳回/.test(sec)) return '已驳回';
    if (/主管部门审核中|管局审核中|通管局审核中/.test(sec)) return '主管部门审核中';
    if (/平台审核中|平台初审中/.test(sec)) return '平台审核中';
    if (/审核中|备案中/.test(sec)) return '审核中';
    if (isIcp) {
      if (/请先完成以上2个步骤|需先填写小程序类目|先完成.*微信认证/.test(sec)) return '未解锁';
      if (/开始备案|去备案/.test(sec)) return '可开始备案';
    }
    if (/去提交|去完善|前往提交|开始备案/.test(sec)) return '未提交';
    return '未提交';
  };

  const qualificationStatus = detectStatus(qualSec, false);
  const gameFilingStatus = detectStatus(gameSec, false);
  const icpFilingStatus = detectStatus(icpSec, true);
  const icpUnlocked = icpFilingStatus === '可开始备案' || icpFilingStatus === '已完成' || icpFilingStatus === '审核中';
  const versionSubmitReady = Boolean(verSec && /前往提交|去提交|查看/.test(verSec));

  return {
    qualification_status: qualificationStatus,
    game_filing_status: gameFilingStatus,
    icp_filing_status: icpFilingStatus,
    icp_unlocked: icpUnlocked,
    version_submit_ready: versionSubmitReady,
  };
}

/**
 * 识别当前已登录微信公众平台页面对应的是工作室哪一款小游戏（防串号、且支持免指定游戏名扫码自动归档）。
 */
export async function detectLoggedInWxGame(page) {
  try {
    const info = await page.evaluate(() => {
      const nickSelectors = [
        '.weui-desktop-account__nickname',
        '.account_nickname',
        '.weui-desktop-account__info .weui-desktop-account__name',
        '.weui-desktop-head .weui-desktop-account__nickname',
        '[class*="account"] [class*="nickname"]',
        '[class*="account"] [class*="name"]',
      ];
      let nickname = '';
      for (const sel of nickSelectors) {
        const el = document.querySelector(sel);
        const txt = (el?.textContent || '').trim();
        if (txt && txt.length >= 2 && txt.length <= 32) {
          nickname = txt;
          break;
        }
      }
      const bodyText = (document.body?.innerText || '').slice(0, 6000);
      return { nickname, bodyText, title: document.title || '' };
    });

    const nick = String(info?.nickname || '').trim();
    const text = `${nick}\n${info?.title || ''}\n${info?.bodyText || ''}`;

    // 1. 优先精确匹配昵称
    if (nick) {
      const exact = STUDIO_WX_GAMES.find((g) => g.displayName === nick);
      if (exact) return { matched: exact, accountName: nick };
    }
    // 2. 匹配 AppID
    const byAppId = STUDIO_WX_GAMES.find((g) => g.appId && text.includes(g.appId));
    if (byAppId) return { matched: byAppId, accountName: nick || byAppId.displayName };
    // 3. 匹配页头/正文中的完整游戏名（按名称长度降序，避免短名误命中长名）
    const sorted = [...STUDIO_WX_GAMES].sort((a, b) => b.displayName.length - a.displayName.length);
    const byName = sorted.find((g) => text.includes(g.displayName));
    if (byName) return { matched: byName, accountName: nick || byName.displayName };

    return { matched: null, accountName: nick };
  } catch {
    return { matched: null, accountName: '' };
  }
}

/**
 * 判断当前页面是否已处于有效登录态（非登录页 / 非超时页）。
 */
export async function isMpSessionLoggedIn(page) {
  const curUrl = page.url();
  const token = extractMpToken(curUrl);
  const check = await page
    .evaluate(() => {
      const txt = (document.body?.innerText || '').slice(0, 2500);
      const hasLoginForm = Boolean(
        document.querySelector('img[src*="scanloginqrcode"], .login__type__container__scan__qrcode, form[action*="bizlogin"]'),
      );
      const hasExpiredText = /登录超时|请重新登录|你的登录状态已失效|帐号或密码登录/.test(txt);
      return { hasLoginForm, hasExpiredText, bodyLen: txt.trim().length };
    })
    .catch(() => ({ hasLoginForm: false, hasExpiredText: false, bodyLen: 0 }));

  if (check.hasLoginForm || check.hasExpiredText) {
    return {
      ok: false,
      definiteExpired: true,
      token: '',
      reason: '微信公众平台提示登录态已过期，请重新扫码一次',
    };
  }
  if (!token) {
    const isRootLoginUrl = /^https:\/\/mp\.weixin\.qq\.com\/?(\?.*)?$/i.test(curUrl);
    return {
      ok: false,
      definiteExpired: isRootLoginUrl && check.bodyLen > 40,
      token: '',
      reason: isRootLoginUrl ? '已跳回微信公众平台登录页（登录态已失效）' : 'URL 中无有效 token（可能是临时跳转或网络抖动）',
    };
  }
  return { ok: true, definiteExpired: false, token, reason: '' };
}

/**
 * 纯函数解析微信公众平台「版本管理」（/wxamp/wacodepage/getcodepage）页面纯文本与可见按钮，
 * 拆分为纯函数便于单元测试覆盖线上/审核/驳回/草稿全场景。
 */
export function parseWechatMpVersionText(fullText, visibleButtons = []) {
  const text = String(fullText || '').replace(/\r/g, '');
  const buttons = Array.isArray(visibleButtons) ? visibleButtons : [];

  const sliceSection = (startLabel, endLabels) => {
    const sIdx = text.indexOf(startLabel);
    if (sIdx < 0) return '';
    const after = text.slice(sIdx);
    let endIdx = after.length;
    for (const el of endLabels) {
      const idx = after.indexOf(el, startLabel.length);
      if (idx > 0 && idx < endIdx) endIdx = idx;
    }
    return after.slice(0, endIdx);
  };

  const onlineSec = sliceSection('线上版本', ['审核版本', '开发版本']);
  const auditSec = sliceSection('审核版本', ['开发版本']);
  const devSec = sliceSection('开发版本', ['关于我们', 'Copyright', '腾讯公司']);

  const pickVer = (sec) => {
    if (!sec || /暂无线上版本|暂无审核版本|暂无提交审核|暂无开发版本|你暂无/.test(sec.slice(0, 120))) {
      return '';
    }
    // 优先匹配「版本号 2.23.0」或独立语义化版本号（避开日期 2026-12-10）
    const mExplicit = sec.match(/版本号[\s\S]{0,30}?v?(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.]+)?)/i);
    if (mExplicit) return mExplicit[1];
    const mAny = sec.match(/(?:^|[\s:：vV])(\d+\.\d+\.\d+)(?=$|[\s\n,，。])/);
    return mAny ? mAny[1] : '';
  };

  const onlineVer = pickVer(onlineSec);
  const auditVer = pickVer(auditSec);

  // 审核状态精准判定（仅在审核版本区块内判定！）
  let auditLabel = '';
  let auditRejectReason = '';
  const hasExplicitEmptyAudit = Boolean(auditSec) && /暂无审核版本|暂无提交审核|你暂无提交审核/.test(auditSec);
  const hasNoAudit = !auditSec || hasExplicitEmptyAudit;
  if (!hasNoAudit) {
    const hasPublishBtn =
      /提交发布|全量发布|分阶段发布/.test(auditSec) ||
      buttons.some((b) => /^(提交发布|全量发布|分阶段发布)$/.test(b));
    if (/分阶段发布中|灰度发布中/.test(auditSec)) {
      auditLabel = '过审待发外网';
    } else if (/审核通过|已通过审核|待发布/.test(auditSec) || (auditVer && hasPublishBtn)) {
      auditLabel = '过审待发外网';
    } else if (/审核不通过|审核驳回|未通过|已驳回/.test(auditSec)) {
      auditLabel = '审核被驳回';
      const reasonMatch = auditSec.match(/(?:驳回原因|不通过原因|原因|详情)[：:\s]+([^\n]{4,240})/);
      if (reasonMatch) auditRejectReason = reasonMatch[1].trim();
    } else if (/审核中|正在审核|审核延后|等待审核/.test(auditSec) || auditVer) {
      auditLabel = '微信审核中';
    }
  }

  // 显式提取分阶段发布（灰度）版本与比例：仅当页面明确出现灰度/分阶段发布标识及 1–99 整数百分比时才输出（Fail-Closed）
  const extractGrayInfo = (sec, secVer) => {
    if (!sec || !secVer || !/分阶段发布中|灰度发布中|灰度中|灰度比例|当前发布比例/.test(sec)) return null;
    const explicit = sec.match(/(?:灰度比例|发布比例|当前比例|分阶段发布中|灰度发布中|已发布|覆盖)[^\n%]{0,20}?(\d{1,2})\s*%/);
    let pctStr = explicit ? explicit[1] : '';
    if (!pctStr && /分阶段发布中|灰度发布中/.test(sec)) {
      const allPcts = [...sec.matchAll(/(?:^|[^\d.])(\d{1,2})\s*%/g)].map((m) => m[1]);
      const uniq = [...new Set(allPcts)];
      if (uniq.length === 1) pctStr = uniq[0];
    }
    const pct = Number.parseInt(pctStr, 10);
    if (!Number.isInteger(pct) || pct < 1 || pct > 99) return null;
    return { gray_version: secVer, gray_percent: pct };
  };
  const grayInfo = extractGrayInfo(auditSec, auditVer) || extractGrayInfo(onlineSec, onlineVer);
  const auditEmpty = hasExplicitEmptyAudit && !auditVer && !auditLabel ? true : undefined;

  // 解析开发版本 / 体验版（草稿列表）
  const draftVersions = [];
  let expVer = '';
  if (devSec && !/暂无开发版本|暂无上传/.test(devSec.slice(0, 100))) {
    const verRegex = /(?:^|[\s:：vV])(\d+\.\d+\.\d+)(?=$|[\s\n,，。])/g;
    const seen = new Set();
    const matches = [];
    let match;
    while ((match = verRegex.exec(devSec)) !== null && matches.length < 8) {
      const ver = match[1];
      if (seen.has(ver)) continue;
      seen.add(ver);
      matches.push({ ver, index: match.index });
    }
    for (let i = 0; i < matches.length; i++) {
      const cur = matches[i];
      const prevIdx = i > 0 ? matches[i - 1].index + matches[i - 1].ver.length : 0;
      const nextIdx = i + 1 < matches.length ? matches[i + 1].index : Math.min(devSec.length, cur.index + 280);
      const bodyChunk = devSec.slice(cur.index, nextIdx);
      const badgeWindow = devSec.slice(Math.max(prevIdx, cur.index - 24), Math.min(nextIdx, cur.index + 40));
      const timeMatch = bodyChunk.match(/(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/);
      const descMatch = bodyChunk.match(/(?:项目备注|备注|描述)[：:\s]*([^\n]{2,120})/);
      const rawDesc = descMatch ? descMatch[1].trim() : '';
      const cleanDesc = /^(提交审核|设为体验版|取消体验版|删除|下载|更多|版本号|上传者|上传时间)$/.test(rawDesc)
        ? ''
        : rawDesc;
      const isExp = /体验版/.test(badgeWindow) || /体验版/.test(bodyChunk);
      if (isExp && !expVer) expVer = cur.ver;
      draftVersions.push({
        version: cur.ver,
        desc: cleanDesc,
        submit_time: timeMatch ? timeMatch[1].trim() : '',
      });
    }
    if (!expVer && draftVersions.length > 0) {
      const latestDraft = pickLatestVersionItem(draftVersions, (d) => d.version, (d) => d.submit_time);
      expVer = latestDraft ? latestDraft.version : draftVersions[0].version;
    }
  }

  return {
    online_version: onlineVer || undefined,
    audit_version: auditVer || undefined,
    audit_status_label: auditLabel || undefined,
    audit_reject_reason: auditRejectReason || undefined,
    audit_empty: auditEmpty,
    gray_version: grayInfo?.gray_version,
    gray_percent: grayInfo?.gray_percent,
    exp_version: expVer || undefined,
    draft_versions: draftVersions,
  };
}

function escapeRegExp(s) {
  return String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractVersionToken(v) {
  const m = String(v || '').trim().match(/^v?(\d+\.\d+(?:\.\d+)*)/i);
  return m ? m[1] : '';
}

/** 比较两个语义化版本号（a > b 返回正数），确保多开发者草稿并存时始终锁定最新版本。 */
export function compareSemver(a, b) {
  const pa = extractVersionToken(a).split('.').filter(Boolean).map((n) => Number(n) || 0);
  const pb = extractVersionToken(b).split('.').filter(Boolean).map((n) => Number(n) || 0);
  const len = Math.max(pa.length, pb.length);
  if (len === 0) return 0;
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da - db;
  }
  return 0;
}

function parseTimeScore(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  const s = String(raw || '').trim();
  if (!s) return 0;
  const m = s.match(/(\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}(?::\d{2})?)/);
  const ts = Date.parse((m ? m[1] : s).replace(' ', 'T'));
  return Number.isFinite(ts) ? ts : 0;
}

/** 从版本列表中严格按「SemVer 降序 → 上传时间降序」挑选最新版本项（绝不盲取第 0 项）。 */
export function pickLatestVersionItem(items, getVer = (x) => x?.version || x?.user_version || '', getTime = (x) => x?.submit_time || x?.create_time || x?.upload_time || 0) {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return null;
  let best = list[0];
  for (let i = 1; i < list.length; i++) {
    const cur = list[i];
    const cmp = compareSemver(getVer(cur), getVer(best));
    if (cmp > 0) {
      best = cur;
    } else if (cmp === 0 && parseTimeScore(getTime(cur)) > parseTimeScore(getTime(best))) {
      best = cur;
    }
  }
  return best;
}

/**
 * 从微信「开发版本」区块（.code_version_dev .code_version_log）的独立行卡片列表中精准挑选目标版本号对应的行索引：
 *   - 绝不匹配外层 .code_mod 容器，杜绝多开发者草稿并存时（如旧版 2.20.3 在第 1 行、目标 2.35.1 在第 2 行）误点第 1 行「提交审核」；
 *   - 传入 targetVersion 时严格 fail-closed：未命中绝不盲点第 1 行；按钮被置灰（已有版本在审核中）直接返回 disabled 状态；
 *   - 未传入 targetVersion 时按「最新 SemVer → 最新提交时间」自动锁定最新版，绝不盲点旧草稿。
 *
 * @param {Array<{ versionText?: string, fullText?: string, hasSubmitBtn?: boolean, disabled?: boolean }>} cards
 * @param {string} targetVersion
 */
export function pickWechatDevSubmitCard(cards, targetVersion = '') {
  const list = Array.isArray(cards) ? cards : [];
  const target = extractVersionToken(targetVersion) || String(targetVersion || '').trim().replace(/^v/i, '');
  const resolvedCards = list.map((c, idx) => {
    const direct = extractVersionToken(c?.versionText || '');
    const ver =
      direct ||
      (String(c?.fullText || '').match(/版本号[\s:：]*v?(\d+\.\d+(?:\.\d+)*)/i)?.[1] || '');
    return { card: c, idx, ver, timeScore: parseTimeScore(c?.submitTime || c?.fullText || '') };
  });
  const availableVersions = resolvedCards.map((x) => x.ver).filter(Boolean);

  if (target) {
    const exactWordRx = new RegExp(`(?:^|\\s|版本号\\s*)v?${escapeRegExp(target)}(?:\\s|$)`, 'i');
    let matchedIdx = resolvedCards.findIndex((x) => x.ver === target);
    if (matchedIdx < 0) {
      matchedIdx = list.findIndex((c) => exactWordRx.test(String(c?.fullText || '')));
    }
    if (matchedIdx < 0) {
      return { status: 'not_found', index: -1, targetVersion: target, availableVersions };
    }
    const card = list[matchedIdx];
    if (!card?.hasSubmitBtn) {
      return { status: 'no_button', index: matchedIdx, targetVersion: target, availableVersions };
    }
    if (card.disabled) {
      return { status: 'disabled', index: matchedIdx, targetVersion: target, availableVersions };
    }
    return { status: 'ok', index: matchedIdx, targetVersion: target, availableVersions };
  }

  // 未指定版本号时，强制按「最新 SemVer → 最新提交时间」选最新开发版（绝不按 DOM 顺序盲选旧开发版！）
  const withBtn = resolvedCards.filter((x) => x.card?.hasSubmitBtn);
  const newest = pickLatestVersionItem(withBtn, (x) => x.ver, (x) => x.timeScore);
  if (newest) {
    return {
      status: newest.card.disabled ? 'disabled' : 'ok',
      index: newest.idx,
      targetVersion: newest.ver,
      availableVersions,
    };
  }
  return { status: 'not_found', index: -1, targetVersion: '', availableVersions };
}

/**
 * 精准解析微信公众平台「版本管理」（/wxamp/wacodepage/getcodepage）三态与开发/草稿列表：
 *   - 严格按「线上版本」「审核版本」「开发版本」分区块解析，避免跨区块关键词误判；
 *   - 同时结合审核区块内的真实按钮文案（「提交发布」「分阶段发布」「撤回审核」）精准判定「过审待发外网」。
 */
export async function scrapeWechatMpVersionPage(page) {
  try {
    const raw = await page.evaluate(() => {
      const fullText = (document.body?.innerText || '').replace(/\r/g, '');
      // 收集可见按钮文本，辅助判断审核版本是否已出现「提交发布 / 分阶段发布」按钮
      const visibleButtons = [...document.querySelectorAll('button, a.weui-desktop-btn, [role="button"]')]
        .filter((el) => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((el) => (el.textContent || '').replace(/\s+/g, ' ').trim())
        .filter((t) => t && t.length <= 28);

      return { fullText, visibleButtons };
    });

    const parsed = parseWechatMpVersionText(raw.fullText, raw.visibleButtons);
    const detected = await detectLoggedInWxGame(page);
    return {
      session_alive: true,
      account_name: detected.accountName || '',
      ...parsed,
    };
  } catch {
    return null;
  }
}

/**
 * 等待微信 MP 版本管理页 Vue 异步数据真正渲染出「线上版本 / 审核版本 / 开发版本」内容，
 * 避免在骨架屏阶段提前抓取导致空快照或找不到「提交审核 / 提交发布」按钮。
 */
export async function waitForWechatVersionPageReady(page, timeoutMs = 12_000) {
  await page
    .waitForFunction(
      () => {
        const txt = document.body?.innerText || '';
        const hasVersionData =
          /(?:线上版本|审核版本|开发版本)[\s\S]{0,120}(?:版本号|暂无|你暂无)/.test(txt);
        const hasLogin = /扫码登录|帐号或密码登录|登录超时|请重新登录/.test(txt);
        return hasVersionData || hasLogin;
      },
      { timeout: timeoutMs },
    )
    .catch(() => {});
  await page.waitForTimeout(800);
}

/**
 * 纯后台轻量 HTTP 探测与保活（零无头浏览器、~300ms 完成）：
 *   - 直接复用该游戏已持久化的 MP Cookie + token 请求 `/wxopen/wacodepage?action=getcodepage&f=json`；
 *   - 自动捕获并回写响应中的 Set-Cookie，避免反复启动 Chromium 渲染整页；
 *   - 遇到未实证锁定的审核中/灰度状态码时返回 `needsHeadless: true`，由上层无缝回退无头页面核验（Fail-Closed）。
 */
export async function probeWechatMpSessionHttp(gameKey, expectedDisplayName = '') {
  const saved = loadMpSession(gameKey);
  if (!saved || !saved.token || !saved.storageState?.cookies?.length) {
    return { ok: false, alive: false, mode: 'http', reason: '本地尚未保存该游戏的微信 MP 登录会话' };
  }

  const ua = normalizeChromeUserAgent(saved.userAgent);
  const cookieHeader = saved.storageState.cookies
    .filter((c) => c && /weixin\.qq\.com$/i.test(String(c.domain || '')))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!cookieHeader) {
    return { ok: false, alive: false, mode: 'http', reason: '本地 MP 会话缺少有效 Cookie' };
  }

  const url = buildWechatCodeDataApiUrl(saved.token);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14_000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
        'User-Agent': ua,
        Referer: buildWechatVersionPageUrl(saved.token),
        'X-Requested-With': 'XMLHttpRequest',
      },
      redirect: 'manual',
      signal: controller.signal,
    });

    const setCookies = typeof res.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const { storageState: mergedState, updatedCount: setCookieCount } = mergeSetCookiesIntoStorageState(
      saved.storageState,
      setCookies,
    );

    if (res.status === 302 || res.status === 301 || res.status === 401 || res.status === 403) {
      const fails = Number(saved.consecutiveAuthFails || 0) + 1;
      const reason = `微信 MP HTTP 接口返回鉴权重定向/拒绝 (HTTP ${res.status})`;
      if (fails >= 2) {
        markMpSessionExpired(gameKey, reason);
        return { ok: false, alive: false, mode: 'http', reason };
      }
      saveMpSession(gameKey, { consecutiveAuthFails: fails, lastError: reason });
      return { ok: false, alive: true, transient: true, mode: 'http', reason: `疑似临时抖动(${fails}/2): ${reason}` };
    }

    const json = await res.json().catch(() => null);
    const parsed = parseWechatMpCodeDataJson(json);

    if (parsed.needsHeadless) {
      // 顺手先落盘任何新收到的 Set-Cookie，再交由无头浏览器精确渲染核验审核态
      if (setCookieCount > 0) {
        saveMpSession(gameKey, { storageState: mergedState });
      }
      return {
        ok: false,
        alive: true,
        needsHeadless: true,
        mode: 'http',
        rawStatus: parsed.rawStatus,
        rawAuditStatus: parsed.rawAuditStatus,
        reason: parsed.reason,
      };
    }

    if (!parsed.ok) {
      if (parsed.expired) {
        markMpSessionExpired(gameKey, parsed.reason);
        return { ok: false, alive: false, mode: 'http', reason: parsed.reason };
      }
      const fails = Number(saved.consecutiveAuthFails || 0) + 1;
      if (fails >= 2) {
        return { ok: false, alive: true, needsHeadless: true, mode: 'http', reason: parsed.reason };
      }
      saveMpSession(gameKey, { consecutiveAuthFails: fails, lastError: parsed.reason });
      return { ok: false, alive: true, transient: true, mode: 'http', reason: `疑似临时抖动(${fails}/2): ${parsed.reason}` };
    }

    const snapshot = parsed.snapshot;
    // 校验防串号：确认接口返回的 user_nick_name 确实属于目标游戏
    if (expectedDisplayName && snapshot.account_name) {
      const matched = STUDIO_WX_GAMES.find((g) => g.displayName === snapshot.account_name);
      if (matched && matched.gameKey !== gameKey) {
        const err = `MP 会话账号不匹配：期望 ${expectedDisplayName}，实得 ${matched.displayName}`;
        markMpSessionExpired(gameKey, err);
        return { ok: false, alive: false, mode: 'http', reason: err };
      }
    }

    const cookieTtl = summarizeWxCookieTtl(mergedState);
    saveMpSession(gameKey, {
      displayName: expectedDisplayName || snapshot.account_name || saved.displayName,
      token: saved.token,
      userAgent: ua,
      storageState: mergedState,
      alive: true,
      consecutiveAuthFails: 0,
      lastAliveAt: Date.now(),
      lastProbeMode: 'http',
      lastSetCookieRefreshes: setCookieCount,
      cookieTtlSummary: cookieTtl.summary,
      lastError: '',
      lastSnapshot: snapshot,
    });

    return {
      ok: true,
      alive: true,
      mode: 'http',
      token: saved.token,
      setCookieCount,
      cookieTtl,
      snapshot,
    };
  } catch (err) {
    return {
      ok: false,
      alive: saved.alive !== false,
      transient: true,
      mode: 'http',
      reason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

const MP_ANCHOR_PREFERRED_ORDER = ['cunkou', 'songjiang', 'biehuang', 'hotpot', 'petTower'];

/**
 * 判断一次微信 sync_status（刷新进度/查审核进度）在免扫码通道全部失效后，
 * 是否应自动弹出官方微信扫码授权二维码推送至手机/Web 弹窗：
 *   - 显式 `force_mp_login=true`：必须弹扫码；
 *   - 用户在小程序（miniprogram）或 Web 管理端（web）主动发起：自动弹扫码；
 *   - 构建脚本自动上报（cli/script/runner/auto 等后台来源）：绝不弹扫码打扰用户。
 */
export function shouldOfferInteractiveWechatScan(job) {
  if (!job || typeof job !== 'object') return false;
  if (job.options?.force_mp_login === true) return true;
  const src = String(job.source || '').trim().toLowerCase();
  return src === 'miniprogram' || src === 'web';
}

/**
 * 从本地已保存的 MP 会话中挑选一个存活且带 originalId 的锚点游戏，
 * 用于通过官方 `switchAccount` 跨全工作室 16 款同主体小游戏零扫码读取真实三态与审核进度。
 */
export function pickAliveMpAnchorSession(excludeGameKey = '', savedSessions = listSavedMpSessions()) {
  const candidates = (Array.isArray(savedSessions) ? savedSessions : []).filter((s) => {
    if (!s || s.alive === false || !s.token || !s.storageState?.cookies?.length) return false;
    if (excludeGameKey && s.gameKey === excludeGameKey) return false;
    const desc = findStudioWxGame(s.gameKey);
    return Boolean(desc?.originalId && desc?.appId);
  });
  if (candidates.length === 0) return null;
  for (const key of MP_ANCHOR_PREFERRED_ORDER) {
    const hit = candidates.find((s) => s.gameKey === key);
    if (hit) return hit;
  }
  return [...candidates].sort((a, b) => Number(b.lastAliveAt || 0) - Number(a.lastAliveAt || 0))[0];
}

function buildWxCookieHeader(storageState) {
  return (Array.isArray(storageState?.cookies) ? storageState.cookies : [])
    .filter((c) => c && /weixin\.qq\.com$/i.test(String(c.domain || '')))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/**
 * 复用任意 1 个存活的同主体微信 MP 锚点会话，通过 `/wxamp/cgi/switchAccount` 切换至目标游戏，
 * 零扫码读取目标游戏真实线上/审核/草稿三态，并在 finally 中严格切回原锚点游戏并持久化最新 Cookie/Token。
 *
 * 合规与防串号守卫：
 *   - 仅执行只读查询（getcodepage），绝不触发任何写操作；
 *   - 严格校验返回 `account_name` 归属目标游戏，串号即 Fail-Closed；
 *   - 上层调用须串行加锁（与 wx-cps / wx-feedback 共享互斥锁），杜绝并发切号冲突。
 */
export async function probeWechatMpViaAnchorSwitch(
  gameKey,
  expectedDisplayName = '',
  {
    browserGetter = null,
    fetchImpl = fetch,
    loadSession = loadMpSession,
    saveSession = saveMpSession,
    markExpired = markMpSessionExpired,
    listSessions = listSavedMpSessions,
  } = {},
) {
  const targetDesc = findStudioWxGame(gameKey);
  if (!targetDesc?.originalId || !targetDesc?.appId) {
    return { ok: false, alive: false, mode: 'anchor_http', reason: `游戏 ${gameKey} 未配置微信原始 ID，无法通过共享锚点查审` };
  }

  const triedAnchors = new Set();
  while (true) {
    const remaining = (listSessions() || []).filter((s) => s && !triedAnchors.has(s.gameKey));
    const anchorMeta = pickAliveMpAnchorSession(gameKey, remaining);
    if (!anchorMeta) {
      return { ok: false, alive: false, mode: 'anchor_http', reason: '本地无可用的存活微信 MP 共享锚点会话' };
    }
    triedAnchors.add(anchorMeta.gameKey);

    const anchor = loadSession(anchorMeta.gameKey);
    const anchorDesc = findStudioWxGame(anchorMeta.gameKey);
    if (!anchor?.token || !anchor?.storageState?.cookies?.length || !anchorDesc?.originalId) {
      continue;
    }

    const ua = normalizeChromeUserAgent(anchor.userAgent);
    let workingState = {
      ...(anchor.storageState || {}),
      cookies: (anchor.storageState.cookies || []).map((c) => ({ ...c })),
    };
    let mpToken = String(anchor.token);
    let switchedAway = false;
    let anchorExpired = false;
    let totalSetCookies = 0;

    const mergeResp = (res) => {
      const sc = typeof res?.headers?.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
      if (sc.length > 0) {
        const merged = mergeSetCookiesIntoStorageState(workingState, sc);
        workingState = merged.storageState;
        totalSetCookies += merged.updatedCount;
      }
    };

    const switchTo = async (username, appid) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14_000);
      try {
        const res = await fetchImpl(
          `https://mp.weixin.qq.com/wxamp/cgi/switchAccount?token=${encodeURIComponent(mpToken)}&lang=zh_CN`,
          {
            method: 'POST',
            headers: {
              Cookie: buildWxCookieHeader(workingState),
              Referer: 'https://mp.weixin.qq.com/',
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': ua,
            },
            body: `username=${encodeURIComponent(username)}&appid=${encodeURIComponent(appid)}`,
            redirect: 'manual',
            signal: controller.signal,
          },
        );
        mergeResp(res);
        if (res.status === 301 || res.status === 302 || res.status === 401 || res.status === 403) {
          return { ok: false, expired: true, reason: `switchAccount 返回 HTTP ${res.status}` };
        }
        const j = await res.json().catch(() => null);
        const ret = Number(j?.ret ?? j?.base_resp?.ret ?? -1);
        if (ret === 200003 || ret === 200040) {
          return { ok: false, expired: true, reason: `微信 MP 锚点登录态已过期 (ret=${ret})` };
        }
        if (ret === 0 && j?.token) {
          mpToken = String(j.token);
          return { ok: true };
        }
        return { ok: false, expired: false, reason: `switchAccount 失败 (ret=${ret})` };
      } finally {
        clearTimeout(timer);
      }
    };

    let tryNextAnchor = false;
    try {
      const sw = await switchTo(targetDesc.originalId, targetDesc.appId);
      if (!sw.ok) {
        if (sw.expired) {
          anchorExpired = true;
          markExpired(anchorMeta.gameKey, sw.reason);
          tryNextAnchor = true;
          continue;
        }
        return { ok: false, alive: false, mode: 'anchor_http', anchorGameKey: anchorMeta.gameKey, reason: sw.reason };
      }
      switchedAway = true;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14_000);
      let apiRes;
      let apiJson = null;
      try {
        apiRes = await fetchImpl(buildWechatCodeDataApiUrl(mpToken), {
          method: 'GET',
          headers: {
            Cookie: buildWxCookieHeader(workingState),
            'User-Agent': ua,
            Referer: buildWechatVersionPageUrl(mpToken),
            'X-Requested-With': 'XMLHttpRequest',
          },
          redirect: 'manual',
          signal: controller.signal,
        });
        mergeResp(apiRes);
        apiJson = await apiRes.json().catch(() => null);
      } finally {
        clearTimeout(timer);
      }

      const parsed = parseWechatMpCodeDataJson(apiJson);
      if (parsed.expired) {
        anchorExpired = true;
        markExpired(anchorMeta.gameKey, parsed.reason);
        tryNextAnchor = true;
        continue;
      }

      if (parsed.needsHeadless && typeof browserGetter === 'function') {
        const browser = await browserGetter();
        const ctx = await browser.newContext({
          storageState: workingState,
          userAgent: ua,
          viewport: { width: 1360, height: 900 },
          locale: 'zh-CN',
        });
        try {
          const page = await ctx.newPage();
          await page.goto(buildWechatVersionPageUrl(mpToken), { waitUntil: 'domcontentloaded', timeout: 25_000 });
          await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
          await waitForWechatVersionPageReady(page, 12_000);
          const auth = await isMpSessionLoggedIn(page);
          if (!auth.ok) {
            if (auth.definiteExpired) {
              anchorExpired = true;
              markExpired(anchorMeta.gameKey, auth.reason);
              tryNextAnchor = true;
              continue;
            }
            return { ok: false, alive: false, transient: true, mode: 'anchor_headless', anchorGameKey: anchorMeta.gameKey, reason: auth.reason };
          }
          if (auth.token) mpToken = auth.token;
          const detected = await detectLoggedInWxGame(page);
          if (detected.matched && detected.matched.gameKey !== gameKey) {
            return {
              ok: false,
              alive: false,
              mode: 'anchor_headless',
              anchorGameKey: anchorMeta.gameKey,
              reason: `共享锚点切换后账号不匹配：期望 ${expectedDisplayName || targetDesc.displayName}，实得 ${detected.matched.displayName}`,
            };
          }
          const snapshot = await scrapeWechatMpVersionPage(page);
          const freshState = await ctx.storageState().catch(() => null);
          if (freshState?.cookies?.length) workingState = freshState;
          if (!snapshot?.session_alive) {
            return { ok: false, alive: false, transient: true, mode: 'anchor_headless', anchorGameKey: anchorMeta.gameKey, reason: '无头页未能读取版本快照' };
          }
          return {
            ok: true,
            alive: true,
            mode: 'anchor_headless',
            anchorGameKey: anchorMeta.gameKey,
            token: mpToken,
            setCookieCount: totalSetCookies,
            cookieTtl: summarizeWxCookieTtl(workingState),
            snapshot,
          };
        } finally {
          await ctx.close().catch(() => {});
        }
      }

      if (!parsed.ok || !parsed.snapshot) {
        return {
          ok: false,
          alive: false,
          transient: !parsed.expired,
          mode: 'anchor_http',
          anchorGameKey: anchorMeta.gameKey,
          reason: parsed.reason || '共享锚点查询版本态失败',
        };
      }

      const snapshot = parsed.snapshot;
      if (snapshot.account_name) {
        const matched = STUDIO_WX_GAMES.find((g) => g.displayName === snapshot.account_name);
        if (matched && matched.gameKey !== gameKey) {
          return {
            ok: false,
            alive: false,
            mode: 'anchor_http',
            anchorGameKey: anchorMeta.gameKey,
            reason: `共享锚点切换后账号不匹配：期望 ${expectedDisplayName || targetDesc.displayName}，实得 ${matched.displayName}`,
          };
        }
      }

      return {
        ok: true,
        alive: true,
        mode: 'anchor_http',
        anchorGameKey: anchorMeta.gameKey,
        token: mpToken,
        setCookieCount: totalSetCookies,
        cookieTtl: summarizeWxCookieTtl(workingState),
        snapshot,
      };
    } catch (err) {
      return {
        ok: false,
        alive: false,
        transient: true,
        mode: 'anchor_http',
        anchorGameKey: anchorMeta.gameKey,
        reason: err instanceof Error ? err.message : String(err),
      };
    } finally {
      if (switchedAway && !anchorExpired) {
        await switchTo(anchorDesc.originalId, anchorDesc.appId).catch(() => {});
      }
      if (!anchorExpired && !tryNextAnchor) {
        const cookieTtl = summarizeWxCookieTtl(workingState);
        saveSession(anchorMeta.gameKey, {
          token: mpToken,
          userAgent: ua,
          storageState: workingState,
          alive: true,
          consecutiveAuthFails: 0,
          lastAliveAt: Date.now(),
          cookieTtlSummary: cookieTtl.summary,
          lastError: '',
        });
      }
    }
  }
}

/**
 * 使用指定游戏已保存的独立 MP Cookie 在无头浏览器中刷新一次会话 & 抓取真实三态。
 * 返回：
 *   - `{ ok: true, alive: true, snapshot, token }`（同时自动把最新 Set-Cookie 回写磁盘保活！）
 *   - `{ ok: false, alive: false, reason }`（未登录或会话已过期）
 */
export async function probeWechatMpSessionHeadless(browser, gameKey, expectedDisplayName = '') {
  const saved = loadMpSession(gameKey);
  if (!saved || !saved.token || !saved.storageState) {
    return { ok: false, alive: false, mode: 'headless', reason: '本地尚未保存该游戏的微信 MP 登录会话' };
  }
  // 严格复用登录时的同一 Chrome User-Agent，避免 HeadlessChrome UA 与微信 ua_id Cookie 冲突触发风控踢下线！
  const ua = normalizeChromeUserAgent(saved.userAgent);
  const ctx = await browser.newContext({
    storageState: saved.storageState,
    userAgent: ua,
    viewport: { width: 1360, height: 900 },
    locale: 'zh-CN',
  });
  let setCookieCount = 0;
  try {
    const page = await ctx.newPage();
    page.on('response', async (resp) => {
      try {
        if (!resp.url().includes('mp.weixin.qq.com')) return;
        const allH = await resp.headersArray().catch(() => []);
        const scCnt = allH.filter((h) => String(h.name || '').toLowerCase() === 'set-cookie').length;
        if (scCnt > 0) setCookieCount += scCnt;
      } catch {}
    });

    const targetUrl = buildWechatVersionPageUrl(saved.token);
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    await waitForWechatVersionPageReady(page, 12_000);

    let auth = await isMpSessionLoggedIn(page);
    // 遇到一次非明确登录页的临时抖动时，原地重试一次避免误杀仍有效的 Cookie
    if (!auth.ok && !auth.definiteExpired) {
      await page.waitForTimeout(2000);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
      await page.waitForLoadState('networkidle', { timeout: 6_000 }).catch(() => {});
      await waitForWechatVersionPageReady(page, 10_000);
      auth = await isMpSessionLoggedIn(page);
    }

    if (!auth.ok) {
      const fails = Number(saved.consecutiveAuthFails || 0) + 1;
      if (auth.definiteExpired || fails >= 2) {
        markMpSessionExpired(gameKey, auth.reason);
        return { ok: false, alive: false, reason: auth.reason };
      }
      saveMpSession(gameKey, { consecutiveAuthFails: fails, lastError: auth.reason });
      return { ok: false, alive: true, transient: true, reason: `疑似临时抖动(${fails}/2): ${auth.reason}` };
    }

    // 校验防串号：确认页面确实是目标游戏
    const detected = await detectLoggedInWxGame(page);
    if (expectedDisplayName && detected.matched && detected.matched.gameKey !== gameKey) {
      const err = `MP 会话账号不匹配：期望 ${expectedDisplayName}，实得 ${detected.matched.displayName}`;
      markMpSessionExpired(gameKey, err);
      return { ok: false, alive: false, reason: err };
    }

    const snapshot = await scrapeWechatMpVersionPage(page);
    const freshState = await ctx.storageState();
    const cookieTtl = summarizeWxCookieTtl(freshState);

    saveMpSession(gameKey, {
      displayName: expectedDisplayName || detected.accountName || saved.displayName,
      token: auth.token,
      userAgent: ua,
      storageState: freshState,
      alive: true,
      consecutiveAuthFails: 0,
      lastAliveAt: Date.now(),
      lastProbeMode: 'headless',
      lastSetCookieRefreshes: setCookieCount,
      cookieTtlSummary: cookieTtl.summary,
      lastError: '',
      lastSnapshot: snapshot,
    });

    return {
      ok: true,
      alive: true,
      mode: 'headless',
      token: auth.token,
      setCookieCount,
      cookieTtl,
      snapshot,
    };
  } catch (err) {
    return {
      ok: false,
      alive: saved.alive !== false,
      transient: true,
      reason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}

/**
 * 复用本地已持久化的独立微信 MP 会话（wx-mp-sessions/<gameKey>.json），零扫码巡检「小游戏备案&发布流程指引」四项门禁进度，
 * 并顺带回写最新 Set-Cookie 维持 Token 保活（绝不绕过登录或触发非法抓包）。
 */
export async function probeWechatMpFilingHeadless(browser, gameKey, expectedDisplayName = '') {
  const saved = loadMpSession(gameKey);
  if (!saved || !saved.token || !saved.storageState) {
    return { ok: false, alive: false, reason: '本地尚未保存该游戏的微信 MP 登录会话（请先运行 --wx-login 扫码绑定一次）' };
  }
  const ua = normalizeChromeUserAgent(saved.userAgent);
  const ctx = await browser.newContext({
    storageState: saved.storageState,
    userAgent: ua,
    viewport: { width: 1360, height: 900 },
    locale: 'zh-CN',
  });
  let setCookieCount = 0;
  try {
    const page = await ctx.newPage();
    page.on('response', (resp) => {
      try {
        if (resp.url().includes('mp.weixin.qq.com') && resp.headers()['set-cookie']) {
          setCookieCount++;
        }
      } catch {}
    });

    const targetUrl = buildWechatFilingGuideUrl(saved.token);
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 });
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    await page
      .waitForFunction(
        () => {
          const txt = document.body?.innerText || '';
          return /小游戏备案|资质提交|请先设置小程序类目|扫码登录|登录超时/.test(txt);
        },
        { timeout: 10_000 },
      )
      .catch(() => {});
    await page.waitForTimeout(600);

    const auth = await isMpSessionLoggedIn(page);
    if (!auth.ok) {
      if (auth.definiteExpired) markMpSessionExpired(gameKey, auth.reason);
      return { ok: false, alive: false, reason: auth.reason };
    }

    const detected = await detectLoggedInWxGame(page);
    if (expectedDisplayName && detected.matched && detected.matched.gameKey !== gameKey) {
      const err = `MP 会话账号不匹配：期望 ${expectedDisplayName}，实得 ${detected.matched.displayName}`;
      markMpSessionExpired(gameKey, err);
      return { ok: false, alive: false, reason: err };
    }

    const bodyText = await page.evaluate(() => (document.body?.innerText || '').replace(/\r/g, ''));
    const filing = parseWechatFilingGuideText(bodyText);
    const freshState = await ctx.storageState();
    const cookieTtl = summarizeWxCookieTtl(freshState);

    saveMpSession(gameKey, {
      displayName: expectedDisplayName || detected.accountName || saved.displayName,
      token: auth.token,
      userAgent: ua,
      storageState: freshState,
      alive: true,
      consecutiveAuthFails: 0,
      lastAliveAt: Date.now(),
      lastSetCookieRefreshes: setCookieCount,
      cookieTtlSummary: cookieTtl.summary,
      lastError: '',
      lastFilingSnapshot: { ...filing, checkedAt: Date.now() },
    });

    return {
      ok: true,
      alive: true,
      token: auth.token,
      setCookieCount,
      cookieTtl,
      filing,
    };
  } catch (err) {
    return {
      ok: false,
      alive: saved.alive !== false,
      transient: true,
      reason: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await ctx.close().catch(() => {});
  }
}
