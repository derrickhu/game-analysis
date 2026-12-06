import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 游戏管理 Layout：承载版本发布流水线、微信开放平台、GM 账号与全游体验成员矩阵。
 */
export function ManageLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
