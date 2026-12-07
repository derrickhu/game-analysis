import { ReloadOutlined, SyncOutlined } from '@ant-design/icons';
import { Button, DatePicker, Select, Space, Tag, Tooltip, Typography, message } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { Outlet } from 'react-router-dom';

import { ALL_GAMES, getGameDescriptor } from '../../shared/games';
import { PLATFORM_OPTIONS, type PlatformFilter } from '../../shared/platforms';
import { GameIcon } from '../components/GameIcon';
import { AnalyticsFilterProvider, useAnalyticsFilter } from '../context/AnalyticsFilterContext';
import {
  WINDOW_OPTIONS,
  isCustomRange,
  resolveWindow,
  type WindowValue,
} from '../timeWindow';
import { AppShell } from './AppShell';

const { RangePicker } = DatePicker;
const { Text } = Typography;

/**
 * 核心大盘顶部统一过滤条（游戏 / 渠道平台 / 时间窗口 / 刷新 / 立即拉取）。
 * 业务分析域仅保留唯一「核心大盘」页，不再区分多子页签，全部核心发行与运营指标共用此筛选器。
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

  return (
    <div className="business-toolbar-row">
      <div className="business-toolbar-left">
        <span className="business-toolbar-badge">核心大盘</span>
        <Select
          value={gameKey}
          onChange={(value) => setGameKey(value)}
          className="game-input"
          style={{ minWidth: 210 }}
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
        <Select
          value={platform}
          onChange={(value) => setPlatform(value as PlatformFilter)}
          style={{ width: 112 }}
          options={PLATFORM_OPTIONS}
          disabled={!isIntegrated}
        />
        <Select
          value={isCustomRange(windowSel) ? undefined : windowSel}
          placeholder="自定义时间窗口"
          onChange={(v) => setWindowSel(v as WindowValue)}
          options={WINDOW_OPTIONS}
          style={{ width: 152 }}
          disabled={!isIntegrated}
          allowClear={false}
        />
        <RangePicker
          format="YYYY-MM-DD"
          allowClear={false}
          disabled={!isIntegrated}
          value={[dayjs(resolved.fromTs), dayjs(resolved.toTs)] as [Dayjs, Dayjs]}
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
        <Button
          icon={<ReloadOutlined />}
          onClick={() => triggerRefresh()}
          loading={loading}
          disabled={!isIntegrated}
        >
          刷新
        </Button>
        <Tooltip title="手动从 CloudBase 增量拉取一次最新事件到本地（绕过 5 分钟定时任务），完成后自动刷新大盘">
          <Button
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
