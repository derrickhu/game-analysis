import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

import { useAppearance } from '../context/AppearanceContext';

const PET_SIZE = 64;
const APPROACH_FREEZE_RADIUS = 104;
const DRAG_THRESHOLD_PX = 8;

type AutonomousPhase = 'perch' | 'stroll' | 'nap';

function getTimeGreeting(): { text: string; isLateNight: boolean } {
  const h = new Date().getHours();
  if (h >= 22 || h < 6) {
    return { text: '夜深了，15 游监控稳稳在线，早点休息 ✦', isLateNight: true };
  }
  if (h < 11) {
    return { text: '早安 ✦ 全盘指标已就位，今天也会很顺', isLateNight: false };
  }
  if (h < 14) {
    return { text: '午间好 ✦ 盘面稳稳托着，记得稍作歇息', isLateNight: false };
  }
  if (h < 18) {
    return { text: '午后好 ✦ 数据节奏清爽，点我随时打气', isLateNight: false };
  }
  return { text: '晚间好 ✦ 今日盘面收口清晰，双击可唤 ⌘K', isLateNight: false };
}

function domainQuotes(pathname: string): string[] {
  if (pathname.startsWith('/publishing')) {
    return [
      '七大渠道归因与创意基因已对齐，好素材自带复利 ✦',
      '口令码染色与 Blended ROAS 一眼看清',
      '双击我或按 ⌘K，可秒切任意游戏与皮肤',
    ];
  }
  if (pathname.startsWith('/business')) {
    return [
      '留存、LTV 与回本曲线清晰可见，细节决定上限 ✦',
      '慢慢看数据，我在底边乖乖陪着你',
      '试过「松涧幽夜」或「羊皮雅境」皮肤吗？超舒服',
    ];
  }
  if (pathname.startsWith('/manage')) {
    return [
      '版本流水线、GM 与 15 游体验成员一站搞定 ✦',
      '又是一次干净利落的迭代准备',
      '我会自己巡边和打盹，绝不挡你操作按钮',
    ];
  }
  if (pathname.startsWith('/ops')) {
    return [
      '双源流量主与数据质量雷达都在稳稳巡检 ✦',
      '底座牢靠，前面冲刺才更有底气',
    ];
  }
  return [
    '全盘 15 款游戏状态在线，今天心情也要好好的 ✦',
    '我会自己沿底边漫步休息，鼠标靠近就乖乖停下等你点',
    '双击我或按 ⌘K，一秒直达任意游戏、皮肤或氛围',
    '右上角「外观」里内置了 3 套 AI 原生顶配组合哦',
  ];
}

function FrogSvg({
  uid,
  eyeX,
  eyeY,
  blink,
  happy,
  sleepy,
  approaching,
  isLateNight,
}: {
  uid: string;
  eyeX: number;
  eyeY: number;
  blink: boolean;
  happy: boolean;
  sleepy: boolean;
  approaching: boolean;
  isLateNight: boolean;
}) {
  return (
    <svg viewBox="0 0 100 100" width={PET_SIZE} height={PET_SIZE} className="pet-svg" aria-hidden>
      <defs>
        <radialGradient id={`${uid}-aura`} cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor="#34d399" stopOpacity={approaching || happy ? '0.45' : '0.24'} />
          <stop offset="65%" stopColor="#818cf8" stopOpacity={approaching || happy ? '0.18' : '0.07'} />
          <stop offset="100%" stopColor="#818cf8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-body`} cx="40%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#5ee9a4" />
          <stop offset="58%" stopColor="#2ecc7a" />
          <stop offset="100%" stopColor="#169c57" />
        </radialGradient>
        <linearGradient id={`${uid}-belly`} x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stopColor="#d1fae5" stopOpacity="0.96" />
          <stop offset="100%" stopColor="#86efac" stopOpacity="0.72" />
        </linearGradient>
        <linearGradient id={`${uid}-star`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fde047" />
          <stop offset="55%" stopColor="#fb923c" />
          <stop offset="100%" stopColor="#ff5f38" />
        </linearGradient>
      </defs>

      {/* AI 灵宠柔光底座 */}
      <ellipse cx="50" cy="85" rx="34" ry="9" fill={`url(#${uid}-aura)`} />
      <ellipse cx="50" cy="86" rx="23" ry="4.4" fill="rgba(5, 10, 20, 0.24)" />

      {/* 小脚丫 */}
      <ellipse cx="32" cy="80" rx="9.5" ry="4.8" fill="#158f50" />
      <ellipse cx="68" cy="80" rx="9.5" ry="4.8" fill="#158f50" />

      {/* 立体渐变圆润身体 */}
      <ellipse cx="50" cy="58" rx="31" ry="26" fill={`url(#${uid}-body)`} />
      {/* 顶部柔和镜面高光 */}
      <ellipse cx="44" cy="44" rx="16" ry="7" fill="rgba(255, 255, 255, 0.16)" />
      {/* 浅翡翠柔光肚皮 */}
      <ellipse cx="50" cy="66" rx="19.5" ry="13.5" fill={`url(#${uid}-belly)`} />

      {/* 标志性双眼眶 */}
      <circle cx="35" cy="35" r="13.5" fill={`url(#${uid}-body)`} />
      <circle cx="65" cy="35" r="13.5" fill={`url(#${uid}-body)`} />
      <circle cx="35" cy="35" r="9.6" fill="#f8fffb" />
      <circle cx="65" cy="35" r="9.6" fill="#f8fffb" />

      {/* 眼球追踪 / 眨眼 / 眯眼笑 / 打盹 */}
      {sleepy ? (
        <>
          <path d="M29 36 Q35 40 41 36" fill="none" stroke="#0b1d17" strokeWidth="2.8" strokeLinecap="round" />
          <path d="M59 36 Q65 40 71 36" fill="none" stroke="#0b1d17" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : happy ? (
        <>
          <path d="M29 37 Q35 30 41 37" fill="none" stroke="#0b1d17" strokeWidth="3" strokeLinecap="round" />
          <path d="M59 37 Q65 30 71 37" fill="none" stroke="#0b1d17" strokeWidth="3" strokeLinecap="round" />
        </>
      ) : blink ? (
        <>
          <line x1="29" y1="35" x2="41" y2="35" stroke="#0b1d17" strokeWidth="2.8" strokeLinecap="round" />
          <line x1="59" y1="35" x2="71" y2="35" stroke="#0b1d17" strokeWidth="2.8" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={35 + eyeX} cy={35 + eyeY} r="5.3" fill="#0b1d17" />
          <circle cx={65 + eyeX} cy={35 + eyeY} r="5.3" fill="#0b1d17" />
          <circle cx={36.8 + eyeX * 0.65} cy={33.1 + eyeY * 0.65} r="2.0" fill="#ffffff" />
          <circle cx={66.8 + eyeX * 0.65} cy={33.1 + eyeY * 0.65} r="2.0" fill="#ffffff" />
          <circle cx={33.4 + eyeX * 0.5} cy={37.2 + eyeY * 0.5} r="0.9" fill="#a7f3d0" opacity="0.85" />
          <circle cx={63.4 + eyeX * 0.5} cy={37.2 + eyeY * 0.5} r="0.9" fill="#a7f3d0" opacity="0.85" />
        </>
      )}

      {/* 温柔腮红 */}
      <ellipse cx="26.5" cy="55" rx="5.6" ry="3.1" fill="#fb7185" opacity={happy || approaching ? 0.58 : 0.30} />
      <ellipse cx="73.5" cy="55" rx="5.6" ry="3.1" fill="#fb7185" opacity={happy || approaching ? 0.58 : 0.30} />

      {/* 灵动微笑嘴角 */}
      {happy ? (
        <path d="M40 55 Q50 65 60 55" fill="#0b1d17" opacity="0.86" />
      ) : (
        <path
          d="M41 55 Q50 62 59 55"
          fill="none"
          stroke="#0b1d17"
          strokeWidth="2.9"
          strokeLinecap="round"
        />
      )}

      {/* 深夜星光睡帽（22:00-06:00 自动佩戴） */}
      {isLateNight && (
        <g transform="translate(32, 7) rotate(-14)">
          <path d="M4 18 Q18 -4 34 15 Z" fill="#6366f1" />
          <rect x="2" y="15" width="33" height="5" rx="2.5" fill="#e0e7ff" />
          <circle cx="24" cy="2" r="4" fill="#fde047" />
        </g>
      )}

      {/* AI 原生漂浮四角星（微光呼吸） */}
      <g className="pet-star-float">
        <circle cx="82" cy="21" r="9" fill="#fb923c" opacity={happy || approaching ? 0.32 : 0.16} />
        <path
          d="M82 12 L84.3 18.2 L90.6 20.5 L84.3 22.8 L82 29 L79.7 22.8 L73.4 20.5 L79.7 18.2 Z"
          fill={`url(#${uid}-star)`}
        />
      </g>
    </svg>
  );
}

function CatSvg({
  uid,
  eyeX,
  eyeY,
  blink,
  happy,
  sleepy,
  approaching,
}: {
  uid: string;
  eyeX: number;
  eyeY: number;
  blink: boolean;
  happy: boolean;
  sleepy: boolean;
  approaching: boolean;
}) {
  return (
    <svg viewBox="0 0 100 100" width={PET_SIZE} height={PET_SIZE} className="pet-svg" aria-hidden>
      <defs>
        <radialGradient id={`${uid}-cataura`} cx="50%" cy="55%" r="50%">
          <stop offset="0%" stopColor="#fbbf24" stopOpacity={approaching || happy ? '0.40' : '0.20'} />
          <stop offset="100%" stopColor="#818cf8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${uid}-catbody`} cx="42%" cy="32%" r="68%">
          <stop offset="0%" stopColor="#fffdf4" />
          <stop offset="70%" stopColor="#fef3c7" />
          <stop offset="100%" stopColor="#fde68a" />
        </radialGradient>
      </defs>

      <ellipse cx="50" cy="86" rx="32" ry="8" fill={`url(#${uid}-cataura)`} />
      <ellipse cx="50" cy="87" rx="22" ry="4.4" fill="rgba(5, 10, 20, 0.22)" />

      {/* 摇摆小尾巴 */}
      <path
        className="pet-tail-wag"
        d="M73 73 Q89 65 85 49"
        fill="none"
        stroke="#f59e0b"
        strokeWidth="6.2"
        strokeLinecap="round"
      />
      {/* 软萌猫耳 */}
      <path d="M24 41 L27 19 L43 31 Z" fill={`url(#${uid}-catbody)`} stroke="#f59e0b" strokeWidth="2.3" strokeLinejoin="round" />
      <path d="M76 41 L73 19 L57 31 Z" fill={`url(#${uid}-catbody)`} stroke="#f59e0b" strokeWidth="2.3" strokeLinejoin="round" />
      <path d="M28 36 L29.5 24 L38 32 Z" fill="#fda4af" opacity="0.72" />
      <path d="M72 36 L70.5 24 L62 32 Z" fill="#fda4af" opacity="0.72" />

      {/* 身体与圆脸 */}
      <ellipse cx="50" cy="65" rx="24" ry="20" fill={`url(#${uid}-catbody)`} stroke="#f59e0b" strokeWidth="2.1" />
      <circle cx="50" cy="45" r="24" fill={`url(#${uid}-catbody)`} stroke="#f59e0b" strokeWidth="2.1" />
      <path d="M50 23 L50 30 M44 24 L45 29 M56 24 L55 29" stroke="#f59e0b" strokeWidth="2.3" strokeLinecap="round" />

      {sleepy ? (
        <>
          <path d="M35 45 Q40 49 45 45" fill="none" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M55 45 Q60 49 65 45" fill="none" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : happy ? (
        <>
          <path d="M35 46 Q40 40 45 46" fill="none" stroke="#1c1917" strokeWidth="2.6" strokeLinecap="round" />
          <path d="M55 46 Q60 40 65 46" fill="none" stroke="#1c1917" strokeWidth="2.6" strokeLinecap="round" />
        </>
      ) : blink ? (
        <>
          <line x1="35" y1="45" x2="45" y2="45" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
          <line x1="55" y1="45" x2="65" y2="45" stroke="#1c1917" strokeWidth="2.5" strokeLinecap="round" />
        </>
      ) : (
        <>
          <circle cx={40 + eyeX * 0.8} cy={45 + eyeY * 0.8} r="4.3" fill="#1c1917" />
          <circle cx={60 + eyeX * 0.8} cy={45 + eyeY * 0.8} r="4.3" fill="#1c1917" />
          <circle cx={41.5 + eyeX * 0.5} cy={43.4 + eyeY * 0.5} r="1.6" fill="#ffffff" />
          <circle cx={61.5 + eyeX * 0.5} cy={43.4 + eyeY * 0.5} r="1.6" fill="#ffffff" />
        </>
      )}

      <ellipse cx="32" cy="51" rx="4.6" ry="2.6" fill="#fb7185" opacity={happy || approaching ? 0.58 : 0.30} />
      <ellipse cx="68" cy="51" rx="4.6" ry="2.6" fill="#fb7185" opacity={happy || approaching ? 0.58 : 0.30} />
      <polygon points="50,50 47.5,47.5 52.5,47.5" fill="#fb7185" />
      <path d="M45 53 Q47.5 56 50 53 Q52.5 56 55 53" fill="none" stroke="#1c1917" strokeWidth="2.2" strokeLinecap="round" />
      <ellipse cx="40" cy="80" rx="6" ry="4" fill="#fffdf4" stroke="#f59e0b" strokeWidth="2" />
      <ellipse cx="60" cy="80" rx="6" ry="4" fill="#fffdf4" stroke="#f59e0b" strokeWidth="2" />

      {/* 漂浮星芒 */}
      <path
        className="pet-star-float"
        d="M84 16 L85.8 20.6 L90.4 22.4 L85.8 24.2 L84 28.8 L82.2 24.2 L77.6 22.4 L82.2 20.6 Z"
        fill="#a78bfa"
      />
    </svg>
  );
}

/**
 * GameOS AI 原生自主灵宠（星蛙 / 小猫）：
 * - 100% 自主节奏控制：自己在屏幕底边安全区漫步、栖息、眨眼、观望、打盹，无需用户手动切“停驻/跟随”；
 * - 100% 精准可点击：光标靠近 104px 内自动驻足抬头迎向光标并点亮柔光环，绝不逃跑；
 * - 严格 8px 拖拽防误触阈值（Pointer Capture），轻点必触发开心蹦跳+星花庆祝+AI 暖心提示，双击直开 ⌘K。
 */
export function CompanionPet() {
  const { prefs, reducedMotion, triggerCelebration, setCommandOpen } = useAppearance();
  const location = useLocation();
  const svgUid = useId().replace(/:/g, '');

  const [pos, setPos] = useState<{ x: number; y: number }>(() => ({
    x: typeof window !== 'undefined' ? Math.max(24, window.innerWidth - PET_SIZE - 26) : 1120,
    y: typeof window !== 'undefined' ? Math.max(80, window.innerHeight - PET_SIZE - 18) : 680,
  }));
  const [eye, setEye] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [blink, setBlink] = useState(false);
  const [happy, setHappy] = useState(false);
  const [hopping, setHopping] = useState(false);
  const [phase, setPhase] = useState<AutonomousPhase>('perch');
  const [facingLeft, setFacingLeft] = useState(false);
  const [approaching, setApproaching] = useState(false);
  const [bubble, setBubble] = useState<string>('');
  const [quoteIdx, setQuoteIdx] = useState(0);

  const posRef = useRef(pos);
  posRef.current = pos;
  const phaseRef = useRef<AutonomousPhase>(phase);
  phaseRef.current = phase;
  const strollTargetRef = useRef<{ x: number; y: number } | null>(null);
  const nextDecisionAtRef = useRef<number>(Date.now() + 9000);
  const hoveredRef = useRef(false);
  const cursorRef = useRef({ x: -9999, y: -9999, lastMoveAt: Date.now() });
  const dragRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    offsetX: number;
    offsetY: number;
    moved: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    moved: false,
  });
  const bubbleTimerRef = useRef<number | null>(null);
  const greetedRef = useRef(false);

  const greetingMeta = useMemo(() => getTimeGreeting(), []);

  const showBubble = useCallback((text: string, durationMs = 4200) => {
    setBubble(text);
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => setBubble(''), durationMs);
  }, []);

  // 首次进入 1.1s 后轻声问候
  useEffect(() => {
    if (prefs.petMode === 'hidden' || greetedRef.current) return;
    greetedRef.current = true;
    const t = window.setTimeout(() => {
      showBubble(greetingMeta.text, 4600);
    }, 1100);
    return () => window.clearTimeout(t);
  }, [greetingMeta.text, prefs.petMode, showBubble]);

  // 周期自然眨眼
  useEffect(() => {
    if (prefs.petMode === 'hidden' || reducedMotion) return;
    let t1 = 0;
    let t2 = 0;
    const scheduleBlink = () => {
      const wait = 2600 + Math.random() * 3200;
      t1 = window.setTimeout(() => {
        setBlink(true);
        t2 = window.setTimeout(() => {
          setBlink(false);
          scheduleBlink();
        }, 145);
      }, wait);
    };
    scheduleBlink();
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [prefs.petMode, reducedMotion]);

  // 窗口缩放时把灵宠保持在安全底边内
  useEffect(() => {
    const onResize = () => {
      setPos((p) => ({
        x: Math.max(16, Math.min(window.innerWidth - PET_SIZE - 16, p.x)),
        y: Math.max(72, Math.min(window.innerHeight - PET_SIZE - 14, p.y)),
      }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // 自主 AI 行为主循环：自然漫步、靠近即停、眼球追踪、久静打盹
  useEffect(() => {
    if (prefs.petMode === 'hidden') return;

    const onPointerMoveWindow = (e: PointerEvent) => {
      cursorRef.current = { x: e.clientX, y: e.clientY, lastMoveAt: Date.now() };
      if (phaseRef.current === 'nap') {
        setPhase('perch');
      }
    };

    window.addEventListener('pointermove', onPointerMoveWindow, { passive: true });

    let rafId = 0;
    const tick = () => {
      const now = Date.now();
      const cur = cursorRef.current;
      const p = posRef.current;
      const cx = p.x + PET_SIZE / 2;
      const cy = p.y + PET_SIZE / 2;
      const dxCur = cur.x - cx;
      const dyCur = cur.y - cy;
      const distToCursor = cur.x > -1000 ? Math.hypot(dxCur, dyCur) : 9999;

      // 光标靠近 104px 或悬停时立刻乖乖停步迎向光标，保证 100% 轻松点击
      const nearCursor = hoveredRef.current || distToCursor < APPROACH_FREEZE_RADIUS;
      setApproaching((prev) => (prev === nearCursor ? prev : nearCursor));

      // 眼球平滑追踪光标
      if (!reducedMotion && cur.x > -1000) {
        const dist = distToCursor || 1;
        const maxShift = 3.2;
        const ratio = Math.min(1, dist / 150);
        const targetEyeX = (dxCur / dist) * maxShift * ratio;
        const targetEyeY = (dyCur / dist) * maxShift * ratio;
        setEye((prev) => {
          if (Math.abs(prev.x - targetEyeX) < 0.08 && Math.abs(prev.y - targetEyeY) < 0.08) return prev;
          return {
            x: prev.x + (targetEyeX - prev.x) * 0.22,
            y: prev.y + (targetEyeY - prev.y) * 0.22,
          };
        });
      }

      const isDragging = dragRef.current.pointerId !== null && dragRef.current.moved;

      if (nearCursor || isDragging || reducedMotion) {
        // 靠近或拖拽时冻结自主移动
        if (strollTargetRef.current) {
          strollTargetRef.current = null;
          setPhase('perch');
        }
        if (nearCursor) {
          setFacingLeft(false);
        }
      } else if (now - cur.lastMoveAt > 36_000) {
        // 超过 36 秒无交互，自主打个温柔小盹
        strollTargetRef.current = null;
        if (phaseRef.current !== 'nap') setPhase('nap');
      } else {
        // 自主漫步决策：每隔 11~21 秒沿底边安全带轻轻蹦跳换个位置
        if (!strollTargetRef.current && now >= nextDecisionAtRef.current) {
          const vw = window.innerWidth;
          const vh = window.innerHeight;
          const safeBottomY = Math.max(80, vh - PET_SIZE - 18);
          // 优先在右半边或左角落安全边缘活动，不打扰中央图表区
          const minX = Math.max(24, vw * 0.56);
          const maxX = Math.max(minX + 40, vw - PET_SIZE - 24);
          let nextX = p.x + (Math.random() > 0.5 ? 1 : -1) * (58 + Math.random() * 110);
          if (nextX < minX) nextX = minX + Math.random() * 80;
          if (nextX > maxX) nextX = maxX - Math.random() * 80;
          nextX = Math.max(20, Math.min(vw - PET_SIZE - 20, nextX));

          // 如果被用户拖到了自定义高度，就围绕当前高度左右轻移
          const targetY = Math.abs(p.y - safeBottomY) > 120 ? p.y : safeBottomY;
          strollTargetRef.current = { x: nextX, y: targetY };
          setFacingLeft(nextX < p.x - 4);
          setPhase('stroll');
        }

        if (strollTargetRef.current) {
          const target = strollTargetRef.current;
          const gx = target.x - p.x;
          const gy = target.y - p.y;
          const gap = Math.hypot(gx, gy);
          if (gap < 2.2) {
            setPos(target);
            strollTargetRef.current = null;
            setPhase('perch');
            setFacingLeft(false);
            nextDecisionAtRef.current = now + 11_000 + Math.random() * 11_000;
          } else {
            const speed = Math.min(2.1, Math.max(0.95, gap * 0.032));
            setPos({
              x: p.x + (gx / gap) * speed,
              y: p.y + (gy / gap) * speed,
            });
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onPointerMoveWindow);
    };
  }, [prefs.petMode, reducedMotion]);

  if (prefs.petMode === 'hidden') return null;

  const triggerJoy = () => {
    strollTargetRef.current = null;
    nextDecisionAtRef.current = Date.now() + 12_000;
    setPhase('perch');
    setHappy(true);
    setHopping(true);
    triggerCelebration(posRef.current.x + PET_SIZE / 2, posRef.current.y + 10);

    const quotes = domainQuotes(location.pathname);
    const nextQuote = quotes[quoteIdx % quotes.length];
    setQuoteIdx((n) => n + 1);
    showBubble(nextQuote, 4400);

    window.setTimeout(() => setHopping(false), 520);
    window.setTimeout(() => setHappy(false), 1450);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    strollTargetRef.current = null;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - posRef.current.x,
      offsetY: e.clientY - posRef.current.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > DRAG_THRESHOLD_PX) {
      d.moved = true;
    }
    if (d.moved) {
      const nx = Math.max(12, Math.min(window.innerWidth - PET_SIZE - 12, e.clientX - d.offsetX));
      const ny = Math.max(66, Math.min(window.innerHeight - PET_SIZE - 12, e.clientY - d.offsetY));
      setPos({ x: nx, y: ny });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (d.pointerId !== e.pointerId) return;
    const wasDrag = d.moved;
    dragRef.current.pointerId = null;
    dragRef.current.moved = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    if (!wasDrag) {
      triggerJoy();
    } else {
      nextDecisionAtRef.current = Date.now() + 14_000;
    }
  };

  const onRightHalf = typeof window !== 'undefined' && pos.x > window.innerWidth * 0.52;
  const isSleepy = phase === 'nap';
  const isStrolling = phase === 'stroll';

  return (
    <div
      className={`pet-root${isStrolling ? ' is-moving' : ''}${hopping ? ' is-hopping' : ''}${
        isSleepy ? ' is-sleepy' : ''
      }${approaching ? ' is-approaching' : ''}${facingLeft ? ' is-facing-left' : ''}`}
      style={{
        transform: `translate3d(${Math.round(pos.x)}px, ${Math.round(pos.y)}px, 0)`,
      }}
    >
      {bubble && (
        <div className={`pet-bubble${onRightHalf ? ' is-left' : ' is-right'}`} role="status">
          {bubble}
        </div>
      )}

      {isSleepy && (
        <span className="pet-zzz mono" aria-hidden>
          zZ
        </span>
      )}

      <button
        type="button"
        className="pet-body-btn"
        onMouseEnter={() => {
          hoveredRef.current = true;
        }}
        onMouseLeave={() => {
          hoveredRef.current = false;
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => {
          dragRef.current.pointerId = null;
          dragRef.current.moved = false;
        }}
        onDoubleClick={() => setCommandOpen(true)}
        aria-label={prefs.petSpecies === 'frog' ? '星蛙 AI 灵宠，点击互动或双击打开快捷指令' : '灵动小猫，点击互动或双击打开快捷指令'}
        title="轻点互动 · 拖拽安放 · 双击唤起 ⌘K"
      >
        <span className="pet-sprite-wrap">
          {prefs.petSpecies === 'frog' ? (
            <FrogSvg
              uid={svgUid}
              eyeX={eye.x}
              eyeY={eye.y}
              blink={blink}
              happy={happy}
              sleepy={isSleepy}
              approaching={approaching}
              isLateNight={greetingMeta.isLateNight}
            />
          ) : (
            <CatSvg
              uid={svgUid}
              eyeX={eye.x}
              eyeY={eye.y}
              blink={blink}
              happy={happy}
              sleepy={isSleepy}
              approaching={approaching}
            />
          )}
        </span>
      </button>
    </div>
  );
}
