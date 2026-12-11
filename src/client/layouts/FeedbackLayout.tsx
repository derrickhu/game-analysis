import { Outlet } from 'react-router-dom';

import { AppShell } from './AppShell';

/**
 * 玩家舆情与版本规划 Layout：统一承载微信游戏圈、微信用户反馈及未来多渠道玩家声音与 AI 版本规划。
 */
export function FeedbackLayout() {
  return (
    <AppShell dense>
      <Outlet />
    </AppShell>
  );
}
