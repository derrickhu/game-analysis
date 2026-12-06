import { theme as antdThemeApi, type ThemeConfig } from 'antd';

export type ThemeId = 'porcelain' | 'paper' | 'mist' | 'rose' | 'midnight' | 'forest';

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
    '--ga-bg-muted': string;
    '--ga-bg-subtle': string;
    '--ga-header-bg': string;
    '--ga-border': string;
    '--ga-border-subtle': string;
    '--ga-border-strong': string;
    '--ga-text': string;
    '--ga-text-secondary': string;
    '--ga-text-muted': string;
    '--ga-accent': string;
    '--ga-accent-soft': string;
    '--ga-accent-hover': string;
    '--ga-brand-emerald': string;
    '--ga-info': string;
    '--ga-success': string;
    '--ga-warning': string;
    '--ga-danger': string;
    '--ga-teal': string;
    '--ga-shadow-sm': string;
    '--ga-shadow-md': string;
    '--ga-shadow-lg': string;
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
    id: 'porcelain',
    name: '纯净瓷白',
    subtitle: 'Stripe 极清冷白',
    isDark: false,
    swatches: ['#f7f8fa', '#ffffff', '#2563eb', '#10b981'],
    vars: {
      '--ga-bg': '#f7f8fa',
      '--ga-bg-elevated': '#ffffff',
      '--ga-bg-muted': '#f1f5f9',
      '--ga-bg-subtle': '#f8fafc',
      '--ga-header-bg': 'rgba(255, 255, 255, 0.90)',
      '--ga-border': '#e5e7eb',
      '--ga-border-subtle': '#eef0f4',
      '--ga-border-strong': '#d1d5db',
      '--ga-text': '#0f172a',
      '--ga-text-secondary': '#334155',
      '--ga-text-muted': '#64748b',
      '--ga-accent': '#2563eb',
      '--ga-accent-soft': '#eff6ff',
      '--ga-accent-hover': '#1d4ed8',
      '--ga-brand-emerald': '#10b981',
      '--ga-info': '#0284c7',
      '--ga-success': '#059669',
      '--ga-warning': '#d97706',
      '--ga-danger': '#dc2626',
      '--ga-teal': '#0d9488',
      '--ga-shadow-sm': '0 1px 2px rgba(15, 23, 42, 0.04)',
      '--ga-shadow-md': '0 4px 12px rgba(15, 23, 42, 0.06)',
      '--ga-shadow-lg': '0 10px 28px rgba(15, 23, 42, 0.08)',
      '--ga-segmented-track': '#e9edf3',
      '--ga-segmented-active': '#ffffff',
      '--ga-zero-num': '#cbd5e1',
      '--ga-idle-label': '#94a3b8',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0f766e',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#b45309',
      '--ga-rank2-bg': '#dcfce7',
      '--ga-rank2-fg': '#047857',
      '--ga-rank3-bg': '#eff6ff',
      '--ga-rank3-fg': '#1d4ed8',
      '--ga-portfolio-bg': '#f8fafc',
      '--ga-portfolio-summary': '#f1f5f9',
      '--ga-portfolio-badge-bg': '#0f172a',
      '--ga-portfolio-badge-fg': '#ffffff',
      '--ga-aurora-a': 'rgba(37, 99, 235, 0.08)',
      '--ga-aurora-b': 'rgba(16, 185, 129, 0.08)',
      '--ga-aurora-c': 'rgba(124, 58, 237, 0.06)',
    },
    chart: {
      tooltipBg: 'rgba(255, 255, 255, 0.98)',
      tooltipBorder: '#e5e7eb',
      tooltipText: '#0f172a',
      legendText: '#475569',
      legendInactive: '#cbd5e1',
      axisLine: '#e5e7eb',
      axisLabel: '#64748b',
      splitLine: '#eef2f6',
      sparkFlat: '#cbd5e1',
      channelTotal: '#d97706',
      channelWechat: '#059669',
      channelDouyin: '#e11d48',
      activityDau: '#0d9488',
      activityAd: '#ea580c',
      activityOnline: '#2563eb',
    },
  },
  {
    id: 'paper',
    name: '暖纸书卷',
    subtitle: 'Notion 低蓝光护眼',
    isDark: false,
    swatches: ['#faf7f2', '#fffdf9', '#0f766e', '#d97706'],
    vars: {
      '--ga-bg': '#f6f2ea',
      '--ga-bg-elevated': '#fffdf9',
      '--ga-bg-muted': '#efe9de',
      '--ga-bg-subtle': '#faf6ee',
      '--ga-header-bg': 'rgba(255, 253, 249, 0.92)',
      '--ga-border': '#e5dec9',
      '--ga-border-subtle': '#efe9dc',
      '--ga-border-strong': '#d6cbb8',
      '--ga-text': '#1c1917',
      '--ga-text-secondary': '#44403c',
      '--ga-text-muted': '#78716c',
      '--ga-accent': '#0f766e',
      '--ga-accent-soft': '#ecfdf5',
      '--ga-accent-hover': '#115e59',
      '--ga-brand-emerald': '#059669',
      '--ga-info': '#0369a1',
      '--ga-success': '#15803d',
      '--ga-warning': '#b45309',
      '--ga-danger': '#be123c',
      '--ga-teal': '#0f766e',
      '--ga-shadow-sm': '0 1px 2px rgba(28, 25, 23, 0.04)',
      '--ga-shadow-md': '0 4px 14px rgba(28, 25, 23, 0.07)',
      '--ga-shadow-lg': '0 12px 28px rgba(28, 25, 23, 0.09)',
      '--ga-segmented-track': '#ebe4d6',
      '--ga-segmented-active': '#fffdf9',
      '--ga-zero-num': '#d6d3d1',
      '--ga-idle-label': '#a8a29e',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0f766e',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#92400e',
      '--ga-rank2-bg': '#d1fae5',
      '--ga-rank2-fg': '#065f46',
      '--ga-rank3-bg': '#e0f2fe',
      '--ga-rank3-fg': '#075985',
      '--ga-portfolio-bg': '#faf6ee',
      '--ga-portfolio-summary': '#efe9de',
      '--ga-portfolio-badge-bg': '#292524',
      '--ga-portfolio-badge-fg': '#fffdf9',
      '--ga-aurora-a': 'rgba(217, 119, 6, 0.08)',
      '--ga-aurora-b': 'rgba(15, 118, 110, 0.08)',
      '--ga-aurora-c': 'rgba(234, 88, 12, 0.06)',
    },
    chart: {
      tooltipBg: 'rgba(255, 253, 249, 0.98)',
      tooltipBorder: '#e5dec9',
      tooltipText: '#1c1917',
      legendText: '#57534e',
      legendInactive: '#d6d3d1',
      axisLine: '#e5dec9',
      axisLabel: '#78716c',
      splitLine: '#f0eadf',
      sparkFlat: '#d6d3d1',
      channelTotal: '#b45309',
      channelWechat: '#15803d',
      channelDouyin: '#be123c',
      activityDau: '#0f766e',
      activityAd: '#c2410c',
      activityOnline: '#0369a1',
    },
  },
  {
    id: 'mist',
    name: '晴空晨雾',
    subtitle: 'Nord 清爽冰蓝',
    isDark: false,
    swatches: ['#f1f6fb', '#ffffff', '#0284c7', '#14b8a6'],
    vars: {
      '--ga-bg': '#f1f6fb',
      '--ga-bg-elevated': '#ffffff',
      '--ga-bg-muted': '#e6eef7',
      '--ga-bg-subtle': '#f6fafe',
      '--ga-header-bg': 'rgba(255, 255, 255, 0.88)',
      '--ga-border': '#d9e5f2',
      '--ga-border-subtle': '#e8f0f8',
      '--ga-border-strong': '#bfd2e8',
      '--ga-text': '#0c1e33',
      '--ga-text-secondary': '#2d4660',
      '--ga-text-muted': '#5b7491',
      '--ga-accent': '#0284c7',
      '--ga-accent-soft': '#e0f2fe',
      '--ga-accent-hover': '#0369a1',
      '--ga-brand-emerald': '#0d9488',
      '--ga-info': '#0284c7',
      '--ga-success': '#059669',
      '--ga-warning': '#d97706',
      '--ga-danger': '#e11d48',
      '--ga-teal': '#0d9488',
      '--ga-shadow-sm': '0 1px 2px rgba(12, 30, 51, 0.04)',
      '--ga-shadow-md': '0 4px 14px rgba(2, 132, 199, 0.07)',
      '--ga-shadow-lg': '0 12px 28px rgba(12, 30, 51, 0.09)',
      '--ga-segmented-track': '#e2ecf6',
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
      '--ga-portfolio-bg': '#f6fafe',
      '--ga-portfolio-summary': '#e6eef7',
      '--ga-portfolio-badge-bg': '#0c1e33',
      '--ga-portfolio-badge-fg': '#ffffff',
      '--ga-aurora-a': 'rgba(2, 132, 199, 0.11)',
      '--ga-aurora-b': 'rgba(20, 184, 166, 0.10)',
      '--ga-aurora-c': 'rgba(56, 189, 248, 0.09)',
    },
    chart: {
      tooltipBg: 'rgba(255, 255, 255, 0.98)',
      tooltipBorder: '#d9e5f2',
      tooltipText: '#0c1e33',
      legendText: '#3b5775',
      legendInactive: '#c2d3e6',
      axisLine: '#d9e5f2',
      axisLabel: '#5b7491',
      splitLine: '#ebf2f9',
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
    id: 'rose',
    name: '落樱晨光',
    subtitle: 'Arc 柔暖治愈',
    isDark: false,
    swatches: ['#fcf6f5', '#ffffff', '#db2777', '#ea580c'],
    vars: {
      '--ga-bg': '#fbf5f4',
      '--ga-bg-elevated': '#ffffff',
      '--ga-bg-muted': '#f5e8e6',
      '--ga-bg-subtle': '#fdf8f7',
      '--ga-header-bg': 'rgba(255, 255, 255, 0.90)',
      '--ga-border': '#eedcd9',
      '--ga-border-subtle': '#f6eae8',
      '--ga-border-strong': '#dfc5c1',
      '--ga-text': '#231618',
      '--ga-text-secondary': '#4f383c',
      '--ga-text-muted': '#85676c',
      '--ga-accent': '#db2777',
      '--ga-accent-soft': '#fdf2f8',
      '--ga-accent-hover': '#be185d',
      '--ga-brand-emerald': '#059669',
      '--ga-info': '#0284c7',
      '--ga-success': '#059669',
      '--ga-warning': '#d97706',
      '--ga-danger': '#e11d48',
      '--ga-teal': '#0d9488',
      '--ga-shadow-sm': '0 1px 2px rgba(35, 22, 24, 0.04)',
      '--ga-shadow-md': '0 4px 14px rgba(219, 39, 119, 0.07)',
      '--ga-shadow-lg': '0 12px 28px rgba(35, 22, 24, 0.08)',
      '--ga-segmented-track': '#f3e5e3',
      '--ga-segmented-active': '#ffffff',
      '--ga-zero-num': '#dec9c6',
      '--ga-idle-label': '#ad9195',
      '--ga-rev-num': '#b45309',
      '--ga-ad-num': '#0f766e',
      '--ga-rank1-bg': '#fef3c7',
      '--ga-rank1-fg': '#b45309',
      '--ga-rank2-bg': '#fce7f3',
      '--ga-rank2-fg': '#be185d',
      '--ga-rank3-bg': '#ffedd5',
      '--ga-rank3-fg': '#c2410c',
      '--ga-portfolio-bg': '#fdf8f7',
      '--ga-portfolio-summary': '#f5e8e6',
      '--ga-portfolio-badge-bg': '#231618',
      '--ga-portfolio-badge-fg': '#ffffff',
      '--ga-aurora-a': 'rgba(244, 114, 182, 0.11)',
      '--ga-aurora-b': 'rgba(251, 146, 60, 0.09)',
      '--ga-aurora-c': 'rgba(192, 132, 252, 0.08)',
    },
    chart: {
      tooltipBg: 'rgba(255, 255, 255, 0.98)',
      tooltipBorder: '#eedcd9',
      tooltipText: '#231618',
      legendText: '#664a4f',
      legendInactive: '#dec9c6',
      axisLine: '#eedcd9',
      axisLabel: '#85676c',
      splitLine: '#f6ecea',
      sparkFlat: '#dec9c6',
      channelTotal: '#d97706',
      channelWechat: '#059669',
      channelDouyin: '#db2777',
      activityDau: '#0d9488',
      activityAd: '#ea580c',
      activityOnline: '#7c3aed',
    },
  },
  {
    id: 'midnight',
    name: '午夜静谧',
    subtitle: 'Linear 极简暗黑',
    isDark: true,
    swatches: ['#0b0d12', '#131720', '#60a5fa', '#34d399'],
    vars: {
      '--ga-bg': '#0b0d12',
      '--ga-bg-elevated': '#12161f',
      '--ga-bg-muted': '#1a202d',
      '--ga-bg-subtle': '#151a24',
      '--ga-header-bg': 'rgba(11, 13, 18, 0.86)',
      '--ga-border': '#222836',
      '--ga-border-subtle': '#1b202c',
      '--ga-border-strong': '#313a4d',
      '--ga-text': '#f1f5f9',
      '--ga-text-secondary': '#cbd5e1',
      '--ga-text-muted': '#8b98ae',
      '--ga-accent': '#3b82f6',
      '--ga-accent-soft': 'rgba(59, 130, 246, 0.16)',
      '--ga-accent-hover': '#60a5fa',
      '--ga-brand-emerald': '#34d399',
      '--ga-info': '#38bdf8',
      '--ga-success': '#34d399',
      '--ga-warning': '#fbbf24',
      '--ga-danger': '#fb7185',
      '--ga-teal': '#2dd4bf',
      '--ga-shadow-sm': '0 1px 2px rgba(0, 0, 0, 0.35)',
      '--ga-shadow-md': '0 6px 18px rgba(0, 0, 0, 0.45)',
      '--ga-shadow-lg': '0 14px 36px rgba(0, 0, 0, 0.55)',
      '--ga-segmented-track': '#1a202d',
      '--ga-segmented-active': '#263042',
      '--ga-zero-num': '#3a4458',
      '--ga-idle-label': '#5a667c',
      '--ga-rev-num': '#fbbf24',
      '--ga-ad-num': '#2dd4bf',
      '--ga-rank1-bg': 'rgba(251, 191, 36, 0.16)',
      '--ga-rank1-fg': '#fcd34d',
      '--ga-rank2-bg': 'rgba(52, 211, 153, 0.16)',
      '--ga-rank2-fg': '#6ee7b7',
      '--ga-rank3-bg': 'rgba(96, 165, 250, 0.16)',
      '--ga-rank3-fg': '#93c5fd',
      '--ga-portfolio-bg': '#151a24',
      '--ga-portfolio-summary': '#1a202d',
      '--ga-portfolio-badge-bg': '#f1f5f9',
      '--ga-portfolio-badge-fg': '#0b0d12',
      '--ga-aurora-a': 'rgba(59, 130, 246, 0.16)',
      '--ga-aurora-b': 'rgba(52, 211, 153, 0.13)',
      '--ga-aurora-c': 'rgba(139, 92, 246, 0.14)',
    },
    chart: {
      tooltipBg: 'rgba(18, 22, 31, 0.96)',
      tooltipBorder: '#2a3345',
      tooltipText: '#f1f5f9',
      legendText: '#9aa7bd',
      legendInactive: '#3a4458',
      axisLine: '#222836',
      axisLabel: '#7f8da3',
      splitLine: '#1b202c',
      sparkFlat: '#334155',
      channelTotal: '#fbbf24',
      channelWechat: '#34d399',
      channelDouyin: '#fb7185',
      activityDau: '#2dd4bf',
      activityAd: '#fb923c',
      activityOnline: '#60a5fa',
    },
  },
  {
    id: 'forest',
    name: '森屿夜色',
    subtitle: '松绿治愈深色',
    isDark: true,
    swatches: ['#0c1512', '#12201c', '#2ecc7a', '#fbbf24'],
    vars: {
      '--ga-bg': '#0c1512',
      '--ga-bg-elevated': '#121f1b',
      '--ga-bg-muted': '#1a2c26',
      '--ga-bg-subtle': '#152420',
      '--ga-header-bg': 'rgba(12, 21, 18, 0.88)',
      '--ga-border': '#21362f',
      '--ga-border-subtle': '#1a2c26',
      '--ga-border-strong': '#2f4d43',
      '--ga-text': '#ecf7f2',
      '--ga-text-secondary': '#c2d9cf',
      '--ga-text-muted': '#81a396',
      '--ga-accent': '#2ecc7a',
      '--ga-accent-soft': 'rgba(46, 204, 122, 0.16)',
      '--ga-accent-hover': '#4ade80',
      '--ga-brand-emerald': '#2ecc7a',
      '--ga-info': '#38bdf8',
      '--ga-success': '#2ecc7a',
      '--ga-warning': '#fbbf24',
      '--ga-danger': '#fb7185',
      '--ga-teal': '#2dd4bf',
      '--ga-shadow-sm': '0 1px 2px rgba(0, 0, 0, 0.35)',
      '--ga-shadow-md': '0 6px 18px rgba(0, 0, 0, 0.45)',
      '--ga-shadow-lg': '0 14px 36px rgba(0, 0, 0, 0.55)',
      '--ga-segmented-track': '#1a2c26',
      '--ga-segmented-active': '#264037',
      '--ga-zero-num': '#355046',
      '--ga-idle-label': '#58786c',
      '--ga-rev-num': '#fcd34d',
      '--ga-ad-num': '#5eead4',
      '--ga-rank1-bg': 'rgba(251, 191, 36, 0.16)',
      '--ga-rank1-fg': '#fcd34d',
      '--ga-rank2-bg': 'rgba(46, 204, 122, 0.18)',
      '--ga-rank2-fg': '#6ee7b7',
      '--ga-rank3-bg': 'rgba(56, 189, 248, 0.16)',
      '--ga-rank3-fg': '#7dd3fc',
      '--ga-portfolio-bg': '#152420',
      '--ga-portfolio-summary': '#1a2c26',
      '--ga-portfolio-badge-bg': '#2ecc7a',
      '--ga-portfolio-badge-fg': '#0c1512',
      '--ga-aurora-a': 'rgba(46, 204, 122, 0.16)',
      '--ga-aurora-b': 'rgba(251, 191, 36, 0.11)',
      '--ga-aurora-c': 'rgba(45, 212, 191, 0.13)',
    },
    chart: {
      tooltipBg: 'rgba(18, 31, 27, 0.96)',
      tooltipBorder: '#2a453c',
      tooltipText: '#ecf7f2',
      legendText: '#9bc0b1',
      legendInactive: '#355046',
      axisLine: '#21362f',
      axisLabel: '#7c9d90',
      splitLine: '#192a24',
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
  return THEME_MAP[id] || THEME_MAP.porcelain;
}

/** 按当前皮肤生成对应 Ant Design 主题配置（暗色皮肤自动启用 darkAlgorithm 保证弹窗/下拉/表格零白边） */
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
      colorBgContainer: v['--ga-bg-elevated'],
      colorBgElevated: v['--ga-bg-elevated'],
      colorFillAlter: v['--ga-bg-subtle'],
      borderRadius: 10,
      borderRadiusLG: 12,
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
        headerBg: v['--ga-bg-elevated'],
        headerPadding: '0 24px',
        headerHeight: 56,
        bodyBg: v['--ga-bg'],
      },
      Card: {
        borderRadiusLG: 12,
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
        rowHoverBg: v['--ga-bg-subtle'],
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
        borderRadius: 6,
        fontWeight: 550,
      },
      Select: {
        borderRadius: 6,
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
