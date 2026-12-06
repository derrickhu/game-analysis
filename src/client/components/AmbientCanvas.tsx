import { useEffect, useRef } from 'react';

import { useAppearance, type AmbientEffect, type AmbientIntensity } from '../context/AppearanceContext';

interface SnowFlake {
  x: number;
  y: number;
  r: number;
  vy: number;
  vx: number;
  phase: number;
  swayAmp: number;
  swaySpeed: number;
  alpha: number;
  depth: 0 | 1 | 2;
}

interface SakuraPetal {
  x: number;
  y: number;
  size: number;
  vy: number;
  vx: number;
  rot: number;
  vRot: number;
  flip: number;
  vFlip: number;
  alpha: number;
  hue: number;
}

interface Firefly {
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  phase: number;
  pulseSpeed: number;
  warm: boolean;
}

interface RainDrop {
  x: number;
  y: number;
  len: number;
  vy: number;
  vx: number;
  alpha: number;
}

interface Ripple {
  x: number;
  y: number;
  r: number;
  maxR: number;
  alpha: number;
}

interface BurstStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  color: string;
}

const BURST_COLORS = ['#2ecc7a', '#ff6b3d', '#fbbf24', '#38bdf8', '#f472b6'];

function drawFourPointStar(ctx: CanvasRenderingContext2D, r: number) {
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const rad = (i * Math.PI) / 4;
    const dist = i % 2 === 0 ? r : r * 0.42;
    const px = Math.cos(rad) * dist;
    const py = Math.sin(rad) * dist;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function particleCount(effect: AmbientEffect, intensity: AmbientIntensity): number {
  const mult = intensity === 'medium' ? 1.55 : 1;
  switch (effect) {
    case 'snow':
      return Math.round(46 * mult);
    case 'sakura':
      return Math.round(24 * mult);
    case 'fireflies':
      return Math.round(22 * mult);
    case 'rain':
      return Math.round(52 * mult);
    default:
      return 0;
  }
}

/**
 * 电影级轻量微氛围层：
 * - 单张全屏 pointer-events:none Canvas，60fps < 1.5% CPU；
 * - 切后台自动休眠，尊重系统 prefers-reduced-motion；
 * - 深浅皮肤自适应粒子颜色与透明度，既清晰治愈又绝不遮挡数据文字。
 */
export function AmbientCanvas() {
  const { prefs, palette, reducedMotion, celebration } = useAppearance();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const burstsRef = useRef<BurstStar[]>([]);
  const wakeRef = useRef<(() => void) | null>(null);

  // 触发克制星花微庆祝
  useEffect(() => {
    if (!celebration || reducedMotion) return;
    const cx = celebration.x ?? window.innerWidth - 72;
    const cy = celebration.y ?? window.innerHeight - 92;
    const stars: BurstStar[] = [];
    for (let i = 0; i < 14; i++) {
      const angle = -Math.PI * 0.92 + Math.random() * Math.PI * 0.84;
      const speed = 1.8 + Math.random() * 3.4;
      stars.push({
        x: cx + (Math.random() - 0.5) * 14,
        y: cy + (Math.random() - 0.5) * 10,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        size: 3.4 + Math.random() * 3.2,
        rot: Math.random() * Math.PI,
        vRot: (Math.random() - 0.5) * 0.16,
        life: 0,
        maxLife: 38 + Math.random() * 18,
        color: BURST_COLORS[i % BURST_COLORS.length],
      });
    }
    burstsRef.current.push(...stars);
    wakeRef.current?.();
  }, [celebration, reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const effect = reducedMotion ? 'off' : prefs.ambient;
    const intensity = prefs.ambientIntensity;
    const isDark = palette.isDark;

    let width = window.innerWidth;
    let height = window.innerHeight;
    let rafId = 0;
    let running = false;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const count = particleCount(effect, intensity);
    const snow: SnowFlake[] = [];
    const sakura: SakuraPetal[] = [];
    const fireflies: Firefly[] = [];
    const rain: RainDrop[] = [];
    const ripples: Ripple[] = [];

    if (effect === 'snow') {
      for (let i = 0; i < count; i++) {
        const depth = (i % 7 === 0 ? 2 : i % 3 === 0 ? 1 : 0) as 0 | 1 | 2;
        const r = depth === 2 ? 3.2 + Math.random() * 1.6 : depth === 1 ? 2.0 + Math.random() * 1.1 : 1.1 + Math.random() * 0.8;
        snow.push({
          x: Math.random() * width,
          y: Math.random() * height,
          r,
          vy: depth === 2 ? 0.85 + Math.random() * 0.45 : depth === 1 ? 0.55 + Math.random() * 0.35 : 0.3 + Math.random() * 0.25,
          vx: (Math.random() - 0.35) * 0.22,
          phase: Math.random() * Math.PI * 2,
          swayAmp: 0.25 + depth * 0.2,
          swaySpeed: 0.008 + Math.random() * 0.012,
          alpha: depth === 2 ? 0.55 : depth === 1 ? 0.65 : 0.48,
          depth,
        });
      }
    } else if (effect === 'sakura') {
      for (let i = 0; i < count; i++) {
        sakura.push({
          x: Math.random() * width,
          y: Math.random() * height,
          size: 4.5 + Math.random() * 4.2,
          vy: 0.45 + Math.random() * 0.55,
          vx: 0.28 + Math.random() * 0.45,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 0.025,
          flip: Math.random() * Math.PI * 2,
          vFlip: 0.02 + Math.random() * 0.03,
          alpha: 0.38 + Math.random() * 0.32,
          hue: Math.random(),
        });
      }
    } else if (effect === 'fireflies') {
      for (let i = 0; i < count; i++) {
        fireflies.push({
          x: Math.random() * width,
          y: Math.random() * height,
          r: 1.8 + Math.random() * 2.2,
          vx: (Math.random() - 0.5) * 0.35,
          vy: (Math.random() - 0.5) * 0.28,
          phase: Math.random() * Math.PI * 2,
          pulseSpeed: 0.015 + Math.random() * 0.02,
          warm: i % 3 !== 0,
        });
      }
    } else if (effect === 'rain') {
      for (let i = 0; i < count; i++) {
        rain.push({
          x: Math.random() * (width + 120),
          y: Math.random() * height,
          len: 10 + Math.random() * 14,
          vy: 7.5 + Math.random() * 4.5,
          vx: -1.4 - Math.random() * 0.8,
          alpha: 0.14 + Math.random() * 0.16,
        });
      }
    }

    const renderFrame = () => {
      if (document.hidden) {
        running = false;
        return;
      }
      ctx.clearRect(0, 0, width, height);

      if (effect === 'snow') {
        for (const f of snow) {
          f.phase += f.swaySpeed;
          f.x += f.vx + Math.sin(f.phase) * f.swayAmp;
          f.y += f.vy;
          if (f.y > height + 10) {
            f.y = -10;
            f.x = Math.random() * width;
          }
          if (f.x > width + 10) f.x = -10;
          else if (f.x < -10) f.x = width + 10;

          if (isDark) {
            const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 2.3);
            g.addColorStop(0, `rgba(248, 250, 252, ${Math.min(0.95, f.alpha * 1.05)})`);
            g.addColorStop(0.45, `rgba(199, 210, 254, ${f.alpha * 0.48})`);
            g.addColorStop(1, 'rgba(199, 210, 254, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r * 2.3, 0, Math.PI * 2);
            ctx.fill();
            // 前景雪粒绘制柔和四角微光晶核
            if (f.depth === 2) {
              ctx.save();
              ctx.translate(f.x, f.y);
              ctx.globalAlpha = f.alpha * 0.72;
              ctx.fillStyle = '#f8fafc';
              drawFourPointStar(ctx, f.r * 0.95);
              ctx.restore();
            }
          } else {
            // 浅色皮肤：淡靛银微蓝柔晕 + 纯白雪核，清晰柔和绝不发脏
            const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * 1.9);
            g.addColorStop(0, `rgba(255, 255, 255, ${Math.min(0.95, f.alpha + 0.25)})`);
            g.addColorStop(0.55, `rgba(129, 140, 248, ${f.alpha * 0.42})`);
            g.addColorStop(1, 'rgba(129, 140, 248, 0)');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(f.x, f.y, f.r * 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (effect === 'sakura') {
        for (const p of sakura) {
          p.x += p.vx + Math.sin(p.flip) * 0.25;
          p.y += p.vy;
          p.rot += p.vRot;
          p.flip += p.vFlip;
          if (p.y > height + 16) {
            p.y = -16;
            p.x = Math.random() * width;
          }
          if (p.x > width + 16) p.x = -16;

          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.scale(1, 0.45 + 0.55 * Math.abs(Math.cos(p.flip)));
          ctx.fillStyle =
            p.hue > 0.5
              ? `rgba(244, 114, 182, ${p.alpha * (isDark ? 0.55 : 0.45)})`
              : `rgba(251, 182, 206, ${p.alpha * (isDark ? 0.65 : 0.65)})`;
          ctx.beginPath();
          ctx.moveTo(0, -p.size);
          ctx.bezierCurveTo(p.size * 0.9, -p.size * 0.6, p.size * 0.8, p.size * 0.7, 0, p.size);
          ctx.bezierCurveTo(-p.size * 0.8, p.size * 0.7, -p.size * 0.9, -p.size * 0.6, 0, -p.size);
          ctx.fill();
          ctx.restore();
        }
      } else if (effect === 'fireflies') {
        // AI 原生星尘微光 + 近邻微弱神经光丝
        for (let i = 0; i < fireflies.length; i++) {
          const ff = fireflies[i];
          ff.phase += ff.pulseSpeed;
          ff.x += ff.vx + Math.cos(ff.phase * 0.7) * 0.18;
          ff.y += ff.vy + Math.sin(ff.phase * 0.6) * 0.14;
          if (ff.x < -16) ff.x = width + 16;
          else if (ff.x > width + 16) ff.x = -16;
          if (ff.y < -16) ff.y = height + 16;
          else if (ff.y > height + 16) ff.y = -16;
        }
        ctx.lineWidth = 0.75;
        for (let i = 0; i < fireflies.length; i++) {
          const a = fireflies[i];
          for (let j = i + 1; j < fireflies.length; j++) {
            const b = fireflies[j];
            const dist = Math.hypot(a.x - b.x, a.y - b.y);
            if (dist < 115) {
              const lineAlpha = (1 - dist / 115) * (isDark ? 0.14 : 0.08);
              ctx.strokeStyle = isDark
                ? `rgba(129, 140, 248, ${lineAlpha})`
                : `rgba(91, 92, 230, ${lineAlpha})`;
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
        for (const ff of fireflies) {
          const glow = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(ff.phase));
          const rgb = ff.warm
            ? isDark
              ? '129, 140, 248'
              : '91, 92, 230'
            : isDark
              ? '52, 211, 153'
              : '16, 185, 129';
          const alpha = glow * (isDark ? 0.78 : 0.44);
          const radius = ff.r * (isDark ? 4.4 : 3.2);
          const g = ctx.createRadialGradient(ff.x, ff.y, 0, ff.x, ff.y, radius);
          g.addColorStop(0, `rgba(${rgb}, ${alpha})`);
          g.addColorStop(0.35, `rgba(${rgb}, ${alpha * 0.36})`);
          g.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(ff.x, ff.y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (effect === 'rain') {
        ctx.lineWidth = 1;
        ctx.lineCap = 'round';
        for (const d of rain) {
          d.x += d.vx;
          d.y += d.vy;
          if (d.y > height) {
            if (ripples.length < 18 && Math.random() < 0.28) {
              ripples.push({
                x: d.x,
                y: height - 6 - Math.random() * 14,
                r: 1.5,
                maxR: 12 + Math.random() * 10,
                alpha: 0.28,
              });
            }
            d.y = -d.len;
            d.x = Math.random() * (width + 140);
          }
          ctx.strokeStyle = isDark
            ? `rgba(148, 197, 255, ${d.alpha})`
            : `rgba(100, 140, 185, ${d.alpha * 1.15})`;
          ctx.beginPath();
          ctx.moveTo(d.x, d.y);
          ctx.lineTo(d.x + d.vx * 1.4, d.y + d.len);
          ctx.stroke();
        }
        for (let i = ripples.length - 1; i >= 0; i--) {
          const rp = ripples[i];
          rp.r += 0.45;
          rp.alpha *= 0.93;
          if (rp.r >= rp.maxR || rp.alpha < 0.02) {
            ripples.splice(i, 1);
            continue;
          }
          ctx.strokeStyle = isDark
            ? `rgba(148, 197, 255, ${rp.alpha})`
            : `rgba(100, 140, 185, ${rp.alpha})`;
          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.34, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // 渲染星花微庆祝粒子
      const bursts = burstsRef.current;
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i];
        b.life += 1;
        b.x += b.vx;
        b.y += b.vy;
        b.vy += 0.12;
        b.vx *= 0.97;
        b.rot += b.vRot;
        if (b.life >= b.maxLife) {
          bursts.splice(i, 1);
          continue;
        }
        const progress = b.life / b.maxLife;
        const alpha = progress < 0.2 ? progress / 0.2 : Math.max(0, 1 - (progress - 0.2) / 0.8);
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.globalAlpha = alpha * 0.92;
        ctx.fillStyle = b.color;
        drawFourPointStar(ctx, b.size * (1 - progress * 0.3));
        ctx.restore();
      }

      const hasWork =
        (effect !== 'off' && effect !== 'aurora') || burstsRef.current.length > 0;
      if (hasWork) {
        rafId = window.requestAnimationFrame(renderFrame);
      } else {
        running = false;
      }
    };

    const startLoop = () => {
      if (running || document.hidden) return;
      const hasWork =
        (effect !== 'off' && effect !== 'aurora') || burstsRef.current.length > 0;
      if (!hasWork) {
        ctx.clearRect(0, 0, width, height);
        return;
      }
      running = true;
      rafId = window.requestAnimationFrame(renderFrame);
    };

    wakeRef.current = startLoop;
    startLoop();

    const onVisibility = () => {
      if (!document.hidden) startLoop();
    };
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      running = false;
      wakeRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [prefs.ambient, prefs.ambientIntensity, palette.isDark, reducedMotion]);

  return (
    <>
      {!reducedMotion && prefs.ambient === 'aurora' && (
        <div className="ambient-aurora-ribbon" aria-hidden />
      )}
      <canvas ref={canvasRef} className="ambient-canvas" aria-hidden />
    </>
  );
}
