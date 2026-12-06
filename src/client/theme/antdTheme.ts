import type { ThemeConfig } from 'antd';

import { tokens } from './tokens';

/** Ant Design 统一清晰主题：零厚重阴影、零花哨渐变，强层级与高可读性 */
export const antdTheme: ThemeConfig = {
  cssVar: { prefix: 'ga' },
  hashed: false,
  token: {
    colorPrimary: tokens.color.accent,
    colorInfo: tokens.color.info,
    colorSuccess: tokens.color.success,
    colorWarning: tokens.color.warning,
    colorError: tokens.color.danger,
    colorText: tokens.color.text,
    colorTextSecondary: tokens.color.textSecondary,
    colorTextTertiary: tokens.color.textMuted,
    colorBorder: tokens.color.border,
    colorBorderSecondary: '#eef0f4',
    colorBgLayout: tokens.color.bg,
    colorBgContainer: tokens.color.bgElevated,
    colorBgElevated: tokens.color.bgElevated,
    colorFillAlter: tokens.color.bgSubtle,
    borderRadius: tokens.radius.md,
    borderRadiusLG: tokens.radius.lg,
    borderRadiusSM: tokens.radius.sm,
    fontFamily: tokens.font.sans,
    fontSize: 13.5,
    controlHeight: 34,
    wireframe: false,
    boxShadow: tokens.shadow.sm,
    boxShadowSecondary: tokens.shadow.md,
  },
  components: {
    Layout: {
      headerBg: tokens.color.bgElevated,
      headerPadding: '0 24px',
      headerHeight: 56,
      bodyBg: tokens.color.bg,
    },
    Card: {
      borderRadiusLG: tokens.radius.lg,
      paddingLG: 18,
      headerFontSize: 14.5,
      headerFontSizeSM: 13.5,
      colorBorderSecondary: '#eef0f4',
    },
    Tabs: {
      itemColor: tokens.color.textMuted,
      itemSelectedColor: tokens.color.text,
      itemHoverColor: tokens.color.text,
      inkBarColor: tokens.color.accent,
      titleFontSize: 13.5,
      horizontalItemPadding: '10px 14px',
      cardBg: tokens.color.bgSubtle,
    },
    Table: {
      headerBg: tokens.color.bgSubtle,
      headerColor: tokens.color.textMuted,
      rowHoverBg: '#f8fafc',
      borderColor: '#eef0f4',
      cellPaddingBlock: 11,
      cellPaddingInline: 14,
    },
    Statistic: {
      titleFontSize: 12,
      contentFontSize: 26,
    },
    Button: {
      primaryShadow: '0 1px 2px rgba(37, 99, 235, 0.20)',
      borderRadius: tokens.radius.sm,
      fontWeight: 550,
    },
    Select: {
      borderRadius: tokens.radius.sm,
    },
    Segmented: {
      trackBg: '#f1f5f9',
      itemSelectedBg: '#ffffff',
      itemColor: '#64748b',
      itemSelectedColor: '#0f172a',
    },
    Tag: {
      borderRadiusSM: 6,
    },
    Alert: {
      borderRadiusLG: tokens.radius.md,
    },
  },
};
