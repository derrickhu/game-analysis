/**
 * GameOS 统一设计 Token（Stripe / Linear / Vercel 极简高清晰风格）
 * - 低噪浅灰画布 + 纯白发丝线卡片 + 克制语义色 + 金融级 tabular-nums 对齐
 */

export const tokens = {
  color: {
    bg: '#f7f8fa',
    bgElevated: '#ffffff',
    bgMuted: '#f1f5f9',
    bgSubtle: '#f8fafc',
    border: '#e5e7eb',
    borderStrong: '#d1d5db',
    text: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#64748b',
    textInverse: '#ffffff',
    accent: '#2563eb',
    accentSoft: '#eff6ff',
    accentHover: '#1d4ed8',
    accentContrast: '#ffffff',
    brandEmerald: '#10b981',
    info: '#0284c7',
    infoSoft: '#f0f9ff',
    success: '#059669',
    successSoft: '#ecfdf5',
    warning: '#d97706',
    warningSoft: '#fffbeb',
    danger: '#dc2626',
    dangerSoft: '#fef2f2',
    chart: [
      '#2563eb',
      '#059669',
      '#d97706',
      '#7c3aed',
      '#e11d48',
      '#0891b2',
      '#ea580c',
      '#4f46e5',
      '#16a34a',
      '#0d9488',
      '#6366f1',
      '#ca8a04',
    ],
  },
  radius: {
    sm: 6,
    md: 10,
    lg: 12,
    xl: 16,
  },
  shadow: {
    sm: '0 1px 2px rgba(15, 23, 42, 0.04)',
    md: '0 4px 12px rgba(15, 23, 42, 0.06)',
    lg: '0 10px 28px rgba(15, 23, 42, 0.08)',
  },
  font: {
    sans: '"Inter", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans SC", "Segoe UI", sans-serif',
    mono: '"JetBrains Mono", "SF Mono", ui-monospace, Menlo, Consolas, monospace',
  },
} as const;

export type DesignTokens = typeof tokens;
