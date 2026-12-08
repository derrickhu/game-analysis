#!/usr/bin/env node
/**
 * 将 LuckyGua 双端发版执行器安装为 macOS LaunchAgent（开机自启 + 崩溃自动拉起）
 *
 * 用法：
 *   node scripts/release-runner/install-launchagent.mjs
 */

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LABEL = 'cn.luckygua.release-runner';
const PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const NODE_BIN = process.execPath;
const NODE_DIR = path.dirname(NODE_BIN);
const RUNNER_SCRIPT = path.join(__dirname, 'runner.mjs');
const WORK_DIR = path.resolve(__dirname, '../..');
const LOG_PATH = '/tmp/luckygua_release_runner.log';

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${RUNNER_SCRIPT}</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${WORK_DIR}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${NODE_DIR}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>HOME</key>
    <string>${os.homedir()}</string>
    <key>MINIGAME_HELPER_BIN</key>
    <string>${path.join(NODE_DIR, 'minigame-helper')}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>${LOG_PATH}</string>
  <key>StandardErrorPath</key>
  <string>${LOG_PATH}</string>
</dict>
</plist>
`;

fs.mkdirSync(path.dirname(PLIST_PATH), { recursive: true });
fs.writeFileSync(PLIST_PATH, plist, 'utf-8');

const uid = process.getuid();
try {
  execSync(`launchctl bootout gui/${uid} "${PLIST_PATH}" 2>/dev/null || true`, { stdio: 'ignore' });
} catch {}
try {
  execSync('pkill -f "scripts/release-runner/runner.mjs" 2>/dev/null || true', { stdio: 'ignore' });
} catch {}

execSync(`launchctl bootstrap gui/${uid} "${PLIST_PATH}"`, { stdio: 'inherit' });
execSync(`launchctl kickstart -k gui/${uid}/${LABEL}`, { stdio: 'inherit' });

console.log(`✅ LaunchAgent 已安装并启动：${PLIST_PATH}`);
console.log(`   日志路径：${LOG_PATH}`);
