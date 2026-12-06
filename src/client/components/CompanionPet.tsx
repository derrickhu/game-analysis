import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useAppearance } from '../context/AppearanceContext';

const PET_SIZE = 58;
const FOLLOW_OFFSET_X = 56;
const FOLLOW_OFFSET_Y = 52;

function getTimeGreeting(): { text: string; isLateNight: boolean } {
  const h = new Date().getHours();
  if (h >= 22 || h < 6) {
    return { text: '夜深了，核心数据一切稳妥，记得早点休息', isLateNight: true };
  }
  if (h < 11) {
    return { text: '早安，15 款游戏状态在线，今天也会很顺', isLateNight: false };
  }
  if (h < 14) {
    return { text: '午间好，稍作歇息，盘面稳稳托着呢', isLateNight: false };
  }
  if (h < 18) {
    return { text: '午后好，喝口水再看数据，节奏很稳', isLateNight: false };
  }
  return { text: '晚间好，辛苦啦，一起看眼今日收口表现', isLateNight: false };
}

function domainQuotes(pathname: string): string[] {
  if (pathname.startsWith('/publishing')) {
    return [
      '七大渠道归因一目了然，好素材自带复利',
      '口令码与创意基因都已就位，发行更有底气',
      '每一点真实增长都算数，慢慢来很快',
    ];
  }
  if (pathname.startsWith('/business')) {
    return [
      '留存与回本曲线清晰可见，细节决定上限',
      '数据不急，我陪你慢慢看',
      '按 ⌘K 可以一秒切到任意游戏或皮肤哦',
    ];
  }
  if (pathname.startsWith('/manage')) {
    return [
      '版本、GM 与体验成员一站搞定，发版从容不迫',
      '又是一次干净利落的迭代准备',
      '需要安静专注时，可以随时把我收起哦',
    ];
  }
  if (pathname.startsWith('/ops')) {
    return [
      '后台采集与健康巡检稳稳跑着呢',
      '底座可靠，前面冲刺才更安心',
    ];
  }
  return [
    '全盘 15 款游戏清晰在握，今天心情也要好好的',
    '点右上角外观胶囊，可以随时换皮肤或飘雪花',
    '按下 ⌘K 可秒搜任意游戏、切皮肤或开关特效',
    '一步一步打磨，复利已经在路上了',
  ];
}

function FrogSvg({
  eyeX,
  eyeY,
  blink,
  happy,
  sleepy,
  isLateNight,
}: {
  eyeX: number;
  eyeY: number;
  blink: boolean;
  happy: boolean;
  sleepy: boolean;
  isLateNight: boolean;
}) {
  return (
    <svg viewBox="0 0 96 96" width={PET_SIZE} height={PET_SIZE} className="pet-svg" aria-hidden>
      {/* 柔和底部投影 */}
      <ellipse cx="48" cy="86" rx="26" ry="5" fill="rgba(15, 23, 42, 0.14)" />
      {/* 小脚丫 */}
      <ellipse cx="31" cy="79" rx="9" ry="5" fill="#1fa85e" />
      <ellipse cx="65" cy="79" rx="9" ry="5" fill="#1fa85e" />
      {/* 圆润身体 */}
      <ellipse cx="48" cy="57" rx="31" ry="26" fill="#2ecc7a" />
      {/* 浅翡翠柔光肚皮 */}
      <ellipse cx="48" cy="65" rx="20" ry="14" fill="#a7f3d0" opacity="0.88" />
      {/* 标志性双眼眶 */}
      <circle cx="33" cy="34" r="13.5" fill="#2ecc7a" />
      <circle cx="63" cy="34" r="13.5" fill="#2ecc7a" />
      <circle cx="33" cy="34" r="9.5" fill="#ffffff" />
      <circle cx="63" cy="34" r="9.5" fill="#ffffff" />
      {/* 眼球追踪 / 眨眼 / 眯眼笑 / 困倦 */}
      {sleepy ? (
        <>
          <path d="M27 35 Q33 39 39 35" fill="none" stroke="#0e1f1a" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M57 35 Q63 39 69 35" fill="none" stroke="#0e1f1a" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : happy ? (
        <>
          <path d="M27 36 Q33 29 39 36" fill="none" stroke="#0e1f1a" strokeWidth="3" strokeLinecap="round" />
          <path d="M57 36 Q63 29 69 36" fill="none" stroke="#0e1f1a" strokeWidth="3" strokeLinecap="round" />
        </>
      ) : blink ? (
        <>
          <line x1="27" y1="34" x2="39" y2="34" stroke="#0e1f1a" strokeWidth="2.8" strokeLinecap="round" />
          <line x1="57" y1="34" x2="69" y2="34" stroke="#0e1f1a" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={33 + eyeX} cy={34 + eyeY} r="5.2" fill="#0e1f1a" />
          <circle cx={63 + eyeX} cy={34 + eyeY} r="5.2" fill="#0e1f1a" />
          <circle cx={34.7 + eyeX * 0.7} cy={32.2 + eyeY * 0.7} r="1.9" fill="#ffffff" />
          <circle cx={64.7 + eyeX * 0.7} cy={32.2 + eyeY * 0.7} r="1.9" fill="#ffffff" />
        </>
      )}
      {/* 温柔腮红 */}
      <ellipse cx="25" cy="54" rx="5.5" ry="3.2" fill="#fb7185" opacity={happy ? 0.62 : 0.34} />
      <ellipse cx="71" cy="54" rx="5.5" ry="3.2" fill="#fb7185" opacity={happy ? 0.62 : 0.34} />
      {/* 微笑嘴角 */}
      {happy ? (
        <path d="M38 54 Q48 64 58 54" fill="#0e1f1a" opacity="0.86" />
      ) : (
        <path
          d="M39 54 Q48 61 57 54"
          fill="none"
          stroke="#0e1f1a"
          strokeWidth="3"
          strokeLinecap="round"
        />
      )}
      {/* 深夜小睡帽（22:00-06:00 自动佩戴） */}
      {isLateNight && (
        <g transform="translate(30, 8) rotate(-14)">
          <path d="M4 18 Q18 -4 34 15 Z" fill="#4f46e5" />
          <rect x="2" y="15" width="33" height="5" rx="2.5" fill="#e0e7ff" />
          <circle cx="24" cy="2" r="4" fill="#fde047" />
        </g>
      )}
      {/* 标志性漂浮小橙星 */}
      <path
        className="pet-star-float"
        d="M80 15l2.4 5.2 5.6.9-4.1 3.9 1 5.6-4.9-2.7-4.9 2.7 1-5.6-4.1-3.9 5.6-.9z"
        fill="#ff6b3d"
      />
    </svg>
  );
}

function CatSvg({
  eyeX,
  eyeY,
  blink,
  happy,
  sleepy,
}: {
  eyeX: number;
  eyeY: number;
  blink: boolean;
  happy: boolean;
  sleepy: boolean;
}) {
  return (
    <svg viewBox="0 0 96 96" width={PET_SIZE} height={PET_SIZE} className="pet-svg" aria-hidden>
      <ellipse cx="48" cy="86" rx="25" ry="5" fill="rgba(15, 23, 42, 0.14)" />
      {/* 摇摆小尾巴 */}
      <path
        className="pet-tail-wag"
        d="M72 72 Q88 64 84 48"
        fill="none"
        stroke="#f59e0b"
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      {/* 软萌猫耳 */}
      <path d="M22 40 L25 18 L41 30 Z" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M74 40 L71 18 L55 30 Z" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M26 35 L27.5 23 L36 31 Z" fill="#fda4af" opacity="0.7" />
      <path d="M70 35 L68.5 23 L60 31 Z" fill="#fda4af" opacity="0.7" />
      {/* 身体与圆脸 */}
      <ellipse cx="48" cy="64" rx="24" ry="20" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2.2" />
      <circle cx="48" cy="44" r="24" fill="#fffbeb" stroke="#f59e0b" strokeWidth="2.2" />
      {/* 额头三道萌斑 */}
      <path d="M48 22 L48 29 M42 23 L43 28 M54 23 L53 28" stroke="#f59e0b" strokeWidth="2.4" strokeLinecap="round" />
      {/* 眼睛 */}
      {sleepy ? (
        <>
          <path d="M33 44 Q38 48 43 44" fill="none" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M53 44 Q58 48 63 44" fill="none" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : happy ? (
        <>
          <path d="M33 45 Q38 39 43 45" fill="none" stroke="#1c1917" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M53 45 Q58 39 63 45" fill="none" stroke="#1c1917" strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : blink ? (
        <>
          <line x1="33" y1="44" x2="43" y2="44" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="53" y1="44" x2="63" y2="44" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={38 + eyeX * 0.8} cy={44 + eyeY * 0.8} r="4.2" fill="#1c1917" />
          <circle cx={58 + eyeX * 0.8} cy={44 + eyeY * 0.8} r="4.2" fill="#1c1917" />
          <circle cx={39.4 + eyeX * 0.5} cy={42.4 + eyeY * 0.5} r="1.5" fill="#ffffff" />
          <circle cx={59.4 + eyeX * 0.5} cy={42.4 + eyeY * 0.5} r="1.5" fill="#ffffff" />
        </>
      )}
      {/* 腮红 + 粉鼻 + ω 嘴 */}
      <ellipse cx="30" cy="50" rx="4.5" ry="2.6" fill="#fb7185" opacity={happy ? 0.6 : 0.32} />
      <ellipse cx="66" cy="50" rx="4.5" ry="2.6" fill="#fb7185" opacity={happy ? 0.6 : 0.32} />
      <polygon points="48,49 45.5,46.5 50.5,46.5" fill="#fb7185" />
      <path d="M43 52 Q45.5 55 48 52 Q50.5 55 53 52" fill="none" stroke="#1c1917" strokeWidth="2.2" strokeLinecap="round" />
      {/* 小爪子 */}
      <ellipse cx="38" cy="79" rx="6" ry="4" fill="#fffbeb" stroke="#f59e0b" strokeWidth="2" />
      <ellipse cx="58" cy="79" rx="6" ry="4" fill="#fffbeb" stroke="#f59e0b" strokeWidth="2" />
    </svg>
  );
}

/**
 * GameOS 情感陪伴萌宠（星蛙小宠 / 灵动小猫）：
 * - 角落陪伴（可自由拖拽）与 68px 安全距轻跟随双模式；
 * - 实时眼球光标追踪、自然眨眼、空闲打盹、点击开心蹦跳 + 星花微礼花 + 分时段/分页面治愈问候。
 */
export function CompanionPet() {
  const { prefs, updatePrefs, reducedMotion, triggerCelebration } = useAppearance();
  const location = useLocation();

  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? window.innerWidth - 86 : 1120,
    y: typeof window !== 'undefined' ? window.innerHeight - 84 : 680,
  }));
  const [eye, setEye] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [blink, setBlink] = useState(false);
  const [happy, setHappy] = useState(false);
  const [hopping, setHopping] = useState(false);
  const [moving, setMoving] = useState(false);
  const [sleepy, setSleepy] = useState(false);
  const [bubble, setBubble] = useState<string>('');
  const [quoteIdx, setQuoteIdx] = useState(0);

  const posRef = useRef(pos);
  posRef.current = pos;
  const cursorRef = useRef({ x: pos.x, y: pos.y, lastMoveAt: Date.now() });
  const dragRef = useRef<{ active: boolean; moved: boolean; dx: number; dy: number }>({
    active: false,
    moved: false,
    dx: 0,
    dy: 0,
  });
  const bubbleTimerRef = useRef<number | null>(null);
  const greetedRef = useRef(false);

  const greetingMeta = useMemo(() => getTimeGreeting(), []);

  const showBubble = useCallback((text: string, durationMs = 4200) => {
    setBubble(text);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => setBubble(''), durationMs);
  }, []);

  // 首次进入页面 1.2s 后轻声问候一次
  useEffect(() => {
    if (prefs.petMode === 'hidden' || greetedRef.current) return;
    greetedRef.current = true;
    const t = window.setTimeout(() => {
      showBubble(greetingMeta.text, 4600);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [greetingMeta.text, prefs.petMode, showBubble]);

  // 周期自然眨眼
  useEffect(() => {
    if (prefs.petMode === 'hidden' || reducedMotion) return;
    let t1 = 0;
    let t2 = 0;
    const scheduleBlink = () => {
      const wait = 2800 + Math.random() * 3400;
      t1 = window.setTimeout(() => {
        setBlink(true);
        t2 = window.setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 140);
      }, wait);
    };
    scheduleBlink();
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [prefs.petMode, reducedMotion]);

  // 窗口缩放时自动把萌宠钳制在视口安全区
  useEffect(() => {
    const onResize = () => {
      setPos((p) => ({
        x: Math.max(14, Math.min(window.innerWidth - PET_SIZE - 14, p.x)),
        y: Math.max(68, Math.min(window.innerHeight - PET_SIZE - 14, p.y)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 光标追踪（眼球方向 + 轻跟随阻尼物理 + 久静打盹检测）
  useEffect(() => {
    if (prefs.petMode === 'hidden') return;

    const onMouseMove = (e: MouseEvent) => {
      cursorRef.current = { x: e.clientX, y: e.clientY, lastMoveAt: Date.now() };
      setSleepy(false);

      if (dragRef.current.active) {
        dragRef.current.moved = true;
        const nx = Math.max(12, Math.min(window.innerWidth - PET_SIZE - 12, e.clientX - dragRef.current.dx));
        const ny = Math.max(64, Math.min(window.innerHeight - PET_SIZE - 12, e.clientY - dragRef.current.dy));
        setPos({ x: nx, y: ny });
      }
    };

    const onMouseUp = () => {
      dragRef.current.active = false;
    };

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('mouseup', onMouseUp);

    let rafId = 0;
    const tick = () => {
      const now = Date.now();
      const cur = cursorRef.current;
      const p = posRef.current;
      const cx = p.x + PET_SIZE / 2;
      const cy = p.y + PET_SIZE / 2;

      // 眼球平滑朝向光标（限幅 ±3.2px）
      if (!reducedMotion) {
        const dx = cur.x - cx;
        const dy = cur.y - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const maxShift = 3.2;
        const ratio = Math.min(1, dist / 140);
        const targetEyeX = (dx / dist) * maxShift * ratio;
        const targetEyeY = (dy / dist) * maxShift * ratio;
        setEye((prev) => {
          if (Math.abs(prev.x - targetEyeX) < 0.08 && Math.abs(prev.y - targetEyeY) < 0.08) return prev;
          return {
            x: prev.x + (targetEyeX - prev.x) * 0.22,
            y: prev.y + (targetEyeY - prev.y) * 0.22,
          };
        });
      }

      // 轻跟随模式：与光标保持安全距离，绝不盖住点击点
      if (prefs.petMode === 'follow' && !dragRef.current.active && !reducedMotion) {
        const targetX = Math.max(
          16,
          Math.min(window.innerWidth - PET_SIZE - 16, cur.x + FOLLOW_OFFSET_X),
        );
        const targetY = Math.max(
          68,
          Math.min(window.innerHeight - PET_SIZE - 16, cur.y + FOLLOW_OFFSET_Y),
        );
        const gapX = targetX - p.x;
        const gapY = targetY - p.y;
        const gap = Math.hypot(gapX, gapY);
        if (gap > 6) {
          setMoving(true);
          const step = Math.min(0.11, 0.055 + gap / 2400);
          setPos({ x: p.x + gapX * step, y: p.y + gapY * step });
        } else {
          setMoving(false);
        }
      } else {
        setMoving(false);
      }

      // 超过 32 秒未移动进入温柔打盹态
      if (now - cur.lastMoveAt > 32_000) {
        setSleepy(true);
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [prefs.petMode, reducedMotion]);

  if (prefs.petMode === 'hidden') return null;

  const handleMouseDown = (e: React.MouseEvent) => {
    if (prefs.petMode !== 'corner') return;
    dragRef.current = {
      active: true,
      moved: false,
      dx: e.clientX - pos.x,
      dy: e.clientY - pos.y,
    };
  };

  const handlePetClick = () => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    setSleepy(false);
    setHappy(true);
    setHopping(true);
    triggerCelebration(pos.x + PET_SIZE / 2, pos.y + 12);

    const quotes = domainQuotes(location.pathname);
    const nextQuote = quotes[quoteIdx % quotes.length];
    setQuoteIdx((n) => n + 1);
    showBubble(nextQuote, 4200);

    window.setTimeout(() => setHopping(false), 520);
    window.setTimeout(() => setHappy(false), 1400);
  };

  const onRightEdge = typeof window !== 'undefined' && pos.x > window.innerWidth * 0.58;

  return (
    <div
      className={`pet-root${moving ? ' is-moving' : ''}${hopping ? ' is-hopping' : ''}${
        sleepy ? ' is-sleepy' : ''
      }`}
      style={{
        transform: `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`,
      }}
    >
      {bubble && (
        <div className={`pet-bubble${onRightEdge ? ' is-left' : ' is-right'}`} role="status">
          {bubble}
        </div>
      )}

      {sleepy && (
        <span className="pet-zzz mono" aria-hidden>
          zZ
        </span>
      )}

      {/* 悬停极简快捷条（零干扰切换角落/跟随/收起） */}
      <div className="pet-quick-actions">
        <button
          type="button"
          className="pet-quick-btn"
          title={prefs.petMode === 'follow' ? '切回角落陪伴' : '开启轻跟随光标'}
          onClick={(e) => {
            e.stopPropagation();
            const next = prefs.petMode === 'follow' ? 'corner' : 'follow';
            updatePrefs({ petMode: next });
            showBubble(next === 'follow' ? '我轻轻跟着你，绝不挡你点按钮' : '回到角落安静陪你啦', 2600);
          }}
        >
          {prefs.petMode === 'follow' ? '停驻' : '跟随'}
        </button>
        <button
          type="button"
          className="pet-quick-btn"
          title="暂时收起小宠（顶栏可随时唤醒）"
          onClick={(e) => {
            e.stopPropagation();
            updatePrefs({ petMode: 'hidden' });
          }}
        >
          收起
        </button>
      </div>

      <button
        type="button"
        className="pet-body-btn"
        onMouseDown={handleMouseDown}
        onClick={handlePetClick}
        aria-label={prefs.petSpecies === 'frog' ? '星蛙小宠，点击互动' : '灵动小猫，点击互动'}
        title={
          prefs.petMode === 'corner'
            ? '点我互动 · 可拖拽到任意角落'
            : '点我互动 · 轻跟随模式'
        }
      >
        {prefs.petSpecies === 'frog' ? (
          <FrogSvg
            eyeX={eye.x}
            eyeY={eye.y}
            blink={blink}
            happy={happy}
            sleepy={sleepy}
            isLateNight={greetingMeta.isLateNight}
          />
        ) : (
          <CatSvg eyeX={eye.x} eyeY={eye.y} blink={blink} happy={happy} sleepy={sleepy} />
        )}
      </button>
    </div>
  );
}
