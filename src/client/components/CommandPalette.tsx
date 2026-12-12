import { SearchOutlined } from '@ant-design/icons';
import { Modal } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { ALL_GAMES } from '../../shared/games';
import { useAppearance } from '../context/AppearanceContext';
import { THEME_LIST } from '../theme/themes';
import { GameIcon } from './GameIcon';

interface CommandAction {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  keywords: string;
  gameKey?: string;
  swatch?: string;
  run: () => void;
}

/**
 * Raycast / Linear 风格全局快捷指令面板（⌘K / Ctrl+K）：
 * 秒切 5 大域、15 款游戏看板、6 套皮肤、5 种氛围特效与萌宠模式。
 */
export function CommandPalette() {
  const navigate = useNavigate();
  const { commandOpen, setCommandOpen, updatePrefs } = useAppearance();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (commandOpen) {
      setQuery('');
      setCursor(0);
      window.setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [commandOpen]);

  const actions = useMemo<CommandAction[]>(() => {
    const close = () => setCommandOpen(false);
    const navActions: CommandAction[] = [
      { id: 'nav-home', group: '核心模块', title: '总览工作台', subtitle: '全盘 15 游实时日活与趋势', keywords: '总览 home overview', run: () => { navigate('/'); close(); } },
      { id: 'nav-pub', group: '核心模块', title: '发行中心', subtitle: '七大渠道归因、创意基因与口令码染色', keywords: '发行 publishing roas attribution', run: () => { navigate('/publishing'); close(); } },
      { id: 'nav-biz', group: '核心模块', title: '业务分析 · 核心大盘', subtitle: '发行与运营核心指标（规模·留存·变现·回本）', keywords: '业务 大盘 business dashboard kpi roas ltv', run: () => { navigate('/business/dashboard'); close(); } },
      { id: 'nav-fb', group: '核心模块', title: '玩家舆情 · 版本规划', subtitle: '微信游戏圈帖子/评论、用户异常反馈与 AI 版本规划', keywords: '玩家 反馈 舆情 游戏圈 评论 吐槽 规划 feedback community circle', run: () => { navigate('/feedback'); close(); } },
      { id: 'nav-mgr', group: '核心模块', title: '游戏管理', subtitle: '版本流水线、GM 与 15 游体验成员', keywords: '管理 版本 gm tester manage', run: () => { navigate('/manage'); close(); } },
      { id: 'nav-company', group: '核心模块', title: '公司管理 · 企业主体与资质', subtitle: '营业执照、对公账户、开票信息、私密证件库与认证软著台账', keywords: '公司 主体 营业执照 对公 开票 资质 认证 软著 company entity license', run: () => { navigate('/company'); close(); } },
      { id: 'nav-ops', group: '核心模块', title: '系统运维', subtitle: '数据质量雷达与采集调度', keywords: '运维 ops health', run: () => { navigate('/ops'); close(); } },
    ];

    const gameActions: CommandAction[] = ALL_GAMES.map((g) => ({
      id: `game-${g.gameKey}`,
      group: '直达游戏看板',
      title: g.displayName,
      subtitle: g.gameKey,
      keywords: `${g.displayName} ${g.gameKey}`,
      gameKey: g.gameKey,
      run: () => {
        navigate(`/business/dashboard?game=${encodeURIComponent(g.gameKey)}`);
        close();
      },
    }));

    const themeActions: CommandAction[] = THEME_LIST.map((t) => ({
      id: `theme-${t.id}`,
      group: '切换皮肤主题',
      title: `皮肤 · ${t.name}`,
      subtitle: t.subtitle,
      keywords: `皮肤 主题 theme ${t.name} ${t.id} ${t.subtitle} ${t.isDark ? '暗黑 深色 dark' : '浅色 白色 light'}`,
      swatch: t.swatches[2],
      run: () => {
        updatePrefs({ themeId: t.id, autoDayNight: false });
        close();
      },
    }));

    const moodActions: CommandAction[] = [
      { id: 'amb-snow', group: '氛围与灵宠', title: '氛围 · 柔光初雪 ❄', subtitle: '三层景深微光雪花轻缓飘落', keywords: '雪 下雪 snow 氛围', run: () => { updatePrefs({ ambient: 'snow' }); close(); } },
      { id: 'amb-fireflies', group: '氛围与灵宠', title: '氛围 · 星尘微光 ✦', subtitle: 'AI 原生神经微光粒子连线', keywords: '星尘 萤火 fireflies ai 星光 氛围', run: () => { updatePrefs({ ambient: 'fireflies' }); close(); } },
      { id: 'amb-sakura', group: '氛围与灵宠', title: '氛围 · 春风樱瓣 ✿', subtitle: '柔粉花瓣缓速飘落', keywords: '樱花 sakura 花瓣 氛围', run: () => { updatePrefs({ ambient: 'sakura' }); close(); } },
      { id: 'amb-rain', group: '氛围与灵宠', title: '氛围 · 静谧细雨 ☂', subtitle: '专注雨丝与水波涟漪', keywords: '雨 下雨 rain 氛围', run: () => { updatePrefs({ ambient: 'rain' }); close(); } },
      { id: 'amb-aurora', group: '氛围与灵宠', title: '氛围 · 顶栏极光丝带 ◌', subtitle: '极简流光丝带，零粒子', keywords: '极光 aurora 氛围', run: () => { updatePrefs({ ambient: 'aurora' }); close(); } },
      { id: 'amb-off', group: '氛围与灵宠', title: '关闭氛围特效', subtitle: '极净模式', keywords: '关闭 off 极净 无特效', run: () => { updatePrefs({ ambient: 'off' }); close(); } },
      { id: 'pet-frog', group: '氛围与灵宠', title: '灵宠 · 星蛙 AI 自主陪伴', subtitle: '自主漫步、靠近即停、点击互动', keywords: '青蛙 星蛙 frog pet 自主', run: () => { updatePrefs({ petSpecies: 'frog', petMode: 'auto' }); close(); } },
      { id: 'pet-cat', group: '氛围与灵宠', title: '灵宠 · 灵动小猫自主陪伴', subtitle: '自主漫步、靠近即停、点击互动', keywords: '猫 小猫 cat oneko pet', run: () => { updatePrefs({ petSpecies: 'cat', petMode: 'auto' }); close(); } },
      { id: 'pet-hide', group: '氛围与灵宠', title: '灵宠 · 暂时收起隐藏', subtitle: '顶栏外观浮层可随时唤醒', keywords: '隐藏 收起 hide pet', run: () => { updatePrefs({ petMode: 'hidden' }); close(); } },
    ];

    return [...navActions, ...gameActions, ...themeActions, ...moodActions];
  }, [navigate, setCommandOpen, updatePrefs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.slice(0, 14);
    return actions
      .filter((a) => `${a.title} ${a.subtitle || ''} ${a.keywords}`.toLowerCase().includes(q))
      .slice(0, 14);
  }, [actions, query]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => (filtered.length ? (c + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => (filtered.length ? (c - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter' && filtered[cursor]) {
      e.preventDefault();
      filtered[cursor].run();
    }
  };

  return (
    <Modal
      open={commandOpen}
      onCancel={() => setCommandOpen(false)}
      footer={null}
      closable={false}
      width={540}
      className="cmdk-modal"
      styles={{ body: { padding: 0 } }}
    >
      <div className="cmdk-box" onKeyDown={handleKeyDown}>
        <div className="cmdk-input-row">
          <SearchOutlined className="cmdk-search-icon" />
          <input
            ref={inputRef}
            className="cmdk-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索 15 款游戏、模块、皮肤主题、初雪/樱花或萌宠…"
          />
          <kbd className="cmdk-kbd">ESC</kbd>
        </div>

        <div className="cmdk-list">
          {filtered.length === 0 ? (
            <div className="cmdk-empty">未找到匹配指令</div>
          ) : (
            filtered.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`cmdk-item${idx === cursor ? ' is-selected' : ''}`}
                onMouseEnter={() => setCursor(idx)}
                onClick={item.run}
              >
                <span className="cmdk-item-left">
                  {item.gameKey ? (
                    <GameIcon gameKey={item.gameKey} name={item.title} className="pub-game-icon" />
                  ) : item.swatch ? (
                    <span className="cmdk-swatch" style={{ background: item.swatch }} aria-hidden />
                  ) : (
                    <span className="cmdk-group-dot" aria-hidden />
                  )}
                  <span className="cmdk-item-title">{item.title}</span>
                  {item.subtitle && <span className="cmdk-item-sub">{item.subtitle}</span>}
                </span>
                <span className="cmdk-item-group">{item.group}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
