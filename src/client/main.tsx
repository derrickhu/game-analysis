import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import { Navigate, RouterProvider, createBrowserRouter, useLocation } from 'react-router-dom';

import { BusinessLayout } from './layouts/BusinessLayout';
import { HomeLayout } from './layouts/HomeLayout';
import { ManageLayout } from './layouts/ManageLayout';
import { OpsLayout } from './layouts/OpsLayout';
import { PublishingLayout } from './layouts/PublishingLayout';
import { AttributionPage } from './pages/AttributionPage';
import { CommercialPage } from './pages/CommercialPage';
import { DashboardPage } from './pages/DashboardPage';
import { EventsPage } from './pages/EventsPage';
import { GameplayPage } from './pages/GameplayPage';
import { HomePage } from './pages/HomePage';
import { ManagePage } from './pages/ManagePage';
import { OpsPage } from './pages/OpsPage';
import { PlayerSnapshotPage } from './pages/PlayerSnapshotPage';
import { PublishingPage } from './pages/PublishingPage';
import { getPublicBase, installPublicApiPrefix } from './publicBase';
import { AppearanceProvider, useAppearance } from './context/AppearanceContext';
import { registerAnalyticsChartTheme } from './theme';
import './styles.css';

registerAnalyticsChartTheme();
installPublicApiPrefix();

function KeepSearchRedirect({ to }: { to: string }) {
  const location = useLocation();
  return <Navigate to={{ pathname: to, search: location.search }} replace />;
}

/**
 * 路由结构（v7 createBrowserRouter）：
 *   /                                         总览主页（各游戏今日各平台日活）
 *   /business                  → 重定向 /business/dashboard
 *   /business/dashboard?game=&window=         大盘运营（通用：KPI + 留存回本 + 活跃趋势 + 广告 + 分享）
 *   /business/retention                        旧留存页，并入大盘
 *   /business/commercial?game=&window=        商业化分析（ROI 决策 + LTV 回收 + 真实录入）
 *   /business/attribution?game=                 广告归因（Campaign 质量 + 回传 dry-run）
 *   /business/gameplay?game=&window=          玩法分析（按 gameKey 渲染各自漏斗 panel）
 *   /business/player-snapshot?game=           玩家档案（每日全量 DB 快照，不响应时间窗口）
 *   /business/events?game=&window=            原始事件（EventsExplorer）
 *   /ops                                      系统运维（不依赖游戏 / 时间窗口，URL 永远干净）
 *
 * URL 上的 ?game= / ?window= 由 BusinessLayout 内 mount 的 AnalyticsFilterProvider 读写，
 * /ops 与 / 不 mount Provider，避免业务过滤参数污染。
 */
const router = createBrowserRouter([
  {
    path: '/',
    element: <HomeLayout />,
    children: [{ index: true, element: <HomePage /> }],
  },
  {
    path: '/publishing',
    element: <PublishingLayout />,
    children: [{ index: true, element: <PublishingPage /> }],
  },
  {
    path: '/business',
    element: <BusinessLayout />,
    children: [
      { index: true, element: <Navigate to="/business/dashboard" replace /> },
      { path: 'dashboard', element: <DashboardPage /> },
      { path: 'retention', element: <KeepSearchRedirect to="/business/dashboard" /> },
      { path: 'commercial', element: <CommercialPage /> },
      { path: 'attribution', element: <AttributionPage /> },
      { path: 'ltv', element: <Navigate to="/business/commercial" replace /> },
      { path: 'roi', element: <Navigate to="/business/commercial" replace /> },
      { path: 'gameplay', element: <GameplayPage /> },
      { path: 'player-snapshot', element: <PlayerSnapshotPage /> },
      { path: 'events', element: <EventsPage /> },
    ],
  },
  {
    path: '/manage',
    element: <ManageLayout />,
    children: [{ index: true, element: <ManagePage /> }],
  },
  {
    path: '/ops',
    element: <OpsLayout />,
    children: [{ index: true, element: <OpsPage /> }],
  },
  { path: '*', element: <Navigate to="/" replace /> },
], { basename: getPublicBase() || undefined });

function ThemedRoot() {
  const { antdTheme } = useAppearance();
  return (
    <ConfigProvider locale={zhCN} theme={antdTheme}>
      <RouterProvider router={router} />
    </ConfigProvider>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AppearanceProvider>
      <ThemedRoot />
    </AppearanceProvider>
  </React.StrictMode>,
);
