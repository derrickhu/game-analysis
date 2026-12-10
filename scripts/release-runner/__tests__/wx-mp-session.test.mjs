import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractMpToken,
  buildWechatVersionPageUrl,
  parseWechatMpVersionText,
  normalizeChromeUserAgent,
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
  assert.equal(res.exp_version, '2.24.0');
  assert.equal(res.draft_versions.length, 1);
});
