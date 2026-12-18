import { useState, type ReactNode } from 'react';
import { Space } from 'antd';
import type { PublishingPortfolioResponse } from '../../shared/publishing';
import { UaAccountsTab } from './ua-ad-center/UaAccountsTab';
import { UaCampaignsTab } from './ua-ad-center/UaCampaignsTab';
import { UaCreativesPoolTab } from './ua-ad-center/UaCreativesPoolTab';
import { UaModals } from './ua-ad-center/UaModals';
import { UaOcpxTab } from './ua-ad-center/UaOcpxTab';
import { UaOverviewHeader } from './ua-ad-center/UaOverviewHeader';
import { UaVideoPreviewModal, type UaVideoPreviewState } from './ua-ad-center/UaVideoPreviewModal';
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
  const sum = state.filteredSummary || state.overview?.summary;
  const creativeIndex = state.overview?.creative_index || {};
  const [videoPreview, setVideoPreview] = useState<UaVideoPreviewState | null>(null);

  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <UaOverviewHeader
        windowDays={windowDays}
        overview={state.overview}
        summary={sum}
        loading={state.loading}
        scanning={state.scanning}
        syncingLive={state.syncingLive}
        subTab={state.subTab}
        filterGame={state.filterGame}
        filterPlatform={state.filterPlatform}
        onChangeSubTab={state.setSubTab}
        onChangeFilterGame={state.setFilterGame}
        onChangeFilterPlatform={state.setFilterPlatform}
        onOpenDraftModal={() => {
          const defaultPlat = state.filterPlatform === 'douyin' ? 'ocean_engine' : 'tencent_ads';
          const defaultAcc = (state.overview?.accounts || []).find(
            (a) => a.platform === defaultPlat && a.status === 'connected',
          );
          state.draftForm.setFieldsValue({
            game_key: (state.filterGame !== 'all' ? state.filterGame : selectedGameKey) || 'petTower',
            platform: defaultPlat,
            account_id: defaultAcc?.id || undefined,
            pool_type: 'test_pool',
            funding_source: defaultPlat === 'ocean_engine' ? 'cash' : 'incentive_credit',
            daily_budget_cny: defaultPlat === 'ocean_engine' ? 50 : 200,
            creative_ids: [],
          });
          state.setAiPreview(null);
          state.setDraftModalOpen(true);
        }}
        onRunScan={() => void state.handleRunScan()}
        onSyncLiveMetrics={() => void state.handleSyncLiveMetrics()}
        onOpenCsvModal={() => state.setCsvModalOpen(true)}
        onReload={() => void state.loadOverview(true)}
      />

      {state.subTab === 'campaigns' && (
        <UaCampaignsTab
          windowDays={windowDays}
          loading={state.loading}
          livePulse={state.overview?.live_pulse}
          dailySeries={state.overview?.daily_series || []}
          dailyByPlatform={state.overview?.daily_by_platform}
          dailyByGame={state.overview?.daily_by_game}
          campaigns={state.filteredCampaigns}
          accounts={state.overview?.accounts || []}
          gameMatrix={state.overview?.live_pulse?.by_game || []}
          filterGame={state.filterGame}
          filterPlatform={state.filterPlatform}
          activeCount={sum?.active_campaigns_count ?? 0}
          draftCount={sum?.draft_campaigns_count ?? 0}
          pendingDecisions={state.pendingDecisions}
          auditLogs={state.overview?.audit_logs || []}
          operators={state.overview?.operator_sessions || []}
          creativeRace={state.filteredCreativeRace}
          creativeIndex={creativeIndex}
          oceanReadiness={state.oceanReadiness}
          checkingOceanId={state.checkingOceanId}
          onPreviewVideos={setVideoPreview}
          onSelectGameFilter={state.setFilterGame}
          onCheckOceanReadiness={(accId) => void state.handleCheckOceanReadiness(accId)}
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
          onOpenBidModal={(camp) => {
            const curFen = camp.remote_delivery?.bid_amount_fen;
            const curCny = curFen !== null && curFen !== undefined && curFen > 0 ? Math.round(curFen) / 100 : 0.15;
            state.setBidModalCamp(camp);
            state.setBidNextCny(curCny);
          }}
          onPushRemoteTencent={(camp) =>
            state.openConfirmAction({ kind: 'push_remote_tencent', campaign: camp, launchActive: false })
          }
          onPushRemoteOcean={(camp) =>
            state.openConfirmAction({ kind: 'push_remote_ocean', campaign: camp, launchActive: false })
          }
          onRefreshRemoteStatus={() => void state.loadOverview(true)}
        />
      )}

      {state.subTab === 'creatives' && (
        <UaCreativesPoolTab
          loading={state.loading}
          items={state.overview?.promotable_creatives || []}
          onPromote={(item) => void state.handlePromoteCreative(item)}
          onPreviewVideos={setVideoPreview}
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
          accounts={state.filteredAccounts}
          operators={state.overview?.operator_sessions || []}
          oceanReadiness={state.oceanReadiness}
          checkingOceanId={state.checkingOceanId}
          onSyncAccountLive={(acc) => void state.handleSyncAccountLive(acc)}
          onStartOauth={(plat, accId) => void state.handleStartOauth(plat, accId)}
          onCheckOceanReadiness={(accId) => void state.handleCheckOceanReadiness(accId)}
        />
      )}

      {state.subTab === 'legacy_sources' && legacyAcquisitionNode}

      <UaModals
        selectedGameKey={selectedGameKey}
        submitting={state.submitting}
        accounts={state.overview?.accounts || []}
        campaigns={state.overview?.campaigns || []}
        promotableCreatives={state.overview?.promotable_creatives || []}
        creativeIndex={creativeIndex}
        onPreviewVideos={setVideoPreview}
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
        bidModalCamp={state.bidModalCamp}
        bidNextCny={state.bidNextCny}
        onChangeBidNextCny={state.setBidNextCny}
        onCloseBidModal={() => state.setBidModalCamp(null)}
        onConfirmBid={() => {
          if (state.bidModalCamp) {
            const target = state.bidModalCamp;
            const nextBidFen = Math.max(1, Math.min(200, Math.round(state.bidNextCny * 100)));
            state.setBidModalCamp(null);
            state.openConfirmAction({
              kind: 'campaign_transition',
              campaign: target,
              action: 'update_bid',
              nextBidAmountFen: nextBidFen,
            });
          }
        }}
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

      <UaVideoPreviewModal
        preview={videoPreview}
        onSelectIndex={(idx) => setVideoPreview((prev) => (prev ? { ...prev, activeIndex: idx } : prev))}
        onClose={() => setVideoPreview(null)}
      />
    </Space>
  );
}
