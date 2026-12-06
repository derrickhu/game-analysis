import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 全站总览 Layout：与全站其余 4 大域共享完全统一的清晰顶栏与浅色专业画布。
 */
export function HomeLayout() {
  return (
    <AppShell dense>
      <Outlet />
    </AppShell>
  );
}
