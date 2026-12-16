import { useCallback, useEffect, useMemo, useState } from 'react';
import { Form, message } from 'antd';
import type {
  AiCampaignDraftSpec,
  UaAccountRecord,
  UaCampaignRecord,
  UaCenterOverviewResponse,
  UaDecisionRecord,
  UaPlatform,
  UaPostbackRecord,
  UaPromotableCreativeItem,
} from '../../../shared/ua-ad-center';
import { fetchJson } from '../../fetchJson';
import type { UaCenterTabKey } from './format';

export function useUaAdCenter(params: {
  windowDays: number;
  selectedGameKey: string;
  onRefreshParent?: () => void;
}) {
  const { windowDays, selectedGameKey, onRefreshParent } = params;
  const [subTab, setSubTab] = useState<UaCenterTabKey>('campaigns');
  const [filterGame, setFilterGame] = useState<string>('all');
  const [overview, setOverview] = useState<UaCenterOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [syncingLive, setSyncingLive] = useState(false);
  const [drainingQueue, setDrainingQueue] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Modals & Forms
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [aiPreview, setAiPreview] = useState<AiCampaignDraftSpec | null>(null);
  const [aiPreviewLoading, setAiPreviewLoading] = useState(false);
  const [draftForm] = Form.useForm();

  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<UaAccountRecord | null>(null);
  const [accountForm] = Form.useForm();

  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvForm] = Form.useForm();

  const [scaleModalCamp, setScaleModalCamp] = useState<UaCampaignRecord | null>(null);
  const [scaleNextBudget, setScaleNextBudget] = useState<number>(250);

  const [postbackModalOpen, setPostbackModalOpen] = useState(false);
  const [postbackForm] = Form.useForm();

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ days: String(windowDays) });
      if (filterGame && filterGame !== 'all') qs.set('game_key', filterGame);
      const data = await fetchJson<UaCenterOverviewResponse>(`/api/ua/overview?${qs.toString()}`);
      setOverview(data);
    } catch (err) {
      message.error(`加载 AI 投放中心失败: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setLoading(false);
    }
  }, [windowDays, filterGame]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleRunScan = async () => {
    setScanning(true);
    try {
      const res = await fetchJson<{ ok: boolean; scanned_campaigns: number; created_decisions: number }>(
        '/api/ua/autopilot/scan',
        { method: 'POST', body: JSON.stringify({}) },
      );
      message.success(
        `AI 盯盘巡检完成：扫描 ${res.scanned_campaigns} 条在投计划，新生成 ${res.created_decisions} 条待审批建议`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setScanning(false);
    }
  };

  const handleSyncLiveMetrics = async () => {
    setSyncingLive(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        tencent_sync: { synced_rows: number; total_spend_cny: number };
        attribution_enrich: { updated_rows: number; cohorts_matched: number };
      }>('/api/ua/metrics/sync-live', {
        method: 'POST',
        body: JSON.stringify({ days: windowDays }),
      });
      message.success(
        `实时数据同步完成：腾讯消耗 ${res.tencent_sync.synced_rows} 行（¥${res.tencent_sync.total_spend_cny.toFixed(2)}），真实归因次留/收入回填 ${res.attribution_enrich.updated_rows} 行`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingLive(false);
    }
  };

  const handleDrainPostbackQueue = async () => {
    setDrainingQueue(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        drained: { scanned: number; sent: number; dry_run: number; failed: number };
        retried: { retried: number; recovered: number };
      }>('/api/ua/postbacks/drain-queue', {
        method: 'POST',
        body: JSON.stringify({ limit: 80 }),
      });
      message.success(
        `oCPX 队列消费完成：扫描 ${res.drained.scanned} 条（实发 ${res.drained.sent} / 干跑 ${res.drained.dry_run} / 失败 ${res.drained.failed}），失败重试恢复 ${res.retried.recovered}/${res.retried.retried}`,
      );
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setDrainingQueue(false);
    }
  };

  const handleStartOauth = async (platform: UaPlatform, accountId?: number) => {
    try {
      const qs = accountId ? `?account_id=${accountId}` : '';
      const res = await fetchJson<{ ok: boolean; authorize_url?: string; error?: string }>(
        `/api/ua/oauth/${platform}/url${qs}`,
      );
      if (res.authorize_url) {
        window.open(res.authorize_url, '_blank', 'noopener,noreferrer');
        message.info('已在新标签打开官方 OAuth 授权页，授权完成后返回本页点刷新即可');
      }
    } catch (err) {
      message.warning(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreviewAiDraft = async () => {
    const vals = draftForm.getFieldsValue();
    setAiPreviewLoading(true);
    try {
      const res = await fetchJson<{ ok: boolean; draft: AiCampaignDraftSpec }>('/api/ua/campaigns/ai-draft', {
        method: 'POST',
        body: JSON.stringify({
          game_key: vals.game_key || selectedGameKey || 'songjiang',
          platform: vals.platform || 'tencent_ads',
          pool_type: vals.pool_type || 'test_pool',
          funding_source: vals.funding_source || 'incentive_credit',
          daily_budget_cny: vals.daily_budget_cny || 200,
          creative_ids: vals.creative_ids || [],
        }),
      });
      setAiPreview(res.draft);
      draftForm.setFieldsValue({
        campaign_name: res.draft.campaign_name,
        bid_strategy: res.draft.bid_strategy,
        target_cpi_cny: res.draft.target_cpi_cny,
        target_d1_roas: res.draft.target_d1_roas,
        daily_budget_cny: res.draft.daily_budget_cny,
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setAiPreviewLoading(false);
    }
  };

  const handleSaveCampaignDraft = async () => {
    try {
      const vals = await draftForm.validateFields();
      setSubmitting(true);
      await fetchJson('/api/ua/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          ...vals,
          targeting: aiPreview?.targeting || {},
          notes: aiPreview?.rationale || vals.notes || '',
        }),
      });
      message.success('已生成 PAUSED 投放计划草案（Draft-Only，未经审批不会产生任何消耗）');
      setDraftModalOpen(false);
      setAiPreview(null);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleTransitionCampaign = async (
    camp: UaCampaignRecord,
    action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget',
    nextBudget?: number,
  ) => {
    try {
      const res = await fetchJson<{ ok: boolean; remote_sync?: { note: string } }>(
        `/api/ua/campaigns/${camp.id}/transition`,
        {
          method: 'POST',
          body: JSON.stringify({ action, next_budget_cny: nextBudget, actor: '负责人' }),
        },
      );
      message.success(res.remote_sync?.note || '计划状态已更新');
      setScaleModalCamp(null);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleReviewDecision = async (dec: UaDecisionRecord, decision: 'approve' | 'reject') => {
    try {
      const res = await fetchJson<{ ok: boolean; execution_note: string }>(
        `/api/ua/decisions/${dec.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, actor: '负责人' }),
        },
      );
      message.success(res.execution_note || '已处理决策单');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePromoteCreative = async (item: UaPromotableCreativeItem) => {
    try {
      await fetchJson('/api/ua/creatives/promote', {
        method: 'POST',
        body: JSON.stringify({
          game_key: item.game_key,
          creative_id: item.creative_id,
          platform: item.recommended_platform,
          funding_source: item.recommended_platform === 'tencent_ads' ? 'incentive_credit' : 'cash',
          daily_budget_cny: 200,
        }),
      });
      message.success(`已将《${item.display_name}》素材晋升至测款池（PAUSED 草稿态），请到「AI 盯盘与计划台」复核`);
      setSubTab('campaigns');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveAccount = async () => {
    try {
      const vals = await accountForm.validateFields();
      setSubmitting(true);
      const credentials: Record<string, string> = {};
      for (const k of ['client_id', 'client_secret', 'app_id', 'app_secret', 'access_token', 'refresh_token', 'user_action_set_id', 'asset_id']) {
        if (vals[k]) credentials[k] = String(vals[k]).trim();
      }
      await fetchJson('/api/ua/accounts', {
        method: 'POST',
        body: JSON.stringify({
          id: editingAccount?.id,
          platform: vals.platform,
          account_name: vals.account_name,
          advertiser_id: vals.advertiser_id,
          auth_mode: vals.auth_mode,
          cash_balance_cny: vals.cash_balance_cny,
          incentive_credit_cny: vals.incentive_credit_cny,
          daily_budget_cap_cny: vals.daily_budget_cap_cny,
          auto_emergency_pause: vals.auto_emergency_pause,
          notes: vals.notes,
          credentials,
        }),
      });
      message.success(editingAccount ? '投放账户配置已加密更新' : '投放账户已加密绑定入库');
      setAccountModalOpen(false);
      setEditingAccount(null);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async (id: number) => {
    try {
      await fetchJson(`/api/ua/accounts/${id}`, { method: 'DELETE' });
      message.success('已删除投放账户');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSyncAccountLive = async (acc: UaAccountRecord) => {
    try {
      const res = await fetchJson<{ ok: boolean; probe?: { ok: boolean; message: string } }>(
        `/api/ua/accounts/${acc.id}/sync`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      if (res.probe?.ok) message.success(res.probe.message);
      else message.warning(res.probe?.message || '同步完成（请检查 Token 有效性）');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportCsv = async () => {
    try {
      const vals = await csvForm.validateFields();
      setSubmitting(true);
      const res = await fetchJson<{
        ok: boolean;
        imported: number;
        skipped: number;
        total_spend_cny: number;
        synced_cost_rows: number;
        errors: string[];
      }>('/api/ua/metrics/import-csv', {
        method: 'POST',
        body: JSON.stringify({
          platform: vals.platform,
          game_key: vals.game_key,
          account_id: vals.account_id || null,
          csv_text: vals.csv_text,
          sync_cost_ledger: vals.sync_cost_ledger !== false,
        }),
      });
      if (res.imported === 0 && res.errors.length > 0) {
        message.error(`CSV 解析失败：${res.errors.join('；')}`);
      } else {
        message.success(
          `成功导入 ${res.imported} 行投放报表（总消耗 ¥${res.total_spend_cny.toFixed(2)}，已同步 ${res.synced_cost_rows} 条至全司成本总账并回填归因次留）`,
        );
        setCsvModalOpen(false);
        csvForm.resetFields();
        await loadOverview();
        onRefreshParent?.();
      }
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDispatchTestPostback = async () => {
    try {
      const vals = await postbackForm.validateFields();
      setSubmitting(true);
      const res = await fetchJson<{ ok: boolean; postback: UaPostbackRecord }>('/api/ua/postbacks/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          platform: vals.platform,
          game_key: vals.game_key,
          event_type: vals.event_type,
          event_value_cny: vals.event_value_cny || 0,
          gdt_vid: vals.gdt_vid,
          click_id: vals.click_id,
          force_dry_run: vals.force_dry_run !== false,
        }),
      });
      message.success(`oCPX 回传已记录（状态：${res.postback.status}）`);
      setPostbackModalOpen(false);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyAccountChecklist = () => {
    const specs = overview?.onboarding_specs || [];
    const lines = [
      '【GameOS 原生 AI 投放中心 · 所需广告账户与授权清单】',
      '',
      ...specs.flatMap((s) => [
        `[${s.priority}] ${s.title}`,
        `入口：${s.portalUrl}`,
        ...s.fields.map((f) => `  - ${f.label}${f.requiredForApi ? '（API直连必填）' : '（可选/推荐）'}：${f.whereToFind}`),
        `  过渡说明：${s.readyWithoutApiNote}`,
        '',
      ]),
    ];
    void navigator.clipboard.writeText(lines.join('\n'));
    message.success('已复制完整投放账户准备清单到剪贴板');
  };

  const pendingDecisions = useMemo(
    () => (overview?.decisions || []).filter((d) => d.status === 'pending'),
    [overview?.decisions],
  );

  return {
    subTab,
    setSubTab,
    filterGame,
    setFilterGame,
    overview,
    loading,
    scanning,
    syncingLive,
    drainingQueue,
    submitting,
    pendingDecisions,
    draftModalOpen,
    setDraftModalOpen,
    aiPreview,
    setAiPreview,
    aiPreviewLoading,
    draftForm,
    accountModalOpen,
    setAccountModalOpen,
    editingAccount,
    setEditingAccount,
    accountForm,
    csvModalOpen,
    setCsvModalOpen,
    csvForm,
    scaleModalCamp,
    setScaleModalCamp,
    scaleNextBudget,
    setScaleNextBudget,
    postbackModalOpen,
    setPostbackModalOpen,
    postbackForm,
    loadOverview,
    handleRunScan,
    handleSyncLiveMetrics,
    handleDrainPostbackQueue,
    handleStartOauth,
    handlePreviewAiDraft,
    handleSaveCampaignDraft,
    handleTransitionCampaign,
    handleReviewDecision,
    handlePromoteCreative,
    handleSaveAccount,
    handleDeleteAccount,
    handleSyncAccountLive,
    handleImportCsv,
    handleDispatchTestPostback,
    handleCopyAccountChecklist,
  };
}
