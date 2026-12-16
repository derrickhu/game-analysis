import React from 'react';
import ReactDOM from 'react-dom/client';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import { Navigate, RouterProvider, createBrowserRouter, useLocation } from 'react-router-dom';

import { AccountsLayout } from './layouts/AccountsLayout';
import { BusinessLayout } from './layouts/BusinessLayout';
import { FeedbackLayout } from './layouts/FeedbackLayout';
import { HomeLayout } from './layouts/HomeLayout';
import { ManageLayout } from './layouts/ManageLayout';
import { OpsLayout } from './layouts/OpsLayout';
import { PublishingLayout } from './layouts/PublishingLayout';
import { AccountsVaultPage } from './pages/AccountsVaultPage';
import { DashboardPage } from './pages/DashboardPage';
import { FeedbackPage } from './pages/FeedbackPage';
import { HomePage } from './pages/HomePage';
import { ManagePage } from './pages/ManagePage';
import { OpsPage } from './pages/OpsPage';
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
 *   /                                         总览主页（全盘 15 游实时日活与趋势）
 *   /publishing                               发行中心（四轨归因、创意基因与全渠道总账）
 *   /business                                 → 重定向 /business/dashboard
 *   /business/dashboard?game=&platform=&window=  业务核心大盘（唯一页：发行 + 运营核心指标）
 *   /business/*                               旧子页签全部平滑重定向至核心大盘，后端明细 API 全部保留供 AI 直接分析
 *   /manage                                   游戏管理（发版流水线、GM 与体验成员）
 *   /accounts                                 账号与密钥中心（全站广告账户、API 密钥保险库、企业主体与社媒登录态）
 *   /ops                                      系统运维（数据质量雷达与采集调度）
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
      { index: true, element: <KeepSearchRedirect to="/business/dashboard" /> },
      { path: 'dashboard', element: <DashboardPage /> },
      { path: '*', element: <KeepSearchRedirect to="/business/dashboard" /> },
    ],
  },
  {
    path: '/feedback',
    element: <FeedbackLayout />,
    children: [{ index: true, element: <FeedbackPage /> }],
  },
  {
    path: '/manage',
    element: <ManageLayout />,
    children: [{ index: true, element: <ManagePage /> }],
  },
  {
    path: '/accounts',
    element: <AccountsLayout />,
    children: [{ index: true, element: <AccountsVaultPage /> }],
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
