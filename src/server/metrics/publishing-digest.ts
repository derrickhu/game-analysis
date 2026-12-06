import { getMysqlPool } from '../db';
import { listBusinessDailyInputs } from '../ltv-db';
import {
  ensurePublishingTables,
  listChannelCosts,
  listGiftCodeMaps,
  listPromoCreatives,
} from '../publishing-db';
import { initAttributionStorage } from '../attribution-db';
import {
  CHANNEL_GROUP_LABELS,
  classifyChannelGroup,
  type ChannelGroup,
} from '../wechat-scene-map';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function parseJson(val: unknown): Record<string, unknown> {
  if (!val) return {};
  if (typeof val === 'object' && !Array.isArray(val)) return val as Record<string, unknown>;
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

function dateStartTs(dateKey: string): number {
  return new Date(`${dateKey}T00:00:00+08:00`).getTime();
}

function dateEndTs(dateKey: string): number {
  return new Date(`${dateKey}T23:59:59.999+08:00`).getTime();
}

function addDays(dateKey: string, delta: number): string {
  const ts = dateStartTs(dateKey) + delta * 86_400_000;
  const d = new Date(ts + 8 * 3600_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export interface PublishingDigestChannelGroupRow {
  channel_group: ChannelGroup;
  label: string;
  new_users: number;
  active_user_days: number;
  d1_retained_users: number;
  d1_retention_rate: number | null;
  ad_show_cnt: number;
  avg_ad_show_per_user: number | null;
  ad_revenue_estimated_cny: number;
  avg_ltv_estimated_cny: number | null;
  cost_cny: number;
  cpi_cny: number | null;
  estimated_roas: number | null;
}

export interface PublishingDigestCreativeRow {
  creative_id: string;
  hook_type: string;
  angle: string;
  format: string;
  new_users: number;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
  ad_revenue_estimated_cny: number;
}

export interface PublishingDigestBackfillRow {
  code: string;
  channel_group: ChannelGroup;
  channel: string;
  creator_id: string;
  campaign_id: string;
  users: number;
  d1_retention_rate: number | null;
  avg_ltv_estimated_cny: number | null;
}

export interface PublishingCrossPromoOutboundRow {
  target_game: string;
  slot_id: string;
  creative_id: string;
  expose_cnt: number;
  click_cnt: number;
  ctr: number | null;
}

export interface PublishingDigestResult {
  game_key: string;
  from_date: string;
  to_date: string;
  summary: {
    total_new_users: number;
    known_channel_users: number;
    code_backfill_users: number;
    organic_users: number;
    total_cost_cny: number;
    blended_cpi_cny: number | null;
    total_revenue_cny: number;
    blended_roas: number | null;
  };
  channel_groups: PublishingDigestChannelGroupRow[];
  creative_rankings: PublishingDigestCreativeRow[];
  code_backfills: PublishingDigestBackfillRow[];
  cross_promo_outbound: PublishingCrossPromoOutboundRow[];
}

export async function getPublishingDigest(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<PublishingDigestResult> {
  await Promise.all([initAttributionStorage(), ensurePublishingTables()]);
  const pool = await getMysqlPool();
  const extendedTo = addDays(toDate, 1);

  const [[dailyRows], [userRows], creatives, costRows, bizRows, giftMaps, [crossRows]] = await Promise.all([
    pool.query(
      `SELECT d.date_key, d.user_key, d.first_seen_date, d.is_new_user, d.is_active,
              d.provider, d.channel, d.campaign_id, d.creative_id, d.attribution_type,
              d.ad_show_cnt, d.ad_revenue_estimated_cny,
              ua.launch_scene, ua.raw_json
         FROM attributed_user_daily d
         LEFT JOIN user_attribution ua ON d.game_key = ua.game_key AND d.user_key = ua.user_key
        WHERE d.game_key = ?
          AND d.date_key BETWEEN ? AND ?`,
      [gameKey, fromDate, extendedTo],
    ),
    pool.query(
      `SELECT user_key, provider, channel, campaign_id, creative_id, attribution_type, launch_scene, raw_json, first_seen_ts
         FROM user_attribution
        WHERE game_key = ?
          AND first_seen_ts BETWEEN ? AND ?`,
      [gameKey, dateStartTs(fromDate), dateEndTs(toDate)],
    ),
    listPromoCreatives(gameKey),
    listChannelCosts(gameKey, fromDate, toDate),
    listBusinessDailyInputs(gameKey, fromDate, toDate),
    listGiftCodeMaps(gameKey),
    pool.query(
      `SELECT event_name,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.target_game')), '') AS target_game,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.slot_id')), 'default') AS slot_id,
              COALESCE(JSON_UNQUOTE(JSON_EXTRACT(params_json, '$.creative_id')), '') AS creative_id,
              COUNT(*) AS cnt
         FROM analytics_events
        WHERE game_key = ?
          AND event_ts BETWEEN ? AND ?
          AND event_name IN ('cross_promo_expose', 'cross_promo_click')
        GROUP BY event_name, target_game, slot_id, creative_id`,
      [gameKey, dateStartTs(fromDate), dateEndTs(toDate)],
    ),
  ]);

  const creativeMeta = new Map(creatives.map((c) => [c.creative_id, c]));
  const giftMeta = new Map(giftMaps.map((g) => [g.code, g]));

  // Track active dates per user for D1 calculation
  const activeDatesByUser = new Map<string, Set<string>>();
  const userRevenueInRange = new Map<string, number>();
  const userAdShowInRange = new Map<string, number>();
  const userActiveDaysInRange = new Map<string, number>();

  for (const r of dailyRows as Array<Record<string, unknown>>) {
    const uk = String(r.user_key || '');
    const dk = String(r.date_key || '');
    if (!uk || !dk) continue;
    if (Number(r.is_active || 0) > 0) {
      const s = activeDatesByUser.get(uk) || new Set<string>();
      s.add(dk);
      activeDatesByUser.set(uk, s);
      if (dk >= fromDate && dk <= toDate) {
        userActiveDaysInRange.set(uk, (userActiveDaysInRange.get(uk) || 0) + 1);
      }
    }
    if (dk >= fromDate && dk <= toDate) {
      userRevenueInRange.set(uk, (userRevenueInRange.get(uk) || 0) + Number(r.ad_revenue_estimated_cny || 0));
      userAdShowInRange.set(uk, (userAdShowInRange.get(uk) || 0) + Number(r.ad_show_cnt || 0));
    }
  }

  // Cost aggregation by channel_group (merge explicit channel_cost_ledger + paid_ua spend from business_daily_inputs when paid_ua not manually logged)
  const costByGroup = new Map<ChannelGroup, number>();
  for (const c of costRows) {
    costByGroup.set(c.channel_group, (costByGroup.get(c.channel_group) || 0) + Number(c.cost_cny || 0));
  }
  if (!costByGroup.has('paid_ua')) {
    const bizSpend = bizRows.reduce((acc, r) => acc + Number(r.spend_cny || 0), 0);
    if (bizSpend > 0) costByGroup.set('paid_ua', bizSpend);
  }

  interface Bucket {
    newUsers: number;
    activeUserDays: number;
    d1Retained: number;
    adShows: number;
    estRev: number;
  }
  const emptyBucket = (): Bucket => ({ newUsers: 0, activeUserDays: 0, d1Retained: 0, adShows: 0, estRev: 0 });
  const groupBuckets = new Map<ChannelGroup, Bucket>();
  const creativeBuckets = new Map<string, Bucket>();
  const backfillBuckets = new Map<string, { code: string; group: ChannelGroup; channel: string; creatorId: string; campaignId: string; bucket: Bucket }>();

  let totalNewUsers = 0;
  let knownChannelUsers = 0;
  let codeBackfillUsers = 0;
  let organicUsers = 0;

  for (const u of userRows as Array<Record<string, unknown>>) {
    const uk = String(u.user_key || '');
    if (!uk) continue;
    const raw = parseJson(u.raw_json);
    const provider = String(u.provider || 'organic');
    const channel = String(u.channel || provider);
    const attrType = String(u.attribution_type || 'organic');
    const launchScene = String(u.launch_scene || '');
    const creativeId = String(u.creative_id || '');
    const grp = classifyChannelGroup({
      provider,
      channel,
      launchScene,
      rawChannelGroup: typeof raw.channel_group === 'string' ? raw.channel_group : undefined,
      attributionType: attrType,
    });

    const firstDateTs = Number(u.first_seen_ts || 0);
    const firstDate = firstDateTs > 0
      ? new Date(firstDateTs + 8 * 3600_000).toISOString().slice(0, 10)
      : fromDate;
    const d1Date = addDays(firstDate, 1);
    const d1Retained = activeDatesByUser.get(uk)?.has(d1Date) ? 1 : 0;
    const estRev = userRevenueInRange.get(uk) || 0;
    const adShows = userAdShowInRange.get(uk) || 0;
    const activeDays = userActiveDaysInRange.get(uk) || 1;

    totalNewUsers += 1;
    if (attrType === 'code_backfill') codeBackfillUsers += 1;
    if (grp === 'organic_other') organicUsers += 1;
    else knownChannelUsers += 1;

    const gb = groupBuckets.get(grp) || emptyBucket();
    gb.newUsers += 1;
    gb.activeUserDays += activeDays;
    gb.d1Retained += d1Retained;
    gb.adShows += adShows;
    gb.estRev += estRev;
    groupBuckets.set(grp, gb);

    if (creativeId) {
      const cb = creativeBuckets.get(creativeId) || emptyBucket();
      cb.newUsers += 1;
      cb.activeUserDays += activeDays;
      cb.d1Retained += d1Retained;
      cb.adShows += adShows;
      cb.estRev += estRev;
      creativeBuckets.set(creativeId, cb);
    }

    if (attrType === 'code_backfill') {
      const code = String(raw.code_backfill_code || raw.code || 'UNKNOWN').toUpperCase();
      const gm = giftMeta.get(code);
      const entry = backfillBuckets.get(code) || {
        code,
        group: grp,
        channel: gm?.channel || channel,
        creatorId: gm?.creator_id || String(raw.creator_id || ''),
        campaignId: gm?.campaign_id || String(u.campaign_id || ''),
        bucket: emptyBucket(),
      };
      entry.bucket.newUsers += 1;
      entry.bucket.d1Retained += d1Retained;
      entry.bucket.estRev += estRev;
      backfillBuckets.set(code, entry);
    }
  }

  const allGroups: ChannelGroup[] = [
    'paid_ua',
    'official_pool',
    'creator_content',
    'cps_partner',
    'studio_matrix',
    'social_viral',
    'organic_other',
  ];

  const channelGroups: PublishingDigestChannelGroupRow[] = allGroups
    .map((grp) => {
      const b = groupBuckets.get(grp) || emptyBucket();
      const cost = round2(costByGroup.get(grp) || 0);
      const rev = round2(b.estRev);
      return {
        channel_group: grp,
        label: CHANNEL_GROUP_LABELS[grp],
        new_users: b.newUsers,
        active_user_days: b.activeUserDays,
        d1_retained_users: b.d1Retained,
        d1_retention_rate: b.newUsers > 0 ? round4(b.d1Retained / b.newUsers) : null,
        ad_show_cnt: b.adShows,
        avg_ad_show_per_user: b.newUsers > 0 ? round2(b.adShows / b.newUsers) : null,
        ad_revenue_estimated_cny: rev,
        avg_ltv_estimated_cny: b.newUsers > 0 ? round4(rev / b.newUsers) : null,
        cost_cny: cost,
        cpi_cny: b.newUsers > 0 && cost > 0 ? round2(cost / b.newUsers) : null,
        estimated_roas: cost > 0 ? round4(rev / cost) : null,
      };
    })
    .filter((row) => row.new_users > 0 || row.cost_cny > 0);

  const creativeRankings: PublishingDigestCreativeRow[] = [...creativeBuckets.entries()]
    .map(([cid, b]) => {
      const meta = creativeMeta.get(cid);
      return {
        creative_id: cid,
        hook_type: meta?.hook_type || 'untagged',
        angle: meta?.angle || '',
        format: meta?.format || '',
        new_users: b.newUsers,
        d1_retention_rate: b.newUsers > 0 ? round4(b.d1Retained / b.newUsers) : null,
        avg_ltv_estimated_cny: b.newUsers > 0 ? round4(b.estRev / b.newUsers) : null,
        ad_revenue_estimated_cny: round2(b.estRev),
      };
    })
    .sort((a, b) => b.new_users - a.new_users);

  const codeBackfills: PublishingDigestBackfillRow[] = [...backfillBuckets.values()]
    .map((item) => ({
      code: item.code,
      channel_group: item.group,
      channel: item.channel,
      creator_id: item.creatorId,
      campaign_id: item.campaignId,
      users: item.bucket.newUsers,
      d1_retention_rate: item.bucket.newUsers > 0 ? round4(item.bucket.d1Retained / item.bucket.newUsers) : null,
      avg_ltv_estimated_cny: item.bucket.newUsers > 0 ? round4(item.bucket.estRev / item.bucket.newUsers) : null,
    }))
    .sort((a, b) => b.users - a.users);

  const crossMap = new Map<string, PublishingCrossPromoOutboundRow>();
  for (const cr of crossRows as Array<Record<string, unknown>>) {
    const tg = String(cr.target_game || '');
    const slot = String(cr.slot_id || 'default');
    const cid = String(cr.creative_id || '');
    if (!tg) continue;
    const key = `${tg}|${slot}|${cid}`;
    const cur = crossMap.get(key) || {
      target_game: tg,
      slot_id: slot,
      creative_id: cid,
      expose_cnt: 0,
      click_cnt: 0,
      ctr: null,
    };
    const cnt = Number(cr.cnt || 0);
    if (String(cr.event_name) === 'cross_promo_click') cur.click_cnt += cnt;
    else cur.expose_cnt += cnt;
    cur.ctr = cur.expose_cnt > 0 ? round4(cur.click_cnt / cur.expose_cnt) : null;
    crossMap.set(key, cur);
  }

  const totalCost = round2([...costByGroup.values()].reduce((acc, v) => acc + v, 0));
  const bizRealRev = bizRows.reduce(
    (acc, r) => acc + Number(r.wechat_ad_revenue_cny || 0) + Number(r.douyin_ad_revenue_cny || 0),
    0,
  );
  const estTotalRev = channelGroups.reduce((acc, r) => acc + r.ad_revenue_estimated_cny, 0);
  const totalRevenue = round2(bizRealRev > 0 ? bizRealRev : estTotalRev);

  return {
    game_key: gameKey,
    from_date: fromDate,
    to_date: toDate,
    summary: {
      total_new_users: totalNewUsers,
      known_channel_users: knownChannelUsers,
      code_backfill_users: codeBackfillUsers,
      organic_users: organicUsers,
      total_cost_cny: totalCost,
      blended_cpi_cny: totalNewUsers > 0 && totalCost > 0 ? round2(totalCost / totalNewUsers) : null,
      total_revenue_cny: totalRevenue,
      blended_roas: totalCost > 0 ? round4(totalRevenue / totalCost) : null,
    },
    channel_groups: channelGroups,
    creative_rankings: creativeRankings,
    code_backfills: codeBackfills,
    cross_promo_outbound: [...crossMap.values()].sort((a, b) => b.click_cnt - a.click_cnt),
  };
}
