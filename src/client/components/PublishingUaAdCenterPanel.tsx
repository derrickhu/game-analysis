import type { ReactNode } from 'react';
import { Space } from 'antd';
import type { PublishingPortfolioResponse } from '../../shared/publishing';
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
  legacyAcquisitionNode: ReactNode;
  onRefreshParent?: () => void;
}

export function PublishingUaAdCenterPanel({
  windowDays,
  selectedGameKey,
  legacyAcquisitionNode,
  onRefreshParent,
}: Props) {
  const state = useUaAdCenter({ windowDays, selectedGameKey, onRefreshParent });
  const sum = state.overview?.summary;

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
          operators={state.overview?.operator_sessions || []}
          creativeRace={state.overview?.creative_race || []}
          onReviewDecision={(dec, d) => {
            if (d === 'approve') {
              state.openConfirmAction({ kind: 'decision_approve', decision: dec });
            } else {
              void state.handleReviewDecision(dec, 'reject');
            }
          }}
          onTransitionCampaign={(camp, act) =>
            state.openConfirmAction({ kind: 'campaign_transition', campaign: camp, action: act })
          }
          onOpenScaleModal={(camp) => {
            state.setScaleModalCamp(camp);
            state.setScaleNextBudget(Math.round(camp.daily_budget_cny * 1.25));
          }}
          onPushRemoteTencent={(camp) =>
            state.openConfirmAction({ kind: 'push_remote_tencent', campaign: camp, launchActive: false })
          }
          onOpenOperatorModal={() => state.handleOpenOperatorModal()}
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
          drainingQueue={state.drainingQueue}
          onDrainQueue={() => void state.handleDrainPostbackQueue()}
        />
      )}

      {state.subTab === 'accounts' && (
        <UaAccountsTab
          accounts={state.overview?.accounts || []}
          operators={state.overview?.operator_sessions || []}
          onSyncAccountLive={(acc) => void state.handleSyncAccountLive(acc)}
          onStartOauth={(plat, accId) => void state.handleStartOauth(plat, accId)}
          onOpenOperatorModal={(preset) => state.handleOpenOperatorModal(preset)}
          onDeleteOperator={(id) => void state.handleDeleteOperator(id)}
        />
      )}

      {state.subTab === 'legacy_sources' && legacyAcquisitionNode}

      <UaModals
        selectedGameKey={selectedGameKey}
        submitting={state.submitting}
        accounts={state.overview?.accounts || []}
        campaigns={state.overview?.campaigns || []}
        promotableCreatives={state.overview?.promotable_creatives || []}
        draftModalOpen={state.draftModalOpen}
        aiPreview={state.aiPreview}
        aiPreviewLoading={state.aiPreviewLoading}
        draftForm={state.draftForm}
        onCloseDraftModal={() => state.setDraftModalOpen(false)}
        onPreviewAiDraft={() => void state.handlePreviewAiDraft()}
        onSaveCampaignDraft={() => void state.handleSaveCampaignDraft()}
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
            const target = state.scaleModalCamp;
            state.setScaleModalCamp(null);
            state.openConfirmAction({
              kind: 'campaign_transition',
              campaign: target,
              action: 'scale_budget',
              nextBudget: state.scaleNextBudget,
            });
          }
        }}
        operatorModalOpen={state.operatorModalOpen}
        operatorForm={state.operatorForm}
        operatorAuthResult={state.operatorAuthResult}
        operatorManualText={state.operatorManualText}
        onChangeOperatorManualText={state.setOperatorManualText}
        onCloseOperatorModal={() => state.setOperatorModalOpen(false)}
        onGenerateOperatorAuthUrl={() => void state.handleGenerateOperatorAuthUrl()}
        onManualBindOperator={() => void state.handleManualBindOperator()}
        remoteWriteEnabled={Boolean(state.overview?.remote_write_enabled)}
        approvalPinRequired={Boolean(state.overview?.approval_pin_required)}
        pendingConfirmAction={state.pendingConfirmAction}
        onChangePendingConfirmAction={state.setPendingConfirmAction}
        confirmChecked={state.confirmChecked}
        approvalPin={state.approvalPin}
        onChangeConfirmChecked={state.setConfirmChecked}
        onChangeApprovalPin={state.setApprovalPin}
        onCloseConfirmAction={state.closeConfirmAction}
        onExecuteConfirmedAction={() => void state.handleExecuteConfirmedAction()}
      />
    </Space>
  );
}
