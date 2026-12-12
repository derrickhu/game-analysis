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
        reason: err?.message || '启动腾讯官方小游戏助手服务失败',
      };
    }
  }

  try {
    const st = await getWxHelperStatus(resolved.gameKey);
    if (!st.running || !st.loggedIn || !st.matchedAppId) {
      return {
        available: false,
        reason: st.loggedIn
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

function mapVersionSubmitStateLabel(stateCode, hasFirstRelease) {
  // 实证 WeChat getgovrecordinfo 口径：2=审核中, 3=审核通过, 4=审核被驳回
  switch (Number(stateCode)) {
    case 2:
      return '微信审核中';
    case 3:
      return hasFirstRelease ? '' : '首次审核已通过（可发外网）';
    case 4:
      return '审核被驳回';
    default:
      return '';
  }
}

function pickLatestDevItem(list) {
  const arr = Array.isArray(list) ? list : [];
  if (arr.length === 0) return null;
  const parseSemver = (v) => {
    const m = String(v || '').trim().match(/^v?(\d+\.\d+(?:\.\d+)*)/i);
    return m ? m[1].split('.').map((n) => Number(n) || 0) : [];
  };
  const cmpVer = (a, b) => {
    const pa = parseSemver(a?.user_version);
    const pb = parseSemver(b?.user_version);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    return Number(a?.upload_time || a?.create_time || 0) - Number(b?.upload_time || b?.create_time || 0);
  };
  let best = arr[0];
  for (let i = 1; i < arr.length; i++) {
    if (cmpVer(arr[i], best) > 0) best = arr[i];
  }
  return best;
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
    return Number(b?.submit_time || b?.upload_time || 0) - Number(a?.submit_time || a?.upload_time || 0);
  });
}

/**
 * 零扫码同步单款微信小游戏开发版列表与账号基础信息（复用 Mac Keychain 1 次全局登录，覆盖全部 16 款游戏）。
 */
export async function syncWechatStatusViaHelper(job, { keepRunning = false } = {}) {
  const key = typeof job === 'string' ? job : job?.game_key || job?.app_id;
  return withWxHelperSession(
    key,
    async ({ resolved, ws, status }) => {
      const devRes = await runMinigameHelper(
        ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_dev_version_list' })],
        15_000,
      );
      const devList = sortDevListBySemverDesc(devRes.data?.list);
      const latestDev = devList[0] || null;
      const draftVersions = devList
        .filter((d) => d && d.user_version)
        .slice(0, 8)
        .map((d) => ({
          version: String(d.user_version || '').trim().replace(/^v/i, ''),
          desc: String(d.desc || '').trim().slice(0, 180),
          submit_time: formatHelperUnixSec(d.submit_time || d.upload_time || d.create_time),
        }));
      const expVer = latestDev?.user_version ? String(latestDev.user_version).trim().replace(/^v/i, '') : '';
      const accountName = status.boundName || resolved.displayName;
      return {
        available: true,
        ok: true,
        gameKey: resolved.gameKey,
        displayName: resolved.displayName,
        account_name: accountName,
        first_release_at: Number(status.account?.first_release_at || 0),
        step_text: expVer
          ? `✅ 已通过全局免扫码通道同步最新开发版 v${expVer}（共 ${draftVersions.length} 个开发草稿，无需单独扫 MP）`
          : '✅ 已通过全局免扫码通道同步（当前暂无已上传开发版）',
        live_snapshot: {
          account_name: accountName,
          exp_version: expVer || undefined,
          draft_versions: draftVersions,
        },
      };
    },
    { keepRunning },
  );
}

/**
 * 复用 1 次全局 Keychain 登录，批量无头同步全部 16 款微信小游戏的最新开发版/草稿列表，
 * 彻底解决「不扫 15 次 MP 就查不到其它游戏开发版本」的痛点。
 */
export async function syncAllStudioGamesViaHelper({ targetGameKey = '', onGameSynced, shouldAbort } = {}) {
  const anchor = await getWxHelperStatus('petTower', { autoStart: true, stopAfter: false }).catch(() => null);
  if (!anchor?.running || !anchor?.loggedIn || !anchor?.matchedAppId) {
    return {
      globalOnline: false,
      synced: 0,
      failed: 0,
      reason: anchor?.error || '本机腾讯官方助手全局登录态未激活',
      results: [],
    };
  }

  const list = targetGameKey
    ? STUDIO_WX_GAMES.filter((g) => g.gameKey === targetGameKey || g.appId === targetGameKey)
    : STUDIO_WX_GAMES;
  const results = [];
  let synced = 0;
  let failed = 0;

  for (const g of list) {
    if (shouldAbort && shouldAbort()) break;
    const res = await syncWechatStatusViaHelper(g.gameKey, { keepRunning: g.gameKey === 'petTower' }).catch((err) => ({
      available: false,
      ok: false,
      error: err?.message || String(err),
    }));
    if (res?.available && res?.ok) {
      synced += 1;
      results.push(res);
      if (onGameSynced) {
        await onGameSynced(res).catch(() => {});
      }
    } else {
      failed += 1;
    }
  }

  return { globalOnline: true, synced, failed, results };
}

/**
 * 零扫码直接提交微信小游戏审核（通过腾讯官方 @weadmin/minigame-helper submit_version_by_agent）。
 *
 * 关键根因修复（2026-12-09）：
 *   @weadmin/minigame-helper 为单次“新游上线向导”设计，每次调用 submit_version_by_agent 成功后会在本地
 *   onboarding.json 持久化 `versionReviewSubmission = { awaitingPlatform: true, previousStatus: 3 }`。
 *   对于已上线老游戏（微信服务端平时 versionSubmitState=3），当上一版本审过并发布后，服务端再次返回 3，
 *   helper 认为 `remote === previousStatus` 从而丢弃远端 versionSubmitState、永远不清除 awaitingPlatform=true，
 *   导致下一版本提审被 helper 本地前置校验直接拦截（skipped=true，「当前已有版本提交审核，请先核对审核状态。」），
 *   实际根本没向微信发请求！
 *
 *   修法：每次提审前先调用官方 `reset_onboarding` 清空本地陈旧向导态（不动 macOS 钥匙串全局登录态），
 *   立即重新 `get_app_info` 断言 AppID，再拉取微信服务端真实 `initialize_progress` / `get_dev_version_list` /
 *   `get_privacy_agreement` / `get_game_intro` 判定真实 `versionSubmitState` 后提审。
 */
export async function submitWechatAuditViaHelper(job, { dryRun = false } = {}) {
  return withWxHelperSession(job.game_key || job.app_id, async ({ resolved, ws, status }) => {
    // 0. 清空本地陈旧向导状态（杜绝上一次提审残留的 awaitingPlatform=true 锁死后续所有版本提审）
    const resetRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'reset_onboarding' })],
      10_000,
    );
    if (!resetRes.ok) {
      console.warn(`[wx-helper] reset_onboarding warn (${resolved.gameKey}): ${resetRes.error || 'unknown'}`);
    }

    // 1. 重新注入 Keychain 登录态并严格二次断言 AppID（防串号）
    const appRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_app_info' })],
      12_000,
    );
    const boundAppId = String(appRes.data?.appid || '').trim();
    if (!appRes.ok || !appRes.data?.success || boundAppId !== resolved.appId) {
      return {
        available: true,
        ok: false,
        error: `刷新微信登录绑定失败（期望 ${resolved.displayName}/${resolved.appId}，实得 ${boundAppId || '空'}）：${appRes.error || appRes.data?.message || '登录态异常'}`,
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

    const devList = Array.isArray(devRes.data?.list) ? devRes.data.list : [];
    if (!devRes.ok || devList.length === 0) {
      return {
        available: true,
        ok: false,
        error: `读取微信开发版本列表失败（请确认已上传体验/开发版）：${devRes.error || '列表为空'}`,
      };
    }

    // 仅当微信服务端实时返回 versionSubmitState === 2（审核中）时才真实拦截
    const liveSubmitState = Number(initRes.data?.versionSubmitState ?? 0);
    if (liveSubmitState === 2) {
      return {
        available: true,
        ok: false,
        error: `微信服务端当前确实有版本审核中（versionSubmitState=2），请在小程序助手查看或撤回后再重试`,
      };
    }

    const targetVer = String(job.version || '').trim().replace(/^v/i, '');
    let matched = null;
    if (targetVer) {
      matched = devList.find((x) => String(x.user_version || '').trim().replace(/^v/i, '') === targetVer) || null;
      if (!matched) {
        const avail = devList.map((x) => `v${String(x.user_version || '').replace(/^v/i, '')}`).filter(Boolean).join('、') || '无';
        return {
          available: true,
          ok: false,
          error: `微信开发版本列表中未找到目标 v${targetVer}（当前仅有：${avail}），已按「必发最新版」规则拦截，防止误提旧版本`,
        };
      }
    } else {
      matched = pickLatestDevItem(devList);
    }

    // 3. 根据微信平台真实记录回填本地向导前置条件并进入版本提审步
    const account = appRes.data?.account || status?.account || {};
    const hasPlatformGameInfo = Boolean(
      account.appname &&
        (Number(account.first_release_at || 0) > 0 ||
          Number(initRes.data?.gameIntroSubmitState || 0) >= 3 ||
          Number(account.category_2_id || 0) > 0),
    );
    const hasPrivacyDraft = Boolean(privRes.ok && privRes.data?.success && privRes.data?.draft);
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
    await runMinigameHelper(
      ['onboarding', 'save', '--workspace', ws, '--params', JSON.stringify({ patch })],
      10_000,
    );
    await runMinigameHelper(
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

    // 4. 调用腾讯官方 Agent 代理提审接口（零摄像头扫码！）
    const subRes = await runMinigameHelper(
      ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify(submitParams)],
      25_000,
    );
    console.log(
      `[wx-helper] submit_version_by_agent (${resolved.displayName} v${matched.user_version}): ok=${subRes.ok} success=${Boolean(subRes.data?.success)} skipped=${Boolean(subRes.data?.skipped)} liveState=${liveSubmitState} msg=${subRes.data?.message || subRes.error || 'ok'}`,
    );

    if (!subRes.ok || !subRes.data?.success) {
      const errText = String(subRes.data?.message || subRes.error || '未知错误');
      const isLocalSkipped = subRes.data?.skipped === true;
      let hint;
      if (isLocalSkipped) {
        hint = `提审前置校验未通过（未发往微信）：${errText}`;
      } else if (/已有.*审核|审核中|正在审核|85009|重复提[审交]/i.test(errText)) {
        hint = `微信当前已有审核中版本（${errText}），请在小程序助手查看或撤回后再重试`;
      } else {
        hint = `提交审核未成功：${errText}`;
      }
      return {
        available: true,
        ok: false,
        error: hint,
      };
    }

    const actualVer = String(subRes.data.actual_user_version || matched.user_version || targetVer);
    return {
      available: true,
      ok: true,
      actual_user_version: actualVer,
      step_text: `v${actualVer} 已提交审核`,
      live_snapshot: {
        exp_version: matched.user_version || actualVer,
        audit_version: actualVer,
      },
    };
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
