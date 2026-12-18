import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  classifyOceanPromotionStatus,
  classifyTencentAdgroupStatus,
  classifyTencentCreativeStatus,
  evaluateCreativeRaceVerdict,
  mapAttributionEventToUaPostback,
  shouldRetryFailedPostback,
  validateAccountTotalBudgetCap,
} from '../../shared/ua-ad-center';
import {
  assembleUaLivePulseSnapshot,
  buildTencentUserAuthorizeUrl,
  buildUaOauthAuthorizeUrl,
  decryptCredentialsPayload,
  encryptCredentialsPayload,
  isEncryptedCredentialsBlob,
  maskCredentialsForClient,
  normalizeTencentUserToken,
  pauseTencentDynamicCreative,
  pickRecommendedUaPlatform,
  pushCampaignToTencentAds,
  sanitizeTencentAdName,
} from '../ua-ad-center';

test('AES-256-GCM 凭证静态加密支持随机 IV、防篡改与历史明文向下兼容', () => {
  const secret = 'test-master-secret-2026';
  const payload = {
    client_id: '111223344',
    client_secret: 'super_secret_xyz_999',
    access_token: 'tok_live_abcdef123456',
    refresh_token: 'ref_live_987654321',
    user_action_set_id: '1200889900',
  };

  const enc1 = encryptCredentialsPayload(payload, secret);
  const enc2 = encryptCredentialsPayload(payload, secret);
  assert.ok(isEncryptedCredentialsBlob(enc1));
  assert.notEqual(enc1, enc2, '每次加密应使用独立随机 IV');
  assert.ok(!enc1.includes('super_secret_xyz_999'), '密文中不得出现明文 Secret');
  assert.ok(!enc1.includes('tok_live_abcdef123456'), '密文中不得出现明文 Token');

  const dec = decryptCredentialsPayload(enc1, secret);
  assert.deepEqual(dec, payload);

  // 篡改密文或用错误主密钥应安全返回空对象而不抛未捕获崩溃
  const tampered = `${enc1.slice(0, -4)}ffff`;
  assert.deepEqual(decryptCredentialsPayload(tampered, secret), {});
  assert.deepEqual(decryptCredentialsPayload(enc1, 'wrong-secret'), {});

  // 向下兼容旧版明文 JSON
  const legacy = decryptCredentialsPayload(JSON.stringify(payload), secret);
  assert.equal(legacy.access_token, payload.access_token);

  // 前端脱敏输出绝不暴露明文 Secret
  const masked = maskCredentialsForClient(dec);
  assert.equal(masked.client_id, '111223344');
  assert.ok(masked.access_token.includes('***'));
  assert.ok(!masked.access_token.includes('abcdef'));
});

test('validateAccountTotalBudgetCap 严格拦截多条计划叠加突破单账户日预算总硬顶', () => {
  const blocked = validateAccountTotalBudgetCap({
    accountName: '腾讯广告·营救宋江',
    accountDailyCapCny: 500,
    otherActiveBudgetsSumCny: 360,
    candidateBudgetCny: 200,
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.projectedTotalCny, 560);
    assert.ok(blocked.error.includes('超过账户安全总硬顶'));
  }

  const allowed = validateAccountTotalBudgetCap({
    accountName: '腾讯广告·营救宋江',
    accountDailyCapCny: 500,
    otherActiveBudgetsSumCny: 300,
    candidateBudgetCny: 200,
  });
  assert.equal(allowed.ok, true);
  if (allowed.ok) {
    assert.equal(allowed.projectedTotalCny, 500);
    assert.equal(allowed.remainingCapCny, 0);
  }
});

test('shouldRetryFailedPostback 遵循 5m / 20m / 60m 指数退避且最多重试 3 次', () => {
  const base = 1_700_000_000_000;
  // 第 0 次失败：4 分钟未到重试窗，5 分钟到达
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 0, lastAttemptMs: base, nowMs: base + 4 * 60_000 }), false);
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 0, lastAttemptMs: base, nowMs: base + 5 * 60_000 }), true);
  // 第 1 次失败：需等 20 分钟
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 1, lastAttemptMs: base, nowMs: base + 19 * 60_000 }), false);
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 1, lastAttemptMs: base, nowMs: base + 20 * 60_000 }), true);
  // 第 2 次失败：需等 60 分钟
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 2, lastAttemptMs: base, nowMs: base + 59 * 60_000 }), false);
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 2, lastAttemptMs: base, nowMs: base + 60 * 60_000 }), true);
  // 第 3 次失败：已达重试上限停止
  assert.equal(shouldRetryFailedPostback({ status: 'failed', retryCount: 3, lastAttemptMs: base, nowMs: base + 180 * 60_000 }), false);
  // 非 failed 状态不重试
  assert.equal(shouldRetryFailedPostback({ status: 'sent', retryCount: 0, lastAttemptMs: base, nowMs: base + 60 * 60_000 }), false);
});

test('mapAttributionEventToUaPostback 准确映射归因事件至 oCPX 标准事件', () => {
  assert.equal(mapAttributionEventToUaPostback('first_open'), 'register');
  assert.equal(mapAttributionEventToUaPostback('tutorial_complete'), 'level1_clear');
  assert.equal(mapAttributionEventToUaPostback('first_ad_show'), 'ad_view_3');
  assert.equal(mapAttributionEventToUaPostback('estimated_ltv_bucket'), 'ad_revenue');
  assert.equal(mapAttributionEventToUaPostback('first_order_deliver'), 'ad_revenue');
});

test('buildUaOauthAuthorizeUrl 正确构造腾讯广告与巨量引擎 OAuth2 授权地址', () => {
  const wx = buildUaOauthAuthorizeUrl({
    platform: 'tencent_ads',
    clientId: '111222333',
    redirectUri: 'https://www.luckygua.cn/game-analysis/api/ua/oauth/tencent_ads/callback',
    state: 'signed_state_1',
  });
  assert.equal(wx.ok, true);
  if (wx.ok) {
    assert.ok(wx.authorize_url.startsWith('https://developers.e.qq.com/oauth/authorize?'));
    assert.ok(wx.authorize_url.includes('client_id=111222333'));
    assert.ok(wx.authorize_url.includes('state=signed_state_1'));
  }

  const dy = buildUaOauthAuthorizeUrl({
    platform: 'ocean_engine',
    clientId: '1800123456',
    redirectUri: 'https://www.luckygua.cn/game-analysis/api/ua/oauth/ocean_engine/callback',
    state: 'signed_state_2',
  });
  assert.equal(dy.ok, true);
  if (dy.ok) {
    assert.ok(dy.authorize_url.startsWith('https://open.oceanengine.com/audit/oauth.html?'));
    assert.ok(dy.authorize_url.includes('app_id=1800123456'));
  }

  const bad = buildUaOauthAuthorizeUrl({
    platform: 'tencent_ads',
    clientId: '',
    redirectUri: 'https://www.luckygua.cn/callback',
    state: 's',
  });
  assert.equal(bad.ok, false);
});

test('pickRecommendedUaPlatform 优先推荐当前已打通且有可用余额的广告渠道', () => {
  const douyinLive = new Set(['petTower', 'jiancai']);

  // 场景 1：petTower 虽已上抖音，但目前仅腾讯广告 80675251 已连通且有 ¥832 余额，巨量尚待周六刷脸 -> 应推荐腾讯广告
  const r1 = pickRecommendedUaPlatform(
    'petTower',
    [
      { platform: 'tencent_ads', account_name: '腾讯广告 · 灵宠消消塔', advertiser_id: '80675251', status: 'connected', cash_balance_cny: 832, incentive_credit_cny: 0 },
      { platform: 'ocean_engine', account_name: '巨量引擎 · 幸运呱主体', advertiser_id: 'AD-1875957370022019', status: 'pending_auth', cash_balance_cny: 0, incentive_credit_cny: 0 },
    ],
    douyinLive,
  );
  assert.equal(r1.platform, 'tencent_ads');
  assert.ok(r1.accountHint?.includes('832.00'));

  // 场景 2：双端都连通且巨量已充值、腾讯余额为 0 -> 优先推荐巨量引擎
  const r2 = pickRecommendedUaPlatform(
    'petTower',
    [
      { platform: 'tencent_ads', account_name: '腾讯广告 · 灵宠消消塔', advertiser_id: '80675251', status: 'connected', cash_balance_cny: 0, incentive_credit_cny: 0 },
      { platform: 'ocean_engine', account_name: '巨量引擎 · 幸运呱主体', advertiser_id: 'AD-1875957370022019', status: 'connected', cash_balance_cny: 500, incentive_credit_cny: 0 },
    ],
    douyinLive,
  );
  assert.equal(r2.platform, 'ocean_engine');

  // 场景 3：未打通任何广告户时按抖音是否上线兜底
  const r3 = pickRecommendedUaPlatform('jiancai', [], douyinLive);
  assert.equal(r3.platform, 'ocean_engine');
  const r4 = pickRecommendedUaPlatform('biehuang', [], douyinLive);
  assert.equal(r4.platform, 'tencent_ads');
});

test('腾讯 15 天实名 user_token 授权链接构造与双层 URL 解码（防 %3D 残留）', () => {
  const built = buildTencentUserAuthorizeUrl({
    redirectUri: 'https://www.luckygua.cn/game-analysis/api/ua/oauth/tencent_ads/user-token-callback',
    state: 'signed_state_abc.123',
  });
  assert.equal(built.ok, true);
  if (built.ok) {
    assert.ok(built.authorize_url.startsWith('https://ad.qq.com/account-center/single/user-authorize?'));
    assert.ok(built.authorize_url.includes('redirect_uri=https%3A%2F%2Fwww.luckygua.cn'));
    assert.ok(built.authorize_url.includes('state=signed_state_abc.123'));
  }
  assert.equal(buildTencentUserAuthorizeUrl({ redirectUri: 'invalid', state: 'x' }).ok, false);

  // 腾讯文档明确要求：末尾含 %3D / %2B / %2F 必须 URL 解码干净
  assert.equal(normalizeTencentUserToken('Abc%2BDef%2FGhi%3D%3D'), 'Abc+Def/Ghi==');
  assert.equal(normalizeTencentUserToken('Abc%252BDef%253D'), 'Abc+Def=');
  assert.equal(normalizeTencentUserToken('plain_token_123456'), 'plain_token_123456');
});

test('evaluateCreativeRaceVerdict 单素材赛马引擎严格区分 learning / winner / loser / fatigue', () => {
  // 曝光不足绝不盲杀
  const learning = evaluateCreativeRaceVerdict({
    impressions: 240,
    clicks: 1,
    spend_cny: 12,
    conversions: 0,
    revenue_cny: 0,
  });
  assert.equal(learning.verdict, 'learning');

  // 高 CTR + 达标 CPA → 赢家基因
  const winner = evaluateCreativeRaceVerdict({
    impressions: 2500,
    clicks: 85,
    spend_cny: 60,
    conversions: 45,
    revenue_cny: 28,
    target_cpi_cny: 1.5,
    target_d1_roas: 0.35,
  });
  assert.equal(winner.verdict, 'winner');

  // 花满 ¥60 仍 0 转化 → 止损淘汰
  const loser = evaluateCreativeRaceVerdict({
    impressions: 1800,
    clicks: 10,
    spend_cny: 68,
    conversions: 0,
    revenue_cny: 0,
  });
  assert.equal(loser.verdict, 'loser');

  // CTR 较峰值衰减 >= 35% → 素材衰退建议裂变
  const fatigue = evaluateCreativeRaceVerdict({
    impressions: 4200,
    clicks: 60,
    spend_cny: 95,
    conversions: 50,
    revenue_cny: 32,
    peak_ctr: 0.036,
    recent_ctr: 0.015,
  });
  assert.equal(fatigue.verdict, 'fatigue');
});

test('腾讯实盘写总闸双锁守卫：未开启 UA_ENABLE_REMOTE_API_WRITE 时强拦截一键立即开跑且单创意止损保持安全观察态', async () => {
  const prevWrite = process.env.UA_ENABLE_REMOTE_API_WRITE;
  const prevPin = process.env.UA_APPROVAL_PIN;
  try {
    delete process.env.UA_ENABLE_REMOTE_API_WRITE;
    delete process.env.UA_APPROVAL_PIN;

    await assert.rejects(
      () =>
        pushCampaignToTencentAds({
          campaignId: 1,
          confirmed: true,
          launchActive: true,
        }),
      /安全总闸拦截.*UA_ENABLE_REMOTE_API_WRITE=1/,
    );

    const obs = await pauseTencentDynamicCreative({
      advertiserId: '80675251',
      dynamicCreativeId: '9447640947',
      actor: 'tester',
    });
    assert.equal(obs.synced_remote, false);
    assert.equal(obs.mode, 'observe_only');
    assert.ok(obs.note.includes('UA_ENABLE_REMOTE_API_WRITE=1'));
  } finally {
    if (prevWrite === undefined) delete process.env.UA_ENABLE_REMOTE_API_WRITE;
    else process.env.UA_ENABLE_REMOTE_API_WRITE = prevWrite;
    if (prevPin === undefined) delete process.env.UA_APPROVAL_PIN;
    else process.env.UA_APPROVAL_PIN = prevPin;
  }
});

test('腾讯全链路闭环静态守卫：1视频1独立动态创意、jump_info+floating_zone、单创意止损执行、广告组级消耗不双算', () => {
  const launchSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/tencent-launch.ts'), 'utf8');
  assert.equal(launchSrc.includes('discoverAdvertiserCreativeTemplate'), true);
  assert.equal(launchSrc.includes('marketing_asset_outer_spec'), true);
  assert.equal(launchSrc.includes('marketing_asset_outer_id: wxAppId'), true);
  assert.equal(launchSrc.includes('main_jump_info: [{ value: miniGameJump }]'), true);
  assert.equal(launchSrc.includes('creativeComponents.floating_zone'), true);
  assert.equal(launchSrc.includes('dynamic_creative_ids: string[]'), true);
  assert.equal(launchSrc.includes("endpoint: 'v3.0/dynamic_creatives/update'"), true);
  assert.equal(launchSrc.includes("level: 'REPORT_LEVEL_ADGROUP'"), true);

  const autopilotSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/autopilot.ts'), 'utf8');
  assert.equal(autopilotSrc.includes("rec.decision_type === 'kill_underperformer'"), true);
  assert.equal(autopilotSrc.includes('pauseTencentDynamicCreative'), true);
  assert.equal(autopilotSrc.includes('auto_emergency_pause_executed'), true);

  const adaptersSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/adapters.ts'), 'utf8');
  assert.equal(adaptersSrc.includes('v3.0/dynamic_creatives/get'), true);
  assert.equal(adaptersSrc.includes('v3.0/dynamic_creatives/update'), true);
  assert.equal(adaptersSrc.includes('activeCount === 0 && suspendedCreatives.length > 0'), true);

  const metricsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/metrics-sync.ts'), 'utf8');
  assert.equal(metricsSrc.includes("campaign_name LIKE '腾讯广告账户_%'"), true);

  const modalsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/client/components/ua-ad-center/UaModals.tsx'), 'utf8');
  assert.equal(modalsSrc.includes('disabled={!remoteWriteEnabled}'), true);
  assert.equal(modalsSrc.includes("'kill_underperformer'"), true);

  assert.equal(sanitizeTencentAdName('灵宠消消塔_智龙迷城v12_A/B/C三片测款', 45), '灵宠消消塔_智龙迷城v12_A_B_C三片测款');
  assert.equal(sanitizeTencentAdName('  [测试] 6连×16.8! / 7×6  ', 45), '测试_6连_16_8_7_6');
});

test('腾讯远端审核状态归类器：精准识别审核中/视频待审/过审投放中/拒审/暂停', () => {
  const pendingCr = classifyTencentCreativeStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'DYNAMIC_CREATIVE_STATUS_PENDING',
    pendingElements: ['视频'],
  });
  assert.equal(pendingCr.badge, 'pending');
  assert.equal(pendingCr.label, '视频待审');

  const approvedCr = classifyTencentCreativeStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'DYNAMIC_CREATIVE_STATUS_NORMAL',
  });
  assert.equal(approvedCr.badge, 'approved');

  const rejectedCr = classifyTencentCreativeStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'DYNAMIC_CREATIVE_STATUS_DENIED',
    rejectedElements: [{ element_type: '视频', reason: '画面含夸大宣传' }],
  });
  assert.equal(rejectedCr.badge, 'rejected');

  const pendingAg = classifyTencentAdgroupStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'ADGROUP_STATUS_CREATIVE_STATUS_PENDING',
    creativesTotal: 3,
    creativesApproved: 0,
    creativesPending: 3,
    creativesRejected: 0,
  });
  assert.equal(pendingAg.badge, 'pending');
  assert.equal(pendingAg.label, '腾讯审核中（3/3 条待审）');

  const liveAg = classifyTencentAdgroupStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'ADGROUP_STATUS_NORMAL',
    creativesTotal: 3,
    creativesApproved: 3,
    creativesPending: 0,
    creativesRejected: 0,
  });
  assert.equal(liveAg.badge, 'approved');
  assert.equal(liveAg.label, '过审投放中（3/3过审）');

  const activeCr = classifyTencentCreativeStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'DYNAMIC_CREATIVE_STATUS_ACTIVE',
  });
  assert.equal(activeCr.badge, 'approved');
  assert.equal(activeCr.label, '过审在投');

  const partialActiveAg = classifyTencentAdgroupStatus({
    configuredStatus: 'AD_STATUS_NORMAL',
    systemStatus: 'ADGROUP_STATUS_PARTIAL_ACTIVE',
    creativesTotal: 3,
    creativesApproved: 3,
    creativesPending: 0,
    creativesRejected: 0,
  });
  assert.equal(partialActiveAg.badge, 'approved');
  assert.equal(partialActiveAg.label, '过审投放中（3/3过审）');

  const campsSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/campaigns.ts'), 'utf8');
  const adaptersSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/adapters.ts'), 'utf8');
  const oceanLaunchSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/server/ua-ad-center/ocean-launch.ts'), 'utf8');
  assert.equal(campsSrc.includes("params.action === 'update_bid'"), true);
  assert.equal(campsSrc.includes('bidFen < 1 || bidFen > 200'), true);
  assert.equal(adaptersSrc.includes("if (params.action === 'update_bid')"), true);
  assert.equal(oceanLaunchSrc.includes("operation: 'ENABLE' | 'DISABLE' = input.launchActive ? 'ENABLE' : 'DISABLE'"), true);
  assert.equal(oceanLaunchSrc.includes('verifyApprovalPin(input.approvalPin)'), true);
  assert.equal(oceanLaunchSrc.includes('!readiness.account_enabled'), true);

  assert.equal(classifyOceanPromotionStatus({ optStatus: 'DISABLE' }).badge, 'paused');
  assert.equal(classifyOceanPromotionStatus({ optStatus: 'ENABLE', statusSecond: ['AUDIT'] }).badge, 'pending');
  assert.equal(classifyOceanPromotionStatus({ optStatus: 'ENABLE', statusSecond: ['AUDIT_DENY'] }).badge, 'rejected');
  assert.equal(classifyOceanPromotionStatus({ optStatus: 'ENABLE', statusFirst: 'PROMOTION_STATUS_ENABLE', statusSecond: ['DELIVERY_OK'] }).badge, 'approved');
  assert.equal(oceanLaunchSrc.includes('Array.isArray(infoRes.data)'), true);
  assert.equal(adaptersSrc.includes('project/status/update/'), true);
});

test('assembleUaLivePulseSnapshot 按多游戏 × 双平台（微信/抖音）精确拆账与分时隔离', () => {
  const mkCamp = (partial: Record<string, unknown>) => ({
    id: 1,
    account_id: 1,
    platform: 'tencent_ads',
    game_key: 'petTower',
    campaign_name: 'test',
    remote_campaign_id: '100',
    pool_type: 'test_pool',
    funding_source: 'cash',
    bid_strategy: 'KEY_ACTION_AD_VIEW',
    target_cpi_cny: 1.2,
    target_d1_roas: 0.35,
    daily_budget_cny: 50,
    creative_ids: [],
    targeting: {},
    status: 'active',
    ocpx_gate_snapshot: null,
    notes: '',
    last_scaled_at: null,
    launched_at: null,
    created_by: 'test',
    approved_by: '',
    approved_at: null,
    created_at: 1,
    updated_at: 1,
    ...partial,
  });

  const snap = assembleUaLivePulseSnapshot({
    today: '2026-12-18',
    currentHour: 14,
    nowMs: 1797600000000,
    campaigns: [
      mkCamp({ id: 1, platform: 'tencent_ads', game_key: 'petTower', status: 'active', daily_budget_cny: 50 }),
      mkCamp({ id: 2, platform: 'ocean_engine', game_key: 'petTower', status: 'active', daily_budget_cny: 80 }),
      mkCamp({ id: 3, platform: 'tencent_ads', game_key: 'huahua', status: 'active', daily_budget_cny: 100 }),
      mkCamp({ id: 4, platform: 'ocean_engine', game_key: 'huahua', status: 'draft', daily_budget_cny: 60 }),
    ] as never,
    metrics: [
      {
        id: 1, metric_date: '2026-12-18', platform: 'tencent_ads', account_id: 3, campaign_id: 1,
        campaign_name: 'pet_wx', game_key: 'petTower', creative_id: '', spend_cny: 12, cash_spend_cny: 12,
        incentive_spend_cny: 0, impressions: 1000, clicks: 80, platform_conversions: 40, attributed_new_users: 30,
        d1_retained_users: 8, d1_revenue_cny: 4.5, d7_revenue_cny: 4.5, source: 'api_sync', updated_at: 1,
      },
      {
        id: 2, metric_date: '2026-12-18', platform: 'ocean_engine', account_id: 5, campaign_id: 2,
        campaign_name: 'pet_dy', game_key: 'petTower', creative_id: '', spend_cny: 25, cash_spend_cny: 25,
        incentive_spend_cny: 0, impressions: 2200, clicks: 110, platform_conversions: 55, attributed_new_users: 50,
        d1_retained_users: 15, d1_revenue_cny: 10, d7_revenue_cny: 10, source: 'api_sync', updated_at: 1,
      },
      {
        id: 3, metric_date: '2026-12-18', platform: 'tencent_ads', account_id: 1, campaign_id: 3,
        campaign_name: 'hua_wx', game_key: 'huahua', creative_id: '', spend_cny: 30, cash_spend_cny: 30,
        incentive_spend_cny: 0, impressions: 1500, clicks: 60, platform_conversions: 25, attributed_new_users: 20,
        d1_retained_users: 7, d1_revenue_cny: 9, d7_revenue_cny: 9, source: 'api_sync', updated_at: 1,
      },
    ],
    rawHourly: [
      { hour: 10, hostPlatform: 'wechat', gameKey: 'petTower', spend_cny: 12, impressions: 1000, clicks: 80, conversions: 40 },
      { hour: 11, hostPlatform: 'douyin', gameKey: 'petTower', spend_cny: 25, impressions: 2200, clicks: 110, conversions: 55 },
      { hour: 12, hostPlatform: 'wechat', gameKey: 'huahua', spend_cny: 30, impressions: 1500, clicks: 60, conversions: 25 },
    ],
    gameFunnels: [
      {
        game_key: 'petTower', platform: 'wechat', date_key: '2026-12-18', boot_users: 50, first_screen_users: 45,
        first_screen_rate: 0.9, battle_enter_users: 40, first_touch_users: 30, first_touch_rate: 0.75,
        level1_clear_users: 12, level1_clear_rate: 0.3, rewarded_ad_users: 10, rewarded_ad_shows: 30,
        estimated_d0_ad_rev_cny: 4.5, ad_exposure_rate: 0.85,
      },
      {
        game_key: 'petTower', platform: 'douyin', date_key: '2026-12-18', boot_users: 60, first_screen_users: 55,
        first_screen_rate: 0.92, battle_enter_users: 50, first_touch_users: 42, first_touch_rate: 0.84,
        level1_clear_users: 20, level1_clear_rate: 0.4, rewarded_ad_users: 16, rewarded_ad_shows: 48,
        estimated_d0_ad_rev_cny: 9.8, ad_exposure_rate: 0.9,
      },
      {
        game_key: 'huahua', platform: 'wechat', date_key: '2026-12-18', boot_users: 40, first_screen_users: 38,
        first_screen_rate: 0.95, battle_enter_users: 35, first_touch_users: 32, first_touch_rate: 0.91,
        level1_clear_users: 18, level1_clear_rate: 0.51, rewarded_ad_users: 12, rewarded_ad_shows: 40,
        estimated_d0_ad_rev_cny: 8.2, ad_exposure_rate: 0.92,
      },
    ],
  });

  assert.equal(snap.today_spend_cny, 67);
  assert.equal(snap.by_platform?.wechat.today_spend_cny, 42);
  assert.equal(snap.by_platform?.wechat.today_daily_budget_cny, 150);
  assert.equal(snap.by_platform?.douyin.today_spend_cny, 25);
  assert.equal(snap.by_platform?.douyin.today_daily_budget_cny, 80);
  assert.equal(snap.by_game?.length, 2);

  const pet = snap.by_game?.find((g) => g.game_key === 'petTower');
  const hua = snap.by_game?.find((g) => g.game_key === 'huahua');
  assert.ok(pet && hua);
  assert.equal(pet.wechat.today_spend_cny, 12);
  assert.equal(pet.douyin.today_spend_cny, 25);
  assert.equal(pet.alert_text, '双端在投');
  assert.equal(hua.wechat.today_spend_cny, 30);
  assert.equal(hua.douyin.active_count, 0);
  assert.equal(hua.douyin.draft_count, 1);
  assert.equal(hua.alert_text, '微信在投');
  // 小时分流严禁跨平台/跨游戏串账
  assert.equal(pet.wechat.hourly_series.find((h) => h.hour === 11)?.spend_cny, 0);
  assert.equal(pet.douyin.hourly_series.find((h) => h.hour === 11)?.spend_cny, 25);
  assert.equal(hua.wechat.hourly_series.find((h) => h.hour === 12)?.spend_cny, 30);
});
