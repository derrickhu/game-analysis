import { Layout } from 'antd';
import { Outlet } from 'react-router-dom';

import { BrandMark } from '../components/BrandMark';
import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;

/**
 * 通用游戏管理 Layout。
 *
 * 与 BusinessLayout 解耦：不挂载数据分析时间窗口与 5 分钟事件拉取控件，
 * 承载所有游戏按统一标准接入的版本发布、开放平台、GM 账号与体验成员矩阵。
 */
export function ManageLayout() {
  return (
    <Layout className="app-shell">
      <Header className="app-header">
        <BrandMark />
      </Header>
      <Content className="app-content">
        <TopLevelTabs />
        <Outlet />
      </Content>
    </Layout>
  );
}
