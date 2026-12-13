import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildPublicCreatorKitPayload,
  listPublicCreatorKitCatalog,
  renderPublicCreatorKitHtml,
  renderPublicCreatorKitIndexHtml,
} from '../creator-kit';

test('renderPublicCreatorKitIndexHtml renders all 8 games portfolio with BD contact, cover art, zero emoji & zero internal BI leak', () => {
  const catalog = listPublicCreatorKitCatalog();
  assert.ok(catalog.length >= 8);
  assert.ok(catalog.every((item) => Boolean(item.cover_image_url)));

  const html = renderPublicCreatorKitIndexHtml(
    catalog,
    new Map([
      [
        'songjiang',
        {
          shortvideo: { open: true, reg_pct: 50, backflow_pct: 0, last_update_time: 0, effective_from: '' },
        },
      ],
    ]),
    {
      studio_name: '幸运呱科技 · 官方发行商务',
      contact_name: '测试对接人',
      wechat_id: 'luckygua_bd_test',
      contact_phone: '13800000000',
      contact_email: 'bd@luckygua.cn',
      response_sla: '2 小时内对接',
      commission_headline: '官方纯 CPS 分成',
      cooperate_note: '官方自动结算',
      updated_at: 1,
    },
    '/game-analysis',
  );

  assert.ok(html.includes('商务与内容合作中心'));
  assert.ok(html.includes('luckygua_bd_test'));
  assert.ok(html.includes('bd@luckygua.cn'));
  assert.ok(html.includes('线上短视频 CPS 50%'));
  assert.ok(html.includes('/game-analysis/creator-kit/dresssort'));
  assert.ok(html.includes('/game-analysis/creator-kit/petTower'));
  // Zero internal BI secrets, monetization jargon, or AI-slop emojis leaked
  assert.equal(html.includes('MYSQL_'), false);
  assert.equal(html.includes('blended_roas'), false);
  assert.equal(html.includes('CRM'), false);
  assert.equal(html.includes('eCPM'), false);
  assert.equal(html.includes('WAU'), false);
  assert.equal(html.includes('印钞'), false);
  assert.equal(/[🚀🔥🎬🖼️🎁📝📋💬📞✉️🛡️]/.test(html), false);
});

test('renderPublicCreatorKitHtml embeds editorial hero, BD contact rows, cooperation flow & video assets on single-game page', () => {
  const catalog = listPublicCreatorKitCatalog();
  const payload = buildPublicCreatorKitPayload('dresssort', null);
  const html = renderPublicCreatorKitHtml(
    payload,
    catalog,
    '/game-analysis',
    {
      studio_name: '幸运呱科技 · 官方发行商务',
      contact_name: '商务负责人',
      wechat_id: 'wx_bd_001',
      contact_phone: '',
      contact_email: '',
      response_sla: '工作日 2 小时内响应',
      commission_headline: '官方纯 CPS',
      cooperate_note: '高佣直联',
      updated_at: 1,
    },
  );

  assert.ok(html.includes('合作流程与商务对接'));
  assert.ok(html.includes('提交合作意向'));
  assert.ok(html.includes('wx_bd_001'));
  assert.ok(html.includes('dresssort_pure_30fps.mp4'));
  assert.equal(html.includes('CRM'), false);
  assert.equal(/[🚀🔥🎬🖼️🎁📝📋💬📞✉️🛡️]/.test(html), false);
});
