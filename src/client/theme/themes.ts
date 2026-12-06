import { theme as antdThemeApi, type ThemeConfig } from 'antd';

export type ThemeId = 'obsidian' | 'alabaster' | 'ivory' | 'glacier' | 'amethyst' | 'forest';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  /** 可视化预览小色卡（画布 / 卡片 / 主强调 / 辅助点缀） */
  swatches: [string, string, string, string];
  vars: {
    '--ga-bg': string;
    '--ga-bg-elevated': string;
    '--ga-bg-solid': string;
    '--ga-bg-muted': string;
    '--ga-bg-subtle': string;
    '--ga-header-bg': string;
    '--ga-border': string;
    '--ga-border-subtle': string;
    '--ga-border-strong': string;
    '--ga-specular': string;
    '--ga-mesh-dot': string;
    '--ga-text': string;
    '--ga-text-secondary': string;
    '--ga-text-muted': string;
    '--ga-accent': string;
    '--ga-accent-soft': string;
    '--ga-accent-hover': string;
    '--ga-accent-glow': string;
    '--ga-brand-emerald': string;
    '--ga-info': string;
    '--ga-success': string;
    '--ga-warning': string;
    '--ga-danger': string;
    '--ga-teal': string;
    '--ga-shadow-sm': string;
    '--ga-shadow-md': string;
    '--ga-shadow-lg': string;
    '--ga-card-shadow': string;
    '--ga-segmented-track': string;
    '--ga-segmented-active': string;
    '--ga-zero-num': string;
    '--ga-idle-label': string;
    '--ga-rev-num': string;
    '--ga-ad-num': string;
    '--ga-rank1-bg': string;
    '--ga-rank1-fg': string;
    '--ga-rank2-bg': string;
    '--ga-rank2-fg': string;
    '--ga-rank3-bg': string;
    '--ga-rank3-fg': string;
    '--ga-portfolio-bg': string;
    '--ga-portfolio-summary': string;
    '--ga-portfolio-badge-bg': string;
    '--ga-portfolio-badge-fg': string;
    '--ga-aurora-a': string;
    '--ga-aurora-b': string;
    '--ga-aurora-c': string;
  };
  chart: {
    tooltipBg: string;
    tooltipBorder: string;
    tooltipText: string;
    legendText: string;
    legendInactive: string;
    axisLine: string;
    axisLabel: string;
    splitLine: string;
    sparkFlat: string;
    channelTotal: string;
    channelWechat: string;
    channelDouyin: string;
    activityDau: string;
    activityAd: string;
    activityOnline: string;
  };
}

export const THEME_LIST: ThemePalette[] = [
  {
    id: 'obsidian',
    name: '极夜星曜',
    subtitle: 'AI 原生旗舰 · 深邃通透',
    isDark: true,
    swatches: ['#090c14', '#131826', '#818cf8', '#34d399'],
    vars: {
      '--ga-bg': '#090c14',
      '--ga-bg-elevated': 'rgba(17, 22, 35, 0.78)',
      '--ga-bg-solid': '#111623',
      '--ga-bg-muted': 'rgba(30, 38, 58, 0.72)',
      '--ga-bg-subtle': 'rgba(22, 28, 44, 0.72)',
      '--ga-header-bg': 'rgba(9, 12, 20, 0.76)',
      '--ga-border': 'rgba(148, 163, 184, 0.14)',
      '--ga-border-subtle': 'rgba(148, 163, 184, 0.08)',
      '--ga-border-strong': 'rgba(148, 163, 184, 0.26)',
      '--ga-specular': 'rgba(255, 255, 255, 0.07)',
      '--ga-mesh-dot': 'rgba(148, 163, 184, 0.09)',
      '--ga-text': '#eef2fa',
      '--ga-text-secondary': '#c2cde0',
      '--ga-text-muted': '#8190aa',
      '--ga-accent': '#818cf8',
      '--ga-accent-soft': 'rgba(129, 140, 248, 0.16)',
      '--ga-accent-hover': '#a5b4fc',
      '--ga-accent-glow': 'rgba(129, 140, 248, 0.28)',
      '--ga-brand-emerald': '#34d399',
      '--ga-info': '#38bdf8',
      '--ga-success': '#34d399',
      '--ga-warning': '#fbbf24',
      '--ga-danger': '#fb7185',
      '--ga-teal': '#2dd4bf',
      '--ga-shadow-sm': '0 2px 6px rgba(0, 0, 0, 0.36)',
      '--ga-shadow-md': '0 8px 24px rgba(0, 0, 0, 0.48)',
      '--ga-shadow-lg': '0 18px 46px rgba(0, 0, 0, 0.62)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 8px 28px rgba(0, 0, 0, 0.36)',
      '--ga-segmented-track': 'rgba(24, 31, 49, 0.92)',
      '--ga-segmented-active': 'rgba(43, 53, 82, 0.96)',
      '--ga-zero-num': '#3a465e',
      '--ga-idle-label': '#5a6882',
      '--ga-rev-num': '#fcd34d',
      '--ga-ad-num': '#5eead4',
      '--ga-rank1-bg': 'rgba(251, 191, 36, 0.16)',
      '--ga-rank1-fg': '#fde68a',
      '--ga-rank2-bg': 'rgba(52, 211, 153, 0.16)',
      '--ga-rank2-fg': '#6ee7b7',
      '--ga-rank3-bg': 'rgba(129, 140, 248, 0.18)',
      '--ga-rank3-fg': '#c7d2fe',
      '--ga-portfolio-bg': 'rgba(19, 25, 40, 0.72)',
      '--ga-portfolio-summary': 'rgba(26, 34, 54, 0.85)',
      '--ga-portfolio-badge-bg': 'rgba(129, 140, 248, 0.22)',
      '--ga-portfolio-badge-fg': '#e0e7ff',
      '--ga-aurora-a': 'rgba(99, 102, 241, 0.19)',
      '--ga-aurora-b': 'rgba(16, 185, 129, 0.13)',
      '--ga-aurora-c': 'rgba(168, 85, 247, 0.14)',
    },
    chart: {
      tooltipBg: 'rgba(13, 18, 30, 0.94)',
      tooltipBorder: 'rgba(129, 140, 248, 0.26)',
      tooltipText: '#eef2fa',
      legendText: '#9aa8c2',
      legendInactive: '#39445a',
      axisLine: 'rgba(148, 163, 184, 0.15)',
      axisLabel: '#7d8ca8',
      splitLine: 'rgba(148, 163, 184, 0.08)',
      sparkFlat: '#334155',
      channelTotal: '#fbbf24',
      channelWechat: '#34d399',
      channelDouyin: '#fb7185',
      activityDau: '#2dd4bf',
      activityAd: '#fb923c',
      activityOnline: '#818cf8',
    },
  },
  {
    id: 'alabaster',
    name: '星云瓷白',
    subtitle: 'Apple / Vercel 灵动玻璃',
    isDark: false,
    swatches: ['#f4f6fb', '#ffffff', '#5b5ce6', '#10b981'],
    vars: {
      '--ga-bg': '#f4f6fb',
      '--ga-bg-elevated': 'rgba(255, 255, 255, 0.86)',
      '--ga-bg-solid': '#ffffff',
      '--ga-bg-muted': 'rgba(238, 242, 249, 0.90)',
      '--ga-bg-subtle': 'rgba(248, 250, 254, 0.90)',
      '--ga-header-bg': 'rgba(255, 255, 255, 0.78)',
      '--ga-border': 'rgba(15, 23, 42, 0.085)',
      '--ga-border-subtle': 'rgba(15, 23, 42, 0.052)',
      '--ga-border-strong': 'rgba(15, 23, 42, 0.16)',
      '--ga-specular': 'rgba(255, 255, 255, 0.95)',
      '--ga-mesh-dot': 'rgba(91, 92, 230, 0.085)',
      '--ga-text': '#0f172a',
      '--ga-text-secondary': '#334155',
      '--ga-text-muted': '#64748b',
      '--ga-accent': '#5b5ce6',
      '--ga-accent-soft': 'rgba(91, 92, 230, 0.09)',
      '--ga-accent-hover': '#4647d4',
      '--ga-accent-glow': 'rgba(91, 92, 230, 0.22)',
      '--ga-brand-emerald': '#10b981',
      '--ga-info': '#0284c7',
      '--ga-success': '#059669',
      '--ga-warning': '#d97706',
      '--ga-danger': '#e11d48',
      '--ga-teal': '#0d9488',
      '--ga-shadow-sm': '0 1px 2px rgba(15, 23, 42, 0.04)',
      '--ga-shadow-md': '0 6px 20px rgba(15, 23, 42, 0.06)',
      '--ga-shadow-lg': '0 14px 36px rgba(15, 23, 42, 0.09)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.95), 0 4px 18px rgba(15, 23, 42, 0.045)',
      '--ga-segmented-track': 'rgba(226, 232, 244, 0.82)',
      '--ga-segmented-active': '#ffffff',
      '--ga-zero-num': '#cbd5e1',
      '--ga-idle-label': '#94a3b8',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0f766e',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#b45309',
      '--ga-rank2-bg': '#dcfce7',
      '--ga-rank2-fg': '#047857',
      '--ga-rank3-bg': '#eef2ff',
      '--ga-rank3-fg': '#4338ca',
      '--ga-portfolio-bg': 'rgba(248, 250, 254, 0.85)',
      '--ga-portfolio-summary': 'rgba(238, 242, 249, 0.88)',
      '--ga-portfolio-badge-bg': '#0f172a',
      '--ga-portfolio-badge-fg': '#ffffff',
      '--ga-aurora-a': 'rgba(99, 102, 241, 0.10)',
      '--ga-aurora-b': 'rgba(16, 185, 129, 0.085)',
      '--ga-aurora-c': 'rgba(168, 85, 247, 0.08)',
    },
    chart: {
      tooltipBg: 'rgba(255, 255, 255, 0.96)',
      tooltipBorder: 'rgba(91, 92, 230, 0.16)',
      tooltipText: '#0f172a',
      legendText: '#475569',
      legendInactive: '#cbd5e1',
      axisLine: '#e2e8f0',
      axisLabel: '#64748b',
      splitLine: '#eef2f7',
      sparkFlat: '#cbd5e1',
      channelTotal: '#d97706',
      channelWechat: '#059669',
      channelDouyin: '#e11d48',
      activityDau: '#0d9488',
      activityAd: '#ea580c',
      activityOnline: '#5b5ce6',
    },
  },
  {
    id: 'ivory',
    name: '羊皮雅境',
    subtitle: 'Claude 暖石低蓝光护眼',
    isDark: false,
    swatches: ['#f4f0e8', '#fdfbf7', '#0f766e', '#c26d4a'],
    vars: {
      '--ga-bg': '#f3efe6',
      '--ga-bg-elevated': 'rgba(253, 251, 247, 0.88)',
      '--ga-bg-solid': '#fdfbf7',
      '--ga-bg-muted': 'rgba(237, 230, 217, 0.88)',
      '--ga-bg-subtle': 'rgba(249, 245, 237, 0.90)',
      '--ga-header-bg': 'rgba(253, 251, 247, 0.82)',
      '--ga-border': 'rgba(68, 64, 60, 0.11)',
      '--ga-border-subtle': 'rgba(68, 64, 60, 0.065)',
      '--ga-border-strong': 'rgba(68, 64, 60, 0.20)',
      '--ga-specular': 'rgba(255, 254, 250, 0.95)',
      '--ga-mesh-dot': 'rgba(15, 118, 110, 0.075)',
      '--ga-text': '#1c1917',
      '--ga-text-secondary': '#44403c',
      '--ga-text-muted': '#78716c',
      '--ga-accent': '#0f766e',
      '--ga-accent-soft': 'rgba(15, 118, 110, 0.10)',
      '--ga-accent-hover': '#115e59',
      '--ga-accent-glow': 'rgba(15, 118, 110, 0.20)',
      '--ga-brand-emerald': '#059669',
      '--ga-info': '#0369a1',
      '--ga-success': '#15803d',
      '--ga-warning': '#b45309',
      '--ga-danger': '#be123c',
      '--ga-teal': '#0f766e',
      '--ga-shadow-sm': '0 1px 2px rgba(28, 25, 23, 0.04)',
      '--ga-shadow-md': '0 6px 18px rgba(28, 25, 23, 0.07)',
      '--ga-shadow-lg': '0 14px 34px rgba(28, 25, 23, 0.10)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(255, 254, 250, 0.92), 0 4px 16px rgba(28, 25, 23, 0.05)',
      '--ga-segmented-track': 'rgba(232, 224, 209, 0.90)',
      '--ga-segmented-active': '#fdfbf7',
      '--ga-zero-num': '#d6d3d1',
      '--ga-idle-label': '#a8a29e',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0f766e',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#92400e',
      '--ga-rank2-bg': '#d1fae5',
      '--ga-rank2-fg': '#065f46',
      '--ga-rank3-bg': '#ffedd5',
      '--ga-rank3-fg': '#9a3412',
      '--ga-portfolio-bg': 'rgba(249, 245, 237, 0.88)',
      '--ga-portfolio-summary': 'rgba(237, 230, 217, 0.88)',
      '--ga-portfolio-badge-bg': '#292524',
      '--ga-portfolio-badge-fg': '#fdfbf7',
      '--ga-aurora-a': 'rgba(194, 109, 74, 0.11)',
      '--ga-aurora-b': 'rgba(15, 118, 110, 0.09)',
      '--ga-aurora-c': 'rgba(217, 119, 6, 0.08)',
    },
    chart: {
      tooltipBg: 'rgba(253, 251, 247, 0.97)',
      tooltipBorder: '#e2d8c5',
      tooltipText: '#1c1917',
      legendText: '#57534e',
      legendInactive: '#d6d3d1',
      axisLine: '#e2d8c5',
      axisLabel: '#78716c',
      splitLine: '#eee7da',
      sparkFlat: '#d6d3d1',
      channelTotal: '#b45309',
      channelWechat: '#15803d',
      channelDouyin: '#be123c',
      activityDau: '#0f766e',
      activityAd: '#c26d4a',
      activityOnline: '#0369a1',
    },
  },
  {
    id: 'glacier',
    name: '冰川晴雾',
    subtitle: 'Nordic 清透冰蓝玻璃',
    isDark: false,
    swatches: ['#edf3fa', '#ffffff', '#0284c7', '#14b8a6'],
    vars: {
      '--ga-bg': '#edf3fa',
      '--ga-bg-elevated': 'rgba(255, 255, 255, 0.84)',
      '--ga-bg-solid': '#ffffff',
      '--ga-bg-muted': 'rgba(226, 237, 248, 0.88)',
      '--ga-bg-subtle': 'rgba(243, 248, 254, 0.88)',
      '--ga-header-bg': 'rgba(255, 255, 255, 0.76)',
      '--ga-border': 'rgba(12, 30, 51, 0.09)',
      '--ga-border-subtle': 'rgba(12, 30, 51, 0.055)',
      '--ga-border-strong': 'rgba(2, 132, 199, 0.24)',
      '--ga-specular': 'rgba(255, 255, 255, 0.96)',
      '--ga-mesh-dot': 'rgba(2, 132, 199, 0.085)',
      '--ga-text': '#0c1d30',
      '--ga-text-secondary': '#2d4660',
      '--ga-text-muted': '#5b7491',
      '--ga-accent': '#0284c7',
      '--ga-accent-soft': 'rgba(2, 132, 199, 0.10)',
      '--ga-accent-hover': '#0369a1',
      '--ga-accent-glow': 'rgba(2, 132, 199, 0.22)',
      '--ga-brand-emerald': '#0d9488',
      '--ga-info': '#0284c7',
      '--ga-success': '#059669',
      '--ga-warning': '#d97706',
      '--ga-danger': '#e11d48',
      '--ga-teal': '#0d9488',
      '--ga-shadow-sm': '0 1px 2px rgba(12, 30, 51, 0.04)',
      '--ga-shadow-md': '0 6px 20px rgba(2, 132, 199, 0.08)',
      '--ga-shadow-lg': '0 14px 36px rgba(12, 30, 51, 0.10)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(255, 255, 255, 0.96), 0 4px 18px rgba(2, 132, 199, 0.055)',
      '--ga-segmented-track': 'rgba(218, 232, 246, 0.88)',
      '--ga-segmented-active': '#ffffff',
      '--ga-zero-num': '#c2d3e6',
      '--ga-idle-label': '#8aa1bb',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0d9488',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#b45309',
      '--ga-rank2-bg': '#ccfbf1',
      '--ga-rank2-fg': '#0f766e',
      '--ga-rank3-bg': '#e0f2fe',
      '--ga-rank3-fg': '#0369a1',
      '--ga-portfolio-bg': 'rgba(243, 248, 254, 0.88)',
      '--ga-portfolio-summary': 'rgba(226, 237, 248, 0.88)',
      '--ga-portfolio-badge-bg': '#0c1d30',
      '--ga-portfolio-badge-fg': '#ffffff',
      '--ga-aurora-a': 'rgba(14, 165, 233, 0.13)',
      '--ga-aurora-b': 'rgba(20, 184, 166, 0.11)',
      '--ga-aurora-c': 'rgba(99, 102, 241, 0.09)',
    },
    chart: {
      tooltipBg: 'rgba(255, 255, 255, 0.96)',
      tooltipBorder: '#cfe0f0',
      tooltipText: '#0c1d30',
      legendText: '#3b5775',
      legendInactive: '#c2d3e6',
      axisLine: '#d5e3f1',
      axisLabel: '#5b7491',
      splitLine: '#e8f0f8',
      sparkFlat: '#c2d3e6',
      channelTotal: '#d97706',
      channelWechat: '#059669',
      channelDouyin: '#e11d48',
      activityDau: '#0d9488',
      activityAd: '#ea580c',
      activityOnline: '#0284c7',
    },
  },
  {
    id: 'amethyst',
    name: '暮光星紫',
    subtitle: 'Raycast 丝绒霓光暗调',
    isDark: true,
    swatches: ['#0d0a15', '#171226', '#a78bfa', '#f472b6'],
    vars: {
      '--ga-bg': '#0d0a15',
      '--ga-bg-elevated': 'rgba(23, 18, 38, 0.78)',
      '--ga-bg-solid': '#171226',
      '--ga-bg-muted': 'rgba(38, 30, 62, 0.74)',
      '--ga-bg-subtle': 'rgba(29, 23, 47, 0.76)',
      '--ga-header-bg': 'rgba(13, 10, 21, 0.78)',
      '--ga-border': 'rgba(196, 181, 253, 0.14)',
      '--ga-border-subtle': 'rgba(196, 181, 253, 0.08)',
      '--ga-border-strong': 'rgba(196, 181, 253, 0.28)',
      '--ga-specular': 'rgba(245, 243, 255, 0.08)',
      '--ga-mesh-dot': 'rgba(167, 139, 250, 0.10)',
      '--ga-text': '#f4f0fc',
      '--ga-text-secondary': '#cbc0e0',
      '--ga-text-muted': '#8f82ab',
      '--ga-accent': '#a78bfa',
      '--ga-accent-soft': 'rgba(167, 139, 250, 0.17)',
      '--ga-accent-hover': '#c4b5fd',
      '--ga-accent-glow': 'rgba(167, 139, 250, 0.30)',
      '--ga-brand-emerald': '#34d399',
      '--ga-info': '#38bdf8',
      '--ga-success': '#34d399',
      '--ga-warning': '#fbbf24',
      '--ga-danger': '#fb7185',
      '--ga-teal': '#2dd4bf',
      '--ga-shadow-sm': '0 2px 6px rgba(0, 0, 0, 0.40)',
      '--ga-shadow-md': '0 8px 24px rgba(0, 0, 0, 0.52)',
      '--ga-shadow-lg': '0 18px 46px rgba(0, 0, 0, 0.65)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(245, 243, 255, 0.08), 0 8px 28px rgba(0, 0, 0, 0.40)',
      '--ga-segmented-track': 'rgba(30, 23, 50, 0.92)',
      '--ga-segmented-active': 'rgba(56, 44, 92, 0.96)',
      '--ga-zero-num': '#463b60',
      '--ga-idle-label': '#685b86',
      '--ga-rev-num': '#fcd34d',
      '--ga-ad-num': '#5eead4',
      '--ga-rank1-bg': 'rgba(251, 191, 36, 0.16)',
      '--ga-rank1-fg': '#fde68a',
      '--ga-rank2-bg': 'rgba(244, 114, 182, 0.17)',
      '--ga-rank2-fg': '#fbcfe8',
      '--ga-rank3-bg': 'rgba(167, 139, 250, 0.18)',
      '--ga-rank3-fg': '#ddd6fe',
      '--ga-portfolio-bg': 'rgba(26, 20, 43, 0.74)',
      '--ga-portfolio-summary': 'rgba(36, 28, 59, 0.86)',
      '--ga-portfolio-badge-bg': 'rgba(167, 139, 250, 0.24)',
      '--ga-portfolio-badge-fg': '#ede9fe',
      '--ga-aurora-a': 'rgba(168, 85, 247, 0.20)',
      '--ga-aurora-b': 'rgba(244, 114, 182, 0.14)',
      '--ga-aurora-c': 'rgba(99, 102, 241, 0.15)',
    },
    chart: {
      tooltipBg: 'rgba(20, 15, 33, 0.95)',
      tooltipBorder: 'rgba(167, 139, 250, 0.28)',
      tooltipText: '#f4f0fc',
      legendText: '#a79ac2',
      legendInactive: '#463b60',
      axisLine: 'rgba(196, 181, 253, 0.15)',
      axisLabel: '#8d80aa',
      splitLine: 'rgba(196, 181, 253, 0.08)',
      sparkFlat: '#463b60',
      channelTotal: '#fcd34d',
      channelWechat: '#34d399',
      channelDouyin: '#f472b6',
      activityDau: '#2dd4bf',
      activityAd: '#fb923c',
      activityOnline: '#a78bfa',
    },
  },
  {
    id: 'forest',
    name: '松涧幽夜',
    subtitle: '星蛙翡翠 · 禅意深色',
    isDark: true,
    swatches: ['#08120e', '#11211b', '#2ecc7a', '#fcd34d'],
    vars: {
      '--ga-bg': '#08120e',
      '--ga-bg-elevated': 'rgba(15, 29, 24, 0.80)',
      '--ga-bg-solid': '#0f1d18',
      '--ga-bg-muted': 'rgba(24, 45, 37, 0.78)',
      '--ga-bg-subtle': 'rgba(19, 36, 30, 0.78)',
      '--ga-header-bg': 'rgba(8, 18, 14, 0.78)',
      '--ga-border': 'rgba(52, 211, 153, 0.14)',
      '--ga-border-subtle': 'rgba(52, 211, 153, 0.08)',
      '--ga-border-strong': 'rgba(52, 211, 153, 0.28)',
      '--ga-specular': 'rgba(209, 250, 229, 0.07)',
      '--ga-mesh-dot': 'rgba(46, 204, 122, 0.09)',
      '--ga-text': '#ecf7f2',
      '--ga-text-secondary': '#bdd7cc',
      '--ga-text-muted': '#7da194',
      '--ga-accent': '#2ecc7a',
      '--ga-accent-soft': 'rgba(46, 204, 122, 0.16)',
      '--ga-accent-hover': '#4ade80',
      '--ga-accent-glow': 'rgba(46, 204, 122, 0.26)',
      '--ga-brand-emerald': '#2ecc7a',
      '--ga-info': '#38bdf8',
      '--ga-success': '#2ecc7a',
      '--ga-warning': '#fbbf24',
      '--ga-danger': '#fb7185',
      '--ga-teal': '#2dd4bf',
      '--ga-shadow-sm': '0 2px 6px rgba(0, 0, 0, 0.38)',
      '--ga-shadow-md': '0 8px 24px rgba(0, 0, 0, 0.48)',
      '--ga-shadow-lg': '0 18px 46px rgba(0, 0, 0, 0.62)',
      '--ga-card-shadow': 'inset 0 1px 0 rgba(209, 250, 229, 0.07), 0 8px 28px rgba(0, 0, 0, 0.38)',
      '--ga-segmented-track': 'rgba(21, 39, 32, 0.92)',
      '--ga-segmented-active': 'rgba(34, 62, 52, 0.96)',
      '--ga-zero-num': '#355046',
      '--ga-idle-label': '#58786c',
      '--ga-rev-num': '#fcd34d',
      '--ga-ad-num': '#5eead4',
      '--ga-rank1-bg': 'rgba(251, 191, 36, 0.16)',
      '--ga-rank1-fg': '#fde68a',
      '--ga-rank2-bg': 'rgba(46, 204, 122, 0.18)',
      '--ga-rank2-fg': '#6ee7b7',
      '--ga-rank3-bg': 'rgba(56, 189, 248, 0.16)',
      '--ga-rank3-fg': '#7dd3fc',
      '--ga-portfolio-bg': 'rgba(18, 34, 28, 0.74)',
      '--ga-portfolio-summary': 'rgba(24, 45, 37, 0.86)',
      '--ga-portfolio-badge-bg': 'rgba(46, 204, 122, 0.22)',
      '--ga-portfolio-badge-fg': '#d1fae5',
      '--ga-aurora-a': 'rgba(46, 204, 122, 0.18)',
      '--ga-aurora-b': 'rgba(251, 191, 36, 0.11)',
      '--ga-aurora-c': 'rgba(45, 212, 191, 0.14)',
    },
    chart: {
      tooltipBg: 'rgba(13, 25, 21, 0.95)',
      tooltipBorder: 'rgba(46, 204, 122, 0.26)',
      tooltipText: '#ecf7f2',
      legendText: '#9bc0b1',
      legendInactive: '#355046',
      axisLine: 'rgba(52, 211, 153, 0.15)',
      axisLabel: '#7c9d90',
      splitLine: 'rgba(52, 211, 153, 0.08)',
      sparkFlat: '#2f4d43',
      channelTotal: '#fcd34d',
      channelWechat: '#2ecc7a',
      channelDouyin: '#fb7185',
      activityDau: '#5eead4',
      activityAd: '#fdba74',
      activityOnline: '#7dd3fc',
    },
  },
];

export const THEME_MAP: Record<ThemeId, ThemePalette> = Object.fromEntries(
  THEME_LIST.map((t) => [t.id, t]),
) as Record<ThemeId, ThemePalette>;

export function getThemePalette(id: ThemeId): ThemePalette {
  return THEME_MAP[id] || THEME_MAP.obsidian;
}

/** 按当前皮肤生成对应 Ant Design 主题配置（暗色皮肤自动启用 darkAlgorithm + 实底浮层保证弹窗/下拉零透明穿帮） */
export function buildAntdTheme(palette: ThemePalette): ThemeConfig {
  const v = palette.vars;
  return {
    cssVar: { prefix: 'ga' },
    hashed: false,
    algorithm: palette.isDark ? antdThemeApi.darkAlgorithm : antdThemeApi.defaultAlgorithm,
    token: {
      colorPrimary: v['--ga-accent'],
      colorInfo: v['--ga-info'],
      colorSuccess: v['--ga-success'],
      colorWarning: v['--ga-warning'],
      colorError: v['--ga-danger'],
      colorText: v['--ga-text'],
      colorTextSecondary: v['--ga-text-secondary'],
      colorTextTertiary: v['--ga-text-muted'],
      colorBorder: v['--ga-border'],
      colorBorderSecondary: v['--ga-border-subtle'],
      colorBgLayout: v['--ga-bg'],
      colorBgContainer: v['--ga-bg-solid'],
      colorBgElevated: v['--ga-bg-solid'],
      colorFillAlter: v['--ga-bg-subtle'],
      borderRadius: 10,
      borderRadiusLG: 14,
      borderRadiusSM: 6,
      fontFamily:
        '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Segoe UI", sans-serif',
      fontSize: 13.5,
      controlHeight: 34,
      wireframe: false,
      boxShadow: v['--ga-shadow-sm'],
      boxShadowSecondary: v['--ga-shadow-md'],
    },
    components: {
      Layout: {
        headerBg: v['--ga-bg-solid'],
        headerPadding: '0 24px',
        headerHeight: 56,
        bodyBg: v['--ga-bg'],
      },
      Card: {
        borderRadiusLG: 14,
        paddingLG: 18,
        headerFontSize: 14.5,
        headerFontSizeSM: 13.5,
        colorBorderSecondary: v['--ga-border-subtle'],
      },
      Tabs: {
        itemColor: v['--ga-text-muted'],
        itemSelectedColor: v['--ga-text'],
        itemHoverColor: v['--ga-text'],
        inkBarColor: v['--ga-accent'],
        titleFontSize: 13.5,
        horizontalItemPadding: '10px 14px',
        cardBg: v['--ga-bg-subtle'],
      },
      Table: {
        headerBg: v['--ga-bg-subtle'],
        headerColor: v['--ga-text-muted'],
        rowHoverBg: v['--ga-bg-muted'],
        borderColor: v['--ga-border-subtle'],
        cellPaddingBlock: 11,
        cellPaddingInline: 14,
      },
      Statistic: {
        titleFontSize: 12,
        contentFontSize: 26,
      },
      Button: {
        primaryShadow: 'none',
        borderRadius: 8,
        fontWeight: 550,
      },
      Select: {
        borderRadius: 8,
      },
      Segmented: {
        trackBg: v['--ga-segmented-track'],
        itemSelectedBg: v['--ga-segmented-active'],
        itemColor: v['--ga-text-muted'],
        itemSelectedColor: v['--ga-text'],
      },
      Tag: {
        borderRadiusSM: 6,
      },
      Alert: {
        borderRadiusLG: 10,
      },
    },
  };
}
