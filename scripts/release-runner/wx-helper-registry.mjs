/**
 * 腾讯官方「微信小游戏开发者助手」(@weadmin/minigame-helper) 全矩阵 16 款小游戏适配器
 *
 * 实证机制（@weadmin/minigame-helper@0.1.53）：
 *   1. 在常开 Mac 上只需扫码登录一次，腾讯官方会把全局登录态加密持久化到 macOS 钥匙串
 *      （Keychain service: `weixin-minigame-helper`），进程重启与电脑重启后自动续用；
 *   2. 只要当前微信号是工作室 16 款小游戏的管理员/开发者，本模块为每款游戏在
 *      `~/.config/luckygua-release-runner/wx-workspaces/<gameKey>` 维护独立隔离的
 *      `project.config.json`（精确锁定 `appid`，零仓库污染、防串号）；
 *   3. 手机端在幸运呱管理小程序点「提交微信审核 / 刷新进度」时，Runner 自动按需拉起目标游戏的
 *      官方 workspace 服务（~1.2s），凭 Keychain 全局登录态自动认证，调用腾讯官方 CGI：
 *      - `get_app_info`：断言 `appid === 目标游戏 AppID`（防串号硬守卫）
 *      - `get_dev_version_list`：零扫码读取最新开发/体验版列表与 `version_key`
 *      - `submit_version_by_agent`：腾讯官方 Agent 代理提审（零摄像头二次扫码、~2 秒完成）
 *      - `initialize_progress`：零扫码同步审核状态与进度
 *      用完后自动回收临时子进程（仅保留 1 个锚点保活，节省内存）。
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const WORKSPACE_ROOT = path.join(os.homedir(), '.config', 'luckygua-release-runner', 'wx-workspaces');

export const STUDIO_WX_GAMES = [
  {
    gameKey: 'petTower',
    displayName: '灵宠消消塔',
    appId: 'wx53b03390106eff65',
    originalId: 'gh_8250ac79325d',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    appId: 'wxde332003e4d0ef23',
    originalId: 'gh_8083af22f2dc',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'huahua',
    displayName: '花花妙屋',
    appId: 'wx67b4d58810df8bba',
    originalId: 'gh_13c6f1f6036f',
    engine: 'PixiJS',
    networkType: 1,
  },
  {
    gameKey: 'hotpot',
    displayName: '别捞水果',
    appId: 'wxe56f9e1228fd4b5b',
    originalId: 'gh_497e747c4409',
    engine: 'PixiJS',
    networkType: 1,
  },
  {
    gameKey: 'wujin_wenzhang',
    displayName: '无尽纹章',
    appId: 'wx66bc130bc0543621',
    originalId: 'gh_2dbb1bc76a7f',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'caizhu',
    displayName: '彩珠五连',
    appId: 'wx19255301c4f7232e',
    originalId: 'gh_4c5d655f67e8',
    engine: 'PixiJS',
    networkType: 1,
  },
  {
    gameKey: 'jiancai',
    displayName: '扫荡菜场',
    appId: 'wx41ac821080ff87f9',
    originalId: 'gh_189b815a6a19',
    engine: 'PixiJS',
    networkType: 1,
  },
  {
    gameKey: 'cunkou',
    displayName: '村口大战外星人',
    appId: 'wx4afec790790030e8',
    originalId: 'gh_8452aecadf17',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'blackrosa',
    displayName: '墨字防线',
    appId: 'wxad27f529c95e582c',
    originalId: 'gh_dcdfbd1c2f69',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'duanju',
    displayName: '翻盘女王',
    appId: 'wx0a212a8e12191122',
    originalId: 'gh_e4ade05d4ef7',
    engine: 'PixiJS',
    networkType: 1,
  },
  {
    gameKey: 'mohuo',
    displayName: '刷宝大侠',
    appId: 'wx4a84339b407db603',
    originalId: 'gh_e3b08a1ea03b',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'mori',
    displayName: '末日囤货狂',
    appId: 'wx06d4ac75bc87dec2',
    originalId: 'gh_e23fa38560ed',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'dresssort',
    displayName: '一裙又一裙',
    appId: 'wxd7e8bab5c9f43673',
    originalId: 'gh_af8d9ff9d9fd',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'songjiang',
    displayName: '营救宋江',
    appId: 'wxe1acde0de051578b',
    originalId: 'gh_7c312523e111',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'naiyou',
    displayName: '奶油捏捏消',
    appId: 'wxea7d98de649f5f58',
    originalId: 'gh_05bdaf834c71',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'sanguozc',
    displayName: '三国占城令',
    appId: 'wxd2971652f7d2f1ea',
    originalId: '',
    engine: 'Unity',
    networkType: 1,
  },
  {
    gameKey: 'train',
    displayName: '无限列车守则',
    appId: 'wx2d10f756ca7074ea',
    originalId: 'gh_da652fb07f8a',
    engine: 'Unity',
    networkType: 1,
  },
];

export function findStudioWxGame(gameKeyOrAppId) {
  const key = String(gameKeyOrAppId || '').trim();
  if (!key) return null;
  return (
    STUDIO_WX_GAMES.find(
      (g) => g.gameKey === key || g.appId === key || g.displayName === key || g.originalId === key,
    ) || null
  );
}

/**
 * 为任意游戏生成或复用完全隔离的官方 minigame-helper workspace 目录：
 *   ~/.config/luckygua-release-runner/wx-workspaces/<gameKey>
 * 强制写入精确 `appid` 到 `project.config.json`，彻底杜绝：
 *   1. 游戏代码仓被 `.weixin-minigame-helper/` 污染；
 *   2. 某些构建目录缺少 `project.config.json` 导致串号到上一款游戏。
 */
export function resolveWxHelperWorkspace(gameKeyOrAppId) {
  const entry = findStudioWxGame(gameKeyOrAppId);
  if (!entry) return null;
  const wsDir = path.join(WORKSPACE_ROOT, entry.gameKey);
  fs.mkdirSync(wsDir, { recursive: true });

  const gameJsonPath = path.join(wsDir, 'game.json');
  if (!fs.existsSync(gameJsonPath)) {
    fs.writeFileSync(
      gameJsonPath,
      JSON.stringify({ deviceOrientation: 'portrait', networkTimeout: { request: 10000 } }, null, 2),
      'utf-8',
    );
  }
  const gameJsPath = path.join(wsDir, 'game.js');
  if (!fs.existsSync(gameJsPath)) {
    fs.writeFileSync(gameJsPath, '// LuckyGua WeChat minigame-helper isolated workspace\n', 'utf-8');
  }

  // 每次都校验 project.config.json 的 appid 严格一致
  const projCfgPath = path.join(wsDir, 'project.config.json');
  let needWriteCfg = true;
  if (fs.existsSync(projCfgPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(projCfgPath, 'utf-8'));
      if (existing.appid === entry.appId && existing.compileType === 'game') {
        needWriteCfg = false;
      }
    } catch {}
  }
  if (needWriteCfg) {
    fs.writeFileSync(
      projCfgPath,
      JSON.stringify({ appid: entry.appId, projectname: entry.gameKey, compileType: 'game' }, null, 2),
      'utf-8',
    );
  }

  return { ...entry, workspaceDir: wsDir };
}

function resolveMinigameHelperBin() {
  const candidates = [
    process.env.MINIGAME_HELPER_BIN,
    '/Users/huyi/.nvm/versions/node/v20.20.0/bin/minigame-helper',
    '/opt/homebrew/bin/minigame-helper',
    '/usr/local/bin/minigame-helper',
    'minigame-helper',
  ].filter(Boolean);
  for (const c of candidates) {
    if (c === 'minigame-helper' || fs.existsSync(c)) return c;
  }
  return 'minigame-helper';
}

export async function runMinigameHelper(args, timeoutMs = 25_000) {
  const bin = resolveMinigameHelperBin();
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: timeoutMs,
      env: { ...process.env, MINIGAME_HELPER_DISABLE_AUTO_UPDATE: '1' },
      maxBuffer: 8 * 1024 * 1024,
    });
    const raw = (stdout || '').trim();
    if (!raw) return { ok: true, data: {}, stderr: (stderr || '').trim() };
    try {
      return { ok: true, data: JSON.parse(raw), stderr: (stderr || '').trim() };
    } catch {
      return { ok: true, data: { raw }, stderr: (stderr || '').trim() };
    }
  } catch (err) {
    const stdout = String(err?.stdout || '').trim();
    const stderr = String(err?.stderr || '').trim();
    let parsed = null;
    if (stdout) {
      try {
        parsed = JSON.parse(stdout);
      } catch {}
    }
    return {
      ok: false,
      data: parsed,
      error: (parsed && (parsed.message || parsed.error)) || stderr || err?.message || String(err),
    };
  }
}

export async function openWxHelperOnboarding(gameKeyOrAppId) {
  const resolved = resolveWxHelperWorkspace(gameKeyOrAppId);
  if (!resolved) {
    throw new Error(`未找到游戏配置: ${gameKeyOrAppId}`);
  }
  const res = await runMinigameHelper(
    ['onboarding', 'open', '--workspace', resolved.workspaceDir, '--platform', 'skill'],
    15_000,
  );
  if (!res.ok || !res.data?.url) {
    throw new Error(`启动官方小游戏助手面板失败 (${resolved.displayName}): ${res.error || 'unknown'}`);
  }
  return {
    ...resolved,
    url: res.data.url,
    loginStatus: res.data?.state?.login?.status || 'pending',
    boundAppId: res.data?.state?.login?.account?.appid || '',
  };
}

export async function stopWxHelperWorkspace(workspaceDir) {
  if (!workspaceDir) return;
  await runMinigameHelper(['stop', '--workspace', workspaceDir], 8000).catch(() => {});
}

export async function getWxHelperStatus(gameKeyOrAppId, { autoStart = false, stopAfter = false } = {}) {
  const resolved = resolveWxHelperWorkspace(gameKeyOrAppId);
  if (!resolved) {
    return { resolved: null, running: false, loggedIn: false, matchedAppId: false, port: null, onboardingUrl: '' };
  }
  let st = await runMinigameHelper(['status', '--workspace', resolved.workspaceDir], 8000);
  let running = Boolean(st.ok && st.data?.running);
  let startedByUs = false;

  if (!running && autoStart) {
    await openWxHelperOnboarding(resolved.gameKey).catch(() => null);
    startedByUs = true;
    st = await runMinigameHelper(['status', '--workspace', resolved.workspaceDir], 8000);
    running = Boolean(st.ok && st.data?.running);
  }

  const port = st.data?.port || null;
  const onboardingUrl = st.data?.onboardingUrl || '';
  if (!running) {
    return { resolved, running: false, loggedIn: false, matchedAppId: false, port, onboardingUrl };
  }

  try {
    // 实调 get_app_info 验证 Keychain 全局登录态对目标 AppID 真实有效
    const appRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', resolved.workspaceDir, '--params', JSON.stringify({ action: 'get_app_info' })],
      12_000,
    );
    const loggedIn = Boolean(appRes.ok && appRes.data?.success && appRes.data?.appid);
    const boundAppId = String(appRes.data?.appid || '').trim();
    const boundName = String(appRes.data?.appname || '').trim();
    const account = appRes.data?.account || null;
    const matchedAppId = Boolean(loggedIn && (!resolved.appId || boundAppId === resolved.appId));

    return {
      resolved,
      running,
      loggedIn,
      matchedAppId,
      boundAppId,
      boundName,
      account,
      port,
      onboardingUrl,
      error: loggedIn ? (matchedAppId ? '' : `AppID 不匹配: 期望 ${resolved.appId}，实得 ${boundAppId}`) : appRes.error || '登录态未激活或已过期',
    };
  } finally {
    if (startedByUs && stopAfter) {
      await stopWxHelperWorkspace(resolved.workspaceDir);
    }
  }
}

/**
 * 按需拉起指定游戏的官方 minigame-helper 会话并校验 AppID，执行完成后自动回收临时进程。
 * 只要 Mac 钥匙串的全局微信登录态仍有效，16 款游戏全部免扫码、即调即用。
 */
export async function withWxHelperSession(gameKeyOrAppId, fn, { keepRunning = false } = {}) {
  const resolved = resolveWxHelperWorkspace(gameKeyOrAppId);
  if (!resolved) {
    return {
      available: false,
      failureCode: 'not_found',
      reason: `未在 16 款工作室小游戏清单中找到 ${gameKeyOrAppId}`,
    };
  }

  const pre = await runMinigameHelper(['status', '--workspace', resolved.workspaceDir], 6000);
  const wasRunning = Boolean(pre.ok && pre.data?.running);
  let startedByUs = false;

  if (!wasRunning) {
    try {
      await openWxHelperOnboarding(resolved.gameKey);
      startedByUs = true;
    } catch (err) {
      return {
        available: false,
        failureCode: 'service_unavailable',
        reason: err?.message || '启动腾讯官方小游戏助手服务失败',
      };
    }
  }

  try {
    const st = await getWxHelperStatus(resolved.gameKey);
    if (!st.running || !st.loggedIn || !st.matchedAppId) {
      const failureCode = !st.running ? 'service_unavailable' : (!st.loggedIn ? 'login_expired' : 'mismatch');
      return {
        available: false,
        failureCode,
        reason: !st.running
          ? `本机腾讯官方助手服务未运行（${resolved.displayName}）`
          : st.loggedIn
            ? `账号 AppID 不匹配：期望 ${resolved.displayName}(${resolved.appId})，实得 ${st.boundName}(${st.boundAppId})`
            : `本机腾讯官方助手全局登录态未激活或已过期（请在 Mac 执行 node scripts/release-runner/bind-wx-games.mjs login 扫一次码即可恢复全部 16 款游戏）`,
      };
    }
    return await fn({ resolved, ws: resolved.workspaceDir, status: st });
  } finally {
    if (startedByUs && !keepRunning) {
      await stopWxHelperWorkspace(resolved.workspaceDir);
    }
  }
}

// CLI exit 0 仅表示进程正常结束；空输出、非 JSON、业务拒绝均不构成成功。
function helperSucceeded(res) {
  const data = res?.data;
  return res?.ok === true && data?.success === true && !data.skipped && !data.error &&
    [data.errcode, data.errCode, data.ret, data.code].every((code) => code === undefined || code === 0 || code === '0');
}

export function exactWxVersion(value) {
  if (typeof value !== 'string') return '';
  return /^v?(\d+(?:\.\d+)+(?:-[a-z0-9]+(?:[.-][a-z0-9]+)*)?)$/i.exec(value.trim())?.[1] || '';
}

export function wxJobTarget(job) {
  const target = exactWxVersion(job.version);
  const other = job.options?.target_version;
  return other && exactWxVersion(other) !== target ? '' : target;
}

const HELPER_SOURCE = { sync_source: 'wx_helper', session_alive: false };
const SYNC_ERRORS = {
  unavailable: '微信官方助手不可用，未获取开发版本',
  login_expired: '微信官方助手登录态已过期（约24小时需续期），请在 Mac 浏览器打开 http://localhost.weixin.qq.com:18081/onboarding 扫一次码恢复',
  service_unavailable: 'Mac 微信官方助手服务未启动或启动失败，请检查本机发版执行器',
  not_found: '未在工作室微信游戏清单中找到目标游戏，未获取开发版本',
  mismatch: '微信官方助手应用与目标不一致',
  rejected: '微信官方助手未确认开发版本查询成功',
  empty: '微信官方助手未返回有效开发版本列表',
};
const AUDIT_ERRORS = {
  unavailable: '微信官方助手不可用，未提审',
  login_expired: '微信官方助手登录态已过期（约24小时需续期），请在 Mac 打开 http://localhost.weixin.qq.com:18081/onboarding 扫一次码后重试，未提审',
  service_unavailable: 'Mac 微信官方助手服务未启动或启动失败，请检查本机发版执行器后重试，未提审',
  not_found: '未在工作室微信游戏配置中找到目标游戏，未提审',
  mismatch: '微信官方助手绑定的应用与目标游戏不一致，已拦截未提审',
};

// 不透传 CLI 的 stdout/stderr、命令参数或异常文本；仅返回白名单化且可行动的明确中文原因。
export function wxHelperFailureSnapshot(result) {
  const error = Object.hasOwn(SYNC_ERRORS, result?.failureCode) ? SYNC_ERRORS[result.failureCode] : SYNC_ERRORS.unavailable;
  return { ...HELPER_SOURCE, error };
}

export function wxHelperAuditFailureMessage(result) {
  if (typeof result?.error === 'string' && result.error.trim()) {
    return result.error.trim();
  }
  return Object.hasOwn(AUDIT_ERRORS, result?.failureCode) ? AUDIT_ERRORS[result.failureCode] : AUDIT_ERRORS.unavailable;
}

function readDevVersions(res) {
  const list = res?.data?.list;
  // get_dev_version_list 另有仅包含 list 的返回格式。只在该只读接口接受，
  // 要求每项具备上传时间和非空版本标识；不能把缺省 success 推广到写操作。
  const bareList = res?.ok === true && Array.isArray(list) && Object.keys(res.data).length === 1 &&
    list.every(item => Number.isFinite(item?.submit_time) && item.submit_time > 0 &&
      typeof item.version_key === 'string' && item.version_key.trim().length > 0);
  if (!helperSucceeded(res) && !bareList) return { failureCode: 'rejected' };
  if (!Array.isArray(list) || !list.length || !list.every((d) => exactWxVersion(d?.user_version))) {
    return { failureCode: 'empty' };
  }
  return { list: sortDevListBySemverDesc(list) };
}

export function selectWxAuditDraft(devRes, version) {
  const target = exactWxVersion(version);
  if (!target) return { error: '缺少明确的微信提审目标版本' };
  const { list, failureCode } = readDevVersions(devRes);
  if (!list) return { error: SYNC_ERRORS[failureCode] };
  const matches = list.filter((d) => exactWxVersion(d.user_version) === target);
  if (matches.length !== 1) return { error: `微信开发版 v${target} 不存在或匹配多条记录` };
  const [matched] = matches;
  if (typeof matched.version_key !== 'string' || !matched.version_key.trim() ||
      matched.version_key.trim() !== matched.version_key ||
      list.some((d) => d !== matched && String(d.version_key ?? '').trim() === matched.version_key)) {
    return { error: '微信开发版标识缺失或不唯一' };
  }
  return { matched, target };
}

function formatHelperUnixSec(sec) {
  const n = Number(sec || 0);
  if (!Number.isFinite(n) || n <= 0) return '';
  const d = new Date(n * 1000 + 8 * 3600_000);
  const pad = (v) => String(v).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

function sortDevListBySemverDesc(list) {
  const parseSemver = (v) => {
    const m = String(v || '').trim().match(/^v?(\d+\.\d+(?:\.\d+)*)/i);
    return m ? m[1].split('.').map((n) => Number(n) || 0) : [];
  };
  return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
    const pa = parseSemver(a?.user_version);
    const pb = parseSemver(b?.user_version);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const d = (pb[i] || 0) - (pa[i] || 0);
      if (d !== 0) return d;
    }
    const suffix = (d) => exactWxVersion(d.user_version).split('-').slice(1).join('-');
    const sa = suffix(a);
    const sb = suffix(b);
    if (sa !== sb) return !sa ? -1 : !sb ? 1 : sb.localeCompare(sa, 'en', { numeric: true });
    return Number(b.upload_time || b.submit_time || b.create_time || 0) - Number(a.upload_time || a.submit_time || a.create_time || 0);
  });
}

export function wxHelperVersionResult(devRes, resolved, accountName = resolved.displayName) {
  const { list, failureCode } = readDevVersions(devRes);
  if (!list) return { available: true, ok: false, failureCode, error: SYNC_ERRORS[failureCode] };
  const draftVersions = list.slice(0, 8).map((d) => ({
    version: exactWxVersion(d.user_version),
    desc: String(d.desc || '').trim().slice(0, 180),
    submit_time: formatHelperUnixSec(d.submit_time || d.upload_time || d.create_time),
  }));
  const expVersion = draftVersions[0].version;
  return {
    available: true,
    ok: true,
    gameKey: resolved.gameKey,
    displayName: resolved.displayName,
    account_name: accountName,
    step_text: `微信官方助手已同步最新开发版 v${expVersion}（共 ${list.length} 个草稿）`,
    live_snapshot: { ...HELPER_SOURCE, account_name: accountName, exp_version: expVersion, draft_versions: draftVersions },
  };
}

/**
 * 零扫码同步单款微信小游戏开发版列表与账号基础信息（复用 Mac Keychain 1 次全局登录，覆盖全部 16 款游戏）。
 */
export async function syncWechatStatusViaHelper(job, { keepRunning = false } = {}) {
  const key = typeof job === 'string' ? job : job?.game_key || job?.app_id;
  return withWxHelperSession(
    key,
    async ({ resolved, ws, status }) => {
      if (job?.app_id && job.app_id !== resolved.appId) {
        return { available: false, ok: false, failureCode: 'mismatch' };
      }
      const devRes = await runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_dev_version_list' })],
        15_000,
      );
      const result = wxHelperVersionResult(devRes, resolved, status.boundName || resolved.displayName);
      return { ...result, first_release_at: Number(status.account?.first_release_at || 0) };
    },
    { keepRunning },
  );
}

/**
 * 只同步已接入经分的游戏，不上报本机训练项目。
 */
export async function syncAllStudioGamesViaHelper({
  targetGameKey = '', onGameSynced, onGameFailed, shouldAbort, syncGame = syncWechatStatusViaHelper,
} = {}) {
  const list = targetGameKey
    ? STUDIO_WX_GAMES.filter((g) => g.gameKey === targetGameKey || g.appId === targetGameKey)
    : STUDIO_WX_GAMES.filter(g => g.gameKey !== 'train' && Boolean(g.appId));
  const results = [];
  let fetched = 0;
  let failed = 0;
  let reportFailed = 0;

  for (const g of list) {
    if (shouldAbort && shouldAbort()) break;
    let res;
    try {
      res = await syncGame(g.gameKey);
    } catch {
      res = null;
    }
    const snap = res?.live_snapshot;
    const valid = res?.available === true && res.ok === true && res.gameKey === g.gameKey &&
      snap?.sync_source === 'wx_helper' && snap.session_alive === false && !snap.error &&
      Boolean(exactWxVersion(snap.exp_version)) && snap.draft_versions?.[0]?.version === snap.exp_version;
    if (valid) fetched++;
    const item = valid ? res : {
      gameKey: g.gameKey, displayName: g.displayName, ok: false, live_snapshot: wxHelperFailureSnapshot(res),
    };
    try {
      const ack = await (valid ? onGameSynced : onGameFailed)?.(item);
      if (ack?.ok !== true || (ack.snapshot?.game_key && ack.snapshot.game_key !== g.gameKey)) reportFailed++;
      else if (valid) {
        results.push(item);
        continue;
      }
    } catch {
      reportFailed++;
    }
    failed++;
  }

  return { fetched, synced: results.length, failed, reportFailed, results };
}

// 写请求发出后，除明确未发送外，不能把回执缺失当作可重试失败。
export function wxAuditReceipt(res, version) {
  const target = exactWxVersion(version);
  const actual = exactWxVersion(res?.data?.actual_user_version);
  if (res?.ok === true && res.data?.skipped === true && res.data.success !== true && !actual) {
    return { available: true, ok: false, error: '官方助手未通过提审前置校验，未提交' };
  }
  if (!helperSucceeded(res) || !target || target !== actual) {
    return {
      available: true, ok: false, needs_review: true,
      error: actual && target !== actual ? `微信提审回执版本 v${actual} 与目标不一致` : '微信提审未取得明确的目标版本回执',
    };
  }
  return {
    available: true,
    ok: true,
    actual_user_version: actual,
    step_text: `微信官方助手已确认提交 v${actual} 审核`,
    live_snapshot: { ...HELPER_SOURCE, exp_version: actual, audit_version: actual },
  };
}

// 只认平台回读数据。当前 MP 抓取器没有明确的灰度比例和审核区空态字段；
// 不用输入比例、空对象或某个按钮消失代替这些证据。
export function wxWriteProgress(job, before, after, receipt) {
  const target = wxJobTarget(job);
  const review = (error) => ({
    status: 'needs_review',
    step_text: '微信操作结果待人工核实，请勿重复执行',
    error_message: error,
    qr_image_data_url: null,
    scan_hint: '',
  });
  const success = (text) => ({
    status: 'succeeded', step_text: text, live_snapshot: after, qr_image_data_url: null, scan_hint: '',
  });
  if (!target) return review('微信操作目标版本缺失或不一致');
  if (job.action === 'submit_audit') {
    if (receipt?.ok === true && !receipt.needs_review && exactWxVersion(receipt.actual_user_version) === target &&
        after?.sync_source === 'wx_helper' && after.session_alive === false && exactWxVersion(after.audit_version) === target) {
      return success(receipt.step_text);
    }
    return review(receipt?.error || '微信提审回执缺失或超时');
  }
  if (!after || after.session_alive !== true || after.sync_source === 'wx_helper' || after.error) {
    return review('微信操作后未能取得有效的版本管理快照');
  }
  const online = exactWxVersion(after.online_version);
  if (job.action === 'rollback') {
    const old = exactWxVersion(before?.online_version);
    return old && old !== target && online === target
      ? success(`微信线上版本已回退至 v${target}`)
      : review(`未确认线上版本已回退至 v${target}`);
  }
  if (exactWxVersion(before?.audit_version) !== target) return review('原审核版本与目标不符');
  if (job.action === 'undo_audit') {
    return after.audit_empty === true && !after.audit_version && !after.audit_status_label && online !== target
      ? success(`微信 v${target} 已撤回审核`)
      : review('未取得审核区已清空的明确证据');
  }
  if (job.action === 'publish_gray') {
    const pct = job.options?.gray_percent;
    return Number.isInteger(pct) && pct > 0 && pct < 100 && after.gray_percent === pct &&
      exactWxVersion(after.gray_version) === target
      ? success(`微信 v${target} 已开启 ${pct}% 灰度发布`)
      : review(`未确认微信 v${target} 的实际灰度比例`);
  }
  if (job.action === 'publish_full' && online === target && !after.audit_version &&
      !after.audit_status_label && !after.gray_version && !after.gray_percent) {
    return success(`微信 v${target} 已全量发布上线`);
  }
  return review(`未确认微信线上版本已全量切换至 v${target}`);
}

/**
 * 零扫码直接提交微信小游戏审核（通过腾讯官方 @weadmin/minigame-helper submit_version_by_agent）。
 *
 * 实证修复保留：
 *   @weadmin/minigame-helper 为单次「新游上线向导」设计，提交成功后会在本地 onboarding.json 持久化
 *   `versionReviewSubmission = { awaitingPlatform: true, previousStatus: 3 }`；已上线老游戏下一次提审时，
 *   服务端返回 versionSubmitState=3 === previousStatus，helper 会误锁死并返回 skipped=true。
 *   因此在保留全部严格目标版本/AppID/回执验真门禁的前提下，每次提审前清理本地陈旧向导态（不动 Keychain 登录态），
 *   再基于微信服务端实时返回的 get_app_info / get_privacy_agreement 同步向导步并调用 submit_version_by_agent。
 */
export async function submitWechatAuditViaHelper(job, { dryRun = false } = {}) {
  if (!wxJobTarget(job)) {
    return { available: false, ok: false, error: '微信提审目标版本缺失或不一致' };
  }
  return withWxHelperSession(job.game_key || job.app_id, async ({ resolved, ws, status }) => {
    if (!dryRun) {
      // 清空本地陈旧向导状态（不动 macOS 钥匙串全局登录态），防止已上线老游戏残留 awaitingPlatform=true 锁死后续提审
      const resetRes = await runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'reset_onboarding' })],
        10_000,
      );
      if (!resetRes.ok) {
        console.warn(`[wx-helper] reset_onboarding warn (${resolved.gameKey}): ${resetRes.error || 'unknown'}`);
      }
    }

    const appRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_app_info' })],
      12_000,
    );
    const boundAppId = String(appRes.data?.appid || '').trim();
    if (!helperSucceeded(appRes) || boundAppId !== resolved.appId || (job.app_id && job.app_id !== boundAppId)) {
      return {
        available: true,
        ok: false,
        error: '微信官方助手未能确认目标应用身份，未提审',
      };
    }

    // 2. 拉取微信服务端实时开发版列表 + 真实审核状态 + 隐私指引 + 玩法类型（全部以服务端真实状态为准）
    const [devRes, initRes, privRes, introRes] = await Promise.all([
      runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_dev_version_list' })],
        15_000,
      ),
      runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'initialize_progress' })],
        15_000,
      ),
      runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_privacy_agreement' })],
        15_000,
      ),
      runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_game_intro' })],
        15_000,
      ),
    ]);

    const { matched, error } = selectWxAuditDraft(devRes, job.version);
    if (!matched) return { available: true, ok: false, error };
    const state = initRes.data?.versionSubmitState;
    if (![initRes, privRes, introRes].every(helperSucceeded) || ![0, 1, 2, 3, 4, '0', '1', '2', '3', '4'].includes(state)) {
      return { available: true, ok: false, error: '微信未提供完整审核状态，未提审。请前往微信公众平台「版本管理」核对并办理' };
    }
    const liveSubmitState = Number(state);
    if (liveSubmitState === 2) {
      return {
        available: true,
        ok: false,
        error: `微信服务端当前确实有版本审核中（versionSubmitState=2），请在小程序助手查看或撤回后再重试`,
      };
    }

    const account = appRes.data?.account || status?.account || {};
    const hasPlatformGameInfo = Boolean(
      account.appname &&
        (Number(account.first_release_at || 0) > 0 ||
          Number(initRes.data?.gameIntroSubmitState || 0) >= 3 ||
          Number(account.category_2_id || 0) > 0),
    );
    const hasPrivacyDraft = Boolean(privRes.ok && privRes.data?.success && privRes.data?.draft);

    const updateDesc =
      String(job.description || '').trim() ||
      String(matched.desc || '').trim() ||
      `v${matched.user_version} 版本功能优化与体验提升`;
    const resolvedNetworkType = Number(introRes.data?.lastNetworkType || resolved.networkType || 1);
    const submitParams = {
      action: 'submit_version_by_agent',
      version_key: matched.version_key,
      version_update_desc: updateDesc.slice(0, 120),
      game_engine: resolved.engine || 'Unity',
      network_type: resolvedNetworkType,
    };

    if (dryRun) {
      return {
        available: true,
        ok: true,
        dry_run: true,
        boundAppId,
        liveSubmitState,
        matchedVersion: matched.user_version,
        hasPrivacyDraft,
        hasPlatformGameInfo,
        resolvedNetworkType,
      };
    }

    // 3. 依据微信服务端真实记录回填本地向导前置条件并进入提审步（避免 reset 后或首次运行被 helper 本地向导 skipped 拦截）
    const patch = {
      ageRatingStatus: 'done',
      versionReviewNoticeViewed: true,
    };
    if (hasPrivacyDraft) {
      patch.privacyStatus = 'configured';
    }
    if (hasPlatformGameInfo) {
      patch.steps = {
        'game-info': {
          status: 'done',
          note: '已根据微信平台真实记录同步游戏信息',
        },
      };
      patch.fields = {};
      if (account.category_2_name) {
        patch.fields.qualificationSecondCategory = { value: String(account.category_2_name) };
      }
      if (account.category_3_name) {
        patch.fields.qualificationThirdCategory = { value: String(account.category_3_name) };
      }
    }
    const saveRes = await runMinigameHelper(
      ['onboarding', 'save', '--workspace', ws, '--params', JSON.stringify({ patch })],
      10_000,
    );
    if (!saveRes.ok) {
      console.warn(`[wx-helper] onboarding save warn (${resolved.gameKey}): ${saveRes.error || 'unknown'}`);
    }
    const enterRes = await runMinigameHelper(
      [
        'onboarding',
        'enter-review',
        '--workspace',
        ws,
        '--params',
        JSON.stringify({ confirmedAppId: resolved.appId }),
      ],
      10_000,
    );
    if (!enterRes.ok) {
      console.warn(`[wx-helper] enter-review warn (${resolved.gameKey}): ${enterRes.error || 'unknown'}`);
    }

    const subRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify(submitParams)],
      25_000,
    ).catch(() => null);
    return wxAuditReceipt(subRes, job.version);
  });
}

/**
 * 定时保活本机腾讯官方助手全局登录态（通过 1 个锚点 workspace 巡检，覆盖全部 16 款游戏）。
 */
export async function keepaliveAllBoundGames() {
  const st = await getWxHelperStatus('petTower', { autoStart: true, stopAfter: false }).catch(() => null);
  if (st?.running && st?.loggedIn && st?.matchedAppId) {
    console.log(
      `[wx-helper] ✅ 腾讯官方全局免扫码登录态健康（锚点 ${st.boundName} port=${st.port} · 全部 ${STUDIO_WX_GAMES.length} 款微信小游戏即调即用）`,
    );
    return { alive: STUDIO_WX_GAMES.length, expired: 0, globalOnline: true };
  }
  console.warn(
    `[wx-helper] ⚠️ 腾讯官方全局登录态未激活或已过期（${st?.error || 'unknown'}），请在 Mac 执行 node scripts/release-runner/bind-wx-games.mjs login 扫一次码恢复 16 款游戏`,
  );
  return { alive: 0, expired: STUDIO_WX_GAMES.length, globalOnline: false };
}
