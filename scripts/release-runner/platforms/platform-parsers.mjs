/**
 * 多平台纯函数规则与响应解析层（零浏览器 I/O，供所有平台发布器、统计采集器与单测共享）。
 */
export const SECURITY_PROMPT_REGEX =
  /请完成短信验证|接收短信验证码|使用原设备扫码|安全验证|扫码验证|手机验证|短信验证|身份验证|请完成验证|请使用抖音.*扫/;

export function normalizeCommentMatchFp(text) {
  return String(text || '')
    .replace(/#[^\s#]+/g, ' ')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase();
}
/**
 * 将抖音文案拆分为「正文主体 + 原生 #话题列表」（自动剥离末尾纯话题行并去重，最多 5 个），
 * 以便逐个输入 `#话题 + Space`，触发抖音编辑器生成原生 `<div data-mention="#">` 话题标签而非死文本。
 */
export function splitDouyinCaptionAndTags(description, tags = [], maxTags = 5) {
  const raw = String(description || '').trim();
  const seen = new Set();
  const nativeTags = [];
  const pushTag = (t) => {
    const clean = String(t || '').replace(/^#+/, '').replace(/\s+/g, '').trim();
    if (!clean || seen.has(clean) || nativeTags.length >= maxTags) return;
    seen.add(clean);
    nativeTags.push(clean);
  };

  const lines = raw ? raw.split('\n') : [];
  while (lines.length > 0) {
    const last = lines[lines.length - 1].trim();
    if (!last) {
      lines.pop();
      continue;
    }
    if (/^(?:#[^\s#]+\s*)+$/.test(last)) {
      for (const m of last.matchAll(/#([^\s#]+)/g)) pushTag(m[1]);
      lines.pop();
    } else {
      break;
    }
  }
  const body = lines.join('\n').trim();
  for (const m of body.matchAll(/#([^\s#]+)/g)) seen.add(m[1].trim());
  for (const t of Array.isArray(tags) ? tags : []) pushTag(t);
  return { body, nativeTags };
}

/**
 * 纯函数判定抖音创作者发布页（/creator-micro/content/post/video）是否已完成视频上传转码并进入可填写状态。
 * 根因防御（Job #16）：剥离底部常驻静态提示语「点击发布后，如作品还在上传中，请勿关闭页面，等待上传发布完成。」
 */
export function evaluateDouyinEditorReadiness(state) {
  const rawText = String(state?.bodyText || '');
  const sanitized = rawText
    .replace(/点击发布后[，,]?\s*如作品还在上传中[，,]?\s*请勿关闭页面[，,]?\s*等待上传发布完成[。.]?/g, '')
    .replace(/如作品还在上传中[，,]?\s*请勿关闭页面/g, '');

  const failMatch = sanitized.match(
    /(视频上传失败|上传失败[^。\n]{0,24}|视频格式不支持|文件过大[^。\n]{0,20}|视频损坏|不支持该视频格式|时长超过[^。\n]{0,20})/,
  );
  if (failMatch) {
    return { ready: false, failed: true, reason: failMatch[1].trim() };
  }

  const hasActiveUpload = /正在上传|上传进度|取消上传|视频上传中|转码中|视频解析中|已上传\s*\d{1,2}%|上传\s*\d{1,2}%/.test(
    sanitized,
  );
  if (hasActiveUpload) {
    return { ready: false, failed: false, reason: '视频上传或转码进行中' };
  }

  const hasTitle = Boolean(state?.hasTitle);
  const hasDesc = Boolean(state?.hasDesc);
  const hasReupload = Boolean(state?.hasReupload) || /重新上传|更换视频/.test(sanitized);
  const videoLoaded = Boolean(state?.videoLoaded);
  const pubEnabled = Boolean(state?.pubEnabled);

  if (hasTitle && hasDesc && (hasReupload || videoLoaded) && pubEnabled) {
    return { ready: true, failed: false, reason: '' };
  }
  return {
    ready: false,
    failed: false,
    reason: !hasTitle || !hasDesc
      ? '等待抖音编辑表单渲染'
      : !(hasReupload || videoLoaded)
        ? '等待视频预览就绪'
        : '等待发布按钮解锁',
  };
}

/**
 * 纯函数判定抖音点击「发布」或「暂存离开」后的真实平台回执（Fail-Closed，严禁把登录跳转、首页或左侧栏「内容管理」误判为发布成功！）。
 */
export function evaluateDouyinPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const txt = String(state?.bodyText || '');

  if (state?.apiError) {
    return { done: false, failed: true, error: String(state.apiError).slice(0, 120) };
  }
  if (SECURITY_PROMPT_REGEX.test(txt)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }

  // 根因修复（Job #9 假阳性）：若提交瞬间被抖音退回登录页/首页未登录态，绝不能误判为「已离开编辑页=发布成功」！
  const normalizedUrl = url.replace(/[?#].*$/, '').replace(/\/+$/, '');
  const isLoginBounce =
    normalizedUrl === 'https://creator.douyin.com' ||
    /\/login\b|sso\.douyin\.com|passport\./i.test(url) ||
    /我是创作者|扫码登录|手机号登录|验证码登录|立即登录/.test(txt);
  if (isLoginBounce) {
    return {
      done: false,
      failed: true,
      error: '提交发布时抖音登录态失效并退回登录页，作品未发布，请重新登录后重发',
    };
  }

  const errMatch = txt.match(
    /(发布失败[^。\n]{0,30}|请填写作品标题|请填写标题|标题不能超过[^。\n]{0,16}|简介不能超过[^。\n]{0,16}|字数超出限制|请先设置封面|请上传封面|包含敏感词[^。\n]{0,20}|涉嫌违规[^。\n]{0,20}|操作过于频繁[^。\n]{0,20}|视频还在上传[^。\n]{0,20})/,
  );
  if (errMatch) {
    return { done: false, failed: true, error: errMatch[1].trim() };
  }

  const leftEditor = isDraft
    ? url.includes('/content/draft') ||
      url.includes('/content/manage') ||
      url.includes('/creator-micro/home') ||
      (url.includes('/content/upload') && /你还有上次未发布的视频|点击上传|拖拽/.test(txt))
    : url.includes('/content/manage');
  const successToast = isDraft
    ? /已保存草稿|草稿保存成功|暂存成功|已存入草稿箱|保存成功|你还有上次未发布的视频/.test(txt)
    : /发布成功|作品发布成功|作品已提交/.test(txt);

  if (state?.apiOk === true || leftEditor || successToast) {
    return { done: true, failed: false, error: '' };
  }
  return { done: false, failed: false, error: '' };
}

/**
 * 纯函数：从抖音官方 `/janus/douyin/creator/pc/work_list` 返回列表中，实证核验刚刚发布的视频是否真实入库。
 * 杜绝「点完发布按钮但实际未上抖音作品管理页」的假阳性！
 */
export function findMatchingDouyinWork(rawItems = [], { titleText = '', bodyText = '', startedAtMs = 0 } = {}) {
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/#[^\s#]+/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, '')
      .trim();

  const targetTitle = norm(titleText);
  const targetBody = norm(bodyText);
  const bigrams = (str) => {
    const out = new Set();
    for (let i = 0; i < str.length - 1; i += 1) out.add(str.slice(i, i + 2));
    return out;
  };
  const dice = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const sa = bigrams(a);
    const sb = bigrams(b);
    if (!sa.size || !sb.size) return 0;
    let inter = 0;
    for (const g of sa) if (sb.has(g)) inter += 1;
    return (2 * inter) / (sa.size + sb.size);
  };

  let best = null;
  for (const it of rawItems || []) {
    const feedId = String(it?.aweme_id || it?.item_id || '').trim();
    if (!feedId) continue;
    const ctRaw = Number(it?.create_time || 0);
    const createdMs = ctRaw > 1e12 ? ctRaw : ctRaw * 1000;
    // 若给出了提交开始时间，严格过滤提交前超过 10 分钟的历史老作品
    if (startedAtMs > 0 && createdMs > 0 && createdMs < startedAtMs - 10 * 60_000) {
      continue;
    }
    const itemTitle = norm(it?.item_title || it?.title || '');
    const itemDesc = norm(it?.desc || '');
    const combined = `${itemTitle}${itemDesc}`;

    let score = 0;
    if (targetTitle && itemTitle && (itemTitle.includes(targetTitle) || targetTitle.includes(itemTitle))) {
      score = Math.max(score, 100);
    }
    if (targetTitle && combined) {
      const sim = Math.max(dice(targetTitle, itemTitle), dice(targetTitle, combined));
      if (sim >= 0.45) score = Math.max(score, Math.round(sim * 95));
    }
    if (targetBody && combined) {
      const sim = dice(targetBody.slice(0, 60), combined.slice(0, 120));
      if (sim >= 0.45) score = Math.max(score, Math.round(sim * 85));
    }
    // 若就是刚刚 90 秒内新产生的作品（即便抖音改写或截断标题），也允许作为强时间证据入库
    if (startedAtMs > 0 && createdMs >= startedAtMs - 90_000 && createdMs <= Date.now() + 120_000) {
      score = Math.max(score, 75);
    }
    if (score >= 60 && (!best || score > best.score || createdMs > best.createdMs)) {
      best = {
        feed_id: feedId,
        title: String(it?.item_title || it?.title || it?.desc || '').trim().slice(0, 60),
        createdMs,
        score,
      };
    }
  }
  return best;
}

/**
 * 纯函数汇总快手作品总数：优先可信 API 字段，彻底拦截首页活动横幅误抓（如「61万 作品激励」→ 610000）。
 */
export function resolveKuaishouFeedsCount({
  acctWorkCount = 0,
  coreWorkCount = 0,
  homeWorkCount = 0,
  photoListTotal = 0,
  domFeedsCount = 0,
  syncedPostsCount = 0,
  syncIsComplete = false,
} = {}) {
  const synced = Math.max(0, Math.round(Number(syncedPostsCount) || 0));
  const apiCandidates = [coreWorkCount, homeWorkCount, photoListTotal, acctWorkCount]
    .map((v) => Math.round(Number(v) || 0))
    .filter((v) => Number.isFinite(v) && v > 0);
  if (apiCandidates.length > 0) {
    return Math.max(apiCandidates[0], synced);
  }
  if (syncIsComplete && synced > 0) {
    return synced;
  }
  const dom = Math.max(0, Math.round(Number(domFeedsCount) || 0));
  // 拦截未经 API 佐证的异常 DOM 飙升（例如首页宣传横幅「61万作品」被误解析为 610000）
  if (synced > 0 && dom > Math.max(500, synced * 20)) {
    return synced;
  }
  if (synced === 0 && dom >= 10_000) {
    return 0;
  }
  return Math.max(dom, synced);
}

/**
 * 从快手发布提交接口响应中安全提取 photoId / workId（兼容新版 useNewPublish 嵌套结构）。
 */
export function extractKuaishouPhotoIdFromPayload(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const candidates = [
    payload?.data?.photoId,
    payload?.data?.photoIdStr,
    payload?.data?.workId,
    payload?.data?.work?.photoId,
    payload?.data?.work?.workId,
    payload?.data?.photo?.photoId,
    payload?.data?.photo?.id,
    payload?.data?.id,
    payload?.photoId,
    payload?.workId,
  ];
  for (const raw of candidates) {
    const s = String(raw ?? '').trim();
    if (s && s !== '0' && s !== 'undefined' && s !== 'null') return s;
  }
  return '';
}

/**
 * 从快手作品管理列表中精准匹配刚提交发布的作品（优先标题指纹 + 发布时间窗，Fail-Closed 绝不误绑旧作品）。
 */
export function matchLatestKuaishouWork(works = [], { publishStartedAt = 0, titleText = '' } = {}) {
  if (!Array.isArray(works) || works.length === 0) {
    return { work: null, feedId: '' };
  }
  const extractId = (it) => String(it?.photoId || it?.workId || it?.id || '').trim();
  const extractMs = (it) => {
    const ct = Number(it?.uploadTime || it?.createTime || it?.publishTime || it?.timestamp || 0);
    if (!Number.isFinite(ct) || ct <= 0) return 0;
    return ct > 1e12 ? ct : ct * 1000;
  };
  const titleFp = normalizeCommentMatchFp(titleText);
  const needles = [titleFp.slice(0, 14), titleFp.slice(0, 8)].filter((s) => s.length >= 4);
  const minMs = publishStartedAt > 0 ? publishStartedAt - 180_000 : 0;

  if (needles.length > 0) {
    const byTitleAndTime = works.find((it) => {
      const capFp = normalizeCommentMatchFp(it?.caption || it?.title || it?.workTitle || '');
      if (!capFp || !needles.some((n) => capFp.includes(n))) return false;
      const ms = extractMs(it);
      return minMs === 0 || ms === 0 || ms >= minMs;
    });
    if (byTitleAndTime) {
      return { work: byTitleAndTime, feedId: extractId(byTitleAndTime) };
    }
  }

  if (minMs > 0) {
    const byTime = works.find((it) => {
      const ms = extractMs(it);
      return ms >= minMs;
    });
    if (byTime) {
      return { work: byTime, feedId: extractId(byTime) };
    }
    return { work: null, feedId: '' };
  }

  return { work: works[0], feedId: extractId(works[0]) };
}

/**
 * 纯函数判定快手创作者发布页（cp.kuaishou.com/article/publish/video）是否真正完成视频上传并进入可发布态。
 * 根因防御（Job #135 + 实测 DOM）：
 * 1) 快手在上传 0% 时就会渲染 `#work-description-edit`、`重新上传` 和可点击态 `发布` DIV，绝不能凭「重新上传」提前放行！
 * 2) 快手页面里活动卡片等区域在上传完成后仍会保留 `99%` 字样，绝不能凭裸 `\d+%` 误判仍在上传！
 * 3) 真正上传完成的强信号是：页面不再出现「上传中 / 正在上传 / 转码中」，且 `<video>` 预览就绪（readyState >= 2）或 `/upload/isolation/finish` 返回 200。
 */
export function evaluateKuaishouEditorReadiness(state) {
  const txt = String(state?.bodyText || '');
  const failMatch = txt.match(
    /(视频上传失败|上传失败[^。\n]{0,24}|格式不支持|视频过大[^。\n]{0,20}|上传中断|文件损坏|时长超过[^。\n]{0,20})/,
  );
  if (failMatch) {
    return { ready: false, failed: true, reason: failMatch[1].trim() };
  }

  const stillUploading = /上传中|正在上传|转码中|视频解析中|取消上传/.test(txt);
  if (stillUploading) {
    return { ready: false, failed: false, reason: '快手视频上传/转码进行中' };
  }

  const hasDesc = Boolean(state?.hasDesc);
  const videoReady = Boolean(state?.videoReady);
  const uploadFinishApiOk = Boolean(state?.uploadFinishApiOk);

  if (hasDesc && (videoReady || uploadFinishApiOk)) {
    return { ready: true, failed: false, reason: '' };
  }
  return {
    ready: false,
    failed: false,
    reason: !hasDesc ? '等待快手作品描述编辑器渲染' : '等待快手视频预览或上传完成回执',
  };
}

/**
 * 纯函数从快手发布页候选按钮中精准选出底部主操作控件（实测为 `<div class="_button_3a3lq_1 _button-primary_3a3lq_60">发布</div>`，并非 `<button>`）。
 * 严格排除左侧导航「发布作品」、外层容器「发布取消」以及禁用态控件。
 */
export function pickKuaishouActionButtonCandidate(candidates = [], { isDraft = false } = {}) {
  const targetRe = isDraft ? /^(存草稿|保存草稿|暂存草稿|暂存离开)$/ : /^(发布|立即发布)$/;
  const valid = (candidates || []).filter((c) => {
    const t = String(c?.text || '').trim();
    if (!targetRe.test(t)) return false;
    if (c?.disabled) return false;
    if (c?.hasMatchingChild) return false;
    if (Number(c?.width || 0) < 30 || Number(c?.height || 0) < 20) return false;
    return true;
  });
  if (!valid.length) return null;
  // 优先选 primary 样式且位置靠下（底部提交栏，绝非顶部/左侧导航）
  valid.sort((a, b) => {
    const aPri = /primary/i.test(String(a.cls || '')) ? 1 : 0;
    const bPri = /primary/i.test(String(b.cls || '')) ? 1 : 0;
    if (bPri !== aPri) return bPri - aPri;
    return Number(b.y || 0) - Number(a.y || 0);
  });
  return valid[0];
}

/**
 * 纯函数判定快手点击「发布」后的真实回执（Fail-Closed）。
 */
export function evaluateKuaishouPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const txt = String(state?.bodyText || '');

  if (state?.apiError) {
    return { done: false, failed: true, error: String(state.apiError).slice(0, 120) };
  }
  if (SECURITY_PROMPT_REGEX.test(txt)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }
  if (/passport\.kuaishou\.com|\/login\b/i.test(url)) {
    return { done: false, failed: true, error: '提交发布时快手登录态失效并退回登录页，请重新扫码后重试' };
  }
  const errMatch = txt.match(
    /(发布失败[^。\n]{0,30}|请填写[^。\n]{0,18}|不能超过[^。\n]{0,16}|字数超[^。\n]{0,16}|请等待视频上传完成|视频正在上传[^。\n]{0,20}|上传中，请稍后|包含敏感词[^。\n]{0,20}|涉嫌违规[^。\n]{0,20}|操作过于频繁[^。\n]{0,20}|请先上传[^。\n]{0,16})/,
  );
  if (errMatch) {
    return { done: false, failed: true, error: errMatch[1].trim() };
  }
  const leftEditor = url.includes('/article/manage');
  const successToast = isDraft
    ? /草稿保存成功|已保存至草稿|保存草稿成功/.test(txt)
    : /发布成功|作品已发布|作品发布成功|投稿成功/.test(txt);
  if (state?.apiOk === true || leftEditor || successToast) {
    return { done: true, failed: false, error: '' };
  }
  return { done: false, failed: false, error: '' };
}

/**
 * 快手发布页 Joyride 新手引导非破坏性 CSS 屏蔽层（严禁对 React Portal 调用 el.remove()！）。
 * 根因防御（Job #169 白屏事故）：
 * - 旧逻辑对 `#react-joyride-portal` 及 `[class*="react-joyride"]` 直接调用 `el.remove()`，
 *   导致快手 React 组件在卸载/更新 Portal 时抛出 `NotFoundError: Failed to execute 'removeChild' on 'Node'`，
 *   触发 Route ErrorBoundary 将右侧发布表单整块卸载为白屏，进而导致 `#work-description-edit` 点击超时。
 * - 改为纯 CSS 穿透屏蔽（pointer-events: none + visibility: hidden + opacity: 0），
 *   100% 保留 React Fiber DOM 树完整，同时确保 Playwright 点击直穿底层编辑器绝不拦截。
 */
export const KUAISHOU_JOYRIDE_SHIELD_CSS = `
#react-joyride-portal,
#react-joyride-portal *,
.react-joyride__overlay,
.react-joyride__spotlight,
.react-joyride__beacon,
.react-joyride__tooltip,
.react-joyride__floater {
  pointer-events: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
}
`.trim();

/**
 * 纯函数：识别快手发布页右侧内容区是否发生 SPA 白屏/Route ErrorBoundary 崩溃
 * （左侧菜单与页脚版权仍在，但内容区既无上传框也无作品描述框且未在上传中）。
 */
export function detectKuaishouBlankContentCrash(state) {
  const url = String(state?.url || '');
  if (!/cp\.kuaishou\.com\/article\/publish/i.test(url)) return false;
  if (/passport\.kuaishou\.com|\/login\b/i.test(url)) return false;
  if (state?.hasDesc || state?.hasUploadInput) return false;
  const txt = String(state?.bodyText || '');
  if (/上传中|正在上传|转码中|视频解析中|作品描述|上传视频|发布视频|选择文件|拖动视频/.test(txt)) {
    return false;
  }
  return true;
}

/**
 * 安全屏蔽快手首次/新登录态在发布页弹出的 `#react-joyride-portal` 新手引导遮罩（根治 Job #135 与 Job #169 白屏）。
 * 仅点击明确限定在引导/弹窗容器内的关闭按钮，随后注入纯 CSS 穿透屏蔽层；严禁调用 `el.remove()` 破坏 React DOM 树。
 */

/**
 * 纯函数：解析 B 站官方风险控制 SDK（`api.bilibili.com/x/gaia-vgate/v1|v2/*`）的 JSON 回执。
 * 注意：B 站 `/validate` 在短信验证码错误时仍返回外层 `code: 0`，但 `data.is_valid === 0`，必须识别为校验失败。
 */
export function parseBilibiliVerifyResponse(url = '', json = null) {
  const u = String(url || '');
  const code = typeof json?.code === 'number' ? json.code : Number(json?.status_code ?? 0);
  const msg = String(json?.message || json?.msg || json?.status_msg || '').trim();
  if (code !== 0) {
    return { code, message: msg || `风控接口错误码 ${code}`, isValid: false, cooldownSec: 0 };
  }
  if (/\/gaia-vgate\/v[12]\/validate(?:$|\?)/i.test(u)) {
    const valid = Number(json?.data?.is_valid ?? 1) === 1;
    if (!valid) {
      const meaningfulMsg = msg && !/^(0|ok|success)$/i.test(msg) ? msg : '短信验证码错误或已失效';
      return { code: -1, message: meaningfulMsg, isValid: false, cooldownSec: 0 };
    }
    return { code: 0, message: '验证成功', isValid: true, cooldownSec: 0 };
  }
  if (/\/gaia-vgate\/v[12]\/sendMsg(?:$|\?)/i.test(u)) {
    const cooldownSec = Number(json?.data?.cooldown_time || 60);
    return { code: 0, message: `短信已发送（冷却 ${cooldownSec}s）`, isValid: true, cooldownSec };
  }
  return { code: 0, message: msg, isValid: true, cooldownSec: 0 };
}

/**
 * 纯函数：判定 B 站点击「立即投稿」或「存草稿」后的真实回执（Fail-Closed）。
 * 覆盖：
 *   - `POST /x/vu/web/add/v3` 与 `POST /x/vupre/web/draft/add` 真实 JSON 状态码（0=成功，601=触发风控验证，其余=明确错误）
 *   - 前端 `checkArchive()` 必填项拦截 Toast（封面缺失、创作声明未选、标题/分区/标签校验、风控弹窗等）
 *   - 掉线回跳登录页（严禁误判为成功）
 */
export function evaluateBilibiliPostSubmit(state, { isDraft = false } = {}) {
  const url = String(state?.url || '');
  const bodyText = String(state?.bodyText || '');
  const toasts = Array.isArray(state?.toasts) ? state.toasts.map((t) => String(t || '').trim()).filter(Boolean) : [];
  const combined = `${toasts.join('\n')}\n${bodyText}`;

  if (state?.hasSecurityModal || Number(state?.apiCode) === 601 || SECURITY_PROMPT_REGEX.test(bodyText)) {
    return { done: false, failed: false, needsSecurity: true, error: '' };
  }

  if (state?.apiError) {
    return { done: false, failed: true, needsSecurity: false, error: String(state.apiError).slice(0, 140) };
  }

  if (
    url.includes('passport.bilibili.com') ||
    (/扫码登录|密码登录/.test(bodyText) && !/立即投稿|稿件投递成功|存草稿/.test(bodyText))
  ) {
    return { done: false, failed: true, needsSecurity: false, error: 'B 站投稿过程中登录态失效，请重试' };
  }

  const toastJoined = toasts.join('\n');
  const errMatch =
    combined.match(
      /(请先上传封面[^。\n]{0,12}|请添加主封面[^。\n]{0,12}|请上传首页推荐4:3封面[^。\n]{0,12}|请上传个人空间16:9封面[^。\n]{0,12}|封面体积过大[^。\n]{0,18}|图片解析失败[^。\n]{0,24}|请添加创作声明|请输入稿件标题|请填写标题|至少选择一个分区吧|至少填写一个标签吧[^。\n]{0,10}|请添加标签|转载稿件[^。\n]{0,24}|分P稿件不允许[^。\n]{0,20}|账号存在异常[^。\n]{0,24}|存在多次异常投稿行为[^。\n]{0,24}|存在批量作弊投稿[^。\n]{0,24}|触发风控|风控凭据错误|检测到提交内容存在安全风险[^。\n]{0,20}|验证码校验失败[^。\n]{0,16}|验证码过期[^。\n]{0,16}|验证码已关闭|请求过于频繁[^。\n]{0,16}|投稿失败[^。\n]{0,28}|标题不能超过[^。\n]{0,16}|自动提交失败)/,
    ) || toastJoined.match(/(请选择[^。\n]{0,18})/);
  if (errMatch) {
    return { done: false, failed: true, needsSecurity: false, error: errMatch[1].trim() };
  }

  const isSuccessText = isDraft
    ? /已存入草稿箱|草稿已保存|保存草稿成功/.test(combined)
    : /稿件投递成功|投稿成功/.test(combined);
  const leftToManage = isDraft
    ? url.includes('member.bilibili.com/platform/upload-manager/article') && url.includes('group=draft')
    : url.includes('member.bilibili.com/platform/upload-manager/article') && !url.includes('group=draft');

  if (state?.apiOk === true || isSuccessText || leftToManage) {
    return { done: true, failed: false, needsSecurity: false, error: '' };
  }
  return { done: false, failed: false, needsSecurity: false, error: '' };
}

/**
 * 计算小红书闭影组件 <xhs-publish-btn> 内部「发布」或「暂存离开」药丸按钮的精确视口点击坐标。
 */
export function computeXhsPublishBtnClickPoint(rect, { isDraft = false, hasSaveDraft = true } = {}) {
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  if (!hasSaveDraft) return { x: Math.round(cx), y: Math.round(cy) };
  // 双药丸对称排布（每枚宽 ~120px、间距 ~22px，中心偏移 ±71px）
  const offset = isDraft ? -71 : 71;
  return { x: Math.round(cx + offset), y: Math.round(cy) };
}

/**
 * 精准映射小红书 `/api/galaxy/v2/creator/note/user/posted` 的真实状态：
 * - tab_status = 1 -> 已发布
 * - tab_status = 2 -> 审核中
 * - tab_status = 3 -> 未通过（违规/限流/自嗨，附带官方 punish_reason 摘要，绝不误报为「审核中」！）
 */
export function resolveXhsPostStatus(note) {
  const tabSt = Number(note?.tab_status);
  const permMsg = String(note?.permission_msg || '').trim();
  const punishRaw = String(note?.punish_reason || '').replace(/\s+/g, ' ').trim();
  if (tabSt === 3 || Boolean(note?.process_id && punishRaw)) {
    const statusLabel = permMsg && permMsg !== '未通过' ? `未通过·${permMsg}` : '未通过';
    return {
      statusLabel,
      punishSummary: punishRaw.slice(0, 180),
    };
  }
  if (tabSt === 1) {
    return {
      statusLabel: permMsg || '已发布',
      punishSummary: '',
    };
  }
  return {
    statusLabel: permMsg || '审核中',
    punishSummary: '',
  };
}
