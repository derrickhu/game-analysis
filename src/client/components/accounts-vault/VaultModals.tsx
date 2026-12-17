import { Col, Form, Input, InputNumber, Modal, Row, Select, Switch, type FormInstance } from 'antd';
import {
  VAULT_CATEGORY_META,
  type StudioCompanyEntityRecord,
  type VaultCredentialRecord,
} from '../../../shared/accounts-vault';
import {
  MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY,
  MIN_DAILY_BUDGET_CNY,
  UA_PLATFORM_META,
  type UaAccountRecord,
} from '../../../shared/ua-ad-center';

interface Props {
  adModalOpen: boolean;
  editingAd: UaAccountRecord | null;
  adForm: FormInstance;
  onCloseAd: () => void;
  onSubmitAd: () => Promise<void>;
  credModalOpen: boolean;
  editingCred: VaultCredentialRecord | null;
  credForm: FormInstance;
  onCloseCred: () => void;
  onSubmitCred: () => Promise<void>;
  companyModalOpen: boolean;
  editingCompany: StudioCompanyEntityRecord | null;
  companyForm: FormInstance;
  onCloseCompany: () => void;
  onSubmitCompany: () => Promise<void>;
}

export function VaultModals({
  adModalOpen,
  editingAd,
  adForm,
  onCloseAd,
  onSubmitAd,
  credModalOpen,
  editingCred,
  credForm,
  onCloseCred,
  onSubmitCred,
  companyModalOpen,
  editingCompany,
  companyForm,
  onCloseCompany,
  onSubmitCompany,
}: Props) {
  return (
    <>
      {/* 广告投放账户弹窗 */}
      <Modal
        open={adModalOpen}
        title={editingAd ? `编辑投放账户 · ${editingAd.account_name}` : '新增广告投放账户（AES-256-GCM 加密）'}
        onCancel={onCloseAd}
        onOk={() => void onSubmitAd()}
        width={620}
        destroyOnClose
      >
        <Form form={adForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="platform" label="投放平台" rules={[{ required: true }]}>
                <Select
                  disabled={Boolean(editingAd)}
                  options={Object.entries(UA_PLATFORM_META).map(([k, v]) => ({ value: k, label: v.label }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="auth_mode" label="对接方式">
                <Select
                  options={[
                    { value: 'api_oauth', label: '官方 OpenAPI / OAuth2（推荐）' },
                    { value: 'runner_bridge', label: '本机受托执行器' },
                    { value: 'csv_import', label: 'CSV 报表导入' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="account_name" label="账户名称" rules={[{ required: true }]}>
                <Input placeholder="如：巨量引擎 · 深圳幸运呱" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="advertiser_id" label="真实广告主 Advertiser ID" rules={[{ required: true }]}>
                <Input placeholder="如：1875957370022019" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="daily_budget_cap_cny" label={`账户日预算总硬顶（¥${MIN_DAILY_BUDGET_CNY}~¥${MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY}）`}>
                <InputNumber
                  min={MIN_DAILY_BUDGET_CNY}
                  max={MAX_ACCOUNT_DAILY_BUDGET_CAP_CNY}
                  style={{ width: '100%' }}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="organization_id" label="工作台组织 ID（可选）">
                <Input placeholder="如巨量组织 1862187003503883" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="app_id" label="App ID / Client ID（留空保持原值）">
                <Input placeholder="如 1884735816124472" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="app_secret" label="App Secret（留空保持原加密值）">
                <Input.Password placeholder="输入后将 AES-256-GCM 加密覆盖" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="access_token" label="Access Token（留空保持原值）">
                <Input.Password placeholder="推荐直接走 OAuth 授权自动写入" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="refresh_token" label="Refresh Token（留空保持原值）">
                <Input.Password placeholder="用于到期自动续期" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="auto_emergency_pause" label="触发 48h 止损红线自动生成紧急停投提醒" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="notes" label="备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 加密密钥托管库弹窗 */}
      <Modal
        open={credModalOpen}
        title={editingCred ? `编辑 / 轮换加密密钥 · ${editingCred.display_name}` : '🔐 登记新加密密钥（AES-256-GCM）'}
        onCancel={onCloseCred}
        onOk={() => void onSubmitCred()}
        width={600}
        destroyOnClose
      >
        <Form form={credForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="category" label="密钥分类" rules={[{ required: true }]}>
                <Select
                  options={Object.entries(VAULT_CATEGORY_META).map(([k, v]) => ({ value: k, label: v.label }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="provider_key" label="平台标识 Key" rules={[{ required: true }]}>
                <Input placeholder="如 vidu_api / kuaishou_ads / douyin_open" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item name="display_name" label="展示名称" rules={[{ required: true }]}>
                <Input placeholder="如：生数 Vidu 视频生成 API Key" />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="owner_entity" label="归属公司主体">
                <Input placeholder="深圳幸运呱科技有限公司" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="public_identifier" label="公开标识（AppID / 账号 ID）">
                <Input placeholder="非敏感 ID，如 AppID" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="callback_url" label="回调地址（可选）">
                <Input placeholder="https://www.luckygua.cn/game-analysis/..." />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="secret_primary" label="主 Secret / API Key（留空不改原值）">
                <Input.Password placeholder="输入后 AES-256-GCM 加密存储" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="secret_token" label="Token / 附加密钥（可选）">
                <Input.Password placeholder="留空不改原值" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="scopes_summary" label="授权权限范围">
            <Input placeholder="如：视频生成 / 广告读写 / 小游戏提审" />
          </Form.Item>
          <Form.Item name="notes" label="安全备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 公司主体档案弹窗 */}
      <Modal
        open={companyModalOpen}
        title={editingCompany ? `编辑公司主体 · ${editingCompany.company_name}` : '🏢 登记新公司主体档案'}
        onCancel={onCloseCompany}
        onOk={() => void onSubmitCompany()}
        width={660}
        destroyOnClose
      >
        <Form form={companyForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="company_name" label="企业主体全称" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="unified_social_credit_code" label="统一社会信用代码" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="legal_rep_name" label="法定代表人">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="legal_rep_id_number" label="法人身份证号（留空保持原脱敏值）">
                <Input.Password placeholder="加密落盘并脱敏展示" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="established_date" label="成立日期">
                <Input placeholder="2026-03-09" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="registered_address" label="营业执照注册地址">
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={10}>
              <Form.Item name="bank_name" label="对公基本户开户行">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="bank_branch_code" label="联行号">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="bank_account_number" label="对公账号（留空保持原值）">
                <Input.Password placeholder="加密落盘并脱敏展示" />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={8}>
              <Form.Item name="contact_name" label="业务对接人">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_phone" label="对接手机号">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item name="contact_email" label="对接邮箱">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={6}>
              <Form.Item name="ocean_org_id" label="巨量组织 ID">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="ocean_xingtu_id" label="巨量星图 ID">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="douyin_open_account" label="抖音开放账号">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item name="wechat_open_appid" label="微信开放 AppID">
                <Input />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="is_primary" label="设为主运营主体" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="notes" label="主体备注">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
