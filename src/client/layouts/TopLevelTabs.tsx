import { useLocation, useNavigate } from 'react-router-dom';

const NAV_ITEMS = [
  { key: 'home', label: '总览', path: '/' },
  { key: 'publishing', label: '发行中心', path: '/publishing' },
  { key: 'business', label: '业务分析', path: '/business/dashboard' },
  { key: 'feedback', label: '玩家舆情', path: '/feedback' },
  { key: 'manage', label: '游戏管理', path: '/manage' },
  { key: 'accounts', label: '账号与密钥', path: '/accounts' },
  { key: 'ops', label: '系统运维', path: '/ops' },
] as const;

/**
 * 统一顶级水平导航（Stripe / Linear 清晰风格）：内嵌在全站唯一的 56px 顶栏中，切页零抖动。
 */
export function TopLevelTabs() {
  const navigate = useNavigate();
  const location = useLocation();
  const activeKey = location.pathname.startsWith('/ops')
    ? 'ops'
    : location.pathname.startsWith('/accounts')
      ? 'accounts'
      : location.pathname.startsWith('/manage')
        ? 'manage'
        : location.pathname.startsWith('/feedback')
          ? 'feedback'
          : location.pathname.startsWith('/publishing')
            ? 'publishing'
            : location.pathname.startsWith('/business')
              ? 'business'
              : 'home';

  return (
    <nav className="app-top-nav" aria-label="主导航">
      {NAV_ITEMS.map((item) => {
        const active = item.key === activeKey;
        return (
          <button
            key={item.key}
            type="button"
            className={`app-top-nav-item${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => navigate(item.path)}
          >
            {item.label}
          </button>
        );
      })}
    </nav>
  );
}
