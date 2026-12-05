import { Layout, Typography } from 'antd';
import { Link, Outlet } from 'react-router-dom';

import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;
const { Title } = Typography;

/**
 * 通用游戏管理 Layout。
 *
 * 与 BusinessLayout 解耦：不挂载数据分析时间窗口与 5 分钟事件拉取控件，
 * 承载所有游戏按统一标准接入的远程管控能力（GM 账号、后续功能开关/公告等）。
 */
export function ManageLayout() {
  return (
    <Layout className="app-shell">
      <Header className="app-header">
        <Link to="/" className="app-brand app-brand-link">
          <span className="app-brand-mark" aria-hidden>
            GP
          </span>
          <Title level={3} className="app-title">
            游戏经营分析
          </Title>
        </Link>
      </Header>
      <Content className="app-content">
        <TopLevelTabs />
        <Outlet />
      </Content>
    </Layout>
  );
}
