import type mysql from 'mysql2/promise';

import type {
  CompanyDocumentSummary,
  CompanyDocumentType,
  CompanyEntityRecord,
  CompanyExtraMetadata,
} from '../shared/company';
import { getMysqlPool, isMysqlMode } from './db';

const VALID_DOC_TYPES = new Set<CompanyDocumentType>([
  'business_license',
  'bank_open_cert',
  'domain_cert',
  'public_credit',
  'softcopyright',
  'authorization',
  'other',
]);

let tablesReady = false;
let tablesPromise: Promise<void> | null = null;

function assertMysql(): void {
  if (!isMysqlMode()) {
    throw new Error('公司主体管理模块仅支持 MySQL 存储模式');
  }
}

function cleanStr(v: unknown, maxLen = 255): string {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function cleanEntityKey(v: unknown, fallback = 'default_company'): string {
  const raw = String(v || fallback)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_');
  return (raw || fallback).slice(0, 64);
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export async function ensureCompanyTables(): Promise<void> {
  assertMysql();
  if (tablesReady) return;
  if (tablesPromise) return tablesPromise;
  tablesPromise = (async () => {
    const pool = await getMysqlPool();
    await pool.query(`
      CREATE TABLE IF NOT EXISTS company_entities (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        entity_key VARCHAR(64) NOT NULL,
        company_name VARCHAR(160) NOT NULL,
        short_name VARCHAR(64) NOT NULL DEFAULT '',
        credit_code VARCHAR(32) NOT NULL DEFAULT '',
        org_code VARCHAR(32) NOT NULL DEFAULT '',
        company_type VARCHAR(128) NOT NULL DEFAULT '',
        legal_representative VARCHAR(64) NOT NULL DEFAULT '',
        registered_capital VARCHAR(64) NOT NULL DEFAULT '',
        registered_address VARCHAR(255) NOT NULL DEFAULT '',
        office_address VARCHAR(255) NOT NULL DEFAULT '',
        postal_code VARCHAR(16) NOT NULL DEFAULT '',
        established_date VARCHAR(32) NOT NULL DEFAULT '',
        approval_date VARCHAR(32) NOT NULL DEFAULT '',
        valid_until VARCHAR(64) NOT NULL DEFAULT '',
        registration_authority VARCHAR(128) NOT NULL DEFAULT '',
        industry_category VARCHAR(128) NOT NULL DEFAULT '',
        business_scope TEXT NULL,
        bank_account_name VARCHAR(160) NOT NULL DEFAULT '',
        bank_name VARCHAR(160) NOT NULL DEFAULT '',
        bank_account_no VARCHAR(64) NOT NULL DEFAULT '',
        bank_cnaps_code VARCHAR(32) NOT NULL DEFAULT '',
        bank_opened_date VARCHAR(32) NOT NULL DEFAULT '',
        bank_customer_no VARCHAR(64) NOT NULL DEFAULT '',
        invoice_title VARCHAR(160) NOT NULL DEFAULT '',
        invoice_tax_no VARCHAR(32) NOT NULL DEFAULT '',
        invoice_phone VARCHAR(32) NOT NULL DEFAULT '',
        invoice_email VARCHAR(128) NOT NULL DEFAULT '',
        contact_name VARCHAR(64) NOT NULL DEFAULT '',
        contact_phone VARCHAR(32) NOT NULL DEFAULT '',
        official_website VARCHAR(160) NOT NULL DEFAULT '',
        icp_license VARCHAR(64) NOT NULL DEFAULT '',
        wx_channels_name VARCHAR(128) NOT NULL DEFAULT '',
        wx_channels_id VARCHAR(64) NOT NULL DEFAULT '',
        wx_official_account VARCHAR(128) NOT NULL DEFAULT '',
        extra_json MEDIUMTEXT NULL,
        notes TEXT NULL,
        is_default TINYINT(1) NOT NULL DEFAULT 0,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        UNIQUE KEY uq_company_entity_key (entity_key)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS company_entity_documents (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        entity_id BIGINT UNSIGNED NOT NULL,
        doc_type VARCHAR(32) NOT NULL DEFAULT 'other',
        title VARCHAR(160) NOT NULL,
        file_name VARCHAR(160) NOT NULL DEFAULT '',
        mime_type VARCHAR(80) NOT NULL DEFAULT 'image/jpeg',
        file_size INT NOT NULL DEFAULT 0,
        local_source_path VARCHAR(320) NOT NULL DEFAULT '',
        tags_json TEXT NULL,
        notes VARCHAR(512) NOT NULL DEFAULT '',
        data_url MEDIUMTEXT NULL,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL,
        KEY idx_company_doc_entity (entity_id, doc_type)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    tablesReady = true;
  })().catch((err) => {
    tablesPromise = null;
    throw err;
  });
  return tablesPromise;
}

function mapDocRow(row: mysql.RowDataPacket): CompanyDocumentSummary {
  return {
    id: Number(row.id),
    entity_id: Number(row.entity_id),
    doc_type: (VALID_DOC_TYPES.has(row.doc_type) ? row.doc_type : 'other') as CompanyDocumentType,
    title: String(row.title || ''),
    file_name: String(row.file_name || ''),
    mime_type: String(row.mime_type || 'application/octet-stream'),
    file_size: Number(row.file_size || 0),
    local_source_path: String(row.local_source_path || ''),
    tags: safeJsonParse<string[]>(row.tags_json, []),
    notes: String(row.notes || ''),
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
  };
}

function mapEntityRow(
  row: mysql.RowDataPacket,
  docs: CompanyDocumentSummary[] = [],
): CompanyEntityRecord {
  return {
    id: Number(row.id),
    entity_key: String(row.entity_key || ''),
    company_name: String(row.company_name || ''),
    short_name: String(row.short_name || ''),
    credit_code: String(row.credit_code || ''),
    org_code: String(row.org_code || ''),
    company_type: String(row.company_type || ''),
    legal_representative: String(row.legal_representative || ''),
    registered_capital: String(row.registered_capital || ''),
    registered_address: String(row.registered_address || ''),
    office_address: String(row.office_address || ''),
    postal_code: String(row.postal_code || ''),
    established_date: String(row.established_date || ''),
    approval_date: String(row.approval_date || ''),
    valid_until: String(row.valid_until || ''),
    registration_authority: String(row.registration_authority || ''),
    industry_category: String(row.industry_category || ''),
    business_scope: String(row.business_scope || ''),
    bank_account_name: String(row.bank_account_name || ''),
    bank_name: String(row.bank_name || ''),
    bank_account_no: String(row.bank_account_no || ''),
    bank_cnaps_code: String(row.bank_cnaps_code || ''),
    bank_opened_date: String(row.bank_opened_date || ''),
    bank_customer_no: String(row.bank_customer_no || ''),
    invoice_title: String(row.invoice_title || ''),
    invoice_tax_no: String(row.invoice_tax_no || ''),
    invoice_phone: String(row.invoice_phone || ''),
    invoice_email: String(row.invoice_email || ''),
    contact_name: String(row.contact_name || ''),
    contact_phone: String(row.contact_phone || ''),
    official_website: String(row.official_website || ''),
    icp_license: String(row.icp_license || ''),
    wx_channels_name: String(row.wx_channels_name || ''),
    wx_channels_id: String(row.wx_channels_id || ''),
    wx_official_account: String(row.wx_official_account || ''),
    extra: safeJsonParse<CompanyExtraMetadata>(row.extra_json, {
      platform_certs: [],
      softcopyrights: [],
    }),
    notes: String(row.notes || ''),
    is_default: Number(row.is_default || 0) === 1,
    created_at: Number(row.created_at || 0),
    updated_at: Number(row.updated_at || 0),
    documents: docs,
  };
}

export async function listCompanyEntities(): Promise<CompanyEntityRecord[]> {
  await ensureCompanyTables();
  const pool = await getMysqlPool();
  const [entityRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM company_entities ORDER BY is_default DESC, id ASC`,
  );
  if (!entityRows.length) return [];

  const [docRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, entity_id, doc_type, title, file_name, mime_type, file_size,
            local_source_path, tags_json, notes, created_at, updated_at
       FROM company_entity_documents
      ORDER BY id ASC`,
  );

  const docsByEntity = new Map<number, CompanyDocumentSummary[]>();
  for (const r of docRows) {
    const eid = Number(r.entity_id);
    const list = docsByEntity.get(eid) || [];
    list.push(mapDocRow(r));
    docsByEntity.set(eid, list);
  }

  return entityRows.map((r) => mapEntityRow(r, docsByEntity.get(Number(r.id)) || []));
}

export async function getCompanyEntityById(id: number): Promise<CompanyEntityRecord | null> {
  await ensureCompanyTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM company_entities WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows.length) return null;
  const [docRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, entity_id, doc_type, title, file_name, mime_type, file_size,
            local_source_path, tags_json, notes, created_at, updated_at
       FROM company_entity_documents
      WHERE entity_id = ?
      ORDER BY id ASC`,
    [id],
  );
  return mapEntityRow(rows[0], docRows.map(mapDocRow));
}

export interface UpsertCompanyEntityInput {
  entity_key?: string;
  company_name: string;
  short_name?: string;
  credit_code?: string;
  org_code?: string;
  company_type?: string;
  legal_representative?: string;
  registered_capital?: string;
  registered_address?: string;
  office_address?: string;
  postal_code?: string;
  established_date?: string;
  approval_date?: string;
  valid_until?: string;
  registration_authority?: string;
  industry_category?: string;
  business_scope?: string;
  bank_account_name?: string;
  bank_name?: string;
  bank_account_no?: string;
  bank_cnaps_code?: string;
  bank_opened_date?: string;
  bank_customer_no?: string;
  invoice_title?: string;
  invoice_tax_no?: string;
  invoice_phone?: string;
  invoice_email?: string;
  contact_name?: string;
  contact_phone?: string;
  official_website?: string;
  icp_license?: string;
  wx_channels_name?: string;
  wx_channels_id?: string;
  wx_official_account?: string;
  extra?: CompanyExtraMetadata;
  notes?: string;
  is_default?: boolean;
}

export async function upsertCompanyEntity(
  input: UpsertCompanyEntityInput,
): Promise<CompanyEntityRecord> {
  await ensureCompanyTables();
  const companyName = cleanStr(input.company_name, 160);
  if (!companyName) throw new Error('company_name 不能为空');

  const now = Date.now();
  const entityKey = cleanEntityKey(input.entity_key || input.credit_code || `company_${now}`);
  const creditCode = cleanStr(input.credit_code, 32).toUpperCase();
  const pool = await getMysqlPool();

  if (input.is_default) {
    await pool.query(`UPDATE company_entities SET is_default = 0`);
  }

  await pool.query(
    `INSERT INTO company_entities (
       entity_key, company_name, short_name, credit_code, org_code, company_type,
       legal_representative, registered_capital, registered_address, office_address,
       postal_code, established_date, approval_date, valid_until, registration_authority,
       industry_category, business_scope,
       bank_account_name, bank_name, bank_account_no, bank_cnaps_code, bank_opened_date, bank_customer_no,
       invoice_title, invoice_tax_no, invoice_phone, invoice_email,
       contact_name, contact_phone, official_website, icp_license,
       wx_channels_name, wx_channels_id, wx_official_account,
       extra_json, notes, is_default, created_at, updated_at
     ) VALUES (
       ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?, ?, ?,
       ?, ?,
       ?, ?, ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?, ?,
       ?, ?, ?,
       ?, ?, ?, ?, ?
     )
     ON DUPLICATE KEY UPDATE
       company_name = VALUES(company_name),
       short_name = VALUES(short_name),
       credit_code = VALUES(credit_code),
       org_code = VALUES(org_code),
       company_type = VALUES(company_type),
       legal_representative = VALUES(legal_representative),
       registered_capital = VALUES(registered_capital),
       registered_address = VALUES(registered_address),
       office_address = VALUES(office_address),
       postal_code = VALUES(postal_code),
       established_date = VALUES(established_date),
       approval_date = VALUES(approval_date),
       valid_until = VALUES(valid_until),
       registration_authority = VALUES(registration_authority),
       industry_category = VALUES(industry_category),
       business_scope = VALUES(business_scope),
       bank_account_name = VALUES(bank_account_name),
       bank_name = VALUES(bank_name),
       bank_account_no = VALUES(bank_account_no),
       bank_cnaps_code = VALUES(bank_cnaps_code),
       bank_opened_date = VALUES(bank_opened_date),
       bank_customer_no = VALUES(bank_customer_no),
       invoice_title = VALUES(invoice_title),
       invoice_tax_no = VALUES(invoice_tax_no),
       invoice_phone = VALUES(invoice_phone),
       invoice_email = VALUES(invoice_email),
       contact_name = VALUES(contact_name),
       contact_phone = VALUES(contact_phone),
       official_website = VALUES(official_website),
       icp_license = VALUES(icp_license),
       wx_channels_name = VALUES(wx_channels_name),
       wx_channels_id = VALUES(wx_channels_id),
       wx_official_account = VALUES(wx_official_account),
       extra_json = VALUES(extra_json),
       notes = VALUES(notes),
       is_default = VALUES(is_default),
       updated_at = VALUES(updated_at)`,
    [
      entityKey,
      companyName,
      cleanStr(input.short_name, 64),
      creditCode,
      cleanStr(input.org_code, 32),
      cleanStr(input.company_type, 128),
      cleanStr(input.legal_representative, 64),
      cleanStr(input.registered_capital, 64),
      cleanStr(input.registered_address, 255),
      cleanStr(input.office_address || input.registered_address, 255),
      cleanStr(input.postal_code, 16),
      cleanStr(input.established_date, 32),
      cleanStr(input.approval_date, 32),
      cleanStr(input.valid_until, 64),
      cleanStr(input.registration_authority, 128),
      cleanStr(input.industry_category, 128),
      cleanStr(input.business_scope, 4000),
      cleanStr(input.bank_account_name || companyName, 160),
      cleanStr(input.bank_name, 160),
      cleanStr(input.bank_account_no, 64),
      cleanStr(input.bank_cnaps_code, 32),
      cleanStr(input.bank_opened_date, 32),
      cleanStr(input.bank_customer_no, 64),
      cleanStr(input.invoice_title || companyName, 160),
      cleanStr(input.invoice_tax_no || creditCode, 32),
      cleanStr(input.invoice_phone, 32),
      cleanStr(input.invoice_email, 128),
      cleanStr(input.contact_name, 64),
      cleanStr(input.contact_phone, 32),
      cleanStr(input.official_website, 160),
      cleanStr(input.icp_license, 64),
      cleanStr(input.wx_channels_name, 128),
      cleanStr(input.wx_channels_id, 64),
      cleanStr(input.wx_official_account, 128),
      JSON.stringify(input.extra || { platform_certs: [], softcopyrights: [] }),
      cleanStr(input.notes, 4000),
      input.is_default ? 1 : 0,
      now,
      now,
    ],
  );

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id FROM company_entities WHERE entity_key = ? LIMIT 1`,
    [entityKey],
  );
  const record = await getCompanyEntityById(Number(rows[0].id));
  if (!record) throw new Error('保存公司主体失败');
  return record;
}

export async function updateCompanyEntity(
  id: number,
  patch: Partial<UpsertCompanyEntityInput>,
): Promise<CompanyEntityRecord> {
  await ensureCompanyTables();
  const existing = await getCompanyEntityById(id);
  if (!existing) throw new Error(`未找到公司主体 #${id}`);

  const merged: UpsertCompanyEntityInput = {
    entity_key: existing.entity_key,
    company_name: patch.company_name !== undefined ? patch.company_name : existing.company_name,
    short_name: patch.short_name !== undefined ? patch.short_name : existing.short_name,
    credit_code: patch.credit_code !== undefined ? patch.credit_code : existing.credit_code,
    org_code: patch.org_code !== undefined ? patch.org_code : existing.org_code,
    company_type: patch.company_type !== undefined ? patch.company_type : existing.company_type,
    legal_representative:
      patch.legal_representative !== undefined
        ? patch.legal_representative
        : existing.legal_representative,
    registered_capital:
      patch.registered_capital !== undefined
        ? patch.registered_capital
        : existing.registered_capital,
    registered_address:
      patch.registered_address !== undefined
        ? patch.registered_address
        : existing.registered_address,
    office_address:
      patch.office_address !== undefined ? patch.office_address : existing.office_address,
    postal_code: patch.postal_code !== undefined ? patch.postal_code : existing.postal_code,
    established_date:
      patch.established_date !== undefined ? patch.established_date : existing.established_date,
    approval_date:
      patch.approval_date !== undefined ? patch.approval_date : existing.approval_date,
    valid_until: patch.valid_until !== undefined ? patch.valid_until : existing.valid_until,
    registration_authority:
      patch.registration_authority !== undefined
        ? patch.registration_authority
        : existing.registration_authority,
    industry_category:
      patch.industry_category !== undefined ? patch.industry_category : existing.industry_category,
    business_scope:
      patch.business_scope !== undefined ? patch.business_scope : existing.business_scope,
    bank_account_name:
      patch.bank_account_name !== undefined ? patch.bank_account_name : existing.bank_account_name,
    bank_name: patch.bank_name !== undefined ? patch.bank_name : existing.bank_name,
    bank_account_no:
      patch.bank_account_no !== undefined ? patch.bank_account_no : existing.bank_account_no,
    bank_cnaps_code:
      patch.bank_cnaps_code !== undefined ? patch.bank_cnaps_code : existing.bank_cnaps_code,
    bank_opened_date:
      patch.bank_opened_date !== undefined ? patch.bank_opened_date : existing.bank_opened_date,
    bank_customer_no:
      patch.bank_customer_no !== undefined ? patch.bank_customer_no : existing.bank_customer_no,
    invoice_title:
      patch.invoice_title !== undefined ? patch.invoice_title : existing.invoice_title,
    invoice_tax_no:
      patch.invoice_tax_no !== undefined ? patch.invoice_tax_no : existing.invoice_tax_no,
    invoice_phone:
      patch.invoice_phone !== undefined ? patch.invoice_phone : existing.invoice_phone,
    invoice_email:
      patch.invoice_email !== undefined ? patch.invoice_email : existing.invoice_email,
    contact_name: patch.contact_name !== undefined ? patch.contact_name : existing.contact_name,
    contact_phone:
      patch.contact_phone !== undefined ? patch.contact_phone : existing.contact_phone,
    official_website:
      patch.official_website !== undefined ? patch.official_website : existing.official_website,
    icp_license: patch.icp_license !== undefined ? patch.icp_license : existing.icp_license,
    wx_channels_name:
      patch.wx_channels_name !== undefined ? patch.wx_channels_name : existing.wx_channels_name,
    wx_channels_id:
      patch.wx_channels_id !== undefined ? patch.wx_channels_id : existing.wx_channels_id,
    wx_official_account:
      patch.wx_official_account !== undefined
        ? patch.wx_official_account
        : existing.wx_official_account,
    extra: patch.extra !== undefined ? patch.extra : existing.extra,
    notes: patch.notes !== undefined ? patch.notes : existing.notes,
    is_default: patch.is_default !== undefined ? patch.is_default : existing.is_default,
  };

  return upsertCompanyEntity(merged);
}

export async function deleteCompanyEntity(id: number): Promise<boolean> {
  await ensureCompanyTables();
  const pool = await getMysqlPool();
  await pool.query(`DELETE FROM company_entity_documents WHERE entity_id = ?`, [id]);
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM company_entities WHERE id = ?`,
    [id],
  );
  return res.affectedRows > 0;
}

export interface UpsertCompanyDocumentInput {
  entity_id: number;
  doc_type?: CompanyDocumentType;
  title: string;
  file_name?: string;
  mime_type?: string;
  local_source_path?: string;
  tags?: string[];
  notes?: string;
  data_url: string;
}

export async function upsertCompanyDocument(
  input: UpsertCompanyDocumentInput,
): Promise<CompanyDocumentSummary> {
  await ensureCompanyTables();
  const entity = await getCompanyEntityById(input.entity_id);
  if (!entity) throw new Error(`未找到公司主体 #${input.entity_id}`);

  const title = cleanStr(input.title, 160);
  if (!title) throw new Error('证件标题 title 不能为空');

  const dataUrl = String(input.data_url || '').trim();
  if (!dataUrl.startsWith('data:')) {
    throw new Error('证件附件必须是有效的 data URL');
  }
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error('证件附件仅支持 base64 data URL');
  }
  const mimeType = cleanStr(input.mime_type || match[1], 80);
  const rawBytes = Buffer.from(match[2], 'base64');
  if (rawBytes.length > 10 * 1024 * 1024) {
    throw new Error('单个证件文件不能超过 10MB');
  }

  const docType: CompanyDocumentType = VALID_DOC_TYPES.has(
    input.doc_type as CompanyDocumentType,
  )
    ? (input.doc_type as CompanyDocumentType)
    : 'other';
  const fileName = cleanStr(input.file_name || `${title}.${mimeType.split('/')[1] || 'bin'}`, 160);
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => cleanStr(t, 32)).filter(Boolean)
    : [];
  const now = Date.now();
  const pool = await getMysqlPool();

  // 若同主体下已有同类型且同标题的证件，则覆盖更新避免重复堆积
  const [existingRows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id FROM company_entity_documents WHERE entity_id = ? AND doc_type = ? AND title = ? LIMIT 1`,
    [input.entity_id, docType, title],
  );

  let docId: number;
  if (existingRows.length) {
    docId = Number(existingRows[0].id);
    await pool.query(
      `UPDATE company_entity_documents
          SET file_name = ?, mime_type = ?, file_size = ?, local_source_path = ?,
              tags_json = ?, notes = ?, data_url = ?, updated_at = ?
        WHERE id = ?`,
      [
        fileName,
        mimeType,
        rawBytes.length,
        cleanStr(input.local_source_path, 320),
        JSON.stringify(tags),
        cleanStr(input.notes, 512),
        dataUrl,
        now,
        docId,
      ],
    );
  } else {
    const [res] = await pool.query<mysql.ResultSetHeader>(
      `INSERT INTO company_entity_documents (
         entity_id, doc_type, title, file_name, mime_type, file_size,
         local_source_path, tags_json, notes, data_url, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.entity_id,
        docType,
        title,
        fileName,
        mimeType,
        rawBytes.length,
        cleanStr(input.local_source_path, 320),
        JSON.stringify(tags),
        cleanStr(input.notes, 512),
        dataUrl,
        now,
        now,
      ],
    );
    docId = Number(res.insertId);
  }

  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT id, entity_id, doc_type, title, file_name, mime_type, file_size,
            local_source_path, tags_json, notes, created_at, updated_at
       FROM company_entity_documents WHERE id = ? LIMIT 1`,
    [docId],
  );
  return mapDocRow(rows[0]);
}

export async function getCompanyDocumentRaw(id: number): Promise<{
  summary: CompanyDocumentSummary;
  buffer: Buffer;
} | null> {
  await ensureCompanyTables();
  const pool = await getMysqlPool();
  const [rows] = await pool.query<mysql.RowDataPacket[]>(
    `SELECT * FROM company_entity_documents WHERE id = ? LIMIT 1`,
    [id],
  );
  if (!rows.length) return null;
  const row = rows[0];
  const dataUrl = String(row.data_url || '');
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return {
    summary: mapDocRow(row),
    buffer: Buffer.from(match[2], 'base64'),
  };
}

export async function deleteCompanyDocument(id: number): Promise<boolean> {
  await ensureCompanyTables();
  const pool = await getMysqlPool();
  const [res] = await pool.query<mysql.ResultSetHeader>(
    `DELETE FROM company_entity_documents WHERE id = ?`,
    [id],
  );
  return res.affectedRows > 0;
}
