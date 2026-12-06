import type { ReactNode } from 'react';
import { Layout } from 'antd';

import { ALL_GAMES } from '../../shared/games';
import { BrandMark } from '../components/BrandMark';
import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;

interface AppShellProps {
  children: ReactNode;
  /** 宽屏高密度视图（如总览页）使用更紧凑的页面外边距 */
  dense?: boolean;
  /** 可选顶栏右侧状态插槽 */
  headerRight?: ReactNode;
}

/**
 * 全站唯一统一布局壳层：所有 5 大域共享同一套极简、清晰、高对比的顶栏与画布规范。
 */
export function AppShell({ children, dense = false, headerRight }: AppShellProps) {
  return (
    <Layout className="app-shell">
      <Header className="app-header">
        <div className="app-header-left">
          <BrandMark />
          <span className="app-header-divider" aria-hidden />
          <TopLevelTabs />
        </div>
        <div className="app-header-right">
          {headerRight ?? (
            <span className="app-header-meta mono">
              <span className="app-header-meta-dot" aria-hidden />
              {ALL_GAMES.length} GAMES · LIVE
            </span>
          )}
        </div>
      </Header>
      <Content className={dense ? 'app-content app-content-dense' : 'app-content'}>
        <div className={dense ? 'app-container app-container-wide' : 'app-container'}>
          {children}
        </div>
      </Content>
    </Layout>
  );
}
