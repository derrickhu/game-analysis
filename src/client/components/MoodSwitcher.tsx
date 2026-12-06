import { CheckOutlined } from '@ant-design/icons';
import { Popover, Segmented, Switch } from 'antd';

import {
  useAppearance,
  type AmbientEffect,
  type AmbientIntensity,
  type PetMode,
  type PetSpecies,
} from '../context/AppearanceContext';
import { THEME_LIST, type ThemeId } from '../theme/themes';

const AMBIENT_ITEMS: Array<{ key: AmbientEffect; label: string; icon: string }> = [
  { key: 'off', label: '极净', icon: '○' },
  { key: 'snow', label: '初雪', icon: '❄' },
  { key: 'fireflies', label: '星尘', icon: '✦' },
  { key: 'sakura', label: '樱花', icon: '✿' },
  { key: 'rain', label: '细雨', icon: '☂' },
  { key: 'aurora', label: '极光', icon: '◌' },
];

const AMBIENT_BADGE: Record<AmbientEffect, string> = {
  off: '',
  snow: '❄',
  sakura: '✿',
  fireflies: '✦',
  rain: '☂',
  aurora: '◌',
};

const CURATED_PRESETS: Array<{
  id: string;
  label: string;
  desc: string;
  gradient: string;
  themeId: ThemeId;
  ambient: AmbientEffect;
}> = [
  {
    id: 'ai-flagship',
    label: 'AI 极夜雪境',
    desc: '极夜星曜 × 柔光初雪',
    gradient: 'linear-gradient(135deg, #1e1b4b 0%, #4f46e5 52%, #10b981 100%)',
    themeId: 'obsidian',
    ambient: 'snow',
  },
  {
    id: 'claude-warm',
    label: '雅境低蓝光',
    desc: '羊皮雅境 × 星尘微光',
    gradient: 'linear-gradient(135deg, #e7dfd1 0%, #c26d4a 55%, #0f766e 100%)',
    themeId: 'ivory',
    ambient: 'fireflies',
  },
  {
    id: 'apple-pearl',
    label: '瓷白清透光',
    desc: '星云瓷白 × 极光丝带',
    gradient: 'linear-gradient(135deg, #e0e7ff 0%, #5b5ce6 55%, #10b981 100%)',
    themeId: 'alabaster',
    ambient: 'aurora',
  },
];

/**
 * 顶栏右侧「AI 外观与氛围」控制台：
 * - 3 组一键顶配组合 + 6 套画廊级 AI 皮肤 + 5 种轻盈氛围 + 自主灵宠开关。
 */
export function MoodSwitcher() {
  const { prefs, palette, updatePrefs, resetPrefs } = useAppearance();

  const content = (
    <div className="mood-popover">
      {/* 0. 一键顶配组合 */}
      <div className="mood-sec">
        <div className="mood-sec-head">
          <span className="mood-sec-title">一键顶配组合</span>
          <span className="mood-ai-tag">AI Native</span>
        </div>
        <div className="mood-preset-row">
          {CURATED_PRESETS.map((p) => {
            const active = !prefs.autoDayNight && palette.id === p.themeId && prefs.ambient === p.ambient;
            return (
              <button
                key={p.id}
                type="button"
                className={`mood-preset-card${active ? ' is-active' : ''}`}
                onClick={() => updatePrefs({ themeId: p.themeId, ambient: p.ambient, autoDayNight: false })}
              >
                <span className="mood-preset-orb" style={{ background: p.gradient }} aria-hidden />
                <span className="mood-preset-label">{p.label}</span>
                <span className="mood-preset-desc">{p.desc}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 1. 皮肤选择 */}
      <div className="mood-sec">
        <div className="mood-sec-head">
          <span className="mood-sec-title">皮肤主题</span>
          <label className="mood-auto-row">
            <span>昼夜自动</span>
            <Switch
              size="small"
              checked={prefs.autoDayNight}
              onChange={(checked) => updatePrefs({ autoDayNight: checked })}
            />
          </label>
        </div>
        <div className="mood-theme-grid">
          {THEME_LIST.map((t) => {
            const active = palette.id === t.id;
            return (
              <button
                key={t.id}
                type="button"
                className={`mood-theme-card${active ? ' is-active' : ''}`}
                onClick={() => updatePrefs({ themeId: t.id, autoDayNight: false })}
              >
                <span className="mood-swatches" aria-hidden>
                  <span style={{ background: t.swatches[0] }} />
                  <span style={{ background: t.swatches[1] }} />
                  <span style={{ background: t.swatches[2] }} />
                  <span style={{ background: t.swatches[3] }} />
                </span>
                <span className="mood-theme-meta">
                  <span className="mood-theme-name">{t.name}</span>
                  <span className="mood-theme-sub">{t.subtitle}</span>
                </span>
                {active && <CheckOutlined className="mood-theme-check" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* 2. 微氛围粒子 */}
      <div className="mood-sec">
        <div className="mood-sec-head">
          <span className="mood-sec-title">微氛围特效</span>
          {prefs.ambient !== 'off' && prefs.ambient !== 'aurora' && (
            <Segmented
              size="small"
              value={prefs.ambientIntensity}
              options={[
                { label: '轻柔', value: 'subtle' },
                { label: '适中', value: 'medium' },
              ]}
              onChange={(v) => updatePrefs({ ambientIntensity: v as AmbientIntensity })}
            />
          )}
        </div>
        <div className="mood-pill-grid">
          {AMBIENT_ITEMS.map((item) => {
            const active = prefs.ambient === item.key;
            return (
              <button
                key={item.key}
                type="button"
                className={`mood-pill-btn${active ? ' is-active' : ''}`}
                onClick={() => updatePrefs({ ambient: item.key })}
              >
                <span className="mood-pill-ico" aria-hidden>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. 自主 AI 灵宠 */}
      <div className="mood-sec">
        <div className="mood-sec-head">
          <span className="mood-sec-title">自主 AI 灵宠</span>
          <Segmented
            size="small"
            value={prefs.petSpecies}
            options={[
              { label: '星蛙', value: 'frog' },
              { label: '小猫', value: 'cat' },
            ]}
            onChange={(v) => updatePrefs({ petSpecies: v as PetSpecies, petMode: 'auto' })}
          />
        </div>
        <Segmented
          block
          size="small"
          value={prefs.petMode}
          options={[
            { label: '自主灵动陪伴', value: 'auto' },
            { label: '暂时收起', value: 'hidden' },
          ]}
          onChange={(v) => updatePrefs({ petMode: v as PetMode })}
        />
      </div>

      <div className="mood-foot">
        <span className="mood-foot-hint">自动漫步 · 光标靠近即停 · 双击唤 ⌘K</span>
        <button type="button" className="mood-reset-btn" onClick={resetPrefs}>
          恢复默认
        </button>
      </div>
    </div>
  );

  return (
    <Popover content={content} trigger="click" placement="bottomRight" arrow={false}>
      <button type="button" className="mood-trigger-btn" title="切换 AI 皮肤主题、微氛围特效与灵宠">
        <span
          className="mood-trigger-swatch"
          style={{
            background: `linear-gradient(135deg, ${palette.swatches[2]} 0%, ${palette.swatches[3]} 100%)`,
          }}
          aria-hidden
        />
        <span>{palette.name}</span>
        {AMBIENT_BADGE[prefs.ambient] && (
          <span className="mood-trigger-amb" aria-hidden>
            {AMBIENT_BADGE[prefs.ambient]}
          </span>
        )}
      </button>
    </Popover>
  );
}
