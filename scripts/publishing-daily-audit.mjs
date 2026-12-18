#!/usr/bin/env node
/**
 * GameOS 发行一把手 · 每日官号养号与五平台内容巡检脚本
 *
 * 拉取 GameOS 线上实时数据（5 平台官号健康度、14 天全游变现与缺口、待审/已发任务、
 * 单条实回流播放/互动表现、高潜可买量素材候选单），输出结构化 Markdown 巡检简报。
 *
 * 用法：
 *   node scripts/publishing-daily-audit.mjs
 *   node scripts/publishing-daily-audit.mjs --write-log
 *   node scripts/publishing-daily-audit.mjs --write-log --notify
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const WRITE_LOG = process.argv.includes('--write-log');
const SEND_NOTIFY = process.argv.includes('--notify');

const BASE_URL = process.env.GAMEOS_BASE_URL || 'https://www.luckygua.cn/game-analysis';
const CFG_PATH = '/Users/huyi/dk_proj/babySaver/miniprogram/utils/config.js';

function loadPassword() {
  if (process.env.GAMEOS_PASSWORD) return process.env.GAMEOS_PASSWORD;
  const raw = fs.readFileSync(CFG_PATH, 'utf-8');
  const m = raw.match(/accessPassword\s*:\s*['"]([^'"]+)['"]/);
  if (!m) throw new Error(`Cannot read accessPassword from ${CFG_PATH}`);
  return m[1];
}

const AUTH_HEADER = 'Basic ' + Buffer.from(`ga:${loadPassword()}`).toString('base64');

async function getJson(apiPath) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}${apiPath}`, {
        headers: { Authorization: AUTH_HEADER },
      });
      if (!res.ok) throw new Error(`GET ${apiPath} failed: HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  throw lastErr;
}

function shanghaiDate(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

function shanghaiTime(d = new Date()) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

const PLATFORM_LABEL = {
  wx_channels: '微信视频号',
  kuaishou: '快手',
  xiaohongshu: '小红书',
  douyin: '抖音',
  bilibili: 'B 站',
};

const PLATFORM_DAILY_CAP = {
  wx_channels: '1–2 条/天（12:00 / 20:00）',
  kuaishou: '1–2 条/天（严控≥6h错峰防验证超时）',
  xiaohongshu: '1 条/天（21:00–22:30，零站外引流词）',
  douyin: '严格 1 条/天（18:30–20:30，新号冷启抢救期）',
  bilibili: '2 天 1 条（仅纯实机挑战/机制拆解）',
};

const UA_THRESHOLDS = {
  kuaishou: 2000,
  wx_channels: 350,
  xiaohongshu: 300,
  douyin: 300,
  bilibili: 300,
};

function loadNotifyWebhookUrl() {
  if (process.env.GAMEOS_NOTIFY_WEBHOOK_URL) return process.env.GAMEOS_NOTIFY_WEBHOOK_URL.trim();
  const candidates = [
    path.join(os.homedir(), '.config', 'gameos', 'notify.env'),
    path.join(REPO_ROOT, '.env'),
  ];
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    const raw = fs.readFileSync(f, 'utf-8');
    const m = raw.match(/^\s*GAMEOS_NOTIFY_WEBHOOK_URL\s*=\s*(.+?)\s*$/m);
    if (m) return m[1].replace(/^['"]|['"]$/g, '').trim();
  }
  return '';
}

async function sendOutOfUiNotifications({ title, summaryLine, markdownBody, urgentCount }) {
  const results = [];
  // 1) macOS 原生系统通知中心（零配置开箱即用，无需打开网页即可看到）
  if (process.platform === 'darwin') {
    try {
      const safeTitle = title.replace(/["\\]/g, ' ');
      const safeBody = summaryLine.replace(/["\\]/g, ' ');
      const sound = urgentCount > 0 ? ' sound name "Glass"' : '';
      execFileSync('osascript', [
        '-e',
        `display notification "${safeBody}" with title "${safeTitle}"${sound}`,
      ]);
      results.push('macOS通知中心:已发送');
    } catch (err) {
      results.push(`macOS通知中心:失败(${err instanceof Error ? err.message : String(err)})`);
    }
  }

  // 2) 可选手机端 Webhook 推送（自动兼容企业微信 / 飞书 / 钉钉 / Bark / Server酱）
  const webhook = loadNotifyWebhookUrl();
  if (webhook) {
    try {
      let resp;
      if (/api\.day\.app/i.test(webhook)) {
        const base = webhook.replace(/\/+$/, '');
        resp = await fetch(`${base}/${encodeURIComponent(title)}/${encodeURIComponent(summaryLine)}?group=GameOS`, {
          method: 'GET',
        });
      } else if (/qyapi\.weixin\.qq\.com/i.test(webhook)) {
        resp = await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msgtype: 'markdown', markdown: { content: markdownBody.slice(0, 3900) } }),
        });
      } else if (/open\.feishu\.cn/i.test(webhook)) {
        resp = await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg_type: 'text', content: { text: `${title}\n${summaryLine}\n\n${markdownBody.slice(0, 2800)}` } }),
        });
      } else if (/oapi\.dingtalk\.com/i.test(webhook)) {
        resp = await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msgtype: 'markdown', markdown: { title, text: markdownBody.slice(0, 3800) } }),
        });
      } else if (/sctapi\.ftqq\.com/i.test(webhook)) {
        resp = await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, desp: markdownBody.slice(0, 8000) }),
        });
      } else {
        resp = await fetch(webhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, summary: summaryLine, markdown: markdownBody }),
        });
      }
      results.push(`Webhook推送:HTTP ${resp.status}`);
    } catch (err) {
      results.push(`Webhook推送:失败(${err instanceof Error ? err.message : String(err)})`);
    }
  } else {
    results.push('手机Webhook:未配置(写入 ~/.config/gameos/notify.env 的 GAMEOS_NOTIFY_WEBHOOK_URL 即可直推企微/飞书/Bark)');
  }
  return results;
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString('zh-CN');
}

function fmtMoney(n) {
  return `¥${Number(n || 0).toFixed(2)}`;
}

async function main() {
  const [overview, portfolio, creativesResp] = await Promise.all([
    getJson('/api/publishing/channels/overview'),
    getJson('/api/publishing/portfolio?days=14'),
    getJson('/api/publishing/creatives'),
  ]);

  const today = shanghaiDate();
  const nowStr = shanghaiTime();
  const accounts = overview.accounts || [];
  const jobs = overview.jobs || [];
  const games = portfolio.games || [];
  const creatives = creativesResp.items || creativesResp.creatives || [];

  const pendingJobs = jobs.filter((j) => j.status === 'pending_review');
  const activeJobs = jobs.filter((j) => ['queued', 'running', 'scheduled', 'uploading', 'awaiting_scan'].includes(j.status));
  const failedRecent = jobs.filter((j) => j.status === 'failed').slice(0, 6);

  // Count jobs & pending by platform
  const pendingByPlat = {};
  const queuedByPlat = {};
  for (const j of pendingJobs) pendingByPlat[j.platform] = (pendingByPlat[j.platform] || 0) + 1;
  for (const j of activeJobs) queuedByPlat[j.platform] = (queuedByPlat[j.platform] || 0) + 1;

  // Count historical published & pending by game
  const pubCountByGame = {};
  const pendCountByGame = {};
  for (const j of jobs) {
    if (j.status === 'succeeded') pubCountByGame[j.game_key] = (pubCountByGame[j.game_key] || 0) + 1;
    if (j.status === 'pending_review') pendCountByGame[j.game_key] = (pendCountByGame[j.game_key] || 0) + 1;
  }

  // Collect all recent posts across platforms for Keep/Mutate/Kill & Organic->UA promotion
  const allPosts = [];
  for (const acc of accounts) {
    for (const p of acc.recent_posts || []) {
      const plays = Number(p.play_count ?? p.read_count ?? p.views ?? 0);
      const likes = Number(p.like_count ?? p.likes ?? 0);
      const comments = Number(p.comment_count ?? p.comments ?? 0);
      const shares = Number(p.share_count ?? p.forward_count ?? p.shares ?? 0);
      const favs = Number(p.fav_count ?? p.collect_count ?? p.favorites ?? 0);
      const eng = likes + comments + shares + favs;
      const engRate = plays > 0 ? (eng / plays) * 100 : 0;
      allPosts.push({
        platform: acc.platform,
        nickname: acc.nickname || acc.account_key,
        title: String(p.title || '').trim(),
        plays,
        likes,
        comments,
        shares,
        favs,
        eng,
        engRate,
        publishedAt: p.published_at || p.created_at || '',
      });
    }
  }

  // High-potential Organic -> Paid UA candidates
  const uaCandidates = allPosts
    .filter((p) => p.plays >= (UA_THRESHOLDS[p.platform] || 500))
    .sort((a, b) => b.plays - a.plays)
    .slice(0, 12);

  // 仅真正已失效（掉线）或存在卡码阻断才发紧急刷码提醒；仍在线的临期账号不打扰
  const awaitingPlats = new Set(
    jobs.filter((j) => j.status === 'awaiting_scan').map((j) => j.platform),
  );
  const urgentRenewals = accounts.filter((a) => {
    const st = a.session_health?.status;
    return !a.session_alive || st === 'expired' || st === 'unbound' || awaitingPlats.has(a.platform);
  });

  // Top monetizing games (14d rev per 100 new users)
  const cashCows = [...games]
    .map((g) => {
      const nu = Number(g.new_users || 0);
      const rev = Number(g.real_revenue_cny ?? g.wechat_revenue_cny ?? 0);
      const revPer100 = nu > 0 ? (rev / nu) * 100 : 0;
      return {
        game_key: g.game_key,
        name: g.display_name || g.game_key,
        new_users: nu,
        rev,
        revPer100,
        d1: Number(g.d1_retention_rate || 0) * 100,
        published: pubCountByGame[g.game_key] || 0,
        pending: pendCountByGame[g.game_key] || 0,
      };
    })
    .filter((g) => g.new_users >= 15 || g.rev > 0)
    .sort((a, b) => b.revPer100 - a.revPer100)
    .slice(0, 8);

  const lines = [];
  lines.push(`# 每日官号养号与五平台内容发行巡检（${today}）`);
  lines.push('');
  lines.push(`> 巡检时间：${nowStr}（Asia/Shanghai） · 数据源：GameOS 线上实时库（近 14 天全游大盘 + 5 平台回流作品库） · 本机执行器：${overview.runner_online ? '在线' : '离线（需检查 launchd）'}`);
  lines.push('');

  // 1. P0 Alerts
  lines.push('## 一、今日 P0 必办事项');
  if (urgentRenewals.length > 0) {
    for (const a of urgentRenewals) {
      lines.push(
        `- **【Cookie 续期预警】${PLATFORM_LABEL[a.platform] || a.platform}（${a.nickname || a.account_key}）**：\`${a.session_health?.status || 'unknown'}\` · ${a.session_health?.countdown_text || ''} — ${a.session_health?.renew_advice || '请前往 GameOS 发行中心主动续期'}`,
      );
    }
  } else {
    lines.push('- ✅ 五平台官号身份均在线健康，无需扫码操作。');
  }
  lines.push(
    `- **【AI 自动发片队列】** 当前共有 **${activeJobs.length}** 条黄金时段排期任务由 AI 全自动执行中（待审滞留 ${pendingJobs.length} 条）。`,
  );
  if (activeJobs.length < 5) {
    lines.push('- ⚠️ **自动补货提醒**：未来 48h 排期库存不足 5 条，AI 应优先按高变现缺口新产 1–2 支 100 分 S 级视频并直接错峰排期！');
  }
  lines.push('');

  // 2. Five-Platform Account Health & Pacing
  lines.push('## 二、五平台官号健康度与养号节奏');
  lines.push('');
  lines.push('| 平台 | 官号昵称 | 登录态/倒计时 | 粉丝 | 作品数 | 累计播放 | 待审/已排 | 养号节奏红线 |');
  lines.push('| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :--- |');
  for (const acc of accounts) {
    const posts = acc.recent_posts || [];
    const totalPlays = posts.reduce((s, p) => s + Number(p.play_count ?? p.read_count ?? p.views ?? 0), 0);
    const pLab = PLATFORM_LABEL[acc.platform] || acc.platform;
    const hStatus = acc.session_health?.status || (acc.session_alive ? 'healthy' : 'expired');
    const countdown = acc.session_health?.countdown_text || '-';
    const pCnt = pendingByPlat[acc.platform] || 0;
    const qCnt = queuedByPlat[acc.platform] || 0;
    lines.push(
      `| **${pLab}** | ${acc.nickname || acc.account_key} | \`${hStatus}\` · ${countdown} | ${fmtNum(acc.fans_count)} | ${posts.length} | **${fmtNum(totalPlays)}** | ${pCnt} / ${qCnt} | ${PLATFORM_DAILY_CAP[acc.platform] || '-'} |`,
    );
  }
  lines.push('');

  // 3. Cash-Cow Gap Matrix
  lines.push('## 三、14 天高变现现金牛 × 内容弹药缺口');
  lines.push('');
  lines.push('| 游戏 | 14d 新增 | 14d 实收 | 百新变现 | 次留 | 累计已发 | 待审库存 | 补片动作建议 |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |');
  for (const g of cashCows) {
    let advice = '维持稳态轮播';
    if (g.revPer100 >= 20 && g.pending === 0) advice = '🔴 P0 立即补拍 S 级新片';
    else if (g.revPer100 >= 20 && g.published < 15) advice = '🟡 重点倾斜曝光（持续加更）';
    else if (g.pending > 0) advice = '🟢 已有待审弹药，按错峰拍板';
    lines.push(
      `| **${g.name}** (\`${g.game_key}\`) | ${fmtNum(g.new_users)} | ${fmtMoney(g.rev)} | **${fmtMoney(g.revPer100)}** | ${g.d1.toFixed(1)}% | ${g.published} | ${g.pending} | ${advice} |`,
    );
  }
  lines.push('');

  // 4. Organic -> Paid UA High-Potential Creative Candidates
  lines.push('## 四、高潜可买量素材候选单（官号自然流赛马胜出 → 供买量侧复用）');
  lines.push('');
  lines.push('> 晋升标准：快手 ≥ 2,000 播 / 视频号 ≥ 350 播 / 小红书·抖音·B站 ≥ 300 播。官号自然流量免费测出高完播与高点击钩子后，优先推送给买量侧放大。');
  lines.push('');
  lines.push('| 平台 | 作品标题 | 播放/阅读 | 互动(赞/评/藏/转) | 互动率 | 复刻/买量建议 |');
  lines.push('| :--- | :--- | :---: | :---: | :---: | :--- |');
  for (const p of uaCandidates) {
    const tag = p.plays >= 2500 ? '🔥 顶级买量候选 + 跨游复刻钩子' : p.plays >= 400 ? '✅ 高潜买量测投候选' : '📈 观察 48h 爬坡';
    lines.push(
      `| ${PLATFORM_LABEL[p.platform] || p.platform} | ${p.title.replace(/\|/g, '｜').slice(0, 36)} | **${fmtNum(p.plays)}** | ${p.likes}/${p.comments}/${p.favs}/${p.shares} | ${p.engRate.toFixed(2)}% | ${tag} |`,
    );
  }
  lines.push('');

  // 5. Pending Queue Snapshot
  lines.push(`## 五、当前待审队列明细（${pendingJobs.length} 条）`);
  lines.push('');
  if (pendingJobs.length === 0) {
    lines.push('- （当前待审队列为空）');
  } else {
    lines.push('| 任务 ID | 平台 | 游戏 | 素材 ID | 标题 |');
    lines.push('| :---: | :--- | :--- | :--- | :--- |');
    for (const j of pendingJobs.slice(0, 30)) {
      lines.push(
        `| #${j.id} | ${PLATFORM_LABEL[j.platform] || j.platform} | \`${j.game_key}\` | \`${j.creative_id}\` | ${String(j.short_title || '').replace(/\|/g, '｜')} |`,
      );
    }
  }
  lines.push('');

  // 6. Recent Failed Jobs Watch
  if (failedRecent.length > 0) {
    lines.push('## 六、近期失败任务复盘（防同类踩坑）');
    lines.push('');
    for (const f of failedRecent) {
      lines.push(
        `- \`#${f.id}\` [${PLATFORM_LABEL[f.platform] || f.platform}] \`${f.game_key}\` · ${String(f.error_message || '未知错误').slice(0, 120)}`,
      );
    }
    lines.push('');
  }

  lines.push(`---`);
  lines.push(`*素材母库总数：${creatives.length} 支 · 历史任务总数：${jobs.length} 条 · 全部数据源自 GameOS 线上实库（零编造）。*`);

  const report = lines.join('\n') + '\n';
  process.stdout.write(report);

  if (WRITE_LOG) {
    const outDir = path.join(REPO_ROOT, 'docs', 'publishing-ops-log');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `${today}.md`);
    fs.writeFileSync(outFile, report, 'utf-8');
    console.error(`[OK] Wrote daily publishing ops log -> ${outFile}`);
  }

  if (SEND_NOTIFY) {
    const totalPlaysAll = allPosts.reduce((s, p) => s + p.plays, 0);
    const urgentNames = urgentRenewals.map((a) => PLATFORM_LABEL[a.platform] || a.platform).join('、');
    const title =
      urgentRenewals.length > 0
        ? `🔴 GameOS 身份提醒 (${urgentRenewals.length}个待刷)`
        : `📊 GameOS 发行晨报 (${today})`;
    const summaryLine =
      urgentRenewals.length > 0
        ? `${urgentNames} 身份临期/失效，打开 GameOS 首页立即弹码刷完自动恢复！五平台总播 ${fmtNum(totalPlaysAll)} · AI排期 ${activeJobs.length} 条`
        : `五平台身份全健康 · 总播 ${fmtNum(totalPlaysAll)} · AI自动排期 ${activeJobs.length} 条 · 可买量爆款 ${uaCandidates.length} 条`;
    const notifyRes = await sendOutOfUiNotifications({
      title,
      summaryLine,
      markdownBody: report,
      urgentCount: urgentRenewals.length,
    });
    console.error(`[NOTIFY] ${notifyRes.join(' | ')}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
