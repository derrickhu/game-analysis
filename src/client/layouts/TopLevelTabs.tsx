import { Tabs } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';

/**
 * 顶级导航：总览 / 发行中心 / 业务分析 / 游戏管理 / 系统运维
 */
export function TopLevelTabs() {
  const navigate = useNavigate();
  const location = useLocation();
  const activeKey = location.pathname.startsWith('/ops')
    ? 'ops'
    : location.pathname.startsWith('/manage')
      ? 'manage'
      : location.pathname.startsWith('/publishing')
        ? 'publishing'
        : location.pathname.startsWith('/business')
          ? 'business'
          : 'home';

  return (
    <Tabs
      type="card"
      className="app-nav-primary"
      activeKey={activeKey}
      onChange={(key) => {
        if (key === 'home') navigate('/');
        else if (key === 'publishing') navigate('/publishing');
        else if (key === 'business') navigate('/business/dashboard');
        else if (key === 'manage') navigate('/manage');
        else navigate('/ops');
      }}
      items={[
        { key: 'home', label: '总览' },
        { key: 'publishing', label: '发行中心' },
        { key: 'business', label: '业务分析' },
        { key: 'manage', label: '游戏管理' },
        { key: 'ops', label: '系统运维' },
      ]}
      style={{ marginBottom: 0 }}
    />
  );
}
