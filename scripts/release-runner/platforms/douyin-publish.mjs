/**
 * 抖音创作者平台（creator.douyin.com）全自动视频发布器。
 */
import {
  SOCIAL_PLATFORMS,
  clickFirstVisible,
  findFirstVisibleLocator,
  screenshotDataUrl,
  sleep,
} from './session-and-browser.mjs';
import {
  evaluateDouyinEditorReadiness,
  evaluateDouyinPostSubmit,
  findMatchingDouyinWork,
  splitDouyinCaptionAndTags,
} from './platform-parsers.mjs';
import { waitIfSecurityPrompt } from './security-verify.mjs';

export async function publishDouyinVideo(ctx) {
  const {
    platform = 'douyin',
    saved,
    accountKey,
    job,
    helpers,
    page,
    localFiles,
    titleText,
    cleanTags,
    isDraft,
    setStage,
    waitUploadInputOrRecover,
  } = ctx;
  let verifiedFeedId = '';
      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });

      setStage('upload_video');
      await helpers.reportProgress({ status: 'running', step_text: '正在向抖音上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      // 1) 多信号等待抖音跳转编辑页并完成上传（剥离页底常驻静态提示语，杜绝 3 分钟假超时）
      setStage('upload_wait');
      const editorDeadline = Date.now() + 180_000;
      let editorReady = false;
      let lastWaitReason = '等待抖音视频上传转码';
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const domState = await page
          .evaluate(() => {
            const bodyText = document.body?.innerText || '';
            const titleEl = document.querySelector('input[placeholder*="填写作品标题"], input[placeholder*="标题"]');
            const descEl = document.querySelector('.zone-container, [contenteditable="true"]');
            const vis = (el) => {
              if (!el) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            };
            const videoEl = document.querySelector('video');
            const videoLoaded = Boolean(
              videoEl &&
                ((videoEl.readyState || 0) >= 1 ||
                  Number(videoEl.duration || 0) > 0 ||
                  /^(https?:|blob:)/i.test(videoEl.currentSrc || videoEl.src || '')),
            );
            const pubBtn = [...document.querySelectorAll('button')].find(
              (b) => (b.textContent || '').trim() === '发布' && vis(b),
            );
            const pubEnabled = Boolean(
              pubBtn &&
                !pubBtn.disabled &&
                pubBtn.getAttribute('aria-disabled') !== 'true' &&
                !/disabled/i.test(String(pubBtn.className || '')),
            );
            return {
              bodyText,
              hasTitle: vis(titleEl),
              hasDesc: vis(descEl),
              hasReupload: /重新上传|更换视频/.test(bodyText),
              videoLoaded,
              pubEnabled,
            };
          })
          .catch(() => ({ bodyText: '', hasTitle: false, hasDesc: false, hasReupload: false, videoLoaded: false, pubEnabled: false }));

        const evalRes = evaluateDouyinEditorReadiness(domState);
        if (evalRes.failed) {
          throw new Error(`抖音视频上传校验未通过：${evalRes.reason}`);
        }
        if (evalRes.ready) {
          editorReady = true;
          break;
        }
        if (evalRes.reason) lastWaitReason = evalRes.reason;
        await sleep(1800);
      }
      if (!editorReady) throw new Error(`等待抖音视频上传转码超时（3 分钟 · 最后状态：${lastWaitReason}）`);

      // 2) 自动关闭抖音「视频预览功能 — 我知道了」等新手引导气泡，避免遮挡交互
      for (let i = 0; i < 3; i += 1) {
        const dismissed = await clickFirstVisible(page, [
          'button:has-text("我知道了")',
          { text: '我知道了', exact: true },
          'button:has-text("跳过")',
        ]);
        if (!dismissed) break;
        await sleep(350);
      }

      // 3) 填写标题 + 简介 + 原生 #话题 标签，并回读验真（绝不静默发空文案）
      setStage('fill_form');
      await helpers.reportProgress({ status: 'running', step_text: '视频上传完成，正在自动填写抖音标题与原生话题标签…' });
      const titleInput = page.locator('input[placeholder*="填写作品标题"], input[placeholder*="标题"]').first();
      if (!(await titleInput.isVisible().catch(() => false))) {
        throw new Error('抖音发布页未找到标题输入框');
      }
      await titleInput.click();
      await titleInput.fill(titleText);
      let actualTitle = await titleInput.inputValue().catch(() => '');
      if (!actualTitle.trim()) {
        await titleInput.click();
        await page.keyboard.press('Meta+A').catch(() => {});
        await page.keyboard.insertText(titleText);
        actualTitle = await titleInput.inputValue().catch(() => '');
      }
      if (!actualTitle.trim()) {
        throw new Error('抖音作品标题写入失败（回读为空）');
      }

      const { body: dyBody, nativeTags: dyTags } = splitDouyinCaptionAndTags(job.description, cleanTags, 5);
      const descEditor = page.locator('.zone-container, [contenteditable="true"]').first();
      if (await descEditor.isVisible().catch(() => false)) {
        await descEditor.click();
        await sleep(200);
        if (dyBody) {
          await page.keyboard.insertText(dyBody);
        }
        if (dyTags.length > 0) {
          if (dyBody) await page.keyboard.press('Enter');
          for (const tag of dyTags) {
            await page.keyboard.insertText(`#${tag}`);
            await sleep(400);
            await page.keyboard.press('Space');
            await sleep(220);
          }
        }
        // 关闭可能展开的话题联想浮层，避免挡住底部主按钮
        await page.keyboard.press('Escape').catch(() => {});
        await page.getByText('基础信息', { exact: true }).first().click().catch(() => {});
        await sleep(400);
        const actualDesc = await descEditor.evaluate((el) => (el.innerText || '').trim()).catch(() => '');
        if ((dyBody || dyTags.length > 0) && !actualDesc) {
          throw new Error('抖音作品简介/话题写入失败（回读为空）');
        }
      }

      // 4) 轻等视频首帧解码（最多 5 秒，确保默认封面帧就绪）
      const previewDeadline = Date.now() + 5000;
      while (Date.now() < previewDeadline) {
        const readyState = await page.evaluate(() => document.querySelector('video')?.readyState || 0).catch(() => 0);
        if (readyState >= 2) break;
        await sleep(500);
      }

      // 5) 监听抖音真实发布/存草稿接口回执 + 作品管理列表实证核验（彻底杜绝假阳性「已发表」）
      let dyApiOk = false;
      let dyApiError = '';
      let dyApiFeedId = '';
      let capturedWorkListItems = [];
      const dyPublishStartedAt = Date.now();
      const onDyResp = async (res) => {
        const u = res.url();
        if (u.includes('/janus/douyin/creator/pc/work_list') && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.aweme_list || j?.items || [];
            if (arr.length >= capturedWorkListItems.length) {
              capturedWorkListItems = arr;
            }
          } catch {}
          return;
        }
        if (res.request().method() !== 'POST') return;
        if (!/\/(?:web\/api\/media\/aweme\/create|aweme\/v1\/web\/create|creator.*\/(?:item\/create|publish|draft\/save))/i.test(u)) {
          return;
        }
        try {
          const j = await res.json();
          const code = j?.status_code ?? j?.code;
          if (code === 0 || j?.success === true) {
            dyApiOk = true;
            const fid = String(j?.aweme?.aweme_id || j?.aweme_id || j?.item_id || j?.data?.item_id || '').trim();
            if (fid) dyApiFeedId = fid;
          } else if (j?.status_msg || j?.message || j?.msg) {
            const msg = String(j.status_msg || j.message || j.msg);
            // 若接口返回需安全验证（弹窗已接管），交由 waitIfSecurityPrompt 处理，不提前报错
            if (!/验证|风控|verify|captcha/i.test(msg)) {
              dyApiError = msg;
            }
          }
        } catch {
          // ignore non-json response
        }
      };
      page.on('response', onDyResp);

      try {
        // 精准定位底部主「发布」或「暂存离开」按钮（绝不误点左侧导航栏「作品发布」）
        const exactPublishBtn = page.getByRole('button', { name: '发布', exact: true }).first();
        const actionBtn = isDraft
          ? page.locator('button:has-text("暂存离开"), button:has-text("存草稿")').first()
          : (await exactPublishBtn.isVisible().catch(() => false))
            ? exactPublishBtn
            : page.locator('button:has-text("发布")').filter({ hasNotText: '作品发布' }).last();
        if (!(await actionBtn.isVisible().catch(() => false))) {
          throw new Error(`未找到抖音「${isDraft ? '暂存离开/存草稿' : '发布'}」按钮`);
        }
        await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        setStage('submit_click');
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存抖音草稿并核验回执…' : '正在提交抖音作品发布并核验结果…',
        });
        await actionBtn.click();
        await sleep(1800);

        // 若弹出二次确认弹窗，安全确认
        if (isDraft) {
          await clickFirstVisible(page, [
            '.semi-modal button:has-text("确定")',
            '.semi-modal button:has-text("保存")',
            'button:has-text("确认离开")',
            'button:has-text("保存草稿")',
          ]);
        } else {
          await clickFirstVisible(page, [
            '.semi-modal button:has-text("继续发布")',
            '.semi-modal button:has-text("确认发布")',
            'button:has-text("仍要发布")',
          ]);
        }

        // 若触发抖音安全验证（含短信验证弹窗），自动切「使用原设备扫码」推送高清二维码，超时必 Fail-Closed
        setStage('security_verify');
        await waitIfSecurityPrompt(platform, page, helpers);

        // 6) 严格发布/存草稿后验真（最多 25 秒）：只认 API 成功回执、真实进入 /content/manage 或显式成功 Toast
        setStage('submit_verify');
        const submitDeadline = Date.now() + 25_000;
        let confirmed = false;
        while (Date.now() < submitDeadline) {
          const postState = await page
            .evaluate(() => ({
              url: location.href,
              bodyText: document.body?.innerText || '',
            }))
            .catch(() => ({ url: page.url(), bodyText: '' }));
          const check = evaluateDouyinPostSubmit(
            { ...postState, apiOk: dyApiOk, apiError: dyApiError },
            { isDraft },
          );
          if (check.needsSecurity) {
            await waitIfSecurityPrompt(platform, page, helpers);
            continue;
          }
          if (check.failed) {
            throw new Error(`抖音发布页校验拦阻：${check.error}`);
          }
          if (check.done) {
            confirmed = true;
            break;
          }
          await sleep(1500);
        }
        if (!confirmed) {
          throw new Error(
            `已点击抖音「${isDraft ? '暂存离开' : '发布'}」，但 25 秒内未检测到页面跳转或成功回执（可能触发风控、弹窗拦截或必填项校验），请查看现场截图`,
          );
        }

        // 7) 终极实证门禁（正式发布必查作品库）：在 /content/manage 真实拉取 work_list 确认刚发视频已入库，并立刻同步回大盘！
        if (!isDraft) {
          setStage('verify_douyin_work_list');
          await helpers.reportProgress({
            status: 'running',
            step_text: '正在抖音「作品管理」列表实证核验该视频已成功入库…',
          });
          let matchedWork = findMatchingDouyinWork(capturedWorkListItems, {
            titleText,
            bodyText: dyBody,
            startedAtMs: dyPublishStartedAt,
          });
          for (let attempt = 0; attempt < 2 && !matchedWork; attempt += 1) {
            capturedWorkListItems = [];
            await page
              .goto(SOCIAL_PLATFORMS.douyin.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
              .catch(() => {});
            await sleep(attempt === 0 ? 4000 : 4500);
            matchedWork = findMatchingDouyinWork(capturedWorkListItems, {
              titleText,
              bodyText: dyBody,
              startedAtMs: dyPublishStartedAt,
            });
          }
          if (matchedWork?.feed_id) {
            verifiedFeedId = matchedWork.feed_id;
          } else if (dyApiFeedId) {
            verifiedFeedId = dyApiFeedId;
          } else {
            throw new Error(
              '抖音「作品管理」列表中未查到刚刚提交的视频（疑似发布被风控静默拦截或登录态失效），已拒绝误标为「已发表」，请重试',
            );
          }

          // 立即同步最新抖音作品列表到经分，消除「数据待回流」等待期
          if (capturedWorkListItems.length > 0 && typeof helpers.pushAccountSync === 'function') {
            const freshPosts = capturedWorkListItems.slice(0, 20).map((it) => {
              const st = it.statistics || {};
              const desc = String(it.desc || '').trim();
              const t = String(it.item_title || '').trim() || desc.split(/\r?\n/)[0].slice(0, 48);
              const statusObj = it.status || {};
              const statusLabel =
                statusObj.in_reviewing || (statusObj.reviewed === false && statusObj.self_see === true)
                  ? '审核中'
                  : statusObj.is_prohibited
                    ? '未通过'
                    : statusObj.is_private
                      ? '仅自己可见'
                      : '已发布';
              const ct = Number(it.create_time || 0);
              return {
                feed_id: String(it.aweme_id || it.item_id || ''),
                title: t,
                description: desc,
                create_time: ct > 1e12 ? ct : ct * 1000,
                status_label: statusLabel,
                play_count: Number(st.play_count || 0),
                like_count: Number(st.digg_count || 0),
                comment_count: Number(st.comment_count || 0),
                forward_count: Number(st.share_count || st.forward_count || 0),
                fav_count: Number(st.collect_count || 0),
                cover_url: String(it.video?.cover?.url_list?.[0] || ''),
              };
            });
            await helpers
              .pushAccountSync({
                platform: 'douyin',
                account_key: accountKey,
                nickname: saved.nickname || '抖音创作者',
                session_alive: true,
                recent_posts: freshPosts,
                sync_is_complete: false,
              })
              .catch(() => {});
          }
        }
      } finally {
        page.off('response', onDyResp);
      }
  return { verifiedFeedId };
}
