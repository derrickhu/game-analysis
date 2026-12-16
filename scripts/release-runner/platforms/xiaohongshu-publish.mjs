/**
 * 小红书创作服务平台（creator.xiaohongshu.com）全自动视频 & 多图图文发布器。
 */
import {
  clickFirstVisible,
  clickInViewportExactText,
  findFirstVisibleLocator,
  sleep,
} from './session-and-browser.mjs';
import {
  computeXhsPublishBtnClickPoint,
  resolveXhsPostStatus,
} from './platform-parsers.mjs';
import { waitIfSecurityPrompt } from './security-verify.mjs';
import { fetchXhsPostedNotesViaManager, findMatchingXhsNote } from './auto-first-comment.mjs';

export async function publishXiaohongshuContent(ctx) {
  const {
    platform = 'xiaohongshu',
    saved,
    accountKey,
    job,
    helpers,
    page,
    mediaType,
    localFiles,
    titleText,
    cleanTags,
    isDraft,
    setStage,
    waitUploadInputOrRecover,
  } = ctx;
  let verifiedFeedId = '';
  let verifiedXhsXsecToken = '';
  let verifiedXhsXsecSource = '';
      const switchXhsTab = async () => {
        if (mediaType === 'images') {
          const switchedImg = await clickInViewportExactText(page, '上传图文');
          if (switchedImg) await sleep(1200);
        } else {
          await clickInViewportExactText(page, '上传视频');
          await sleep(800);
        }
      };
      await switchXhsTab();
      const found = await waitUploadInputOrRecover(mediaType === 'images' ? 'image' : 'video', {
        timeoutMs: 20_000,
        onRetry: switchXhsTab,
      });

      setStage('upload_video');
      await helpers.reportProgress({
        status: 'running',
        step_text: mediaType === 'images' ? `正在向小红书上传 ${localFiles.length} 张高清精排图…` : '正在向小红书上传 1080p 视频…',
      });
      await found.input.setInputFiles(mediaType === 'images' ? localFiles : localFiles[0]);

      // 等待小红书完成素材上传并真正转码就绪：
      // 注意！视频上传时标题框和 submit-disabled="false" 会提前出现，必须同时等到「上传成功 / 重新上传 / 替换视频 / 封面编辑」出现才算真正传完！
      setStage('upload_wait');
      const editorDeadline = Date.now() + 180_000;
      let ready = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        const state = await page
          .evaluate((isVideo) => {
            const titleEl = document.querySelector('input[placeholder*="填写标题"], input.d-text');
            const hasTitle = Boolean(titleEl && titleEl.getBoundingClientRect().width > 40);
            const txt = document.body?.innerText || '';
            const btn = document.querySelector('xhs-publish-btn');
            const submitDisabled = btn?.getAttribute('submit-disabled') === 'true';
            const uploading = /上传中|转码中|正在上传|解析中/.test(txt) || submitDisabled;
            const videoDone = !isVideo || /上传成功|重新上传|替换视频|更改封面|设置封面|PK封面/.test(txt);
            return { hasTitle, uploading, videoDone };
          }, mediaType === 'video')
          .catch(() => ({ hasTitle: false, uploading: true, videoDone: false }));
        if (state.hasTitle && state.videoDone && !state.uploading) {
          ready = true;
          break;
        }
        await sleep(2500);
      }
      if (!ready) throw new Error('等待小红书素材上传完成超时');

      // 额外缓冲 2 秒确保小红书前端封面帧与视频元数据完全绑定
      if (mediaType === 'video') await sleep(2000);

      // 若弹出「图片可以编辑啦…我知道了」新手气泡，自动点掉以免遮挡交互
      await clickInViewportExactText(page, '我知道了', 'button, span, div');
      await sleep(400);

      setStage('fill_form');
      await helpers.reportProgress({ status: 'running', step_text: '素材就绪，正在自动填写小红书标题、正文与话题…' });
      const titleInput = page.locator('input[placeholder*="填写标题"], input.d-text').first();
      if (await titleInput.isVisible().catch(() => false)) {
        await titleInput.fill(titleText).catch(() => {});
      }
      const descEditor = page.locator('.tiptap.ProseMirror, .ProseMirror, #post-textarea, .ql-editor, [contenteditable="true"]').first();
      if (await descEditor.isVisible().catch(() => false)) {
        await descEditor.click().catch(() => {});
        // 先填正文再分批加标签并用 Escape 关掉 TipTap 话题联想弹窗，避免吞字（如 #微信小游戏推荐 戏）
        const pureBody = String(job.description || '').trim();
        if (pureBody) {
          await page.keyboard.insertText(pureBody).catch(() => {});
        }
        if (cleanTags.length) {
          await page.keyboard.press('Enter').catch(() => {});
          await page.keyboard.press('Enter').catch(() => {});
          for (const t of cleanTags.slice(0, 6)) {
            await page.keyboard.insertText(`#${t} `).catch(() => {});
            await page.keyboard.press('Escape').catch(() => {});
            await sleep(150);
          }
        }
      }
      await sleep(1500);

      // 监听小红书真实发帖接口 POST /web_api/sns/v2/note，做 100% 闭环验真并抓取真实 note_id（绝不报假成功）
      let noteSubmitOk = false;
      let noteSubmitMsg = '';
      let xhsApiNoteId = '';
      const xhsPublishStartedAt = Date.now();
      const onXhsResp = async (res) => {
        if (res.url().includes('/web_api/sns/v2/note') && res.request().method() === 'POST') {
          try {
            const j = await res.json();
            if (j?.success === true || j?.code === 0) {
              noteSubmitOk = true;
              const nid = String(j?.data?.id || j?.data?.note_id || j?.data?.noteId || '').trim();
              if (nid) xhsApiNoteId = nid;
            } else if (j?.msg) {
              noteSubmitMsg = String(j.msg);
            }
          } catch {
            if (res.ok()) noteSubmitOk = true;
          }
        }
      };
      page.on('response', onXhsResp);

      try {
        // 小红书 2026 底部栏为 closed shadow DOM 自定义组件 <xhs-publish-btn>
        const clickXhsPublishBar = async () => {
          const xhsBtnInfo = await page
            .evaluate(() => {
              const el = document.querySelector('xhs-publish-btn');
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return {
                rect: { x: r.x, y: r.y, width: r.width, height: r.height },
                hasSaveDraft: el.getAttribute('is-save-draft') !== 'false',
                submitDisabled: el.getAttribute('submit-disabled') === 'true',
              };
            })
            .catch(() => null);

          if (xhsBtnInfo && xhsBtnInfo.rect.width > 100 && xhsBtnInfo.rect.height > 20) {
            if (xhsBtnInfo.submitDisabled && !isDraft) {
              const unlockDeadline = Date.now() + 20_000;
              while (Date.now() < unlockDeadline) {
                const stillDisabled = await page
                  .evaluate(() => document.querySelector('xhs-publish-btn')?.getAttribute('submit-disabled') === 'true')
                  .catch(() => false);
                if (!stillDisabled) break;
                await sleep(1000);
              }
            }
            const pt = computeXhsPublishBtnClickPoint(xhsBtnInfo.rect, {
              isDraft,
              hasSaveDraft: xhsBtnInfo.hasSaveDraft,
            });
            await page.mouse.move(pt.x, pt.y);
            await page.mouse.click(pt.x, pt.y);
            return true;
          }
          const actionBtn = isDraft
            ? page.locator('button:has-text("暂存离开")').first()
            : page.getByRole('button', { name: '发布', exact: true }).first();
          if (await actionBtn.isVisible().catch(() => false)) {
            await actionBtn.click();
            return true;
          }
          return false;
        };

        setStage('submit_click');
        const clicked = await clickXhsPublishBar();
        if (!clicked) throw new Error(`未找到小红书「${isDraft ? '暂存离开' : '发布'}」按钮`);

        setStage('submit_verify');

        if (!isDraft) {
          // 最多等待 18 秒确认真实发出（若 6 秒后仍停在编辑页且无报错，可能视频刚结束后台校验，补点一次）
          const confirmDeadline = Date.now() + 18_000;
          let retriedClick = false;
          let publishedConfirmed = false;
          while (Date.now() < confirmDeadline) {
            await waitIfSecurityPrompt(platform, page, helpers);
            const st = await page
              .evaluate(() => {
                const txt = document.body?.innerText || '';
                const hasSuccess = /发布成功|笔记发布成功|秒后将返回发布页/.test(txt);
                const btnGone = !document.querySelector('xhs-publish-btn');
                const errM = txt.match(/(标题不能超过[^。\n]{0,20}|正文不能超过[^。\n]{0,20}|请填写标题|请上传[^。\n]{0,16}|视频[^。\n]{0,16}上传中|发布失败[^。\n]{0,30})/);
                return { hasSuccess, btnGone, errText: errM ? errM[1] : '' };
              })
              .catch(() => ({ hasSuccess: false, btnGone: false, errText: '' }));
            if (noteSubmitOk || st.hasSuccess || st.btnGone) {
              publishedConfirmed = true;
              break;
            }
            if (noteSubmitMsg) {
              throw new Error(`小红书发布接口返回拒绝：${noteSubmitMsg}`);
            }
            if (!retriedClick && Date.now() > confirmDeadline - 10_000) {
              retriedClick = true;
              await clickXhsPublishBar();
            }
            await sleep(1500);
          }
          if (!publishedConfirmed) {
            throw new Error('小红书点击发布后未收到「发布成功」确认，请检查现场截图（可能视频校验或封面未就绪）');
          }

          // 发布确认后立刻回查「笔记管理」抓回真实 note_id + xsec_token（带 token 才能打开真实详情页自动发首评！）
          setStage('verify_xhs_note');
          if (xhsApiNoteId) verifiedFeedId = xhsApiNoteId;
          try {
            await sleep(2200);
            const xhsNotes = await fetchXhsPostedNotesViaManager(page, { waitMs: 4200 });
            const matchedNote = findMatchingXhsNote(xhsNotes, {
              noteId: xhsApiNoteId,
              titleText,
              startedAtMs: xhsPublishStartedAt,
            });
            if (matchedNote?.id) {
              verifiedFeedId = String(matchedNote.id);
              verifiedXhsXsecToken = String(matchedNote.xsec_token || '');
              verifiedXhsXsecSource = String(matchedNote.xsec_source || 'pc_creatormng');
            }
            if (xhsNotes.length > 0 && typeof helpers.pushAccountSync === 'function') {
              const freshPosts = xhsNotes.slice(0, 20).map((n) => {
                const vt = Number(n.visible_time || 0);
                const parsedTime =
                  vt > 0 ? (vt > 1e12 ? vt : vt * 1000) : Date.parse(String(n.time || '').replace(' ', 'T')) || 0;
                const resolved = resolveXhsPostStatus(n);
                return {
                  feed_id: String(n.id || ''),
                  title: String(n.display_title || '').trim(),
                  description: resolved.punishSummary,
                  create_time: Number.isFinite(parsedTime) ? parsedTime : 0,
                  status_label: resolved.statusLabel,
                  play_count: Number(n.view_count || 0),
                  like_count: Number(n.likes || 0),
                  comment_count: Number(n.comments_count || 0),
                  forward_count: Number(n.shared_count || 0),
                  fav_count: Number(n.collected_count || 0),
                  cover_url: String(n.images_list?.[0]?.url || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'xiaohongshu',
                  account_key: accountKey,
                  nickname: saved?.nickname || '小红书创作号',
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          } catch {
            // non-fatal; publish already confirmed
          }
        } else {
          await sleep(3000);
        }
      } finally {
        page.off('response', onXhsResp);
      }
  return { verifiedFeedId, verifiedXhsXsecToken, verifiedXhsXsecSource };
}
