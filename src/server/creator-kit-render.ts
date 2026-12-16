/**
 * 幸运呱游戏 · 公开商务与内容合作门户 HTML 渲染器（/creator-kit 与 /creator-kit/:gameKey）
 *
 * 视觉与交互标准：
 * - 温暖画廊浅色编辑风（Alabaster #F6F6F3 + 纯白纸面 #FFFFFF + 深墨字色 #141517 + 幸运呱深翠绿 #117A53）
 * - 零 Emoji、零暗黑霓虹渐变、零微商喊麦话术、零外部 JS/CDN 依赖（微信/抖音内置浏览器秒开）
 * - 真实游戏美术与实机画面为主角，内置灯箱看图、视频分类筛选、一键复制、商务对接表单
 */

import { getGameDescriptor } from '../shared/games';
import type { CreatorPartnerContact, WxCpsGameScenesStatus } from '../shared/publishing';
import type {
  CreatorKitImageAsset,
  CreatorKitVideoAsset,
  PublicCreatorKitIndexItem,
  PublicCreatorKitPayload,
} from './creator-kit';

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const ICONS = {
  download:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2.5v7.5m0 0-3-3m3 3 3-3"/><path d="M2.5 11.5v1a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-1"/></svg>',
  copy:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.6A1.6 1.6 0 0 0 8.9 2H3.6A1.6 1.6 0 0 0 2 3.6v5.3a1.6 1.6 0 0 0 1.6 1.6h1.9"/></svg>',
  arrowRight:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8h9m0 0L9 4.5M12.5 8 9 11.5"/></svg>',
  play:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M4.5 3.4a.8.8 0 0 1 1.2-.68l7.2 4.6a.8.8 0 0 1 0 1.36l-7.2 4.6a.8.8 0 0 1-1.2-.68V3.4Z"/></svg>',
  wechat:
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6.4 11.4c-2.6 0-4.6-1.7-4.6-3.9S3.8 3.6 6.4 3.6c2.5 0 4.5 1.6 4.6 3.7"/><path d="m3.4 10.7-.6 1.9 2-.8"/><path d="M10.6 13c1.9 0 3.6-1.2 3.6-2.8s-1.7-2.8-3.6-2.8-3.6 1.2-3.6 2.8 1.7 2.8 3.6 2.8Z"/><path d="m12.8 12.4.5 1.3-1.5-.6"/></svg>',
  phone:
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.2 2.5h2.4l1.1 2.8-1.5 1.1a8.5 8.5 0 0 0 4.4 4.4l1.1-1.5 2.8 1.1v2.4a1.2 1.2 0 0 1-1.3 1.2C6.4 13.7 2.3 9.6 2 3.8a1.2 1.2 0 0 1 1.2-1.3Z"/></svg>',
  mail:
    '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3.2" width="12" height="9.6" rx="1.6"/><path d="m2.6 4.2 5.4 4.1 5.4-4.1"/></svg>',
  expand:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 2.5h3.5V6M6 13.5H2.5V10M13.5 2.5 9.3 6.7M2.5 13.5l4.2-4.2"/></svg>',
  close:
    '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="m3.5 3.5 9 9m0-9-9 9"/></svg>',
  chevron:
    '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 6.2 3.5 3.6 3.5-3.6"/></svg>',
};

function isLandscapeSpec(spec: string): boolean {
  const m = String(spec || '').match(/(\d+)\s*[×x]\s*(\d+)/i);
  return m ? Number(m[1]) > Number(m[2]) : false;
}

function cleanVideoTitle(raw: string): string {
  const stripped = String(raw || '')
    .replace(/^【[^】]+】\s*/g, '')
    .replace(/\s*v\d+\b/gi, '')
    .trim();
  return stripped || raw;
}

function cleanVideoTag(v: CreatorKitVideoAsset): { text: string; tone: 'primary' | 'neutral' } {
  if (v.watermark_free) return { text: '干净实机画面', tone: 'primary' };
  if (isLandscapeSpec(v.resolution)) return { text: '横屏参考', tone: 'neutral' };
  return { text: '成片参考', tone: 'neutral' };
}

function cleanImageTitle(raw: string): string {
  const s = String(raw || '').trim();
  const parts = s.split(/\s*·\s*/);
  if (parts.length >= 2 && /^(小红书|竖版|横版|B\s*站|封面)/i.test(parts[0])) {
    return parts.slice(1).join(' · ').trim();
  }
  return s;
}

function cleanTierLabel(raw: string): string {
  return String(raw || '')
    .replace(/^S\s*级首推\s*·\s*/i, '重点主推 · ')
    .replace(/^S\s*级/i, '重点推荐')
    .replace(/^A\s*级/i, '精选产品')
    .trim();
}

function splitCommissionDisplay(raw: string): { main: string; sub: string } {
  const s = String(raw || '').trim();
  const m = s.match(/^([^（(]+)[（(]([^）)]+)[）)]/);
  if (m) return { main: m[1].trim(), sub: m[2].trim() };
  return { main: s || '45%–55%', sub: '官方平台按活跃分成' };
}

function formatStudioDisplayName(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s || s === '幸运呱科技 · 官方发行商务') return '深圳幸运呱科技有限公司';
  return s.replace(/\s*·\s*官方发行商务$/, '').trim() || '深圳幸运呱科技有限公司';
}

function formatPartnerNote(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s || /垫资|扯皮|爆款加码|30fps|母带/.test(s)) {
    return '个人达人可直接在微信视频号「变现任务中心」或抖音「游戏发行人计划」搜游戏名挂载，由平台自动结算；如果你是高产游戏号、MCN 机构，或想谈多款打包/定向激励与定制录屏素材，直接加商务微信沟通最快。';
  }
  return s;
}

function formatPartnerSla(raw?: string): string {
  const s = String(raw || '').trim();
  if (!s) return '工作日 2 小时内响应';
  return s.split('·')[0].trim() || '工作日 2 小时内响应';
}

function formatPartnerSlaWindow(raw?: string): string {
  const s = formatPartnerSla(raw).replace(/(响应|对接|回复)$/, '').trim();
  return s || '工作日 2 小时内';
}

function pickHeroPreviewImage(images: CreatorKitImageAsset[]): CreatorKitImageAsset | null {
  if (!images.length) return null;
  const portrait = images.find((img) => !isLandscapeSpec(img.aspect));
  return portrait || images[0];
}

const SHARED_CSS = `
  :root {
    --canvas: #F6F6F3;
    --surface: #FFFFFF;
    --stone: #EFEEE9;
    --stone-2: #E6E4DD;
    --ink: #141517;
    --ink-2: #4B515B;
    --ink-3: #7E8591;
    --line: rgba(20, 22, 26, 0.085);
    --line-strong: rgba(20, 22, 26, 0.16);
    --brand: #117A53;
    --brand-soft: rgba(17, 122, 83, 0.085);
    --brand-line: rgba(17, 122, 83, 0.22);
    --shadow-sm: 0 1px 2px rgba(15, 23, 42, 0.04);
    --shadow-md: 0 2px 6px rgba(15, 23, 42, 0.03), 0 14px 32px -18px rgba(15, 23, 42, 0.12);
    --shadow-lg: 0 4px 12px rgba(15, 23, 42, 0.05), 0 24px 48px -20px rgba(15, 23, 42, 0.16);
    --radius-sm: 8px;
    --radius-md: 14px;
    --radius-lg: 20px;
    --radius-xl: 24px;
  }

  *, *::before, *::after { box-sizing: border-box; }
  html { scroll-behavior: smooth; -webkit-text-size-adjust: 100%; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
    font-feature-settings: "tnum" 1;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    background: var(--canvas);
    color: var(--ink);
    line-height: 1.65;
  }
  a { color: inherit; text-decoration: none; }
  button, input, select { font: inherit; color: inherit; }
  img { display: block; max-width: 100%; }

  /* Sticky Top Navigation */
  .site-header {
    position: sticky;
    top: 0;
    z-index: 40;
    background: rgba(246, 246, 243, 0.86);
    backdrop-filter: saturate(180%) blur(18px);
    -webkit-backdrop-filter: saturate(180%) blur(18px);
    border-bottom: 1px solid var(--line);
  }
  .header-inner {
    max-width: 1160px;
    margin: 0 auto;
    height: 62px;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 20px;
  }
  .brand-link {
    display: inline-flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
  }
  .brand-mark {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    object-fit: cover;
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.14);
    flex-shrink: 0;
  }
  .brand-name {
    font-size: 15px;
    font-weight: 650;
    letter-spacing: -0.01em;
    color: var(--ink);
    white-space: nowrap;
  }
  .brand-sep {
    width: 1px;
    height: 14px;
    background: var(--line-strong);
    flex-shrink: 0;
  }
  .brand-sub {
    font-size: 13px;
    color: var(--ink-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .header-nav {
    display: flex;
    align-items: center;
    gap: 24px;
  }
  .header-nav a {
    font-size: 13.5px;
    color: var(--ink-2);
    transition: color .15s ease;
    white-space: nowrap;
  }
  .header-nav a:hover { color: var(--ink); }
  .header-actions { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }

  /* Main Container */
  .page-wrap {
    max-width: 1160px;
    margin: 0 auto;
    padding: 28px 24px 96px;
  }

  /* Buttons */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 40px;
    padding: 0 18px;
    border-radius: 999px;
    font-size: 13.5px;
    font-weight: 550;
    letter-spacing: -0.005em;
    cursor: pointer;
    border: 1px solid transparent;
    transition: background .16s ease, border-color .16s ease, color .16s ease, transform .14s ease, box-shadow .16s ease;
    white-space: nowrap;
  }
  .btn:active { transform: translateY(0.5px); }
  .btn-dark {
    background: var(--ink);
    color: #FFFFFF;
  }
  .btn-dark:hover { background: #2A2D33; }
  .btn-brand {
    background: var(--brand);
    color: #FFFFFF;
  }
  .btn-brand:hover { background: #0E6947; }
  .btn-outline {
    background: var(--surface);
    color: var(--ink);
    border-color: var(--line-strong);
  }
  .btn-outline:hover {
    background: var(--stone);
    border-color: rgba(20, 22, 26, 0.26);
  }
  .btn-subtle {
    background: var(--stone);
    color: var(--ink-2);
    border-color: transparent;
  }
  .btn-subtle:hover {
    background: var(--stone-2);
    color: var(--ink);
  }
  .btn-sm {
    height: 34px;
    padding: 0 13px;
    font-size: 12.5px;
    border-radius: 999px;
  }
  .btn-xs {
    height: 30px;
    padding: 0 11px;
    font-size: 12px;
    border-radius: 999px;
  }

  /* Section Rhythm */
  .section {
    margin-top: 68px;
    scroll-margin-top: 84px;
  }
  .section-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 20px;
    flex-wrap: wrap;
    margin-bottom: 24px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--line);
  }
  .section-eyebrow {
    font-size: 11.5px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--brand);
    margin-bottom: 4px;
  }
  .section-head h2 {
    margin: 0;
    font-size: 24px;
    font-weight: 650;
    letter-spacing: -0.02em;
    line-height: 1.25;
    color: var(--ink);
  }
  .section-desc {
    margin: 6px 0 0;
    font-size: 14px;
    color: var(--ink-2);
  }

  /* Segmented Control */
  .segmented {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 3px;
    border-radius: 999px;
    background: var(--stone);
    border: 1px solid var(--line);
    flex-wrap: wrap;
  }
  .seg-btn {
    height: 32px;
    padding: 0 14px;
    border-radius: 999px;
    border: none;
    background: transparent;
    color: var(--ink-2);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background .15s ease, color .15s ease, box-shadow .15s ease;
    white-space: nowrap;
  }
  .seg-btn:hover { color: var(--ink); }
  .seg-btn.active {
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
    box-shadow: 0 1px 3px rgba(15, 23, 42, 0.09);
  }

  /* Badges */
  .tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding: 0 10px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 550;
    white-space: nowrap;
  }
  .tag-primary {
    background: var(--brand-soft);
    color: var(--brand);
  }
  .tag-neutral {
    background: var(--stone);
    color: var(--ink-2);
  }
  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--brand);
    flex-shrink: 0;
  }

  /* Game Switcher Rail */
  .game-rail {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding: 2px 0 10px;
    margin-bottom: 18px;
    scrollbar-width: none;
  }
  .game-rail::-webkit-scrollbar { display: none; }
  .rail-item {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
    height: 36px;
    padding: 0 14px 0 8px;
    border-radius: 999px;
    font-size: 13px;
    color: var(--ink-2);
    background: transparent;
    border: 1px solid transparent;
    white-space: nowrap;
    transition: background .15s ease, color .15s ease, border-color .15s ease, box-shadow .15s ease;
  }
  .rail-item:hover {
    background: rgba(255, 255, 255, 0.7);
    color: var(--ink);
  }
  .rail-item.active {
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
    border-color: var(--line-strong);
    box-shadow: var(--shadow-sm);
  }
  .rail-item img {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    object-fit: cover;
  }

  /* Single-Game Hero */
  .hero-shell {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-md);
    overflow: hidden;
  }
  .hero-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(290px, 0.78fr);
    gap: 40px;
    padding: 36px 40px 32px;
    align-items: center;
  }
  .hero-identity {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 18px;
  }
  .hero-icon {
    width: 64px;
    height: 64px;
    border-radius: 16px;
    object-fit: cover;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
    border: 1px solid rgba(0, 0, 0, 0.06);
    flex-shrink: 0;
  }
  .hero-kicker {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin-bottom: 4px;
  }
  .hero-genre {
    font-size: 13px;
    color: var(--ink-3);
  }
  .hero-title {
    margin: 0;
    font-size: 34px;
    font-weight: 700;
    letter-spacing: -0.025em;
    line-height: 1.18;
    color: var(--ink);
  }
  .hero-lead {
    margin: 0 0 22px;
    font-size: 16px;
    line-height: 1.7;
    color: var(--ink-2);
    max-width: 56ch;
  }
  .highlights {
    list-style: none;
    margin: 0 0 26px;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px 24px;
  }
  .highlights li {
    position: relative;
    padding-left: 14px;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink-2);
  }
  .highlights li::before {
    content: "";
    position: absolute;
    left: 0;
    top: 8px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--brand);
  }
  .hero-cta-row {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }
  .hero-meta-copy {
    display: flex;
    align-items: center;
    gap: 16px;
    flex-wrap: wrap;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .inline-copy {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--ink-2);
    font-size: 12.5px;
    cursor: pointer;
    transition: color .15s ease;
  }
  .inline-copy:hover { color: var(--brand); }
  .inline-copy code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    font-size: 12px;
    color: var(--ink);
    background: var(--stone);
    padding: 2px 7px;
    border-radius: 6px;
  }

  /* Hero Visual Stage */
  .hero-stage {
    background: var(--stone);
    border-radius: 18px;
    padding: 14px;
    border: 1px solid var(--line);
    width: 100%;
    max-width: 316px;
    justify-self: end;
  }
  .hero-poster-frame {
    position: relative;
    border-radius: 12px;
    overflow: hidden;
    background: #EFEFE9;
    aspect-ratio: 3 / 4;
    width: 100%;
    box-shadow: 0 10px 28px -12px rgba(15, 23, 42, 0.28);
  }
  .hero-poster-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center top;
  }
  .hero-stage-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 11px 4px 2px;
    font-size: 12.5px;
    color: var(--ink-2);
  }
  .hero-stage-link {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-weight: 600;
    color: var(--ink);
  }
  .hero-stage-link:hover { color: var(--brand); }

  /* Hero Editorial Spec Strip */
  .spec-strip {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    border-top: 1px solid var(--line);
    background: #FAFAF8;
  }
  .spec-cell {
    padding: 18px 24px;
    border-right: 1px solid var(--line);
  }
  .spec-cell:last-child { border-right: none; }
  .spec-k {
    font-size: 11.5px;
    color: var(--ink-3);
    margin-bottom: 4px;
  }
  .spec-v {
    font-size: 16px;
    font-weight: 650;
    color: var(--ink);
    letter-spacing: -0.01em;
    line-height: 1.35;
  }
  .spec-v-sm {
    font-size: 13px;
    font-weight: 500;
    color: var(--ink-2);
    line-height: 1.45;
  }
  .spec-sub {
    font-size: 12px;
    color: var(--ink-3);
    margin-top: 2px;
  }

  /* Video Asset Grid */
  .media-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 20px;
  }
  .media-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-sm);
    transition: box-shadow .18s ease, border-color .18s ease;
  }
  .media-card:hover {
    border-color: var(--line-strong);
    box-shadow: var(--shadow-md);
  }
  .media-card.is-raw {
    border-color: var(--brand-line);
  }
  .video-stage {
    position: relative;
    background: #121417;
    aspect-ratio: 9 / 11.8;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .video-stage video {
    width: 100%;
    height: 100%;
    object-fit: contain;
    background: #121417;
    display: block;
  }
  .media-body {
    padding: 16px 18px 18px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
  }
  .media-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .media-spec {
    font-size: 12px;
    color: var(--ink-3);
  }
  .media-title {
    margin: 0;
    font-size: 15.5px;
    font-weight: 600;
    line-height: 1.4;
    color: var(--ink);
  }
  .media-tip {
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--ink-2);
  }
  .media-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: auto;
    padding-top: 10px;
  }

  /* Visual Gallery Grid */
  .gallery-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(235px, 1fr));
    gap: 18px;
  }
  .gallery-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-sm);
    transition: transform .18s ease, box-shadow .18s ease, border-color .18s ease;
  }
  .gallery-card:hover {
    transform: translateY(-2px);
    border-color: var(--line-strong);
    box-shadow: var(--shadow-md);
  }
  .gallery-thumb {
    position: relative;
    background: var(--stone);
    aspect-ratio: 3 / 4;
    overflow: hidden;
    cursor: zoom-in;
    border: none;
    padding: 0;
    width: 100%;
    text-align: left;
  }
  .gallery-thumb.is-wide {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px;
    background: #EAE8E1;
  }
  .gallery-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform .35s ease;
  }
  .gallery-thumb.is-wide img {
    height: auto;
    max-height: 100%;
    object-fit: contain;
    border-radius: 8px;
    box-shadow: 0 8px 20px -10px rgba(15, 23, 42, 0.32);
  }
  .gallery-card:hover .gallery-thumb img { transform: scale(1.025); }
  .gallery-zoom-hint {
    position: absolute;
    right: 10px;
    bottom: 10px;
    width: 30px;
    height: 30px;
    border-radius: 999px;
    background: rgba(20, 22, 26, 0.72);
    color: #fff;
    display: flex;
    align-items: center;
    justify-content: center;
    opacity: 0;
    transition: opacity .16s ease;
  }
  .gallery-card:hover .gallery-zoom-hint { opacity: 1; }
  .gallery-foot {
    padding: 12px 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    border-top: 1px solid var(--line);
  }
  .gallery-title {
    font-size: 13px;
    font-weight: 550;
    color: var(--ink);
    line-height: 1.35;
  }
  .gallery-aspect {
    font-size: 11.5px;
    color: var(--ink-3);
    margin-top: 2px;
  }

  /* Gift Codes */
  .code-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
    gap: 16px;
  }
  .code-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    padding: 18px 20px;
    box-shadow: var(--shadow-sm);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .code-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 12px;
    border-bottom: 1px dashed var(--line-strong);
  }
  .code-value {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    font-size: 19px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--ink);
  }
  .code-channel {
    font-size: 12px;
    font-weight: 550;
    color: var(--brand);
  }
  .code-reward {
    font-size: 13.5px;
    color: var(--ink);
  }
  .code-path {
    font-size: 12px;
    color: var(--ink-3);
  }

  /* Script Reference Cards */
  .script-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px;
  }
  .script-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    padding: 22px 24px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    box-shadow: var(--shadow-sm);
  }
  .script-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .script-tags-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .script-card h3 {
    margin: 0;
    font-size: 16.5px;
    font-weight: 650;
    line-height: 1.4;
    letter-spacing: -0.01em;
    color: var(--ink);
  }
  .beat-list {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--line);
  }
  .beat-row {
    display: grid;
    grid-template-columns: 74px minmax(0, 1fr);
    gap: 12px;
    padding: 11px 0;
    border-bottom: 1px solid var(--line);
    font-size: 13.5px;
    line-height: 1.6;
  }
  .beat-label {
    font-size: 12px;
    font-weight: 600;
    color: var(--ink-3);
    padding-top: 2px;
  }
  .beat-text { color: var(--ink-2); }
  .script-hashtags {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 12px;
    color: var(--ink-3);
    margin-top: auto;
  }

  /* Business Cooperation & Official Partner Desk */
  .partner-desk {
    display: grid;
    grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
    gap: 28px;
    align-items: start;
  }
  .desk-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-xl);
    padding: 32px;
    box-shadow: var(--shadow-md);
  }
  .desk-title {
    margin: 8px 0 6px;
    font-size: 22px;
    font-weight: 650;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .desk-meta {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 13px;
    color: var(--ink-2);
    margin-bottom: 14px;
  }
  .desk-note {
    margin: 0 0 22px;
    font-size: 14px;
    line-height: 1.7;
    color: var(--ink-2);
  }
  .contact-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 26px;
  }
  .contact-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 14px;
    border-radius: 12px;
    background: #FAFAF8;
    border: 1px solid var(--line);
    transition: border-color .15s ease, background .15s ease;
  }
  .contact-row:hover {
    background: var(--stone);
    border-color: var(--line-strong);
  }
  .contact-left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }
  .contact-icon {
    width: 34px;
    height: 34px;
    border-radius: 10px;
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--ink);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .contact-label {
    font-size: 11.5px;
    color: var(--ink-3);
    line-height: 1.2;
  }
  .contact-val {
    font-size: 14.5px;
    font-weight: 600;
    color: var(--ink);
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    word-break: break-all;
  }
  .process-list {
    list-style: none;
    margin: 0;
    padding: 22px 0 0;
    border-top: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .process-item {
    display: grid;
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 12px;
    align-items: start;
  }
  .process-num {
    font-size: 12px;
    font-weight: 700;
    color: var(--brand);
    background: var(--brand-soft);
    height: 26px;
    border-radius: 8px;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .process-item strong {
    display: block;
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
    margin-bottom: 2px;
  }
  .process-item p {
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--ink-2);
  }

  /* Compliance Accordion */
  .compliance-details {
    margin-top: 22px;
    padding-top: 18px;
    border-top: 1px solid var(--line);
  }
  .compliance-details summary {
    list-style: none;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 13.5px;
    font-weight: 600;
    color: var(--ink-2);
  }
  .compliance-details summary::-webkit-details-marker { display: none; }
  .compliance-details summary:hover { color: var(--ink); }
  .compliance-details[open] summary svg { transform: rotate(180deg); }
  .compliance-details ol {
    margin: 12px 0 0;
    padding-left: 18px;
    font-size: 13px;
    line-height: 1.65;
    color: var(--ink-2);
  }
  .compliance-details li { margin-bottom: 6px; }

  /* Inquiry Form */
  .form-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 16px;
  }
  .form-row-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .field label {
    font-size: 12.5px;
    font-weight: 550;
    color: var(--ink-2);
  }
  .field input, .field select {
    height: 44px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: #FAFAF8;
    color: var(--ink);
    font-size: 14px;
    outline: none;
    transition: border-color .15s ease, background .15s ease, box-shadow .15s ease;
  }
  .field input::placeholder { color: var(--ink-3); }
  .field input:focus, .field select:focus {
    background: var(--surface);
    border-color: var(--brand);
    box-shadow: 0 0 0 3px rgba(17, 122, 83, 0.12);
  }
  .form-submit {
    width: 100%;
    height: 46px;
    border-radius: 12px;
    font-size: 14.5px;
    font-weight: 600;
    margin-top: 4px;
  }
  .form-feedback {
    margin-top: 12px;
    font-size: 13px;
    line-height: 1.55;
    min-height: 20px;
  }
  .form-feedback.ok { color: var(--brand); }
  .form-feedback.err { color: #B91C1C; }

  /* Index Hub Hero & Portfolio Cards */
  .hub-hero {
    padding: 40px 0 32px;
  }
  .hub-hero h1 {
    margin: 10px 0 14px;
    font-size: 40px;
    font-weight: 700;
    letter-spacing: -0.03em;
    line-height: 1.18;
    color: var(--ink);
    max-width: 22ch;
  }
  .hub-hero p {
    margin: 0;
    font-size: 16px;
    line-height: 1.7;
    color: var(--ink-2);
    max-width: 62ch;
  }
  .hub-stats {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 16px;
    margin-top: 32px;
    padding-top: 26px;
    border-top: 1px solid var(--line);
  }
  .hub-stat-num {
    font-size: 24px;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .hub-stat-label {
    font-size: 13px;
    color: var(--ink-3);
    margin-top: 3px;
  }
  .portfolio-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
    gap: 22px;
  }
  .portfolio-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow-sm);
    transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease;
  }
  .portfolio-card:hover {
    transform: translateY(-3px);
    border-color: var(--line-strong);
    box-shadow: var(--shadow-lg);
  }
  .portfolio-cover {
    position: relative;
    aspect-ratio: 16 / 10;
    background: var(--stone);
    overflow: hidden;
  }
  .portfolio-cover-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 22%;
    transition: transform .4s ease;
  }
  .portfolio-card:hover .portfolio-cover-img { transform: scale(1.035); }
  .portfolio-cover-scrim {
    position: absolute;
    inset: 0;
    background: linear-gradient(180deg, rgba(16, 18, 22, 0.02) 45%, rgba(16, 18, 22, 0.56) 100%);
    pointer-events: none;
  }
  .portfolio-icon-badge {
    position: absolute;
    left: 16px;
    bottom: 14px;
    width: 46px;
    height: 46px;
    border-radius: 12px;
    object-fit: cover;
    border: 2px solid rgba(255, 255, 255, 0.92);
    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.25);
  }
  .portfolio-rate-chip {
    position: absolute;
    right: 14px;
    top: 14px;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.92);
    backdrop-filter: blur(8px);
    color: var(--ink);
    font-size: 12px;
    font-weight: 600;
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  }
  .portfolio-rate-chip.live {
    color: var(--brand);
  }
  .portfolio-body {
    padding: 18px 20px 20px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    flex: 1;
  }
  .portfolio-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }
  .portfolio-body h3 {
    margin: 0;
    font-size: 18px;
    font-weight: 650;
    letter-spacing: -0.015em;
    color: var(--ink);
  }
  .portfolio-genre {
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .portfolio-desc {
    margin: 0;
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--ink-2);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .portfolio-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: auto;
    padding-top: 12px;
    border-top: 1px solid var(--line);
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .portfolio-go {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-weight: 600;
    color: var(--ink);
    transition: color .15s ease, transform .15s ease;
  }
  .portfolio-card:hover .portfolio-go {
    color: var(--brand);
    transform: translateX(2px);
  }

  /* Empty State */
  .empty-panel {
    background: var(--surface);
    border: 1px dashed var(--line-strong);
    border-radius: var(--radius-lg);
    padding: 28px;
    color: var(--ink-2);
    font-size: 14px;
  }

  /* Lightbox Modal */
  .lightbox {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(16, 18, 22, 0.88);
    backdrop-filter: blur(10px);
    display: none;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }
  .lightbox.open { display: flex; }
  .lightbox-inner {
    max-width: 920px;
    width: 100%;
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
  }
  .lightbox-img {
    max-width: 100%;
    max-height: 78vh;
    border-radius: 12px;
    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    object-fit: contain;
    background: #0f1114;
  }
  .lightbox-bar {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: #F3F4F6;
    font-size: 13.5px;
    flex-wrap: wrap;
  }
  .lightbox-close {
    position: fixed;
    top: 20px;
    right: 20px;
    width: 40px;
    height: 40px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.2);
    background: rgba(255, 255, 255, 0.1);
    color: #fff;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .lightbox-close:hover { background: rgba(255, 255, 255, 0.2); }

  /* Footer */
  .site-footer {
    border-top: 1px solid var(--line);
    background: var(--surface);
  }
  .footer-inner {
    max-width: 1160px;
    margin: 0 auto;
    padding: 28px 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    font-size: 12.5px;
    color: var(--ink-3);
  }
  .footer-links { display: flex; gap: 20px; flex-wrap: wrap; }
  .footer-links a:hover { color: var(--ink); }

  /* Top Quick Direct Contact Bar */
  .direct-bar {
    margin-top: 20px;
    padding: 12px 16px;
    border-radius: var(--radius-md);
    background: var(--surface);
    border: 1px solid var(--brand-line);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    flex-wrap: wrap;
    box-shadow: var(--shadow-sm);
  }
  .direct-bar-left {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .direct-bar-wechat {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 700;
    color: var(--brand);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 14.5px;
  }
  .direct-bar-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .scripts-collapse {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    padding: 18px 22px;
    box-shadow: var(--shadow-sm);
  }
  .scripts-collapse summary {
    cursor: pointer;
    list-style: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    font-size: 15px;
    font-weight: 650;
    color: var(--ink);
  }
  .scripts-collapse summary::-webkit-details-marker { display: none; }
  .scripts-collapse[open] summary {
    margin-bottom: 18px;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--line);
  }

  /* Toast */
  .toast {
    position: fixed;
    bottom: 28px;
    left: 50%;
    transform: translateX(-50%) translateY(8px);
    background: var(--ink);
    color: #FFFFFF;
    padding: 10px 18px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 550;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
    opacity: 0;
    pointer-events: none;
    transition: opacity .18s ease, transform .18s ease;
    z-index: 95;
  }
  .toast.show {
    opacity: 1;
    transform: translateX(-50%) translateY(0);
  }

  /* Responsive */
  @media (max-width: 960px) {
    .hero-grid { grid-template-columns: 1fr; padding: 26px 24px 24px; gap: 26px; }
    .hero-stage { max-width: 340px; justify-self: center; }
    .spec-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .spec-cell:nth-child(2) { border-right: none; }
    .spec-cell:nth-child(1), .spec-cell:nth-child(2) { border-bottom: 1px solid var(--line); }
    .script-grid { grid-template-columns: 1fr; }
    .partner-desk { grid-template-columns: 1fr; }
    .header-nav { display: none; }
  }
  @media (max-width: 640px) {
    .header-inner { padding: 0 16px; height: 58px; }
    .brand-sep, .brand-sub { display: none; }
    .page-wrap { padding: 18px 16px 72px; }
    .hero-grid { padding: 20px 18px; }
    .hero-title { font-size: 26px; }
    .hero-lead { font-size: 14.5px; }
    .highlights { grid-template-columns: 1fr; gap: 10px; }
    .spec-strip { grid-template-columns: 1fr; }
    .spec-cell { border-right: none; border-bottom: 1px solid var(--line); padding: 14px 18px; }
    .spec-cell:last-child { border-bottom: none; }
    .desk-card { padding: 22px 18px; }
    .form-row-2 { grid-template-columns: 1fr; }
    .hub-hero h1 { font-size: 28px; }
    .hub-stats { grid-template-columns: 1fr; gap: 14px; }
    .portfolio-grid, .media-grid { grid-template-columns: 1fr; }
    .gallery-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
    .beat-row { grid-template-columns: 1fr; gap: 3px; }
  }
`;

function renderTopDirectBarHtml(contact?: CreatorPartnerContact | null): string {
  if (!contact?.wechat_id && !contact?.contact_phone && !contact?.contact_email) {
    return '';
  }
  return `
    <div class="direct-bar">
      <div class="direct-bar-left">
        <span>官方商务直联（${escapeHtml(formatStudioDisplayName(contact?.studio_name))}）</span>
        ${
          contact?.wechat_id
            ? `<span class="direct-bar-wechat">${ICONS.wechat}<span>微信：${escapeHtml(contact.wechat_id)}</span></span>`
            : ''
        }
        ${contact?.contact_phone ? `<span>电话：${escapeHtml(contact.contact_phone)}</span>` : ''}
      </div>
      <div class="direct-bar-actions">
        ${
          contact?.wechat_id
            ? `<button class="btn btn-brand btn-sm" type="button" data-copy="${escapeHtml(contact.wechat_id)}">${ICONS.copy}<span>复制商务微信号</span></button>`
            : ''
        }
        <a class="btn btn-outline btn-sm" href="#partner-desk">留联系方式让我找你</a>
      </div>
    </div>`;
}

function renderContactRowsHtml(contact?: CreatorPartnerContact | null): string {
  const rows: string[] = [];
  if (contact?.wechat_id) {
    rows.push(`
      <div class="contact-row">
        <div class="contact-left">
          <span class="contact-icon">${ICONS.wechat}</span>
          <div>
            <div class="contact-label">商务微信</div>
            <div class="contact-val">${escapeHtml(contact.wechat_id)}</div>
          </div>
        </div>
        <button class="btn btn-outline btn-xs" type="button" data-copy="${escapeHtml(contact.wechat_id)}">${ICONS.copy}<span>复制微信号</span></button>
      </div>`);
  }
  if (contact?.contact_phone) {
    rows.push(`
      <div class="contact-row">
        <div class="contact-left">
          <span class="contact-icon">${ICONS.phone}</span>
          <div>
            <div class="contact-label">联系电话</div>
            <div class="contact-val">${escapeHtml(contact.contact_phone)}</div>
          </div>
        </div>
        <button class="btn btn-outline btn-xs" type="button" data-copy="${escapeHtml(contact.contact_phone)}">${ICONS.copy}<span>复制号码</span></button>
      </div>`);
  }
  if (contact?.contact_email) {
    rows.push(`
      <div class="contact-row">
        <div class="contact-left">
          <span class="contact-icon">${ICONS.mail}</span>
          <div>
            <div class="contact-label">商务邮箱</div>
            <div class="contact-val">${escapeHtml(contact.contact_email)}</div>
          </div>
        </div>
        <button class="btn btn-outline btn-xs" type="button" data-copy="${escapeHtml(contact.contact_email)}">${ICONS.copy}<span>复制邮箱</span></button>
      </div>`);
  }
  if (!rows.length) {
    return `<div class="empty-panel" style="padding:16px 18px;margin-bottom:22px;">请在右侧填写合作意向与联系方式，幸运呱发行商务团队将在工作日 2 小时内主动与您对接。</div>`;
  }
  return `<div class="contact-list">${rows.join('')}</div>`;
}

export function renderSingleGameCreatorKitHtml(
  payload: PublicCreatorKitPayload,
  catalog: PublicCreatorKitIndexItem[],
  basePrefix = '/game-analysis',
  partnerContact?: CreatorPartnerContact | null,
): string {
  const prefix = basePrefix.endsWith('/') ? basePrefix.slice(0, -1) : basePrefix;
  const contact = partnerContact || null;
  const studioName = formatStudioDisplayName(contact?.studio_name);
  const partnerSla = formatPartnerSla(contact?.response_sla);
  const partnerNote = formatPartnerNote(contact?.cooperate_note);

  const rawVideos = payload.videos.filter((v) => v.watermark_free);
  const refVideos = payload.videos.filter((v) => !v.watermark_free);
  const heroPreview = pickHeroPreviewImage(payload.images);

  const hasLiveSv = Boolean(
    payload.commission.live_shortvideo_open && (payload.commission.live_shortvideo_reg_pct || 0) > 0,
  );
  const liveBackflow = Number(payload.commission.live_shortvideo_backflow_pct || 0);
  // 严格展示线上真实 CPS 分成；未开通时诚实展示「暂未开通 / 商务洽谈」，绝不用建议值伪装线上实设
  const commissionMain = hasLiveSv
    ? liveBackflow > 0
      ? `${payload.commission.live_shortvideo_reg_pct}% + ${liveBackflow}%`
      : `${payload.commission.live_shortvideo_reg_pct}%`
    : '暂未开通';
  const commissionSub = hasLiveSv
    ? liveBackflow > 0
      ? `微信视频号线上实设：注册 ${payload.commission.live_shortvideo_reg_pct}% + 30天回流 ${liveBackflow}%`
      : `微信视频号线上实设：注册分成 ${payload.commission.live_shortvideo_reg_pct}%`
    : '微信视频号 CPS 暂未开启（可联系商务定向开通或走达人合作）';
  const hasDouyinSupport = Boolean(getGameDescriptor(payload.game_key)?.douyinAppId);

  const switcherHtml = catalog
    .map((item) => {
      const active = item.game_key === payload.game_key;
      return `<a class="rail-item${active ? ' active' : ''}" href="${escapeHtml(prefix)}/creator-kit/${escapeHtml(item.game_key)}">
        <img src="${escapeHtml(prefix + item.icon_path)}" alt="" onerror="this.style.display='none'" />
        <span>${escapeHtml(item.display_name)}</span>
      </a>`;
    })
    .join('');

  const sellingPointsHtml = payload.selling_points
    .map((pt) => `<li>${escapeHtml(pt)}</li>`)
    .join('');

  const videoFilterHtml =
    payload.videos.length > 1 && rawVideos.length > 0 && refVideos.length > 0
      ? `<div class="segmented" role="tablist" aria-label="视频类型筛选">
          <button class="seg-btn active" type="button" data-video-filter="all">全部 (${payload.videos.length})</button>
          <button class="seg-btn" type="button" data-video-filter="raw">无水印实机 (${rawVideos.length})</button>
          <button class="seg-btn" type="button" data-video-filter="ref">参考样片 (${refVideos.length})</button>
        </div>`
      : '';

  const videosHtml = payload.videos.length
    ? payload.videos
        .map((v) => {
          const tag = cleanVideoTag(v);
          const landscape = isLandscapeSpec(v.resolution);
          const title = cleanVideoTitle(v.label);
          return `
      <article class="media-card${v.watermark_free ? ' is-raw' : ''}" data-video-kind="${v.watermark_free ? 'raw' : 'ref'}">
        <div class="video-stage ${landscape ? 'is-landscape' : 'is-portrait'}">
          <video controls playsinline preload="metadata" src="${escapeHtml(v.url)}#t=0.5"></video>
        </div>
        <div class="media-body">
          <div class="media-meta-row">
            <span class="tag ${tag.tone === 'primary' ? 'tag-primary' : 'tag-neutral'}">${escapeHtml(tag.text)}</span>
            <span class="media-spec">${escapeHtml(v.resolution)} · ${escapeHtml(v.duration_hint)}</span>
          </div>
          <h3 class="media-title">${escapeHtml(title)}</h3>
          <p class="media-tip">${escapeHtml(v.usage_tip)}</p>
          <div class="media-actions">
            <a class="btn btn-dark btn-sm" href="${escapeHtml(v.url)}" download target="_blank" rel="noopener">${ICONS.download}<span>下载原片</span></a>
            <button class="btn btn-outline btn-sm" type="button" data-copy="${escapeHtml(v.url)}">${ICONS.copy}<span>复制链接</span></button>
          </div>
        </div>
      </article>`;
        })
        .join('')
    : `<div class="empty-panel">
        <strong style="display:block;color:var(--ink);margin-bottom:6px;">《${escapeHtml(payload.display_name)}》高清实机画面整理中</strong>
        可直接在微信搜「${escapeHtml(payload.wechat_search_name)}」体验试玩，或加商务微信要指定关卡的录屏素材。
      </div>`;

  const imagesHtml = payload.images.length
    ? `<section class="section" id="gallery">
        <div class="section-head">
          <div>
            <h2>游戏截图与封面图</h2>
            <p class="section-desc">可直接用于视频封面或图文配图，点图看高清原图</p>
          </div>
          <span class="media-spec">共 ${payload.images.length} 张</span>
        </div>
        <div class="gallery-grid">
          ${payload.images
            .map((img) => {
              const wide = isLandscapeSpec(img.aspect);
              const title = cleanImageTitle(img.label);
              return `
            <article class="gallery-card">
              <button class="gallery-thumb${wide ? ' is-wide' : ''}" type="button" data-lightbox-src="${escapeHtml(img.url)}" data-lightbox-title="${escapeHtml(title)}" data-lightbox-meta="${escapeHtml(img.aspect)}">
                <img src="${escapeHtml(img.url)}" alt="${escapeHtml(title)}" loading="lazy" />
                <span class="gallery-zoom-hint">${ICONS.expand}</span>
              </button>
              <div class="gallery-foot">
                <div style="min-width:0;">
                  <div class="gallery-title">${escapeHtml(title)}</div>
                  <div class="gallery-aspect">${escapeHtml(img.aspect)}</div>
                </div>
                <a class="btn btn-outline btn-xs" href="${escapeHtml(img.url)}" download target="_blank" rel="noopener">${ICONS.download}<span>下载</span></a>
              </div>
            </article>`;
            })
            .join('')}
        </div>
      </section>`
    : '';

  const giftCodesHtml = payload.gift_codes.length
    ? `<section class="section" id="codes">
        <div class="section-head">
          <div>
            <div class="section-eyebrow">Player Rewards</div>
            <h2>玩家福利口令</h2>
            <p class="section-desc">以下口令均已在线上版本生效，可用于视频结尾引导或置顶首评，帮助提升观众搜索转化</p>
          </div>
        </div>
        <div class="code-grid">
          ${payload.gift_codes
            .map(
              (gc) => `
            <article class="code-card">
              <div class="code-head">
                <span class="code-value">${escapeHtml(gc.code)}</span>
                <button class="btn btn-outline btn-xs" type="button" data-copy="${escapeHtml(gc.code)}">${ICONS.copy}<span>复制</span></button>
              </div>
              <div class="code-channel">${escapeHtml(gc.channel_hint)}</div>
              <div class="code-reward">${escapeHtml(gc.reward_desc)}</div>
              <div class="code-path">兑换路径：${escapeHtml(gc.redeem_path)}</div>
            </article>`,
            )
            .join('')}
        </div>
      </section>`
    : '';

  const personas = Array.from(
    new Map(payload.scripts.map((s) => [s.persona_key, s.persona_label])).entries(),
  );
  const personaTabsHtml =
    personas.length > 1
      ? `<div class="segmented" role="tablist" aria-label="内容风格筛选">
          <button class="seg-btn active" type="button" data-persona="all">全部 (${payload.scripts.length})</button>
          ${personas
            .map(
              ([k, label]) =>
                `<button class="seg-btn" type="button" data-persona="${escapeHtml(k)}">${escapeHtml(label)}</button>`,
            )
            .join('')}
        </div>`
      : '';

  const scriptsHtml = payload.scripts
    .map((s) => {
      const fullCopy = [
        `切入标题：${s.title}`,
        `画面重点：${s.hook_0_3s} ${s.body_4_12s}`,
        `结尾引导：${s.cta_13_18s}`,
        s.recommended_code ? `可用口令：${s.recommended_code}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      return `
      <article class="script-card" data-persona="${escapeHtml(s.persona_key)}">
        <div class="script-head">
          <div class="script-tags-top">
            <span class="tag tag-neutral">${escapeHtml(s.persona_label)}</span>
            ${s.recommended_code ? `<span class="tag tag-primary">口令 ${escapeHtml(s.recommended_code)}</span>` : ''}
          </div>
          <button class="btn btn-outline btn-xs" type="button" data-copy="${escapeHtml(fullCopy)}">${ICONS.copy}<span>复制要点</span></button>
        </div>
        <h3>${escapeHtml(s.title)}</h3>
        <div class="beat-list">
          <div class="beat-row"><div class="beat-label">开场切入</div><div class="beat-text">${escapeHtml(s.hook_0_3s)}</div></div>
          <div class="beat-row"><div class="beat-label">实机展示</div><div class="beat-text">${escapeHtml(s.body_4_12s)}</div></div>
          <div class="beat-row"><div class="beat-label">结尾引导</div><div class="beat-text">${escapeHtml(s.cta_13_18s)}</div></div>
        </div>
        <div class="script-hashtags">${s.tags.map((t) => `<span>#${escapeHtml(t)}</span>`).join('')}</div>
      </article>`;
    })
    .join('');

  const complianceHtml = payload.compliance_rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(payload.display_name)} · 官方发行合作与素材中心 | 幸运呱游戏</title>
  <link rel="icon" href="${escapeHtml(prefix)}/brand/favicon.svg" type="image/svg+xml" />
  <style>${SHARED_CSS}</style>
</head>
<body>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand-link" href="${escapeHtml(prefix)}/creator-kit">
        <img class="brand-mark" src="${escapeHtml(prefix)}/brand/logo-mark.png" alt="幸运呱游戏" onerror="this.src='${escapeHtml(prefix)}/brand/favicon.svg'" />
        <span class="brand-name">幸运呱游戏</span>
        <span class="brand-sep"></span>
        <span class="brand-sub">商务与内容合作中心</span>
      </a>
      <nav class="header-nav" aria-label="页面导航">
        <a href="#media">视频素材</a>
        ${payload.images.length ? '<a href="#gallery">视觉图集</a>' : ''}
        ${payload.gift_codes.length ? '<a href="#codes">福利口令</a>' : ''}
        <a href="#scripts">创作参考</a>
        <a href="#partner-desk">商务对接</a>
      </nav>
      <div class="header-actions">
        <a class="btn btn-outline btn-sm" href="${escapeHtml(prefix)}/creator-kit">全部产品</a>
        <a class="btn btn-dark btn-sm" href="#partner-desk">商务对接</a>
      </div>
    </div>
  </header>

  <main class="page-wrap">
    <nav class="game-rail" aria-label="切换合作产品">${switcherHtml}</nav>

    <section class="hero-shell">
      <div class="hero-grid">
        <div>
          <div class="hero-identity">
            <img class="hero-icon" src="${escapeHtml(prefix + payload.icon_path)}" alt="${escapeHtml(payload.display_name)}" onerror="this.style.display='none'" />
            <div>
              <div class="hero-kicker">
                <span class="tag tag-primary"><span class="status-dot"></span>${escapeHtml(cleanTierLabel(payload.tier_badge))}</span>
                <span class="hero-genre">${escapeHtml(payload.genre_tag)}</span>
              </div>
              <h1 class="hero-title">${escapeHtml(payload.display_name)}</h1>
            </div>
          </div>

          <p class="hero-lead">${escapeHtml(payload.one_liner)}</p>
          <ul class="highlights">${sellingPointsHtml}</ul>

          <div class="hero-cta-row">
            <a class="btn btn-dark" href="#media">${ICONS.download}<span>下载实机素材</span></a>
            ${
              contact?.wechat_id
                ? `<button class="btn btn-brand" type="button" data-copy="${escapeHtml(contact.wechat_id)}">${ICONS.wechat}<span>复制商务微信：${escapeHtml(contact.wechat_id)}</span></button>`
                : `<a class="btn btn-outline" href="#partner-desk">联系商务合作</a>`
            }
          </div>

          <div class="hero-meta-copy">
            <button class="inline-copy" type="button" data-copy="${escapeHtml(payload.wechat_search_name)}">
              <span>小游戏名称</span><code>${escapeHtml(payload.wechat_search_name)}</code>${ICONS.copy}
            </button>
            ${
              payload.wechat_app_id
                ? `<button class="inline-copy" type="button" data-copy="${escapeHtml(payload.wechat_app_id)}">
                    <span>AppID</span><code>${escapeHtml(payload.wechat_app_id)}</code>${ICONS.copy}
                  </button>`
                : ''
            }
          </div>
        </div>

        <div class="hero-stage">
          <div class="hero-poster-frame">
            ${
              heroPreview
                ? `<img src="${escapeHtml(heroPreview.url)}" alt="${escapeHtml(payload.display_name)} 视觉封面" />`
                : `<img src="${escapeHtml(prefix + payload.icon_path)}" alt="${escapeHtml(payload.display_name)}" />`
            }
          </div>
          <div class="hero-stage-foot">
            <span>${payload.videos.length} 支实机视频 · ${payload.images.length} 张高清视觉图</span>
            <a class="hero-stage-link" href="#media">${ICONS.play}<span>预览素材</span></a>
          </div>
        </div>
      </div>

      <div class="spec-strip">
        <div class="spec-cell">
          <div class="spec-k">合作与结算方式</div>
          <div class="spec-v">官方纯 CPS 结算</div>
          <div class="spec-sub">平台按有效活跃自动结算，无前置费用</div>
        </div>
        <div class="spec-cell">
          <div class="spec-k">短视频合作分成</div>
          <div class="spec-v">${escapeHtml(commissionMain)}</div>
          <div class="spec-sub">${escapeHtml(commissionSub)}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-k">支持挂载平台</div>
          <div class="spec-v">${hasDouyinSupport ? '微信视频号 · 抖音' : '微信视频号'}</div>
          <div class="spec-sub">${hasDouyinSupport ? '双端小游戏已上线，同时支持小红书、B 站及快手内容合作' : '当前为微信小游戏端，同时支持小红书、B 站及快手内容合作'}</div>
        </div>
        <div class="spec-cell">
          <div class="spec-k">核心受众画像</div>
          <div class="spec-v-sm">${escapeHtml(payload.target_audience)}</div>
        </div>
      </div>
    </section>

    <section class="section" id="media">
      <div class="section-head">
        <div>
          <h2>实机视频素材</h2>
          <p class="section-desc">提供干净无字幕的实机录屏，直接下载按自己的风格剪辑配音即可</p>
        </div>
        ${videoFilterHtml}
      </div>
      <div class="media-grid" id="mediaGrid">${videosHtml}</div>
    </section>

    ${imagesHtml}
    ${giftCodesHtml}

    <section class="section" id="scripts">
      <details class="scripts-collapse">
        <summary>
          <span>可选参考：${payload.scripts.length} 个实拍与解说切入方向（点开查看）</span>
          ${ICONS.chevron}
        </summary>
        ${personaTabsHtml ? `<div style="margin-bottom:16px;">${personaTabsHtml}</div>` : ''}
        <div class="script-grid" id="scriptGrid">${scriptsHtml}</div>
      </details>
    </section>

    <section class="section" id="partner-desk">
      <div class="section-head">
        <div>
          <h2>合作流程与商务对接</h2>
          <p class="section-desc">个人创作者在微信或抖音官方任务平台直接挂链结算；高产达人与 MCN 机构欢迎直接加微信聊多款打包合作</p>
        </div>
      </div>

      <div class="partner-desk">
        <div class="desk-card">
          <span class="tag tag-primary"><span class="status-dot"></span>${escapeHtml(partnerSla)}</span>
          <h3 class="desk-title">${escapeHtml(studioName)}</h3>
          <div class="desk-meta">
            <span>商务对接：<strong>${escapeHtml(contact?.contact_name || '发行商务')}</strong></span>
            <span>·</span>
            <span>深圳幸运呱自研团队</span>
          </div>
          <p class="desk-note">${escapeHtml(partnerNote)}</p>

          ${renderContactRowsHtml(contact)}

          <ol class="process-list">
            <li class="process-item">
              <span class="process-num">01</span>
              <div>
                <strong>下载干净实机画面</strong>
                <p>上方提供无水印、无字幕的游戏录屏和高清封面图，按你的账号风格配音或加开场剪辑。</p>
              </div>
            </li>
            <li class="process-item">
              <span class="process-num">02</span>
              <div>
                <strong>官方任务平台挂小游戏组件</strong>
                <p>在微信「视频号-个人中心-变现任务中心」或抖音「游戏发行人计划」搜「${escapeHtml(payload.display_name)}」直接挂载发布。</p>
              </div>
            </li>
            <li class="process-item">
              <span class="process-num">03</span>
              <div>
                <strong>官方自动结算 · 高量可谈额外激励</strong>
                <p>收益由平台按玩家有效活跃自动打款；稳定出片或 MCN 机构打包推多款，直接加微信沟通定制支持。</p>
              </div>
            </li>
          </ol>

          <details class="compliance-details">
            <summary>
              <span>查看平台挂载说明</span>
              ${ICONS.chevron}
            </summary>
            <ol>${complianceHtml}</ol>
          </details>
        </div>

        <div class="desk-card">
          <h3 class="desk-title" style="margin-top:0;">提交合作意向</h3>
          <p class="desk-note" style="margin-bottom:20px;">如果不方便加微信，也可以留一下你的平台和联系方式，我们在${escapeHtml(formatPartnerSlaWindow(contact?.response_sla))}主动联系你。</p>

          <form id="creatorClaimForm" class="form-grid">
            <div class="form-row-2">
              <div class="field">
                <label for="f-platform">主要发布平台</label>
                <select id="f-platform" name="platform">
                  <option value="wx_channels">微信视频号</option>
                  <option value="douyin">抖音</option>
                  <option value="xiaohongshu">小红书</option>
                  <option value="bilibili">B 站</option>
                  <option value="kuaishou">快手</option>
                </select>
              </div>
              <div class="field">
                <label for="f-tier">账号粉丝量级</label>
                <select id="f-tier" name="follower_tier">
                  <option value="0-1千（新号冷启）">1 千以下</option>
                  <option value="1千-1万（潜力腰尾）" selected>1 千 – 1 万</option>
                  <option value="1万-10万（垂直中腰）">1 万 – 10 万</option>
                  <option value="10万+（头部/机构MCN）">10 万以上 / MCN 机构</option>
                </select>
              </div>
            </div>

            <div class="field">
              <label for="f-name">创作者昵称或机构名称 *</label>
              <input id="f-name" name="creator_name" required maxlength="48" placeholder="请输入您的账号昵称或机构名称" />
            </div>

            <div class="field">
              <label for="f-contact">微信号 / 手机号 / 主页链接 *</label>
              <input id="f-contact" name="contact_handle" required maxlength="80" placeholder="便于商务人员及时联系对接" />
            </div>

            <button id="claimSubmitBtn" class="btn btn-dark form-submit" type="submit">提交合作意向</button>
          </form>
          <div id="claimFeedback" class="form-feedback" role="status" aria-live="polite"></div>
        </div>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <div>© ${new Date().getFullYear()} ${escapeHtml(studioName)} · LuckyGua Studio · 官方商务与内容合作门户</div>
      <div class="footer-links">
        <a href="${escapeHtml(prefix)}/creator-kit">全部合作产品</a>
        <a href="#media">视频素材</a>
        <a href="#partner-desk">商务对接</a>
      </div>
    </div>
  </footer>

  <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="图片预览">
    <button class="lightbox-close" type="button" id="lightboxClose" aria-label="关闭预览">${ICONS.close}</button>
    <div class="lightbox-inner">
      <img class="lightbox-img" id="lightboxImg" src="" alt="" />
      <div class="lightbox-bar">
        <div>
          <strong id="lightboxTitle"></strong>
          <span id="lightboxMeta" style="margin-left:10px;opacity:.7;font-size:12px;"></span>
        </div>
        <a class="btn btn-outline btn-sm" id="lightboxDownload" href="" download target="_blank" rel="noopener">${ICONS.download}<span>下载原图</span></a>
      </div>
    </div>
  </div>

  <div class="toast" id="toast">已复制到剪贴板</div>

  <script>
    (function () {
      var toast = document.getElementById('toast');
      var toastTimer = null;
      function showToast(msg) {
        toast.textContent = msg || '已复制到剪贴板';
        toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2000);
      }
      function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { showToast('已复制到剪贴板'); }).catch(function () { fallbackCopy(text); });
        } else {
          fallbackCopy(text);
        }
      }
      function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); showToast('已复制到剪贴板'); } catch (e) { showToast('请长按手动复制'); }
        document.body.removeChild(ta);
      }

      var lb = document.getElementById('lightbox');
      var lbImg = document.getElementById('lightboxImg');
      var lbTitle = document.getElementById('lightboxTitle');
      var lbMeta = document.getElementById('lightboxMeta');
      var lbDl = document.getElementById('lightboxDownload');
      function closeLightbox() {
        if (lb) lb.classList.remove('open');
      }
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeLightbox();
      });
      if (lb) {
        lb.addEventListener('click', function (e) {
          if (e.target === lb) closeLightbox();
        });
      }
      var lbClose = document.getElementById('lightboxClose');
      if (lbClose) lbClose.addEventListener('click', closeLightbox);

      document.addEventListener('click', function (e) {
        var copyBtn = e.target.closest('[data-copy]');
        if (copyBtn) {
          copyText(copyBtn.getAttribute('data-copy') || '');
          return;
        }
        var lbTrigger = e.target.closest('[data-lightbox-src]');
        if (lbTrigger && lb && lbImg) {
          var src = lbTrigger.getAttribute('data-lightbox-src') || '';
          lbImg.src = src;
          lbTitle.textContent = lbTrigger.getAttribute('data-lightbox-title') || '';
          lbMeta.textContent = lbTrigger.getAttribute('data-lightbox-meta') || '';
          lbDl.href = src;
          lb.classList.add('open');
          return;
        }
        var vBtn = e.target.closest('[data-video-filter]');
        if (vBtn) {
          var kind = vBtn.getAttribute('data-video-filter');
          document.querySelectorAll('[data-video-filter]').forEach(function (b) { b.classList.toggle('active', b === vBtn); });
          document.querySelectorAll('#mediaGrid .media-card').forEach(function (card) {
            card.style.display = (kind === 'all' || card.getAttribute('data-video-kind') === kind) ? '' : 'none';
          });
          return;
        }
        var pBtn = e.target.closest('[data-persona]');
        if (pBtn && pBtn.classList.contains('seg-btn')) {
          var key = pBtn.getAttribute('data-persona');
          document.querySelectorAll('[data-persona].seg-btn').forEach(function (b) { b.classList.toggle('active', b === pBtn); });
          document.querySelectorAll('#scriptGrid .script-card').forEach(function (card) {
            card.style.display = (key === 'all' || card.getAttribute('data-persona') === key) ? '' : 'none';
          });
        }
      });

      var claimForm = document.getElementById('creatorClaimForm');
      if (claimForm) {
        claimForm.addEventListener('submit', function (e) {
          e.preventDefault();
          var btn = document.getElementById('claimSubmitBtn');
          var fb = document.getElementById('claimFeedback');
          var fd = new FormData(claimForm);
          var body = {
            game_key: ${JSON.stringify(payload.game_key)},
            platform: String(fd.get('platform') || 'wx_channels'),
            creator_name: String(fd.get('creator_name') || '').trim(),
            contact_handle: String(fd.get('contact_handle') || '').trim(),
            follower_tier: String(fd.get('follower_tier') || '1千-1万（潜力腰尾）'),
          };
          if (!body.creator_name || !body.contact_handle) {
            fb.className = 'form-feedback err';
            fb.textContent = '请填写您的创作者昵称或机构名称，以及联系方式。';
            return;
          }
          btn.disabled = true;
          btn.textContent = '提交中…';
          fetch(${JSON.stringify(`${prefix}/api/public/creator-kit/claim`)}, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (j && j.ok) {
                fb.className = 'form-feedback ok';
                var bdExtra = ${JSON.stringify(contact?.wechat_id ? ` 如需加急沟通，也可直接添加商务微信：${contact.wechat_id}。` : '')};
                fb.textContent = (j.message || '合作意向已收到。') + bdExtra;
                showToast('合作意向已提交');
                claimForm.reset();
              } else {
                fb.className = 'form-feedback err';
                fb.textContent = (j && j.error) || '提交失败，请稍后重试。';
              }
            })
            .catch(function () {
              fb.className = 'form-feedback err';
              fb.textContent = '网络异常，请稍后再试。';
            })
            .finally(function () {
              btn.disabled = false;
              btn.textContent = '提交合作意向';
            });
        });
      }
    })();
  </script>
</body>
</html>`;
}

export function renderStudioCreatorKitIndexHtml(
  catalog: PublicCreatorKitIndexItem[],
  scenesMap: Map<string, Partial<WxCpsGameScenesStatus>>,
  partnerContact?: CreatorPartnerContact | null,
  basePrefix = '/game-analysis',
): string {
  const prefix = basePrefix.endsWith('/') ? basePrefix.slice(0, -1) : basePrefix;
  const contact = partnerContact || null;
  const studioName = formatStudioDisplayName(contact?.studio_name);
  const partnerSla = formatPartnerSla(contact?.response_sla);
  const partnerNote = formatPartnerNote(contact?.cooperate_note);

  const totalVideos = catalog.reduce((sum, item) => sum + (item.video_count || 0), 0);
  let liveOpenCount = 0;
  let maxLiveRegPct = 0;
  let maxLiveBfPct = 0;
  for (const item of catalog) {
    const scenes = scenesMap.get(item.game_key);
    if (scenes?.shortvideo?.open && Number(scenes.shortvideo.reg_pct || 0) > 0) {
      liveOpenCount += 1;
      const rp = Number(scenes.shortvideo.reg_pct || 0);
      const bp = Number(scenes.shortvideo.backflow_pct || 0);
      if (rp > maxLiveRegPct || (rp === maxLiveRegPct && bp > maxLiveBfPct)) {
        maxLiveRegPct = rp;
        maxLiveBfPct = bp;
      }
    }
  }
  const heroRateLabel =
    maxLiveRegPct > 0
      ? maxLiveBfPct > 0
        ? `最高 ${maxLiveRegPct}% + ${maxLiveBfPct}% 回流`
        : `最高 ${maxLiveRegPct}% 注册分成`
      : '商务直联定制分成';
  const heroSummaryText =
    liveOpenCount > 0
      ? `我们是深圳幸运呱自研小游戏团队，主做休闲解压和国风策略竖屏小游戏。当前已有 ${liveOpenCount} 款产品在微信视频号开放纯 CPS 挂载（线上实设${heroRateLabel}），下方可直接下载无水印实机录屏，欢迎达人和 MCN 机构直联合作。`
      : '我们是深圳幸运呱自研小游戏团队，主做休闲解压和国风策略竖屏小游戏。下方可直接下载各产品无水印实机录屏，欢迎达人和 MCN 机构直联商务合作。';

  const cardsHtml = catalog
    .map((item) => {
      const scenes = scenesMap.get(item.game_key);
      const livePct = scenes?.shortvideo?.open ? Number(scenes.shortvideo.reg_pct || 0) : 0;
      const liveBf = scenes?.shortvideo?.open ? Number(scenes.shortvideo.backflow_pct || 0) : 0;
      const rateChipText =
        livePct > 0
          ? liveBf > 0
            ? `线上短视频 CPS ${livePct}% + ${liveBf}%回流`
            : `线上短视频 CPS ${livePct}%`
          : '短视频 CPS 暂未开启';
      const coverSrc = item.cover_image_url || `${prefix}${item.icon_path}`;
      const imgCount = item.image_count || 0;
      return `
      <a class="portfolio-card" href="${escapeHtml(prefix)}/creator-kit/${escapeHtml(item.game_key)}">
        <div class="portfolio-cover">
          <img class="portfolio-cover-img" src="${escapeHtml(coverSrc)}" alt="${escapeHtml(item.display_name)}" loading="lazy" />
          <div class="portfolio-cover-scrim"></div>
          <img class="portfolio-icon-badge" src="${escapeHtml(prefix + item.icon_path)}" alt="" onerror="this.style.display='none'" />
          <span class="portfolio-rate-chip${livePct > 0 ? ' live' : ''}">${escapeHtml(rateChipText)}</span>
        </div>
        <div class="portfolio-body">
          <div class="portfolio-head">
            <h3>${escapeHtml(item.display_name)}</h3>
            <span class="tag tag-neutral">${escapeHtml(cleanTierLabel(item.tier_badge).split('·')[0].trim())}</span>
          </div>
          <div class="portfolio-genre">${escapeHtml(item.genre_tag)}</div>
          ${item.one_liner ? `<p class="portfolio-desc">${escapeHtml(item.one_liner)}</p>` : ''}
          <div class="portfolio-foot">
            <span>${item.video_count} 支实机视频${imgCount ? ` · ${imgCount} 张高清图` : ''}</span>
            <span class="portfolio-go"><span>看素材与分成</span>${ICONS.arrowRight}</span>
          </div>
        </div>
      </a>`;
    })
    .join('');

  const gameOptionsHtml = catalog
    .map(
      (item) =>
        `<option value="${escapeHtml(item.game_key)}">${escapeHtml(item.display_name)}（${escapeHtml(item.genre_tag)}）</option>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>幸运呱游戏 · 商务与内容合作中心 | LuckyGua Studio</title>
  <link rel="icon" href="${escapeHtml(prefix)}/brand/favicon.svg" type="image/svg+xml" />
  <style>${SHARED_CSS}</style>
</head>
<body>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand-link" href="${escapeHtml(prefix)}/creator-kit">
        <img class="brand-mark" src="${escapeHtml(prefix)}/brand/logo-mark.png" alt="幸运呱游戏" onerror="this.src='${escapeHtml(prefix)}/brand/favicon.svg'" />
        <span class="brand-name">幸运呱游戏</span>
        <span class="brand-sep"></span>
        <span class="brand-sub">商务与内容合作中心</span>
      </a>
      <nav class="header-nav" aria-label="页面导航">
        <a href="#portfolio">合作产品</a>
        <a href="#partner-desk">商务对接</a>
      </nav>
      <div class="header-actions">
        <a class="btn btn-dark btn-sm" href="#partner-desk">联系商务</a>
      </div>
    </div>
  </header>

  <main class="page-wrap">
    <section class="hub-hero">
      <h1>幸运呱自研小游戏 · 达人与 MCN 官方合作中心</h1>
      <p>${escapeHtml(heroSummaryText)}</p>
      ${renderTopDirectBarHtml(contact)}
      <div class="hub-stats">
        <div>
          <div class="hub-stat-num">${catalog.length} 款上线产品</div>
          <div class="hub-stat-label">覆盖水浒塔防、汉字策略、治愈花房、换装整理与休闲消除</div>
        </div>
        <div>
          <div class="hub-stat-num">${escapeHtml(heroRateLabel)}</div>
          <div class="hub-stat-label">按微信后台实设纯 CPS 自动结算，0 押金直挂</div>
        </div>
        <div>
          <div class="hub-stat-num">${totalVideos} 支实机素材</div>
          <div class="hub-stat-label">干净无字幕实机录屏与高清封面免费下载，不强制签约</div>
        </div>
      </div>
    </section>

    <section class="section" id="portfolio" style="margin-top:36px;">
      <div class="section-head">
        <div>
          <h2>开放合作产品</h2>
          <p class="section-desc">点开任意游戏即可看当前真实分成比例、下载无水印实机画面和截图</p>
        </div>
      </div>
      <div class="portfolio-grid">${cardsHtml}</div>
    </section>

    <section class="section" id="partner-desk">
      <div class="section-head">
        <div>
          <h2>商务对接与合作申请</h2>
          <p class="section-desc">个人创作者可直接挂载官方组件；高产作者与 MCN 机构直接加微信聊多款打包合作或定制素材</p>
        </div>
      </div>

      <div class="partner-desk">
        <div class="desk-card">
          <span class="tag tag-primary"><span class="status-dot"></span>${escapeHtml(partnerSla)}</span>
          <h3 class="desk-title">${escapeHtml(studioName)}</h3>
          <div class="desk-meta">
            <span>商务对接：<strong>${escapeHtml(contact?.contact_name || '发行商务')}</strong></span>
            <span>·</span>
            <span>深圳幸运呱自研团队</span>
          </div>
          <p class="desk-note">${escapeHtml(partnerNote)}</p>

          ${renderContactRowsHtml(contact)}

          <ol class="process-list">
            <li class="process-item">
              <span class="process-num">01</span>
              <div>
                <strong>选一款合适账号风格的游戏</strong>
                <p>点进上方产品页下载干净无字幕实机画面和封面图，按你的口播节奏自由剪辑。</p>
              </div>
            </li>
            <li class="process-item">
              <span class="process-num">02</span>
              <div>
                <strong>官方平台直接挂组件发布</strong>
                <p>在微信「视频号-个人中心-变现任务中心」或抖音「游戏发行人计划」搜游戏名挂载，无需垫资。</p>
              </div>
            </li>
            <li class="process-item">
              <span class="process-num">03</span>
              <div>
                <strong>高量达人与 MCN 打包合作</strong>
                <p>稳定出片达人或 MCN 机构直接加商务微信，沟通多款联动、定制录屏和额外激励。</p>
              </div>
            </li>
          </ol>
        </div>

        <div class="desk-card">
          <h3 class="desk-title" style="margin-top:0;">留联系方式，我们主动找你</h3>
          <p class="desk-note" style="margin-bottom:20px;">填一下你的主发平台和微信号，商务将在${escapeHtml(formatPartnerSlaWindow(contact?.response_sla))}主动联系你。</p>

          <form id="indexClaimForm" class="form-grid">
            <div class="field">
              <label for="i-game">意向合作产品</label>
              <select id="i-game" name="game_key">${gameOptionsHtml}</select>
            </div>
            <div class="field">
              <label for="i-platform">主要发布平台</label>
              <select id="i-platform" name="platform">
                <option value="wx_channels">微信视频号</option>
                <option value="douyin">抖音</option>
                <option value="xiaohongshu">小红书</option>
                <option value="bilibili">B 站</option>
                <option value="kuaishou">快手</option>
              </select>
            </div>
            <div class="field">
              <label for="i-name">创作者昵称或机构名称 *</label>
              <input id="i-name" name="creator_name" required maxlength="48" placeholder="请输入您的账号昵称或机构名称" />
            </div>
            <div class="field">
              <label for="i-contact">微信号 / 手机号 / 主页链接 *</label>
              <input id="i-contact" name="contact_handle" required maxlength="80" placeholder="便于商务人员及时联系对接" />
            </div>
            <button id="indexSubmitBtn" class="btn btn-dark form-submit" type="submit">提交合作意向</button>
          </form>
          <div id="indexFeedback" class="form-feedback" role="status" aria-live="polite"></div>
        </div>
      </div>
    </section>
  </main>

  <footer class="site-footer">
    <div class="footer-inner">
      <div>© ${new Date().getFullYear()} ${escapeHtml(studioName)} · LuckyGua Studio · 官方商务与内容合作门户</div>
      <div class="footer-links">
        <a href="#portfolio">合作产品</a>
        <a href="#partner-desk">商务对接</a>
      </div>
    </div>
  </footer>

  <div class="toast" id="toast">已复制到剪贴板</div>

  <script>
    (function () {
      var toast = document.getElementById('toast');
      var toastTimer = null;
      function showToast(msg) {
        toast.textContent = msg || '已复制到剪贴板';
        toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toast.classList.remove('show'); }, 2000);
      }
      function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { showToast('已复制到剪贴板'); }).catch(function () { fallbackCopy(text); });
        } else {
          fallbackCopy(text);
        }
      }
      function fallbackCopy(text) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); showToast('已复制到剪贴板'); } catch (e) { showToast('请长按手动复制'); }
        document.body.removeChild(ta);
      }
      document.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-copy]');
        if (!btn) return;
        copyText(btn.getAttribute('data-copy') || '');
      });
      var form = document.getElementById('indexClaimForm');
      if (form) {
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var btn = document.getElementById('indexSubmitBtn');
          var fb = document.getElementById('indexFeedback');
          var fd = new FormData(form);
          var body = {
            game_key: String(fd.get('game_key') || 'biehuang'),
            platform: String(fd.get('platform') || 'wx_channels'),
            creator_name: String(fd.get('creator_name') || '').trim(),
            contact_handle: String(fd.get('contact_handle') || '').trim(),
            follower_tier: '官网合作总站登记',
          };
          if (!body.creator_name || !body.contact_handle) {
            fb.className = 'form-feedback err';
            fb.textContent = '请填写您的创作者昵称或机构名称，以及联系方式。';
            return;
          }
          btn.disabled = true;
          btn.textContent = '提交中…';
          fetch(${JSON.stringify(`${prefix}/api/public/creator-kit/claim`)}, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
            .then(function (r) { return r.json(); })
            .then(function (j) {
              if (j && j.ok) {
                fb.className = 'form-feedback ok';
                fb.textContent = (j.message || '合作意向已收到。');
                showToast('合作意向已提交');
                form.reset();
              } else {
                fb.className = 'form-feedback err';
                fb.textContent = (j && j.error) || '提交失败，请稍后重试。';
              }
            })
            .catch(function () {
              fb.className = 'form-feedback err';
              fb.textContent = '网络异常，请稍后再试。';
            })
            .finally(function () {
              btn.disabled = false;
              btn.textContent = '提交合作意向';
            });
        });
      }
    })();
  </script>
</body>
</html>`;
}
