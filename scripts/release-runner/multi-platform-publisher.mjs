/**
 * 多平台（抖音 / 快手 / 小红书 / B站）创作者后台统一编排入口与向后兼容门面。
 *
 * 模块化拆分目录：`scripts/release-runner/platforms/`
 *   - session-and-browser.mjs   持久化会话/Cookie/Playwright 上下文/QR/下载/文件控件
 *   - platform-parsers.mjs      各平台纯函数规则与接口响应判定器
 *   - security-verify.mjs       短信/扫码/滑块人工接力验证模块
 *   - account-auth-stats.mjs    登录态真值鉴权、扫码绑定、数据回流与保活轮询
 *   - douyin-publish.mjs        抖音发布器
 *   - kuaishou-publish.mjs      快手发布器
 *   - xiaohongshu-publish.mjs   小红书视频/多图图文发布器
 *   - bilibili-publish.mjs      B站投稿发布器（含双比例封面处理）
 *   - auto-first-comment.mjs    发布后自动首评与置顶
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withSocialProfileLock } from './social-profile-lock.mjs';
import {
  SOCIAL_PLATFORMS,
  cleanSocialAccountKey,
  createSocialContext,
  downloadMediaToTemp,
  formatPlatformCaption,
  loadSocialSession,
  normalizePublisherPlatform,
  sanitizePlatformTitle,
  saveSocialSession,
  screenshotDataUrl,
  sleep,
  waitForFileInputAcrossFrames,
} from './platforms/session-and-browser.mjs';
import {
  checkPlatformLoggedIn,
  classifySocialPublishError,
  waitForPlatformQrLogin,
} from './platforms/account-auth-stats.mjs';
import { publishDouyinVideo } from './platforms/douyin-publish.mjs';
import { publishKuaishouVideo } from './platforms/kuaishou-publish.mjs';
import { publishXiaohongshuContent } from './platforms/xiaohongshu-publish.mjs';
import { publishBilibiliVideo } from './platforms/bilibili-publish.mjs';
import {
  buildAutoFirstCommentText,
  formatFirstCommentReceipt,
  tryPostAutoFirstComment,
} from './platforms/auto-first-comment.mjs';

export * from './platforms/session-and-browser.mjs';
export * from './platforms/platform-parsers.mjs';
export * from './platforms/security-verify.mjs';
export * from './platforms/account-auth-stats.mjs';
export * from './platforms/douyin-publish.mjs';
export * from './platforms/kuaishou-publish.mjs';
export * from './platforms/xiaohongshu-publish.mjs';
export * from './platforms/bilibili-publish.mjs';
export * from './platforms/auto-first-comment.mjs';

/**
 * 执行抖音 / 快手 / 小红书 / B 站自动上传与发布任务（支持视频 + 小红书多图图文）：
 * - 全平台统一单一持久化设备指纹 Profile（杜绝会话自毁）；
 * - 服务端真鉴权 + 断点续传式就地扫码续期（登录过期不再炸任务，扫码后自动无缝继续上传发布！）。
 */
export async function runSocialPublishJob(browser, job, helpers) {
  const platform = normalizePublisherPlatform(job.platform);
  const meta = SOCIAL_PLATFORMS[platform];
  if (!meta) throw new Error(`不支持的平台: ${job.platform}`);

  const accountKey = cleanSocialAccountKey(platform, job.account_key);

  return withSocialProfileLock(platform, accountKey, async () => {
    const saved = loadSocialSession(platform, accountKey);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `luckygua_${platform}_${job.id}_`));
    const context = await createSocialContext(browser, saved, {
      platform,
      accountKey,
      persistent: true,
    });
    const page = context.pages()[0] || (await context.newPage());

    let stage = 'init';
    let authRecovered = false;
    const setStage = (next) => {
      stage = next;
    };

    const ensureLoggedInAndReadyOnPublishPage = async () => {
      stage = 'auth_check';
      const chk = await checkPlatformLoggedIn(platform, page, context);
      if (chk.loggedIn) return chk;

      await helpers.pushAccountSync({
        platform,
        account_key: accountKey,
        session_alive: false,
        last_error: chk.reason || `${meta.label}登录态已失效，等待扫码续期`,
      });

      stage = 'in_flight_auth_recovery';
      await waitForPlatformQrLogin(platform, page, context, accountKey, helpers, {
        purpose: 'publish_renew',
        navigateToLoginIfNeeded: true,
      });
      authRecovered = true;

      stage = 'return_to_publish_page';
      await helpers.reportProgress({
        status: 'running',
        step_text: `✅ ${meta.label}续期完成，正在重新打开发布台继续上传…`,
      });
      await page.goto(meta.publishUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      await sleep(3500);

      const recheck = await checkPlatformLoggedIn(platform, page, context);
      if (!recheck.loggedIn) {
        throw new Error(`${meta.label}扫码续期后仍未通过服务端鉴权：${recheck.reason || '请重试'}`);
      }
      return recheck;
    };

    const waitUploadInputOrRecover = async (preferAccept, opts = {}) => {
      stage = 'locate_upload_input';
      let found = await waitForFileInputAcrossFrames(page, preferAccept, opts);
      if (found) return found;

      const lateAuth = await checkPlatformLoggedIn(platform, page, context);
      if (!lateAuth.loggedIn && !authRecovered) {
        await ensureLoggedInAndReadyOnPublishPage();
        if (opts.onRetry) await opts.onRetry().catch(() => {});
        found = await waitForFileInputAcrossFrames(page, preferAccept, opts);
        if (found) return found;
      }

      throw new Error(
        `未在${meta.label}发布页找到上传控件（url=${page.url()} · 鉴权=${lateAuth.loggedIn ? '已登录' : lateAuth.reason || '未登录'}）`,
      );
    };

    try {
      const mediaType = job.media_type === 'images' ? 'images' : 'video';
      const localFiles = [];

      if (mediaType === 'images') {
        const urls = Array.isArray(job.image_urls) ? job.image_urls.filter(Boolean) : [];
        if (!urls.length) throw new Error('图文任务缺少 image_urls');
        stage = 'download_images';
        await helpers.reportProgress({
          status: 'running',
          step_text: `正在从 CDN 下载 ${urls.length} 张高清精排图…`,
          result_screenshot_data_url: '',
          qr_image_data_url: '',
          scan_hint: '',
          error_message: '',
        });
        for (let i = 0; i < urls.length; i += 1) {
          const ext = urls[i].toLowerCase().includes('.png') ? 'png' : 'jpg';
          const f = await downloadMediaToTemp(urls[i], tmpDir, `img_${String(i + 1).padStart(2, '0')}.${ext}`);
          localFiles.push(f);
        }
      } else {
        if (!job.video_url) throw new Error('视频任务缺少 video_url');
        stage = 'download_video';
        await helpers.reportProgress({
          status: 'running',
          step_text: `正在从 CDN 下载 1080p 成片准备上传至${meta.label}…`,
          result_screenshot_data_url: '',
          qr_image_data_url: '',
          scan_hint: '',
          error_message: '',
        });
        const videoFile = await downloadMediaToTemp(job.video_url, tmpDir, 'video_1080p.mp4');
        localFiles.push(videoFile);
      }

      stage = 'open_publish_page';
      await helpers.reportProgress({
        status: 'running',
        step_text: `正在打开${meta.label}创作者发布台并核验真实登录态…`,
      });
      await page.goto(meta.publishUrl, { waitUntil: 'domcontentloaded', timeout: 35_000 });
      await sleep(3500);

      await ensureLoggedInAndReadyOnPublishPage();

      const titleText = sanitizePlatformTitle(platform, job.short_title || job.description);
      const { body: fullBody, tags: cleanTags } = formatPlatformCaption(platform, job.description, job.tags);
      const isDraft = job.publish_mode === 'draft';
      let verifiedFeedId = '';
      let verifiedBiliAid = 0;
      let verifiedXhsXsecToken = '';
      let verifiedXhsXsecSource = '';

      const publishCtx = {
        saved,
        accountKey,
        job,
        helpers,
        page,
        tmpDir,
        mediaType,
        localFiles,
        titleText,
        fullBody,
        cleanTags,
        isDraft,
        setStage,
        waitUploadInputOrRecover,
      };

      if (platform === 'douyin') {
        const res = await publishDouyinVideo(publishCtx);
        verifiedFeedId = res.verifiedFeedId || '';
      } else if (platform === 'kuaishou') {
        const res = await publishKuaishouVideo(publishCtx);
        verifiedFeedId = res.verifiedFeedId || '';
      } else if (platform === 'xiaohongshu') {
        const res = await publishXiaohongshuContent(publishCtx);
        verifiedFeedId = res.verifiedFeedId || '';
        verifiedXhsXsecToken = res.verifiedXhsXsecToken || '';
        verifiedXhsXsecSource = res.verifiedXhsXsecSource || '';
      } else if (platform === 'bilibili') {
        const res = await publishBilibiliVideo(publishCtx);
        verifiedFeedId = res.verifiedFeedId || '';
        verifiedBiliAid = res.verifiedBiliAid || 0;
      }

      const storageState = await context.storageState();
      saveSocialSession(platform, accountKey, { storageState });
      const proofShot = await screenshotDataUrl(page, { quality: 72 });
      const autoCommentText = buildAutoFirstCommentText(job, isDraft);
      let commentReceipt = '';
      if (autoCommentText) {
        await helpers
          .reportProgress({
            step_text: `作品已发布，正在自动补发 ${meta.label} 引导首评...`,
          })
          .catch(() => {});
        const commentRes = await tryPostAutoFirstComment({
          platform,
          context,
          page,
          feedId: verifiedFeedId,
          biliAid: verifiedBiliAid,
          titleText,
          bodyText: fullBody,
          xhsXsecToken: verifiedXhsXsecToken,
          xhsXsecSource: verifiedXhsXsecSource,
          commentText: autoCommentText,
        });
        console.log(
          `[first-comment][${platform}] job=${job.id} feed=${verifiedFeedId || '-'} ok=${commentRes.ok} skipped=${Boolean(commentRes.skipped)} pinned=${Boolean(commentRes.pinned)} api=${commentRes.apiUrl || '-'} reason=${commentRes.reason || '-'}`,
        );
        commentReceipt = formatFirstCommentReceipt(commentRes);
      }
      const modeLabel = isDraft ? '已自动存入草稿箱' : '已自动提交发布';
      await helpers.reportProgress({
        status: 'succeeded',
        step_text: `✅ ${meta.label}${modeLabel}（${titleText}${verifiedFeedId ? ` · id=${verifiedFeedId}` : ''}${commentReceipt}）`,
        published_feed_id: verifiedFeedId || undefined,
        result_screenshot_data_url: proofShot,
        qr_image_data_url: '',
        scan_hint: '',
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const cls = classifySocialPublishError(err);
      const enrichedMsg =
        cls.category === 'cancelled'
          ? rawMsg
          : rawMsg.includes('stage=')
            ? rawMsg
            : `${rawMsg} [stage=${stage}]`;
      const failShot = await screenshotDataUrl(page, { quality: 65 }).catch(() => '');
      if (failShot && !cls.retryable && cls.category !== 'cancelled') {
        await helpers
          .reportProgress({
            status: 'failed',
            step_text: `执行失败：${enrichedMsg.slice(0, 180)}`,
            error_message: enrichedMsg,
            result_screenshot_data_url: failShot,
          })
          .catch(() => {});
      }
      if (err instanceof Error) {
        err.message = enrichedMsg;
        err.failScreenshot = failShot;
        throw err;
      }
      const wrapped = new Error(enrichedMsg);
      wrapped.failScreenshot = failShot;
      throw wrapped;
    } finally {
      await context.close().catch(() => {});
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
}
