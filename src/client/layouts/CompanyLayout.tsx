import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 公司管理 Layout：统一管理工作室企业主体、工商营业执照、对公账户、开票信息、证件附件库与各平台认证台账。
 */
export function CompanyLayout() {
  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
