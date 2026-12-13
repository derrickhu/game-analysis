import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildPublicCreatorKitPayload,
  listPublicCreatorKitCatalog,
  renderPublicCreatorKitHtml,
  renderPublicCreatorKitIndexHtml,
} from '../creator-kit';
import { buildHumanOutreachDm } from '../publishing-ecosystem';

test('renderPublicCreatorKitIndexHtml renders all 8 games portfolio with top BD contact, real rates, zero AI jargon & zero internal BI leak', () => {
  const catalog = listPublicCreatorKitCatalog();
  assert.ok(catalog.length >= 8);
  assert.ok(catalog.every((item) => Boolean(item.cover_image_url)));

  const html = renderPublicCreatorKitIndexHtml(
    catalog,
    new Map([
      [
        'songjiang',
        {
          shortvideo: { open: true, reg_pct: 45, backflow_pct: 45, last_update_time: 0, effective_from: '' },
        },
      ],
    ]),
    {
      studio_name: '深圳幸运呱科技有限公司',
      contact_name: '测试对接人',
      wechat_id: 'luckygua_bd_test',
      contact_phone: '13800000000',
      contact_email: 'bd@luckygua.cn',
      response_sla: '2 小时内回复',
      commission_headline: '微信官方顶格 45% + 45% 回流',
      cooperate_note: '官方自动结算',
      updated_at: 1,
    },
    '/game-analysis',
  );

  assert.ok(html.includes('商务与内容合作中心'));
  assert.ok(html.includes('luckygua_bd_test'));
  assert.ok(html.includes('bd@luckygua.cn'));
  assert.ok(html.includes('线上短视频 CPS 45% + 45%回流'));
  assert.ok(html.includes('复制商务微信号'));
  assert.ok(html.includes('/game-analysis/creator-kit/dresssort'));
  assert.ok(html.includes('/game-analysis/creator-kit/petTower'));
  // Zero internal BI secrets, developer/AI jargon, fake 60% rates, or emojis leaked
  assert.equal(html.includes('MYSQL_'), false);
  assert.equal(html.includes('blended_roas'), false);
  assert.equal(html.includes('CRM'), false);
  assert.equal(html.includes('eCPM'), false);
  assert.equal(html.includes('WAU'), false);
  assert.equal(html.includes('印钞'), false);
  assert.equal(html.includes('防查重'), false);
  assert.equal(html.includes('45%–60%'), false);
  assert.equal(html.includes('Editorial Angles'), false);
  assert.equal(html.includes('Footage &amp; Showreel'), false);
  assert.equal(/[🚀🔥🎬🖼️🎁📝📋💬📞✉️🛡️]/.test(html), false);
});

test('renderPublicCreatorKitHtml embeds top BD direct bar, real backflow rate & de-AI-ified copy on single-game page', () => {
  const catalog = listPublicCreatorKitCatalog();
  const payload = buildPublicCreatorKitPayload('dresssort', {
    shortvideo: { open: true, reg_pct: 45, backflow_pct: 45, last_update_time: 0, effective_from: '2026-12-14' },
  });
  const html = renderPublicCreatorKitHtml(
    payload,
    catalog,
    '/game-analysis',
    {
      studio_name: '深圳幸运呱科技有限公司',
      contact_name: '商务负责人',
      wechat_id: 'wx_bd_001',
      contact_phone: '',
      contact_email: '',
      response_sla: '工作日 2 小时内回复',
      commission_headline: '官方纯 CPS',
      cooperate_note: '高佣直联',
      updated_at: 1,
    },
  );

  assert.ok(html.includes('合作流程与商务对接'));
  assert.ok(html.includes('提交合作意向'));
  assert.ok(html.includes('wx_bd_001'));
  assert.ok(html.includes('45% + 45%'));
  assert.ok(html.includes('dresssort_pure_30fps.mp4'));
  assert.equal(html.includes('CRM'), false);
  assert.equal(html.includes('防查重'), false);
  assert.equal(html.includes('全司百新'), false);
  assert.equal(html.includes('30fps 无水印纯实机母带'), false);
  assert.equal(/[🚀🔥🎬🖼️🎁📝📋💬📞✉️🛡️]/.test(html), false);
});

test('buildHumanOutreachDm outputs concise, natural copy with real 45%+45% rate and zero AI buzzwords', () => {
  const creatorDm = buildHumanOutreachDm({
    entityType: 'creator',
    creatorName: '龙眼皮Lyd',
    gameKey: 'biehuang',
    wechatId: 'pansy_xy',
  });
  assert.ok(creatorDm.includes('pansy_xy'));
  assert.ok(creatorDm.includes('45% 注册 + 45% 30天回流'));
  assert.ok(creatorDm.includes('/creator-kit/biehuang'));
  assert.equal(creatorDm.includes('母带'), false);
  assert.equal(creatorDm.includes('防查重'), false);

  const mcnDm = buildHumanOutreachDm({
    entityType: 'mcn',
    creatorName: '武汉千游互娱',
    gameKey: 'blackrosa',
    wechatId: 'pansy_xy',
  });
  assert.ok(mcnDm.includes('pansy_xy'));
  assert.ok(mcnDm.includes('机构多游打包'));
});
