import assert from 'node:assert/strict';
import test from 'node:test';

import {
  COPY_ANGLE_OPTIONS,
  hasXiaohongshuComplianceRisk,
  lintPublishingCopy,
  PLATFORM_COPY_LIMITS,
  sanitizeXiaohongshuComplianceCopy,
  type CopyAngle,
} from '../../shared/publishing-copy-lint';
import {
  classifyGranularTrafficSource,
  type PublisherPlatform,
} from '../../shared/publishing';
import { generateTier0PlatformCopy, inferDefaultGiftCode } from '../publishing-copywriter';

const ALL_PLATFORMS: PublisherPlatform[] = ['wx_channels', 'douyin', 'kuaishou', 'xiaohongshu', 'bilibili'];
const CURATED_CREATIVES = [
  'biehuang_cinema_h1_wxc01_v3',
  'biehuang_cinema_h2_wxc02_v3',
  'biehuang_cinema_h3_workplace_v3',
  'biehuang_cinema_h4_devlog_v3',
  'bh_h3_desk_01',
  'bh_h4_devlog_01',
];

test('反AI味/反硬广/反串台体检：精准拦截旧版低质文案', () => {
  // 老板截图的真实旧版翻车文案（抖音里写着 AI 死磕 + 给 B 站水友 + 领 200 元宝）
  const bad = lintPublishingCopy('douyin', {
    short_title: '听劝连夜改完第5关！把32位水浒好汉做成Q萌盲盒手办塔防',
    description:
      '独立小团队+AI 死磕出来的国风 Q 萌水浒肉鸽塔防《宋江别慌张》，免下载微信直接搜就能玩！昨天收到水友反馈第 5 关略卡手，连夜把二合手感和满屏大招调顺了～给 B 站水友准备了答谢口令【SONGJIANG666】（左上角头像 → 口令兑换，领 200 元宝 + 2 招募令 + 150 精铁）',
    tags: ['独立游戏', 'AI做游戏', '宋江别慌张'],
    pinned_comment: '左下角直接玩，白嫖传说好汉！',
  });

  assert.equal(bad.grade, 'C');
  assert.ok(bad.score <= 20, `expected low score, got ${bad.score}`);
  const cats = new Set(bad.issues.map((i) => i.category));
  assert.ok(cats.has('ai_slop'), 'must flag AI slop');
  assert.ok(cats.has('hard_ad'), 'must flag hard-ad keyword stuffing');
  assert.ok(cats.has('cross_platform'), 'must flag cross-platform leak (B站水友 & 左下角 on Douyin)');
  assert.ok(cats.has('compliance'), 'must flag 白嫖 compliance violation');
});

test('《宋江别慌张》全 6 支母片 × 4 平台（24 套）均达到 S 级 100 分且无任何串台/违禁词', async () => {
  for (const creative_id of CURATED_CREATIVES) {
    for (const platform of ALL_PLATFORMS) {
      const res = await generateTier0PlatformCopy({
        game_key: 'biehuang',
        platform,
        creative_id,
        prefer_fast: true,
      });

      assert.equal(res.ok, true);
      assert.equal(res.lint.grade, 'S', `${creative_id}/${platform} lint: ${JSON.stringify(res.lint)}`);
      assert.equal(res.lint.score, 100, `${creative_id}/${platform} issues: ${JSON.stringify(res.lint.issues)}`);
      assert.ok(
        res.short_title.length <= PLATFORM_COPY_LIMITS[platform].titleMax,
        `${creative_id}/${platform} title too long: ${res.short_title}`,
      );
      assert.ok(res.pinned_comment.includes(res.gift_code), `${creative_id}/${platform} pinned comment must include gift_code`);
      assert.ok(!res.description.includes('AI'), `${creative_id}/${platform} must not mention AI`);
      if (platform !== 'wx_channels') {
        assert.ok(!res.pinned_comment.includes('左下角'), `${creative_id}/${platform} must not mention 左下角`);
      }
      if (platform !== 'bilibili') {
        assert.ok(!res.description.includes('B站'), `${creative_id}/${platform} must not mention B站`);
      }
    }
  }
});

test('6 大爆款钩子角度（含 M7.3 热游/经典玩法平替借势）× 5 平台通用引擎均达 S 级零红线', async () => {
  const angles = COPY_ANGLE_OPTIONS.map((o) => o.value).filter((v): v is Exclude<CopyAngle, 'auto'> => v !== 'auto');
  assert.ok(angles.includes('comparative_substitute'), 'must include 6th comparative_substitute hook angle');
  for (const angle of angles) {
    for (const platform of ALL_PLATFORMS) {
      const res = await generateTier0PlatformCopy({
        game_key: 'biehuang',
        platform,
        creative_id: `custom_clip_${angle}`,
        angle,
        prefer_fast: true,
      });
      assert.equal(res.lint.grade, 'S', `${angle}/${platform}: ${JSON.stringify(res.lint)}`);
      assert.equal(res.lint.issues.filter((i) => i.severity === 'error').length, 0);
    }
  }
});

test('M7.3/M8.1 灵宠消消塔/营救宋江/墨字防线/别捞水果/一裙又一裙「热游平替借势」× 5 平台（25 套）均达 S 级 100 分且零假口令', async () => {
  for (const game_key of ['petTower', 'songjiang', 'blackrosa', 'hotpot', 'dresssort']) {
    for (const platform of ALL_PLATFORMS) {
      const res = await generateTier0PlatformCopy({
        game_key,
        platform,
        creative_id: `${game_key}_comparative_v7`,
        angle: 'comparative_substitute',
        prefer_fast: true,
      });
      assert.equal(res.ok, true);
      assert.equal(res.angle, 'comparative_substitute');
      assert.equal(res.lint.grade, 'S', `${game_key}/${platform}: ${JSON.stringify(res.lint)}`);
      assert.equal(res.lint.score, 100, `${game_key}/${platform} issues: ${JSON.stringify(res.lint.issues)}`);
      assert.equal(res.gift_code, '', `${game_key}/${platform} must not fabricate gift code`);
      assert.ok(!res.description.includes('暗号放评论区置顶'), `${game_key}/${platform} must not hint fake gift code`);
      assert.ok(
        res.short_title.length <= PLATFORM_COPY_LIMITS[platform].titleMax,
        `${game_key}/${platform} title too long: ${res.short_title}`,
      );
    }
  }
});

test('M2.3 多游戏 10 支 S 级 v4 母片（biehuang 4 + songjiang 3 + blackrosa 3）× 4 平台（40 套）均达到 S 级 100 分且零串台', async () => {
  const cases: Array<{ game_key: string; creative_id: string; expectGiftCode: boolean }> = [
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h1_v4', expectGiftCode: true },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h2_v4', expectGiftCode: true },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h3_v4', expectGiftCode: true },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h4_v4', expectGiftCode: true },
    { game_key: 'songjiang', creative_id: 'songjiang_sgrade_h1_v4', expectGiftCode: false },
    { game_key: 'songjiang', creative_id: 'songjiang_sgrade_h2_v4', expectGiftCode: false },
    { game_key: 'songjiang', creative_id: 'songjiang_sgrade_h3_v4', expectGiftCode: false },
    { game_key: 'blackrosa', creative_id: 'blackrosa_sgrade_h1_v4', expectGiftCode: false },
    { game_key: 'blackrosa', creative_id: 'blackrosa_sgrade_h2_v4', expectGiftCode: false },
    { game_key: 'blackrosa', creative_id: 'blackrosa_sgrade_h3_v4', expectGiftCode: false },
    { game_key: 'songjiang', creative_id: 'songjiang_sgrade_h1_v6', expectGiftCode: false },
    { game_key: 'blackrosa', creative_id: 'blackrosa_sgrade_h1_v6', expectGiftCode: false },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h1_v6', expectGiftCode: true },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h2_v6', expectGiftCode: true },
    { game_key: 'biehuang', creative_id: 'biehuang_sgrade_h3_v6', expectGiftCode: true },
    { game_key: 'jiancai', creative_id: 'jiancai_sgrade_h1_v6', expectGiftCode: false },
    { game_key: 'huahua', creative_id: 'huahua_sgrade_h1_v6', expectGiftCode: false },
    { game_key: 'hotpot', creative_id: 'hotpot_sgrade_h1_v6', expectGiftCode: false },
  ];

  for (const c of cases) {
    for (const platform of ALL_PLATFORMS) {
      const res = await generateTier0PlatformCopy({
        game_key: c.game_key,
        platform,
        creative_id: c.creative_id,
        prefer_fast: true,
      });
      assert.equal(res.ok, true);
      assert.equal(res.lint.grade, 'S', `${c.creative_id}/${platform}: ${JSON.stringify(res.lint)}`);
      assert.equal(res.lint.score, 100, `${c.creative_id}/${platform} issues: ${JSON.stringify(res.lint.issues)}`);
      if (c.expectGiftCode) {
        assert.ok(res.gift_code.length > 0 && res.pinned_comment.includes(res.gift_code));
      } else {
        assert.equal(res.gift_code, '', `${c.creative_id}/${platform} must not fabricate biehuang gift codes`);
      }
      if (platform !== 'wx_channels') {
        assert.ok(!res.pinned_comment.includes('左下角'), `${c.creative_id}/${platform} leaked 左下角`);
      }
    }
  }
});

test('P0/P1: 快手口令推断 KS01-KS04 与 10 维实时细分流量来源归类器（主动搜一搜独立拆出）', () => {
  assert.equal(inferDefaultGiftCode('kuaishou', 'biehuang_cinema_h1_wxc01_v3', 'biehuang'), 'KS01');
  assert.equal(inferDefaultGiftCode('kuaishou', 'biehuang_cinema_h3_workplace_v3', 'biehuang'), 'KS03');
  assert.equal(inferDefaultGiftCode('kuaishou', 'biehuang_cinema_h4_devlog_v3', 'biehuang'), 'KS04');

  assert.equal(classifyGranularTrafficSource({ launchScene: '1106', channel: 'wx_search', channelGroup: 'official_pool' }), 'wx_search');
  assert.equal(classifyGranularTrafficSource({ launchScene: '1005', channelGroup: 'official_pool' }), 'wx_search');
  assert.equal(classifyGranularTrafficSource({ launchScene: '1106', attributionType: 'code_backfill', channelGroup: 'creator_content', provider: 'kuaishou' }), 'creator_and_code');
  assert.equal(classifyGranularTrafficSource({ launchScene: '1281', channel: 'wx_game_pool', channelGroup: 'official_pool' }), 'wx_game_pool');
  assert.equal(classifyGranularTrafficSource({ launchScene: '1049', channelGroup: 'organic_other' }), 'wx_qrcode');
  assert.equal(classifyGranularTrafficSource({ launchScene: '1089', channelGroup: 'organic_other' }), 'revisit_bar');
  assert.equal(classifyGranularTrafficSource({ launchScene: '', channel: 'unknown', channelGroup: 'organic_other' }), 'unknown_missing_scene');
});

test('小红书零站外引流红线：强拦截微信/搜一搜/小程序/指路，并支持一键合规净化', () => {
  const riskyDraft = {
    short_title: '抓大鹅玩累了？来微信捞一锅水果太解压了',
    description: '最近在微信里试了《别捞水果》，微信免下载秒开。指路在图 4：微信搜一搜《别捞水果》点开直接玩！',
    tags: ['极度解压', '微信小游戏', '别捞水果'],
    pinned_comment: '微信直接搜《别捞水果》即点即玩',
  };
  const lint = lintPublishingCopy('xiaohongshu', riskyDraft);
  assert.equal(lint.issues.some((i) => i.category === 'compliance' && i.severity === 'error'), true);
  assert.equal(hasXiaohongshuComplianceRisk(riskyDraft).risky, true);

  const cleaned = sanitizeXiaohongshuComplianceCopy(riskyDraft);
  assert.equal(cleaned.changed, true);
  assert.equal(hasXiaohongshuComplianceRisk(cleaned).risky, false);
  assert.equal(cleaned.tags.includes('微信小游戏'), false);
  assert.equal(cleaned.pinned_comment, '');
});
