import { Alert, Button, Col, Divider, Form, Input, InputNumber, Modal, Row, Select, Space, Switch, Typography } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import type { FormInstance } from 'antd/es/form';
import { ALL_GAMES } from '../../../shared/games';
import {
  UA_PLATFORM_META,
  UA_PLATFORM_ORDER,
  type AiCampaignDraftSpec,
  type UaAccountRecord,
  type UaCampaignRecord,
  type UaPromotableCreativeItem,
} from '../../../shared/ua-ad-center';

const { Text } = Typography;
const { TextArea } = Input;

interface Props {
  selectedGameKey: string;
  submitting: boolean;
  accounts: UaAccountRecord[];
  promotableCreatives: UaPromotableCreativeItem[];
  // Draft modal
  draftModalOpen: boolean;
  aiPreview: AiCampaignDraftSpec | null;
  aiPreviewLoading: boolean;
  draftForm: FormInstance;
  onCloseDraftModal: () => void;
  onPreviewAiDraft: () => void;
  onSaveCampaignDraft: () => void;
  // Account modal
  accountModalOpen: boolean;
  editingAccount: UaAccountRecord | null;
  accountForm: FormInstance;
  onCloseAccountModal: () => void;
  onSaveAccount: () => void;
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
  // Postback modal
  postbackModalOpen: boolean;
  postbackForm: FormInstance;
  onClosePostbackModal: () => void;
  onDispatchTestPostback: () => void;
}

export function UaModals({
  selectedGameKey,
  submitting,
  accounts,
  promotableCreatives,
  draftModalOpen,
  aiPreview,
  aiPreviewLoading,
  draftForm,
  onCloseDraftModal,
  onPreviewAiDraft,
  onSaveCampaignDraft,
  accountModalOpen,
  editingAccount,
  accountForm,
  onCloseAccountModal,
  onSaveAccount,
  csvModalOpen,
  csvForm,
  onCloseCsvModal,
  onImportCsv,
  scaleModalCamp,
  scaleNextBudget,
  onChangeScaleBudget,
  onCloseScaleModal,
  onConfirmScale,
  postbackModalOpen,
  postbackForm,
  onClosePostbackModal,
  onDispatchTestPostback,
}: Props) {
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
        <Form form={draftForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="game_key" label="投放游戏" rules={[{ required: true }]}>
                <Select
                  showSearch
                  optionFilterProp="label"
                  options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: `${g.displayName} (${g.gameKey})` }))}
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
                <InputNumber min={50} max={50000} style={{ width: '100%' }} />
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
                <InputNumber min={0.2} max={20} step={0.1} style={{ width: '100%' }} />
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
        title={editingAccount ? `编辑投放账户 · ${editingAccount.account_name}` : '🔑 绑定投放账户（服务端 AES-256-GCM 加密存储）'}
        open={accountModalOpen}
        width={640}
        onCancel={onCloseAccountModal}
        onOk={onSaveAccount}
        confirmLoading={submitting}
        okText="加密保存账户配置"
      >
        <Form form={accountForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="广告平台" rules={[{ required: true }]}>
                <Select options={UA_PLATFORM_ORDER.map((k) => ({ value: k, label: UA_PLATFORM_META[k].label }))} />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="account_name" label="账户备注名" rules={[{ required: true }]}>
                <Input placeholder="例如：腾讯广告-幸运呱主账户" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="advertiser_id" label="广告主 ID (account_id / advertiser_id)">
                <Input placeholder="腾讯广告 account_id 或巨量 advertiser_id" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="auth_mode" label="接入方式">
                <Select
                  options={[
                    { value: 'api_oauth', label: '官方 Marketing API 直连' },
                    { value: 'csv_import', label: 'CSV 报表导入过渡态（Day 1 可用）' },
                    { value: 'runner_bridge', label: '微信 MP 广告金台账联动' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="cash_balance_cny" label="现金余额 (¥)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="incentive_credit_cny" label="微信180天广告金余额 (¥)">
                <InputNumber min={0} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="daily_budget_cap_cny" label="单账户累计日预算硬顶 (¥)" rules={[{ required: true }]}>
                <InputNumber min={50} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item
            name="auto_emergency_pause"
            label="异常超速消耗自动熔断暂停（1h 消耗 > 40% 日预算或回传率 < 80% 先暂停保本金）"
            valuePropName="checked"
          >
            <Switch checkedChildren="自动熔断" unCheckedChildren="仅发告警" />
          </Form.Item>
          <Divider style={{ margin: '8px 0' }}>
            <Text type="secondary" style={{ fontSize: 12 }}>
              官方 API 凭证（AES-256-GCM 密文存储；也可直接用 OAuth 一键授权）
            </Text>
          </Divider>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="client_id" label="腾讯 Client ID / 巨量 App ID">
                <Input placeholder="开放平台应用 ID" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="client_secret" label="Client Secret / App Secret">
                <Input.Password placeholder="留空表示保持原有密钥不变" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="access_token" label="OAuth Access Token">
                <Input.Password placeholder="授权后填入（密文存储）" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="refresh_token" label="OAuth Refresh Token（用于自动续期）">
                <Input.Password placeholder="可选，配置后过期自动刷新" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="user_action_set_id" label="oCPX 数据源 ID / 资产 ID">
                <Input placeholder="腾讯 user_action_set_id 或巨量 asset_id" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="notes" label="备注">
                <Input placeholder="例如：仅用于《灵宠消消塔》《花花妙屋》测款" />
              </Form.Item>
            </Col>
          </Row>
        </Form>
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
        okText="确认调整日预算"
      >
        {scaleModalCamp && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert
              type="warning"
              showIcon
              message={`财务防崩盘护栏：当前日预算 ¥${scaleModalCamp.daily_budget_cny}，单次最高仅允许上调 +30%（即 ≤ ¥${Math.round(scaleModalCamp.daily_budget_cny * 1.3)}）且距上次加预算需满 24h，并受单账户累计日预算总硬顶约束。`}
            />
            <div>
              <Text>新日预算（¥ / 天）：</Text>
              <InputNumber
                min={50}
                max={50000}
                value={scaleNextBudget}
                onChange={(v) => onChangeScaleBudget(Number(v || 50))}
                style={{ width: 180, marginLeft: 8 }}
              />
            </div>
          </Space>
        )}
      </Modal>

      <Modal
        title="📡 发送一次 oCPX 转化回传自检"
        open={postbackModalOpen}
        onCancel={onClosePostbackModal}
        onOk={onDispatchTestPostback}
        confirmLoading={submitting}
        okText="发送回传"
      >
        <Form form={postbackForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="目标广告平台" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'tencent_ads', label: '腾讯广告 (gdt_vid)' },
                    { value: 'ocean_engine', label: '巨量引擎 (click_id)' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="game_key" label="游戏" rules={[{ required: true }]}>
                <Select options={ALL_GAMES.map((g) => ({ value: g.gameKey, label: g.displayName }))} />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="event_type" label="回传价值事件" rules={[{ required: true }]}>
                <Select
                  options={[
                    { value: 'register', label: '注册激活 (REGISTER)' },
                    { value: 'level1_clear', label: '首关通关 (过滤垃圾量)' },
                    { value: 'ad_view_3', label: '核心看广告行为 (≥3次)' },
                    { value: 'ad_revenue', label: '广告变现价值金额 (AD_REVENUE)' },
                  ]}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="event_value_cny" label="价值金额 (¥，变现事件填)">
                <InputNumber min={0} step={0.05} style={{ width: '100%' }} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="force_dry_run" label="Dry-Run 安全验签模式（不打真实远端接口）" valuePropName="checked">
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
