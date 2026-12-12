export type CompanyDocumentType =
  | 'business_license'
  | 'bank_open_cert'
  | 'domain_cert'
  | 'public_credit'
  | 'softcopyright'
  | 'authorization'
  | 'other';

export type PlatformCertStatus = 'verified' | 'in_progress' | 'pending' | 'expired';

export interface CompanyPlatformCertItem {
  id: string;
  platform: string;
  account_name: string;
  account_id: string;
  status: PlatformCertStatus;
  verified_at?: string;
  expires_at?: string;
  notes?: string;
}

export interface CompanySoftcopyrightItem {
  id: string;
  game_name: string;
  software_name: string;
  reg_no?: string;
  status: 'registered' | 'updating' | 'applying';
  file_hint?: string;
  notes?: string;
}

export interface CompanyExtraMetadata {
  platform_certs?: CompanyPlatformCertItem[];
  softcopyrights?: CompanySoftcopyrightItem[];
}

export interface CompanyDocumentSummary {
  id: number;
  entity_id: number;
  doc_type: CompanyDocumentType;
  title: string;
  file_name: string;
  mime_type: string;
  file_size: number;
  local_source_path: string;
  tags: string[];
  notes: string;
  created_at: number;
  updated_at: number;
}

export interface CompanyEntityRecord {
  id: number;
  entity_key: string;
  company_name: string;
  short_name: string;
  credit_code: string;
  org_code: string;
  company_type: string;
  legal_representative: string;
  registered_capital: string;
  registered_address: string;
  office_address: string;
  postal_code: string;
  established_date: string;
  approval_date: string;
  valid_until: string;
  registration_authority: string;
  industry_category: string;
  business_scope: string;
  bank_account_name: string;
  bank_name: string;
  bank_account_no: string;
  bank_cnaps_code: string;
  bank_opened_date: string;
  bank_customer_no: string;
  invoice_title: string;
  invoice_tax_no: string;
  invoice_phone: string;
  invoice_email: string;
  contact_name: string;
  contact_phone: string;
  official_website: string;
  icp_license: string;
  wx_channels_name: string;
  wx_channels_id: string;
  wx_official_account: string;
  extra: CompanyExtraMetadata;
  notes: string;
  is_default: boolean;
  created_at: number;
  updated_at: number;
  documents?: CompanyDocumentSummary[];
}

export interface CompanyOverviewResponse {
  ok: boolean;
  entities: CompanyEntityRecord[];
  updated_at: number;
}

export const COMPANY_DOC_TYPE_LABELS: Record<CompanyDocumentType, string> = {
  business_license: '营业执照',
  bank_open_cert: '银行开户证明',
  domain_cert: '域名证书',
  public_credit: '信用公示截图',
  softcopyright: '软件著作权证书',
  authorization: '授权/承诺文书',
  other: '其他资质文件',
};

export const PLATFORM_CERT_STATUS_META: Record<
  PlatformCertStatus,
  { label: string; color: string }
> = {
  verified: { label: '已认证', color: 'success' },
  in_progress: { label: '认证中', color: 'processing' },
  pending: { label: '待认证', color: 'default' },
  expired: { label: '已过期', color: 'error' },
};
