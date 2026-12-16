import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  SOCIAL_PLATFORMS,
  KUAISHOU_JOYRIDE_SHIELD_CSS,
  buildAutoFirstCommentText,
  classifySocialPublishError,
  formatFirstCommentReceipt,
  resolveXhsPostStatus,
  cleanSocialAccountKey,
  clickFirstVisible,
  computeVerifyModalClip,
  computeXhsPublishBtnClickPoint,
  dedupeStorageCookies,
  detectKuaishouBlankContentCrash,
  evaluateBilibiliPostSubmit,
  evaluateDouyinEditorReadiness,
  evaluateDouyinPostSubmit,
  evaluateKuaishouEditorReadiness,
  evaluateKuaishouPostSubmit,
  evaluatePlatformAuthTruth,
  evaluatePlatformCommentApiResult,
  extractKuaishouPhotoIdFromPayload,
  findMatchingDouyinWork,
  formatPlatformCaption,
  inspectVerifyModalText,
  matchLatestKuaishouWork,
  matchesFileInputAccept,
  normalizePublisherPlatform,
  parseBilibiliVerifyResponse,
  pickKuaishouActionButtonCandidate,
  pickVerifyLeafCandidate,
  resolveKuaishouFeedsCount,
  sanitizePlatformTitle,
  splitDouyinCaptionAndTags,
  summarizeSocialCookieTtl,
} from '../multi-platform-publisher.mjs';

test('normalizePublisherPlatform maps supported social platforms and defaults safely', () => {
  assert.equal(normalizePublisherPlatform('douyin'), 'douyin');
  assert.equal(normalizePublisherPlatform('XIAOHONGSHU'), 'xiaohongshu');
  assert.equal(normalizePublisherPlatform('bilibili'), 'bilibili');
  assert.equal(normalizePublisherPlatform('wx_channels'), 'wx_channels');
  assert.equal(normalizePublisherPlatform('unknown_platform'), 'wx_channels');
});

test('sanitizePlatformTitle enforces platform title length limits cleanly', () => {
  const longTitle = '这是一个超级超级长的小红书测试标题用来验证超过二十个字之后会自动截断不报错';
  assert.equal(sanitizePlatformTitle('xiaohongshu', longTitle).length <= 20, true);
  assert.equal(sanitizePlatformTitle('douyin', longTitle).length <= 30, true);
  assert.equal(sanitizePlatformTitle('bilibili', longTitle).length <= 80, true);
  assert.equal(sanitizePlatformTitle('douyin', '   ', '默认标题'), '默认标题');
});

test('formatPlatformCaption appends deduplicated hashtags for douyin/xhs and keeps bilibili tags separate', () => {
  const dy = formatPlatformCaption('douyin', '武松掀桌清屏 #水浒', ['水浒', '#解压小游戏', '摸鱼']);
  assert.equal(dy.body.includes('#解压小游戏 #摸鱼'), true);
  assert.equal((dy.body.match(/#水浒/g) || []).length, 1);

  const bili = formatPlatformCaption('bilibili', '独立开发手办日志', ['独立游戏', '#水浒']);
  assert.equal(bili.body, '独立开发手办日志');
  assert.deepEqual(bili.tags, ['独立游戏', '水浒']);
});

test('summarizeSocialCookieTtl detects valid auth cookies per platform', () => {
  const now = 1_700_000_000_000;
  const bili = summarizeSocialCookieTtl(
    'bilibili',
    { cookies: [{ name: 'SESSDATA', value: 'abc', expires: now / 1000 + 3600 * 12 }] },
    now,
  );
  assert.equal(bili.hasAuthCookie, true);
  assert.equal(bili.summary.includes('SESSDATA=12h'), true);

  const emptyDy = summarizeSocialCookieTtl('douyin', { cookies: [{ name: 'foo', value: 'bar' }] }, now);
  assert.equal(emptyDy.hasAuthCookie, false);
  assert.equal(cleanSocialAccountKey('xiaohongshu', ''), SOCIAL_PLATFORMS.xiaohongshu.defaultAccountKey);
});

function readAllMultiPlatformSources(testFileUrl) {
  const runnerDir = path.resolve(path.dirname(fileURLToPath(testFileUrl)), '..');
  const files = [path.join(runnerDir, 'multi-platform-publisher.mjs')];
  const platDir = path.join(runnerDir, 'platforms');
  if (fs.existsSync(platDir)) {
    for (const f of fs.readdirSync(platDir).sort()) {
      if (f.endsWith('.mjs')) files.push(path.join(platDir, f));
    }
  }
  return files.map((p) => fs.readFileSync(p, 'utf8')).join('\n\n');
}

test('multi-platform-publisher never mixes comma CSS selectors with text= engine', () => {
  const src = readAllMultiPlatformSources(import.meta.url);
  const locatorMatches = [...src.matchAll(/\.locator\(\s*(['"`])([^'"`]+)\1\s*\)/g)].map((m) => m[2]);
  for (const sel of locatorMatches) {
    if (sel.includes(',') && /\btext=/.test(sel)) {
      assert.fail(`Invalid Playwright mixed CSS + text= selector found: ${sel}`);
    }
  }
  assert.equal(
    SOCIAL_PLATFORMS.bilibili.loginUrl.includes('member.bilibili.com'),
    true,
    'Bilibili loginUrl should redirect to creator center via gourl',
  );
});

test('clickFirstVisible safely skips throwing or hidden locators and clicks first visible match', async () => {
  let clicked = '';
  const fakeRoot = {
    locator(sel) {
      return {
        first() {
          return {
            async isVisible() {
              if (sel === 'bad') throw new Error('syntax error');
              return sel === 'good';
            },
            async click() {
              clicked = sel;
            },
          };
        },
      };
    },
    getByText(txt) {
      return {
        first() {
          return {
            async isVisible() {
              return txt === '扫码登录';
            },
            async click() {
              clicked = `text:${txt}`;
            },
          };
        },
      };
    },
  };
  assert.equal(await clickFirstVisible(fakeRoot, ['bad', 'hidden', 'good']), true);
  assert.equal(clicked, 'good');
  assert.equal(await clickFirstVisible(fakeRoot, ['hidden', { text: '扫码登录' }]), true);
  assert.equal(clicked, 'text:扫码登录');
});

test('matchesFileInputAccept recognizes Xiaohongshu extension-only video/image accept lists', () => {
  const xhsVideoAccept = '.mp4,.mov,.flv,.f4v,.mkv,.rm,.rmvb,.m4v,.mpg,.mpeg,.ts';
  const xhsImageAccept = '.jpg,.jpeg,.png,.webp';
  assert.equal(matchesFileInputAccept(xhsVideoAccept, 'video'), true);
  assert.equal(matchesFileInputAccept(xhsVideoAccept, 'image'), false);
  assert.equal(matchesFileInputAccept(xhsImageAccept, 'image'), true);
  assert.equal(matchesFileInputAccept(xhsImageAccept, 'video'), false);
  assert.equal(matchesFileInputAccept('video/*', 'video'), true);
  assert.equal(matchesFileInputAccept('', 'video'), true);
});

test('computeXhsPublishBtnClickPoint targets red Publish pill and white Draft pill inside closed shadow bar', () => {
  const rect = { x: 331, y: 810, width: 680, height: 90 };
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: false, hasSaveDraft: true }), { x: 742, y: 855 });
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: true, hasSaveDraft: true }), { x: 600, y: 855 });
  assert.deepEqual(computeXhsPublishBtnClickPoint(rect, { isDraft: false, hasSaveDraft: false }), { x: 671, y: 855 });
});

test('evaluateDouyinEditorReadiness ignores static footer disclaimer "如作品还在上传中" while blocking active upload & errors', () => {
  const realPageTextWithStaticDisclaimer =
    '基础信息 填写作品标题 暂存离开 发布 点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。 添加音乐 重新上传 快速检测 检测中5%';
  const ready = evaluateDouyinEditorReadiness({
    bodyText: realPageTextWithStaticDisclaimer,
    hasTitle: true,
    hasDesc: true,
    hasReupload: true,
    videoLoaded: true,
    pubEnabled: true,
  });
  assert.equal(ready.ready, true);
  assert.equal(ready.failed, false);

  const stillUploading = evaluateDouyinEditorReadiness({
    bodyText: '正在上传 45% 取消上传 点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。',
    hasTitle: true,
    hasDesc: true,
    hasReupload: false,
    videoLoaded: false,
    pubEnabled: false,
  });
  assert.equal(stillUploading.ready, false);
  assert.equal(stillUploading.failed, false);

  const uploadFailed = evaluateDouyinEditorReadiness({
    bodyText: '视频上传失败，请检查网络后重试',
    hasTitle: false,
    hasDesc: false,
    hasReupload: false,
    videoLoaded: false,
    pubEnabled: false,
  });
  assert.equal(uploadFailed.ready, false);
  assert.equal(uploadFailed.failed, true);
});

test('evaluateDouyinPostSubmit never mistakes left-sidebar "内容管理" for success and flags security modal / validation errors', () => {
  // 左侧导航栏常驻「内容管理」绝不能误判为发布成功！
  const sidebarTrap = evaluateDouyinPostSubmit(
    {
      url: 'https://creator.douyin.com/creator-micro/content/post/video?enter_from=publish_page',
      bodyText: '作品发布 首页 内容管理 数据中心 基础信息 填写作品标题 发布 暂存离开',
    },
    { isDraft: false },
  );
  assert.equal(sidebarTrap.done, false);
  assert.equal(sidebarTrap.failed, false);

  // 弹出短信/扫码验证弹窗必须触发 needsSecurity
  const smsModal = evaluateDouyinPostSubmit(
    {
      url: 'https://creator.douyin.com/creator-micro/content/post/video',
      bodyText: '内容管理 接收短信验证码 获取验证码 使用原设备扫码',
    },
    { isDraft: false },
  );
  assert.equal(smsModal.done, false);
  assert.equal(smsModal.needsSecurity, true);

  // 真正离开编辑页到作品管理页才算发布成功
  assert.equal(
    evaluateDouyinPostSubmit({ url: 'https://creator.douyin.com/creator-micro/content/manage', bodyText: '内容管理' }, { isDraft: false }).done,
    true,
  );
  // 草稿暂存离开后会跳回 /content/upload 并提示「你还有上次未发布的视频」（但非草稿发布绝不认 /content/upload）
  assert.equal(
    evaluateDouyinPostSubmit(
      { url: 'https://creator.douyin.com/creator-micro/content/upload', bodyText: '你还有上次未发布的视频，是否继续编辑？ 点击上传' },
      { isDraft: true },
    ).done,
    true,
  );
  assert.equal(
    evaluateDouyinPostSubmit(
      { url: 'https://creator.douyin.com/creator-micro/content/upload', bodyText: '你还有上次未发布的视频，是否继续编辑？ 点击上传' },
      { isDraft: false },
    ).done,
    false,
  );
  // API 返回成功回执也算确认
  assert.equal(
    evaluateDouyinPostSubmit({ url: 'https://creator.douyin.com/creator-micro/content/post/video', bodyText: '', apiOk: true }, { isDraft: false }).done,
    true,
  );
  // 校验拦阻报错
  const blocked = evaluateDouyinPostSubmit(
    { url: 'https://creator.douyin.com/creator-micro/content/post/video', bodyText: '内容管理 请先设置封面后再发布' },
    { isDraft: false },
  );
  assert.equal(blocked.failed, true);
  assert.match(blocked.error, /请先设置封面/);
});

test('splitDouyinCaptionAndTags extracts trailing hashtag lines and deduplicates up to 5 native tags', () => {
  const res = splitDouyinCaptionAndTags(
    '高俅堵门？满星武松一拳清屏！\n\n#宋江别慌张 #肉鸽塔防',
    ['#宋江别慌张', '小游戏推荐', '摸鱼神器', '解压游戏', '额外第6个'],
    5,
  );
  assert.equal(res.body, '高俅堵门？满星武松一拳清屏！');
  assert.deepEqual(res.nativeTags, ['宋江别慌张', '肉鸽塔防', '小游戏推荐', '摸鱼神器', '解压游戏']);
});

test('pickVerifyLeafCandidate rejects outer modal wrapper divs and picks the exact clickable leaf button', () => {
  const candidates = [
    // 外层整块弹窗容器 div（曾被 div:has-text("确定") 误命中）
    { text: '请完成短信验证 183******** 确定 获取验证码', width: 380, height: 320, cx: 683, cy: 450, depth: 4, disabled: false, hasMatchingChild: true },
    // 父容器包着粉色按钮
    { text: '确定', width: 320, height: 48, cx: 683, cy: 520, depth: 7, disabled: false, hasMatchingChild: true },
    // 真正的粉色「确定」叶子按钮
    { text: '确定', width: 260, height: 40, cx: 683, cy: 520, depth: 8, disabled: false, hasMatchingChild: false },
    // 底部「获取验证码」链接
    { text: '获取验证码', width: 92, height: 22, cx: 683, cy: 568, depth: 8, disabled: false, hasMatchingChild: false },
  ];

  const confirmLeaf = pickVerifyLeafCandidate(candidates, /^(确定|确认|验证|提交)$/);
  assert.equal(confirmLeaf?.text, '确定');
  assert.equal(confirmLeaf?.depth, 8);
  assert.equal(confirmLeaf?.width, 260);

  const sendLeaf = pickVerifyLeafCandidate(candidates, /^(获取验证码|发送验证码|重新获取)$/);
  assert.equal(sendLeaf?.text, '获取验证码');
  assert.equal(sendLeaf?.cy, 568);
});

test('inspectVerifyModalText parses masked phone, countdown, error toast, and graphic captcha honestly', () => {
  const normal = inspectVerifyModalText('请完成短信验证 发送到 183******** 56s后重新获取');
  assert.equal(normal.maskedPhone, '183********');
  assert.equal(normal.countdownSec, 56);
  assert.equal(normal.hasGraphicCaptcha, false);

  const err = inspectVerifyModalText('请完成短信验证 183******** 验证码错误 请核对');
  assert.match(err.errorToast, /验证码错误/);

  const geetest = inspectVerifyModalText('请完成短信验证', { hasGeetestDom: true });
  assert.equal(geetest.hasGraphicCaptcha, true);
});

test('computeVerifyModalClip ignores full-screen backdrop and crops tightly around inner dialog with toast padding', () => {
  const clip = computeVerifyModalClip(
    [
      // 全屏暗色遮罩 .base-verify-bg（必须忽略）
      { x: 0, y: 0, width: 1366, height: 900, priority: 'dialog' },
      // 中央白色验证卡片
      { x: 493, y: 295, width: 380, height: 310, priority: 'dialog' },
    ],
    { width: 1366, height: 900 },
  );
  assert.ok(clip);
  assert.equal(clip.x, 445);
  assert.equal(clip.y, 219);
  assert.equal(clip.width, 476);
  assert.equal(clip.height, 434);
});

test('evaluatePlatformAuthTruth catches Douyin in-place login QR screen at /creator-micro/content/upload (status_code=8)', () => {
  // 真实复现 Job #23/#25：URL 仍停留在 /creator-micro/content/upload，Cookie 仍含旧 sessionid/ttwid，
  // 但抖音服务端返回 status_code=8 且页面展示「我是创作者 / 扫码登录」——必须 Fail-Closed 判未登录！
  const expired = evaluatePlatformAuthTruth('douyin', {
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    bodyText: '抖音创作者的一站式创作与服务平台 我是创作者 我是MCN机构 扫码登录 如何扫码 验证码登录 密码登录',
    apiJson: { status_code: 8, status_msg: '用户未登录' },
    hasAuthCookie: true,
  });
  assert.equal(expired.loggedIn, false);
  assert.match(expired.reason, /未登录|扫码/);

  // 即使 DOM 尚未完全渲染出扫码卡，只要服务端 API 返回 status_code=8 也必须判未登录
  const apiExpiredOnly = evaluatePlatformAuthTruth('douyin', {
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    bodyText: '抖音创作者中心',
    apiJson: { status_code: 8, status_msg: '用户未登录' },
    hasAuthCookie: true,
  });
  assert.equal(apiExpiredOnly.loggedIn, false);
  assert.match(apiExpiredOnly.reason, /用户未登录/);

  // 服务端明确 status_code=0 且无登录卡才算真在线
  const ok = evaluatePlatformAuthTruth('douyin', {
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    bodyText: '高清发布 点击上传或直接将视频文件拖入此区域',
    apiJson: { status_code: 0, user: { nickname: '游戏人生' } },
    hasAuthCookie: true,
  });
  assert.equal(ok.loggedIn, true);
});

test('evaluatePlatformAuthTruth validates Bilibili and Xiaohongshu against official API truth', () => {
  assert.equal(
    evaluatePlatformAuthTruth('bilibili', {
      url: 'https://member.bilibili.com/platform/home',
      apiJson: { code: 0, data: { isLogin: true, uname: '树呆呆酱' } },
      hasAuthCookie: true,
    }).loggedIn,
    true,
  );
  assert.equal(
    evaluatePlatformAuthTruth('bilibili', {
      url: 'https://member.bilibili.com/platform/home',
      apiJson: { code: -101, message: '账号未登录', data: { isLogin: false } },
      hasAuthCookie: true,
    }).loggedIn,
    false,
  );

  assert.equal(
    evaluatePlatformAuthTruth('xiaohongshu', {
      url: 'https://creator.xiaohongshu.com/new/home',
      apiJson: { code: 0, success: true, data: { userId: '6352ca6e', userName: '树二' } },
      hasAuthCookie: true,
    }).loggedIn,
    true,
  );
  assert.equal(
    evaluatePlatformAuthTruth('xiaohongshu', {
      url: 'https://creator.xiaohongshu.com/new/home',
      apiJson: { code: -100, success: false, msg: '登录已过期' },
      hasAuthCookie: true,
    }).loggedIn,
    false,
  );

  // 快手创作者平台鉴权真值
  assert.equal(normalizePublisherPlatform('kuaishou'), 'kuaishou');
  assert.equal(
    evaluatePlatformAuthTruth('kuaishou', {
      url: 'https://cp.kuaishou.com/profile',
      apiJson: { result: 1, data: { userId: '888888', userName: '幸运呱游记' } },
      hasAuthCookie: true,
    }).loggedIn,
    true,
  );
  assert.equal(
    evaluatePlatformAuthTruth('kuaishou', {
      url: 'https://passport.kuaishou.com/pc/account/login/',
      bodyText: '扫码登录 快手APP扫一扫',
      hasAuthCookie: false,
    }).loggedIn,
    false,
  );
  assert.equal(
    evaluatePlatformAuthTruth('kuaishou', {
      url: 'https://cp.kuaishou.com/profile',
      apiJson: { result: 109, message: '登录失效' },
      hasAuthCookie: true,
    }).loggedIn,
    false,
  );
});

test('dedupeStorageCookies & summarizeSocialCookieTtl eliminate duplicate Bilibili cookies cleanly', () => {
  const now = 1_700_000_000_000;
  const duped = [
    { name: 'SESSDATA', domain: '.bilibili.com', path: '/', value: 'v1', expires: now / 1000 + 3600 * 10 },
    { name: 'SESSDATA', domain: '.bilibili.com', path: '/', value: 'v2', expires: now / 1000 + 3600 * 100 },
    { name: 'SESSDATA', domain: '.bilibili.com', path: '/', value: 'v2', expires: now / 1000 + 3600 * 100 },
    { name: 'DedeUserID', domain: '.bilibili.com', path: '/', value: '123', expires: now / 1000 + 3600 * 100 },
  ];
  const clean = dedupeStorageCookies(duped);
  assert.equal(clean.length, 2);
  assert.equal(clean.find((c) => c.name === 'SESSDATA')?.value, 'v2');

  const ttl = summarizeSocialCookieTtl('bilibili', { cookies: duped }, now);
  assert.equal(ttl.hasAuthCookie, true);
  assert.equal((ttl.summary.match(/SESSDATA=/g) || []).length, 1);
  assert.match(ttl.summary, /SESSDATA=100h/);
});

test('classifySocialPublishError separates auto-retryable transient faults from hard errors', () => {
  assert.deepEqual(
    {
      c: classifySocialPublishError(new Error('page.waitForTimeout: Target page, context or browser has been closed')).category,
      r: classifySocialPublishError(new Error('page.waitForTimeout: Target page, context or browser has been closed')).retryable,
    },
    { c: 'transient', r: true },
  );
  assert.equal(classifySocialPublishError(new Error('下载媒体失败 (HTTP 502): https://cos')).retryable, true);
  assert.equal(classifySocialPublishError(new Error('任务已取消')).retryable, false);
  assert.equal(classifySocialPublishError(new Error('等待B 站 UP 主发布安全验证超时（10 分钟）')).retryable, false);
  assert.equal(classifySocialPublishError(new Error('抖音发布页校验拦阻：请先设置封面')).retryable, false);
});

test('evaluateDouyinPostSubmit rejects login bounce, root URL, and draft redirect on publish_now (prevents Job #9 false positive)', () => {
  const loginBounce = evaluateDouyinPostSubmit(
    {
      url: 'https://creator.douyin.com/',
      bodyText: '抖音创作者服务平台 我是创作者 扫码登录',
    },
    { isDraft: false },
  );
  assert.equal(loginBounce.done, false);
  assert.equal(loginBounce.failed, true);

  const homeRedirect = evaluateDouyinPostSubmit(
    {
      url: 'https://creator.douyin.com/creator-micro/home',
      bodyText: '首页 粉丝 作品',
    },
    { isDraft: false },
  );
  assert.equal(homeRedirect.done, false);

  const draftRedirect = evaluateDouyinPostSubmit(
    {
      url: 'https://creator.douyin.com/creator-micro/content/draft',
      bodyText: '草稿箱',
    },
    { isDraft: false },
  );
  assert.equal(draftRedirect.done, false);
});

test('findMatchingDouyinWork confirms real newly published aweme_id and ignores old unrelated works', () => {
  const startedAt = 1_797_077_520_000;
  const works = [
    {
      aweme_id: '7629179942639349672',
      item_title: '#经典游戏 以前爱玩智龙迷城',
      desc: '宠物搭配',
      create_time: 1_776_306_877,
    },
    {
      aweme_id: '7718389208972365110',
      item_title: '高俅都堵门了，满星武松一拳直接逆转',
      desc: '眼看城墙只剩一丝血，最后 1 秒拖出满星武松清屏',
      create_time: 1_797_077_539,
    },
  ];

  const found = findMatchingDouyinWork(works, {
    titleText: '高俅都堵门了，满星武松一拳直接逆转',
    bodyText: '眼看城墙只剩一丝血',
    startedAtMs: startedAt,
  });
  assert.equal(found?.feed_id, '7718389208972365110');

  const missing = findMatchingDouyinWork(
    [works[0]],
    {
      titleText: '高俅空降梁山查KPI，宋江改PPT崩溃',
      bodyText: '古装职场微短剧',
      startedAtMs: startedAt,
    },
  );
  assert.equal(missing, null);
});

test('parseBilibiliVerifyResponse parses gaia-vgate sendMsg, validate is_valid=0, and error codes', () => {
  const sent = parseBilibiliVerifyResponse('https://api.bilibili.com/x/gaia-vgate/v1/sendMsg?csrf=abc', {
    code: 0,
    message: '0',
    data: { cooldown_time: 60 },
  });
  assert.equal(sent.code, 0);
  assert.equal(sent.isValid, true);
  assert.equal(sent.cooldownSec, 60);

  // B 站短信校验失败时外层仍返 code=0，但 data.is_valid=0，必须判定为失败！
  const wrongCode = parseBilibiliVerifyResponse('https://api.bilibili.com/x/gaia-vgate/v2/validate', {
    code: 0,
    message: '0',
    data: { is_valid: 0 },
  });
  assert.equal(wrongCode.code, -1);
  assert.equal(wrongCode.isValid, false);
  assert.match(wrongCode.message, /验证码/);

  const validCode = parseBilibiliVerifyResponse('https://api.bilibili.com/x/gaia-vgate/v2/validate', {
    code: 0,
    message: '0',
    data: { is_valid: 1 },
  });
  assert.equal(validCode.code, 0);
  assert.equal(validCode.isValid, true);

  const rateLimited = parseBilibiliVerifyResponse('https://api.bilibili.com/x/gaia-vgate/v1/sendMsg', {
    code: 140002,
    message: '短信发送已达今日上限',
  });
  assert.equal(rateLimited.code, 140002);
  assert.equal(rateLimited.isValid, false);
  assert.match(rateLimited.message, /今日上限/);
});

test('evaluateBilibiliPostSubmit catches cover/statement blockers, 601 captcha, API success, and avoids benign copy false positives', () => {
  // 真实复现 Job #22 根因 1 & 2：缺封面 / 缺创作声明的瞬时 Toast 拦截
  const missingCover = evaluateBilibiliPostSubmit({
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    bodyText: '基本设置 分区 游戏 标签 水浒 立即投稿',
    toasts: ['请先上传封面'],
  });
  assert.equal(missingCover.done, false);
  assert.equal(missingCover.failed, true);
  assert.match(missingCover.error, /请先上传封面/);

  const missingStatement = evaluateBilibiliPostSubmit({
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    bodyText: '基本设置 创作声明 分区 游戏 立即投稿',
    toasts: ['请添加创作声明'],
  });
  assert.equal(missingStatement.done, false);
  assert.equal(missingStatement.failed, true);
  assert.match(missingStatement.error, /请添加创作声明/);

  // 601 风控验证触发时必须走 needsSecurity 而非误报失败
  const needSms = evaluateBilibiliPostSubmit({
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    bodyText: '基本设置 立即投稿',
    apiCode: 601,
  });
  assert.equal(needSms.needsSecurity, true);
  assert.equal(needSms.failed, false);
  assert.equal(needSms.done, false);

  // 正常编辑页静态文案（含「可选择距离当前最早≥5分钟…」）不得误判报错
  const idleForm = evaluateBilibiliPostSubmit({
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    bodyText: '定时发布 (可选择距离当前最早≥5分钟/最晚≤15天的时间) 信息填完后，就可投稿！ 存草稿 立即投稿',
    toasts: [],
  });
  assert.equal(idleForm.failed, false);
  assert.equal(idleForm.done, false);

  // 真实接口返回 code=0 或成功页判定为成功
  const apiSucceeded = evaluateBilibiliPostSubmit({
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    bodyText: '提交中...',
    apiOk: true,
  });
  assert.equal(apiSucceeded.done, true);
  assert.equal(apiSucceeded.failed, false);

  // 掉线跳登录页必须 Fail-Closed
  const bounced = evaluateBilibiliPostSubmit({
    url: 'https://passport.bilibili.com/login',
    bodyText: '扫码登录 密码登录',
  });
  assert.equal(bounced.done, false);
  assert.equal(bounced.failed, true);
});

test('M2.2 自动首评文本清洗与回执格式化：草稿跳过、超长截断、审核中诚实提示', () => {
  assert.equal(buildAutoFirstCommentText({ pinned_comment: '微信搜《宋江别慌张》，口令 SONGJIANG666' }, true), '');
  assert.equal(buildAutoFirstCommentText({ pinned_comment: '   ' }, false), '');
  assert.equal(
    buildAutoFirstCommentText({ pinned_comment: '  微信搜《宋江别慌张》，口令 SONGJIANG666  ' }, false),
    '微信搜《宋江别慌张》，口令 SONGJIANG666',
  );
  const longText = '测'.repeat(300);
  const clamped = buildAutoFirstCommentText({ pinned_comment: longText }, false);
  assert.equal(clamped.length, 240);
  assert.ok(clamped.endsWith('...'));

  assert.equal(formatFirstCommentReceipt({ ok: true, pinned: true }), ' · 首评已自动发并置顶');
  assert.equal(formatFirstCommentReceipt({ ok: true, pinned: false }), ' · 首评已自动发出');
  assert.equal(
    formatFirstCommentReceipt({ ok: false, reason: '稿件审核中暂不可评' }),
    ' · 首评待补发(稿件审核中暂不可评)',
  );
  assert.equal(formatFirstCommentReceipt({ ok: false, skipped: true }), '');

  // 小红书默认禁用自动抢首评（防「AI托管笔记：发文/互动」风控），其他平台照常
  assert.equal(
    buildAutoFirstCommentText({ platform: 'xiaohongshu', pinned_comment: '欢迎在评论区交流阵容' }, false),
    '',
  );
  assert.equal(
    buildAutoFirstCommentText({ platform: 'douyin', pinned_comment: '欢迎在评论区交流阵容' }, false),
    '欢迎在评论区交流阵容',
  );

  // 小红书 tab_status=3 必须识别为「未通过」并附带 punish_reason，绝不误报「审核中」
  assert.deepEqual(
    resolveXhsPostStatus({ tab_status: 3, permission_msg: '', punish_reason: '笔记存在推广其他平台的内容' }),
    { statusLabel: '未通过', punishSummary: '笔记存在推广其他平台的内容' },
  );
  assert.deepEqual(
    resolveXhsPostStatus({ tab_status: 3, permission_msg: '仅自己可见', punish_reason: 'AI托管笔记' }),
    { statusLabel: '未通过·仅自己可见', punishSummary: 'AI托管笔记' },
  );
  assert.deepEqual(
    resolveXhsPostStatus({ tab_status: 1, permission_msg: '' }),
    { statusLabel: '已发布', punishSummary: '' },
  );
  assert.deepEqual(
    resolveXhsPostStatus({ tab_status: 2, permission_msg: '' }),
    { statusLabel: '审核中', punishSummary: '' },
  );
});

test('快手创作者回归防线：禁止误贴重复鉴权块触发 url is not defined，且全链路登录/评论契约安全', () => {
  const src = readAllMultiPlatformSources(import.meta.url);
  const passportChecks = src.match(/url\.includes\('passport\.kuaishou\.com'\)/g) || [];
  assert.equal(passportChecks.length, 1, 'evaluatePlatformAuthTruth 之外不得重复出现 passport.kuaishou.com 未定义 url 鉴权块');

  // 快手未登录态首页与扫码页真值校验
  assert.equal(
    evaluatePlatformAuthTruth('kuaishou', {
      url: 'https://cp.kuaishou.com/profile',
      bodyText: '快手创作者服务平台 立即登录 上传视频',
      hasAuthCookie: false,
    }).loggedIn,
    false,
  );
  assert.equal(
    evaluatePlatformAuthTruth('kuaishou', {
      url: 'https://cp.kuaishou.com/profile',
      bodyText: '快手APP，扫码登录 打开 快手APP 扫一扫登录',
      hasAuthCookie: false,
    }).loggedIn,
    false,
  );

  // 评论结果评估对 kuaishou 不得抛 ReferenceError
  assert.deepEqual(evaluatePlatformCommentApiResult('kuaishou', { result: 1 }), {
    decided: false,
    ok: false,
    reason: '',
  });

  // 快手鉴权必须使用 POST /rest/pc/authority/account/current（GET 会恒返回 result=10001）
  assert.match(
    src,
    /fetchAuthJson\('https:\/\/cp\.kuaishou\.com\/rest\/pc\/authority\/account\/current',\s*\{\s*method:\s*'POST',\s*body:\s*'\{\}'/s,
  );
  // 快手二维码截取必须过滤无 qr/scan 特征的已登录态装饰图，同时放行「快手APP，扫码验证」弹窗居中二维码
  assert.match(src, /hasQrAttr\s*=\s*\/qr\|scan\/i\.test/);
  assert.match(src, /inCenteredVerifyModal/);
  // 快手上传等待阶段（upload_wait）必须实时巡检「快手APP，扫码验证」弹窗并切入 awaiting_scan（根治 Job #141 卡 0% 4分钟超时）
  assert.match(src, /const uploadSec = await detectSecurityAcrossFrames\(page\)/);
  assert.match(src, /reuploadAfterVerifyDone/);
  assert.match(src, /hasQrModal/);
  // 快手首传必须清理 react-joyride-portal 新手引导蒙层，防止拦截文案框点击
  assert.match(src, /#react-joyride-portal/);
  // 快手按钮定位不得因内部纯 <span>发布</span> 误排主按钮，且必须先 scrollIntoView 滚入视口再测坐标点击
  assert.match(src, /best\.el\.scrollIntoView\(\{\s*block:\s*'center'/);
  // 国内五平台浏览器一律直连（--no-proxy-server），严禁走本机海外代理导致 cp-upload.kuaishouzt.com 15MB 分片卡死在 60%
  assert.match(src, /'--no-proxy-server'/);
  const runnerSrc = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '../runner.mjs'),
    'utf8',
  );
  assert.match(runnerSrc, /'--no-proxy-server'/);
});

test('快手发布页上传完成门禁、DIV主发布键筛选与提交后验真（根治 Job #135 与未传完早退）', () => {
  // 1) 上传 66% 时页面已出现「重新上传」与输入框，必须继续等待（绝不能提前放行）
  const uploadingState = evaluateKuaishouEditorReadiness({
    hasDesc: true,
    videoReady: false,
    uploadFinishApiOk: false,
    bodyText: '发布视频 作品描述 66% 上传中 重新上传 99% 发布 取消',
  });
  assert.equal(uploadingState.ready, false);
  assert.equal(uploadingState.failed, false);

  // 2) 上传完成后「上传中」消失、video 就绪（哪怕活动区仍保留 99%），应放行
  const readyState = evaluateKuaishouEditorReadiness({
    hasDesc: true,
    videoReady: true,
    uploadFinishApiOk: true,
    bodyText: '发布视频 作品描述 重新上传 99% 发布 取消',
  });
  assert.equal(readyState.ready, true);
  assert.equal(readyState.failed, false);

  // 3) 上传失败直接熔断
  const failedState = evaluateKuaishouEditorReadiness({
    hasDesc: true,
    videoReady: false,
    uploadFinishApiOk: false,
    bodyText: '视频上传失败，请检查网络后重试',
  });
  assert.equal(failedState.failed, true);

  // 4) 精准命中快手底部 `<div class="_button_3a3lq_1 _button-primary_3a3lq_60">发布</div>`，排除左侧「发布作品」与父容器「发布取消」
  const picked = pickKuaishouActionButtonCandidate(
    [
      { text: '发布作品', cls: 'publish-button', disabled: false, hasMatchingChild: false, y: 88, width: 184, height: 40 },
      { text: '发布取消', cls: '_edit-section-btns_ql0z6_118', disabled: false, hasMatchingChild: true, y: 1213, width: 627, height: 36 },
      { text: '发布', cls: '_button_3a3lq_1 _button-primary_3a3lq_60', disabled: false, hasMatchingChild: false, y: 1213, width: 96, height: 36 },
      { text: '取消', cls: '_button_3a3lq_1 _button-default_3a3lq_35', disabled: false, hasMatchingChild: false, y: 1213, width: 96, height: 36 },
    ],
    { isDraft: false },
  );
  assert.ok(picked);
  assert.equal(picked.text, '发布');
  assert.equal(picked.y, 1213);

  // 5) 提交后验真：退回登录页必判失败，跳转 /article/manage 或 API 成功判完成
  assert.equal(
    evaluateKuaishouPostSubmit({ url: 'https://passport.kuaishou.com/pc/account/login', bodyText: '' }).failed,
    true,
  );
  assert.equal(
    evaluateKuaishouPostSubmit({ url: 'https://cp.kuaishou.com/article/manage/video', bodyText: '作品管理' }).done,
    true,
  );
  assert.equal(
    evaluateKuaishouPostSubmit({ url: 'https://cp.kuaishou.com/article/publish/video', bodyText: '', apiOk: true }).done,
    true,
  );

  // 6) 快手官方硬限制最多 4 个 #话题，超出时自动裁剪到 4 个且保留末尾游戏名标签
  const ksFmt = formatPlatformCaption('kuaishou', '三秒清屏太爽了', [
    '强迫症舒适',
    '极度解压',
    '视觉享受',
    '水浒',
    '宋江别慌张',
  ]);
  assert.equal(ksFmt.tags.length, 4);
  assert.equal((ksFmt.body.match(/#[^\s#]+/g) || []).length, 4);
  assert.ok(ksFmt.body.includes('#宋江别慌张'), '裁剪快手超限标签时必须保留游戏名标签');
});

test('快手白屏防线（根治 Job #169）：禁止 el.remove() 撕裂 React Portal，纯 CSS 穿透屏蔽 + 白屏自愈判定', () => {
  const src = readAllMultiPlatformSources(import.meta.url);

  // 严禁在 dismissKuaishouOverlays 内对 React 管理的 Joyride Portal 调用 .remove()，避免 React unmount 抛 removeChild NotFoundError 引发右侧内容区白屏
  const fnMatch = src.match(/(?:export\s+)?async function dismissKuaishouOverlays\([\s\S]*?\n\}/);
  assert.ok(fnMatch, '应存在 dismissKuaishouOverlays 实现');
  assert.doesNotMatch(fnMatch[0], /\.remove\s*\(/);
  assert.match(KUAISHOU_JOYRIDE_SHIELD_CSS, /#react-joyride-portal/);
  assert.match(KUAISHOU_JOYRIDE_SHIELD_CSS, /pointer-events:\s*none\s*!important/);
  assert.match(src, /__ks_joyride_shield__/);

  // 复现 Job #169 白屏现场：左侧菜单与页脚版权仍在，但内容区无上传框也无描述框 -> 必须精准判白屏触发自动刷新恢复
  assert.equal(
    detectKuaishouBlankContentCrash({
      url: 'https://cp.kuaishou.com/article/publish/video',
      hasDesc: false,
      hasUploadInput: false,
      bodyText: '快手 创作者服务平台 发布作品 首页 内容管理 互动管理 数据中心 成长中心 创作服务 其他服务 www.kuaishou.com 2019-2026 All rights Reserved 京ICP备15023266号-136',
    }),
    true,
  );

  // 正常上传中/编辑器已就绪/初始上传页/登录页绝不误判为白屏
  assert.equal(
    detectKuaishouBlankContentCrash({
      url: 'https://cp.kuaishou.com/article/publish/video',
      hasDesc: true,
      hasUploadInput: false,
      bodyText: '发布视频 作品描述 发布',
    }),
    false,
  );
  assert.equal(
    detectKuaishouBlankContentCrash({
      url: 'https://cp.kuaishou.com/article/publish/video',
      hasDesc: false,
      hasUploadInput: true,
      bodyText: '上传视频 拖动视频到此处',
    }),
    false,
  );
  assert.equal(
    detectKuaishouBlankContentCrash({
      url: 'https://passport.kuaishou.com/pc/account/login',
      hasDesc: false,
      hasUploadInput: false,
      bodyText: '扫码登录',
    }),
    false,
  );
});

test('resolveKuaishouFeedsCount rejects promotional 610000 DOM spike and prefers API/synced count', () => {
  // 复现 2026-12-13 日志线上缺陷：首页横幅「61万作品激励」被误抓成 610000，而实际同步作品为 10 条
  assert.equal(
    resolveKuaishouFeedsCount({
      acctWorkCount: 0,
      coreWorkCount: 0,
      homeWorkCount: 0,
      photoListTotal: 0,
      domFeedsCount: 610000,
      syncedPostsCount: 10,
      syncIsComplete: false,
    }),
    10,
  );

  // 即使 photo/list 未返回，也不采信 >=10000 的无佐证 DOM 飙升
  assert.equal(
    resolveKuaishouFeedsCount({
      domFeedsCount: 610000,
      syncedPostsCount: 0,
    }),
    0,
  );

  // 有官方 API 计数或真实列表总数时正常采信
  assert.equal(
    resolveKuaishouFeedsCount({
      photoListTotal: 17,
      domFeedsCount: 610000,
      syncedPostsCount: 10,
      syncIsComplete: false,
    }),
    17,
  );

  // 全量同步完成时以实际全量条数为准
  assert.equal(
    resolveKuaishouFeedsCount({
      domFeedsCount: 25,
      syncedPostsCount: 14,
      syncIsComplete: true,
    }),
    14,
  );
});

test('extractKuaishouPhotoIdFromPayload and matchLatestKuaishouWork capture feedId accurately and Fail-Closed', () => {
  assert.equal(extractKuaishouPhotoIdFromPayload({ result: 1, data: { photoId: '3xnmw7way39ekqa' } }), '3xnmw7way39ekqa');
  assert.equal(extractKuaishouPhotoIdFromPayload({ result: 1, data: { work: { workId: '3xabc123' } } }), '3xabc123');
  assert.equal(extractKuaishouPhotoIdFromPayload({ result: 1, data: { photo: { photoId: '3xnested99' } } }), '3xnested99');
  assert.equal(extractKuaishouPhotoIdFromPayload({ result: 1, data: { id: 0 } }), '');

  const startedAt = 1797164400000;
  const works = [
    {
      photoId: '3xnmw7way39ekqa',
      caption: '夜宵摊打赌切水果！烈阳金刃一刀劈空果槽太爽了 #别捞水果',
      uploadTime: startedAt + 12_000,
    },
    {
      photoId: '3xoldwork111111',
      caption: '前天发的老视频',
      uploadTime: startedAt - 86_400_000,
    },
  ];

  const hit = matchLatestKuaishouWork(works, {
    publishStartedAt: startedAt,
    titleText: '夜宵摊打赌切水果！烈阳金刃一刀劈空果槽太爽了',
  });
  assert.equal(hit.feedId, '3xnmw7way39ekqa');

  // Fail-Closed：若列表中仅有 1 天前的旧视频，绝不误把旧视频 feedId 绑到刚发布的新任务上
  const miss = matchLatestKuaishouWork([works[1]], {
    publishStartedAt: startedAt,
    titleText: '刚发的全新视频',
  });
  assert.equal(miss.feedId, '');
});

test('multi-platform-publisher & platforms/*.mjs have zero undeclared identifiers (prevents split-module ReferenceError)', async () => {
  const tsMod = await import('typescript');
  const ts = tsMod.default || tsMod;
  const fsMod = await import('node:fs');
  const pathMod = await import('node:path');
  const runnerDir = pathMod.resolve(pathMod.dirname(new URL(import.meta.url).pathname), '..');
  const platDir = pathMod.join(runnerDir, 'platforms');
  const files = [
    pathMod.join(runnerDir, 'multi-platform-publisher.mjs'),
    ...fsMod.readdirSync(platDir).filter((f) => f.endsWith('.mjs')).map((f) => pathMod.join(platDir, f)),
  ];
  const program = ts.createProgram(files, {
    allowJs: true,
    checkJs: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    skipLibCheck: true,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  });
  const diags = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => [2304, 2552, 2305, 2662, 2663].includes(d.code))
    .map((d) => {
      const f = d.file ? pathMod.relative(runnerDir, d.file.fileName) : '';
      const line = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : 0;
      return `${f}:${line} TS${d.code}: ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
    });
  assert.deepEqual(diags, []);
});
