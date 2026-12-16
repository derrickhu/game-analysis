import { Space } from 'antd';
import { ContentDirectionCompass } from './ContentDirectionCompass';
import { PublishingAsyncJobDock } from './PublishingAsyncJobDock';
import { ChannelAccountsConsole } from './publishing-channels/ChannelAccountsConsole';
import { ChannelHistoryCollapse } from './publishing-channels/ChannelHistoryCollapse';
import { ChannelModals } from './publishing-channels/ChannelModals';
import { ChannelReviewDrawer } from './publishing-channels/ChannelReviewDrawer';
import { PieceDistributionMatrix } from './publishing-channels/PieceDistributionMatrix';
import type { PublishingChannelsAutoPanelProps } from './publishing-channels/helpers';
import { usePublishingChannels } from './publishing-channels/usePublishingChannels';

/**
 * 世界顶级发行视角：「按母片管理 × 五平台分发矩阵」AI 全自动发行工作台（模块化编排壳）。
 *
 * 子模块目录：`src/client/components/publishing-channels/`
 *  - helpers.ts                 共享类型、文案常量与格式化纯函数
 *  - usePublishingChannels.ts   状态管理、轮询与全链路 API 操作 Hook
 *  - ChannelAccountsConsole.tsx Layer 1 五平台账号健康预检与续期控制台
 *  - PieceDistributionMatrix.tsx Layer 2 母片 × 五平台分发与实时数据矩阵
 *  - ChannelHistoryCollapse.tsx Layer 3 折叠式已发回流与原始任务日志
 *  - ChannelReviewDrawer.tsx    右侧单平台审阅、AI 文案改写与体检抽屉
 *  - ChannelModals.tsx          全屏看片、实况扫码/短信验证、智能错峰排期、手动新增弹窗
 */
export function PublishingChannelsAutoPanel(props: PublishingChannelsAutoPanelProps) {
  const ctx = usePublishingChannels(props);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      {ctx.notifyContextHolder}
      <ChannelAccountsConsole ctx={ctx} />
      <PublishingAsyncJobDock
        jobs={ctx.overview?.jobs || []}
        recentResults={ctx.recentSessionResults}
        autoPopOnVerify={ctx.autoPopOnVerify}
        onToggleAutoPop={ctx.handleToggleAutoPop}
        onOpenJobModal={(jobId) => ctx.setActiveModalJobId(jobId)}
        onClearRecent={() => ctx.setRecentSessionResults([])}
      />
      <ContentDirectionCompass
        analytics={ctx.pipelineAnalytics}
        activeDirectionKey={ctx.directionFilter}
        onSelectDirection={(key) => ctx.setDirectionFilter(key)}
        onFilterWarnings={() => {
          ctx.setDirectionFilter(null);
          ctx.setPieceFilter('warning');
        }}
        onSortByPlays={() => {
          ctx.setPieceFilter('all');
          ctx.setPieceSort('plays');
        }}
      />
      <PieceDistributionMatrix ctx={ctx} />
      <ChannelHistoryCollapse ctx={ctx} />
      <ChannelReviewDrawer ctx={ctx} />
      <ChannelModals ctx={ctx} />
    </Space>
  );
}
