import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 发行中心 Layout：承接全渠道四轨归因、创意基因库、口令码染色、成本总账与 oCPX 门禁。
 */
export function PublishingLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
