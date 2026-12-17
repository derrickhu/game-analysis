import { useCallback, useEffect, useState } from 'react';
import { Form, Modal, message } from 'antd';
import { useSearchParams } from 'react-router-dom';
import type {
  AccountsVaultOverviewResponse,
  StudioCompanyEntityRecord,
  VaultCredentialCategory,
  VaultCredentialRecord,
  VaultCredentialStatus,
} from '../../../shared/accounts-vault';
import type {
  UaAccountRecord,
  UaOperatorSessionRecord,
  UaPlatform,
} from '../../../shared/ua-ad-center';
import { fetchJson } from '../../fetchJson';
import type { VaultOperatorAuthLinkResult } from './VaultModals';

export type VaultTabKey = 'ad_accounts' | 'operators' | 'credentials' | 'companies' | 'social' | 'audit';

const VALID_VAULT_TABS = new Set<VaultTabKey>([
  'ad_accounts',
  'operators',
  'credentials',
  'companies',
  'social',
  'audit',
]);

function resolveTabParam(raw: string | null): VaultTabKey {
  if (raw && VALID_VAULT_TABS.has(raw as VaultTabKey)) {
    return raw as VaultTabKey;
  }
  return 'ad_accounts';
}

export function useAccountsVault() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [overview, setOverview] = useState<AccountsVaultOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeTab, setActiveTabState] = useState<VaultTabKey>(() => resolveTabParam(searchParams.get('tab')));
  const [catFilter, setCatFilter] = useState<'all' | VaultCredentialCategory>('all');

  const [adModalOpen, setAdModalOpen] = useState(false);
  const [editingAd, setEditingAd] = useState<UaAccountRecord | null>(null);
  const [credModalOpen, setCredModalOpen] = useState(false);
  const [editingCred, setEditingCred] = useState<VaultCredentialRecord | null>(null);
  const [companyModalOpen, setCompanyModalOpen] = useState(false);
  const [editingCompany, setEditingCompany] = useState<StudioCompanyEntityRecord | null>(null);

  // 腾讯广告投手 15 天实名扫码托管弹窗
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [operatorSubmitting, setOperatorSubmitting] = useState(false);
  const [operatorAuthResult, setOperatorAuthResult] = useState<VaultOperatorAuthLinkResult | null>(null);
  const [operatorManualText, setOperatorManualText] = useState('');

  const [adForm] = Form.useForm();
  const [credForm] = Form.useForm();
  const [companyForm] = Form.useForm();
  const [operatorForm] = Form.useForm();

  // 同步外部链接跳转参数（如 /accounts?tab=operators）
  useEffect(() => {
    const paramTab = searchParams.get('tab');
    if (paramTab && VALID_VAULT_TABS.has(paramTab as VaultTabKey)) {
      setActiveTabState(paramTab as VaultTabKey);
    }
  }, [searchParams]);

  const setActiveTab = useCallback(
    (next: VaultTabKey) => {
      setActiveTabState(next);
      setSearchParams(
        (prev) => {
          const updated = new URLSearchParams(prev);
          if (next === 'ad_accounts') updated.delete('tab');
          else updated.set('tab', next);
          return updated;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<AccountsVaultOverviewResponse & { error?: string }>('/api/accounts-vault/overview');
      if (!res?.ok) throw new Error(res?.error || '加载统一账号与密钥中心失败');
      setOverview(res);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载统一账号与密钥中心失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // ── 投放账户操作 ─────────────────────────────────────────────
  const openCreateAdAccount = useCallback(() => {
    setEditingAd(null);
    adForm.resetFields();
    adForm.setFieldsValue({
      platform: 'ocean_engine',
      auth_mode: 'api_oauth',
      daily_budget_cap_cny: 300,
      auto_emergency_pause: true,
    });
    setAdModalOpen(true);
  }, [adForm]);

  const openEditAdAccount = useCallback(
    (acc: UaAccountRecord) => {
      setEditingAd(acc);
      adForm.resetFields();
      adForm.setFieldsValue({
        platform: acc.platform,
        account_name: acc.account_name,
        advertiser_id: acc.advertiser_id,
        auth_mode: acc.auth_mode,
        daily_budget_cap_cny: acc.daily_budget_cap_cny,
        auto_emergency_pause: acc.auto_emergency_pause,
        notes: acc.notes,
      });
      setAdModalOpen(true);
    },
    [adForm],
  );

  const submitAdAccount = useCallback(async () => {
    try {
      const vals = await adForm.validateFields();
      const creds: Record<string, string> = {};
      if (vals.app_id) creds.app_id = vals.app_id;
      if (vals.app_secret) creds.app_secret = vals.app_secret;
      if (vals.client_id) creds.client_id = vals.client_id;
      if (vals.client_secret) creds.client_secret = vals.client_secret;
      if (vals.access_token) creds.access_token = vals.access_token;
      if (vals.refresh_token) creds.refresh_token = vals.refresh_token;
      if (vals.organization_id) creds.organization_id = vals.organization_id;

      const raisingCap =
        editingAd !== null &&
        Number(vals.daily_budget_cap_cny || 0) > Number(editingAd.daily_budget_cap_cny || 0) + 0.01;
      let confirmed = false;
      if (raisingCap && editingAd) {
        const ok = await new Promise<boolean>((resolve) => {
          Modal.confirm({
            title: '🛡️ 确认调高账户日预算安全硬顶？',
            content: `账户「${editingAd.account_name}」的累计日预算总硬顶将从 ¥${editingAd.daily_budget_cap_cny} 调高至 ¥${vals.daily_budget_cap_cny}。此操作会放宽该账户的单日最高资金敞口，请确认由本人审批。`,
            okText: '确认调高硬顶',
            cancelText: '取消',
            okButtonProps: { danger: true },
            onOk: () => resolve(true),
            onCancel: () => resolve(false),
          });
        });
        if (!ok) return;
        confirmed = true;
      }

      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/ua/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingAd?.id,
          platform: vals.platform,
          account_name: vals.account_name,
          advertiser_id: vals.advertiser_id,
          auth_mode: vals.auth_mode,
          daily_budget_cap_cny: vals.daily_budget_cap_cny,
          auto_emergency_pause: vals.auto_emergency_pause,
          notes: vals.notes,
          confirmed,
          ...(Object.keys(creds).length > 0 ? { credentials: creds } : {}),
        }),
      });
      if (!res?.ok) throw new Error(res?.error || '保存投放账户失败');
      message.success(editingAd ? '投放账户配置已加密更新' : '投放账户已加密入库');
      setAdModalOpen(false);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : '保存投放账户失败');
    }
  }, [adForm, editingAd, loadOverview]);

  const handleSyncAdAccount = useCallback(
    async (acc: UaAccountRecord) => {
      setBusyId(`ad_${acc.id}`);
      try {
        const res = await fetchJson<{ ok: boolean; probe?: { ok: boolean; message: string }; error?: string }>(
          `/api/ua/accounts/${acc.id}/sync`,
          { method: 'POST', body: JSON.stringify({}) },
        );
        if (!res?.ok) throw new Error(res?.error || '同步失败');
        if (res.probe?.ok) message.success(res.probe.message);
        else message.warning(res.probe?.message || '同步完成但未连通');
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '验活同步失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  const handleStartOauth = useCallback(async (platform: UaPlatform, accountId?: number) => {
    setBusyId(`oauth_${accountId || platform}`);
    try {
      const qs = accountId ? `?account_id=${accountId}` : '';
      const res = await fetchJson<{ ok: boolean; authorize_url?: string; error?: string }>(
        `/api/ua/oauth/${platform}/url${qs}`,
      );
      if (!res?.ok || !res.authorize_url) throw new Error(res?.error || '未能生成授权链接');
      window.open(res.authorize_url, '_blank', 'noopener,noreferrer');
      message.info('已在新标签打开官方 OAuth2 授权页，完成授权后点「刷新」查看连通状态');
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发起 OAuth 失败');
    } finally {
      setBusyId(null);
    }
  }, []);

  const handleDeleteAdAccount = useCallback(
    async (acc: UaAccountRecord) => {
      setBusyId(`ad_${acc.id}`);
      try {
        const res = await fetchJson<{ ok?: boolean; error?: string }>(`/api/ua/accounts/${acc.id}`, {
          method: 'DELETE',
        });
        if (res && res.ok === false) throw new Error(res.error || '删除失败');
        message.success(`已移除投放账户「${acc.account_name}」`);
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  // ── 腾讯投放投手 15 天实名托管操作 ──────────────────────────────
  const openOperatorModal = useCallback(
    (preset?: UaOperatorSessionRecord) => {
      setOperatorAuthResult(null);
      setOperatorManualText('');
      const tencentAdvIds = (overview?.ad_accounts || [])
        .filter((a) => a.platform === 'tencent_ads' && a.advertiser_id)
        .map((a) => a.advertiser_id);
      operatorForm.resetFields();
      operatorForm.setFieldsValue({
        operator_name: preset?.operator_name || '',
        operator_wechat: preset?.operator_wechat || '',
        operator_phone: preset?.operator_phone || '',
        operator_role: preset?.operator_role || 'media_buyer',
        bound_advertiser_ids: preset?.bound_advertiser_ids?.length ? preset.bound_advertiser_ids : tencentAdvIds,
        notes: preset?.notes || '',
      });
      setOperatorModalOpen(true);
    },
    [operatorForm, overview?.ad_accounts],
  );

  const generateOperatorAuthUrl = useCallback(async () => {
    try {
      const vals = await operatorForm.validateFields();
      setOperatorSubmitting(true);
      const res = await fetchJson<{
        ok: boolean;
        operator?: UaOperatorSessionRecord;
        authorize_url?: string;
        share_message?: string;
        error?: string;
      }>('/api/ua/tencent/operators/auth-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(vals),
      });
      if (!res?.ok || !res.operator || !res.authorize_url) {
        throw new Error(res?.error || '生成官方扫码链接失败');
      }
      setOperatorAuthResult({
        operator: res.operator,
        authorize_url: res.authorize_url,
        share_message: res.share_message || res.authorize_url,
      });
      message.success(`已登记投手「${res.operator.operator_name}」并生成腾讯官方 15 天实名扫码链接`);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : '生成官方扫码链接失败');
    } finally {
      setOperatorSubmitting(false);
    }
  }, [operatorForm, loadOverview]);

  const manualBindOperator = useCallback(async () => {
    const raw = operatorManualText.trim();
    if (!raw) {
      message.warning('请粘贴回调 URL 或 user_token');
      return;
    }
    try {
      const vals = operatorForm.getFieldsValue();
      setOperatorSubmitting(true);
      const isUrl = /^https?:\/\//i.test(raw);
      const res = await fetchJson<{ ok: boolean; operator?: UaOperatorSessionRecord; error?: string }>(
        '/api/ua/tencent/operators/manual-bind',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...vals,
            operator_name: vals.operator_name || '腾讯主投手',
            ...(isUrl ? { callback_url: raw } : { user_token: raw }),
          }),
        },
      );
      if (!res?.ok || !res.operator) {
        throw new Error(res?.error || '绑定实名令牌失败');
      }
      message.success(`投手「${res.operator.operator_name}」实名令牌已加密入库（有效期 15 天）`);
      setOperatorManualText('');
      setOperatorModalOpen(false);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '绑定实名令牌失败');
    } finally {
      setOperatorSubmitting(false);
    }
  }, [operatorForm, operatorManualText, loadOverview]);

  const handleDeleteOperator = useCallback(
    async (op: UaOperatorSessionRecord) => {
      setBusyId(`op_${op.id}`);
      try {
        const res = await fetchJson<{ ok?: boolean; error?: string }>(`/api/ua/tencent/operators/${op.id}`, {
          method: 'DELETE',
        });
        if (res && res.ok === false) throw new Error(res.error || '移除投手失败');
        message.success(`已移除投手「${op.operator_name}」的实名托管会话`);
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '移除投手失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  // ── 加密密钥库操作 ─────────────────────────────────────────────
  const openCreateCredential = useCallback(() => {
    setEditingCred(null);
    credForm.resetFields();
    credForm.setFieldsValue({
      category: 'ad_platform',
      environment: 'production',
      owner_entity: '深圳幸运呱科技有限公司',
      status: 'active',
    });
    setCredModalOpen(true);
  }, [credForm]);

  const openEditCredential = useCallback(
    (cred: VaultCredentialRecord) => {
      setEditingCred(cred);
      credForm.resetFields();
      credForm.setFieldsValue({
        category: cred.category,
        provider_key: cred.provider_key,
        display_name: cred.display_name,
        environment: cred.environment,
        owner_entity: cred.owner_entity,
        public_identifier: cred.public_identifier,
        callback_url: cred.callback_url,
        scopes_summary: cred.scopes_summary,
        status: cred.status,
        notes: cred.notes,
      });
      setCredModalOpen(true);
    },
    [credForm],
  );

  const submitCredential = useCallback(async () => {
    try {
      const vals = await credForm.validateFields();
      const secrets: Record<string, string> = {};
      if (vals.secret_primary) secrets.api_secret = vals.secret_primary;
      if (vals.secret_token) secrets.access_token = vals.secret_token;
      if (vals.secret_extra_key && vals.secret_extra_val) {
        secrets[vals.secret_extra_key] = vals.secret_extra_val;
      }
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/accounts-vault/credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingCred?.numeric_id,
          category: vals.category,
          provider_key: vals.provider_key,
          display_name: vals.display_name,
          environment: vals.environment,
          owner_entity: vals.owner_entity,
          public_identifier: vals.public_identifier,
          callback_url: vals.callback_url,
          scopes_summary: vals.scopes_summary,
          status: vals.status,
          notes: vals.notes,
          ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
        }),
      });
      if (!res?.ok) throw new Error(res?.error || '保存密钥失败');
      message.success(editingCred ? '托管密钥已加密更新（原未填字段自动保留）' : '新密钥已 AES-256-GCM 加密入库');
      setCredModalOpen(false);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : '保存密钥失败');
    }
  }, [credForm, editingCred, loadOverview]);

  const handleToggleCredentialStatus = useCallback(
    async (cred: VaultCredentialRecord, nextStatus: VaultCredentialStatus) => {
      if (!cred.numeric_id) return;
      setBusyId(cred.id);
      try {
        const res = await fetchJson<{ ok?: boolean; error?: string }>(
          `/api/accounts-vault/credentials/${cred.numeric_id}/status`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextStatus }),
          },
        );
        if (res && res.ok === false) throw new Error(res.error || '切换状态失败');
        message.success(nextStatus === 'disabled' ? '密钥已停用' : '密钥已恢复启用');
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '切换状态失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  const handleDeleteCredential = useCallback(
    async (cred: VaultCredentialRecord) => {
      if (!cred.numeric_id) return;
      setBusyId(cred.id);
      try {
        const res = await fetchJson<{ ok?: boolean; error?: string }>(
          `/api/accounts-vault/credentials/${cred.numeric_id}`,
          { method: 'DELETE' },
        );
        if (res && res.ok === false) throw new Error(res.error || '删除失败');
        message.success(`已移除加密密钥「${cred.display_name}」`);
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  // ── 企业主体档案操作 ───────────────────────────────────────────
  const openCreateCompany = useCallback(() => {
    setEditingCompany(null);
    companyForm.resetFields();
    companyForm.setFieldsValue({ business_term: '长期有效', is_primary: false });
    setCompanyModalOpen(true);
  }, [companyForm]);

  const openEditCompany = useCallback(
    (c: StudioCompanyEntityRecord) => {
      setEditingCompany(c);
      companyForm.resetFields();
      companyForm.setFieldsValue({
        company_name: c.company_name,
        unified_social_credit_code: c.unified_social_credit_code,
        legal_rep_name: c.legal_rep_name,
        established_date: c.established_date,
        business_term: c.business_term,
        registered_address: c.registered_address,
        bank_name: c.bank_name,
        bank_branch_code: c.bank_branch_code,
        contact_name: c.contact_name,
        contact_phone: c.contact_phone,
        contact_email: c.contact_email,
        ocean_org_id: c.ocean_org_id,
        ocean_xingtu_id: c.ocean_xingtu_id,
        douyin_open_account: c.douyin_open_account,
        wechat_open_appid: c.wechat_open_appid,
        is_primary: c.is_primary,
        notes: c.notes,
      });
      setCompanyModalOpen(true);
    },
    [companyForm],
  );

  const submitCompany = useCallback(async () => {
    try {
      const vals = await companyForm.validateFields();
      const res = await fetchJson<{ ok: boolean; error?: string }>('/api/accounts-vault/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: editingCompany?.id, ...vals }),
      });
      if (!res?.ok) throw new Error(res?.error || '保存公司主体失败');
      message.success(editingCompany ? '公司主体档案已更新' : '新公司主体已归档');
      setCompanyModalOpen(false);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : '保存公司主体失败');
    }
  }, [companyForm, editingCompany, loadOverview]);

  const handleDeleteCompany = useCallback(
    async (c: StudioCompanyEntityRecord) => {
      setBusyId(`co_${c.id}`);
      try {
        const res = await fetchJson<{ ok?: boolean; error?: string }>(`/api/accounts-vault/companies/${c.id}`, {
          method: 'DELETE',
        });
        if (res && res.ok === false) throw new Error(res.error || '删除失败');
        message.success(`已移除公司主体「${c.company_name}」`);
        await loadOverview();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      } finally {
        setBusyId(null);
      }
    },
    [loadOverview],
  );

  return {
    overview,
    loading,
    busyId,
    activeTab,
    setActiveTab,
    catFilter,
    setCatFilter,
    adModalOpen,
    setAdModalOpen,
    editingAd,
    credModalOpen,
    setCredModalOpen,
    editingCred,
    companyModalOpen,
    setCompanyModalOpen,
    editingCompany,
    operatorModalOpen,
    setOperatorModalOpen,
    operatorSubmitting,
    operatorAuthResult,
    operatorManualText,
    setOperatorManualText,
    adForm,
    credForm,
    companyForm,
    operatorForm,
    loadOverview,
    openCreateAdAccount,
    openEditAdAccount,
    submitAdAccount,
    handleSyncAdAccount,
    handleStartOauth,
    handleDeleteAdAccount,
    openOperatorModal,
    generateOperatorAuthUrl,
    manualBindOperator,
    handleDeleteOperator,
    openCreateCredential,
    openEditCredential,
    submitCredential,
    handleToggleCredentialStatus,
    handleDeleteCredential,
    openCreateCompany,
    openEditCompany,
    submitCompany,
    handleDeleteCompany,
  };
}
