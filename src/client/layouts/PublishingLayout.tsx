import { Layout } from 'antd';
import { Outlet } from 'react-router-dom';

import { BrandMark } from '../components/BrandMark';
import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;

/**
 * 发行中心 Layout：承接六站发行管线（七大渠道组归因、创意基因库、口令码染色、渠道成本总账与 oCPX 门禁）。
 */
export function PublishingLayout() {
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
