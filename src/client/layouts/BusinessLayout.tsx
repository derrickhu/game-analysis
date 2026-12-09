import { LeftOutlined, ReloadOutlined, RightOutlined, SyncOutlined } from '@ant-design/icons';
import { Button, DatePicker, Segmented, Select, Space, Tag, Tooltip, Typography, message } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, useEffect, useMemo } from 'react';
import { Outlet } from 'react-router-dom';

import { ALL_GAMES, getGameDescriptor } from '../../shared/games';
import { PLATFORM_OPTIONS, type PlatformFilter } from '../../shared/platforms';
import { GameIcon } from '../components/GameIcon';
import { AnalyticsFilterProvider, useAnalyticsFilter } from '../context/AnalyticsFilterContext';
import {
  isCustomRange,
  resolveWindow,
  type WindowValue,
} from '../timeWindow';
import { AppShell } from './AppShell';

const { RangePicker } = DatePicker;
const { Text } = Typography;

const QUICK_WINDOWS: Array<{ label: string; value: 'today' | 'yesterday' | number; kbd: string }> = [
  { label: '今天', value: 'today', kbd: '1' },
  { label: '昨天', value: 'yesterday', kbd: '2' },
  { label: '近7天', value: 60 * 24 * 7, kbd: '3' },
  { label: '近30天', value: 60 * 24 * 30, kbd: '4' },
];

/**
 * 核心大盘顶部统一控制栏：
 * - 游戏支持搜索选择 + 左右单键速切（快捷键 [ / ]）
 * - 平台与常用时间窗全部 1 键直切，零下拉摩擦（快捷键 1/2/3/4，R 刷新）
 */
function BusinessHeaderControls() {
  const {
    gameKey,
    setGameKey,
    platform,
    setPlatform,
    windowSel,
    setWindowSel,
    triggerRefresh,
    triggerIngestNow,
    loading,
    ingestingNow,
    lastRefreshedAt,
  } = useAnalyticsFilter();

  const gameDescriptor = getGameDescriptor(gameKey);
  const isIntegrated = gameDescriptor?.hasAnalyticsSdk === true;
  const resolved = resolveWindow(windowSel);

  const integratedGames = useMemo(
    () => ALL_GAMES.filter((g) => g.hasAnalyticsSdk),
    [],
  );

  const stepGame = useCallback(
    (delta: number) => {
      if (integratedGames.length < 2) return;
      const idx = integratedGames.findIndex((g) => g.gameKey === gameKey);
      const nextIdx =
        idx < 0
          ? 0
          : (idx + delta + integratedGames.length) % integratedGames.length;
      const next = integratedGames[nextIdx];
      if (next) setGameKey(next.gameKey);
    },
    [gameKey, integratedGames, setGameKey],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable ||
          target.closest('.ant-select-open') ||
          target.closest('.ant-picker-dropdown'))
      ) {
        return;
      }
      if (e.key === '[') {
        e.preventDefault();
        stepGame(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        stepGame(1);
      } else if (e.key === '1' && isIntegrated) {
        setWindowSel('today');
      } else if (e.key === '2' && isIntegrated) {
        setWindowSel('yesterday');
      } else if (e.key === '3' && isIntegrated) {
        setWindowSel(60 * 24 * 7);
      } else if (e.key === '4' && isIntegrated) {
        setWindowSel(60 * 24 * 30);
      } else if ((e.key === 'r' || e.key === 'R') && isIntegrated) {
        triggerRefresh();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isIntegrated, setWindowSel, stepGame, triggerRefresh]);

  const activeQuickWindow = !isCustomRange(windowSel)
    ? QUICK_WINDOWS.find((q) => q.value === windowSel)?.value ?? null
    : null;

  return (
    <div className="business-toolbar-row">
      <div className="business-toolbar-left">
        <div className="business-game-stepper">
          <Tooltip title="上一款游戏（快捷键 [）">
            <Button
              size="small"
              type="text"
              className="business-step-btn"
              icon={<LeftOutlined />}
              onClick={() => stepGame(-1)}
              aria-label="上一款游戏"
            />
          </Tooltip>
          <Select
            value={gameKey}
            onChange={(value) => setGameKey(value)}
            className="game-input"
            style={{ minWidth: 186 }}
            showSearch
            optionFilterProp="searchText"
            options={ALL_GAMES.map((item) => ({
              value: item.gameKey,
              searchText: `${item.displayName} ${item.gameKey}`,
              label: (
                <Space size={8}>
                  <GameIcon gameKey={item.gameKey} name={item.displayName} className="pub-game-icon" />
                  <span>{item.displayName}</span>
                  {!item.hasAnalyticsSdk && (
                    <Tag color="default" style={{ marginInlineEnd: 0 }}>
                      未接入
                    </Tag>
                  )}
                </Space>
              ),
            }))}
          />
          <Tooltip title="下一款游戏（快捷键 ]）">
            <Button
              size="small"
              type="text"
              className="business-step-btn"
              icon={<RightOutlined />}
              onClick={() => stepGame(1)}
              aria-label="下一款游戏"
            />
          </Tooltip>
        </div>

        <Segmented
          size="small"
          className="business-quick-seg"
          value={platform}
          disabled={!isIntegrated}
          onChange={(value) => setPlatform(value as PlatformFilter)}
          options={PLATFORM_OPTIONS}
        />

        <div className="business-win-pills" role="group" aria-label="快捷时间窗口">
          {QUICK_WINDOWS.map((opt) => (
            <Tooltip key={String(opt.value)} title={`快捷键 ${opt.kbd}`}>
              <button
                type="button"
                disabled={!isIntegrated}
                className={`business-win-pill${activeQuickWindow === opt.value ? ' is-active' : ''}`}
                onClick={() => setWindowSel(opt.value as WindowValue)}
              >
                {opt.label}
              </button>
            </Tooltip>
          ))}
        </div>

        <RangePicker
          size="small"
          format="MM-DD"
          allowClear={false}
          disabled={!isIntegrated}
          value={[dayjs(resolved.fromTs), dayjs(resolved.toTs)] as [Dayjs, Dayjs]}
          style={{ width: 178 }}
          onChange={(range) => {
            if (!range || !range[0] || !range[1]) return;
            const fromTs = range[0].startOf('day').valueOf();
            const toTs = range[1].endOf('day').valueOf();
            if (toTs <= fromTs) {
              message.warning('结束时间必须晚于开始时间');
              return;
            }
            setWindowSel({ kind: 'range', fromTs, toTs });
          }}
          presets={[
            {
              label: '今天',
              value: [dayjs().startOf('day'), dayjs().endOf('day')] as [Dayjs, Dayjs],
            },
            {
              label: '昨天',
              value: [
                dayjs().subtract(1, 'day').startOf('day'),
                dayjs().subtract(1, 'day').endOf('day'),
              ] as [Dayjs, Dayjs],
            },
            {
              label: '近 7 天',
              value: [
                dayjs().subtract(6, 'day').startOf('day'),
                dayjs().endOf('day'),
              ] as [Dayjs, Dayjs],
            },
            {
              label: '近 14 天',
              value: [
                dayjs().subtract(13, 'day').startOf('day'),
                dayjs().endOf('day'),
              ] as [Dayjs, Dayjs],
            },
            {
              label: '近 30 天',
              value: [
                dayjs().subtract(29, 'day').startOf('day'),
                dayjs().endOf('day'),
              ] as [Dayjs, Dayjs],
            },
          ]}
        />
      </div>
      <div className="business-toolbar-right">
        <Tooltip title="刷新当前数据（快捷键 R）">
          <Button
            size="small"
            icon={<ReloadOutlined />}
            onClick={() => triggerRefresh()}
            loading={loading}
            disabled={!isIntegrated}
          >
            刷新
          </Button>
        </Tooltip>
        <Tooltip title="手动从 CloudBase 增量拉取一次最新事件（绕过 5 分钟定时任务），完成后自动刷新">
          <Button
            size="small"
            type="primary"
            icon={<SyncOutlined />}
            onClick={() => void triggerIngestNow()}
            loading={ingestingNow}
            disabled={!isIntegrated}
          >
            拉取最新
          </Button>
        </Tooltip>
        <Text type="secondary" className="business-toolbar-ts mono">
          {lastRefreshedAt ? new Date(lastRefreshedAt).toLocaleTimeString('zh-CN') : '--:--:--'}
        </Text>
      </div>
    </div>
  );
}

/**
 * 业务分析 Layout（极简唯一大盘入口）。
 */
export function BusinessLayout() {
  return (
    <AnalyticsFilterProvider>
      <AppShell dense>
        <div className="business-toolbar business-toolbar-single">
          <BusinessHeaderControls />
        </div>
        <Outlet />
      </AppShell>
    </AnalyticsFilterProvider>
  );
}
