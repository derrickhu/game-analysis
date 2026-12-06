import { Typography } from 'antd';
import { Link } from 'react-router-dom';

const { Title } = Typography;

interface BrandMarkProps {
  /** 深色一体式顶栏（总览驾驶舱）使用紧凑暗色样式 */
  compact?: boolean;
}

/**
 * 深圳幸运呱科技有限公司官方品牌标志（源自 official_site/assets/logo.svg）。
 * 全站顶栏统一使用此组件，替代原临时 GP 占位标。
 */
export function BrandMark({ compact = false }: BrandMarkProps) {
  const size = compact ? 30 : 38;
  return (
    <Link to="/" className="app-brand app-brand-link" aria-label="幸运呱 · 游戏研运发中枢">
      <span
        className={compact ? 'app-brand-logo-wrap app-brand-logo-wrap-home' : 'app-brand-logo-wrap'}
        aria-hidden
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 128 128"
          width={size}
          height={size}
          className="app-brand-logo-svg"
        >
          <rect width="128" height="128" rx="28" fill="#0E1F1A" />
          <ellipse cx="64" cy="72" rx="38" ry="34" fill="#2ECC7A" />
          <circle cx="44" cy="42" r="16" fill="#2ECC7A" />
          <circle cx="84" cy="42" r="16" fill="#2ECC7A" />
          <circle cx="44" cy="42" r="7.5" fill="#0E1F1A" />
          <circle cx="84" cy="42" r="7.5" fill="#0E1F1A" />
          <circle cx="46.5" cy="39.5" r="2.2" fill="#E8F5EE" />
          <circle cx="86.5" cy="39.5" r="2.2" fill="#E8F5EE" />
          <path
            d="M48 78c6 10 26 10 32 0"
            fill="none"
            stroke="#0E1F1A"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
          <circle cx="58" cy="68" r="2.2" fill="#1FA85E" />
          <circle cx="70" cy="68" r="2.2" fill="#1FA85E" />
          <path
            d="M102 28l3.2 7.2 7.8 1.2-5.6 5.4 1.3 7.8L102 45.8l-6.7 3.8 1.3-7.8-5.6-5.4 7.8-1.2z"
            fill="#FF6B3D"
          />
        </svg>
      </span>
      <span className="app-brand-text">
        <Title level={3} className={compact ? 'app-title app-title-home' : 'app-title'}>
          幸运呱 · 研运发中枢
        </Title>
        {!compact && <span className="app-brand-sub">LUCKYGUA STUDIO OS</span>}
      </span>
    </Link>
  );
}
