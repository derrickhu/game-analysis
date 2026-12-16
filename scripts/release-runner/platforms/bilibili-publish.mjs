/**
 * B 站创作中心（member.bilibili.com）全自动投稿发布器（含双比例封面预处理与接口/Toast 闭环验真）。
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  clickFirstVisible,
  downloadMediaToTemp,
  findFileInputAcrossFrames,
  findFirstVisibleLocator,
  screenshotDataUrl,
  sleep,
} from './session-and-browser.mjs';
import {
  evaluateBilibiliPostSubmit,
} from './platform-parsers.mjs';
import { detectSecurityAcrossFrames, waitIfSecurityPrompt } from './security-verify.mjs';

/**
 * 为 B 站准备符合官方最低分辨率要求（>= 960x600）的本地封面图：
 *   1. 优先下载 job.cover_url；
 *   2. 若任务未提供封面图或下载失败，自动用 ffmpeg 从本地视频第 1 秒抽高画质首帧兜底；
 *   3. 自动检测像素尺寸，若宽 < 960 或高 < 600 则无损等比放大/居中补黑边至 1200x900（4:3），杜绝 B 站封面编辑器拒收。
 */
export async function prepareBilibiliCoverFile(coverUrl, localVideoFile, tmpDir) {
  let coverPath = path.join(tmpDir, 'bili_cover_raw.jpg');
  let gotFile = false;

  if (coverUrl) {
    try {
      const ext = String(coverUrl).toLowerCase().includes('.png') ? 'png' : 'jpg';
      coverPath = await downloadMediaToTemp(coverUrl, tmpDir, `bili_cover_raw.${ext}`);
      gotFile = fs.existsSync(coverPath) && fs.statSync(coverPath).size > 1024;
    } catch (err) {
      console.warn(`[bilibili-cover] 下载 cover_url 失败，改用视频首帧抽帧兜底: ${err.message}`);
    }
  }

  if (!gotFile && localVideoFile && fs.existsSync(localVideoFile)) {
    const extracted = path.join(tmpDir, 'bili_cover_frame.jpg');
    for (const seek of ['1', '0']) {
      try {
        execFileSync(
          'ffmpeg',
          ['-y', '-loglevel', 'error', '-ss', seek, '-i', localVideoFile, '-frames:v', '1', '-q:v', '2', extracted],
          { timeout: 15_000 },
        );
        if (fs.existsSync(extracted) && fs.statSync(extracted).size > 1024) {
          coverPath = extracted;
          gotFile = true;
          break;
        }
      } catch {
        // try next seek
      }
    }
  }

  if (!gotFile) return '';

  // 检测尺寸并确保 >= 960x600（B 站官方硬校验下限）
  try {
    const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', coverPath], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const w = Number((out.match(/pixelWidth:\s*(\d+)/) || [])[1] || 0);
    const h = Number((out.match(/pixelHeight:\s*(\d+)/) || [])[1] || 0);
    if (w > 0 && h > 0 && (w < 960 || h < 600)) {
      const normalized = path.join(tmpDir, 'bili_cover_1200x900.jpg');
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-loglevel',
          'error',
          '-i',
          coverPath,
          '-vf',
          'scale=1200:900:force_original_aspect_ratio=decrease,pad=1200:900:(ow-iw)/2:(oh-ih)/2:black',
          '-q:v',
          '2',
          normalized,
        ],
        { timeout: 15_000 },
      );
      if (fs.existsSync(normalized) && fs.statSync(normalized).size > 1024) {
        coverPath = normalized;
      }
    }
  } catch {
    // non-fatal; proceed with downloaded/extracted cover
  }
  return coverPath;
}


export async function publishBilibiliVideo(ctx) {
  const {
    platform = 'bilibili',
    saved,
    accountKey,
    job,
    helpers,
    page,
    tmpDir,
    localFiles,
    titleText,
    fullBody,
    cleanTags,
    isDraft,
    setStage,
    waitUploadInputOrRecover,
  } = ctx;
  let verifiedFeedId = '';
  let verifiedBiliAid = 0;
      // 预先屏蔽 B 站「信息填完后，就可投稿！」引导气泡并清理陈旧本地未提交提醒，防止遮挡交互
      await page
        .evaluate(() => {
          try {
            localStorage.setItem('bili_videoup_submit_auto_tips', '1');
          } catch {
            // ignore
          }
        })
        .catch(() => {});
      await clickFirstVisible(page, [
        '.entrance-tip :text("不用了")',
        'button:has-text("不用了")',
        'span:has-text("不用了")',
      ]).catch(() => {});

      const found = await waitUploadInputOrRecover('video', { timeoutMs: 20_000 });
      const targetFrame = found.frame;

      setStage('upload_video');
      await helpers.reportProgress({ status: 'running', step_text: '正在向 B 站创作中心上传 1080p 视频…' });
      await found.input.setInputFiles(localFiles[0]);

      setStage('upload_wait');
      const editorDeadline = Date.now() + 210_000;
      let ready = false;
      while (Date.now() < editorDeadline) {
        if (await helpers.isCancelled()) throw new Error('任务已取消');
        // 若 preupload 阶段触发 B 站 601 短信风控验证，立即交由老板放行而非死等超时
        const midSec = await detectSecurityAcrossFrames(page);
        if (midSec.matched) {
          setStage('security_verify');
          await waitIfSecurityPrompt(platform, page, helpers);
          setStage('upload_wait');
          continue;
        }
        const hasTitle = await targetFrame.locator('input[placeholder*="标题"]').first().isVisible().catch(() => false);
        const doneUpload = await targetFrame
          .evaluate(() => /上传完成|更换视频|100%/.test(document.body?.innerText || ''))
          .catch(() => false);
        if (hasTitle && doneUpload) {
          ready = true;
          break;
        }
        await sleep(2500);
      }
      if (!ready) throw new Error('等待 B 站视频上传完成超时');
      await sleep(2000);

      // 1) 封面必填门禁：若系统未自动生成主封面（.cover-empty / 添加封面），自动打开双比例封面编辑器上传 4:3 + 16:9 封面
      setStage('fill_cover');
      const needsCover = await targetFrame
        .evaluate(() => Boolean(document.querySelector('.cover-empty')))
        .catch(() => false);
      if (needsCover) {
        await helpers.reportProgress({
          status: 'running',
          step_text: '正在为 B 站稿件上传 4:3 与 16:9 双比例高清封面…',
        });
        const coverFile = await prepareBilibiliCoverFile(job.cover_url, localFiles[0], tmpDir);
        if (!coverFile) {
          throw new Error('B 站主封面为空且无法获取/提取封面图，已中止提交');
        }
        const addCoverBtn = targetFrame.locator('.cover-empty-pill, .cover-empty, span:has-text("添加封面")').first();
        await addCoverBtn.scrollIntoViewIfNeeded().catch(() => {});
        await addCoverBtn.click({ timeout: 8000 });
        await sleep(1200);

        const imgInput43 = targetFrame
          .locator('.cover-editor input[type="file"][accept*="image"], input[type="file"][accept*="image"]')
          .first();
        if ((await imgInput43.count().catch(() => 0)) === 0) {
          throw new Error('已打开 B 站封面制作弹窗，但未找到图片上传控件');
        }
        await imgInput43.setInputFiles(coverFile);
        await sleep(2000);

        // 切到「个人空间封面（16:9）」确认双比例均已装载（B 站 handleSubmit 强校验 4:3 与 16:9 两个编辑器均非空）
        const tab169 = targetFrame
          .locator('.cover-editor :text("个人空间封面（16:9）"), .cover-editor :text("16:9")')
          .first();
        if (await tab169.isVisible().catch(() => false)) {
          await tab169.click().catch(() => {});
          await sleep(1000);
          const imgInputs169 = targetFrame.locator('.cover-editor input[type="file"][accept*="image"]');
          const cnt169 = await imgInputs169.count().catch(() => 0);
          if (cnt169 > 0) {
            await imgInputs169.last().setInputFiles(coverFile).catch(() => {});
            await sleep(2000);
          }
        }

        const coverDoneBtn = targetFrame.locator('.cover-editor .button.submit').first();
        if (!(await coverDoneBtn.isVisible().catch(() => false))) {
          throw new Error('未找到 B 站封面制作弹窗的「完成」按钮');
        }
        await coverDoneBtn.click({ timeout: 8000 });
        await sleep(1500);

        // 若弹出「检测到 16:9 封面未修改」确认弹窗，点击「确认同步」后再点一次「完成」
        const syncConfirmBtn = page
          .locator('button:has-text("确认同步"), .bcc-button:has-text("确认同步")')
          .first();
        if (await syncConfirmBtn.isVisible().catch(() => false)) {
          await syncConfirmBtn.click({ timeout: 5000 }).catch(() => {});
          await sleep(1500);
          if (await coverDoneBtn.isVisible().catch(() => false)) {
            await coverDoneBtn.click({ timeout: 8000 }).catch(() => {});
          }
        }

        // 等待封面编辑器上传至 archive.biliimg.com 并关闭弹窗
        const coverCloseDeadline = Date.now() + 15_000;
        while (Date.now() < coverCloseDeadline) {
          const dlgVisible = await targetFrame.locator('.cover-editor').isVisible().catch(() => false);
          if (!dlgVisible) break;
          await sleep(500);
        }
        await sleep(600);
        const stillEmptyCover = await targetFrame
          .evaluate(() => Boolean(document.querySelector('.cover-empty')))
          .catch(() => false);
        if (stillEmptyCover) {
          throw new Error('B 站封面上传未生效（仍显示「添加封面」），请检查封面分辨率（须 >= 960x600）或现场截图');
        }
      }

      // 2) 填写必填项：标题 + 创作声明 + 分区兜底 + 标签 + 简介
      setStage('fill_form');
      await helpers.reportProgress({ status: 'running', step_text: '上传与封面就绪，正在填写 B 站标题、创作声明、标签与简介…' });
      const titleInput = targetFrame.locator('input[placeholder*="标题"]').first();
      if (!(await titleInput.isVisible().catch(() => false))) {
        throw new Error('B 站投稿页未找到标题输入框');
      }
      await titleInput.scrollIntoViewIfNeeded().catch(() => {});
      await titleInput.fill(titleText);
      const actualTitle = await titleInput.inputValue().catch(() => '');
      if (!actualTitle.trim()) {
        throw new Error('B 站稿件标题写入失败（回读为空）');
      }

      // B 站 2026 新增必填项「* 创作声明」（首次投稿无本地缓存时默认空，直接导致 checkArchive 拒收不发请求！）
      const csContainer = targetFrame.locator('.creation-statement-container').first();
      if (await csContainer.isVisible().catch(() => false)) {
        const csInput = csContainer.locator('input.bcc-select-input-inner').first();
        const curCs = (await csInput.inputValue().catch(() => '')).trim();
        if (!curCs) {
          const csWrap = csContainer.locator('.bcc-select-input-wrap').first();
          await csWrap.scrollIntoViewIfNeeded().catch(() => {});
          await csWrap.click({ timeout: 6000 });
          await sleep(500);
          const optNoMark = csContainer.locator('.bcc-option:has-text("内容无需标注")').first();
          const optFirst = csContainer.locator('.bcc-option').first();
          if (await optNoMark.isVisible().catch(() => false)) {
            await optNoMark.click({ timeout: 5000 });
          } else if (await optFirst.isVisible().catch(() => false)) {
            await optFirst.click({ timeout: 5000 });
          }
          await sleep(400);
          const afterCs = (await csInput.inputValue().catch(() => '')).trim();
          if (!afterCs) {
            throw new Error('B 站必填项「创作声明」选择失败（下拉仍为空）');
          }
        }
      }

      // 若「* 分区」为空或显示「请选择」，兜底选择「游戏」分区
      const emptyCategory = await targetFrame
        .evaluate(() => {
          const el = document.querySelector('.select-controller, .human-type-container .bcc-select-input-inner');
          if (!el) return false;
          const v = (el.value || el.innerText || '').trim();
          return !v || /请选择/.test(v);
        })
        .catch(() => false);
      if (emptyCategory) {
        const catTrigger = targetFrame
          .locator('.human-type-container .bcc-select-input-wrap, .select-controller')
          .first();
        if (await catTrigger.isVisible().catch(() => false)) {
          await catTrigger.click({ timeout: 5000 }).catch(() => {});
          await sleep(400);
          await targetFrame
            .locator('.bcc-option:has-text("游戏"), .drop-list-v2-item:has-text("游戏"), [class*="type-item"]:has-text("游戏")')
            .first()
            .click({ timeout: 5000 })
            .catch(() => {});
          await sleep(300);
        }
      }

      const tagInput = targetFrame.locator('input[placeholder*="按回车键Enter创建标签"], input[placeholder*="标签"]').first();
      if (await tagInput.isVisible().catch(() => false)) {
        await tagInput.scrollIntoViewIfNeeded().catch(() => {});
        for (const t of cleanTags.slice(0, 6)) {
          await tagInput.fill(t).catch(() => {});
          await targetFrame.page().keyboard.press('Enter').catch(() => {});
          await sleep(250);
        }
        // 明确失焦并关闭标签联想层，绝不让后续简介文本误填进标签栏
        await tagInput.blur().catch(() => {});
        await targetFrame.page().keyboard.press('Escape').catch(() => {});
        await sleep(300);
      }

      // 精准定位 B 站「简介」Quill 编辑器（先滚动进视口再点击聚焦，彻底修复此前简介写进标签栏的 Bug）
      const descBox = targetFrame
        .locator('.ql-editor[data-placeholder*="填写更全面"], .ql-container .ql-editor, .ql-editor')
        .first();
      if ((await descBox.count().catch(() => 0)) > 0) {
        await descBox.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        await descBox.click({ timeout: 5000 }).catch(async () => {
          await descBox.evaluate((el) => el.focus()).catch(() => {});
        });
        await sleep(200);
        await targetFrame.page().keyboard.insertText(fullBody).catch(() => {});
      }
      await sleep(1000);

      // 关掉可能悬在「立即投稿」正上方的蓝色新手提示气泡（.submit-auto-tips）
      const dismissBiliTips = async () => {
        await targetFrame
          .evaluate(() => {
            const closeBtn = document.querySelector(
              '.submit-auto-tips .close, .submit-auto-tips [class*="close"], .submit-auto-tips svg',
            );
            if (closeBtn && typeof closeBtn.click === 'function') closeBtn.click();
          })
          .catch(() => {});
      };
      await dismissBiliTips();

      // 若此时已经弹出 B 站短信安全验证（.base-verify.sms-verify），先移交老板完成短信验证放行
      setStage('security_verify');
      await waitIfSecurityPrompt(platform, page, helpers);

      // 3) 监听 B 站真实投稿 / 存草稿接口（POST /x/vu/web/add/v3 & /x/vupre/web/draft/add）+ 页面级 Toast 捕获器
      let biliApiOk = false;
      let biliApiCode = null;
      let biliApiError = '';
      let biliBvid = '';
      let biliAid = '';
      const onBiliResp = async (res) => {
        const u = res.url();
        const isSubmitApi = /\/x\/vu\/web\/add(?:\/v3)?(?:$|\?)/i.test(u);
        const isDraftApi = /\/x\/vupre\/web\/draft\/(?:add|update)(?:$|\?)/i.test(u);
        if ((!isSubmitApi && !isDraftApi) || res.request().method() !== 'POST') return;
        const httpStatus = res.status();
        try {
          const j = await res.json();
          const code = typeof j?.code === 'number' ? j.code : Number(j?.code ?? -1);
          const msg = String(j?.message || j?.msg || '').trim();
          biliApiCode = code;
          console.log(
            `[bili-submit-api] http=${httpStatus} code=${code} msg="${msg}" bvid=${j?.data?.bvid || ''} url=${u.split('?')[0]}`,
          );
          if (code === 0) {
            biliApiOk = true;
            biliApiError = '';
            biliBvid = String(j?.data?.bvid || '').trim();
            biliAid = String(j?.data?.aid || '').trim();
          } else if (code === 601) {
            // 601 = B 站官方风控验证触发（CaptchaLoader 会弹短信/图形验证，通过后前端自动重提 submitVideoAPI）
            biliApiError = '';
          } else {
            biliApiError = `[code=${code}] ${msg || 'B 站投稿接口返回拒绝'}`;
          }
        } catch {
          if (httpStatus === 412) {
            biliApiError = '[http=412] 检测到提交内容存在安全风险，请修改后重试';
          } else if (httpStatus >= 400) {
            biliApiError = `[http=${httpStatus}] B 站投稿接口异常`;
          }
        }
      };
      page.on('response', onBiliResp);

      // 在主文档和目标帧注入轻量 Toast 捕获器，确保 5 秒闪现的 $toastError 绝不漏掉
      for (const f of new Set([page.mainFrame(), targetFrame])) {
        await f
          .evaluate(() => {
            if (window.__lgBiliToastInstalled) return;
            window.__lgBiliToastInstalled = true;
            window.__lgBiliToasts = [];
            const record = (node) => {
              if (!node || node.nodeType !== 1) return;
              const cls = String(node.className || '');
              if (/(bcc-message|bili-message|bcc-notify|toast|error-tip|risk-captcha-toast)/i.test(cls)) {
                const t = (node.innerText || node.textContent || '').replace(/\s+/g, ' ').trim();
                if (t && t.length <= 160 && !window.__lgBiliToasts.includes(t)) {
                  window.__lgBiliToasts.push(t);
                }
              }
            };
            const obs = new MutationObserver((muts) => {
              for (const m of muts) {
                for (const n of m.addedNodes || []) {
                  record(n);
                  if (n?.querySelectorAll) {
                    n.querySelectorAll('[class*="message"], [class*="toast"], [class*="notify"]').forEach(record);
                  }
                }
              }
            });
            obs.observe(document.body || document.documentElement, { childList: true, subtree: true });
          })
          .catch(() => {});
      }

      const collectBiliState = async () => {
        const frames = [...new Set([page.mainFrame(), targetFrame])];
        let mergedText = '';
        const mergedToasts = [];
        let curUrl = page.url();
        for (const f of frames) {
          const snap = await f
            .evaluate(() => {
              const liveToasts = [
                ...document.querySelectorAll('.bcc-message, .bili-message, .bcc-notify, [class*="toast"]'),
              ]
                .map((el) => (el.innerText || '').replace(/\s+/g, ' ').trim())
                .filter((t) => t && t.length <= 160);
              const recorded = Array.isArray(window.__lgBiliToasts) ? window.__lgBiliToasts : [];
              return {
                url: location.href,
                txt: document.body?.innerText || '',
                toasts: [...new Set([...recorded, ...liveToasts])],
              };
            })
            .catch(() => ({ url: '', txt: '', toasts: [] }));
          if (snap.url) curUrl = snap.url;
          if (snap.txt) mergedText += `\n${snap.txt}`;
          for (const t of snap.toasts) {
            if (!mergedToasts.includes(t)) mergedToasts.push(t);
          }
        }
        return { url: curUrl, bodyText: mergedText, toasts: mergedToasts };
      };

      try {
        setStage('submit_click');
        const actionBtn = isDraft
          ? targetFrame.locator('span.submit-draft, span:has-text("存草稿"), button:has-text("存草稿")').first()
          : targetFrame.locator('span.submit-add, span:has-text("立即投稿"), button:has-text("立即投稿")').first();
        if (!(await actionBtn.isVisible().catch(() => false))) {
          throw new Error(`未找到 B 站「${isDraft ? '存草稿' : '立即投稿'}」按钮`);
        }
        await dismissBiliTips();
        await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
        await sleep(300);
        await helpers.reportProgress({
          status: 'running',
          step_text: isDraft ? '正在保存 B 站稿件草稿并核验回执…' : '正在提交 B 站投稿并核验接口回执…',
        });
        try {
          await actionBtn.click({ timeout: 10_000 });
        } catch (clickErr) {
          // 若点击瞬间被 B 站官方「请完成短信验证」遮罩拦住，立即切入人机短信验证放行（绝不 30s 死等报错）
          const sec = await detectSecurityAcrossFrames(page);
          if (!sec.matched) throw clickErr;
        }
        await sleep(2200);

        setStage('security_verify');
        const passedSecurity = await waitIfSecurityPrompt(platform, page, helpers);
        if (passedSecurity) {
          // B 站 submitVideoAPI 在 601 短信通过后会自动携带 captcha_token 重发 POST /x/vu/web/add/v3，
          // 先等 4.5 秒让官方自动重提落地，避免盲目二次点击产生竞态！
          const autoRetryDeadline = Date.now() + 4500;
          while (Date.now() < autoRetryDeadline) {
            if (biliApiOk || biliApiError) break;
            const snap = await collectBiliState();
            const preCheck = evaluateBilibiliPostSubmit(
              { ...snap, apiOk: biliApiOk, apiCode: biliApiCode, apiError: biliApiError },
              { isDraft },
            );
            if (preCheck.done || preCheck.failed) break;
            await sleep(500);
          }

          // 若等待后仍停在编辑页、未收到成功/错误回执且按钮非「提交中...」，安全补点一次
          const stillIdleOnForm = await targetFrame
            .evaluate(() => {
              const btn = document.querySelector('span.submit-add');
              const txt = document.body?.innerText || '';
              const loading = Boolean(btn?.classList?.contains('btn-loading')) || /提交中/.test(btn?.innerText || '');
              return !loading && /立即投稿/.test(txt) && !/稿件投递成功|投稿成功/.test(txt);
            })
            .catch(() => false);
          if (!biliApiOk && !biliApiError && stillIdleOnForm && (await actionBtn.isVisible().catch(() => false))) {
            await dismissBiliTips();
            await actionBtn.scrollIntoViewIfNeeded().catch(() => {});
            try {
              await actionBtn.click({ timeout: 8000 });
              console.log('[bili-submit] 短信通过后未见自动重提，已补点一次「立即投稿」');
            } catch (reClickErr) {
              console.warn(`[bili-submit] 短信通过后补点「立即投稿」失败: ${reClickErr.message}`);
            }
            await sleep(2000);
          }
        }

        // 4) B 站投稿后闭环回执验真（全帧文本 + Toast 捕获 + 真实 POST API 状态码 + 二次风控自动接管）
        setStage('submit_verify');
        let biliDeadline = Date.now() + 25_000;
        let biliDone = false;
        while (Date.now() < biliDeadline) {
          if (await helpers.isCancelled()) throw new Error('任务已取消');
          const secNow = await detectSecurityAcrossFrames(page);
          if (secNow.matched) {
            setStage('security_verify');
            await waitIfSecurityPrompt(platform, page, helpers);
            setStage('submit_verify');
            biliApiCode = null;
            biliDeadline = Date.now() + 25_000;
            continue;
          }
          const snap = await collectBiliState();
          const check = evaluateBilibiliPostSubmit(
            {
              ...snap,
              apiOk: biliApiOk,
              apiCode: biliApiCode,
              apiError: biliApiError,
              hasSecurityModal: secNow.matched,
            },
            { isDraft },
          );
          if (check.needsSecurity) {
            await sleep(1000);
            continue;
          }
          if (check.failed) {
            throw new Error(`B 站投稿页校验拦阻：${check.error}`);
          }
          if (check.done) {
            biliDone = true;
            break;
          }
          await sleep(1500);
        }
        if (!biliDone) {
          const lastSnap = await collectBiliState().catch(() => ({ toasts: [] }));
          const toastHint = lastSnap.toasts?.length ? `（页面提示：${lastSnap.toasts.slice(-2).join(' / ')}）` : '';
          throw new Error(
            `已点击 B 站「${isDraft ? '存草稿' : '立即投稿'}」，但 25 秒内未收到投稿接口回执或成功页${toastHint}，请查看现场截图`,
          );
        }

        // 5) 实证核验稿件 BV 号并立刻回流 B 站最新作品列表到经分大盘
        if (!isDraft) {
          setStage('verify_bilibili_archive');
          if (biliBvid) {
            verifiedFeedId = biliBvid;
          }
          try {
            const arch = await page.evaluate(async () => {
              const r = await fetch(
                'https://member.bilibili.com/x/web/archives?status=is_pubing,pubed,not_pubed&pn=1&ps=10',
                { credentials: 'include' },
              );
              return r.json();
            });
            const list = Array.isArray(arch?.data?.arc_audits) ? arch.data.arc_audits : [];
            if (!verifiedFeedId && list.length > 0) {
              const firstBvid = String(list[0]?.Archive?.bvid || '').trim();
              if (firstBvid) verifiedFeedId = firstBvid;
            }
            if (list.length > 0 && typeof helpers.pushAccountSync === 'function') {
              const freshPosts = list.slice(0, 15).map((item) => {
                const a = item?.Archive || {};
                const s = item?.stat || {};
                return {
                  feed_id: String(a.bvid || a.aid || ''),
                  title: String(a.title || '').trim(),
                  description: String(a.desc || '').trim(),
                  create_time: Number(a.ctime || 0) * 1000,
                  status_label: String(a.state_desc || '审核中'),
                  play_count: Number(s.view || 0),
                  like_count: Number(s.like || 0),
                  comment_count: Number(s.reply || 0),
                  forward_count: Number(s.share || 0),
                  fav_count: Number(s.favorite || 0),
                  cover_url: String(a.cover || ''),
                };
              });
              await helpers
                .pushAccountSync({
                  platform: 'bilibili',
                  account_key: accountKey,
                  nickname: saved?.nickname || 'B 站 UP 主',
                  feeds_count: Number(arch?.data?.page?.count || 0) || undefined,
                  session_alive: true,
                  recent_posts: freshPosts,
                  sync_is_complete: false,
                })
                .catch(() => {});
            }
          } catch {
            // non-fatal; biliApiOk / success page already confirmed submission
          }
          if (!verifiedFeedId && biliAid) {
            verifiedFeedId = `av${biliAid}`;
          }
          if (biliAid) {
            verifiedBiliAid = Number(biliAid) || 0;
          }
        }
      } finally {
        page.off('response', onBiliResp);
      }
  return { verifiedFeedId, verifiedBiliAid };
}
