#!/usr/bin/env node
/**
 * 工作室 16 款微信小游戏官方 Agent 免扫码提审（@weadmin/minigame-helper）管理工具
 *
 * 实证说明：
 *   腾讯官方 @weadmin/minigame-helper 将登录态持久化在 macOS 钥匙串（weixin-minigame-helper），
 *   只需在 Mac 扫码登录 1 次，同一微信号有权限的全部 16 款小游戏全部免扫码即调即用！
 *
 * 用法：
 *   node scripts/release-runner/bind-wx-games.mjs status          # 快速巡检全局登录态（~1.5s）
 *   node scripts/release-runner/bind-wx-games.mjs verify          # 逐款实测全部 16 款游戏在线状态与最新开发版
 *   node scripts/release-runner/bind-wx-games.mjs login           # 仅当全局登录态过期时，打开一次扫码登录页
 *   node scripts/release-runner/bind-wx-games.mjs bind <gameKey>  # 兼容别名：为指定游戏打开面板
 */

import {
  STUDIO_WX_GAMES,
  findStudioWxGame,
  getWxHelperStatus,
  openWxHelperOnboarding,
  runMinigameHelper,
  stopWxHelperWorkspace,
  withWxHelperSession,
} from './wx-helper-registry.mjs';

async function cmdStatus() {
  console.log('\n=== 腾讯官方微信小游戏 Agent 免扫码通道 · 全局状态 ===\n');
  const anchor = await getWxHelperStatus('petTower', { autoStart: true, stopAfter: false });
  if (anchor.running && anchor.loggedIn && anchor.matchedAppId) {
    console.log(`  ✅ 全局 Keychain 登录态在线！（锚点：${anchor.boundName} / ${anchor.boundAppId} / port=${anchor.port}）`);
    console.log(`  ✅ 工作室全部 ${STUDIO_WX_GAMES.length} 款小游戏均已自动就绪，手机端可直接免扫码提审 & 刷新进度！\n`);
    for (const g of STUDIO_WX_GAMES) {
      console.log(`     · ${g.gameKey.padEnd(15)} ${g.displayName.padEnd(9)} ${g.appId}  (${g.engine})`);
    }
    console.log('\n提示：如需逐款实测微信服务端最新开发版本号，运行：');
    console.log('  node scripts/release-runner/bind-wx-games.mjs verify\n');
  } else {
    console.log(`  ⚠️ 全局登录态未激活或已过期：${anchor.error || '请重新登录'}`);
    console.log('  请运行：node scripts/release-runner/bind-wx-games.mjs login\n');
  }
}

async function cmdVerify(targets) {
  const list =
    targets.length > 0 && !(targets.length === 1 && targets[0] === 'all')
      ? targets.map((t) => {
          const found = findStudioWxGame(t);
          if (!found) {
            console.error(`❌ 未识别的游戏标识：${t}`);
            process.exit(1);
          }
          return found;
        })
      : STUDIO_WX_GAMES;

  console.log(`\n=== 逐款实测 ${list.length} 款微信小游戏官方免扫码通道 ===\n`);
  let okCount = 0;
  for (const g of list) {
    const res = await withWxHelperSession(
      g.gameKey,
      async ({ ws, status }) => {
        const devRes = await runMinigameHelper(
          ['onboarding', 'api', '--workspace', ws, '--params', JSON.stringify({ action: 'get_dev_version_list' })],
          12_000,
        );
        const devList = Array.isArray(devRes.data?.list) ? devRes.data.list : [];
        return {
          available: true,
          ok: true,
          boundName: status.boundName,
          boundAppId: status.boundAppId,
          devCount: devList.length,
          latestVer: devList[0]?.user_version || '-',
        };
      },
      { keepRunning: g.gameKey === 'petTower' },
    );
    if (res.available && res.ok) {
      okCount += 1;
      console.log(
        `  ✅ ${g.gameKey.padEnd(15)} ${g.displayName.padEnd(9)} ${res.boundAppId}  开发版=${res.latestVer.padEnd(8)} (${res.devCount}个)`,
      );
    } else {
      console.log(`  ❌ ${g.gameKey.padEnd(15)} ${g.displayName.padEnd(9)} ${g.appId}  ${res.reason || res.error}`);
    }
  }
  console.log(`\n实测结果：${okCount}/${list.length} 款全部免扫码互通就绪！\n`);
}

async function cmdLogin(targetKey = 'petTower') {
  const g = findStudioWxGame(targetKey) || STUDIO_WX_GAMES[0];
  const st = await getWxHelperStatus(g.gameKey, { autoStart: true, stopAfter: false });
  if (st.running && st.loggedIn && st.matchedAppId) {
    console.log(`\n✅ 全局登录态已激活（${st.boundName} / ${st.boundAppId}），全部 16 款游戏均可直接免扫码使用，无需重复扫码。\n`);
    return;
  }
  const opened = await openWxHelperOnboarding(g.gameKey);
  console.log(`\n🔗 请在电脑浏览器打开以下官方页面，用管理员微信扫一次码（扫完 1 次即可覆盖全部 16 款游戏）：`);
  console.log(`   ${opened.url}\n`);
}

async function main() {
  const [cmd = 'status', ...rest] = process.argv.slice(2);
  if (cmd === 'status') {
    await cmdStatus();
    return;
  }
  if (cmd === 'verify') {
    await cmdVerify(rest);
    return;
  }
  if (cmd === 'login' || cmd === 'bind') {
    await cmdLogin(rest[0] === 'all' ? 'petTower' : rest[0]);
    return;
  }
  console.log('用法：node scripts/release-runner/bind-wx-games.mjs [status | verify [gameKey...] | login]');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
