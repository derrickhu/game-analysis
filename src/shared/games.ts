/**
 * 全部游戏的统一注册表，是 dashboard 选择器、SDK 拉取、存档拉取等模块的共同数据源。
 *
 * 与已有的两个配置的关系：
 * - server/config/analytics-games.ts 的 ANALYTICS_GAMES：SDK 事件流拉取专用（按 hasAnalyticsSdk 翻开关）
 * - shared/game-config.ts 的 GAME_CONFIGS：玩家存档快照拉取（按 hasSnapshotIngest 翻开关，老链路，未来只剩兜底）
 *
 * 所有游戏 gameKey 必须先在这里登记，新增一款游戏只需要：
 *   1. 这里加一行（建议顺手填上 wechatAppId / workspaceDir / iconUrl 任一来源）
 *   2. 真正接入了 SDK 就把 hasAnalyticsSdk 翻 true（首页卡片、cron 拉取、业务选择器一起生效；同时云函数 ANALYTICS_GAME_KEYS 加该 key）
 *   3. 还需要老链路存档差分时把 hasSnapshotIngest 翻 true
 *   4. 首页图标：构建（npm run build / npm run icons:ensure）及服务启动时会自动检测并从「显式 iconUrl → 微信公众平台官方头像 → 本地子工程目录」拉取到 public/game-icons/{gameKey}.png；缺失会告警并在首次访问时自动重试补拉
 */

/**
 * 玩法分析面板枚举（/business/gameplay 页面承载）。
 *
 * 每个 ID 对应一个游戏专属的"产品优化"视图（关卡漏斗 / 任务漏斗 / 经济流转 / 消除进度...），
 * 由 src/client/gameplay/registry.ts 把 ID 映射到具体的 React 组件。
 *
 * 新接入一款游戏时：
 *   1. 这里加新 ID（如果该游戏的玩法语义不在已有枚举里）
 *   2. 在 src/client/gameplay/ 下新建对应 panel 组件
 *   3. registry.ts 里登记 ID → 组件
 *   4. ALL_GAMES[].gameplayPanels 加上该 ID
 */
export type GameplayPanelId =
  | 'level_progress'        // 关卡通关漏斗（hotpot 现役）
  | 'hotpot_fruit_slice'    // 别捞水果：果切挑战玩法分析
  | 'hotpot_daily_limited'  // 别捞水果：每日限定玩法分析
  | 'huahua_economy_flow'   // 花花经济流转健康度（花愿 / 钻石 / 体力的入账出账）
  | 'huahua_order_funnel'   // 花花订单转化漏斗（spawn → deliver / expire / ditch + 按 tier）
  | 'huahua_growth'         // 花花等级成长 + 新手引导漏斗
  | 'huahua_engagement'     // 花花参与度（任务/签到/抽奖/熟客/合成）
  | 'caizhu_gameplay'       // 彩珠五连：入口/经典模式/道具/教程
  | 'pet_tower_gameplay'    // 灵宠消消塔：时长 / 广告经济 / 通天塔层漏斗（petTower，含并入的 xiaochu）
  | 'jiancai_gameplay'      // 扫荡菜场：新手引导 / 时长 / 出门局（只服务 jiancai）
  | 'wujin_gameplay'        // 无尽纹章：新手漏斗 / 时长 / 章节无尽（只服务 wujin_wenzhang）
  | 'match_progress';       // 消除关卡进度（caizhu 待补）

/**
 * 玩家档案快照不属于"玩法分析" —— 它是每日 04:00 全量 DB 快照，
 * 与 5 分钟事件流是两条独立 ETL 链路。所以单独走 /business/player-snapshot 路由，
 * 由 PlayerSnapshotPage 直接挂载对应游戏的 panel，不再通过 GameplayPanelId 注册。
 */

export interface GameDescriptor {
  gameKey: string;
  /** 中文显示名，dashboard 选择器用 */
  displayName: string;
  /** 是否已经接入 @gp/analytics-sdk 在产事件流；false 时 dashboard 显示「请先接入 SDK」提示 */
  hasAnalyticsSdk: boolean;
  /** 是否走老的玩家存档快照拉取链路（GAME_CONFIGS）；新游戏一律 false，逐步靠打点 SDK 替代 */
  hasSnapshotIngest: boolean;
  /**
   * 玩法分析面板列表。只渲染本游戏声明的 ID，其它游戏的专属面板不会出现。
   * 空数组（或未声明）= /business/gameplay 显示「该游戏暂无玩法分析模块」引导。
   * 多个 ID 时按声明顺序在页面纵向堆叠（一般每款游戏 1~3 个面板足够）。
   * 游戏专属接口还必须按 gameKey 拒绝串调（见 /api/realtime/*-gameplay）。
   */
  gameplayPanels?: GameplayPanelId[];
  /** 通用商业化指标配置。LTV/ARPU/ARPDAU 等平台级指标只看这里，不写游戏专属逻辑。 */
  monetization?: {
    /** 是否接入广告变现；当前 LTV 的收入来源主要是 ad_show × eCPM 估算。 */
    ads: boolean;
    /** 是否接入内购；预留给 purchase_complete，当前游戏都先为 false。 */
    iap: boolean;
    /** eCPM 配置 profile；默认等于 gameKey，后续同一游戏多版本口径可在这里分流。 */
    ecpmProfile?: string;
  };
  /**
   * 历史客户端仍在上报的 game_key。入库时改写成 gameKey，首页和看板只保留这一款。
   * 例：灵宠消消塔旧微信包上报 xiaochu，xiaochu2 上报 petTower。
   */
  ingestGameKeys?: string[];
  /** 微信小游戏 AppID（用于自动匹配微信公众平台官方头像或工作区工程配置） */
  wechatAppId?: string;
  /** 抖音小游戏 AppID（tt*，用于抖音版本管理、正式码拉取与第三方服务商授权） */
  douyinAppId?: string;
  /** TapTap 商店数字 AppID（用于自动采集 TapTap 玩家评价与评分舆情，零登录） */
  taptapAppId?: number;
  /** 对应工作区子工程目录名（相对于 dk_proj 根目录，如 code_2 / game2D_duanju），用于本地构建自动提取图标 */
  workspaceDir?: string;
  /** 显式指定的远程正方形图标 URL（最高优先级兜底拉取源） */
  iconUrl?: string;
}

export const ALL_GAMES: GameDescriptor[] = [
  {
    gameKey: 'hotpot',
    displayName: '别捞水果',
    wechatAppId: 'wxe56f9e1228fd4b5b',
    workspaceDir: 'hot-pot',
    hasAnalyticsSdk: true,
    // hot-pot 已完成 SDK 标准化打点（含 level_start/clear/fail），存档差分链路下线
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress', 'hotpot_fruit_slice', 'hotpot_daily_limited'],
    monetization: { ads: true, iap: false, ecpmProfile: 'hotpot' },
  },
  {
    gameKey: 'huahua',
    displayName: '花花妙屋',
    wechatAppId: 'wx67b4d58810df8bba',
    douyinAppId: 'ttdcecaa51428b884502',
    taptapAppId: 941565,
    workspaceDir: 'game2D_huahua',
    hasAnalyticsSdk: true,
    // 2026-05-10 接入 @gp/analytics-sdk 通用层（session/login/ad/share/tutorial/app_error）。
    // 2026-05-10 补全 17 个业务专属事件（merge/order/decoration/dressup/star/quest/checkin/fountain/affinity/...），
    // 玩法分析顺序：首日 cohort → 订单 → 参与度 → 经济（优化游戏优先看引导漏斗）
    hasSnapshotIngest: false,
    gameplayPanels: [
      'huahua_growth',
      'huahua_order_funnel',
      'huahua_engagement',
      'huahua_economy_flow',
    ],
    monetization: { ads: true, iap: false, ecpmProfile: 'huahua' },
  },
  {
    gameKey: 'caizhu',
    displayName: '彩珠五连',
    wechatAppId: 'wx19255301c4f7232e',
    workspaceDir: 'caizhu-rosa',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress', 'caizhu_gameplay'],
    monetization: { ads: true, iap: false, ecpmProfile: 'caizhu' },
  },
  {
    gameKey: 'petTower',
    displayName: '灵宠消消塔',
    wechatAppId: 'wx53b03390106eff65',
    douyinAppId: 'tt64d6126bfab7cc5502',
    taptapAppId: 859665,
    workspaceDir: 'xiaochu2',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['pet_tower_gameplay', 'level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'petTower' },
    // 旧微信包（xiao_chu）仍上报 xiaochu。微信流量主用 xiaochu 的 AppID，抖音用 xiaochu2 的 AppID。
    ingestGameKeys: ['xiaochu'],
  },
  {
    gameKey: 'wujin_wenzhang',
    displayName: '无尽纹章',
    wechatAppId: 'wx66bc130bc0543621',
    douyinAppId: 'tt0dfa7b479384039202',
    workspaceDir: 'srpg-rosa',
    // 抖音包 appid tt0dfa7b479384039202。埋点 gameKey 仍用这一档，端别只看 platform=douyin。
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['wujin_gameplay', 'level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'wujin_wenzhang' },
  },
  {
    gameKey: 'cunkou',
    displayName: '村口大战外星人',
    wechatAppId: 'wx4afec790790030e8',
    douyinAppId: 'tt5b402dfdc53db6ff07',
    workspaceDir: 'code_1',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'cunkou' },
  },
  {
    gameKey: 'jiancai',
    displayName: '扫荡菜场',
    wechatAppId: 'wx41ac821080ff87f9',
    douyinAppId: 'tt6fa7191af1dbdcc202',
    workspaceDir: 'jiancai-rosa',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['jiancai_gameplay'],
    monetization: { ads: true, iap: false, ecpmProfile: 'jiancai' },
  },
  {
    gameKey: 'blackrosa',
    displayName: '墨字防线',
    wechatAppId: 'wxad27f529c95e582c',
    douyinAppId: 'tte70791ba797641fd07',
    workspaceDir: 'black-rosa',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'blackrosa' },
  },
  {
    gameKey: 'dresssort',
    displayName: '一裙又一裙',
    wechatAppId: 'wxd7e8bab5c9f43673',
    workspaceDir: 'game2D_cat',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'dresssort' },
  },
  {
    gameKey: 'songjiang',
    displayName: '营救宋江',
    wechatAppId: 'wxe1acde0de051578b',
    workspaceDir: 'code_3',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'songjiang' },
  },
  {
    gameKey: 'biehuang',
    displayName: '宋江别慌张',
    wechatAppId: 'wxde332003e4d0ef23',
    workspaceDir: 'code_2',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'biehuang' },
  },
  {
    gameKey: 'duanju',
    displayName: '翻盘女王',
    wechatAppId: 'wx0a212a8e12191122',
    workspaceDir: 'game2D_duanju',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    monetization: { ads: true, iap: false, ecpmProfile: 'duanju' },
  },
  {
    gameKey: 'mori',
    displayName: '末日囤货狂',
    wechatAppId: 'wx06d4ac75bc87dec2',
    workspaceDir: 'mori-rosa',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    monetization: { ads: true, iap: false, ecpmProfile: 'mori' },
  },
  {
    gameKey: 'mohuo',
    displayName: '刷宝大侠',
    wechatAppId: 'wx4a84339b407db603',
    workspaceDir: 'code_4',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'mohuo' },
  },
  {
    gameKey: 'naiyou',
    displayName: '奶油捏捏消',
    wechatAppId: 'wxea7d98de649f5f58',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'naiyou' },
  },
  {
    gameKey: 'sanguozc',
    displayName: '三国占城令',
    wechatAppId: 'wxd2971652f7d2f1ea',
    workspaceDir: 'code_5',
    hasAnalyticsSdk: true,
    hasSnapshotIngest: false,
    gameplayPanels: ['level_progress'],
    monetization: { ads: true, iap: false, ecpmProfile: 'sanguozc' },
  },
];

/** 旧客户端 game_key 收到登记游戏的正式 key。xiaochu → petTower。 */
export function resolveCanonicalGameKey(gameKey: string): string {
  const exact = ALL_GAMES.find((g) => g.gameKey === gameKey);
  if (exact) return exact.gameKey;
  const aliased = ALL_GAMES.find((g) => g.ingestGameKeys?.includes(gameKey));
  return aliased?.gameKey ?? gameKey;
}

export function getGameDescriptor(gameKey: string): GameDescriptor | undefined {
  const canonical = resolveCanonicalGameKey(gameKey);
  return ALL_GAMES.find((g) => g.gameKey === canonical);
}

export function getDefaultGameKey(): string {
  // 默认选第一个已接入 SDK 的游戏；如果没有，回退到第一个登记的游戏
  return (ALL_GAMES.find((g) => g.hasAnalyticsSdk) ?? ALL_GAMES[0]).gameKey;
}
