import {
  Alert,
  Button,
  Checkbox,
  Col,
  Descriptions,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { RobotOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';
import { ALL_GAMES } from '../../../shared/games';
import {
  MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY,
  MIN_DAILY_BUDGET_CNY,
  UA_PLATFORM_META,
  UA_PLATFORM_ORDER,
  formatUaBidSummary,
  type AiCampaignDraftSpec,
  type UaAccountRecord,
  type UaCampaignRecord,
  type UaCreativeAssetIndexItem,
  type UaPromotableCreativeItem,
} from '../../../shared/ua-ad-center';
import { buildCampaignVideoPlaylist, type UaVideoPreviewState } from './UaVideoPreviewModal';
import type { PendingUaConfirmAction } from './useUaAdCenter';

const { Text } = Typography;
const { TextArea } = Input;

interface Props {
  selectedGameKey: string;
  submitting: boolean;
  accounts: UaAccountRecord[];
  promotableCreatives: UaPromotableCreativeItem[];
  creativeIndex?: Record<string, UaCreativeAssetIndexItem>;
  onPreviewVideos?: (preview: UaVideoPreviewState) => void;
  // Draft modal
  draftModalOpen: boolean;
  aiPreview: AiCampaignDraftSpec | null;
  aiPreviewLoading: boolean;
  draftForm: FormInstance;
  onCloseDraftModal: () => void;
  onPreviewAiDraft: () => void;
  onSaveCampaignDraft: () => void;
  // CSV modal
  csvModalOpen: boolean;
  csvForm: FormInstance;
  onCloseCsvModal: () => void;
  onImportCsv: () => void;
  // Scale modal
  scaleModalCamp: UaCampaignRecord | null;
  scaleNextBudget: number;
  onChangeScaleBudget: (v: number) => void;
  onCloseScaleModal: () => void;
  onConfirmScale: () => void;
  // Bid modal
  bidModalCamp: UaCampaignRecord | null;
  bidNextCny: number;
  onChangeBidNextCny: (v: number) => void;
  onCloseBidModal: () => void;
  onConfirmBid: () => void;
  // Unified Financial Approval Confirm Modal
  campaigns: UaCampaignRecord[];
  remoteWriteEnabled: boolean;
  approvalPinRequired: boolean;
  pendingConfirmAction: PendingUaConfirmAction | null;
  onChangePendingConfirmAction: (next: PendingUaConfirmAction | null) => void;
  confirmChecked: boolean;
  approvalPin: string;
  onChangeConfirmChecked: (v: boolean) => void;
  onChangeApprovalPin: (v: string) => void;
  onCloseConfirmAction: () => void;
  onExecuteConfirmedAction: () => void;
}

export function UaModals({
  selectedGameKey,
  submitting,
  accounts,
  campaigns,
  promotableCreatives,
  creativeIndex = {},
  onPreviewVideos,
  draftModalOpen,
  aiPreview,
  aiPreviewLoading,
  draftForm,
  onCloseDraftModal,
  onPreviewAiDraft,
  onSaveCampaignDraft,
  csvModalOpen,
  csvForm,
  onCloseCsvModal,
  onImportCsv,
  scaleModalCamp,
  scaleNextBudget,
  onChangeScaleBudget,
  onCloseScaleModal,
  onConfirmScale,
  bidModalCamp,
  bidNextCny,
  onChangeBidNextCny,
  onCloseBidModal,
  onConfirmBid,
  remoteWriteEnabled,
  approvalPinRequired,
  pendingConfirmAction,
  onChangePendingConfirmAction,
  confirmChecked,
  approvalPin,
  onChangeConfirmChecked,
  onChangeApprovalPin,
  onCloseConfirmAction,
  onExecuteConfirmedAction,
}: Props) {
  const renderConfirmSummary = () => {
    if (!pendingConfirmAction) return null;
    if (pendingConfirmAction.kind === 'push_remote_tencent' || pendingConfirmAction.kind === 'push_remote_ocean') {
      const { campaign, launchActive } = pendingConfirmAction;
      const isOcean = pendingConfirmAction.kind === 'push_remote_ocean';
      const platName = isOcean ? '巨量引擎 v3.0（抖音）' : '腾讯广告（微信）';
      const acc = accounts.find((a) => a.id === campaign.account_id);
      const gameName = ALL_GAMES.find((g) => g.gameKey === campaign.game_key)?.displayName || campaign.game_key;
      return (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Descriptions size="small" bordered column={1}>
            <Descriptions.Item label="远端动作">
              <Tag color={launchActive ? 'error' : 'blue'}>
                {launchActive
                  ? `🚀 推送${platName}建单并立即开跑（会消耗预算）`
                  : `🛡️ 推送${platName}建单（暂停草稿态，¥0 消耗）`}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="计划 / 游戏">
              {campaign.campaign_name}（{gameName}）
            </Descriptions.Item>
            <Descriptions.Item label={isOcean ? '目标巨量广告户' : '目标腾讯广告户'}>
              {acc ? `${acc.account_name}（${acc.advertiser_id} · 现金 ¥${acc.cash_balance_cny.toFixed(2)}）` : '未关联'}
            </Descriptions.Item>
            <Descriptions.Item label="日预算">
              <b>¥{campaign.daily_budget_cny} / 天</b>（受账户日总硬顶与 oCPX 现金安全闸门约束）
            </Descriptions.Item>
            <Descriptions.Item label="自动上传 / 复用视频素材">
              {(() => {
                const playlist = buildCampaignVideoPlaylist(campaign, creativeIndex);
                if (playlist.length > 0 && onPreviewVideos) {
                  return (
                    <Space size={6} wrap>
                      <span>{campaign.creative_ids.length} 条：</span>
                      {playlist.map((it, idx) => (
                        <Tag
                          key={it.key}
                          color="blue"
                          style={{ margin: 0, cursor: 'pointer' }}
                          onClick={() =>
                            onPreviewVideos({
                              items: playlist,
                              activeIndex: idx,
                              contextTitle: campaign.campaign_name,
                            })
                          }
                        >
                          ▶ {it.variantLabel || `视频${idx + 1}`}（{it.creative_id}）
                        </Tag>
                      ))}
                    </Space>
                  );
                }
                return `${campaign.creative_ids.length} 条（${campaign.creative_ids.join(', ') || '无'}）`;
              })()}
            </Descriptions.Item>
          </Descriptions>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 10px', background: 'rgba(148,163,184,0.08)', borderRadius: 8 }}>
            <Text style={{ fontSize: 12 }}>
              {remoteWriteEnabled
                ? <>创建完成后是否立即开启投放？（关闭则建为 <b>{isOcean ? 'DISABLE 暂停态' : 'PAUSED 暂停态'}</b>，安全零扣费）</>
                : <>安全锁定：服务端未开启实盘写总闸，仅允许建为 <b>PAUSED 暂停态（¥0 消耗）</b>，绝不自动花钱</>}
            </Text>
            <Switch
              checked={remoteWriteEnabled ? launchActive : false}
              disabled={!remoteWriteEnabled}
              checkedChildren="立即开跑"
              unCheckedChildren="锁定暂停态"
              onChange={(checked) =>
                onChangePendingConfirmAction({
                  kind: pendingConfirmAction.kind,
                  campaign,
                  launchActive: remoteWriteEnabled ? checked : false,
                })
              }
            />
          </div>
        </Space>
      );
    }
    if (pendingConfirmAction.kind === 'campaign_transition') {
      const { campaign, action, nextBudget, nextBidAmountFen } = pendingConfirmAction;
      const acc = accounts.find((a) => a.id === campaign.account_id);
      const gameName = ALL_GAMES.find((g) => g.gameKey === campaign.game_key)?.displayName || campaign.game_key;
      const actionLabelMap: Record<typeof action, string> = {
        approve_launch: '批复启动投放',
        scale_budget: '安全调整日预算',
        update_bid: '调整远端实盘出价',
        pause: '暂停投放',
        kill: '永久止损关停（不可重启）',
      };
      const deltaPct =
        action === 'scale_budget' && nextBudget !== undefined && campaign.daily_budget_cny > 0
          ? (((nextBudget - campaign.daily_budget_cny) / campaign.daily_budget_cny) * 100).toFixed(1)
          : null;
      const curBidMeta = formatUaBidSummary({
        bidAmountFen: campaign.remote_delivery?.bid_amount_fen ?? null,
        optimizationGoal: campaign.remote_delivery?.optimization_goal,
        deepConversionGoal: campaign.remote_delivery?.deep_conversion_goal,
        expectedRoi: campaign.remote_delivery?.expected_roi,
        deepBidAmountFen: campaign.remote_delivery?.deep_bid_amount_fen,
        fallbackBidStrategy: campaign.bid_strategy,
      });
      return (
        <Descriptions size="small" bordered column={1}>
          <Descriptions.Item label="审批动作">
            <Tag color={action === 'kill' ? 'error' : action === 'approve_launch' || action === 'scale_budget' || action === 'update_bid' ? 'gold' : 'blue'}>
              {actionLabelMap[action]}
            </Tag>
          </Descriptions.Item>
          <Descriptions.Item label="计划 / 游戏">
            {campaign.campaign_name}（{gameName} · {UA_PLATFORM_META[campaign.platform]?.shortLabel}）
          </Descriptions.Item>
          <Descriptions.Item label="资金来源">
            {campaign.funding_source === 'incentive_credit'
              ? '微信 180 天激励广告金'
              : campaign.funding_source === 'mixed'
                ? '混合资金（含现金）'
                : '纯现金预算'}
          </Descriptions.Item>
          {action === 'update_bid' && nextBidAmountFen !== undefined ? (
            <Descriptions.Item label="实盘出价变更">
              <b>
                {curBidMeta.bid_cny !== null ? `¥${curBidMeta.bid_cny.toFixed(2)}` : '未知'} → ¥
                {(nextBidAmountFen / 100).toFixed(2)} / {curBidMeta.unit_label}
              </b>
              {curBidMeta.goal_label ? `（优化目标：${curBidMeta.goal_label}）` : ''}
            </Descriptions.Item>
          ) : curBidMeta.summary ? (
            <Descriptions.Item label="当前实盘出价">{curBidMeta.summary}</Descriptions.Item>
          ) : null}
          <Descriptions.Item label="日预算影响">
            {action === 'scale_budget' && nextBudget !== undefined
              ? `¥${campaign.daily_budget_cny.toFixed(2)} → ¥${nextBudget.toFixed(2)} / 天（${Number(deltaPct) >= 0 ? '+' : ''}${deltaPct}%）`
              : `当前日预算 ¥${campaign.daily_budget_cny.toFixed(2)} / 天`}
          </Descriptions.Item>
          <Descriptions.Item label="关联投放账户">
            {acc
              ? `${acc.account_name}（现金 ¥${acc.cash_balance_cny.toFixed(2)} / 广告金 ¥${acc.incentive_credit_cny.toFixed(2)} · 账户硬顶 ¥${acc.daily_budget_cap_cny}/天）`
              : '⚠️ 未绑定投放账户（启动将被后端硬风控拦截）'}
          </Descriptions.Item>
        </Descriptions>
      );
    }

    const { decision } = pendingConfirmAction;
    const camp = decision.campaign_id ? campaigns.find((c) => c.id === decision.campaign_id) : null;
    const acc = camp?.account_id ? accounts.find((a) => a.id === camp.account_id) : null;
    const gameName = ALL_GAMES.find((g) => g.gameKey === decision.game_key)?.displayName || decision.game_key;
    const proposedNext = Number(decision.proposed_action?.next_budget_cny || 0);
    return (
      <Descriptions size="small" bordered column={1}>
        <Descriptions.Item label="AI 决策单">
          <Text strong>{decision.title}</Text>
        </Descriptions.Item>
        <Descriptions.Item label="游戏 / 渠道">
          {gameName} · {UA_PLATFORM_META[decision.platform]?.shortLabel}
        </Descriptions.Item>
        <Descriptions.Item label="决策依据">{decision.reason}</Descriptions.Item>
        {camp && (
          <Descriptions.Item label="目标计划与预算">
            {camp.campaign_name}（当前 ¥{camp.daily_budget_cny}/天
            {decision.decision_type === 'scale_budget' && proposedNext > 0 ? ` → 拟调至 ¥${proposedNext}/天` : ''}）
          </Descriptions.Item>
        )}
        {acc && (
          <Descriptions.Item label="账户余额与硬顶">
            {acc.account_name}（现金 ¥{acc.cash_balance_cny.toFixed(2)} / 广告金 ¥{acc.incentive_credit_cny.toFixed(2)} · 硬顶 ¥{acc.daily_budget_cap_cny}/天）
          </Descriptions.Item>
        )}
      </Descriptions>
    );
  };

  const confirmNeedsPin =
    approvalPinRequired &&
    pendingConfirmAction !== null &&
    (pendingConfirmAction.kind === 'push_remote_tencent' || pendingConfirmAction.kind === 'push_remote_ocean'
      ? true
      : pendingConfirmAction.kind === 'campaign_transition'
        ? pendingConfirmAction.action !== 'pause'
        : ['kill', 'scale_budget', 'kill_underperformer'].includes(pendingConfirmAction.decision.decision_type));

  const confirmDisabled = !confirmChecked || (confirmNeedsPin && !approvalPin.trim());
  return (
    <>
      <Modal
        title="🤖 AI 智能投放建单工坊（严格 Draft-Only · 生成 PAUSED 草稿）"
        open={draftModalOpen}
        width={680}
        onCancel={onCloseDraftModal}
        footer={[
          <Button key="cancel" onClick={onCloseDraftModal}>
            取消
          </Button>,
          <Button key="preview" icon={<RobotOutlined />} loading={aiPreviewLoading} onClick={onPreviewAiDraft}>
            AI 按实时 LTV/门禁测算草案
          </Button>,
          <Button key="save" type="primary" loading={submitting} onClick={onSaveCampaignDraft}>
            保存为 PAUSED 草稿
          </Button>,
        ]}
      >
        <Form
          form={draftForm}
          layout="vertical"
          size="small"
          onValuesChange={(changed, allVals) => {
            if (changed.platform || changed.game_key) {
              const nextPlat = allVals.platform || 'tencent_ads';
              const nextGame = allVals.game_key || '';
              const gDesc = ALL_GAMES.find((g) => g.gameKey === nextGame);
              const matchedAcc = accounts.find(
                (a) =>
                  a.platform === nextPlat &&
                  a.status === 'connected' &&
                  (nextPlat === 'ocean_engine' || (gDesc && a.account_name.includes(gDesc.displayName))),
              );
              const patch: Record<string, unknown> = {};
              if (changed.platform === 'ocean_engine') patch.funding_source = 'cash';
              if (matchedAcc) patch.account_id = matchedAcc.id;
              if (Object.keys(patch).length > 0) draftForm.setFieldsValue(patch);
            }
          }}
        >
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="game_key" label="投放游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({
                    value: g.gameKey,
                    label: `${g.displayName} ${g.douyinAppId ? '[微+抖]' : '[微]'} (${g.gameKey})`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="platform" label="投放渠道" rules={[{ required: true }]}>
                <Select
                  options={UA_PLATFORM_ORDER.map((k) => ({ value: k, label: UA_PLATFORM_META[k].label }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="pool_type" label="预算池分层" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'test_pool', label: '测款池 30%（单素材防抢量）' },
                    { value: 'scale_pool', label: '放量池 70%（稳态跑 ROI）' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="funding_source" label="资金来源" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'incentive_credit', label: '微信 180 天激励广告金' },
                    { value: 'cash', label: '纯现金预算' },
                    { value: 'mixed', label: '激励金 + 现金混合' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="daily_budget_cny" label="计划日预算 (¥)" rules={[{ required: true }]}>
                <InputNumber
                  min={MIN_DAILY_BUDGET_CNY}
                  max={MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY}
                  style={{ width: '100%' }}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="account_id" label="关联投放账户（可选）">
                <Select
                  allowClear
                  placeholder="未绑账户可先留空建草案"
                  options={accounts.map((a) => ({
                    value: a.id,
                    label: `[${UA_PLATFORM_META[a.platform].shortLabel}] ${a.account_name}`,
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="creative_ids" label="绑定素材创意 ID">
                <Select
                  mode="tags"
                  placeholder="从素材晋升池多选或输入 creative_id"
                  options={promotableCreatives.map((c) => ({
                    value: c.creative_id,
                    label: `${c.display_name} · ${c.creative_id}`,
                  }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="campaign_name" label="计划名称（可由 AI 自动命名）">
                <Input placeholder="点下方「AI 测算草案」自动生成" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="target_cpi_cny" label="目标 CPI (¥)">
                <InputNumber min={0.1} max={2} step={0.05} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="target_d1_roas" label="目标 D1 ROAS">
                <InputNumber min={0.05} max={5} step={0.05} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
        </Form>

        {aiPreview && (
          <>
            <Divider style={{ margin: '10px 0' }} />
            <Alert
              type={aiPreview.gate_blocked ? 'error' : aiPreview.safety_warnings.length > 0 ? 'warning' : 'success'}
              showIcon
              message={aiPreview.rationale}
              description={
                <Space direction="vertical" size={4} style={{ marginTop: 4 }}>
                  {aiPreview.safety_warnings.map((w, idx) => (
                    <div key={idx}>⚠️ {w}</div>
                  ))}
                  <div>🛑 止损规则：{aiPreview.stop_loss_rule}</div>
                  <div>📈 放量规则：{aiPreview.scale_rule}</div>
                </Space>
              }
            />
          </>
        )}
      </Modal>

      <Modal
        title="📥 一键导入腾讯广告 / 巨量引擎 CSV 报表"
        open={csvModalOpen}
        width={660}
        onCancel={onCloseCsvModal}
        onOk={onImportCsv}
        confirmLoading={submitting}
        okText="解析并入库（同步成本总账 + 归因回填）"
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="支持直接粘贴腾讯广告或巨量引擎导出的中英文 CSV 表头，导入后自动关联 GameOS 真实归因次留与 D1/D7 变现。"
        />
        <Form
          form={csvForm}
          layout="vertical"
          size="small"
          initialValues={{ platform: 'tencent_ads', game_key: selectedGameKey || 'songjiang', sync_cost_ledger: true }}
        >
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="来源平台" rules={[{ required: true }]}>
                <Select options={UA_PLATFORM_ORDER.map((k) => ({ value: k, label: UA_PLATFORM_META[k].label }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="game_key" label="归属游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))}
                />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="csv_text" label="粘贴 CSV 原文（含表头）" rules={[{ required: true, message: '请粘贴至少 2 行 CSV 数据' }]}>
            <TextArea
              rows={8}
              placeholder={`日期,广告计划名称,创意ID,总消耗,广告金消耗,曝光量,点击量,小游戏注册,首日变现金额,7日变现金额\n2026-12-16,营救宋江_腾讯广告_测款池30%_20261216,songjiang_v10_tenpai_gamble_03,200,200,18500,560,210,85.5,192.0`}
            />
          </Form.Item>
          <Form.Item name="sync_cost_ledger" label="同时同步消耗至 GameOS 全司成本总账（保持 Blended ROAS 一致）" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={`📈 安全调预算 · ${scaleModalCamp?.campaign_name || ''}`}
        open={Boolean(scaleModalCamp)}
        onCancel={onCloseScaleModal}
        onOk={onConfirmScale}
        okText="下一步：进入资金二次审批确认"
      >
        {scaleModalCamp && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message={`财务防崩盘护栏：当前日预算 ¥${scaleModalCamp.daily_budget_cny}，单次最高仅允许上调 +30%（即 ≤ ¥${Math.round(scaleModalCamp.daily_budget_cny * 1.3)}）且距上次加预算需满 24h，系统单计划硬顶 ¥${MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY}，并受单账户累计日预算总硬顶约束。`}
            />
            <div>
              <Text>新日预算（¥ / 天）：</Text>
              <InputNumber
                min={MIN_DAILY_BUDGET_CNY}
                max={MAX_SINGLE_CAMPAIGN_DAILY_BUDGET_CNY}
                value={scaleNextBudget}
                onChange={(v) => onChangeScaleBudget(Number(v || MIN_DAILY_BUDGET_CNY))}
                style={{ width: 180, marginLeft: 8 }}
              />
            </div>
          </Space>
        )}
      </Modal>

      <Modal
        title={`🎯 调整远端实盘出价 · ${bidModalCamp?.campaign_name || ''}`}
        open={Boolean(bidModalCamp)}
        onCancel={onCloseBidModal}
        onOk={onConfirmBid}
        okText="下一步：进入资金二次审批确认"
      >
        {bidModalCamp && (() => {
          const gName = ALL_GAMES.find((g) => g.gameKey === bidModalCamp.game_key)?.displayName || bidModalCamp.game_key;
          const rd = bidModalCamp.remote_delivery;
          const curMeta = formatUaBidSummary({
            bidAmountFen: rd?.bid_amount_fen ?? null,
            optimizationGoal: rd?.optimization_goal,
            deepConversionGoal: rd?.deep_conversion_goal,
            expectedRoi: rd?.expected_roi,
            deepBidAmountFen: rd?.deep_bid_amount_fen,
            fallbackBidStrategy: bidModalCamp.bid_strategy,
          });
          const curCny = curMeta.bid_cny ?? 0.15;
          const clampCny = (v: number) => Math.max(0.01, Math.min(2.0, Math.round(v * 100) / 100));
          return (
            <Space direction="vertical" size={12} style={{ width: '100%' }}>
              <Descriptions size="small" bordered column={1}>
                <Descriptions.Item label="对应游戏 / 渠道">
                  <Space size={6}>
                    <Tag color="geekblue" style={{ margin: 0 }}>{gName}</Tag>
                    <span>{UA_PLATFORM_META[bidModalCamp.platform]?.shortLabel}</span>
                    {bidModalCamp.remote_campaign_id && (
                      <Text type="secondary" style={{ fontSize: 12 }}>#{bidModalCamp.remote_campaign_id}</Text>
                    )}
                  </Space>
                </Descriptions.Item>
                <Descriptions.Item label="当前实盘出价">
                  <Text strong style={{ color: '#0284c7' }}>
                    {curMeta.summary || '暂未同步'}
                  </Text>
                </Descriptions.Item>
                <Descriptions.Item label="当前日预算">
                  ¥{(rd?.daily_budget_cny ?? bidModalCamp.daily_budget_cny).toFixed(0)} / 天（调出价不改变日预算上限）
                </Descriptions.Item>
              </Descriptions>
              <Alert
                type="info"
                showIcon
                message="纯 IAA 小步慢跑护栏：推荐单人出价控制在 ¥0.10 ~ ¥0.35（最高限 ¥2.00），确认后实时写入远端计划并记录审计日志。"
              />
              <Space wrap align="center">
                <Text>新出价（¥ / {curMeta.unit_label}）：</Text>
                <InputNumber
                  min={0.01}
                  max={2.0}
                  step={0.01}
                  precision={2}
                  value={bidNextCny}
                  onChange={(v) => onChangeBidNextCny(clampCny(Number(v || 0.01)))}
                  style={{ width: 130 }}
                />
                {[-0.02, -0.01, 0.01, 0.02, 0.05].map((delta) => (
                  <Button
                    key={delta}
                    size="small"
                    onClick={() => onChangeBidNextCny(clampCny(curCny + delta))}
                  >
                    {delta > 0 ? `+¥${delta.toFixed(2)}` : `-¥${Math.abs(delta).toFixed(2)}`}
                  </Button>
                ))}
              </Space>
            </Space>
          );
        })()}
      </Modal>

      <Modal
        title={
          <Space>
            <SafetyCertificateOutlined style={{ color: remoteWriteEnabled ? '#ef4444' : '#a78bfa' }} />
            <span>金融级投放决策人工二次确认</span>
          </Space>
        }
        open={Boolean(pendingConfirmAction)}
        width={620}
        onCancel={onCloseConfirmAction}
        okText="确认审批并执行"
        okButtonProps={{
          danger:
            pendingConfirmAction?.kind === 'campaign_transition'
              ? pendingConfirmAction.action === 'kill' || remoteWriteEnabled
              : remoteWriteEnabled,
          disabled: confirmDisabled,
          loading: submitting,
        }}
        onOk={onExecuteConfirmedAction}
      >
        <Space direction="vertical" size={12} style={{ width: '100%' }}>
          <Alert
            type={
              pendingConfirmAction?.kind === 'push_remote_tencent' || pendingConfirmAction?.kind === 'push_remote_ocean'
                ? pendingConfirmAction.launchActive
                  ? 'error'
                  : 'info'
                : remoteWriteEnabled
                  ? 'error'
                  : 'info'
            }
            showIcon
            message={
              pendingConfirmAction?.kind === 'push_remote_ocean'
                ? pendingConfirmAction.launchActive
                  ? '🚨 将真实调用巨量引擎 v3.0 API 上传视频、建项目与广告并【立即开启投放】，开启后将按日预算产生实际消耗！'
                  : '🛡️ 将真实调用巨量引擎 v3.0 API 上传视频并创建【暂停态（DISABLE）】项目与广告，当前 ¥0 消耗，随时可在 GameOS 核对后一键启动。'
                : pendingConfirmAction?.kind === 'push_remote_tencent'
                  ? pendingConfirmAction.launchActive
                    ? '🚨 将真实调用腾讯广告 API 创建广告组+动态创意并【立即开启投放】，开启后将按日预算产生实际消耗！'
                    : '🛡️ 将真实调用腾讯广告 API 上传视频并创建【暂停态（PAUSED）】广告组与动态创意，当前不会产生任何扣费，随时可在 GameOS 核对后一键启动。'
                  : remoteWriteEnabled
                    ? '🚨 当前已开启【实盘远端写模式】：确认后将真实调用腾讯广告 / 巨量引擎 API 变更线上状态或预算，如远端下发失败将 Fail-Closed 阻断本地变更。'
                    : '🛡️ 当前处于【安全观察台账模式】：服务端远端写总闸（UA_ENABLE_REMOTE_API_WRITE）未开启，本次确认仅记录审批并更新 GameOS 台账，不会触发广告平台扣费。'
            }
          />
          {renderConfirmSummary()}
          <Checkbox checked={confirmChecked} onChange={(e) => onChangeConfirmChecked(e.target.checked)}>
            <Text strong>我已核对以上资金来源、账户余额、日预算影响与远端模式，确认由本人审批执行</Text>
          </Checkbox>
          {confirmNeedsPin && (
            <div>
              <Text type="danger" style={{ fontSize: 12 }}>
                服务端已启用审批二次口令（UA_APPROVAL_PIN），请输入口令完成核验：
              </Text>
              <Input.Password
                style={{ marginTop: 6 }}
                placeholder="请输入审批二次口令"
                value={approvalPin}
                onChange={(e) => onChangeApprovalPin(e.target.value)}
              />
            </div>
          )}
        </Space>
      </Modal>
    </>
  );
}
