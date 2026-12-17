import {
  CopyOutlined,
  LinkOutlined,
  QrcodeOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Col,
  Collapse,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Switch,
  message,
  type FormInstance,
} from 'antd';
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
  type UaOperatorSessionRecord,
} from '../../../shared/ua-ad-center';

export interface VaultOperatorAuthLinkResult {
  operator: UaOperatorSessionRecord;
  authorize_url: string;
  share_message: string;
}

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
  // Tencent 15-day operator modal
  operatorModalOpen: boolean;
  operatorForm: FormInstance;
  operatorSubmitting: boolean;
  operatorAuthResult: VaultOperatorAuthLinkResult | null;
  operatorManualText: string;
  tencentAccounts: UaAccountRecord[];
  onChangeOperatorManualText: (v: string) => void;
  onCloseOperator: () => void;
  onGenerateOperatorAuthUrl: () => Promise<void>;
  onManualBindOperator: () => Promise<void>;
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
  operatorModalOpen,
  operatorForm,
  operatorSubmitting,
  operatorAuthResult,
  operatorManualText,
  tencentAccounts,
  onChangeOperatorManualText,
  onCloseOperator,
  onGenerateOperatorAuthUrl,
  onManualBindOperator,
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

      {/* 腾讯广告投手信息登记 & 15 天实名扫码托管弹窗 */}
      <Modal
        title={
          <Space>
            <QrcodeOutlined style={{ color: '#38bdf8' }} />
            <span>腾讯广告投手信息登记 & 15 天实名扫码托管</span>
          </Space>
        }
        open={operatorModalOpen}
        width={640}
        onCancel={onCloseOperator}
        footer={[
          <Button key="close" onClick={onCloseOperator}>
            关闭
          </Button>,
          <Button
            key="gen"
            type="primary"
            icon={<QrcodeOutlined />}
            loading={operatorSubmitting}
            onClick={() => void onGenerateOperatorAuthUrl()}
          >
            保存投手信息并生成官方扫码链接
          </Button>,
        ]}
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          message="一次微信扫码有效期 15 天 · 令牌全程 AES-256-GCM 加密托管"
          description="请使用已在腾讯广告后台完成实名并绑定对应投放户（如 80675251）的投手微信号点开下方官方链接完成扫码，回跳后 GameOS 自动加密入库，后续在 AI 投放中心一键建组、挂创意与 AI 自动优化全程复用。"
        />
        <Form form={operatorForm} layout="vertical" size="small">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                name="operator_name"
                label="投手姓名 / 花名"
                rules={[{ required: true, message: '请输入投手姓名或花名' }]}
              >
                <Input placeholder="例如：小李 / 投放主手" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="operator_role" label="岗位角色">
                <Select
                  options={[
                    { value: 'media_buyer', label: '投放投手' },
                    { value: 'owner', label: '发行负责人' },
                    { value: 'ops', label: '买量运营' },
                  ]}
                />
              </Form.Item>
            </Col>
          </Row>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="operator_wechat" label="投手微信号 / 微信名（便于续期联系）">
                <Input placeholder="微信号或备注名" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="operator_phone" label="手机号（可选）">
                <Input placeholder="便于 15 天到期提醒" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="bound_advertiser_ids" label="该投手管辖的腾讯广告户（不选则默认通配全量腾讯户）">
            <Select
              mode="multiple"
              allowClear
              placeholder="选择该投手有操作权限的腾讯广告户"
              options={tencentAccounts
                .filter((a) => a.advertiser_id)
                .map((a) => ({
                  value: a.advertiser_id,
                  label: `${a.account_name} (${a.advertiser_id})`,
                }))}
            />
          </Form.Item>
          <Form.Item name="notes" label="备注（可选）">
            <Input placeholder="例如：负责灵宠消消塔 + 花花妙屋腾讯投放" />
          </Form.Item>
        </Form>

        {operatorAuthResult?.operator && (
          <Alert
            type="success"
            showIcon
            style={{ marginTop: 12 }}
            message={`✅ 扫码链接已生成（投手：${operatorAuthResult.operator.operator_name || '已登记'} · 2 小时内有效）`}
            description={
              <Space direction="vertical" size={8} style={{ width: '100%', marginTop: 6 }}>
                <Input.TextArea
                  readOnly
                  rows={3}
                  value={operatorAuthResult.share_message || operatorAuthResult.authorize_url}
                  style={{ fontSize: 12 }}
                />
                <Space wrap>
                  <Button
                    size="small"
                    type="primary"
                    icon={<CopyOutlined />}
                    onClick={() => {
                      const text = operatorAuthResult.share_message || operatorAuthResult.authorize_url;
                      if (navigator.clipboard?.writeText) {
                        void navigator.clipboard
                          .writeText(text)
                          .then(() => message.success('已复制发给投手的授权消息，直接粘贴到微信发给投手扫码即可！'))
                          .catch(() => message.info('自动复制受限，请直接选中上方文本框复制发送'));
                      } else {
                        message.info('当前环境不支持一键剪贴板，请直接选中上方文本框复制发送');
                      }
                    }}
                  >
                    一键复制发给投手微信
                  </Button>
                  <Button
                    size="small"
                    icon={<LinkOutlined />}
                    onClick={() => window.open(operatorAuthResult.authorize_url, '_blank', 'noopener')}
                  >
                    本机直接打开扫码页
                  </Button>
                </Space>
              </Space>
            }
          />
        )}

        <Collapse
          size="small"
          ghost
          style={{ marginTop: 10 }}
          items={[
            {
              key: 'manual',
              label: '备用通道：已有回调链接或 user_token？点此直接粘贴绑定',
              children: (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  <Input.TextArea
                    rows={2}
                    placeholder="粘贴包含 user_token=... 的完整回调 URL，或直接粘贴 128 位 user_token"
                    value={operatorManualText}
                    onChange={(e) => onChangeOperatorManualText(e.target.value)}
                  />
                  <Button size="small" loading={operatorSubmitting} onClick={() => void onManualBindOperator()}>
                    加密绑定至 GameOS
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      </Modal>
    </>
  );
}
