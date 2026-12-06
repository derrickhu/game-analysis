import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 系统运维 Layout：承载数据质量雷达、指标语义字典、事件采集调度与容量监控。
 */
export function OpsLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
