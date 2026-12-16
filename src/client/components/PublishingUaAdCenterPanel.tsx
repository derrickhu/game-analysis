import type { ReactNode } from 'react';
import { Space } from 'antd';
import type { OcpxPaybackDraft, PublishingPortfolioResponse, StudioAutopilotBriefResponse } from '../../shared/publishing';
import { UA_PLATFORM_META, type UaPlatform } from '../../shared/ua-ad-center';
import { UaAccountsTab } from './ua-ad-center/UaAccountsTab';
import { UaCampaignsTab } from './ua-ad-center/UaCampaignsTab';
import { UaCreativesPoolTab } from './ua-ad-center/UaCreativesPoolTab';
import { UaModals } from './ua-ad-center/UaModals';
import { UaOcpxTab } from './ua-ad-center/UaOcpxTab';
import { UaOverviewHeader } from './ua-ad-center/UaOverviewHeader';
import { useUaAdCenter } from './ua-ad-center/useUaAdCenter';
export type { UaCenterTabKey } from './ua-ad-center/format';

interface Props {
  windowDays: number;
  selectedGameKey: string;
  portfolio: PublishingPortfolioResponse | null;
  brief: StudioAutopilotBriefResponse | null;
  legacyAcquisitionNode: ReactNode;
  onRefreshParent?: () => void;
}

export function PublishingUaAdCenterPanel({
  windowDays,
  selectedGameKey,
  brief,
  legacyAcquisitionNode,
  onRefreshParent,
}: Props) {
  const state = useUaAdCenter({ windowDays, selectedGameKey, onRefreshParent });
  const sum = state.overview?.summary;
  const ocpxDrafts: OcpxPaybackDraft[] = brief?.ocpx_drafts || [];

  const openAddAccountModal = (presetPlatform?: UaPlatform) => {
    const plat = presetPlatform || 'tencent_ads';
    state.setEditingAccount(null);
    state.accountForm.resetFields();
    state.accountForm.setFieldsValue({
      platform: plat,
      account_name: presetPlatform ? `${UA_PLATFORM_META[plat].shortLabel}主账户` : '',
      auth_mode: plat === 'wx_mp_boost' ? 'runner_bridge' : 'api_oauth',
      daily_budget_cap_cny: 300,
      auto_emergency_pause: true,
      cash_balance_cny: 0,
      incentive_credit_cny: 0,
    });
    state.setAccountModalOpen(true);
  };

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <UaOverviewHeader
        windowDays={windowDays}
        overview={state.overview}
        loading={state.loading}
        scanning={state.scanning}
        syncingLive={state.syncingLive}
        subTab={state.subTab}
        filterGame={state.filterGame}
        onChangeSubTab={state.setSubTab}
        onChangeFilterGame={state.setFilterGame}
        onOpenDraftModal={() => {
          state.draftForm.setFieldsValue({
            game_key: selectedGameKey || 'songjiang',
            platform: 'tencent_ads',
            pool_type: 'test_pool',
            funding_source: 'incentive_credit',
            daily_budget_cny: 200,
            creative_ids: [],
          });
          state.setAiPreview(null);
          state.setDraftModalOpen(true);
        }}
        onRunScan={() => void state.handleRunScan()}
        onSyncLiveMetrics={() => void state.handleSyncLiveMetrics()}
        onOpenCsvModal={() => state.setCsvModalOpen(true)}
        onOpenAccountModal={() => openAddAccountModal()}
        onReload={() => void state.loadOverview()}
      />

      {state.subTab === 'campaigns' && (
        <UaCampaignsTab
          loading={state.loading}
          campaigns={state.overview?.campaigns || []}
          activeCount={sum?.active_campaigns_count ?? 0}
          draftCount={sum?.draft_campaigns_count ?? 0}
          pendingDecisions={state.pendingDecisions}
          auditLogs={state.overview?.audit_logs || []}
          onReviewDecision={(dec, d) => void state.handleReviewDecision(dec, d)}
          onTransitionCampaign={(camp, act) => void state.handleTransitionCampaign(camp, act)}
          onOpenScaleModal={(camp) => {
            state.setScaleModalCamp(camp);
            state.setScaleNextBudget(Math.round(camp.daily_budget_cny * 1.25));
          }}
        />
      )}

      {state.subTab === 'creatives' && (
        <UaCreativesPoolTab
          loading={state.loading}
          items={state.overview?.promotable_creatives || []}
          onPromote={(item) => void state.handlePromoteCreative(item)}
        />
      )}

      {state.subTab === 'ocpx' && (
        <UaOcpxTab
          health={state.overview?.postback_health}
          recentPostbacks={state.overview?.recent_postbacks || []}
          ocpxDrafts={ocpxDrafts}
          drainingQueue={state.drainingQueue}
          onDrainQueue={() => void state.handleDrainPostbackQueue()}
          onOpenTestPostbackModal={() => {
            state.postbackForm.setFieldsValue({
              platform: 'tencent_ads',
              game_key: selectedGameKey || 'songjiang',
              event_type: 'ad_revenue',
              event_value_cny: 0.12,
              force_dry_run: true,
            });
            state.setPostbackModalOpen(true);
          }}
        />
      )}

      {state.subTab === 'accounts' && (
        <UaAccountsTab
          accounts={state.overview?.accounts || []}
          onboardingSpecs={state.overview?.onboarding_specs || []}
          onCopyChecklist={state.handleCopyAccountChecklist}
          onAddAccount={openAddAccountModal}
          onEditAccount={(acc) => {
            state.setEditingAccount(acc);
            state.accountForm.setFieldsValue({ ...acc, ...acc.credentials_masked });
            state.setAccountModalOpen(true);
          }}
          onDeleteAccount={(id) => void state.handleDeleteAccount(id)}
          onSyncAccountLive={(acc) => void state.handleSyncAccountLive(acc)}
          onStartOauth={(plat, accId) => void state.handleStartOauth(plat, accId)}
        />
      )}

      {state.subTab === 'legacy_sources' && legacyAcquisitionNode}

      <UaModals
        selectedGameKey={selectedGameKey}
        submitting={state.submitting}
        accounts={state.overview?.accounts || []}
        promotableCreatives={state.overview?.promotable_creatives || []}
        draftModalOpen={state.draftModalOpen}
        aiPreview={state.aiPreview}
        aiPreviewLoading={state.aiPreviewLoading}
        draftForm={state.draftForm}
        onCloseDraftModal={() => state.setDraftModalOpen(false)}
        onPreviewAiDraft={() => void state.handlePreviewAiDraft()}
        onSaveCampaignDraft={() => void state.handleSaveCampaignDraft()}
        accountModalOpen={state.accountModalOpen}
        editingAccount={state.editingAccount}
        accountForm={state.accountForm}
        onCloseAccountModal={() => {
          state.setAccountModalOpen(false);
          state.setEditingAccount(null);
        }}
        onSaveAccount={() => void state.handleSaveAccount()}
        csvModalOpen={state.csvModalOpen}
        csvForm={state.csvForm}
        onCloseCsvModal={() => state.setCsvModalOpen(false)}
        onImportCsv={() => void state.handleImportCsv()}
        scaleModalCamp={state.scaleModalCamp}
        scaleNextBudget={state.scaleNextBudget}
        onChangeScaleBudget={state.setScaleNextBudget}
        onCloseScaleModal={() => state.setScaleModalCamp(null)}
        onConfirmScale={() => {
          if (state.scaleModalCamp) {
            void state.handleTransitionCampaign(state.scaleModalCamp, 'scale_budget', state.scaleNextBudget);
          }
        }}
        postbackModalOpen={state.postbackModalOpen}
        postbackForm={state.postbackForm}
        onClosePostbackModal={() => state.setPostbackModalOpen(false)}
        onDispatchTestPostback={() => void state.handleDispatchTestPostback()}
      />
    </Space>
  );
}
