import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractMpToken,
  buildWechatVersionPageUrl,
  buildWechatCodeDataApiUrl,
  buildWechatFilingGuideUrl,
  mergeSetCookiesIntoStorageState,
  parseWechatFilingGuideText,
  parseWechatMpCodeDataJson,
  parseWechatMpVersionText,
  normalizeChromeUserAgent,
  pickAliveMpAnchorSession,
  pickWechatDevSubmitCard,
  probeWechatMpViaAnchorSwitch,
  shouldOfferInteractiveWechatScan,
  summarizeWxCookieTtl,
} from '../wx-mp-session.mjs';

test('normalizeChromeUserAgent strips HeadlessChrome to match ua_id cookie', () => {
  assert.equal(
    normalizeChromeUserAgent('Mozilla/5.0 HeadlessChrome/131.0.0.0 Safari/537.36'),
    'Mozilla/5.0 Chrome/131.0.0.0 Safari/537.36',
  );
  assert.ok(normalizeChromeUserAgent('').includes('Chrome/'));
});

test('summarizeWxCookieTtl reports remaining TTL for core MP cookies', () => {
  const now = 1_700_000_000_000;
  const res = summarizeWxCookieTtl(
    {
      cookies: [
        { name: 'slave_sid', value: 'x', expires: Math.floor(now / 1000) + 4 * 3600 },
        { name: 'data_ticket', value: 'y', expires: -1 },
      ],
    },
    now,
  );
  assert.equal(res.hasCoreCookies, true);
  assert.equal(res.earliestHours, 4);
  assert.equal(res.sessionOnlyCount, 1);
  assert.match(res.summary, /slave_sid=4h/);
  assert.match(res.summary, /data_ticket=session/);
});

test('extractMpToken and buildWechatVersionPageUrl handle valid & empty URLs', () => {
  assert.equal(
    extractMpToken('https://mp.weixin.qq.com/wxamp/home/guide?lang=zh_CN&token=1948372615'),
    '1948372615',
  );
  assert.equal(extractMpToken('https://mp.weixin.qq.com/'), '');
  assert.equal(
    buildWechatVersionPageUrl('1948372615'),
    'https://mp.weixin.qq.com/wxamp/wacodepage/getcodepage?token=1948372615&lang=zh_CN',
  );
});

test('parseWechatMpVersionText detects 过审待发外网 with 提交发布 button and drafts', () => {
  const pageText = `
    线上版本
    版本号
    2.22.0
    发布时间 2026-12-01 18:30:00
    项目备注 常规优化

    审核版本
    版本号
    2.23.0
    审核通过，请提交发布
    提交发布 分阶段发布

    开发版本
    版本号
    2.23.1 体验版
    上传时间 2026-12-10 15:20:00
    项目备注 修复关卡数值

    版本号
    2.23.0
    上传时间 2026-12-09 11:00:00
    项目备注 提交审核
  `;
  const res = parseWechatMpVersionText(pageText, ['提交发布', '提交审核']);
  assert.equal(res.online_version, '2.22.0');
  assert.equal(res.audit_version, '2.23.0');
  assert.equal(res.audit_status_label, '过审待发外网');
  assert.equal(res.exp_version, '2.23.1');
  assert.equal(res.draft_versions.length, 2);
  assert.equal(res.draft_versions[0].version, '2.23.1');
  assert.equal(res.draft_versions[0].desc, '修复关卡数值');
  assert.equal(res.draft_versions[0].submit_time, '2026-12-10 15:20:00');
  assert.equal(res.draft_versions[1].version, '2.23.0');
  assert.equal(res.draft_versions[1].desc, '');
});

test('parseWechatMpVersionText detects 微信审核中 without false positive from 开发版本', () => {
  const pageText = `
    线上版本
    版本号 1.0.12
    审核版本
    版本号 1.0.13
    审核中 预计1-7个工作日内完成
    撤回审核
    开发版本
    版本号 1.0.13 体验版
    上传时间 2026-12-10 10:00:00
    项目备注 宋江别慌张热修
  `;
  const res = parseWechatMpVersionText(pageText, ['撤回审核', '提交审核']);
  assert.equal(res.online_version, '1.0.12');
  assert.equal(res.audit_version, '1.0.13');
  assert.equal(res.audit_status_label, '微信审核中');
  assert.equal(res.audit_reject_reason, undefined);
  assert.equal(res.exp_version, '1.0.13');
});

test('parseWechatMpVersionText detects 审核被驳回 and extracts reason', () => {
  const pageText = `
    线上版本
    版本号 1.0.2
    审核版本
    版本号 1.0.3
    审核不通过
    驳回原因：小游戏内广告激励入口描述不清晰
    开发版本
    暂无开发版本
  `;
  const res = parseWechatMpVersionText(pageText, []);
  assert.equal(res.online_version, '1.0.2');
  assert.equal(res.audit_version, '1.0.3');
  assert.equal(res.audit_status_label, '审核被驳回');
  assert.equal(res.audit_reject_reason, '小游戏内广告激励入口描述不清晰');
  assert.deepEqual(res.draft_versions, []);
});

test('parseWechatMpVersionText handles empty audit section cleanly', () => {
  const pageText = `
    线上版本
    版本号 2.23.0
    审核版本
    你暂无提交审核的版本
    开发版本
    版本号 2.24.0
    上传时间 2026-12-10 21:00:00
    项目备注 新赛季草稿
  `;
  const res = parseWechatMpVersionText(pageText, ['提交审核']);
  assert.equal(res.online_version, '2.23.0');
  assert.equal(res.audit_version, undefined);
  assert.equal(res.audit_status_label, undefined);
  assert.equal(res.audit_empty, true);
  assert.equal(res.exp_version, '2.24.0');
  assert.equal(res.draft_versions.length, 1);

  // 缺失审核区块本身不能误判 audit_empty=true（Fail-Closed）
  const missingAuditSec = parseWechatMpVersionText('线上版本\n版本号 2.23.0\n开发版本\n暂无开发版本', []);
  assert.equal(missingAuditSec.audit_empty, undefined);
});

test('parseWechatMpVersionText extracts explicit gray_version and gray_percent without guessing', () => {
  const grayPage = `
    线上版本
    版本号 2.22.0
    审核版本
    版本号 2.23.0
    分阶段发布中 当前发布比例 15%
    全量发布
    开发版本
    版本号 2.23.0 体验版
  `;
  const r1 = parseWechatMpVersionText(grayPage, ['全量发布']);
  assert.equal(r1.audit_version, '2.23.0');
  assert.equal(r1.gray_version, '2.23.0');
  assert.equal(r1.gray_percent, 15);
  assert.equal(r1.audit_empty, undefined);

  // 无明确百分比时不瞎猜灰度比例
  const noPct = parseWechatMpVersionText('线上版本\n版本号 2.22.0\n审核版本\n版本号 2.23.0\n分阶段发布中\n开发版本\n暂无开发版本', []);
  assert.equal(noPct.gray_version, undefined);
  assert.equal(noPct.gray_percent, undefined);
});

test('pickWechatDevSubmitCard selects exact multi-developer row and never falls back to older row 0', () => {
  const twoDevCards = [
    {
      versionText: '2.20.3\n                      线上版小程序使用的插件有更新，这个版本是自动生成使用新版插件的小程序版本',
      fullText: '版本号 2.20.3 提交审核 开发者 艳 提交时间 2026-04-29 21:27:25 项目备注 新手礼包加强',
      hasSubmitBtn: true,
      disabled: false,
    },
    {
      versionText: '2.35.1\n                      线上版小程序使用的插件有更新，这个版本是自动生成使用新版插件的小程序版本',
      fullText: '版本号 2.35.1 体验版 提交审核 开发者 dk 提交时间 2026-12-11 09:25:17 项目备注 商店碎片连续购买优化',
      hasSubmitBtn: true,
      disabled: false,
    },
  ];

  // 必须精准选中第 2 行（index=1）的 2.35.1，绝不误点第 1 行的 2.20.3
  const ok = pickWechatDevSubmitCard(twoDevCards, '2.35.1');
  assert.equal(ok.status, 'ok');
  assert.equal(ok.index, 1);

  // 目标版本不存在时必须 fail-closed（绝不盲点 index=0），且避免 "2.3" 前缀误匹配 "2.35.1"
  const missing = pickWechatDevSubmitCard(twoDevCards, '2.36.0');
  assert.equal(missing.status, 'not_found');
  assert.equal(missing.index, -1);
  assert.deepEqual(missing.availableVersions, ['2.20.3', '2.35.1']);

  const prefixTrap = pickWechatDevSubmitCard(twoDevCards, '2.3');
  assert.equal(prefixTrap.status, 'not_found');

  // 审核中导致按钮置灰时必须返回 disabled 提示先撤回
  const disabledCards = twoDevCards.map((c) => ({ ...c, disabled: true }));
  const dis = pickWechatDevSubmitCard(disabledCards, 'v2.35.1');
  assert.equal(dis.status, 'disabled');
  assert.equal(dis.index, 1);

  // 未显式传版本号时也必须按最新 SemVer/时间选中 2.35.1（index=1），绝不盲选排在第 1 行的旧版 2.20.3
  const latestAuto = pickWechatDevSubmitCard(twoDevCards, '');
  assert.equal(latestAuto.status, 'ok');
  assert.equal(latestAuto.index, 1);
  assert.equal(latestAuto.targetVersion, '2.35.1');
});

test('parseWechatMpVersionText picks newest draft version when no 体验版 badge is present', () => {
  const pageText = `
    线上版本
    版本号 2.31.8
    审核版本
    你暂无提交审核的版本
    开发版本
    版本号 2.20.3
    提交时间 2026-04-29 21:27:25
    项目备注 新手礼包加强
    版本号 2.35.1
    提交时间 2026-12-11 09:25:17
    项目备注 最新修复版
  `;
  const res = parseWechatMpVersionText(pageText, ['提交审核']);
  assert.equal(res.exp_version, '2.35.1');
});

test('buildWechatFilingGuideUrl and parseWechatFilingGuideText parse all 4 WeChat filing gates accurately', () => {
  assert.equal(
    buildWechatFilingGuideUrl('1672761958'),
    'https://mp.weixin.qq.com/wxamp/subApp/game/minigame_new_setting/record/step?token=1672761958&lang=zh_CN',
  );

  const pendingGameFiling = `
    小游戏备案&发布流程指引
    资质提交
    已完成
    请先提交材料，并在页面内选择“不同时申请支付”
    小游戏备案 平台审核中
    审核中
    预计该流程需10个工作日，需平台初审+主管部门审核。
    小程序备案
    开始备案
    请先完成以上2个步骤及微信认证，再开始备案。
    版本提审
    前往提交
  `;
  const r1 = parseWechatFilingGuideText(pendingGameFiling);
  assert.equal(r1.qualification_status, '已完成');
  assert.equal(r1.game_filing_status, '平台审核中');
  assert.equal(r1.icp_filing_status, '未解锁');
  assert.equal(r1.icp_unlocked, false);
  assert.equal(r1.version_submit_ready, true);

  const unlockedIcp = `
    资质提交 已完成
    小游戏备案 已完成
    小程序备案 开始备案 预计该流程需3-10个工作日
    版本提审 前往提交
  `;
  const r2 = parseWechatFilingGuideText(unlockedIcp);
  assert.equal(r2.qualification_status, '已完成');
  assert.equal(r2.game_filing_status, '已完成');
  assert.equal(r2.icp_filing_status, '可开始备案');
  assert.equal(r2.icp_unlocked, true);
});

test('parseWechatMpCodeDataJson parses pure HTTP getcodepage JSON accurately & fails closed on unknown audit status', () => {
  assert.ok(buildWechatCodeDataApiUrl('123456').includes('action%3Dgetcodepage'));

  // 1. 稳态已上线（status=6 无在审）
  const idleRes = parseWechatMpCodeDataJson({
    ret: 0,
    user_nick_name: '宋江别慌张',
    code_data: JSON.stringify({
      online_info: { basic_info: { version: '1.5.0', time: 1797036862 } },
      experience_info: { basic_info: { version: '1.5.0', status: 6, fail_reason: '' } },
      develop_info: {
        info_list: [
          { basic_info: { version: '1.0.2', nick_name: '艳', time: 1795781446, describe: '旧版' } },
          { basic_info: { version: '1.5.4', nick_name: 'dk', time: 1797050516, describe: '新版' }, is_exper: true },
        ],
      },
    }),
  });
  assert.equal(idleRes.ok, true);
  assert.equal(idleRes.snapshot.account_name, '宋江别慌张');
  assert.equal(idleRes.snapshot.online_version, '1.5.0');
  assert.equal(idleRes.snapshot.audit_version, undefined);
  assert.equal(idleRes.snapshot.audit_status_label, undefined);
  assert.equal(idleRes.snapshot.audit_empty, true);
  assert.equal(idleRes.snapshot.exp_version, '1.5.4');
  assert.equal(idleRes.snapshot.draft_versions.length, 2);
  assert.equal(idleRes.snapshot.draft_versions[0].version, '1.5.4');

  // 2. 过审待发外网（status=3 且无 fail_reason）
  const approvedRes = parseWechatMpCodeDataJson({
    ret: 0,
    user_nick_name: '灵宠消消塔',
    code_data: JSON.stringify({
      online_info: { basic_info: { version: '2.36.0' } },
      experience_info: { basic_info: { version: '2.40.0', status: 3, audit_status: 2, fail_reason: '' } },
      develop_info: { info_list: [{ basic_info: { version: '2.40.0' }, is_exper: true }] },
    }),
  });
  assert.equal(approvedRes.ok, true);
  assert.equal(approvedRes.snapshot.audit_version, '2.40.0');
  assert.equal(approvedRes.snapshot.audit_status_label, '过审待发外网');

  // 3. 审核被驳回（带 fail_reason）
  const rejectedRes = parseWechatMpCodeDataJson({
    ret: 0,
    user_nick_name: '别捞水果',
    code_data: JSON.stringify({
      online_info: { basic_info: { version: '1.0.13' } },
      experience_info: { basic_info: { version: '1.0.30', status: 2, fail_reason: '广告文案需规范' } },
      develop_info: { info_list: [] },
    }),
  });
  assert.equal(rejectedRes.ok, true);
  assert.equal(rejectedRes.snapshot.audit_status_label, '审核被驳回');
  assert.equal(rejectedRes.snapshot.audit_reject_reason, '广告文案需规范');

  // 4. 未实证锁定的审核中状态（如 status=1）必须 Fail-Closed 交由无头页核验，绝不瞎猜
  const unknownAuditRes = parseWechatMpCodeDataJson({
    ret: 0,
    user_nick_name: '测试游',
    code_data: JSON.stringify({
      online_info: { basic_info: { version: '1.0.0' } },
      experience_info: { basic_info: { version: '1.0.1', status: 1, fail_reason: '' } },
      develop_info: { info_list: [] },
    }),
  });
  assert.equal(unknownAuditRes.ok, false);
  assert.equal(unknownAuditRes.needsHeadless, true);

  // 5. 登录态失效 ret=200003
  const expiredRes = parseWechatMpCodeDataJson({ ret: 200003 });
  assert.equal(expiredRes.ok, false);
  assert.equal(expiredRes.expired, true);
});

test('mergeSetCookiesIntoStorageState updates existing cookies and appends new ones', () => {
  const now = 1_700_000_000_000;
  const { storageState, updatedCount } = mergeSetCookiesIntoStorageState(
    {
      cookies: [
        { name: 'slave_sid', value: 'old', domain: 'mp.weixin.qq.com', path: '/', expires: -1 },
      ],
    },
    [
      'slave_sid=new_sid; Path=/; Domain=mp.weixin.qq.com; Max-Age=345600; HttpOnly; Secure',
      'data_ticket=new_ticket; Path=/; Max-Age=3600',
    ],
    now,
  );
  assert.equal(updatedCount, 2);
  const sid = storageState.cookies.find((c) => c.name === 'slave_sid');
  const dt = storageState.cookies.find((c) => c.name === 'data_ticket');
  assert.equal(sid.value, 'new_sid');
  assert.equal(sid.expires, Math.floor(now / 1000) + 345600);
  assert.equal(dt.value, 'new_ticket');
});

test('pickAliveMpAnchorSession selects preferred alive anchor and skips excluded/expired games', () => {
  const cookies = [{ name: 'slave_sid', value: 'ok', domain: 'mp.weixin.qq.com', path: '/', expires: -1 }];
  const sessions = [
    { gameKey: 'petTower', alive: false, token: 't1', storageState: { cookies } },
    { gameKey: 'hotpot', alive: true, token: 't2', storageState: { cookies }, lastAliveAt: 200 },
    { gameKey: 'cunkou', alive: true, token: 't3', storageState: { cookies }, lastAliveAt: 100 },
  ];
  assert.equal(pickAliveMpAnchorSession('petTower', sessions)?.gameKey, 'cunkou');
  assert.equal(pickAliveMpAnchorSession('cunkou', sessions)?.gameKey, 'hotpot');
  assert.equal(pickAliveMpAnchorSession('petTower', [sessions[0]]), null);
});

test('probeWechatMpViaAnchorSwitch switches to target, parses audit_approved, and always restores anchor session', async () => {
  const calls = [];
  const savedAnchor = {
    gameKey: 'cunkou',
    alive: true,
    token: 'tok_cunkou_0',
    userAgent: 'Mozilla/5.0 Chrome/131.0.0.0',
    storageState: { cookies: [{ name: 'slave_sid', value: 'sid0', domain: 'mp.weixin.qq.com', path: '/', expires: -1 }] },
  };
  let persisted = null;

  const mockFetch = async (url, opts) => {
    calls.push({ url, method: opts?.method || 'GET', body: opts?.body || '' });
    if (url.includes('/wxamp/cgi/switchAccount') && String(opts?.body).includes('wx53b03390106eff65')) {
      return {
        status: 200,
        headers: { getSetCookie: () => ['slave_sid=sid_pt; Path=/; Domain=mp.weixin.qq.com'] },
        json: async () => ({ ret: 0, token: 'tok_pt_1' }),
      };
    }
    if (url.includes('/wxamp/cgi/route') && url.includes('token=tok_pt_1')) {
      return {
        status: 200,
        headers: { getSetCookie: () => [] },
        json: async () => ({
          ret: 0,
          user_nick_name: '灵宠消消塔',
          code_data: JSON.stringify({
            online_info: { basic_info: { version: '2.40.10' } },
            experience_info: { basic_info: { version: '2.40.12', status: 3, audit_status: 2, fail_reason: '' } },
            develop_info: { info_list: [{ basic_info: { version: '2.40.17' }, is_exper: true }] },
          }),
        }),
      };
    }
    if (url.includes('/wxamp/cgi/switchAccount') && String(opts?.body).includes('wx4afec790790030e8')) {
      return {
        status: 200,
        headers: { getSetCookie: () => ['slave_sid=sid_ck_2; Path=/; Domain=mp.weixin.qq.com'] },
        json: async () => ({ ret: 0, token: 'tok_cunkou_2' }),
      };
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const res = await probeWechatMpViaAnchorSwitch('petTower', '灵宠消消塔', {
    fetchImpl: mockFetch,
    listSessions: () => [savedAnchor],
    loadSession: (k) => (k === 'cunkou' ? savedAnchor : null),
    saveSession: (k, patch) => {
      persisted = { k, patch };
    },
    markExpired: () => {},
  });

  assert.equal(res.ok, true);
  assert.equal(res.alive, true);
  assert.equal(res.mode, 'anchor_http');
  assert.equal(res.anchorGameKey, 'cunkou');
  assert.equal(res.snapshot.audit_version, '2.40.12');
  assert.equal(res.snapshot.audit_status_label, '过审待发外网');
  assert.equal(calls.length, 3);
  assert.equal(persisted?.k, 'cunkou');
  assert.equal(persisted?.patch?.token, 'tok_cunkou_2');
  assert.equal(
    persisted?.patch?.storageState?.cookies?.find((c) => c.name === 'slave_sid')?.value,
    'sid_ck_2',
  );
});

test('probeWechatMpViaAnchorSwitch rejects cross-account mismatch (Fail-Closed) and still restores anchor', async () => {
  let restored = false;
  const savedAnchor = {
    gameKey: 'cunkou',
    alive: true,
    token: 'tok0',
    storageState: { cookies: [{ name: 'slave_sid', value: 's0', domain: 'mp.weixin.qq.com', path: '/', expires: -1 }] },
  };
  const mockFetch = async (url, opts) => {
    if (url.includes('/wxamp/cgi/switchAccount') && String(opts?.body).includes('wx53b03390106eff65')) {
      return { status: 200, headers: { getSetCookie: () => [] }, json: async () => ({ ret: 0, token: 'tok1' }) };
    }
    if (url.includes('/wxamp/cgi/route')) {
      return {
        status: 200,
        headers: { getSetCookie: () => [] },
        json: async () => ({
          ret: 0,
          user_nick_name: '营救宋江', // wrong game!
          code_data: JSON.stringify({
            online_info: { basic_info: { version: '1.3.9' } },
            experience_info: { basic_info: { version: '1.3.11', status: 3, fail_reason: '' } },
          }),
        }),
      };
    }
    if (url.includes('/wxamp/cgi/switchAccount') && String(opts?.body).includes('wx4afec790790030e8')) {
      restored = true;
      return { status: 200, headers: { getSetCookie: () => [] }, json: async () => ({ ret: 0, token: 'tok2' }) };
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const res = await probeWechatMpViaAnchorSwitch('petTower', '灵宠消消塔', {
    fetchImpl: mockFetch,
    listSessions: () => [savedAnchor],
    loadSession: () => savedAnchor,
    saveSession: () => {},
    markExpired: () => {},
  });

  assert.equal(res.ok, false);
  assert.match(res.reason, /账号不匹配/);
  assert.equal(restored, true);
});

test('shouldOfferInteractiveWechatScan enables QR scan for miniprogram/web/force_mp_login and blocks background CLI sync', () => {
  assert.equal(shouldOfferInteractiveWechatScan({ source: 'miniprogram', options: {} }), true);
  assert.equal(shouldOfferInteractiveWechatScan({ source: 'web', options: {} }), true);
  assert.equal(shouldOfferInteractiveWechatScan({ source: 'cli', options: { force_mp_login: true } }), true);
  assert.equal(shouldOfferInteractiveWechatScan({ source: 'cli', options: {} }), false);
  assert.equal(shouldOfferInteractiveWechatScan({ source: 'script', options: {} }), false);
  assert.equal(shouldOfferInteractiveWechatScan({ source: '', options: {} }), false);
});
