import cron from 'node-cron';

import { GAME_CONFIGS } from '../shared/game-config';
import { getConfig } from './config';
import { ingestCloudbaseSnapshots } from './cloudbase-ingest';
import { ANALYTICS_GAMES, getEnabledAnalyticsGames } from './config/analytics-games';
import { ingestEventsForGame } from './jobs/ingest-events';
import { cleanExpiredEvents, resolveEventRetentionDays } from './jobs/clean-expired-events';
import { ingestTencentAdsBusinessInputs } from './jobs/ingest-tencent-ads';
import { ingestTencentAdsInsights } from './jobs/ingest-tencent-ads-insights';
import { ingestDouyinPublisherBusinessInputs } from './publisher/douyin/ingest';
import { ingestWechatPublisherBusinessInputs } from './publisher/wechat/ingest';
import {
  listActivePublisherCandidateGames,
  listPublisherGamesWithDate,
  listWechatPublisherDateStatus,
} from './ltv-db';
import { toShanghaiDateKey, toShanghaiHourKey } from './time';
import { resolveCanonicalGameKey } from '../shared/games';
import { ingestHuahuaSnapshots } from './jobs/ingest-huahua-snapshot';
import { ingestHotpotSnapshots } from './jobs/ingest-hotpot-snapshot';
import { ingestPetTowerSnapshots } from './jobs/ingest-pettower-snapshot';
import { resolveSnapshotRetentionDays } from './snapshot-db';
import { recomputeCohortLtv, recomputeUserDaily } from './metrics/ltv';
import { recomputeRetentionCohorts } from './metrics/retention';
import { recomputeLevelPassRates } from './metrics/level-pass-rate';
import { recomputeAttribution } from './metrics/attribution';
import { recomputeFactTablesForGame } from './fact-tables';
import { runStudioDataQualityAudit } from './data-governance';
import { runLoggedTask } from './process-lifecycle';
import { ensureAllGameIcons } from './game-icons';
import { syncTapTapFeedbackForStudio } from './taptap-feedback';
import {
  captureHourlySpendSnapshots,
  drainAttributionPostbackQueueToUa,
  enrichUaMetricsWithAttribution,
  hasActiveUaCampaigns,
  retryFailedUaPostbacks,
  runUaAutopilotScan,
  syncActiveUaAccountBalances,
  syncAllConnectedUaAccounts,
  syncOceanEngineLiveMetrics,
  syncTencentAdgroupDailyMetrics,
  syncTencentAdsRawToUaMetrics,
  syncTencentCreativeDailyMetrics,
} from './ua-ad-center';

let started = false;

function publisherYesterday(): string {
  return toShanghaiDateKey(Date.now() - 86_400_000);
}

function currentShanghaiHour(): number {
  return Number(toShanghaiHourKey(Date.now()).slice(11, 13));
}

/**
 * 精准计算本轮仍需拉取的微信流量主游戏列表：
 * - 昨日已落盘精准汇总 (adpos) 的游戏直接跳过；
 * - 昨日当前为明细兜底 (adunit_fallback) 的游戏继续纳入，以便微信汇总出数后自动精准覆盖；
 * - 昨日尚无数据的游戏：启动/上午 8~9 点全量扫描（确保新开通流量的游戏首日被发现），
 *   其余时段仅针对“昨日埋点有曝光或近 7 天有收入”的活跃游戏补拉，避免零流量测试游拖成全司空跑。
 */
async function resolvePendingWechatPublisherGames(
  trigger: 'cron' | 'startup',
  gameKeys: string[],
): Promise<string[]> {
  const keys = [...new Set(gameKeys.filter(Boolean))];
  if (keys.length === 0) return [];
  const yday = publisherYesterday();
  const hour = currentShanghaiHour();
  const broadSweep = trigger === 'startup' || hour === 8 || hour === 9;
  try {
    const [statusMap, activeCandidates] = await Promise.all([
      listWechatPublisherDateStatus(yday, keys),
      listActivePublisherCandidateGames('wechat', yday, 7),
    ]);
    return keys.filter((key) => {
      const status = statusMap.get(key);
      if (status === 'adpos') return false;
      if (status === 'adunit_fallback') return true;
      return broadSweep || activeCandidates.has(key);
    });
  } catch (error) {
    console.warn('[scheduler] 检查微信昨日收入状态失败，降级为全量拉取:', error);
    return keys;
  }
}

/** 精准计算本轮仍需拉取的抖音流量主游戏列表，避免零流量游戏每小时空跑撞限流。 */
async function resolvePendingDouyinPublisherGames(
  trigger: 'cron' | 'startup',
  gameKeys: string[],
): Promise<string[]> {
  const keys = [...new Set(gameKeys.filter(Boolean))];
  if (keys.length === 0) return [];
  const yday = publisherYesterday();
  const hour = currentShanghaiHour();
  const broadSweep = trigger === 'startup' || hour === 8 || hour === 9;
  try {
    const [present, activeCandidates] = await Promise.all([
      listPublisherGamesWithDate('douyin', yday, keys),
      listActivePublisherCandidateGames('douyin', yday, 7),
    ]);
    return keys.filter((key) => {
      if (present.has(key)) return false;
      return broadSweep || activeCandidates.has(key);
    });
  } catch (error) {
    console.warn('[scheduler] 检查抖音昨日收入状态失败，降级为全量拉取:', error);
    return keys;
  }
}

export function startScheduler(): void {
  const config = getConfig();
  if (!config.schedulerEnabled || started) return;
  started = true;

  // 1) 存档快照差分（已下线）：GAME_CONFIGS 当前为空，循环不会注册 cron
  //    任何游戏接入 SDK 后都不应该再回到这条链路；保留循环只是为了让 hot-fix 时还能临时塞回去
  for (const game of GAME_CONFIGS) {
    cron.schedule(game.ingestCron, async () => {
      try {
        console.log(`[scheduler] 开始拉取 ${game.displayName} 存档 (${game.gameKey})`);
        const result = await ingestCloudbaseSnapshots({
          env: game.cloudEnv,
          gameKey: game.gameKey,
          collectionName: game.collectionName,
          pageSize: 100,
        });
        console.log(
          `[scheduler] 完成存档拉取 ${game.gameKey}: imported=${result.imported}, changed=${result.changed}`,
        );
      } catch (error) {
        console.error(`[scheduler] 存档拉取失败 ${game.gameKey}:`, error);
      }
    });
  }

  // 2) 事件流增量拉取：每 5 分钟整点，只对「已接入 SDK 在产数据」的游戏串行拉一遍
  //    未接入的游戏在 ANALYTICS_GAMES 里 enabled=false，这里直接跳过避免空跑浪费 CloudBase 配额
  //    与聚合 bucket 同样是 5 分钟粒度，dashboard 端到端延迟 ~5 分钟，对广告业务完全够用，
  //    比之前 30s 一次节省 ~10 倍 CloudBase 调用次数
  const eventsCron = process.env.ANALYTICS_EVENTS_CRON || '*/5 * * * *';
  cron.schedule(eventsCron, () => {
    runLoggedTask('scheduler/events', async () => {
      for (const game of getEnabledAnalyticsGames()) {
        try {
          const summary = await ingestEventsForGame(game);
          if (summary.fetched > 0) {
            console.log(
              `[scheduler] events ${game.gameKey}: fetched=${summary.fetched}, inserted=${summary.inserted}, ` +
                `cursor=${summary.cursorBefore} -> ${summary.cursorAfter}, adMinuteRows=${summary.newAdMinuteRows}`,
            );
          }
        } catch (error) {
          console.error(`[scheduler] events 拉取失败 ${game.gameKey}:`, error);
        }
      }
    });
  });

  // 3) 兜底清理过期事件和玩家快照：每天凌晨 3 点（可通过 ANALYTICS_CLEAN_CRON 覆盖）
  //    与 LTV 默认 cron（7,22,37,52 分）错开，降低同进程 node-cron 漏触发风险。
  // 原始事件、玩家快照默认 7 天。留存 / LTV / 日活等统计表不删。
  // 通过 ANALYTICS_RETENTION_DAYS_LOCAL / ANALYTICS_RETENTION_DAYS_CLOUD 单独覆盖
  // 兼容老变量 ANALYTICS_RETENTION_DAYS：未设新变量时，老变量同时作用于本地和云端
  const cleanCron = process.env.ANALYTICS_CLEAN_CRON || '0 3 * * *';
  const retention = resolveEventRetentionDays();
  const retentionDaysLocal = retention.local;
  const retentionDaysCloud = retention.cloud;
  const runCleanup = async (trigger: 'cron' | 'startup') => {
    try {
      const summary = await cleanExpiredEvents({
        retentionDaysLocal,
        retentionDaysCloud,
        triggerSource: 'cron',
      });
      console.log(
        `[scheduler] events 清理(${trigger}): local_retention=${summary.retentionDaysLocal}d cloud_retention=${summary.retentionDaysCloud}d ` +
          `local_deleted=${summary.localDeleted} snapshots_pruned=${summary.snapshotsPruned} cloud_deleted=${summary.cloudDeleted} ` +
          `errors=${summary.cloudErrors.length} duration=${summary.durationMs}ms`,
      );
      if (summary.cloudErrors.length > 0) {
        for (const err of summary.cloudErrors) console.warn(`[scheduler] events 清理警告: ${err}`);
      }
    } catch (error) {
      console.error(`[scheduler] events 清理失败 (${trigger}):`, error);
    }
  };
  cron.schedule(cleanCron, () => {
    void runCleanup('cron');
  });
  // 部署后不用等到凌晨。晚于启动时的留存回算和通关率发布，避免边删边算。
  setTimeout(() => {
    void runCleanup('startup');
  }, 180_000);

  // 4) 玩家档案快照（player snapshot）：每天上海时区凌晨 4 点全量拉一次
  //    与事件流互补：事件流看"做了什么"，快照看"现在是什么状态"
  //    cron 用 'America/Los_Angeles' 调时区会更稳，这里默认服务器/容器时区已是 UTC+8（华东）
  //    通过 PLAYER_SNAPSHOT_CRON 环境变量可覆盖（如 '0 4 * * *'）
  const playerSnapshotCron = process.env.PLAYER_SNAPSHOT_CRON || '0 4 * * *';
  const snapshotRetentionDays = resolveSnapshotRetentionDays();
  const runPlayerSnapshotIngest = async (gameKey: 'huahua' | 'hotpot' | 'petTower') => {
    try {
      console.log(`[scheduler] 开始拉取 ${gameKey} 玩家档案快照`);
      const result = gameKey === 'hotpot'
        ? await ingestHotpotSnapshots({ triggerSource: 'cron', retentionDays: snapshotRetentionDays })
        : gameKey === 'petTower'
          ? await ingestPetTowerSnapshots({ triggerSource: 'cron', retentionDays: snapshotRetentionDays })
          : await ingestHuahuaSnapshots({ triggerSource: 'cron', retentionDays: snapshotRetentionDays });
      if (result.ok) {
        console.log(
          `[scheduler] 玩家快照 ${gameKey}: date=${result.snapshot_date} fetched=${result.fetched} ` +
            `inserted=${result.inserted} pruned=${result.pruned_old_rows} duration=${result.duration_ms}ms`,
        );
      } else {
        console.error(`[scheduler] 玩家快照 ${gameKey} 拉取失败: ${result.error}`);
      }
    } catch (error) {
      console.error(`[scheduler] 玩家快照 ${gameKey} 拉取异常:`, error);
    }
  };

  cron.schedule(playerSnapshotCron, async () => {
    await runPlayerSnapshotIngest('huahua');
    await runPlayerSnapshotIngest('hotpot');
    await runPlayerSnapshotIngest('petTower');
  });

  // 5) 通用 LTV / user_daily 回算：默认每 15 分钟一次，但刻意错开整点/刻钟
  //    （7,22,37,52），避免与 03:00 事件清理、04:00 玩家快照等同进程运维任务撞车。
  //    Node 单线程：LTV 重算若与 cleanup 同时落在 03:00，会占满 event loop，node-cron 会漏触发清理。
  //    通过 LTV_RECOMPUTE_CRON 覆盖；服务启动后 5s 仍立即跑一次保证刚部署也有最新底座。
  //    不传日期时只重写最近 7 天（见 ltv.ts SCHEDULED_RECOMPUTE_DAYS）。原始事件里更早的
  //    迟到记录不得扩大删除窗口，已经入库的历史日活留着。
  const ltvCron = process.env.LTV_RECOMPUTE_CRON || '7,22,37,52 * * * *';
  const runLtvRecompute = async (trigger: 'cron' | 'startup') => {
    for (const game of getEnabledAnalyticsGames()) {
      try {
        const userDaily = await recomputeUserDaily(game.gameKey);
        const cohort = await recomputeCohortLtv(game.gameKey);
        // 留存回算不传 userDaily 的 7 天截断窗，默认回溯最近 45 天队列，确保 D7 / D14 / D30 每日自动成熟
        const retention = await recomputeRetentionCohorts(game.gameKey);
        const attribution = await recomputeAttribution(game.gameKey, {
          fromDate: userDaily.from_date,
          toDate: userDaily.to_date,
        });
        const facts = await recomputeFactTablesForGame(game.gameKey, {
          fromDate: userDaily.from_date,
          toDate: userDaily.to_date,
        });
        if (userDaily.rows > 0 || cohort.rows > 0 || retention.rows > 0 || attribution.user_daily_rows > 0) {
          console.log(
            `[scheduler] ltv(${trigger}) ${game.gameKey}: user_daily=${userDaily.rows}, ` +
              `cohort=${cohort.rows}, retention=${retention.rows}, ` +
              `attribution_daily=${attribution.user_daily_rows}, postback=${attribution.postback_rows}, ` +
              `facts(tut=${facts.tutorial_rows},lvl=${facts.level_rows},ad=${facts.ad_rows},tech=${facts.tech_rows}), ` +
              `range=${userDaily.from_date}~${userDaily.to_date}`,
          );
        }
      } catch (error) {
        console.error(`[scheduler] ltv 回算失败 ${game.gameKey}:`, error);
      }
    }
  };
  cron.schedule(ltvCron, () => {
    runLoggedTask('scheduler/ltv', () => runLtvRecompute('cron'));
  });
  // 进程启动后异步触发一次，避免 dashboard 第一次打开时看到的还是上次部署前的数据
  setTimeout(() => {
    runLoggedTask('scheduler/ltv-startup', () => runLtvRecompute('startup'));
  }, 5_000);

  // 6) 闯关模式近 30 天通关率：每天凌晨 4:20 计算完整的最近 30 天，并发布给游戏端读取。
  const levelPassRateCron = process.env.LEVEL_PASS_RATE_CRON || '20 4 * * *';
  const runLevelPassRateRecompute = async (trigger: 'cron' | 'startup') => {
    try {
      const result = await recomputeLevelPassRates({ gameKey: 'hotpot', windowDays: 30, publish: true });
      console.log(
        `[scheduler] level_pass_rate(${trigger}) ${result.game_key}: rows=${result.rows}, ` +
          `range=${result.window_start_date}~${result.window_end_date}, published=${result.published}`,
      );
    } catch (error) {
      console.error(`[scheduler] level_pass_rate 回算失败 (${trigger}):`, error);
    }
  };
  cron.schedule(levelPassRateCron, () => {
    void runLevelPassRateRecompute('cron');
  });
  setTimeout(() => {
    void runLevelPassRateRecompute('startup');
  }, 8_000);

  // 7) 腾讯广告买量日报：每天 9:10 拉昨天及最近 7 天，自动补录投放花费/点击/曝光。
  // 腾讯日报通常 8 点后完整，保留 1 小时缓冲；回拉 7 天用于修正平台延迟归因。
  const tencentAdsCron = process.env.TENCENT_ADS_INGEST_CRON || '10 9 * * *';
  const runTencentAdsIngest = async (trigger: 'cron' | 'startup') => {
    try {
      const result = await ingestTencentAdsBusinessInputs();
      const summary = result.games
        .map((game) =>
          game.error
            ? `${game.game_key}:${game.account_id}:error=${game.error}`
            : `${game.game_key}:${game.account_id}:fetched=${game.fetched_rows},saved=${game.saved_rows}`,
        )
        .join('; ');
      console.log(
        `[scheduler] tencent_ads(${trigger}) range=${result.from_date}~${result.to_date} ok=${result.ok} ${summary}`,
      );
    } catch (error) {
      console.error(`[scheduler] 腾讯广告自动补录失败 (${trigger}):`, error);
    }
  };
  cron.schedule(tencentAdsCron, () => {
    void runTencentAdsIngest('cron');
  });
  setTimeout(() => {
    void runTencentAdsIngest('startup');
  }, 12_000);

  // 8) 腾讯广告投放洞察：每天 9:40 拉定向标签和创意素材，错峰于基础日报。默认只回拉最近 7 天；历史 30/90 天用手动 backfill。
  const tencentAdsInsightsCron = process.env.TENCENT_ADS_INSIGHTS_INGEST_CRON || '40 9 * * *';
  const runTencentAdsInsightsIngest = async (trigger: 'cron' | 'startup') => {
    try {
      const result = await ingestTencentAdsInsights();
      const summary = result.games
        .map((game) =>
          game.errors.length > 0
            ? `${game.game_key}:${game.account_id}:errors=${game.errors.length}`
            : `${game.game_key}:${game.account_id}:targeting=${game.targeting_rows},creative=${game.creative_rows},audience=${game.audience_rows}`,
        )
        .join('; ');
      console.log(
        `[scheduler] tencent_ads_insights(${trigger}) range=${result.from_date}~${result.to_date} ok=${result.ok} ${summary}`,
      );
    } catch (error) {
      console.error(`[scheduler] 腾讯广告洞察拉取失败 (${trigger}):`, error);
    }
  };
  cron.schedule(tencentAdsInsightsCron, () => {
    void runTencentAdsInsightsIngest('cron');
  });
  setTimeout(() => {
    void runTencentAdsInsightsIngest('startup');
  }, 18_000);

  // 9) 微信流量主日报：上海时间 8:00–23:00 每小时 + 00:05/02:05 深夜补拉一次，截止昨天。
  // 精准按缺数/待校准游戏补拉（双源融合：adpos 优先 + adunit 明细按日兜底），已精准拉齐的游戏直接跳过。
  const wechatPublisherCron = process.env.WECHAT_PUBLISHER_INGEST_CRON || '5 0,2,8-23 * * *';
  const runWechatPublisherIngest = async (trigger: 'cron' | 'startup') => {
    try {
      const mappings = getConfig().wechatPublisher.gameMappings;
      if (mappings.length === 0) return;
      const allKeys = mappings.map((mapping) => resolveCanonicalGameKey(mapping.gameKey));
      const pendingKeys = await resolvePendingWechatPublisherGames(trigger, allKeys);
      if (pendingKeys.length === 0) {
        console.log(`[scheduler] wechat_publisher(${trigger}) 昨日活跃游戏收入已全部精准拉齐，跳过`);
        return;
      }
      const result = await ingestWechatPublisherBusinessInputs({
        triggerSource: trigger,
        gameKeys: pendingKeys,
      });
      const summary = result.games
        .map((game) =>
          game.error
            ? `${game.game_key}:${game.app_id}:error=${game.error}`
            : `${game.game_key}:${game.app_id}:fetched=${game.fetched_rows}${game.fallback_days > 0 ? `,fb=${game.fallback_days}d` : ''},raw=${game.saved_raw_rows},business=${game.saved_business_rows}`,
        )
        .join('; ');
      console.log(
        `[scheduler] wechat_publisher(${trigger}) targets=${pendingKeys.length}/${allKeys.length} range=${result.from_date}~${result.to_date} ok=${result.ok} ${summary}`,
      );
    } catch (error) {
      console.error(`[scheduler] 微信流量主自动补录失败 (${trigger}):`, error);
    }
  };
  cron.schedule(wechatPublisherCron, () => {
    void runWechatPublisherIngest('cron');
  }, { timezone: 'Asia/Shanghai' });
  setTimeout(() => {
    void runWechatPublisherIngest('startup');
  }, 15_000);

  // 10) 抖音流量主日报：与微信错开 15 分钟，8:00–23:00 每小时 + 00:20 一次，仅针对缺数活跃游戏补拉。
  const douyinPublisherCron = process.env.DOUYIN_PUBLISHER_INGEST_CRON || '20 0,8-23 * * *';
  const runDouyinPublisherIngest = async (trigger: 'cron' | 'startup') => {
    try {
      const mappings = getConfig().douyinPublisher.gameMappings;
      if (mappings.length === 0) return;
      const allKeys = mappings.map((mapping) => mapping.gameKey);
      const pendingKeys = await resolvePendingDouyinPublisherGames(trigger, allKeys);
      if (pendingKeys.length === 0) {
        console.log(`[scheduler] douyin_publisher(${trigger}) 昨日活跃游戏收入已拉齐，跳过`);
        return;
      }
      const result = await ingestDouyinPublisherBusinessInputs({
        triggerSource: trigger,
        gameKeys: pendingKeys,
      });
      const summary = result.games
        .map((game) =>
          game.error
            ? `${game.game_key}:${game.app_id}:error=${game.error}`
            : `${game.game_key}:${game.app_id}:fetched=${game.fetched_rows},raw=${game.saved_raw_rows},business=${game.saved_business_rows}`,
        )
        .join('; ');
      console.log(
        `[scheduler] douyin_publisher(${trigger}) targets=${pendingKeys.length}/${allKeys.length} range=${result.from_date}~${result.to_date} ok=${result.ok} ${summary}`,
      );
    } catch (error) {
      console.error(`[scheduler] 抖音流量主自动补录失败 (${trigger}):`, error);
    }
  };
  cron.schedule(douyinPublisherCron, () => {
    void runDouyinPublisherIngest('cron');
  }, { timezone: 'Asia/Shanghai' });
  setTimeout(() => {
    void runDouyinPublisherIngest('startup');
  }, 20_000);

  // 11) 每日巡检补齐新接入小游戏图标（每天 09:05 检查，缺失时自动从微信公众平台 / 本地工程拉取）
  cron.schedule('5 9 * * *', () => {
    runLoggedTask('scheduler/game-icons', async () => {
      const report = await ensureAllGameIcons({ autoPull: true });
      if (report.pulled > 0 || report.missing.length > 0) {
        console.log(
          `[scheduler] game_icons ready=${report.ready}/${report.total} pulled=${report.pulled} missing=[${report.missing.join(',')}]`,
        );
      }
    });
  }, { timezone: 'Asia/Shanghai' });

  // 12) 数据质量与外部 Token 过期自动巡检（每小时 32 分跑一次，启动后 25s 首跑）
  const dqCron = process.env.DATA_QUALITY_AUDIT_CRON || '32 * * * *';
  const runDqAudit = async (trigger: 'cron' | 'startup') => {
    try {
      const summary = await runStudioDataQualityAudit();
      console.log(
        `[scheduler] data_quality(${trigger}): open=${summary.open_anomalies} ` +
          `(P0=${summary.p0_count}, P1=${summary.p1_count}, P2=${summary.p2_count}), ` +
          `expired_tokens=${summary.expired_tokens.length}`,
      );
    } catch (error) {
      console.error(`[scheduler] data_quality 巡检失败 (${trigger}):`, error);
    }
  };
  cron.schedule(dqCron, () => {
    runLoggedTask('scheduler/data-quality', () => runDqAudit('cron'));
  }, { timezone: 'Asia/Shanghai' });
  setTimeout(() => {
    runLoggedTask('scheduler/data-quality-startup', () => runDqAudit('startup'));
  }, 25_000);

  // 13) TapTap 公网玩家评价自动发现与定时采集（每 2 小时第 18 分运行，启动后 40s 首跑）
  const taptapFeedbackCron = process.env.TAPTAP_FEEDBACK_CRON || '18 */2 * * *';
  const runTapTapFeedbackSync = async (trigger: 'cron' | 'startup') => {
    try {
      const res = await syncTapTapFeedbackForStudio('all');
      console.log(
        `[scheduler] taptap_feedback(${trigger}): games=${res.games_scanned}, fetched=${res.total_fetched}, inserted=${res.total_inserted}`,
      );
    } catch (error) {
      console.error(`[scheduler] taptap_feedback 采集失败 (${trigger}):`, error);
    }
  };
  cron.schedule(taptapFeedbackCron, () => {
    runLoggedTask('scheduler/taptap-feedback', () => runTapTapFeedbackSync('cron'));
  }, { timezone: 'Asia/Shanghai' });
  setTimeout(() => {
    runLoggedTask('scheduler/taptap-feedback-startup', () => runTapTapFeedbackSync('startup'));
  }, 40_000);

  // 14) AI 投放中心每日 09:25 闭环同步（紧随 09:10 腾讯日报拉数：同步腾讯+巨量消耗 → 真实归因次留/收入回填 → 小时快照 → 48h 盯盘哨兵）
  const uaDailyCron = process.env.UA_AUTOPILOT_DAILY_CRON || '25 9 * * *';
  cron.schedule(uaDailyCron, () => {
    runLoggedTask('scheduler/ua-daily-sync', async () => {
      await syncTencentAdgroupDailyMetrics(14).catch(() => ({ accounts_scanned: 0, rows_saved: 0 }));
      const [tencentSync, oceanSync] = await Promise.all([
        syncTencentAdsRawToUaMetrics(14),
        syncOceanEngineLiveMetrics(14),
        syncTencentCreativeDailyMetrics(14).catch(() => ({ accounts_scanned: 0, rows_upserted: 0 })),
      ]);
      const attrEnrich = await enrichUaMetricsWithAttribution(14);
      await captureHourlySpendSnapshots().catch(() => undefined);
      const scan = await runUaAutopilotScan();
      console.log(
        `[scheduler] ua_daily_sync: tencent_rows=${tencentSync.synced_rows}, ocean_rows=${oceanSync.synced_rows}, ` +
          `attr_enriched=${attrEnrich.updated_rows}, autopilot(scanned=${scan.scanned_campaigns}, created=${scan.created_decisions})`,
      );
    });
  }, { timezone: 'Asia/Shanghai' });

  // 15) AI 投放中心 3 分钟级跑飞消耗与 IAA 异常秒杀哨兵（仅在存在在投 active 计划时触发，无在投计划 0 外部请求；防重入锁）
  // 同步活跃账户实时现金余额（零报表延迟）+ 当日消耗报表 + 快照 + P0 硬熔断（日预算80%缓冲/CPM>¥100/CTR>25%/CPA超成本/低ROI急刹）
  const uaFastBurnCron = process.env.UA_HOURLY_BURN_CRON || '*/3 * * * *';
  let uaBurnGuardRunning = false;
  cron.schedule(uaFastBurnCron, () => {
    if (uaBurnGuardRunning) return;
    uaBurnGuardRunning = true;
    runLoggedTask('scheduler/ua-fast-burn-guard', async () => {
      try {
        const active = await hasActiveUaCampaigns();
        if (!active) return;
        const today = toShanghaiDateKey(Date.now());
        await syncActiveUaAccountBalances().catch(() => ({ synced: 0 }));
        await ingestTencentAdsBusinessInputs({ fromDate: today, toDate: today }).catch(() => undefined);
        await syncTencentAdgroupDailyMetrics(2).catch(() => ({ accounts_scanned: 0, rows_saved: 0 }));
        await Promise.all([
          syncTencentAdsRawToUaMetrics(2),
          syncOceanEngineLiveMetrics(2),
          syncTencentCreativeDailyMetrics(2).catch(() => ({ accounts_scanned: 0, rows_upserted: 0 })),
        ]);
        await captureHourlySpendSnapshots().catch(() => undefined);
        const scan = await runUaAutopilotScan();
        if (scan.created_decisions > 0) {
          console.log(
            `[scheduler] ua_fast_burn_guard: scanned=${scan.scanned_campaigns}, alerts_created=${scan.created_decisions}`,
          );
        }
      } finally {
        uaBurnGuardRunning = false;
      }
    });
  }, { timezone: 'Asia/Shanghai' });

  // 16) AI 投放中心 oCPX 转化队列消费 + 失败指数退避重试（每 30 分钟：12/42 分错峰运行）
  const uaPostbackCron = process.env.UA_POSTBACK_DRAIN_CRON || '12,42 * * * *';
  cron.schedule(uaPostbackCron, () => {
    runLoggedTask('scheduler/ua-postback-drain', async () => {
      const drained = await drainAttributionPostbackQueueToUa(50);
      const retried = await retryFailedUaPostbacks(30);
      if (drained.dispatched > 0 || retried.retried > 0) {
        console.log(
          `[scheduler] ua_postback_drain: scanned=${drained.scanned}, sent=${drained.sent}, dry_run=${drained.dry_run}, ` +
            `failed=${drained.failed}, retried=${retried.retried}, recovered=${retried.recovered}`,
        );
      }
    });
  }, { timezone: 'Asia/Shanghai' });

  // 17) AI 投放中心账户余额验活 + OAuth Token 自动续期（每 6 小时 50 分巡检）
  const uaAccountSyncCron = process.env.UA_ACCOUNT_SYNC_CRON || '50 */6 * * *';
  cron.schedule(uaAccountSyncCron, () => {
    runLoggedTask('scheduler/ua-account-sync', async () => {
      const res = await syncAllConnectedUaAccounts();
      if (res.total > 0) {
        console.log(
          `[scheduler] ua_account_sync: total=${res.total}, ok=${res.ok_count}, refreshed=${res.refreshed_count}, expired=${res.expired_count}`,
        );
      }
    });
  }, { timezone: 'Asia/Shanghai' });

  const enabledKeys = getEnabledAnalyticsGames().map((g) => g.gameKey);
  console.log(
    `[scheduler] started: snapshots(games=${GAME_CONFIGS.length}), ` +
      `events(enabled=${enabledKeys.length}/${ANALYTICS_GAMES.length} [${enabledKeys.join(',')}], cron=${eventsCron}), ` +
      `cleanup(cron=${cleanCron}, local=${retentionDaysLocal}d, cloud=${retentionDaysCloud}d), ` +
      `player_snapshot(cron=${playerSnapshotCron}, retention=${snapshotRetentionDays}d), ` +
      `ltv_recompute(cron=${ltvCron}), level_pass_rate(cron=${levelPassRateCron}), ` +
      `tencent_ads(cron=${tencentAdsCron}), tencent_ads_insights(cron=${tencentAdsInsightsCron}), ` +
      `wechat_publisher(cron=${wechatPublisherCron}, games=${getConfig().wechatPublisher.gameMappings.map((g) => g.gameKey).join(',') || '-'}), ` +
      `douyin_publisher(cron=${douyinPublisherCron}, games=${getConfig().douyinPublisher.gameMappings.map((g) => g.gameKey).join(',') || '-'}), ` +
      `ua_daily(cron=${uaDailyCron})`,
  );
}
