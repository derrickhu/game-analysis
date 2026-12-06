import { Link } from 'react-router-dom';

/**
 * 统一品牌标志：采用公司正式图标（不含文字名称），搭配高端产品主标题「GameOS · AI 原生游戏全栈平台」。
 */
export function BrandMark() {
  return (
    <Link to="/" className="app-brand app-brand-link" aria-label="GameOS · AI 原生游戏全栈平台">
      <span className="app-brand-logo-wrap" aria-hidden>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          viewBox="0 0 128 128"
          width={30}
          height={30}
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
      <span className="app-brand-lockup">
        <span className="app-brand-name">GameOS</span>
        <span className="app-brand-sep" aria-hidden />
        <span className="app-brand-tagline">AI 原生游戏全栈平台</span>
      </span>
    </Link>
  );
}
