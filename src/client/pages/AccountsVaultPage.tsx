import {
  AuditOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Col,
  Row,
  Segmented,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import type { VaultAuditLogRecord } from '../../shared/accounts-vault';
import { useAccountsVault, type VaultTabKey } from '../components/accounts-vault/useAccountsVault';
import { VaultAdAccountsTab } from '../components/accounts-vault/VaultAdAccountsTab';
import {
  VaultCompaniesTab,
  VaultSocialAccountsTab,
} from '../components/accounts-vault/VaultCompaniesAndSocialTab';
import { VaultCredentialsTab } from '../components/accounts-vault/VaultCredentialsTab';
import { VaultModals } from '../components/accounts-vault/VaultModals';
import { VaultOperatorsTab } from '../components/accounts-vault/VaultOperatorsTab';

const { Text, Title } = Typography;

export function AccountsVaultPage() {
  const v = useAccountsVault();
  const s = v.overview?.summary;
  const tencentAccounts = (v.overview?.ad_accounts || []).filter((a) => a.platform === 'tencent_ads');

  const auditCols: ColumnsType<VaultAuditLogRecord> = [
    {
      title: '时间',
      dataIndex: 'created_at',
      width: 145,
      render: (ts: number) => dayjs(ts).format('YYYY-MM-DD HH:mm:ss'),
    },
    {
      title: '安全域',
      dataIndex: 'domain',
      width: 105,
      render: (d: VaultAuditLogRecord['domain']) => (
        <Tag
          color={
            d === 'ad_account' ? 'blue' : d === 'operator' ? 'cyan' : d === 'company' ? 'gold' : 'purple'
          }
        >
          {d === 'ad_account' ? '投放账户' : d === 'operator' ? '投放投手' : d === 'company' ? '企业主体' : 'API 密钥'}
        </Tag>
      ),
    },
    { title: '对象', dataIndex: 'entity_label', width: 210 },
    {
      title: '动作',
      dataIndex: 'action',
      width: 120,
      render: (a: string) => <Tag>{a}</Tag>,
    },
    { title: '操作人', dataIndex: 'actor', width: 110 },
    { title: '审计摘要', dataIndex: 'summary' },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Card size="small">
        <Row justify="space-between" align="middle" gutter={[12, 12]}>
          <Col>
            <Space size={12} wrap>
              <Title level={4} style={{ margin: 0 }}>
                🔐 统一账号与授权密钥中心
              </Title>
              <Segmented
                value={v.activeTab}
                onChange={(val) => v.setActiveTab(val as VaultTabKey)}
                options={[
                  { label: `🎯 投放账户 (${s?.ad_accounts_total ?? 0})`, value: 'ad_accounts' },
                  {
                    label: `🪪 投放投手 (${s?.operators_valid ?? 0}/${s?.operators_total ?? 0})`,
                    value: 'operators',
                  },
                  {
                    label: `🔐 API 密钥库 (${(s?.vault_db_keys ?? 0) + (s?.env_runtime_keys ?? 0)})`,
                    value: 'credentials',
                  },
                  { label: `🏢 企业主体 (${s?.companies_total ?? 0})`, value: 'companies' },
                  { label: `📱 官号矩阵 (${s?.social_accounts_total ?? 0})`, value: 'social' },
                  { label: `🛡️ 安全审计`, value: 'audit' },
                ]}
              />
            </Space>
          </Col>
          <Col>
            <Button icon={<ReloadOutlined />} loading={v.loading} onClick={() => void v.loadOverview()}>
              刷新
            </Button>
          </Col>
        </Row>
      </Card>

      <Alert
        type="success"
        showIcon
        icon={<SafetyCertificateOutlined />}
        message="严格密钥安全策略已生效（AES-256-GCM 静态加密 · 前端零明文透传 · 全链路不可篡改审计）"
        description="全工作室的广告投放 OAuth 账户、腾讯 15 天实名投放投手、开放平台 AppSecret、小游戏流量主 API、五平台官号会话与营业执照主体均在此统一托管，AI 投放中心与内容中心直接复用，无需多处分散配置。"
      />

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
        <Card size="small" hoverable onClick={() => v.setActiveTab('ad_accounts')}>
          <Statistic
            title="🎯 投放账户连通 / 总数"
            value={s?.ad_accounts_connected ?? 0}
            suffix={`/ ${s?.ad_accounts_total ?? 0}`}
            valueStyle={{ color: '#10b981' }}
          />
          <Text type="secondary" style={{ fontSize: 11 }}>
            总现金 ¥{(s?.ad_total_cash_cny ?? 0).toFixed(2)} · 赠金 ¥{(s?.ad_total_incentive_cny ?? 0).toFixed(2)}
          </Text>
        </Card>
        <Card size="small" hoverable onClick={() => v.setActiveTab('operators')}>
          <Statistic
            title="🪪 实名投手有效 / 总数"
            value={s?.operators_valid ?? 0}
            suffix={`/ ${s?.operators_total ?? 0}`}
            valueStyle={{ color: (s?.operators_valid ?? 0) > 0 ? '#10b981' : '#f59e0b' }}
          />
          <Text type="secondary" style={{ fontSize: 11 }}>
            腾讯 15 天扫码实名令牌 · 供投放中心闭环建组
          </Text>
        </Card>
        <Card size="small" hoverable onClick={() => v.setActiveTab('credentials')}>
          <Statistic
            title="🔐 加密托管 API 密钥"
            value={(s?.vault_db_keys ?? 0) + (s?.env_runtime_keys ?? 0)}
            suffix="组"
          />
          <Text type="secondary" style={{ fontSize: 11 }}>
            云端 Env {s?.env_runtime_keys ?? 0} 组 · DB 加密库 {s?.vault_db_keys ?? 0} 组
          </Text>
        </Card>
        <Card size="small" hoverable onClick={() => v.setActiveTab('social')}>
          <Statistic
            title="📱 官号矩阵在线 / 总数"
            value={s?.social_accounts_alive ?? 0}
            suffix={`/ ${s?.social_accounts_total ?? 0}`}
          />
          <Text type="secondary" style={{ fontSize: 11 }}>
            覆盖微信视频号 / 抖音 / 快手 / 小红书 / B 站
          </Text>
        </Card>
        <Card size="small" hoverable onClick={() => v.setActiveTab('companies')}>
          <Statistic title="🏢 已归档企业主体" value={s?.companies_total ?? 0} suffix="家" />
          <Text type="secondary" style={{ fontSize: 11 }}>
            统一复用营业执照、信用代码与对公信息
          </Text>
        </Card>
      </div>

      {v.activeTab === 'ad_accounts' && (
        <VaultAdAccountsTab
          accounts={v.overview?.ad_accounts || []}
          loading={v.loading}
          busyId={v.busyId}
          onCreate={v.openCreateAdAccount}
          onEdit={v.openEditAdAccount}
          onSync={(acc) => void v.handleSyncAdAccount(acc)}
          onOauth={(p, id) => void v.handleStartOauth(p, id)}
          onDelete={(acc) => void v.handleDeleteAdAccount(acc)}
        />
      )}

      {v.activeTab === 'operators' && (
        <VaultOperatorsTab
          operators={v.overview?.operator_sessions || []}
          tencentAccounts={tencentAccounts}
          loading={v.loading}
          busyId={v.busyId}
          onOpenModal={v.openOperatorModal}
          onDelete={(op) => void v.handleDeleteOperator(op)}
        />
      )}

      {v.activeTab === 'credentials' && (
        <VaultCredentialsTab
          credentials={v.overview?.vault_credentials || []}
          loading={v.loading}
          busyId={v.busyId}
          catFilter={v.catFilter}
          onChangeCatFilter={v.setCatFilter}
          onCreate={v.openCreateCredential}
          onEdit={v.openEditCredential}
          onToggleStatus={(c, st) => void v.handleToggleCredentialStatus(c, st)}
          onDelete={(c) => void v.handleDeleteCredential(c)}
        />
      )}

      {v.activeTab === 'companies' && (
        <VaultCompaniesTab
          companies={v.overview?.companies || []}
          busyId={v.busyId}
          onCreate={v.openCreateCompany}
          onEdit={v.openEditCompany}
          onDelete={(c) => void v.handleDeleteCompany(c)}
        />
      )}

      {v.activeTab === 'social' && (
        <VaultSocialAccountsTab accounts={v.overview?.social_accounts || []} />
      )}

      {v.activeTab === 'audit' && (
        <Card
          size="small"
          title={
            <Space>
              <AuditOutlined />
              <span>账号与密钥安全操作审计日志（最近 50 条）</span>
            </Space>
          }
        >
          <Table
            rowKey="id"
            columns={auditCols}
            dataSource={v.overview?.audit_logs || []}
            size="small"
            pagination={{ pageSize: 15, hideOnSinglePage: true }}
          />
        </Card>
      )}

      <VaultModals
        adModalOpen={v.adModalOpen}
        editingAd={v.editingAd}
        adForm={v.adForm}
        onCloseAd={() => v.setAdModalOpen(false)}
        onSubmitAd={v.submitAdAccount}
        credModalOpen={v.credModalOpen}
        editingCred={v.editingCred}
        credForm={v.credForm}
        onCloseCred={() => v.setCredModalOpen(false)}
        onSubmitCred={v.submitCredential}
        companyModalOpen={v.companyModalOpen}
        editingCompany={v.editingCompany}
        companyForm={v.companyForm}
        onCloseCompany={() => v.setCompanyModalOpen(false)}
        onSubmitCompany={v.submitCompany}
        operatorModalOpen={v.operatorModalOpen}
        operatorForm={v.operatorForm}
        operatorSubmitting={v.operatorSubmitting}
        operatorAuthResult={v.operatorAuthResult}
        operatorManualText={v.operatorManualText}
        tencentAccounts={tencentAccounts}
        onChangeOperatorManualText={v.setOperatorManualText}
        onCloseOperator={() => v.setOperatorModalOpen(false)}
        onGenerateOperatorAuthUrl={v.generateOperatorAuthUrl}
        onManualBindOperator={v.manualBindOperator}
      />
    </Space>
  );
}
