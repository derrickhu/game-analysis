import { Outlet } from 'react-router-dom';
import { AppShell } from './AppShell';

/**
 * 统一账号与授权密钥中心 Layout。
 */
export function AccountsLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
