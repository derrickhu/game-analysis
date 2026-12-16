/**
 * 快手创作者服务平台（cp.kuaishou.com）全自动视频发布器。
 */
import {
  SOCIAL_PLATFORMS,
  clickFirstVisible,
  screenshotDataUrl,
  sleep,
} from './session-and-browser.mjs';
import {
  KUAISHOU_JOYRIDE_SHIELD_CSS,
  detectKuaishouBlankContentCrash,
  evaluateKuaishouEditorReadiness,
  evaluateKuaishouPostSubmit,
  extractKuaishouPhotoIdFromPayload,
  matchLatestKuaishouWork,
  pickKuaishouActionButtonCandidate,
} from './platform-parsers.mjs';
import { detectSecurityAcrossFrames, waitIfSecurityPrompt } from './security-verify.mjs';

export async function dismissKuaishouOverlays(page) {
  for (let step = 0; step < 5; step += 1) {
    const clicked = await clickFirstVisible(page, [
      '#react-joyride-portal [data-action="skip"]',
      '#react-joyride-portal [data-action="close"]',
      '#react-joyride-portal [aria-label="Close"]',
      '#react-joyride-portal [aria-label="Skip"]',
      '#react-joyride-portal button:has-text("跳过")',
      '#react-joyride-portal button:has-text("我知道了")',
      '#react-joyride-portal button:has-text("关闭")',
      '#react-joyride-portal button:has-text("完成")',
      '#react-joyride-portal button:has-text("下一步")',
      'div[role="dialog"] button:has-text("我知道了")',
      '.ant-modal button:has-text("我知道了")',
    ]);
    if (!clicked) break;
    await sleep(250);
  }
  await page
    .evaluate((cssText) => {
      let styleEl = document.getElementById('__ks_joyride_shield__');
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = '__ks_joyride_shield__';
        (document.head || document.documentElement).appendChild(styleEl);
      }
      if (styleEl.textContent !== cssText) styleEl.textContent = cssText;
    }, KUAISHOU_JOYRIDE_SHIELD_CSS)
    .catch(() => {});
}


export async function publishKuaishouVideo(ctx) {
  const {
    platform = 'kuaishou',
    saved,
    accountKey,
    helpers,
    page,
    localFiles,
    titleText,
    fullBody,
    isDraft,
    setStage,
    waitUploadInputOrRecover,
  } = ctx;
  let verifiedFeedId = '';
      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
      setStage('upload_video');
      await helpers.reportProgress({ status: 'running', step_text: '正在向快手创作者平台上传 1080p 视频…' });

      let ksUploadFinishApiOk = false;
      let ksFragmentsDone = 0;
      let ksApiOk = false;
      let ksApiError = '';
      let ksPhotoId = '';
      let ksManageWorks = [];
      const ksPublishStartedAt = Date.now();
      const onKsResp = async (res) => {
        const u = res.url();
        if (/\/rest\/cp\/works\/.*\/photo\/list/i.test(u) && res.status() === 200) {
          try {
            const j = await res.json();
            const arr = j?.data?.list || j?.data?.works || j?.list || [];
            if (Array.isArray(arr) && arr.length >= ksManageWorks.length) {
              ksManageWorks = arr;
            }
          } catch {}
          return;
        }
        if (res.request().method() !== 'POST') return;
        if (res.status() === 200 && /\/api\/upload\/fragment/i.test(u)) {
          ksFragmentsDone += 1;
          return;
        }
        if (
          res.status() === 200 &&
          /\/api\/upload\/complete|\/rest\/cp\/works\/.*\/upload\/(?:isolation\/)?finish/i.test(u)
        ) {
          ksUploadFinishApiOk = true;
          return;
        }
        if (!/\/rest\/cp\/works\/.*(?:submit|publish|create|draft|save)/i.test(u)) return;
        if (/\/(?:cover\/edit\/recommend|upload\/|tips\/|config|publish\/time)/i.test(u)) return;
        try {
          const j = await res.json();
          const rc = Number(j?.result ?? j?.code ?? -1);
          if (rc === 1 || rc === 0 || j?.success === true) {
            ksApiOk = true;
            const pid = extractKuaishouPhotoIdFromPayload(j);
            if (pid) ksPhotoId = pid;
          } else {
            const msg = String(j?.message || j?.error_msg || j?.msg || `result=${rc}`);
            if (!/验证|风控|captcha/i.test(msg)) ksApiError = msg;
          }
        } catch {}
      };
      page.on('response', onKsResp);

      try {
        const ksCaption = [titleText, fullBody].filter(Boolean).join('\n').trim().slice(0, 500);
        let ksFormFilled = false;
        for (let ksAttempt = 0; ksAttempt < 2 && !ksFormFilled; ksAttempt += 1) {
          let activeInput = found.input;
          if (ksAttempt > 0) {
            setStage('recover_blank_page');
            await helpers
              .reportProgress({
                status: 'running',
                step_text: '快手发布页出现白屏或表单异常卸载，正在自动刷新发布页并重新上传恢复…',
              })
              .catch(() => {});
            ksUploadFinishApiOk = false;
            ksFragmentsDone = 0;
            await page
              .goto(SOCIAL_PLATFORMS.kuaishou.publishUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })
              .catch(() => {});
            await sleep(1800);
            const refound = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
            activeInput = refound.input;
          }

          // 预注入纯 CSS 引导屏蔽层（不破坏 React DOM 树），防止上传期/填表期弹窗遮挡
          await dismissKuaishouOverlays(page);
          setStage('upload_video');
          await activeInput.setInputFiles(localFiles[0]);

          // 1) 严格等待视频真实上传完成（<video> 预览就绪或 finish API 200，且页面不再显示「上传中」），
          //    同步巡检「快手APP，扫码验证」等上传期风控弹窗（根治 Job #141 在 0% 被弹窗卡死 4 分钟超时）并实时汇报耗时与分片进度
          setStage('upload_wait');
          let uploadStartedAt = Date.now();
          let editorDeadline = uploadStartedAt + 240_000;
          let ksEditorReady = false;
          let lastProgressReported = '';
          let lastProgressAt = 0;
          let postVerifyAt = 0;
          let reuploadAfterVerifyDone = false;
          let blankCrashCount = 0;
          while (Date.now() < editorDeadline) {
            if (await helpers.isCancelled()) throw new Error('任务已取消');

            // 关键防线：快手会在上传 0% 瞬间弹出「快手APP，扫码验证」并锁死上传，必须立刻截码推给 GameOS 扫码放行！
            const uploadSec = await detectSecurityAcrossFrames(page);
            if (uploadSec.matched) {
              const passed = await waitIfSecurityPrompt(platform, page, helpers, {
                resumeStepText: '快手扫码验证已通过，正在继续直连上传 1080p 视频…',
              });
              if (passed) {
                postVerifyAt = Date.now();
                uploadStartedAt = postVerifyAt;
                editorDeadline = postVerifyAt + 240_000;
                lastProgressReported = '';
                lastProgressAt = 0;
              }
              continue;
            }

            const domState = await page
              .evaluate(() => {
                const txt = document.body?.innerText || '';
                const descEl = document.querySelector(
                  '#work-description-edit, [contenteditable="true"], textarea[placeholder*="描述"], textarea[placeholder*="作品"]',
                );
                const vis = (el) => {
                  if (!el) return false;
                  const r = el.getBoundingClientRect();
                  return r.width > 20 && r.height > 15;
                };
                const video = document.querySelector('video');
                const videoReady = Boolean(
                  video && (video.readyState >= 2 || (video.currentSrc && video.duration > 0)),
                );
                const hasUploadInput = Boolean(document.querySelector('input[type="file"]'));
                const pctMatch = txt.match(/(\d{1,3}%)\s*\n?\s*video_[^\n]*\s*\n?\s*上传中/);
                return {
                  url: location.href,
                  hasDesc: vis(descEl),
                  hasUploadInput,
                  videoReady,
                  bodyText: txt,
                  uploadPct: pctMatch ? pctMatch[1] : '',
                };
              })
              .catch(() => ({
                url: page.url(),
                hasDesc: false,
                hasUploadInput: false,
                videoReady: false,
                bodyText: '',
                uploadPct: '',
              }));

            if (detectKuaishouBlankContentCrash(domState)) {
              blankCrashCount += 1;
              if (blankCrashCount >= 3) break; // 连续 4.5s 确认白屏，立刻跳出进入自愈刷新重试
            } else {
              blankCrashCount = 0;
            }

            const check = evaluateKuaishouEditorReadiness({
              ...domState,
              uploadFinishApiOk: ksUploadFinishApiOk,
            });
            if (check.failed) throw new Error(`快手视频上传失败：${check.reason}`);
            if (check.ready) {
              ksEditorReady = true;
              break;
            }

            // 若扫码验证放行后，原 0% 上传任务被快手前端挂起超过 18 秒无分片推进，自动触发一次重新选文件恢复上传
            if (
              postVerifyAt > 0 &&
              !reuploadAfterVerifyDone &&
              ksFragmentsDone === 0 &&
              (!domState.uploadPct || domState.uploadPct === '0%') &&
              Date.now() - postVerifyAt >= 18_000
            ) {
              reuploadAfterVerifyDone = true;
              await helpers
                .reportProgress({
                  status: 'running',
                  step_text: '快手扫码验证已放行，正在重新触发 1080p 视频直连上传…',
                })
                .catch(() => {});
              try {
                const retryInput = page.locator('input[type="file"]').first();
                if ((await retryInput.count()) > 0) {
                  await retryInput.setInputFiles(localFiles[0]);
                }
              } catch {}
              uploadStartedAt = Date.now();
              editorDeadline = uploadStartedAt + 240_000;
              lastProgressReported = '';
              lastProgressAt = 0;
              await sleep(1500);
              continue;
            }

            const elapsedSec = Math.max(1, Math.round((Date.now() - uploadStartedAt) / 1000));
            const progHint = domState.uploadPct
              ? `正在向快手创作者平台直连上传 1080p 视频（${domState.uploadPct}${ksFragmentsDone > 0 ? ` · 已完成 ${ksFragmentsDone} 分片` : ''} · 已耗时 ${elapsedSec}s）…`
              : ksFragmentsDone > 0
                ? `正在向快手创作者平台直连上传 1080p 视频（已完成 ${ksFragmentsDone} 分片，等待转码就绪 · 已耗时 ${elapsedSec}s）…`
                : '';
            if (progHint && (progHint !== lastProgressReported || Date.now() - lastProgressAt >= 10_000)) {
              lastProgressReported = progHint;
              lastProgressAt = Date.now();
              await helpers.reportProgress({ status: 'running', step_text: progHint }).catch(() => {});
            }
            await sleep(1500);
          }

          if (!ksEditorReady) {
            if (blankCrashCount >= 3 && ksAttempt === 0) continue;
            throw new Error(
              blankCrashCount >= 3
                ? '快手发布页多次发生白屏崩溃，已中止上传，请稍后重试'
                : '等待快手视频上传转码超时（4 分钟）',
            );
          }

          // 额外缓冲 1.5 秒让封面帧推荐接口就绪，并确保纯 CSS 遮罩屏蔽生效（绝不 remove React 节点）
          await sleep(1500);
          await dismissKuaishouOverlays(page);

          setStage('fill_form');
          await helpers.reportProgress({
            status: 'running',
            step_text: '视频上传完成，正在自动填写快手作品文案与话题…',
          });
          const ksEditor = page
            .locator('#work-description-edit, [contenteditable="true"], textarea[placeholder*="描述"], textarea[placeholder*="作品"]')
            .first();
          const editorStillVisible = await ksEditor.isVisible().catch(() => false);
          if (!editorStillVisible) {
            if (ksAttempt === 0) continue;
            throw new Error('快手发布页未找到作品描述输入框 (#work-description-edit)');
          }
          await ksEditor.scrollIntoViewIfNeeded().catch(() => {});
          await dismissKuaishouOverlays(page);
          let clickedEditor = false;
          try {
            await ksEditor.click({ timeout: 6000 });
            clickedEditor = true;
          } catch {
            await dismissKuaishouOverlays(page);
            if (await ksEditor.isVisible().catch(() => false)) {
              await ksEditor.click({ force: true, timeout: 6000 });
              clickedEditor = true;
            }
          }
          if (!clickedEditor) {
            if (ksAttempt === 0) continue;
            throw new Error('快手作品描述输入框不可点击或页面已白屏，已中止本次发布');
          }
          await sleep(200);
          await page.keyboard.press('Meta+A').catch(() => {});
          await page.keyboard.press('Backspace').catch(() => {});
          await page.keyboard.insertText(ksCaption);
          await sleep(350);
          await page.keyboard.press('Escape').catch(() => {});
          const actualKsDesc = await ksEditor
            .evaluate((el) => (el.innerText || el.value || '').trim())
            .catch(() => '');
          if (ksCaption && !actualKsDesc) {
            if (ksAttempt === 0) continue;
            throw new Error('快手作品描述写入失败（回读为空）');
          }
          ksFormFilled = true;
        }

        // 2) 精准定位并把底部主「发布」DIV（实测为 `<div class="_button_3a3lq_1 _button-primary_3a3lq_60"><span>发布</span></div>`）滚入视口再点击！
        // 注意：快手内容区在独立滚动容器内，window.scrollTo 滚不动，必须直接对命中的按钮元素调 scrollIntoView({ block: 'center' }) 后再重测坐标点击！
        await dismissKuaishouOverlays(page);

        const pickedBtn = await page
          .evaluate((draftMode) => {
            const targetRe = draftMode
              ? /^(存草稿|保存草稿|暂存草稿|暂存离开)$/
              : /^(发布|立即发布)$/;
            const all = document.querySelectorAll(
              'button, [role="button"], div[class*="button"], div[class*="btn"]',
            );
            const candidates = [];
            for (const el of all) {
              const t = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
              if (!targetRe.test(t)) continue;
              const style = window.getComputedStyle(el);
              if (style.display === 'none' || style.visibility === 'hidden') continue;
              const r = el.getBoundingClientRect();
              if (r.width < 30 || r.height < 20) continue;
              // 仅排除外层多按钮容器（如含子 button/div[class*="button"]），绝不误排内部纯文本 <span>发布</span>！
              const hasNestedBtn = Boolean(
                el.querySelector('button, [role="button"], div[class*="button"], div[class*="btn"]'),
              );
              if (hasNestedBtn) continue;
              const cls = String(el.className || '');
              const disabled =
                Boolean(el.disabled) ||
                el.getAttribute('aria-disabled') === 'true' ||
                /\bdisabled\b|is-disabled/i.test(cls);
              if (disabled) continue;
              candidates.push({ el, text: t, cls, y: r.top });
            }
            if (!candidates.length) return null;
            candidates.sort((a, b) => {
              const aPri = /primary/i.test(a.cls) ? 1 : 0;
              const bPri = /primary/i.test(b.cls) ? 1 : 0;
              if (bPri !== aPri) return bPri - aPri;
              return b.y - a.y;
            });
            const best = candidates[0];
            best.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
            const nr = best.el.getBoundingClientRect();
            return {
              text: best.text,
              cls: best.cls,
              x: nr.left,
              y: nr.top,
              width: nr.width,
              height: nr.height,
              cx: nr.left + nr.width / 2,
              cy: nr.top + nr.height / 2,
            };
          }, isDraft)
          .catch(() => null);

        if (!pickedBtn) {
          throw new Error(
            isDraft
              ? '快手网页端视频发布页不支持单独存草稿，请切换为「立即发布」模式'
              : '未找到快手底部可点击的「发布」按钮（已排除左侧导航「发布作品」）',
          );
        }
        await sleep(300);
        await dismissKuaishouOverlays(page);

        setStage('submit_click');
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存快手草稿…' : '正在提交快手正式发布并核验回执…',
        });
        await page.mouse.click(pickedBtn.cx, pickedBtn.cy);
        await sleep(2500);

        await clickFirstVisible(page, [
          'div[role="dialog"] button:has-text("确认发布")',
          'div[role="dialog"] button:has-text("继续发布")',
          'div[role="dialog"] button:has-text("确定")',
        ]);

        setStage('security_verify');
        await waitIfSecurityPrompt(platform, page, helpers);

        setStage('submit_verify');
        const verifyDeadline = Date.now() + 25_000;
        let confirmed = ksApiOk;
        while (Date.now() < verifyDeadline && !confirmed) {
          const postState = await page
            .evaluate(() => ({
              url: location.href,
              bodyText: (document.body?.innerText || '').slice(0, 1600),
            }))
            .catch(() => ({ url: page.url(), bodyText: '' }));
          const check = evaluateKuaishouPostSubmit(
            { ...postState, apiOk: ksApiOk, apiError: ksApiError },
            { isDraft },
          );
          if (check.needsSecurity) {
            await waitIfSecurityPrompt(platform, page, helpers);
            continue;
          }
          if (check.failed) {
            throw new Error(`快手发布页校验拦阻：${check.error}`);
          }
          if (check.done) {
            confirmed = true;
            break;
          }
          await sleep(1200);
        }
        if (ksApiError) throw new Error(`快手发布接口返回拒绝：${ksApiError}`);
        if (!confirmed) {
          throw new Error('快手点击发布后 25 秒内未收到成功回执或跳转作品管理页，已拒绝误标成功，请检查截图');
        }
        if (ksPhotoId) verifiedFeedId = ksPhotoId;

        // 3) 正式发布后进入作品管理页核验并立即回流最新作品到 GameOS 大盘
        if (!isDraft) {
          setStage('verify_kuaishou_work_list');
          await helpers.reportProgress({
            status: 'running',
            step_text: '正在快手「作品管理」列表核验该视频已入库并同步数据…',
          });
          // 若发布后 SPA 已自行跳至作品管理页但尚未截获最新 photo/list，则显式 reload 避免 goto 同 URL 空操作
          const alreadyOnManage = /cp\.kuaishou\.com\/article\/manage/i.test(page.url());
          if (alreadyOnManage && ksManageWorks.length === 0) {
            await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
          } else if (!alreadyOnManage) {
            await page
              .goto(SOCIAL_PLATFORMS.kuaishou.manageUrl, { waitUntil: 'domcontentloaded', timeout: 25_000 })
              .catch(() => {});
          }
          const verifyListDeadline = Date.now() + 8_500;
          let matchedKs = matchLatestKuaishouWork(ksManageWorks, {
            publishStartedAt: ksPublishStartedAt,
            titleText,
          });
          while (Date.now() < verifyListDeadline && (!verifiedFeedId && !matchedKs.feedId)) {
            await sleep(500);
            matchedKs = matchLatestKuaishouWork(ksManageWorks, {
              publishStartedAt: ksPublishStartedAt,
              titleText,
            });
          }
          if (!verifiedFeedId && matchedKs.feedId) {
            verifiedFeedId = matchedKs.feedId;
          }
          if (ksManageWorks.length > 0) {
            if (typeof helpers.pushAccountSync === 'function') {
              const freshPosts = ksManageWorks.slice(0, 20).map((it) => {
                const ct = Number(it.uploadTime || it.createTime || it.publishTime || it.timestamp || 0);
                const caption = String(it.caption || it.title || it.workTitle || '').trim();
                return {
                  feed_id: String(it.photoId || it.workId || it.id || ''),
                  title: caption.split(/\r?\n/)[0].slice(0, 60),
                  description: caption,
                  create_time: ct > 0 ? (ct > 1e12 ? ct : ct * 1000) : 0,
                  status_label: String(it.statusDesc || it.statusText || (it.isDraft ? '草稿' : '已发布')),
                  play_count: Number(it.playCount || it.viewCount || it.stat?.playCount || 0),
                  like_count: Number(it.likeCount || it.stat?.likeCount || 0),
                  comment_count: Number(it.commentCount || it.stat?.commentCount || 0),
                  forward_count: Number(it.shareCount || it.forwardCount || 0),
                  fav_count: Number(it.collectCount || 0),
                  cover_url: String(it.coverUrl || it.cover || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'kuaishou',
                  account_key: accountKey,
                  nickname: saved.nickname || '快手创作者',
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          }
        }
      } finally {
        page.off('response', onKsResp);
      }
  return { verifiedFeedId };
}
