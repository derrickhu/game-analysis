import { useMemo } from 'react';
import ReactECharts from 'echarts-for-react';
import type { EChartsOption } from 'echarts';
import type { EChartsReactProps } from 'echarts-for-react';

import { useAppearance } from '../context/AppearanceContext';
import { ECHARTS_THEME_DARK, ECHARTS_THEME_NAME, polishChartOption } from '../theme/echartsTheme';

export type AnalyticsChartProps = Omit<EChartsReactProps, 'option' | 'theme'> & {
  option: EChartsOption | Record<string, unknown>;
  /** 默认 320，与旧面板高度对齐 */
  height?: number | string;
  /** 外层是否包一层图表容器（圆角浅底） */
  framed?: boolean;
};

/**
 * 统一图表壳：自动响应当前浅色/暗色皮肤主题 + 专业默认样式。
 */
export function AnalyticsChart({
  option,
  height = 320,
  style,
  opts,
  notMerge = true,
  lazyUpdate = true,
  framed = true,
  className,
  ...rest
}: AnalyticsChartProps) {
  const { palette } = useAppearance();
  const activeTheme = palette.isDark ? ECHARTS_THEME_DARK : ECHARTS_THEME_NAME;

  const polished = useMemo(() => {
    try {
      return polishChartOption(option, palette.isDark);
    } catch (error) {
      console.error('[AnalyticsChart] polishChartOption failed, fallback to raw option', error);
      return option as EChartsOption;
    }
  }, [option, palette.isDark]);

  const chart = (
    <ReactECharts
      key={activeTheme}
      theme={activeTheme}
      option={polished}
      notMerge={notMerge}
      lazyUpdate={lazyUpdate}
      opts={{ renderer: 'canvas', ...opts }}
      style={{ width: '100%', height, ...style }}
      className={className}
      {...rest}
    />
  );

  if (!framed) return chart;

  return <div className="ga-chart-frame">{chart}</div>;
}

/** 兼容旧 `import ReactECharts from 'echarts-for-react'` 的默认导出替换 */
export default AnalyticsChart;
