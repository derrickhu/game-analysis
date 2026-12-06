import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { ThemeConfig } from 'antd';

import { buildAntdTheme, getThemePalette, type ThemeId, type ThemePalette } from '../theme/themes';

export type AmbientEffect = 'off' | 'snow' | 'sakura' | 'fireflies' | 'rain' | 'aurora';
export type AmbientIntensity = 'subtle' | 'medium';
export type PetSpecies = 'frog' | 'cat';
export type PetMode = 'corner' | 'follow' | 'hidden';

export interface AppearancePrefs {
  themeId: ThemeId;
  autoDayNight: boolean;
  ambient: AmbientEffect;
  ambientIntensity: AmbientIntensity;
  petSpecies: PetSpecies;
  petMode: PetMode;
}

export interface CelebrationBurst {
  id: number;
  x?: number;
  y?: number;
}

const STORAGE_KEY = 'gameos_appearance_v1';

const DEFAULT_PREFS: AppearancePrefs = {
  themeId: 'porcelain',
  autoDayNight: false,
  ambient: 'snow',
  ambientIntensity: 'subtle',
  petSpecies: 'frog',
  petMode: 'corner',
};

const VALID_THEMES = new Set<ThemeId>(['porcelain', 'paper', 'mist', 'rose', 'midnight', 'forest']);
const VALID_AMBIENTS = new Set<AmbientEffect>(['off', 'snow', 'sakura', 'fireflies', 'rain', 'aurora']);

function loadPrefs(): AppearancePrefs {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
    return {
      themeId: parsed.themeId && VALID_THEMES.has(parsed.themeId) ? parsed.themeId : DEFAULT_PREFS.themeId,
      autoDayNight: Boolean(parsed.autoDayNight),
      ambient: parsed.ambient && VALID_AMBIENTS.has(parsed.ambient) ? parsed.ambient : DEFAULT_PREFS.ambient,
      ambientIntensity: parsed.ambientIntensity === 'medium' ? 'medium' : 'subtle',
      petSpecies: parsed.petSpecies === 'cat' ? 'cat' : 'frog',
      petMode:
        parsed.petMode === 'follow' || parsed.petMode === 'hidden' || parsed.petMode === 'corner'
          ? parsed.petMode
          : DEFAULT_PREFS.petMode,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function isNightHour(): boolean {
  const h = new Date().getHours();
  return h >= 19 || h < 7;
}

interface AppearanceContextValue {
  prefs: AppearancePrefs;
  effectiveThemeId: ThemeId;
  palette: ThemePalette;
  antdTheme: ThemeConfig;
  reducedMotion: boolean;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  updatePrefs: (patch: Partial<AppearancePrefs>) => void;
  resetPrefs: () => void;
  celebration: CelebrationBurst | null;
  triggerCelebration: (x?: number, y?: number) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function AppearanceProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<AppearancePrefs>(loadPrefs);
  const [nightTick, setNightTick] = useState<boolean>(isNightHour);
  const [reducedMotion, setReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  const [commandOpen, setCommandOpen] = useState(false);
  const [celebration, setCelebration] = useState<CelebrationBurst | null>(null);

  // 监听系统减少动态效果偏好
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  // 昼夜自动检查（每 5 分钟）
  useEffect(() => {
    if (!prefs.autoDayNight) return;
    setNightTick(isNightHour());
    const id = window.setInterval(() => setNightTick(isNightHour()), 300_000);
    return () => window.clearInterval(id);
  }, [prefs.autoDayNight]);

  // 全局 Cmd+K / Ctrl+K 快捷键
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const effectiveThemeId: ThemeId = useMemo(() => {
    if (!prefs.autoDayNight) return prefs.themeId;
    const base = getThemePalette(prefs.themeId);
    if (nightTick) {
      return base.isDark ? prefs.themeId : 'midnight';
    }
    return base.isDark ? 'porcelain' : prefs.themeId;
  }, [prefs.autoDayNight, prefs.themeId, nightTick]);

  const palette = useMemo(() => getThemePalette(effectiveThemeId), [effectiveThemeId]);
  const antdTheme = useMemo(() => buildAntdTheme(palette), [palette]);

  // 实时把 CSS 变量写入 :root 并标记 data-theme / data-color-scheme
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = palette.id;
    root.dataset.scheme = palette.isDark ? 'dark' : 'light';
    for (const [k, val] of Object.entries(palette.vars)) {
      root.style.setProperty(k, val);
    }
  }, [palette]);

  const updatePrefs = useCallback((patch: Partial<AppearancePrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage error
      }
      return next;
    });
  }, []);

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_PREFS);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(DEFAULT_PREFS));
    } catch {
      // ignore
    }
  }, []);

  const triggerCelebration = useCallback((x?: number, y?: number) => {
    setCelebration({ id: Date.now() + Math.random(), x, y });
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({
      prefs,
      effectiveThemeId,
      palette,
      antdTheme,
      reducedMotion,
      commandOpen,
      setCommandOpen,
      updatePrefs,
      resetPrefs,
      celebration,
      triggerCelebration,
    }),
    [
      prefs,
      effectiveThemeId,
      palette,
      antdTheme,
      reducedMotion,
      commandOpen,
      updatePrefs,
      resetPrefs,
      celebration,
      triggerCelebration,
    ],
  );

  return <AppearanceContext.Provider value={value}>{children}</AppearanceContext.Provider>;
}

export function useAppearance(): AppearanceContextValue {
  const ctx = useContext(AppearanceContext);
  if (!ctx) {
    throw new Error('useAppearance must be used inside AppearanceProvider');
  }
  return ctx;
}
