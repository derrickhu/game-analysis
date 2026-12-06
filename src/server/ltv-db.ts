import type mysql from 'mysql2/promise';

import { getMysqlPool, isMysqlMode } from './db';

let migratedMysql = false;

export interface UserDailyRow {
  game_key: string;
  date_key: string;
  user_key: string;
  /** wechat / douyin；历史混算行为 '' */
  platform: string;
  first_seen_date: string;
  is_new_user: number;
  is_active: number;
  session_cnt: number;
  session_duration_ms: number;
  ad_request_cnt: number;
  ad_show_cnt: number;
  ad_complete_cnt: number;
  ad_error_cnt: number;
  ad_revenue_estimated_cny: number;
  iap_revenue_cny?: number;
  level_start_cnt: number;
  level_clear_cnt: number;
  level_fail_cnt: number;
  share_cnt: number;
  created_at: number;
  updated_at: number;
}

export interface CohortLtvDailyRow {
  game_key: string;
  cohort_date: string;
  /** wechat / douyin；历史混算行为 '' */
  platform: string;
  age_day: number;
  cohort_size: number;
  active_users: number;
  retained_users: number;
  ad_show_cnt: number;
  ad_revenue_estimated_cny: number;
  iap_revenue_cny: number;
  total_revenue_cny: number;
  ltv_cny: number;
  retention_rate: number;
  is_complete_day: number;
  updated_at: number;
}

export interface BusinessDailyInputRow {
  id: number;
  game_key: string;
  date_key: string;
  spend_cny: number;
  wechat_clicks: number;
  wechat_ad_revenue_cny: number;
  wechat_ad_impressions: number;
  douyin_ad_revenue_cny: number;
  acquisition_impressions: number;
  acquisition_activations: number;
  acquisition_source: string;
  note: string;
  created_at: number;
  updated_at: number;
}

export interface BusinessDailyInputDraft {
  game_key: string;
  date_key: string;
  spend_cny: number;
  wechat_clicks: number;
  wechat_ad_revenue_cny: number;
  wechat_ad_impressions: number;
  douyin_ad_revenue_cny?: number;
  acquisition_impressions?: number;
  acquisition_activations?: number;
  acquisition_source?: string;
  note?: string;
}

export interface WechatPublisherAdDailyRow {
  game_key: string;
  date_key: string;
  slot_id: string;
  ad_slot: string;
  req_succ_count: number;
  exposure_count: number;
  exposure_rate: number;
  click_count: number;
  click_rate: number;
  income_cny: number;
  ecpm_cny: number;
  raw_json: string;
  updated_at: number;
}

export interface DouyinPublisherAdDailyRow {
  game_key: string;
  date_key: string;
  host_name: string;
  income_cny: number;
  raw_json: string;
  updated_at: number;
}

export interface DouyinPublisherIngestRunDraft {
  trigger_source: string;
  game_key?: string;
  from_date: string;
  to_date: string;
  ok: boolean;
  games_json: string;
  error_message?: string;
  started_at: number;
  finished_at: number;
  duration_ms: number;
}

export interface WechatPublisherIngestRunDraft {
  trigger_source: string;
  game_key?: string;
  from_date: string;
  to_date: string;
  ok: boolean;
  games_json: string;
  error_message?: string;
  started_at: number;
  finished_at: number;
  duration_ms: number;
}

export interface TencentAdsDailyReportRawRow {
  game_key: string;
  account_id: string;
  report_level: string;
  date_key: string;
  adgroup_id: string;
  adgroup_name: string;
  cost_cny: number;
  impression: number | null;
  click: number | null;
  activation: number | null;
  missing_fields_json: string;
  raw_json: string;
  updated_at: number;
}

export interface TencentAdsTargetingTagReportRawRow {
  game_key: string;
  account_id: string;
  report_level: string;
  date_key: string;
  dimension_type: string;
  dimension_value: string;
  cost_cny: number;
  impression: number | null;
  click: number | null;
  activation: number | null;
  missing_fields_json: string;
  raw_json: string;
  updated_at: number;
}

export interface TencentAdsCreativeReportRawRow {
  game_key: string;
  account_id: string;
  report_level: string;
  date_key: string;
  adgroup_id: string;
  entity_type: string;
  entity_id: string;
  entity_name: string;
  site_set: string;
  cost_cny: number;
  impression: number | null;
  click: number | null;
  activation: number | null;
  missing_fields_json: string;
  raw_json: string;
  updated_at: number;
}

export interface TencentAdsAudienceInsightRawRow {
  game_key: string;
  account_id: string;
  audience_id: string;
  dimension_type: string;
  dimension_value: string;
  match_rate: number | null;
  percentage: number | null;
  tgi: number | null;
  raw_json: string;
  updated_at: number;
}

async function addMysqlColumnIfMissing(pool: mysql.Pool, tableName: string, columnName: string, ddl: string): Promise<void> {
  try {
    await pool.query(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${ddl}`);
  } catch (error) {
    const err = error as { code?: string };
    if (err.code !== 'ER_DUP_FIELDNAME') {
      throw error;
    }
  }
}

async function hasMysqlColumn(pool: mysql.Pool, tableName: string, columnName: string): Promise<boolean> {
  const [rows] = await pool.query(
    `SELECT COLUMN_NAME AS name
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = ?
        AND COLUMN_NAME = ?`,
    [tableName, columnName],
  );
  return (rows as Array<{ name: string }>).length > 0;
}

async function ensurePlatformOnUserDaily(pool: mysql.Pool): Promise<void> {
  if (!(await hasMysqlColumn(pool, 'analytics_user_daily', 'platform'))) {
    await pool.query(`
      ALTER TABLE analytics_user_daily
        ADD COLUMN platform VARCHAR(16) NOT NULL DEFAULT '' AFTER user_key
    `);
    await pool.query(`
      ALTER TABLE analytics_user_daily
        DROP PRIMARY KEY,
        ADD PRIMARY KEY (game_key, date_key, user_key, platform)
    `);
    await pool.query(`
      CREATE INDEX idx_game_platform_date
        ON analytics_user_daily (game_key, platform, date_key)
    `).catch(() => undefined);
  }
}

async function ensurePlatformOnCohortLtv(pool: mysql.Pool): Promise<void> {
  if (!(await hasMysqlColumn(pool, 'analytics_cohort_ltv_daily', 'platform'))) {
    await pool.query(`
      ALTER TABLE analytics_cohort_ltv_daily
        ADD COLUMN platform VARCHAR(16) NOT NULL DEFAULT '' AFTER cohort_date
    `);
    await pool.query(`
      ALTER TABLE analytics_cohort_ltv_daily
        DROP PRIMARY KEY,
        ADD PRIMARY KEY (game_key, cohort_date, platform, age_day)
    `);
    await pool.query(`
      CREATE INDEX idx_game_platform_cohort
        ON analytics_cohort_ltv_daily (game_key, platform, cohort_date)
    `).catch(() => undefined);
  }
}

async function migrateMysql(pool: mysql.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS analytics_user_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      user_key VARCHAR(191) NOT NULL,
      platform VARCHAR(16) NOT NULL DEFAULT '',
      first_seen_date VARCHAR(10) NOT NULL,
      is_new_user TINYINT NOT NULL DEFAULT 0,
      is_active TINYINT NOT NULL DEFAULT 1,
      session_cnt INT NOT NULL DEFAULT 0,
      session_duration_ms BIGINT NOT NULL DEFAULT 0,
      ad_request_cnt INT NOT NULL DEFAULT 0,
      ad_show_cnt INT NOT NULL DEFAULT 0,
      ad_complete_cnt INT NOT NULL DEFAULT 0,
      ad_error_cnt INT NOT NULL DEFAULT 0,
      ad_revenue_estimated_cny DOUBLE NOT NULL DEFAULT 0,
      iap_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      level_start_cnt INT NOT NULL DEFAULT 0,
      level_clear_cnt INT NOT NULL DEFAULT 0,
      level_fail_cnt INT NOT NULL DEFAULT 0,
      share_cnt INT NOT NULL DEFAULT 0,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, user_key, platform),
      INDEX idx_game_first_seen (game_key, first_seen_date),
      INDEX idx_game_user_date (game_key, user_key, date_key),
      INDEX idx_game_platform_date (game_key, platform, date_key)
    )
  `);
  await ensurePlatformOnUserDaily(pool);
  await addMysqlColumnIfMissing(
    pool,
    'analytics_user_daily',
    'iap_revenue_cny',
    'DOUBLE NOT NULL DEFAULT 0 AFTER ad_revenue_estimated_cny',
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS analytics_cohort_ltv_daily (
      game_key VARCHAR(32) NOT NULL,
      cohort_date VARCHAR(10) NOT NULL,
      platform VARCHAR(16) NOT NULL DEFAULT '',
      age_day INT NOT NULL,
      cohort_size INT NOT NULL DEFAULT 0,
      active_users INT NOT NULL DEFAULT 0,
      retained_users INT NOT NULL DEFAULT 0,
      ad_show_cnt INT NOT NULL DEFAULT 0,
      ad_revenue_estimated_cny DOUBLE NOT NULL DEFAULT 0,
      iap_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      total_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      ltv_cny DOUBLE NOT NULL DEFAULT 0,
      retention_rate DOUBLE NOT NULL DEFAULT 0,
      is_complete_day TINYINT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, cohort_date, platform, age_day),
      INDEX idx_game_age (game_key, age_day),
      INDEX idx_game_cohort (game_key, cohort_date),
      INDEX idx_game_platform_cohort (game_key, platform, cohort_date)
    )
  `);
  await ensurePlatformOnCohortLtv(pool);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS business_daily_inputs (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      spend_cny DOUBLE NOT NULL DEFAULT 0,
      wechat_clicks INT NOT NULL DEFAULT 0,
      wechat_ad_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      wechat_ad_impressions INT NOT NULL DEFAULT 0,
      acquisition_impressions BIGINT NOT NULL DEFAULT 0,
      acquisition_activations BIGINT NOT NULL DEFAULT 0,
      acquisition_source VARCHAR(64) NOT NULL DEFAULT '',
      note TEXT NOT NULL,
      created_at BIGINT NOT NULL,
      updated_at BIGINT NOT NULL,
      UNIQUE KEY uniq_game_date (game_key, date_key),
      INDEX idx_game_date (game_key, date_key)
    )
  `);
  await addMysqlColumnIfMissing(pool, 'business_daily_inputs', 'acquisition_impressions', "BIGINT NOT NULL DEFAULT 0 AFTER wechat_ad_impressions");
  await addMysqlColumnIfMissing(pool, 'business_daily_inputs', 'acquisition_activations', "BIGINT NOT NULL DEFAULT 0 AFTER acquisition_impressions");
  await addMysqlColumnIfMissing(pool, 'business_daily_inputs', 'acquisition_source', "VARCHAR(64) NOT NULL DEFAULT '' AFTER acquisition_activations");
  await addMysqlColumnIfMissing(pool, 'business_daily_inputs', 'douyin_ad_revenue_cny', "DOUBLE NOT NULL DEFAULT 0 AFTER wechat_ad_impressions");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wechat_publisher_ad_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      slot_id VARCHAR(64) NOT NULL,
      ad_slot VARCHAR(128) NOT NULL,
      req_succ_count BIGINT NOT NULL DEFAULT 0,
      exposure_count BIGINT NOT NULL DEFAULT 0,
      exposure_rate DOUBLE NOT NULL DEFAULT 0,
      click_count BIGINT NOT NULL DEFAULT 0,
      click_rate DOUBLE NOT NULL DEFAULT 0,
      income_cny DOUBLE NOT NULL DEFAULT 0,
      ecpm_cny DOUBLE NOT NULL DEFAULT 0,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, slot_id),
      INDEX idx_game_date (game_key, date_key)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS douyin_publisher_ad_daily (
      game_key VARCHAR(32) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      host_name VARCHAR(128) NOT NULL DEFAULT '',
      income_cny DOUBLE NOT NULL DEFAULT 0,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, date_key, host_name),
      INDEX idx_game_date (game_key, date_key)
    )
  `);
  try {
    await pool.query('ALTER TABLE douyin_publisher_ad_daily MODIFY host_name VARCHAR(128) NOT NULL DEFAULT \'\'');
  } catch {
    // 新表已是 128，或当前账号没有 ALTER 权限时忽略。
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS douyin_publisher_ingest_runs (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      trigger_source VARCHAR(16) NOT NULL,
      game_key VARCHAR(32) NOT NULL DEFAULT '',
      from_date VARCHAR(10) NOT NULL,
      to_date VARCHAR(10) NOT NULL,
      ok TINYINT NOT NULL DEFAULT 0,
      games_json JSON NOT NULL,
      error_message TEXT NOT NULL,
      started_at BIGINT NOT NULL,
      finished_at BIGINT NOT NULL,
      duration_ms BIGINT NOT NULL,
      INDEX idx_started_at (started_at),
      INDEX idx_range (from_date, to_date),
      INDEX idx_game_started (game_key, started_at)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS wechat_publisher_ingest_runs (
      id BIGINT PRIMARY KEY AUTO_INCREMENT,
      trigger_source VARCHAR(16) NOT NULL,
      game_key VARCHAR(32) NOT NULL DEFAULT '',
      from_date VARCHAR(10) NOT NULL,
      to_date VARCHAR(10) NOT NULL,
      ok TINYINT NOT NULL DEFAULT 0,
      games_json JSON NOT NULL,
      error_message TEXT NOT NULL,
      started_at BIGINT NOT NULL,
      finished_at BIGINT NOT NULL,
      duration_ms BIGINT NOT NULL,
      INDEX idx_started_at (started_at),
      INDEX idx_range (from_date, to_date),
      INDEX idx_game_started (game_key, started_at)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS business_monthly_revenue (
      game_key VARCHAR(32) NOT NULL,
      month_key VARCHAR(7) NOT NULL,
      revenue_cny DOUBLE NOT NULL DEFAULT 0,
      wechat_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      douyin_revenue_cny DOUBLE NOT NULL DEFAULT 0,
      impressions BIGINT NOT NULL DEFAULT 0,
      spend_cny DOUBLE NOT NULL DEFAULT 0,
      day_count INT NOT NULL DEFAULT 0,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, month_key),
      INDEX idx_month (month_key)
    )
  `);
  await addMysqlColumnIfMissing(pool, 'business_monthly_revenue', 'wechat_revenue_cny', 'DOUBLE NOT NULL DEFAULT 0 AFTER revenue_cny');
  await addMysqlColumnIfMissing(pool, 'business_monthly_revenue', 'douyin_revenue_cny', 'DOUBLE NOT NULL DEFAULT 0 AFTER wechat_revenue_cny');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tencent_ads_daily_reports_raw (
      game_key VARCHAR(32) NOT NULL,
      account_id VARCHAR(32) NOT NULL,
      report_level VARCHAR(64) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      adgroup_id VARCHAR(64) NOT NULL,
      adgroup_name VARCHAR(255) NOT NULL,
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      impression BIGINT NULL,
      click BIGINT NULL,
      activation BIGINT NULL,
      missing_fields_json JSON NOT NULL,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, account_id, report_level, date_key, adgroup_id),
      INDEX idx_game_date (game_key, date_key)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tencent_ads_targeting_tag_reports_raw (
      game_key VARCHAR(32) NOT NULL,
      account_id VARCHAR(32) NOT NULL,
      report_level VARCHAR(64) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      dimension_type VARCHAR(32) NOT NULL,
      dimension_value VARCHAR(128) NOT NULL,
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      impression BIGINT NULL,
      click BIGINT NULL,
      activation BIGINT NULL,
      missing_fields_json JSON NOT NULL,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, account_id, report_level, date_key, dimension_type, dimension_value),
      INDEX idx_game_date (game_key, date_key),
      INDEX idx_game_dimension (game_key, dimension_type, dimension_value)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tencent_ads_creative_reports_raw (
      game_key VARCHAR(32) NOT NULL,
      account_id VARCHAR(32) NOT NULL,
      report_level VARCHAR(64) NOT NULL,
      date_key VARCHAR(10) NOT NULL,
      adgroup_id VARCHAR(64) NOT NULL,
      entity_type VARCHAR(64) NOT NULL,
      entity_id VARCHAR(128) NOT NULL,
      entity_name VARCHAR(255) NOT NULL,
      site_set VARCHAR(64) NOT NULL DEFAULT '',
      cost_cny DOUBLE NOT NULL DEFAULT 0,
      impression BIGINT NULL,
      click BIGINT NULL,
      activation BIGINT NULL,
      missing_fields_json JSON NOT NULL,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, account_id, report_level, date_key, adgroup_id, entity_type, entity_id, site_set),
      INDEX idx_game_date (game_key, date_key),
      INDEX idx_game_entity (game_key, report_level, entity_type, entity_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tencent_ads_audience_insights_raw (
      game_key VARCHAR(32) NOT NULL,
      account_id VARCHAR(32) NOT NULL,
      audience_id VARCHAR(64) NOT NULL,
      dimension_type VARCHAR(64) NOT NULL,
      dimension_value VARCHAR(255) NOT NULL,
      match_rate DOUBLE NULL,
      percentage DOUBLE NULL,
      tgi DOUBLE NULL,
      raw_json JSON NOT NULL,
      updated_at BIGINT NOT NULL,
      PRIMARY KEY (game_key, account_id, audience_id, dimension_type, dimension_value),
      INDEX idx_game_audience (game_key, audience_id),
      INDEX idx_game_dimension (game_key, dimension_type, dimension_value)
    )
  `);
}

export async function ensureLtvTables(): Promise<void> {
  if (!isMysqlMode()) {
    throw new Error('LTV 指标当前仅支持 MySQL 存储');
  }
  if (migratedMysql) return;
  const pool = await getMysqlPool();
  await migrateMysql(pool);
  migratedMysql = true;
}

export async function replaceUserDailyRows(
  gameKey: string,
  fromDate: string,
  toDate: string,
  platform: string,
  rows: UserDailyRow[],
): Promise<number> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `DELETE FROM analytics_user_daily
        WHERE game_key = ? AND platform = ? AND date_key BETWEEN ? AND ?`,
      [gameKey, platform, fromDate, toDate],
    );
    if (rows.length > 0) {
      const cols = [
        'game_key',
        'date_key',
        'user_key',
        'platform',
        'first_seen_date',
        'is_new_user',
        'is_active',
        'session_cnt',
        'session_duration_ms',
        'ad_request_cnt',
        'ad_show_cnt',
        'ad_complete_cnt',
        'ad_error_cnt',
        'ad_revenue_estimated_cny',
        'iap_revenue_cny',
        'level_start_cnt',
        'level_clear_cnt',
        'level_fail_cnt',
        'share_cnt',
        'created_at',
        'updated_at',
      ];
      const placeholders = `(${cols.map(() => '?').join(',')})`;
      const values: unknown[] = [];
      for (const row of rows) {
        for (const col of cols) {
          const val = (row as unknown as Record<string, unknown>)[col];
          values.push(col === 'iap_revenue_cny' ? Number(val || 0) : val);
        }
      }
      await conn.query(
        `INSERT INTO analytics_user_daily (${cols.join(',')})
         VALUES ${rows.map(() => placeholders).join(',')}`,
        values,
      );
    }
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function replaceCohortLtvRows(
  gameKey: string,
  fromCohortDate: string,
  toCohortDate: string,
  platform: string,
  rows: CohortLtvDailyRow[],
): Promise<number> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `DELETE FROM analytics_cohort_ltv_daily
        WHERE game_key = ? AND platform = ? AND cohort_date BETWEEN ? AND ?`,
      [gameKey, platform, fromCohortDate, toCohortDate],
    );
    if (rows.length > 0) {
      const cols = [
        'game_key',
        'cohort_date',
        'platform',
        'age_day',
        'cohort_size',
        'active_users',
        'retained_users',
        'ad_show_cnt',
        'ad_revenue_estimated_cny',
        'iap_revenue_cny',
        'total_revenue_cny',
        'ltv_cny',
        'retention_rate',
        'is_complete_day',
        'updated_at',
      ];
      const placeholders = `(${cols.map(() => '?').join(',')})`;
      const values: unknown[] = [];
      for (const row of rows) {
        for (const col of cols) {
          const val = (row as unknown as Record<string, unknown>)[col];
          values.push(col === 'iap_revenue_cny' ? Number(val || 0) : val);
        }
      }
      await conn.query(
        `INSERT INTO analytics_cohort_ltv_daily (${cols.join(',')})
         VALUES ${rows.map(() => placeholders).join(',')}`,
        values,
      );
    }
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function listUserDailyRows(gameKey: string, platform = ''): Promise<UserDailyRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM analytics_user_daily
      WHERE game_key = ?
        AND (? = '' OR platform = ?)
        AND date_key >= '2026-01-01'
        AND first_seen_date >= '2026-01-01'
      ORDER BY first_seen_date ASC, date_key ASC`,
    [gameKey, platform, platform],
  );
  return rows as UserDailyRow[];
}

export async function listCohortLtvRows(
  gameKey: string,
  fromCohortDate: string,
  toCohortDate: string,
  platform = '',
): Promise<CohortLtvDailyRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const safeFrom = fromCohortDate < '2026-01-01' ? '2026-01-01' : fromCohortDate;
  const [rows] = await pool.query(
    `SELECT * FROM analytics_cohort_ltv_daily
      WHERE game_key = ?
        AND platform = ?
        AND cohort_date BETWEEN ? AND ?
      ORDER BY cohort_date ASC, age_day ASC`,
    [gameKey, platform, safeFrom, toCohortDate],
  );
  return rows as CohortLtvDailyRow[];
}

export interface PublisherSlotEcpmRow {
  date_key: string;
  ad_slot: string;
  exposure_count: number;
  income_cny: number;
  ecpm_cny: number;
}

/** 按日期与广告位拉取微信流量主真实 eCPM，避免模板广告（¥0.31）与激励视频（¥42）混算失真。 */
export async function listWechatPublisherSlotEcpm(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<PublisherSlotEcpmRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT date_key,
            ad_slot,
            SUM(exposure_count) AS exposure_count,
            SUM(income_cny) AS income_cny,
            CASE WHEN SUM(exposure_count) > 0
              THEN (SUM(income_cny) / SUM(exposure_count)) * 1000
              ELSE AVG(ecpm_cny)
            END AS ecpm_cny
       FROM wechat_publisher_ad_daily
      WHERE game_key = ?
        AND date_key BETWEEN ? AND ?
      GROUP BY date_key, ad_slot`,
    [gameKey, fromDate, toDate],
  );
  return (rows as Array<Record<string, unknown>>).map((r) => ({
    date_key: String(r.date_key),
    ad_slot: String(r.ad_slot || ''),
    exposure_count: Number(r.exposure_count || 0),
    income_cny: Number(r.income_cny || 0),
    ecpm_cny: Number(r.ecpm_cny || 0),
  }));
}

/** 按日期拉取抖音流量主真实收入，供抖音平台 Ad LTV 校准使用。 */
export async function listDouyinPublisherDailyIncome(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<Map<string, number>> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT date_key, SUM(income_cny) AS income_cny
       FROM douyin_publisher_ad_daily
      WHERE game_key = ?
        AND date_key BETWEEN ? AND ?
      GROUP BY date_key`,
    [gameKey, fromDate, toDate],
  );
  const out = new Map<string, number>();
  for (const r of rows as Array<{ date_key: string; income_cny: number }>) {
    const val = Number(r.income_cny || 0);
    if (val > 0) out.set(String(r.date_key), val);
  }
  return out;
}

export async function upsertBusinessDailyInput(input: BusinessDailyInputDraft): Promise<BusinessDailyInputRow> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const now = Date.now();
  await pool.query(
    `INSERT INTO business_daily_inputs (
       game_key, date_key, spend_cny, wechat_clicks, wechat_ad_revenue_cny,
       wechat_ad_impressions, douyin_ad_revenue_cny, acquisition_impressions, acquisition_activations,
       acquisition_source, note, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       spend_cny = VALUES(spend_cny),
       wechat_clicks = VALUES(wechat_clicks),
       wechat_ad_revenue_cny = VALUES(wechat_ad_revenue_cny),
       wechat_ad_impressions = VALUES(wechat_ad_impressions),
       douyin_ad_revenue_cny = VALUES(douyin_ad_revenue_cny),
       acquisition_impressions = VALUES(acquisition_impressions),
       acquisition_activations = VALUES(acquisition_activations),
       acquisition_source = VALUES(acquisition_source),
       note = VALUES(note),
       updated_at = VALUES(updated_at)`,
    [
      input.game_key,
      input.date_key,
      input.spend_cny,
      input.wechat_clicks,
      input.wechat_ad_revenue_cny,
      input.wechat_ad_impressions,
      Math.max(0, Number(input.douyin_ad_revenue_cny) || 0),
      Math.max(0, Math.trunc(Number(input.acquisition_impressions) || 0)),
      Math.max(0, Math.trunc(Number(input.acquisition_activations) || 0)),
      input.acquisition_source || '',
      input.note || '',
      now,
      now,
    ],
  );
  const [rows] = await pool.query(
    `SELECT * FROM business_daily_inputs WHERE game_key = ? AND date_key = ?`,
    [input.game_key, input.date_key],
  );
  return (rows as BusinessDailyInputRow[])[0];
}

export async function deleteBusinessDailyInput(gameKey: string, dateKey: string): Promise<number> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [result] = await pool.query(
    `DELETE FROM business_daily_inputs WHERE game_key = ? AND date_key = ?`,
    [gameKey, dateKey],
  );
  return Number((result as mysql.ResultSetHeader).affectedRows || 0);
}

export async function listBusinessDailyInputs(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<BusinessDailyInputRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM business_daily_inputs
      WHERE game_key = ? AND date_key BETWEEN ? AND ?
      ORDER BY date_key DESC`,
    [gameKey, fromDate, toDate],
  );
  return rows as BusinessDailyInputRow[];
}

export interface ChannelRevenueCny {
  total_cny: number;
  wechat_cny: number;
  douyin_cny: number;
}

function roundChannelRevenue(wechatCny: number, douyinCny: number): ChannelRevenueCny {
  const wechat = Math.round(wechatCny * 100) / 100;
  const douyin = Math.round(douyinCny * 100) / 100;
  return {
    total_cny: Math.round((wechat + douyin) * 100) / 100,
    wechat_cny: wechat,
    douyin_cny: douyin,
  };
}

/** 按游戏汇总微信/抖音流量主真实收入（business_daily_inputs），日期闭区间。 */
export async function sumBusinessDailyRevenueByGame(
  gameKeys: string[],
  fromDate: string,
  toDate: string,
): Promise<Map<string, ChannelRevenueCny>> {
  const out = new Map<string, ChannelRevenueCny>();
  if (gameKeys.length === 0 || fromDate > toDate || !isMysqlMode()) return out;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT game_key,
            ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_cny,
            ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_cny
       FROM business_daily_inputs
      WHERE game_key IN (${placeholders})
        AND date_key BETWEEN ? AND ?
      GROUP BY game_key`,
    [...gameKeys, fromDate, toDate],
  );
  for (const row of rows as Array<Record<string, unknown>>) {
    out.set(
      String(row.game_key),
      roundChannelRevenue(Number(row.wechat_cny || 0), Number(row.douyin_cny || 0)),
    );
  }
  return out;
}

/** 查询 business_daily_inputs 中最早有收入记录的日期键（YYYY-MM-DD）。 */
export async function getEarliestBusinessDailyRevenueDate(gameKeys: string[]): Promise<string | null> {
  if (gameKeys.length === 0 || !isMysqlMode()) return null;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT MIN(CASE WHEN wechat_ad_revenue_cny > 0 OR IFNULL(douyin_ad_revenue_cny, 0) > 0 THEN date_key END) AS first_nonzero_date,
            MIN(date_key) AS first_any_date
       FROM business_daily_inputs
      WHERE game_key IN (${placeholders})`,
    gameKeys,
  );
  const first = (rows as Array<Record<string, unknown>>)[0];
  if (!first) return null;
  const picked = first.first_nonzero_date ?? first.first_any_date;
  return picked ? String(picked) : null;
}

export interface BusinessDailyRevenueRow {
  game_key: string;
  date_key: string;
  revenue_cny: number;
  wechat_cny: number;
  douyin_cny: number;
}

/** 按游戏、按日列出微信/抖音流量主真实收入，日期闭区间。 */
export async function listBusinessDailyRevenue(
  gameKeys: string[],
  fromDate: string,
  toDate: string,
): Promise<BusinessDailyRevenueRow[]> {
  const out: BusinessDailyRevenueRow[] = [];
  if (gameKeys.length === 0 || fromDate > toDate || !isMysqlMode()) return out;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT game_key, date_key,
            ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_cny,
            ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_cny
       FROM business_daily_inputs
      WHERE game_key IN (${placeholders})
        AND date_key BETWEEN ? AND ?
      GROUP BY game_key, date_key
      ORDER BY date_key ASC, game_key ASC`,
    [...gameKeys, fromDate, toDate],
  );
  for (const row of rows as Array<Record<string, unknown>>) {
    const channel = roundChannelRevenue(Number(row.wechat_cny || 0), Number(row.douyin_cny || 0));
    out.push({
      game_key: String(row.game_key),
      date_key: String(row.date_key),
      revenue_cny: channel.total_cny,
      wechat_cny: channel.wechat_cny,
      douyin_cny: channel.douyin_cny,
    });
  }
  return out;
}

export interface BusinessMonthlyRevenueRow {
  game_key: string;
  month_key: string;
  revenue_cny: number;
  wechat_revenue_cny: number;
  douyin_revenue_cny: number;
  impressions: number;
  spend_cny: number;
  day_count: number;
}

function dateKeyToMonthKey(dateKey: string): string {
  return dateKey.slice(0, 7);
}

/** 从日表重算月表。打开总览只读月表，避免每次扫一年日流水。 */
export async function rebuildBusinessMonthlyRevenue(options: {
  gameKeys?: string[];
  fromDate?: string;
  toDate?: string;
} = {}): Promise<number> {
  if (!isMysqlMode()) return 0;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const fromMonth = options.fromDate ? dateKeyToMonthKey(options.fromDate) : '1970-01';
  const toMonth = options.toDate ? dateKeyToMonthKey(options.toDate) : '9999-12';
  if (fromMonth > toMonth) return 0;

  const gameKeys = (options.gameKeys || []).filter(Boolean);
  const gameFilterSql = gameKeys.length > 0 ? `AND game_key IN (${gameKeys.map(() => '?').join(', ')})` : '';
  const gameParams = gameKeys;
  const fromDate = `${fromMonth}-01`;
  const toDate = `${toMonth}-31`;
  const now = Date.now();

  const deleteSql = `
    DELETE FROM business_monthly_revenue
     WHERE month_key BETWEEN ? AND ?
       ${gameFilterSql}`;
  await pool.query(deleteSql, [fromMonth, toMonth, ...gameParams]);

  const insertSql = `
    INSERT INTO business_monthly_revenue
      (game_key, month_key, revenue_cny, wechat_revenue_cny, douyin_revenue_cny, impressions, spend_cny, day_count, updated_at)
    SELECT game_key,
           LEFT(date_key, 7) AS month_key,
           ROUND(SUM(wechat_ad_revenue_cny + IFNULL(douyin_ad_revenue_cny, 0)), 2) AS revenue_cny,
           ROUND(SUM(wechat_ad_revenue_cny), 2) AS wechat_revenue_cny,
           ROUND(SUM(IFNULL(douyin_ad_revenue_cny, 0)), 2) AS douyin_revenue_cny,
           SUM(wechat_ad_impressions) AS impressions,
           ROUND(SUM(spend_cny), 2) AS spend_cny,
           COUNT(*) AS day_count,
           ? AS updated_at
      FROM business_daily_inputs
     WHERE date_key BETWEEN ? AND ?
       ${gameFilterSql}
     GROUP BY game_key, LEFT(date_key, 7)`;
  const [result] = await pool.query(insertSql, [now, fromDate, toDate, ...gameParams]);
  return Number((result as mysql.ResultSetHeader).affectedRows || 0);
}

export async function listBusinessMonthlyRevenue(
  gameKeys: string[],
  fromMonth: string,
  toMonth: string,
): Promise<BusinessMonthlyRevenueRow[]> {
  const out: BusinessMonthlyRevenueRow[] = [];
  if (gameKeys.length === 0 || fromMonth > toMonth || !isMysqlMode()) return out;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT game_key, month_key, revenue_cny, wechat_revenue_cny, douyin_revenue_cny,
            impressions, spend_cny, day_count
       FROM business_monthly_revenue
      WHERE game_key IN (${placeholders})
        AND month_key BETWEEN ? AND ?
      ORDER BY month_key ASC, game_key ASC`,
    [...gameKeys, fromMonth, toMonth],
  );
  for (const row of rows as Array<Record<string, unknown>>) {
    const channel = roundChannelRevenue(
      Number(row.wechat_revenue_cny || 0),
      Number(row.douyin_revenue_cny || 0),
    );
    out.push({
      game_key: String(row.game_key),
      month_key: String(row.month_key),
      revenue_cny: channel.total_cny || Math.round(Number(row.revenue_cny || 0) * 100) / 100,
      wechat_revenue_cny: channel.wechat_cny,
      douyin_revenue_cny: channel.douyin_cny,
      impressions: Number(row.impressions || 0),
      spend_cny: Math.round(Number(row.spend_cny || 0) * 100) / 100,
      day_count: Number(row.day_count || 0),
    });
  }
  return out;
}

export async function replaceWechatPublisherAdDailyRows(
  gameKey: string,
  _fromDate: string,
  _toDate: string,
  rows: WechatPublisherAdDailyRow[],
): Promise<number> {
  // 保护性写入：空返回绝不 DELETE 历史已入库数据，防止上游接口偶发返空导致历史 eCPM 校准底座被清空。
  if (rows.length === 0) return 0;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const targetDates = [...new Set(rows.map((r) => r.date_key).filter(Boolean))];
    if (targetDates.length === 0) {
      await conn.commit();
      return 0;
    }
    const datePlaceholders = targetDates.map(() => '?').join(',');
    await conn.query(
      `DELETE FROM wechat_publisher_ad_daily
        WHERE game_key = ? AND date_key IN (${datePlaceholders})`,
      [gameKey, ...targetDates],
    );
    const cols = [
      'game_key',
      'date_key',
      'slot_id',
      'ad_slot',
      'req_succ_count',
      'exposure_count',
      'exposure_rate',
      'click_count',
      'click_rate',
      'income_cny',
      'ecpm_cny',
      'raw_json',
      'updated_at',
    ];
    const placeholders = `(${cols.map(() => '?').join(',')})`;
    const values: unknown[] = [];
    for (const row of rows) {
      for (const col of cols) {
        const val = (row as unknown as Record<string, unknown>)[col];
        values.push(col === 'iap_revenue_cny' ? Number(val || 0) : val);
      }
    }
    await conn.query(
      `INSERT INTO wechat_publisher_ad_daily (${cols.join(',')})
       VALUES ${rows.map(() => placeholders).join(',')}`,
      values,
    );
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function replaceDouyinPublisherAdDailyRows(
  gameKey: string,
  _fromDate: string,
  _toDate: string,
  rows: DouyinPublisherAdDailyRow[],
): Promise<number> {
  // 保护性写入：空返回绝不 DELETE 历史已入库数据。
  if (rows.length === 0) return 0;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const targetDates = [...new Set(rows.map((r) => r.date_key).filter(Boolean))];
    if (targetDates.length === 0) {
      await conn.commit();
      return 0;
    }
    const datePlaceholders = targetDates.map(() => '?').join(',');
    await conn.query(
      `DELETE FROM douyin_publisher_ad_daily
        WHERE game_key = ? AND date_key IN (${datePlaceholders})`,
      [gameKey, ...targetDates],
    );
    const cols = ['game_key', 'date_key', 'host_name', 'income_cny', 'raw_json', 'updated_at'];
    const placeholders = `(${cols.map(() => '?').join(',')})`;
    const values: unknown[] = [];
    for (const row of rows) {
      for (const col of cols) {
        const val = (row as unknown as Record<string, unknown>)[col];
        values.push(col === 'iap_revenue_cny' ? Number(val || 0) : val);
      }
    }
    await conn.query(
      `INSERT INTO douyin_publisher_ad_daily (${cols.join(',')})
       VALUES ${rows.map(() => placeholders).join(',')}`,
      values,
    );
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function recordDouyinPublisherIngestRun(input: DouyinPublisherIngestRunDraft): Promise<void> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO douyin_publisher_ingest_runs (
       trigger_source, game_key, from_date, to_date, ok, games_json,
       error_message, started_at, finished_at, duration_ms
     ) VALUES (?, ?, ?, ?, ?, CAST(? AS JSON), ?, ?, ?, ?)`,
    [
      input.trigger_source,
      input.game_key || '',
      input.from_date,
      input.to_date,
      input.ok ? 1 : 0,
      input.games_json,
      input.error_message || '',
      input.started_at,
      input.finished_at,
      input.duration_ms,
    ],
  );
}

const PUBLISHER_RAW_TABLE = {
  wechat: 'wechat_publisher_ad_daily',
  douyin: 'douyin_publisher_ad_daily',
} as const;

/** 这些游戏在指定日期已经有流量主原始行。没有行表示平台当天还没给出数据。 */
export async function listPublisherGamesWithDate(
  source: keyof typeof PUBLISHER_RAW_TABLE,
  dateKey: string,
  gameKeys: string[],
): Promise<Set<string>> {
  if (!isMysqlMode() || gameKeys.length === 0 || !dateKey) return new Set();
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const table = PUBLISHER_RAW_TABLE[source];
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT DISTINCT game_key
       FROM ${table}
      WHERE date_key = ?
        AND game_key IN (${placeholders})`,
    [dateKey, ...gameKeys],
  );
  return new Set((rows as Array<{ game_key: string }>).map((row) => String(row.game_key)));
}

export type WechatPublisherDateSource = 'adpos' | 'adunit_fallback';

/** 返回微信流量主指定日期已入库游戏的数据来源：精准汇总 (adpos) 还是明细兜底 (adunit_fallback)。 */
export async function listWechatPublisherDateStatus(
  dateKey: string,
  gameKeys: string[],
): Promise<Map<string, WechatPublisherDateSource>> {
  const result = new Map<string, WechatPublisherDateSource>();
  if (!isMysqlMode() || gameKeys.length === 0 || !dateKey) return result;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const placeholders = gameKeys.map(() => '?').join(', ');
  const [rows] = await pool.query(
    `SELECT game_key,
            SUM(CASE WHEN JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$._source')) = 'adunit_fallback' THEN 1 ELSE 0 END) AS fallback_cnt,
            COUNT(*) AS total_cnt
       FROM wechat_publisher_ad_daily
      WHERE date_key = ?
        AND game_key IN (${placeholders})
      GROUP BY game_key`,
    [dateKey, ...gameKeys],
  );
  for (const row of rows as Array<{ game_key: string; fallback_cnt: number; total_cnt: number }>) {
    if (Number(row.total_cnt || 0) <= 0) continue;
    const isFallback = Number(row.fallback_cnt || 0) > 0;
    result.set(String(row.game_key), isFallback ? 'adunit_fallback' : 'adpos');
  }
  return result;
}

/** 查询单款游戏在日期区间内已入库为精准 adpos 的日期集合，防止兜底数据反向覆盖已校准的精准行。 */
export async function listWechatAdposFinalizedDates(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!isMysqlMode() || !gameKey || !fromDate || !toDate) return out;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT DISTINCT date_key
       FROM wechat_publisher_ad_daily
      WHERE game_key = ?
        AND date_key BETWEEN ? AND ?
        AND IFNULL(JSON_UNQUOTE(JSON_EXTRACT(raw_json, '$._source')), 'adpos') <> 'adunit_fallback'`,
    [gameKey, fromDate, toDate],
  );
  for (const row of rows as Array<{ date_key: string }>) {
    out.add(String(row.date_key));
  }
  return out;
}

/**
 * 识别指定日期“预期应该有流量主数据”的活跃候选游戏：
 * 1) 当日我方埋点有真实广告曝光 (analytics_user_daily.ad_show_cnt > 0)；
 * 2) 或近 lookbackDays 天内该平台流量主表有收入/曝光记录。
 * 避免长期 0 流量的测试游戏把每小时补拉任务拖成全司空跑。
 */
export async function listActivePublisherCandidateGames(
  source: keyof typeof PUBLISHER_RAW_TABLE,
  dateKey: string,
  lookbackDays = 7,
): Promise<Set<string>> {
  const candidates = new Set<string>();
  if (!isMysqlMode() || !dateKey) return candidates;
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const table = PUBLISHER_RAW_TABLE[source];

  const startDateObj = new Date(`${dateKey}T00:00:00+08:00`);
  startDateObj.setDate(startDateObj.getDate() - Math.max(1, lookbackDays - 1));
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const fromDate = `${startDateObj.getFullYear()}-${pad(startDateObj.getMonth() + 1)}-${pad(startDateObj.getDate())}`;

  const [adRows] = await pool.query(
    `SELECT DISTINCT game_key
       FROM analytics_user_daily
      WHERE date_key = ?
        AND platform = ?
        AND ad_show_cnt > 0`,
    [dateKey, source],
  );
  for (const row of adRows as Array<{ game_key: string }>) {
    candidates.add(String(row.game_key));
  }

  const [recentPubRows] = await pool.query(
    `SELECT DISTINCT game_key
       FROM ${table}
      WHERE date_key BETWEEN ? AND ?`,
    [fromDate, dateKey],
  );
  for (const row of recentPubRows as Array<{ game_key: string }>) {
    candidates.add(String(row.game_key));
  }

  return candidates;
}

export async function recordWechatPublisherIngestRun(input: WechatPublisherIngestRunDraft): Promise<void> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  await pool.query(
    `INSERT INTO wechat_publisher_ingest_runs (
       trigger_source, game_key, from_date, to_date, ok, games_json,
       error_message, started_at, finished_at, duration_ms
     ) VALUES (?, ?, ?, ?, ?, CAST(? AS JSON), ?, ?, ?, ?)`,
    [
      input.trigger_source,
      input.game_key || '',
      input.from_date,
      input.to_date,
      input.ok ? 1 : 0,
      input.games_json,
      input.error_message || '',
      input.started_at,
      input.finished_at,
      input.duration_ms,
    ],
  );
}

export async function replaceTencentAdsDailyReportRawRows(
  gameKey: string,
  accountId: string,
  reportLevel: string,
  fromDate: string,
  toDate: string,
  rows: TencentAdsDailyReportRawRow[],
): Promise<number> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `DELETE FROM tencent_ads_daily_reports_raw
        WHERE game_key = ? AND account_id = ? AND report_level = ? AND date_key BETWEEN ? AND ?`,
      [gameKey, accountId, reportLevel, fromDate, toDate],
    );
    if (rows.length > 0) {
      const cols = [
        'game_key',
        'account_id',
        'report_level',
        'date_key',
        'adgroup_id',
        'adgroup_name',
        'cost_cny',
        'impression',
        'click',
        'activation',
        'missing_fields_json',
        'raw_json',
        'updated_at',
      ];
      const placeholders = `(${cols.map(() => '?').join(',')})`;
      const values: unknown[] = [];
      for (const row of rows) {
        for (const col of cols) {
          const val = (row as unknown as Record<string, unknown>)[col];
          values.push(col === 'iap_revenue_cny' ? Number(val || 0) : val);
        }
      }
      await conn.query(
        `INSERT INTO tencent_ads_daily_reports_raw (${cols.join(',')})
         VALUES ${rows.map(() => placeholders).join(',')}`,
        values,
      );
    }
    await conn.commit();
    return rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function replaceRowsInTransaction<T extends object>(input: {
  table: string;
  deleteSql: string;
  deleteParams: unknown[];
  rows: T[];
  cols: string[];
}): Promise<number> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(input.deleteSql, input.deleteParams);
    if (input.rows.length > 0) {
      const placeholders = `(${input.cols.map(() => '?').join(',')})`;
      const values: unknown[] = [];
      for (const row of input.rows) {
        const record = row as Record<string, unknown>;
        for (const col of input.cols) values.push(record[col]);
      }
      await conn.query(
        `INSERT INTO ${input.table} (${input.cols.join(',')}) VALUES ${input.rows.map(() => placeholders).join(',')}`,
        values,
      );
    }
    await conn.commit();
    return input.rows.length;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function replaceTencentAdsTargetingTagReportRawRows(
  gameKey: string,
  accountId: string,
  reportLevel: string,
  fromDate: string,
  toDate: string,
  rows: TencentAdsTargetingTagReportRawRow[],
  dimensionTypes?: string[],
): Promise<number> {
  const dimensions = dimensionTypes && dimensionTypes.length > 0 ? dimensionTypes : [...new Set(rows.map((row) => row.dimension_type))];
  if (dimensions.length === 0) return 0;
  return replaceRowsInTransaction<TencentAdsTargetingTagReportRawRow>({
    table: 'tencent_ads_targeting_tag_reports_raw',
    deleteSql: `DELETE FROM tencent_ads_targeting_tag_reports_raw
      WHERE game_key = ? AND account_id = ? AND report_level = ? AND dimension_type IN (${dimensions.map(() => '?').join(',')}) AND date_key BETWEEN ? AND ?`,
    deleteParams: [
      gameKey,
      accountId,
      reportLevel,
      ...dimensions,
      fromDate,
      toDate,
    ],
    rows,
    cols: [
      'game_key',
      'account_id',
      'report_level',
      'date_key',
      'dimension_type',
      'dimension_value',
      'cost_cny',
      'impression',
      'click',
      'activation',
      'missing_fields_json',
      'raw_json',
      'updated_at',
    ],
  });
}

export async function replaceTencentAdsCreativeReportRawRows(
  gameKey: string,
  accountId: string,
  reportLevel: string,
  fromDate: string,
  toDate: string,
  rows: TencentAdsCreativeReportRawRow[],
): Promise<number> {
  return replaceRowsInTransaction<TencentAdsCreativeReportRawRow>({
    table: 'tencent_ads_creative_reports_raw',
    deleteSql: `DELETE FROM tencent_ads_creative_reports_raw
      WHERE game_key = ? AND account_id = ? AND report_level = ? AND date_key BETWEEN ? AND ?`,
    deleteParams: [gameKey, accountId, reportLevel, fromDate, toDate],
    rows,
    cols: [
      'game_key',
      'account_id',
      'report_level',
      'date_key',
      'adgroup_id',
      'entity_type',
      'entity_id',
      'entity_name',
      'site_set',
      'cost_cny',
      'impression',
      'click',
      'activation',
      'missing_fields_json',
      'raw_json',
      'updated_at',
    ],
  });
}

export async function replaceTencentAdsAudienceInsightRawRows(
  gameKey: string,
  accountId: string,
  rows: TencentAdsAudienceInsightRawRow[],
): Promise<number> {
  const audienceIds = [...new Set(rows.map((row) => row.audience_id))];
  const dimensionTypes = [...new Set(rows.map((row) => row.dimension_type))];
  if (audienceIds.length === 0 || dimensionTypes.length === 0) return 0;
  return replaceRowsInTransaction<TencentAdsAudienceInsightRawRow>({
    table: 'tencent_ads_audience_insights_raw',
    deleteSql: `DELETE FROM tencent_ads_audience_insights_raw
      WHERE game_key = ? AND account_id = ?
        AND audience_id IN (${audienceIds.map(() => '?').join(',')})
        AND dimension_type IN (${dimensionTypes.map(() => '?').join(',')})`,
    deleteParams: [gameKey, accountId, ...audienceIds, ...dimensionTypes],
    rows,
    cols: [
      'game_key',
      'account_id',
      'audience_id',
      'dimension_type',
      'dimension_value',
      'match_rate',
      'percentage',
      'tgi',
      'raw_json',
      'updated_at',
    ],
  });
}

export async function listTencentAdsTargetingTagReportRawRows(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<TencentAdsTargetingTagReportRawRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM tencent_ads_targeting_tag_reports_raw
      WHERE game_key = ? AND date_key BETWEEN ? AND ?
      ORDER BY date_key DESC, dimension_type ASC, cost_cny DESC`,
    [gameKey, fromDate, toDate],
  );
  return rows as TencentAdsTargetingTagReportRawRow[];
}

export async function listTencentAdsCreativeReportRawRows(
  gameKey: string,
  fromDate: string,
  toDate: string,
): Promise<TencentAdsCreativeReportRawRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM tencent_ads_creative_reports_raw
      WHERE game_key = ? AND date_key BETWEEN ? AND ?
      ORDER BY date_key DESC, cost_cny DESC`,
    [gameKey, fromDate, toDate],
  );
  return rows as TencentAdsCreativeReportRawRow[];
}

export async function listTencentAdsAudienceInsightRawRows(
  gameKey: string,
): Promise<TencentAdsAudienceInsightRawRow[]> {
  await ensureLtvTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query(
    `SELECT * FROM tencent_ads_audience_insights_raw
      WHERE game_key = ?
      ORDER BY audience_id ASC, dimension_type ASC, percentage DESC`,
    [gameKey],
  );
  return rows as TencentAdsAudienceInsightRawRow[];
}
