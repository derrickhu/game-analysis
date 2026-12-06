import { CheckOutlined } from '@ant-design/icons';
import { Popover, Segmented, Switch } from 'antd';

import {
  useAppearance,
  type AmbientEffect,
  type AmbientIntensity,
  type PetMode,
  type PetSpecies,
} from '../context/AppearanceContext';
import { THEME_LIST } from '../theme/themes';

const AMBIENT_ITEMS: Array<{ key: AmbientEffect; label: string; icon: string }> = [
  { key: 'off', label: '极净', icon: '○' },
  { key: 'snow', label: '初雪', icon: '❄' },
  { key: 'sakura', label: '樱花', icon: '✿' },
  { key: 'fireflies', label: '萤火', icon: '✦' },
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

/**
 * 顶栏右侧极简「外观与氛围」控制台：1 秒切换 6 套皮肤、5 种微氛围与萌宠模式。
 */
export function MoodSwitcher() {
  const { prefs, palette, updatePrefs, resetPrefs } = useAppearance();

  const content = (
    <div className="mood-popover">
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

      {/* 3. 陪伴萌宠 */}
      <div className="mood-sec">
        <div className="mood-sec-head">
          <span className="mood-sec-title">桌面陪伴萌宠</span>
          <Segmented
            size="small"
            value={prefs.petSpecies}
            options={[
              { label: '星蛙', value: 'frog' },
              { label: '小猫', value: 'cat' },
            ]}
            onChange={(v) => updatePrefs({ petSpecies: v as PetSpecies })}
          />
        </div>
        <Segmented
          block
          size="small"
          value={prefs.petMode}
          options={[
            { label: '角落陪伴', value: 'corner' },
            { label: '轻跟随光标', value: 'follow' },
            { label: '收起隐藏', value: 'hidden' },
          ]}
          onChange={(v) => updatePrefs({ petMode: v as PetMode })}
        />
      </div>

      <div className="mood-foot">
        <span className="mood-foot-hint">偏好已本地自动保存</span>
        <button type="button" className="mood-reset-btn" onClick={resetPrefs}>
          恢复默认
        </button>
      </div>
    </div>
  );

  return (
    <Popover content={content} trigger="click" placement="bottomRight" arrow={false}>
      <button type="button" className="mood-trigger-btn" title="切换皮肤主题、微氛围特效与萌宠">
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
