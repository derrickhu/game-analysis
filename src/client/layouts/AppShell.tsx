import type { ReactNode } from 'react';
import { SearchOutlined } from '@ant-design/icons';
import { Layout } from 'antd';

import { ALL_GAMES } from '../../shared/games';
import { AmbientCanvas } from '../components/AmbientCanvas';
import { BrandMark } from '../components/BrandMark';
import { CommandPalette } from '../components/CommandPalette';
import { CompanionPet } from '../components/CompanionPet';
import { GlobalIdentityGuard } from '../components/GlobalIdentityGuard';
import { MoodSwitcher } from '../components/MoodSwitcher';
import { useAppearance } from '../context/AppearanceContext';
import { TopLevelTabs } from './TopLevelTabs';

const { Header, Content } = Layout;

interface AppShellProps {
  children: ReactNode;
  /** 宽屏高密度视图（如总览页）使用更紧凑的页面外边距 */
  dense?: boolean;
  /** 可选顶栏右侧额外插槽 */
  headerRight?: ReactNode;
}

/**
 * 全站唯一统一布局壳层：
 * - 单层 56px 顶栏（品牌 + 5 域导航 + ⌘K 快捷面板 + 外观与氛围浮层）；
 * - 统一挂载轻量 Canvas 氛围层与情感陪伴萌宠，切页零闪烁。
 */
export function AppShell({ children, dense = false, headerRight }: AppShellProps) {
  const { setCommandOpen } = useAppearance();

  return (
    <Layout className="app-shell">
      <div className="app-ambient-mesh" aria-hidden />
      <AmbientCanvas />
      <Header className="app-header">
        <div className="app-header-left">
          <BrandMark />
          <span className="app-header-divider" aria-hidden />
          <TopLevelTabs />
        </div>
        <div className="app-header-right">
          {headerRight}
          <GlobalIdentityGuard />
          <button
            type="button"
            className="app-cmdk-btn"
            onClick={() => setCommandOpen(true)}
            title="打开全局快捷指令 (⌘K)"
          >
            <SearchOutlined className="app-cmdk-ico" />
            <span>AI 指令 / 跳转</span>
            <kbd className="app-cmdk-kbd">⌘K</kbd>
          </button>
          <MoodSwitcher />
          <span className="app-header-meta mono" title="全工作室已接入监控与发版的游戏总数">
            <span className="app-header-meta-dot" aria-hidden />
            {ALL_GAMES.length} GAMES
          </span>
        </div>
      </Header>
      <Content className={dense ? 'app-content app-content-dense' : 'app-content'}>
        <div className={dense ? 'app-container app-container-wide' : 'app-container'}>
          {children}
        </div>
      </Content>
      <CompanionPet />
      <CommandPalette />
    </Layout>
  );
}
