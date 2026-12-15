/**
 * GameOS 玩家舆情与版本规划反馈服务
 *
 * 能力闭环：
 *   1. 多渠道采集入库（微信游戏圈帖子/评论/老玩家游玩时长标签 + 微信官方用户反馈工单/机型环境，预留抖音/TapTap/游戏内）；
 *   2. 入库即触发零延迟规则基线分诊（5 大根因分类 + 价值评分 + 优先级），自动屏蔽官方公告与纯水帖/表情包噪音；
 *   3. DeepSeek AI 深度筛选与提炼（单条精准打分、摘要、可执行建议）+ 一键生成「下版本规划建议」（P0 必修 / P1 调优 / P2 愿望单）；
 *   4. 全量同步状态追踪（区分「已同步」「需绑定游戏圈官方账号」「Cookie 过期」「未登录」），支持 Web 一键触发本机执行器即时拉取。
 */

import { ALL_GAMES, getGameDescriptor, resolveCanonicalGameKey } from '../shared/games';
import type {
  FeedbackCategory,
  FeedbackDeviceInfo,
  FeedbackGameOverviewRow,
  FeedbackItemType,
  FeedbackOverviewPayload,
  FeedbackPriority,
  FeedbackRoadmapBucketItem,
  FeedbackRoadmapDigest,
  FeedbackSentiment,
  FeedbackSource,
  FeedbackSyncHealthIssue,
  FeedbackSyncHealthStatus,
  FeedbackSyncHealthSummary,
  FeedbackSyncStatusRecord,
  FeedbackTriageStatus,
  PlayerFeedbackItemRecord,
} from '../shared/player-feedback';
import { getMysqlPool } from './db';
import { isRunnerOnlineForPlatform, listWechatMpSessionSnapshots } from './release-runner';
import { feedbackDeviceInfo, redactFeedbackText } from './wechat-feedback-privacy';

let feedbackTablesEnsured = false;

export async function ensurePlayerFeedbackTables(): Promise<void> {
  if (feedbackTablesEnsured) return;
  const pool = await getMysqlPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_feedback_items (
      id BIGINT NOT NULL AUTO_INCREMENT,
      game_key VARCHAR(64) NOT NULL,
      source VARCHAR(32) NOT NULL,
      item_type VARCHAR(24) NOT NULL DEFAULT 'post',
      external_id VARCHAR(128) NOT NULL,
      parent_external_id VARCHAR(128) NOT NULL DEFAULT '',
      title VARCHAR(255) NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      author_name VARCHAR(128) NOT NULL DEFAULT '',
      author_openid VARCHAR(128) NOT NULL DEFAULT '',
      author_avatar VARCHAR(512) NOT NULL DEFAULT '',
      author_tags_json TEXT NULL,
      is_official TINYINT(1) NOT NULL DEFAULT 0,
      media_urls_json TEXT NULL,
      device_info_json TEXT NULL,
      view_count INT NOT NULL DEFAULT 0,
      like_count INT NOT NULL DEFAULT 0,
      reply_count INT NOT NULL DEFAULT 0,
      published_at BIGINT NOT NULL,
      ai_triaged_at BIGINT NULL,
      ai_category VARCHAR(32) NOT NULL DEFAULT '',
      ai_sentiment VARCHAR(16) NOT NULL DEFAULT '',
      ai_value_score TINYINT NOT NULL DEFAULT 0,
      ai_is_valuable TINYINT(1) NOT NULL DEFAULT 0,
      ai_summary VARCHAR(255) NOT NULL DEFAULT '',
      ai_action_suggestion VARCHAR(512) NOT NULL DEFAULT '',
      ai_priority VARCHAR(8) NOT NULL DEFAULT '',
      triage_status VARCHAR(24) NOT NULL DEFAULT 'new',
      target_version VARCHAR(32) NOT NULL DEFAULT '',
      owner_note VARCHAR(512) NOT NULL DEFAULT '',
      synced_at BIGINT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uniq_game_src_ext (game_key, source, external_id),
      KEY idx_game_pub (game_key, published_at),
      KEY idx_game_val (game_key, ai_is_valuable, triage_status),
      KEY idx_game_cat (game_key, ai_category)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_feedback_sync_runs (
      game_key VARCHAR(64) NOT NULL,
      source VARCHAR(32) NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'ok',
      fetched_count INT NOT NULL DEFAULT 0,
      new_count INT NOT NULL DEFAULT 0,
      total_remote INT NOT NULL DEFAULT 0,
      message VARCHAR(512) NOT NULL DEFAULT '',
      synced_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, source),
      KEY idx_sync_at (synced_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_feedback_roadmaps (
      id BIGINT NOT NULL AUTO_INCREMENT,
      game_key VARCHAR(64) NOT NULL,
      window_days INT NOT NULL DEFAULT 90,
      total_analyzed INT NOT NULL DEFAULT 0,
      valuable_count INT NOT NULL DEFAULT 0,
      digest_json MEDIUMTEXT NOT NULL,
      model VARCHAR(64) NOT NULL DEFAULT '',
      created_at BIGINT NOT NULL,
      PRIMARY KEY (id),
      KEY idx_game_created (game_key, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);

  feedbackTablesEnsured = true;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw !== 'string') return raw as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapFeedbackRow(r: Record<string, unknown>): PlayerFeedbackItemRecord {
  const item: PlayerFeedbackItemRecord = {
    id: Number(r.id),
    game_key: String(r.game_key || ''),
    source: (String(r.source || 'wechat_game_circle') as FeedbackSource),
    item_type: (String(r.item_type || 'post') as FeedbackItemType),
    external_id: String(r.external_id || ''),
    parent_external_id: String(r.parent_external_id || ''),
    title: String(r.title || ''),
    content: String(r.content || ''),
    author_name: String(r.author_name || ''),
    author_openid: String(r.author_openid || ''),
    author_avatar: String(r.author_avatar || ''),
    author_tags: safeJsonParse<string[]>(r.author_tags_json, []),
    is_official: Number(r.is_official || 0) === 1,
    media_urls: safeJsonParse<string[]>(r.media_urls_json, []),
    device_info: safeJsonParse<FeedbackDeviceInfo | null>(r.device_info_json, null),
    view_count: Number(r.view_count || 0),
    like_count: Number(r.like_count || 0),
    reply_count: Number(r.reply_count || 0),
    published_at: Number(r.published_at || 0),
    ai_triaged_at: r.ai_triaged_at != null ? Number(r.ai_triaged_at) : null,
    ai_category: (String(r.ai_category || '') as FeedbackCategory | ''),
    ai_sentiment: (String(r.ai_sentiment || '') as FeedbackSentiment | ''),
    ai_value_score: Number(r.ai_value_score || 0),
    ai_is_valuable: Number(r.ai_is_valuable || 0) === 1,
    ai_summary: String(r.ai_summary || ''),
    ai_action_suggestion: String(r.ai_action_suggestion || ''),
    ai_priority: (String(r.ai_priority || '') as FeedbackPriority | ''),
    triage_status: (String(r.triage_status || 'new') as FeedbackTriageStatus),
    target_version: String(r.target_version || ''),
    owner_note: String(r.owner_note || ''),
    synced_at: Number(r.synced_at || 0),
    created_at: Number(r.created_at || 0),
    updated_at: Number(r.updated_at || 0),
  };
  // 兼容旧执行器已入库的工单：不回传身份、附件或可能带联系方式的历史分诊原文。
  if (!isWechatTicket(item.source, item.external_id)) return item;
  return {
    ...item,
    ...redactedTicketFields(item),
    ai_summary: redactFeedbackText(item.ai_summary),
    ai_action_suggestion: redactFeedbackText(item.ai_action_suggestion),
  };
}

function isWechatTicket(source: FeedbackSource, id: string): boolean {
  return source === 'wechat_mp_feedback' && id.startsWith('mp_fb_');
}

function redactedTicketFields(item: IngestFeedbackItemInput) {
  return {
    title: redactFeedbackText(item.title),
    content: redactFeedbackText(item.content),
    author_name: '微信玩家',
    author_openid: '',
    author_avatar: '',
    author_tags: [],
    media_urls: [],
    device_info: feedbackDeviceInfo(item.device_info),
  };
}

export interface FeedbackTriageHeuristicResult {
  category: FeedbackCategory;
  sentiment: FeedbackSentiment;
  value_score: number;
  is_valuable: boolean;
  priority: FeedbackPriority;
  summary: string;
  action_suggestion: string;
}

/**
 * 确定性 0 延迟基线分诊器（基于 player-community-ops 5 大根因分类）：
 * 入库瞬间立即给出可靠价值分与分类；后续 DeepSeek 深度分诊会在此基础上做更精准的语义重排。
 */
export function evaluateFeedbackHeuristic(input: {
  source: FeedbackSource;
  item_type: FeedbackItemType;
  title: string;
  content: string;
  is_official: boolean;
  author_tags?: string[];
  device_info?: FeedbackDeviceInfo | null;
  like_count?: number;
  reply_count?: number;
  view_count?: number;
}): FeedbackTriageHeuristicResult {
  if (input.is_official) {
    return {
      category: 'noise_spam',
      sentiment: 'neutral',
      value_score: 10,
      is_valuable: false,
      priority: 'P3',
      summary: '官方发布内容（公告/活动帖）',
      action_suggestion: '已自动标记为官方发帖，不计入玩家痛点统计。',
    };
  }

  const rawText = `${input.title || ''} ${input.content || ''}`.replace(/\s+/g, ' ').trim();
  const strippedEmoji = rawText.replace(/\[[^\]]{1,8}\]/g, '').replace(/[\p{Emoji_Presentation}\s.,!！?？~～]/gu, '');
  const isMpTicket = input.source === 'wechat_mp_feedback' || input.item_type === 'bug_ticket';
  const tagsText = (input.author_tags || []).join(' ');
  const isVeteran = /已玩\d+小时|通关|顶层|大佬|老玩家/.test(tagsText + ' ' + rawText);
  const engagementBonus = Math.min(12, (input.like_count || 0) * 2 + (input.reply_count || 0) * 3);

  // 纯水帖/表情包/打卡广告
  if (!isMpTicket && (strippedEmoji.length < 4 || /^(一起来玩|分享游戏|签到|打卡|顶一下|好|赞|牛)$/.test(strippedEmoji))) {
    return {
      category: 'noise_spam',
      sentiment: 'neutral',
      value_score: 15,
      is_valuable: false,
      priority: 'P3',
      summary: rawText ? `低信息量互动：${rawText.slice(0, 36)}` : '纯图片/表情互动帖',
      action_suggestion: '属常规社区水帖/分享，无需进入研发排期。',
    };
  }

  const isBug = /黑屏|白屏|闪退|卡死|卡顿|掉帧|进不去|打不开|一直闪|闪烁|花屏|报错|bug|BUG|崩溃|无法进入|点不动|没反应|无响应|加载不了|音频|没声音|功能异常/.test(rawText);
  const isSaveAd = /存档|丢档|清档|回档|回到解放前|进度重置|数据没了|进度没了|全部重置|重新开始|没了|重头|广告|看广|没发奖|没给奖励|不发奖|看不了广告|无广告|激励视频|充值|扣费|未到账/.test(rawText);
  const isBalance = /太难|过不去|卡关|打不过|数值|削弱|加强|太肝|太氪|广告太多|广告太密|弹出广告|弹窗|爆率|概率|掉率|节奏|枯燥|无聊|体力|金币不够|钻石/.test(rawText);
  const isExpectation = /货不对板|和广告不一样|宣传|骗人|虚假|看不懂|不会玩|怎么玩|没有引导|教程|提示不清/.test(rawText);
  const isSuggestion = /建议|希望|能不能|可以加|增加|新增|优化|改进|要是能|最好有|更新|还有更新吗|还更新吗|什么时候更新|不更新了吗|期待|什么时候出/.test(rawText);
  const isPositive = /好玩|上头|登顶|通关|过关|不错|挺好|喜欢|良心|解压|爽|香|美名扬|推荐/.test(rawText);

  let category: FeedbackCategory = 'feature_praise';
  let sentiment: FeedbackSentiment = 'neutral';
  let baseScore = 48;
  let priority: FeedbackPriority = 'P2';
  let action = '记录到玩家反馈池，供策划在版本规划中参考。';

  if (isBug || isMpTicket) {
    category = 'bug_crash';
    sentiment = 'negative';
    baseScore = isMpTicket ? 88 : 80;
    priority = /黑屏|白屏|闪退|进不去|一直闪|崩溃|卡死/.test(rawText) ? 'P0' : 'P1';
    const devStr = input.device_info
      ? `（设备：${[input.device_info.brand, input.device_info.model, input.device_info.system].filter(Boolean).join(' ')}）`
      : '';
    action = `优先按机型/系统复现并排查渲染或加载异常${devStr}，修复后同步回访该玩家。`;
  } else if (isSaveAd) {
    category = 'save_ad_issue';
    sentiment = 'negative';
    baseScore = 84;
    priority = 'P0';
    action = '核查存档读写与广告发奖闭环日志，优先保障奖励补发与防丢档兜底。';
  } else if (isBalance) {
    category = 'balance_monetization';
    sentiment = 'negative';
    baseScore = 72;
    priority = 'P1';
    action = '结合关卡通过率与广告频次数据评估数值曲线，纳入下版本体验调优。';
  } else if (isExpectation) {
    category = 'expectation_gap';
    sentiment = 'negative';
    baseScore = 70;
    priority = 'P1';
    action = '排查新手引导清晰度或买量素材与实机玩法的一致性，减少首日误解流失。';
  } else if (isSuggestion) {
    category = 'feature_praise';
    sentiment = 'neutral';
    baseScore = 74;
    priority = 'P2';
    action = '评估需求投入产出比，纳入后续版本功能路线图候选。';
  } else if (isPositive) {
    category = 'feature_praise';
    sentiment = 'positive';
    baseScore = strippedEmoji.length >= 18 || isVeteran ? 64 : 42;
    priority = 'P3';
    action = isVeteran
      ? '核心老玩家真实通关/长时长正向口碑，可互动点赞并沉淀为社区精华或迭代信心参考。'
      : '正向社区互动，可安排官方号点赞回复提升社区活跃度。';
  } else if (strippedEmoji.length < 10) {
    category = 'noise_spam';
    sentiment = 'neutral';
    baseScore = 24;
    priority = 'P3';
    action = '信息量较短，暂无需研发介入。';
  }

  let score = baseScore + engagementBonus + (isVeteran ? 10 : 0) + (input.device_info ? 6 : 0);
  score = Math.max(0, Math.min(100, Math.round(score)));
  const summary =
    rawText.length > 72 ? `${rawText.slice(0, 72)}…` : rawText || (isMpTicket ? '微信用户提交异常反馈' : '玩家发帖');

  return {
    category,
    sentiment,
    value_score: score,
    is_valuable: score >= 60 && category !== 'noise_spam',
    priority,
    summary,
    action_suggestion: action,
  };
}

export interface IngestFeedbackItemInput {
  source: FeedbackSource;
  item_type: FeedbackItemType;
  external_id: string;
  parent_external_id?: string;
  title?: string;
  content: string;
  author_name?: string;
  author_openid?: string;
  author_avatar?: string;
  author_tags?: string[];
  is_official?: boolean;
  media_urls?: string[];
  device_info?: FeedbackDeviceInfo | null;
  view_count?: number;
  like_count?: number;
  reply_count?: number;
  published_at?: number;
}

export interface IngestFeedbackChannelStatusInput {
  source: FeedbackSource;
  status: FeedbackSyncHealthStatus;
  fetched_count?: number;
  total_remote?: number;
  message?: string;
}

interface FeedbackBatch {
  game_key: string;
  items?: IngestFeedbackItemInput[];
  channels?: IngestFeedbackChannelStatusInput[];
}

export async function ingestPlayerFeedbackBatch(input: FeedbackBatch, options?: { atomic?: boolean }) {
  await ensurePlayerFeedbackTables();
  const gameKey = resolveCanonicalGameKey(input.game_key);
  if (!gameKey) throw new Error(`无效游戏标识: ${input.game_key}`);

  const pool = await getMysqlPool();
  if (!options?.atomic) return writeFeedbackBatch(pool, gameKey, input);

  // 官方接口按游戏提交：后续页失败仍保存已拉取页，写库失败则回滚该游戏，避免虚报新增数。
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await writeFeedbackBatch(connection, gameKey, input);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => {});
    throw error;
  } finally {
    connection.release();
  }
}

async function writeFeedbackBatch(
  pool: Pick<Awaited<ReturnType<typeof getMysqlPool>>, 'query'>,
  gameKey: string,
  input: FeedbackBatch,
) {
  const now = Date.now();
  const items = Array.isArray(input.items) ? input.items : [];
  let inserted = 0;
  let updated = 0;
  const insertedBySource = new Map<string, number>();

  for (const item of items) {
    const extId = String(item.external_id || '').trim().slice(0, 128);
    const source = (String(item.source || 'wechat_game_circle').trim() as FeedbackSource);
    if (!extId) continue;

    const raw = isWechatTicket(source, extId) ? { ...item, ...redactedTicketFields(item) } : item;
    const itemType = (String(raw.item_type || 'post').trim() as FeedbackItemType);
    const title = String(raw.title || '').trim().slice(0, 250);
    const content = String(raw.content || '').trim().slice(0, 12000);
    const authorName = String(raw.author_name || '').trim().slice(0, 120);
    const authorOpenid = String(raw.author_openid || '').trim().slice(0, 120);
    const authorAvatar = String(raw.author_avatar || '').trim().slice(0, 500);
    const authorTags = Array.isArray(raw.author_tags) ? raw.author_tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12) : [];
    const isOfficial = Boolean(raw.is_official);
    const mediaUrls = Array.isArray(raw.media_urls) ? raw.media_urls.map((u) => String(u).trim()).filter(Boolean).slice(0, 12) : [];
    const deviceInfo = raw.device_info && typeof raw.device_info === 'object' ? raw.device_info : null;
    const viewCount = Math.max(0, Number(raw.view_count || 0));
    const likeCount = Math.max(0, Number(raw.like_count || 0));
    const replyCount = Math.max(0, Number(raw.reply_count || 0));
    const publishedAt = Number(raw.published_at || 0) > 1_000_000_000_000
      ? Number(raw.published_at)
      : Number(raw.published_at || 0) > 1_000_000_000
        ? Number(raw.published_at) * 1000
        : now;

    const [existRows] = await pool.query(
      `SELECT id, ai_triaged_at, author_tags_json FROM player_feedback_items
        WHERE game_key = ? AND source = ? AND external_id = ? LIMIT 1`,
      [gameKey, source, extId],
    );
    const existing = (existRows as Array<{ id: number; ai_triaged_at: number | null; author_tags_json: string | null }>)[0];

    if (existing) {
      const mergedTags = authorTags.length > 0 ? JSON.stringify(authorTags) : existing.author_tags_json;
      await pool.query(
        `UPDATE player_feedback_items
            SET title = CASE WHEN ? <> '' THEN ? ELSE title END,
                content = CASE WHEN ? <> '' THEN ? ELSE content END,
                author_name = CASE WHEN ? <> '' THEN ? ELSE author_name END,
                author_avatar = CASE WHEN ? <> '' THEN ? ELSE author_avatar END,
                author_tags_json = COALESCE(?, author_tags_json),
                is_official = ?,
                media_urls_json = CASE WHEN ? <> '[]' THEN ? ELSE media_urls_json END,
                device_info_json = COALESCE(?, device_info_json),
                view_count = GREATEST(view_count, ?),
                like_count = GREATEST(like_count, ?),
                reply_count = GREATEST(reply_count, ?),
                synced_at = ?,
                updated_at = ?
          WHERE id = ?`,
        [
          title, title,
          content, content,
          authorName, authorName,
          authorAvatar, authorAvatar,
          mergedTags,
          isOfficial ? 1 : 0,
          JSON.stringify(mediaUrls), JSON.stringify(mediaUrls),
          deviceInfo ? JSON.stringify(deviceInfo) : null,
          viewCount, likeCount, replyCount,
          now, now,
          existing.id,
        ],
      );
      updated += 1;
    } else {
      const h = evaluateFeedbackHeuristic({
        source,
        item_type: itemType,
        title,
        content,
        is_official: isOfficial,
        author_tags: authorTags,
        device_info: deviceInfo,
        like_count: likeCount,
        reply_count: replyCount,
        view_count: viewCount,
      });

      await pool.query(
        `INSERT INTO player_feedback_items (
           game_key, source, item_type, external_id, parent_external_id,
           title, content, author_name, author_openid, author_avatar,
           author_tags_json, is_official, media_urls_json, device_info_json,
           view_count, like_count, reply_count, published_at,
           ai_triaged_at, ai_category, ai_sentiment, ai_value_score, ai_is_valuable,
           ai_summary, ai_action_suggestion, ai_priority,
           triage_status, target_version, owner_note,
           synced_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 'new', '', '', ?, ?, ?)`,
        [
          gameKey,
          source,
          itemType,
          extId,
          String(raw.parent_external_id || '').trim().slice(0, 128),
          title,
          content,
          authorName,
          authorOpenid,
          authorAvatar,
          JSON.stringify(authorTags),
          isOfficial ? 1 : 0,
          JSON.stringify(mediaUrls),
          deviceInfo ? JSON.stringify(deviceInfo) : null,
          viewCount,
          likeCount,
          replyCount,
          publishedAt,
          h.category,
          h.sentiment,
          h.value_score,
          h.is_valuable ? 1 : 0,
          h.summary.slice(0, 250),
          h.action_suggestion.slice(0, 500),
          h.priority,
          now,
          now,
          now,
        ],
      );
      inserted += 1;
      insertedBySource.set(source, (insertedBySource.get(source) || 0) + 1);
    }
  }

  for (const ch of Array.isArray(input.channels) ? input.channels : []) {
    const src = ch.source;
    const status = ch.status || 'ok';
    const fetched = Math.max(0, Number(ch.fetched_count || 0));
    const totalRemote = Math.max(0, Number(ch.total_remote || 0));
    const newCount = insertedBySource.get(src) || 0;
    const msg = String(ch.message || '').trim().slice(0, 500);
    await pool.query(
      `INSERT INTO player_feedback_sync_runs (
         game_key, source, status, fetched_count, new_count, total_remote, message, synced_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         status = VALUES(status),
         fetched_count = VALUES(fetched_count),
         new_count = VALUES(new_count),
         total_remote = VALUES(total_remote),
         message = VALUES(message),
         synced_at = VALUES(synced_at),
         updated_at = VALUES(updated_at)`,
      [gameKey, src, status, fetched, newCount, totalRemote, msg, now, now],
    );
  }

  return { ok: true, game_key: gameKey, inserted, updated, total_processed: items.length };
}

export function computeFeedbackSyncHealth(input: {
  games: FeedbackGameOverviewRow[];
  filterGameKey?: string;
  runnerOnline: boolean;
  latestItemAt: number | null;
  latestValuableAt: number | null;
  hiddenNewerCount: number;
  nowMs?: number;
}): FeedbackSyncHealthSummary {
  const now = input.nowMs ?? Date.now();
  const scopedGames =
    input.filterGameKey && input.filterGameKey !== 'all'
      ? input.games.filter((g) => g.game_key === input.filterGameKey)
      : input.games;

  let lastSyncAt: number | null = null;
  let lastOkSyncAt: number | null = null;
  let okChannels = 0;
  let errorChannels = 0;
  let expiredChannels = 0;
  let needsBindChannels = 0;
  let circleOk = 0;
  const issues: FeedbackSyncHealthIssue[] = [];

  for (const g of scopedGames) {
    for (const ch of g.channels || []) {
      const syncedAt = Number(ch.synced_at || 0);
      if (syncedAt > 0 && (lastSyncAt == null || syncedAt > lastSyncAt)) lastSyncAt = syncedAt;
      if (ch.status === 'ok') {
        okChannels += 1;
        if (ch.source === 'wechat_game_circle') circleOk += 1;
        if (syncedAt > 0 && (lastOkSyncAt == null || syncedAt > lastOkSyncAt)) lastOkSyncAt = syncedAt;
      } else if (ch.status === 'needs_bind') {
        needsBindChannels += 1;
      } else if (ch.status === 'cookie_expired') {
        expiredChannels += 1;
        issues.push({
          game_key: g.game_key,
          display_name: g.display_name,
          source: ch.source,
          status: ch.status,
          message: ch.message || '微信登录态已过期，需扫码续期',
          synced_at: syncedAt,
        });
      } else {
        errorChannels += 1;
        issues.push({
          game_key: g.game_key,
          display_name: g.display_name,
          source: ch.source,
          status: ch.status,
          message: ch.message || '同步接口异常',
          synced_at: syncedAt,
        });
      }
    }
  }

  const staleMinutes = lastOkSyncAt != null ? Math.max(0, Math.floor((now - lastOkSyncAt) / 60_000)) : null;
  const reasons: string[] = [];

  if (!input.runnerOnline) {
    reasons.push('本机执行器离线，微信游戏圈暂无法拉取最新帖子（微信官方用户反馈不受影响）');
  }
  if (expiredChannels > 0) {
    const firstExp = issues.find((i) => i.status === 'cookie_expired');
    reasons.push(
      `有 ${expiredChannels} 个渠道登录态过期（${firstExp?.display_name || ''}：${firstExp?.message || '请扫码续期'}）`,
    );
  }
  if (errorChannels > 0) {
    const firstErr = issues.find((i) => i.status === 'error');
    const srcLabel =
      firstErr?.source === 'wechat_game_circle'
        ? '游戏圈'
        : firstErr?.source === 'wechat_mp_feedback'
          ? '微信用户反馈'
          : firstErr?.source === 'taptap_review'
            ? 'TapTap'
            : firstErr?.source || '渠道';
    reasons.push(
      `有 ${errorChannels} 个渠道拉取报错（${firstErr?.display_name || ''} ${srcLabel}：${firstErr?.message || '请求失败'}）`,
    );
  }
  if (lastOkSyncAt == null) {
    reasons.push('尚未有成功的同步记录，当前数据可能为空或非最新');
  } else if (staleMinutes != null && staleMinutes >= 120) {
    const hours = (staleMinutes / 60).toFixed(1).replace(/\.0$/, '');
    reasons.push(`距离上次成功同步已过去 ${hours} 小时，当前内容可能不是最新`);
  }

  let status: 'ok' | 'partial' | 'stale' | 'error' = 'ok';
  if (
    (okChannels === 0 && (errorChannels + expiredChannels > 0 || !input.runnerOnline)) ||
    (expiredChannels > 0 && circleOk === 0 && issues.some((i) => i.source === 'wechat_game_circle'))
  ) {
    status = 'error';
  } else if (lastOkSyncAt == null || (staleMinutes != null && staleMinutes >= 120)) {
    status = 'stale';
  } else if (!input.runnerOnline || errorChannels > 0 || expiredChannels > 0) {
    status = 'partial';
  }

  let headline = '舆情同步正常，已是最新';
  if (status === 'error') {
    headline = '舆情拉取失败，当前未更新到最新';
  } else if (status === 'stale') {
    headline = '舆情较久未更新，当前可能不是最新';
  } else if (status === 'partial') {
    headline = '部分渠道同步异常，最新内容可能不全';
  } else if (staleMinutes != null) {
    headline =
      staleMinutes <= 1
        ? '刚刚已同步至最新'
        : staleMinutes < 60
          ? `${staleMinutes} 分钟前已同步至最新`
          : `${Math.floor(staleMinutes / 60)} 小时前已同步`;
  }

  return {
    status,
    runner_online: input.runnerOnline,
    last_sync_at: lastSyncAt,
    last_ok_sync_at: lastOkSyncAt,
    stale_minutes: staleMinutes,
    ok_channels: okChannels,
    error_channels: errorChannels,
    expired_channels: expiredChannels,
    needs_bind_channels: needsBindChannels,
    latest_item_at: input.latestItemAt,
    latest_valuable_at: input.latestValuableAt,
    hidden_newer_count: Math.max(0, Number(input.hiddenNewerCount || 0)),
    headline,
    reasons,
    issues: issues.slice(0, 12),
  };
}

export async function getPlayerFeedbackOverview(opts?: {
  days?: number;
  game_key?: string;
}): Promise<FeedbackOverviewPayload> {
  await ensurePlayerFeedbackTables();
  const pool = await getMysqlPool();
  const windowDays = opts?.days !== undefined ? Math.max(0, Math.min(3650, Number(opts.days) || 0)) : 30;
  const sinceTs = windowDays > 0 ? Date.now() - windowDays * 86_400_000 : 0;
  const filterGameKey =
    opts?.game_key && opts.game_key !== 'all' ? resolveCanonicalGameKey(opts.game_key) || opts.game_key : '';

  const winWhere = sinceTs > 0 ? 'WHERE published_at >= ?' : '';
  const winParams = sinceTs > 0 ? [sinceTs] : [];

  const breakdownWhereParts: string[] = ['is_official = 0'];
  const breakdownParams: unknown[] = [];
  if (sinceTs > 0) {
    breakdownWhereParts.push('published_at >= ?');
    breakdownParams.push(sinceTs);
  }
  if (filterGameKey) {
    breakdownWhereParts.push('game_key = ?');
    breakdownParams.push(filterGameKey);
  }
  const breakdownWhereSql = `WHERE ${breakdownWhereParts.join(' AND ')}`;

  const latestWhereSql = filterGameKey ? 'WHERE is_official = 0 AND game_key = ?' : 'WHERE is_official = 0';
  const latestParams = filterGameKey ? [filterGameKey] : [];

  const [[aggRows], [archiveRows], [catRows], [srcRows], [syncRows], [latestRows], mpSessionMap, runnerOnline] = await Promise.all([
    pool.query(
      `SELECT game_key,
              COUNT(*) AS total_items,
              SUM(CASE WHEN is_official = 0 THEN 1 ELSE 0 END) AS player_items,
              SUM(CASE WHEN is_official = 0 AND ai_is_valuable = 1 THEN 1 ELSE 0 END) AS valuable_count,
              SUM(CASE WHEN is_official = 0 AND ai_priority = 'P0' AND triage_status IN ('new', 'planned') THEN 1 ELSE 0 END) AS p0_bug_count,
              SUM(CASE WHEN triage_status = 'planned' THEN 1 ELSE 0 END) AS planned_count,
              SUM(CASE WHEN is_official = 0 AND ai_is_valuable = 1 AND triage_status = 'new' THEN 1 ELSE 0 END) AS unread_valuable_count,
              MAX(published_at) AS last_feedback_at
         FROM player_feedback_items
         ${winWhere}
        GROUP BY game_key`,
      winParams,
    ),
    pool.query(
      `SELECT game_key,
              SUM(CASE WHEN is_official = 0 THEN 1 ELSE 0 END) AS archive_player_items,
              SUM(CASE WHEN is_official = 0 AND ai_is_valuable = 1 THEN 1 ELSE 0 END) AS archive_valuable_count,
              MAX(published_at) AS all_last_feedback_at
         FROM player_feedback_items
        GROUP BY game_key`,
    ),
    pool.query(
      `SELECT ai_category, COUNT(*) AS cnt
         FROM player_feedback_items
         ${breakdownWhereSql}
        GROUP BY ai_category`,
      breakdownParams,
    ),
    pool.query(
      `SELECT source, COUNT(*) AS cnt
         FROM player_feedback_items
         ${breakdownWhereSql}
        GROUP BY source`,
      breakdownParams,
    ),
    pool.query(`SELECT * FROM player_feedback_sync_runs ORDER BY synced_at DESC`),
    pool.query(
      `SELECT MAX(published_at) AS latest_item_at,
              MAX(CASE WHEN ai_is_valuable = 1 THEN published_at ELSE NULL END) AS latest_valuable_at
         FROM player_feedback_items
         ${latestWhereSql}`,
      latestParams,
    ),
    listWechatMpSessionSnapshots().catch(() => new Map()),
    isRunnerOnlineForPlatform('wechat').catch(() => false),
  ]);

  const aggMap = new Map<string, Record<string, unknown>>();
  for (const r of aggRows as Array<Record<string, unknown>>) {
    aggMap.set(String(r.game_key), r);
  }
  const archiveMap = new Map<string, Record<string, unknown>>();
  for (const r of archiveRows as Array<Record<string, unknown>>) {
    archiveMap.set(String(r.game_key), r);
  }

  const categoryCounts: Record<FeedbackCategory, number> = {
    bug_crash: 0,
    save_ad_issue: 0,
    balance_monetization: 0,
    expectation_gap: 0,
    feature_praise: 0,
    noise_spam: 0,
  };
  for (const r of catRows as Array<{ ai_category?: string; cnt?: number }>) {
    const k = String(r.ai_category || '') as FeedbackCategory;
    if (k in categoryCounts) categoryCounts[k] = Number(r.cnt || 0);
  }

  const sourceCounts: Record<FeedbackSource, number> = {
    wechat_game_circle: 0,
    wechat_mp_feedback: 0,
    wechat_channels_comment: 0,
    taptap_review: 0,
    douyin_comment: 0,
    in_game_feedback: 0,
  };
  for (const r of srcRows as Array<{ source?: string; cnt?: number }>) {
    const k = String(r.source || '') as FeedbackSource;
    if (k in sourceCounts) sourceCounts[k] = Number(r.cnt || 0);
  }

  const syncByGame = new Map<string, FeedbackSyncStatusRecord[]>();
  for (const r of syncRows as Array<Record<string, unknown>>) {
    const gk = String(r.game_key || '');
    const list = syncByGame.get(gk) || [];
    list.push({
      game_key: gk,
      source: String(r.source || 'wechat_game_circle') as FeedbackSource,
      status: String(r.status || 'ok') as FeedbackSyncHealthStatus,
      fetched_count: Number(r.fetched_count || 0),
      new_count: Number(r.new_count || 0),
      total_remote: Number(r.total_remote || 0),
      message: String(r.message || ''),
      synced_at: Number(r.synced_at || 0),
    });
    syncByGame.set(gk, list);
  }

  let totalItems = 0;
  let playerItems = 0;
  let valuableCount = 0;
  let p0BugCount = 0;
  let plannedCount = 0;
  let connectedGames = 0;
  let archivePlayerItems = 0;
  let archiveValuableCount = 0;

  const games: FeedbackGameOverviewRow[] = ALL_GAMES.map((g) => {
    const a = aggMap.get(g.gameKey) || {};
    const ar = archiveMap.get(g.gameKey) || {};
    const channels = syncByGame.get(g.gameKey) || [];
    const mpSnap = mpSessionMap.get(g.gameKey);
    const mpAlive = Boolean(mpSnap && mpSnap.session_alive);
    const ti = Number(a.total_items || 0);
    const pi = Number(a.player_items || 0);
    const vc = Number(a.valuable_count || 0);
    const p0 = Number(a.p0_bug_count || 0);
    const pl = Number(a.planned_count || 0);
    const uv = Number(a.unread_valuable_count || 0);
    const apiCnt = Number(ar.archive_player_items || 0);
    const avcCnt = Number(ar.archive_valuable_count || 0);

    totalItems += ti;
    playerItems += pi;
    valuableCount += vc;
    p0BugCount += p0;
    plannedCount += pl;
    archivePlayerItems += apiCnt;
    archiveValuableCount += avcCnt;
    if (mpAlive || channels.some((c) => c.status === 'ok')) connectedGames += 1;

    return {
      game_key: g.gameKey,
      display_name: g.displayName,
      total_items: ti,
      player_items: pi,
      valuable_count: vc,
      p0_bug_count: p0,
      planned_count: pl,
      unread_valuable_count: uv,
      archive_player_items: apiCnt,
      last_feedback_at:
        a.last_feedback_at != null
          ? Number(a.last_feedback_at)
          : ar.all_last_feedback_at != null
            ? Number(ar.all_last_feedback_at)
            : null,
      channels,
      mp_session_alive: mpAlive,
    };
  });

  // 排序：有近期 P0/高价值反馈或已同步的游戏优先排前面
  games.sort((a, b) => {
    if (b.p0_bug_count !== a.p0_bug_count) return b.p0_bug_count - a.p0_bug_count;
    if (b.valuable_count !== a.valuable_count) return b.valuable_count - a.valuable_count;
    if (b.archive_player_items !== a.archive_player_items) return b.archive_player_items - a.archive_player_items;
    if (Number(b.mp_session_alive) !== Number(a.mp_session_alive)) return Number(b.mp_session_alive) - Number(a.mp_session_alive);
    return b.total_items - a.total_items;
  });

  const latestRow = (latestRows as Array<{ latest_item_at?: number | null; latest_valuable_at?: number | null }>)[0] || {};
  const latestItemAt = latestRow.latest_item_at != null ? Number(latestRow.latest_item_at) : null;
  const latestValuableAt = latestRow.latest_valuable_at != null ? Number(latestRow.latest_valuable_at) : null;
  let hiddenNewerCount = 0;
  if (latestItemAt != null && (latestValuableAt == null || latestItemAt > latestValuableAt)) {
    const cutoff = Math.max(latestValuableAt || 0, Date.now() - 7 * 86_400_000);
    const hiddenParams: unknown[] = [cutoff];
    const hiddenGameClause = filterGameKey ? ' AND game_key = ?' : '';
    if (filterGameKey) hiddenParams.push(filterGameKey);
    const [hiddenRows] = await pool.query(
      `SELECT COUNT(*) AS cnt
         FROM player_feedback_items
        WHERE is_official = 0
          AND ai_is_valuable = 0
          AND published_at > ?${hiddenGameClause}`,
      hiddenParams,
    );
    hiddenNewerCount = Number((hiddenRows as Array<{ cnt?: number }>)[0]?.cnt || 0);
  }

  const syncHealth = computeFeedbackSyncHealth({
    games,
    filterGameKey,
    runnerOnline,
    latestItemAt,
    latestValuableAt,
    hiddenNewerCount,
  });

  return {
    window_days: windowDays,
    games,
    summary: {
      total_items: totalItems,
      player_items: playerItems,
      valuable_count: valuableCount,
      p0_bug_count: p0BugCount,
      planned_count: plannedCount,
      connected_games: connectedGames,
      archive_player_items: archivePlayerItems,
      archive_valuable_count: archiveValuableCount,
    },
    category_counts: categoryCounts,
    source_counts: sourceCounts,
    sync_health: syncHealth,
  };
}

export async function listPlayerFeedbackItems(filters: {
  game_key?: string;
  source?: string;
  category?: string;
  triage_status?: string;
  days?: number;
  sort?: 'latest' | 'value';
  valuable_only?: boolean;
  include_official?: boolean;
  search?: string;
  limit?: number;
}): Promise<{ items: PlayerFeedbackItemRecord[]; total: number; window_days: number }> {
  await ensurePlayerFeedbackTables();
  const pool = await getMysqlPool();

  const where: string[] = [];
  const params: unknown[] = [];
  const windowDays = filters.days !== undefined ? Math.max(0, Math.min(3650, Number(filters.days) || 0)) : 0;

  if (windowDays > 0) {
    where.push('published_at >= ?');
    params.push(Date.now() - windowDays * 86_400_000);
  }
  if (filters.game_key && filters.game_key !== 'all') {
    const gk = resolveCanonicalGameKey(filters.game_key);
    if (gk) {
      where.push('game_key = ?');
      params.push(gk);
    }
  }
  if (filters.source && filters.source !== 'all') {
    where.push('source = ?');
    params.push(filters.source);
  }
  if (filters.category && filters.category !== 'all') {
    where.push('ai_category = ?');
    params.push(filters.category);
  }
  if (filters.triage_status && filters.triage_status !== 'all') {
    where.push('triage_status = ?');
    params.push(filters.triage_status);
  }
  if (filters.valuable_only) {
    where.push('ai_is_valuable = 1');
  }
  if (!filters.include_official) {
    where.push('is_official = 0');
  }
  if (filters.search && filters.search.trim()) {
    const q = `%${filters.search.trim()}%`;
    where.push('(title LIKE ? OR content LIKE ? OR author_name LIKE ? OR ai_summary LIKE ?)');
    params.push(q, q, q, q);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(200, Number(filters.limit || 80)));
  const recentCutoff = Date.now() - 30 * 86_400_000;
  const orderSql =
    filters.sort === 'value'
      ? `ORDER BY CASE WHEN published_at >= ${recentCutoff} THEN 0 ELSE 1 END ASC,
                  CASE WHEN ai_priority = 'P0' AND triage_status IN ('new', 'planned') THEN 0 ELSE 1 END ASC,
                  ai_value_score DESC,
                  published_at DESC`
      : `ORDER BY published_at DESC, ai_value_score DESC`;

  const [[countRows], [rows]] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS cnt FROM player_feedback_items ${whereSql}`, params),
    pool.query(`SELECT * FROM player_feedback_items ${whereSql} ${orderSql} LIMIT ?`, [...params, limit]),
  ]);

  return {
    items: (rows as Array<Record<string, unknown>>).map(mapFeedbackRow),
    total: Number((countRows as Array<{ cnt: number }>)[0]?.cnt || 0),
    window_days: windowDays,
  };
}

export async function updateFeedbackItemTriage(
  itemId: number,
  input: {
    triage_status?: FeedbackTriageStatus;
    target_version?: string;
    owner_note?: string;
    ai_priority?: FeedbackPriority;
    ai_is_valuable?: boolean;
  },
): Promise<PlayerFeedbackItemRecord | null> {
  await ensurePlayerFeedbackTables();
  const pool = await getMysqlPool();
  const now = Date.now();

  const sets: string[] = ['updated_at = ?'];
  const params: unknown[] = [now];
  if (input.triage_status) {
    sets.push('triage_status = ?');
    params.push(input.triage_status);
  }
  if (typeof input.target_version === 'string') {
    sets.push('target_version = ?');
    params.push(input.target_version.trim().slice(0, 32));
  }
  if (typeof input.owner_note === 'string') {
    sets.push('owner_note = ?');
    params.push(input.owner_note.trim().slice(0, 500));
  }
  if (input.ai_priority) {
    sets.push('ai_priority = ?');
    params.push(input.ai_priority);
  }
  if (typeof input.ai_is_valuable === 'boolean') {
    sets.push('ai_is_valuable = ?');
    params.push(input.ai_is_valuable ? 1 : 0);
  }
  params.push(itemId);

  await pool.query(`UPDATE player_feedback_items SET ${sets.join(', ')} WHERE id = ?`, params);
  const [rows] = await pool.query(`SELECT * FROM player_feedback_items WHERE id = ? LIMIT 1`, [itemId]);
  const first = (rows as Array<Record<string, unknown>>)[0];
  return first ? mapFeedbackRow(first) : null;
}

// ============================================================================
// DeepSeek AI 深度价值筛选 + 下版本规划建议生成
// ============================================================================

async function callDeepSeekJson<T>(systemPrompt: string, userPrompt: string, maxTimeoutMs = 34_000): Promise<{ ok: boolean; model: string; data?: T; error?: string }> {
  const apiKey = (process.env.DEEPSEEK_API_KEY || '').trim();
  const baseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(/\/+$/, '');
  const model = (process.env.DEEPSEEK_MODEL || 'deepseek-chat').trim();
  const timeoutMs = Math.max(12_000, Math.min(maxTimeoutMs, Number(process.env.DEEPSEEK_TIMEOUT_MS || maxTimeoutMs)));
  if (!apiKey) {
    return { ok: false, model: 'heuristic', error: 'DEEPSEEK_API_KEY 未配置，已自动降级为规则引擎' };
  }

  const tryModels = model === 'deepseek-chat' ? ['deepseek-chat'] : [model, 'deepseek-chat'];
  let lastErr = '';

  for (const m of tryModels) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${baseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: m,
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        lastErr = `HTTP ${res.status}: ${txt.slice(0, 180)}`;
        continue;
      }
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      const raw = json?.choices?.[0]?.message?.content || '';
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned) as T;
      return { ok: true, model: m, data: parsed };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err instanceof Error ? err.message : String(err);
    }
  }
  return { ok: false, model: 'heuristic', error: lastErr || 'DeepSeek 调用失败' };
}

function isObviousCheckinNoise(item: PlayerFeedbackItemRecord): boolean {
  if (item.source === 'wechat_mp_feedback' || item.source === 'taptap_review' || item.source === 'in_game_feedback') {
    return false;
  }
  if (item.device_info) return false;
  const raw = `${item.title || ''} ${item.content || ''}`.trim();
  const stripped = raw
    .replace(/\[(?:图片\/视频帖|视频帖|图片帖|强|旺柴|捂脸|偷笑|微笑|呲牙|赞|玫瑰|鼓掌|加油|抱拳|握手|合十|咖啡|啤酒|爱心|心碎|菜刀|西瓜|转发|打卡)\]/g, '')
    .replace(/[\s\p{P}\p{S}\d]+/gu, '')
    .trim();
  if (!stripped) return true;
  if (/^(打卡|签到|冒泡|路过|顶|顶一下|好|不错|加油|来了|第一|沙发|每日打卡|打卡一天)$/.test(stripped)) {
    return true;
  }
  return stripped.length < 3 && item.reply_count === 0;
}

/**
 * 使用 DeepSeek AI 对某款游戏（或全盘）的玩家反馈逐条深度筛选打分、分类与提炼行动建议。
 * 对纯打卡/空白表情帖直接 0ms 规则判定为 noise_spam，实质性玩家发声按每批 20 条分块送 DeepSeek 深度分析。
 */
export async function runAiTriageForFeedback(opts: {
  game_key?: string;
  force_recheck?: boolean;
  limit?: number;
}): Promise<{ ok: boolean; triaged_count: number; valuable_count: number; model: string; fallback_reason?: string }> {
  await ensurePlayerFeedbackTables();
  const pool = await getMysqlPool();
  const where: string[] = ['is_official = 0'];
  const params: unknown[] = [];

  if (opts.game_key && opts.game_key !== 'all') {
    const gk = resolveCanonicalGameKey(opts.game_key);
    if (gk) {
      where.push('game_key = ?');
      params.push(gk);
    }
  }
  if (!opts.force_recheck) {
    where.push('ai_triaged_at IS NULL');
  }
  const limit = Math.max(1, Math.min(120, Number(opts.limit || 60)));

  const [rows] = await pool.query(
    `SELECT * FROM player_feedback_items
      WHERE ${where.join(' AND ')}
      ORDER BY published_at DESC
      LIMIT ?`,
    [...params, limit],
  );
  const items = (rows as Array<Record<string, unknown>>).map(mapFeedbackRow);
  if (!items.length) {
    return { ok: true, triaged_count: 0, valuable_count: 0, model: 'noop' };
  }

  const now = Date.now();
  const noiseItems: PlayerFeedbackItemRecord[] = [];
  const substantiveItems: PlayerFeedbackItemRecord[] = [];
  for (const item of items) {
    if (isObviousCheckinNoise(item)) {
      noiseItems.push(item);
    } else {
      substantiveItems.push(item);
    }
  }

  let triaged = 0;
  let valuable = 0;

  // 1) 纯打卡/表情水帖 0ms 规则归档，不浪费 LLM Token 与超时预算
  for (const item of noiseItems) {
    await pool.query(
      `UPDATE player_feedback_items
          SET ai_triaged_at = ?,
              ai_category = 'noise_spam',
              ai_sentiment = 'neutral',
              ai_value_score = 8,
              ai_is_valuable = 0,
              ai_summary = '日常打卡或表情互动，无具体研发诉求',
              ai_action_suggestion = '无需研发处理',
              ai_priority = 'P3',
              updated_at = ?
        WHERE id = ?`,
      [now, now, item.id],
    );
    triaged += 1;
  }

  if (!substantiveItems.length) {
    return { ok: true, triaged_count: triaged, valuable_count: 0, model: 'fast-noise-filter' };
  }

  const systemPrompt = `你是顶级微信/抖音/TapTap小游戏制作人兼资深社区运营总监，负责从杂乱的游戏圈帖子、评论、TapTap评价、视频号评论与用户反馈工单中，精准筛出对「下版本研发规划」真正有价值的玩家声音。

请严格按 JSON 返回：{"items":[{ "id": number, "category": "bug_crash"|"save_ad_issue"|"balance_monetization"|"expectation_gap"|"feature_praise"|"noise_spam", "sentiment": "negative"|"neutral"|"positive", "value_score": 0-100, "is_valuable": boolean, "priority": "P0"|"P1"|"P2"|"P3", "summary": "25字以内直击本质的一句话摘要", "action_suggestion": "具体可执行的研发/数值/运营动作建议（50字以内）" }]}

打分铁律：
- 85-100 (P0): 明确可复现的黑屏/闪退/闪烁/丢档/回档/进度重置（如“一朝回到解放前”“进度没了”）/广告未发奖（尤其带具体机型或系统信息）或 1-2星严重负面体验
- 65-84 (P1): 明确指出卡关/数值失衡/找不到道具或攻略缺失/广告太密/引导误解，或来自核心老玩家（如已玩数百小时/通关顶层）的具体玩法改进建议
- 60-64 (P2): 有真实玩家体验洞察的夸赞、催更/更新询问（如“游戏还有更新吗”“什么时候更新”）、提问或轻量建议（如明确提到哪个关卡/玩法/题材很爽、值得放大）
- 0-59 (P3, is_valuable=false): 纯打卡、纯表情包（[强]/[爱心]）、无任何文字诉求的分享转发、泛泛的“一起来玩”`;

  interface AiTriageRow {
    id: number;
    category?: FeedbackCategory;
    sentiment?: FeedbackSentiment;
    value_score?: number;
    is_valuable?: boolean;
    priority?: FeedbackPriority;
    summary?: string;
    action_suggestion?: string;
  }

  const validCats = new Set<string>(['bug_crash', 'save_ad_issue', 'balance_monetization', 'expectation_gap', 'feature_praise', 'noise_spam']);
  const validSent = new Set<string>(['negative', 'neutral', 'positive']);
  const validPrio = new Set<string>(['P0', 'P1', 'P2', 'P3']);

  const aiMap = new Map<number, AiTriageRow>();
  let usedModel = 'heuristic';
  let fallbackReason: string | undefined;

  const CHUNK_SIZE = 20;
  for (let i = 0; i < substantiveItems.length; i += CHUNK_SIZE) {
    const chunk = substantiveItems.slice(i, i + CHUNK_SIZE);
    const compactInput = chunk.map((x) => ({
      id: x.id,
      game: getGameDescriptor(x.game_key)?.displayName || x.game_key,
      source: x.source,
      type: x.item_type,
      author: x.author_name,
      author_tags: x.author_tags,
      title: x.title,
      content: x.content.slice(0, 420),
      device: x.device_info
        ? [x.device_info.brand, x.device_info.model, x.device_info.system, x.device_info.cpuType].filter(Boolean).join(' / ')
        : '',
      stats: { views: x.view_count, likes: x.like_count, replies: x.reply_count },
    }));

    const llm = await callDeepSeekJson<{ items?: AiTriageRow[] }>(
      systemPrompt,
      JSON.stringify({ feedback_items: compactInput }),
    );
    if (llm.ok && Array.isArray(llm.data?.items)) {
      usedModel = llm.model;
      for (const row of llm.data.items) {
        if (row && Number(row.id) > 0) aiMap.set(Number(row.id), row);
      }
    } else if (!fallbackReason && llm.error) {
      fallbackReason = llm.error;
    }
  }

  for (const item of substantiveItems) {
    const ai = aiMap.get(item.id);
    const h = evaluateFeedbackHeuristic(item);
    let category = ai?.category && validCats.has(ai.category) ? ai.category : h.category;
    const sentiment = ai?.sentiment && validSent.has(ai.sentiment) ? ai.sentiment : h.sentiment;
    let score = typeof ai?.value_score === 'number' && Number.isFinite(ai.value_score)
      ? Math.max(0, Math.min(100, Math.round(ai.value_score)))
      : h.value_score;
    let isValuable = typeof ai?.is_valuable === 'boolean' ? ai.is_valuable : score >= 60 && category !== 'noise_spam';
    let priority = ai?.priority && validPrio.has(ai.priority) ? ai.priority : h.priority;
    // 防漏兜底：规则基线命中明确丢档/回档/严重故障（P0）时，绝不被 LLM 误压成低价值水帖
    if (h.priority === 'P0' && (h.category === 'save_ad_issue' || h.category === 'bug_crash') && !isValuable) {
      category = h.category;
      score = Math.max(score, 80);
      isValuable = true;
      priority = 'P1';
    }
    const summary = String(ai?.summary || h.summary).trim().slice(0, 250);
    const action = String(ai?.action_suggestion || h.action_suggestion).trim().slice(0, 500);

    await pool.query(
      `UPDATE player_feedback_items
          SET ai_triaged_at = ?,
              ai_category = ?,
              ai_sentiment = ?,
              ai_value_score = ?,
              ai_is_valuable = ?,
              ai_summary = ?,
              ai_action_suggestion = ?,
              ai_priority = ?,
              updated_at = ?
        WHERE id = ?`,
      [now, category, sentiment, score, isValuable ? 1 : 0, summary, action, priority, now, item.id],
    );
    triaged += 1;
    if (isValuable) valuable += 1;
  }

  return {
    ok: true,
    triaged_count: triaged,
    valuable_count: valuable,
    model: usedModel,
    fallback_reason: usedModel === 'heuristic' ? fallbackReason : undefined,
  };
}

function buildFallbackRoadmap(gameKey: string, windowDays: number, items: PlayerFeedbackItemRecord[]): FeedbackRoadmapDigest {
  const valuable = items.filter((x) => !x.is_official && x.ai_is_valuable);
  const toBucket = (x: PlayerFeedbackItemRecord): FeedbackRoadmapBucketItem => ({
    title: x.ai_summary || x.title || x.content.slice(0, 32),
    priority: (x.ai_priority || 'P2') as FeedbackPriority,
    category: (x.ai_category || 'feature_praise') as FeedbackCategory,
    rationale: x.device_info
      ? `来自微信用户反馈（${[x.device_info.brand, x.device_info.model, x.device_info.system].filter(Boolean).join(' ')}），严重影响首屏可玩性。`
      : `来自${x.source === 'wechat_game_circle' ? '微信游戏圈' : '玩家反馈'}（作者：${x.author_name || '玩家'}${x.author_tags.length ? ` · ${x.author_tags.join('/')}` : ''}，阅读 ${x.view_count} / 赞 ${x.like_count}）。`,
    suggested_action: x.ai_action_suggestion || '纳入研发与策划排期复核。',
    evidence_quotes: [`「${x.content.slice(0, 90)}」`],
    related_item_ids: [x.id],
  });

  const p0 = valuable.filter((x) => x.ai_priority === 'P0' || x.ai_category === 'bug_crash' || x.ai_category === 'save_ad_issue').slice(0, 5).map(toBucket);
  const p1 = valuable.filter((x) => !p0.some((b) => b.related_item_ids.includes(x.id)) && (x.ai_priority === 'P1' || x.ai_category === 'balance_monetization' || x.ai_category === 'expectation_gap')).slice(0, 5).map(toBucket);
  const p2 = valuable.filter((x) => !p0.some((b) => b.related_item_ids.includes(x.id)) && !p1.some((b) => b.related_item_ids.includes(x.id))).slice(0, 5).map(toBucket);
  const highlights = items
    .filter((x) => !x.is_official && x.ai_sentiment === 'positive' && x.content.length >= 12)
    .slice(0, 4)
    .map((x) => `${x.author_name || '玩家'}${x.author_tags.length ? `（${x.author_tags[0]}）` : ''}：${x.content.slice(0, 70)}`);

  const gameName = gameKey === 'all' ? '全工作室游戏' : getGameDescriptor(gameKey)?.displayName || gameKey;
  return {
    game_key: gameKey,
    window_days: windowDays,
    total_analyzed: items.length,
    valuable_count: valuable.length,
    executive_summary:
      valuable.length > 0
        ? `${gameName}近期共分析 ${items.length} 条玩家声音，筛出 ${valuable.length} 条高价值反馈：含 ${p0.length} 项 P0 体验/兼容必修项、${p1.length} 项数值/体验优化项、${p2.length} 项玩法拓展与核心口碑亮点。`
        : `${gameName}当前采集到 ${items.length} 条反馈，暂未出现严重故障或集中吐槽，建议在游戏内加强「游戏圈吐槽/建议有奖」引导以持续放大有效玩家样本。`,
    p0_fixes: p0,
    p1_improvements: p1,
    p2_wishlist: p2,
    community_highlights: highlights,
    model: 'heuristic',
    created_at: Date.now(),
  };
}

/**
 * 综合已筛选出的高价值玩家反馈，生成并持久化「下版本规划建议报告」。
 */
export async function generateFeedbackRoadmapPlan(opts: {
  game_key?: string;
  window_days?: number;
}): Promise<FeedbackRoadmapDigest> {
  await ensurePlayerFeedbackTables();
  const gameKey = !opts.game_key || opts.game_key === 'all' ? 'all' : resolveCanonicalGameKey(opts.game_key) || opts.game_key;
  const rawWin = opts.window_days !== undefined ? Number(opts.window_days) : 30;
  const windowDays = rawWin <= 0 ? 0 : Math.max(7, Math.min(3650, rawWin));
  const sinceTs = windowDays > 0 ? Date.now() - windowDays * 86_400_000 : 0;

  // 仅快速补评最近 10 条未分诊项，避免阻塞 60s 网关超时
  await runAiTriageForFeedback({ game_key: gameKey, force_recheck: false, limit: 10 }).catch(() => {});

  const pool = await getMysqlPool();
  const where = ['is_official = 0'];
  const params: unknown[] = [];
  if (sinceTs > 0) {
    where.push('published_at >= ?');
    params.push(sinceTs);
  }
  if (gameKey !== 'all') {
    where.push('game_key = ?');
    params.push(gameKey);
  }
  const [rows] = await pool.query(
    `SELECT * FROM player_feedback_items
      WHERE ${where.join(' AND ')}
      ORDER BY ai_is_valuable DESC, ai_value_score DESC, published_at DESC
      LIMIT 80`,
    params,
  );
  const items = (rows as Array<Record<string, unknown>>).map(mapFeedbackRow);
  const valuable = items.filter((x) => x.ai_is_valuable);

  const fallback = buildFallbackRoadmap(gameKey, windowDays, items);
  if (items.length === 0) {
    return fallback;
  }

  const gameLabel = gameKey === 'all' ? '全工作室已接入游戏' : getGameDescriptor(gameKey)?.displayName || gameKey;
  const candidatePool = valuable.length > 0 ? valuable : items;
  const payload = candidatePool.slice(0, 28).map((x) => ({
    id: x.id,
    game: getGameDescriptor(x.game_key)?.displayName || x.game_key,
    source: x.source,
    category: x.ai_category,
    priority: x.ai_priority,
    value_score: x.ai_value_score,
    author: x.author_name,
    author_tags: x.author_tags,
    title: x.title,
    content: x.content.slice(0, 320),
    device: x.device_info
      ? [x.device_info.brand, x.device_info.model, x.device_info.system, x.device_info.cpuType].filter(Boolean).join(' / ')
      : '',
    stats: { views: x.view_count, likes: x.like_count, replies: x.reply_count },
  }));

  const systemPrompt = `你是顶级小游戏制作人，擅长将真实玩家反馈转化为清晰、可落地的「下版本迭代规划」。
要求：
1. 绝不编造任何不存在的玩家原话或数据，每一条规划建议必须附带真实的 evidence_quotes 和 related_item_ids；
2. 自动过滤掉水帖/低价值打卡，聚焦真正影响留存、体验、兼容性和长线口碑的问题与建议；
3. 严格输出 JSON：
{
  "executive_summary": "80字以内制作人视角总结（现状判断 + 最紧迫的1-2件事）",
  "p0_fixes": [{ "title": "...", "priority": "P0", "category": "bug_crash", "rationale": "为什么必须立刻修", "suggested_action": "具体工程排查/修复方案", "evidence_quotes": ["原话摘录"], "related_item_ids": [1] }],
  "p1_improvements": [{ "title": "...", "priority": "P1", "category": "balance_monetization", "rationale": "...", "suggested_action": "...", "evidence_quotes": ["..."], "related_item_ids": [2] }],
  "p2_wishlist": [{ "title": "...", "priority": "P2", "category": "feature_praise", "rationale": "...", "suggested_action": "...", "evidence_quotes": ["..."], "related_item_ids": [3] }],
  "community_highlights": ["高价值核心玩家口碑亮点/可放大卖点（1-4条）"]
}`;

  const llm = await callDeepSeekJson<{
    executive_summary?: string;
    p0_fixes?: FeedbackRoadmapBucketItem[];
    p1_improvements?: FeedbackRoadmapBucketItem[];
    p2_wishlist?: FeedbackRoadmapBucketItem[];
    community_highlights?: string[];
  }>(systemPrompt, JSON.stringify({ game: gameLabel, window_days: windowDays, items: payload }));

  const digest: FeedbackRoadmapDigest = llm.ok && llm.data
    ? {
        game_key: gameKey,
        window_days: windowDays,
        total_analyzed: items.length,
        valuable_count: valuable.length,
        executive_summary: String(llm.data.executive_summary || fallback.executive_summary).trim(),
        p0_fixes: Array.isArray(llm.data.p0_fixes) ? llm.data.p0_fixes : fallback.p0_fixes,
        p1_improvements: Array.isArray(llm.data.p1_improvements) ? llm.data.p1_improvements : fallback.p1_improvements,
        p2_wishlist: Array.isArray(llm.data.p2_wishlist) ? llm.data.p2_wishlist : fallback.p2_wishlist,
        community_highlights: Array.isArray(llm.data.community_highlights) ? llm.data.community_highlights : fallback.community_highlights,
        model: llm.model,
        created_at: Date.now(),
      }
    : fallback;

  const [ins] = await pool.query(
    `INSERT INTO player_feedback_roadmaps (game_key, window_days, total_analyzed, valuable_count, digest_json, model, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [gameKey, windowDays, digest.total_analyzed, digest.valuable_count, JSON.stringify(digest), digest.model, digest.created_at],
  );
  digest.id = Number((ins as { insertId?: number }).insertId || 0);
  return digest;
}

export async function getLatestFeedbackRoadmapPlan(gameKeyInput?: string): Promise<FeedbackRoadmapDigest | null> {
  await ensurePlayerFeedbackTables();
  const gameKey = !gameKeyInput || gameKeyInput === 'all' ? 'all' : resolveCanonicalGameKey(gameKeyInput) || gameKeyInput;
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM player_feedback_roadmaps WHERE game_key = ? ORDER BY created_at DESC LIMIT 1`,
    [gameKey],
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  if (!first) return null;
  const parsed = safeJsonParse<FeedbackRoadmapDigest | null>(first.digest_json, null);
  if (!parsed) return null;
  parsed.id = Number(first.id);
  return parsed;
}
