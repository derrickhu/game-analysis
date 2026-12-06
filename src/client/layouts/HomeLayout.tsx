import { Layout } from 'antd';
import { Outlet } from 'react-router-dom';

import { BrandMark } from '../components/BrandMark';
import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;

/**
 * 经分总览主页 Layout：一体式深墨曜石指挥顶栏（幸运呱品牌 + 顶级导航同行排布），释放首屏纵向高度。
 */
export function HomeLayout() {
  return (
    <Layout className="app-shell app-shell-home">
      <Header className="app-header app-header-home">
        <div className="app-header-home-left">
          <BrandMark compact />
          <span className="app-header-home-divider" aria-hidden />
          <TopLevelTabs />
        </div>
        <div className="app-header-home-right">
          <span className="app-header-home-badge">LUCKYGUA STUDIO OS</span>
        </div>
      </Header>
      <Content className="app-content app-content-home">
        <Outlet />
      </Content>
    </Layout>
  );
}
