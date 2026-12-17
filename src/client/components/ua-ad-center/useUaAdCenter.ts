import { useCallback, useEffect, useMemo, useState } from 'react';
import { Form, message } from 'antd';
import type {
  AiCampaignDraftSpec,
  UaAccountRecord,
  UaCampaignRecord,
  UaCenterOverviewResponse,
  UaDecisionRecord,
  UaOperatorSessionRecord,
  UaPlatform,
  UaPromotableCreativeItem,
} from '../../../shared/ua-ad-center';
import { fetchJson } from '../../fetchJson';
import type { UaCenterTabKey } from './format';

export type PendingUaConfirmAction =
  | {
      kind: 'campaign_transition';
      campaign: UaCampaignRecord;
      action: 'approve_launch' | 'pause' | 'kill' | 'scale_budget';
      nextBudget?: number;
    }
  | {
      kind: 'decision_approve';
      decision: UaDecisionRecord;
    }
  | {
      kind: 'push_remote_tencent';
      campaign: UaCampaignRecord;
      launchActive: boolean;
    };

export interface TencentOperatorAuthLinkResult {
  operator: UaOperatorSessionRecord;
  authorize_url: string;
  share_message: string;
}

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

  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvForm] = Form.useForm();

  const [scaleModalCamp, setScaleModalCamp] = useState<UaCampaignRecord | null>(null);
  const [scaleNextBudget, setScaleNextBudget] = useState<number>(250);

  // 腾讯广告投手 15 天实名扫码托管弹窗
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [operatorForm] = Form.useForm();
  const [operatorAuthResult, setOperatorAuthResult] = useState<TencentOperatorAuthLinkResult | null>(null);
  const [operatorManualText, setOperatorManualText] = useState('');

  // 金融级统一二级人工审批确认弹窗状态
  const [pendingConfirmAction, setPendingConfirmAction] = useState<PendingUaConfirmAction | null>(null);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [approvalPin, setApprovalPin] = useState('');

  const openConfirmAction = useCallback((action: PendingUaConfirmAction) => {
    setConfirmChecked(false);
    setApprovalPin('');
    setPendingConfirmAction(action);
  }, []);

  const closeConfirmAction = useCallback(() => {
    setPendingConfirmAction(null);
    setConfirmChecked(false);
    setApprovalPin('');
  }, []);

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
        ocean_sync?: { synced_rows: number; total_spend_cny: number; errors?: string[] };
        attribution_enrich: { updated_rows: number; cohorts_matched: number };
      }>('/api/ua/metrics/sync-live', {
        method: 'POST',
        body: JSON.stringify({ days: windowDays }),
      });
      const oceanPart = res.ocean_sync
        ? `；巨量消耗 ${res.ocean_sync.synced_rows} 行（¥${res.ocean_sync.total_spend_cny.toFixed(2)}）`
        : '';
      message.success(
        `实时数据同步完成：腾讯消耗 ${res.tencent_sync.synced_rows} 行（¥${res.tencent_sync.total_spend_cny.toFixed(2)}）${oceanPart}；真实归因次留/收入回填 ${res.attribution_enrich.updated_rows} 行`,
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
    options?: { confirmed?: boolean; approvalPin?: string },
  ) => {
    setSubmitting(true);
    try {
      const res = await fetchJson<{ ok: boolean; remote_sync?: { note: string } }>(
        `/api/ua/campaigns/${camp.id}/transition`,
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            next_budget_cny: nextBudget,
            expected_current_budget_cny: action === 'scale_budget' ? camp.daily_budget_cny : undefined,
            confirmed: Boolean(options?.confirmed),
            approval_pin: options?.approvalPin || undefined,
            actor: '负责人',
          }),
        },
      );
      message.success(res.remote_sync?.note || '计划状态已更新');
      setScaleModalCamp(null);
      closeConfirmAction();
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewDecision = async (
    dec: UaDecisionRecord,
    decision: 'approve' | 'reject',
    options?: { confirmed?: boolean; approvalPin?: string },
  ) => {
    setSubmitting(true);
    try {
      const res = await fetchJson<{ ok: boolean; execution_note: string }>(
        `/api/ua/decisions/${dec.id}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision,
            confirmed: decision === 'approve' ? Boolean(options?.confirmed) : undefined,
            approval_pin: options?.approvalPin || undefined,
            actor: '负责人',
          }),
        },
      );
      message.success(res.execution_note || '已处理决策单');
      closeConfirmAction();
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handlePushCampaignToTencent = async (
    camp: UaCampaignRecord,
    launchActive: boolean,
    confirmOpts: { confirmed: boolean; approvalPin?: string },
  ) => {
    setSubmitting(true);
    try {
      const res = await fetchJson<{
        ok: boolean;
        adgroup_id: string;
        dynamic_creative_id: string | null;
        configured_status: string;
        operator_name: string;
        note: string;
      }>(`/api/ua/campaigns/${camp.id}/push-remote`, {
        method: 'POST',
        body: JSON.stringify({
          confirmed: confirmOpts.confirmed,
          approval_pin: confirmOpts.approvalPin || undefined,
          launch_active: launchActive,
        }),
      });
      message.success(res.note || `已成功推送腾讯广告组 ${res.adgroup_id}`);
      closeConfirmAction();
      await loadOverview();
      onRefreshParent?.();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenOperatorModal = (preset?: UaOperatorSessionRecord) => {
    setOperatorAuthResult(null);
    setOperatorManualText('');
    const tencentAdvIds = (overview?.accounts || [])
      .filter((a) => a.platform === 'tencent_ads' && a.advertiser_id)
      .map((a) => a.advertiser_id);
    operatorForm.setFieldsValue({
      operator_name: preset?.operator_name || '',
      operator_wechat: preset?.operator_wechat || '',
      operator_phone: preset?.operator_phone || '',
      operator_role: preset?.operator_role || 'media_buyer',
      bound_advertiser_ids: preset?.bound_advertiser_ids?.length ? preset.bound_advertiser_ids : tencentAdvIds,
      notes: preset?.notes || '',
    });
    setOperatorModalOpen(true);
  };

  const handleGenerateOperatorAuthUrl = async () => {
    try {
      const vals = await operatorForm.validateFields();
      setSubmitting(true);
      const res = await fetchJson<TencentOperatorAuthLinkResult & { ok: boolean }>(
        '/api/ua/tencent/operators/auth-url',
        {
          method: 'POST',
          body: JSON.stringify(vals),
        },
      );
      setOperatorAuthResult(res);
      message.success(`已登记投手「${res.operator.operator_name}」并生成腾讯官方 15 天实名扫码链接`);
      await loadOverview();
    } catch (err) {
      if (err && typeof err === 'object' && 'errorFields' in err) return;
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualBindOperator = async () => {
    const raw = operatorManualText.trim();
    if (!raw) {
      message.warning('请粘贴回调 URL 或 user_token');
      return;
    }
    try {
      const vals = operatorForm.getFieldsValue();
      setSubmitting(true);
      const isUrl = /^https?:\/\//i.test(raw);
      const res = await fetchJson<{ ok: boolean; operator: UaOperatorSessionRecord }>(
        '/api/ua/tencent/operators/manual-bind',
        {
          method: 'POST',
          body: JSON.stringify({
            ...vals,
            operator_name: vals.operator_name || '腾讯主投手',
            ...(isUrl ? { callback_url: raw } : { user_token: raw }),
          }),
        },
      );
      message.success(`投手「${res.operator.operator_name}」实名令牌已加密入库（有效期 15 天）`);
      setOperatorManualText('');
      setOperatorModalOpen(false);
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOperator = async (id: number) => {
    try {
      await fetchJson(`/api/ua/tencent/operators/${id}`, { method: 'DELETE' });
      message.success('已移除该投手实名托管会话');
      await loadOverview();
    } catch (err) {
      message.error(err instanceof Error ? err.message : String(err));
    }
  };

  const handleExecuteConfirmedAction = async () => {
    if (!pendingConfirmAction || !confirmChecked) return;
    if (pendingConfirmAction.kind === 'campaign_transition') {
      await handleTransitionCampaign(
        pendingConfirmAction.campaign,
        pendingConfirmAction.action,
        pendingConfirmAction.nextBudget,
        { confirmed: true, approvalPin },
      );
    } else if (pendingConfirmAction.kind === 'decision_approve') {
      await handleReviewDecision(pendingConfirmAction.decision, 'approve', {
        confirmed: true,
        approvalPin,
      });
    } else if (pendingConfirmAction.kind === 'push_remote_tencent') {
      await handlePushCampaignToTencent(
        pendingConfirmAction.campaign,
        pendingConfirmAction.launchActive,
        { confirmed: true, approvalPin },
      );
    }
  };

  const handlePromoteCreative = async (item: UaPromotableCreativeItem) => {
    try {
      const matchedAcc = (overview?.accounts || []).find(
        (a) =>
          a.platform === item.recommended_platform &&
          a.status === 'connected' &&
          (a.account_name.includes(item.display_name) || a.platform === 'ocean_engine'),
      );
      const fundingSource =
        item.recommended_platform === 'tencent_ads' && (matchedAcc?.incentive_credit_cny || 0) >= 50
          ? 'incentive_credit'
          : 'cash';
      await fetchJson('/api/ua/creatives/promote', {
        method: 'POST',
        body: JSON.stringify({
          game_key: item.game_key,
          creative_id: item.creative_id,
          platform: item.recommended_platform,
          funding_source: fundingSource,
          daily_budget_cny: 100,
        }),
      });
      message.success(`已将《${item.display_name}》素材晋升至测款池（PAUSED 草稿态），请到「AI 盯盘与计划台」复核`);
      setSubTab('campaigns');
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
    csvModalOpen,
    setCsvModalOpen,
    csvForm,
    scaleModalCamp,
    setScaleModalCamp,
    scaleNextBudget,
    setScaleNextBudget,
    operatorModalOpen,
    setOperatorModalOpen,
    operatorForm,
    operatorAuthResult,
    operatorManualText,
    setOperatorManualText,
    handleOpenOperatorModal,
    handleGenerateOperatorAuthUrl,
    handleManualBindOperator,
    handleDeleteOperator,
    pendingConfirmAction,
    setPendingConfirmAction,
    confirmChecked,
    setConfirmChecked,
    approvalPin,
    setApprovalPin,
    openConfirmAction,
    closeConfirmAction,
    handleExecuteConfirmedAction,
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
    handleSyncAccountLive,
    handleImportCsv,
  };
}
