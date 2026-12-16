import { Alert, Button, Card, Col, Empty, Popconfirm, Row, Space, Tag, Tooltip, Typography } from 'antd';
import {
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  UA_PLATFORM_META,
  type UaAccountRecord,
  type UaChannelOnboardingSpec,
  type UaPlatform,
} from '../../../shared/ua-ad-center';
import { fmtCny } from './format';

const { Text } = Typography;

interface Props {
  accounts: UaAccountRecord[];
  onboardingSpecs: UaChannelOnboardingSpec[];
  onCopyChecklist: () => void;
  onAddAccount: (presetPlatform?: UaPlatform) => void;
  onEditAccount: (acc: UaAccountRecord) => void;
  onDeleteAccount: (id: number) => void;
  onSyncAccountLive: (acc: UaAccountRecord) => void;
  onStartOauth: (platform: UaPlatform, accountId?: number) => void;
}

export function UaAccountsTab({
  accounts,
  onboardingSpecs,
  onCopyChecklist,
  onAddAccount,
  onEditAccount,
  onDeleteAccount,
  onSyncAccountLive,
  onStartOauth,
}: Props) {
  return (
    <Space direction="vertical" size={16} style={{ width: '100%' }}>
      <Card
        size="small"
        title="已配置投放账户与单账户累计日预算硬顶（AES-256-GCM 静态加密存储 · 每 6h 自动验活续期）"
        extra={
          <Space>
            <Button size="small" icon={<CopyOutlined />} onClick={onCopyChecklist}>
              复制所需账号清单
            </Button>
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => onAddAccount()}>
              新增/绑定账户
            </Button>
          </Space>
        }
      >
        {accounts.length === 0 ? (
          <Empty description="尚未绑定任何广告投放账户：拿到下表所需账号信息后点「新增/绑定账户」填入即可（未拿 API 前也可先建 CSV 过渡账户）" />
        ) : (
          <Row gutter={[12, 12]}>
            {accounts.map((acc) => {
              const pm = UA_PLATFORM_META[acc.platform];
              const supportsOauth = acc.platform === 'tencent_ads' || acc.platform === 'ocean_engine';
              return (
                <Col xs={24} md={12} key={acc.id}>
                  <Card size="small" style={{ borderColor: 'rgba(148,163,184,0.22)' }}>
                    <Space direction="vertical" size={6} style={{ width: '100%' }}>
                      <Row justify="space-between" align="middle">
                        <Space wrap>
                          <Tag color={pm?.color} style={{ margin: 0 }}>
                            {pm?.shortLabel}
                          </Tag>
                          <Text strong>{acc.account_name}</Text>
                          <Tag
                            color={
                              acc.status === 'connected'
                                ? 'success'
                                : acc.status === 'token_expired'
                                  ? 'error'
                                  : 'warning'
                            }
                            style={{ margin: 0 }}
                          >
                            {acc.status === 'token_expired'
                              ? 'Token 过期'
                              : acc.credentials_configured
                                ? 'API 已接通'
                                : acc.auth_mode === 'csv_import'
                                  ? 'CSV 过渡态'
                                  : '待授权'}
                          </Tag>
                        </Space>
                        <Space size={4}>
                          {supportsOauth && (
                            <Tooltip title="打开官方 OAuth2 授权页一键换取并加密保存 Token">
                              <Button
                                size="small"
                                type="text"
                                icon={<LinkOutlined />}
                                onClick={() => onStartOauth(acc.platform, acc.id)}
                              />
                            </Tooltip>
                          )}
                          <Tooltip title="调用平台接口实时校验 Token（过期自动续期）并同步现金/激励广告金余额">
                            <Button
                              size="small"
                              type="text"
                              icon={<ReloadOutlined />}
                              onClick={() => onSyncAccountLive(acc)}
                            />
                          </Tooltip>
                          <Button size="small" type="text" icon={<EditOutlined />} onClick={() => onEditAccount(acc)} />
                          <Popconfirm title="删除该投放账户？" onConfirm={() => onDeleteAccount(acc.id)}>
                            <Button size="small" type="text" danger icon={<DeleteOutlined />} />
                          </Popconfirm>
                        </Space>
                      </Row>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        广告主 ID：{acc.advertiser_id || '未填'} · 账户日总硬顶：<b>¥{acc.daily_budget_cap_cny}</b> ·
                        超速自动熔断：{acc.auto_emergency_pause ? '✅ 开启' : '仅告警'}
                      </Text>
                      <Text style={{ fontSize: 12 }}>
                        现金余 <b>{fmtCny(acc.cash_balance_cny)}</b> ｜ 微信 180 天激励广告金余{' '}
                        <b style={{ color: '#10b981' }}>{fmtCny(acc.incentive_credit_cny)}</b>
                      </Text>
                    </Space>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </Card>

      <Card
        size="small"
        title="📋 接入全平台所需广告账号与权限清单（发给账号管理员按项准备）"
        extra={
          <Button size="small" icon={<CopyOutlined />} onClick={onCopyChecklist}>
            一键复制纯文本清单
          </Button>
        }
      >
        <Row gutter={[12, 12]}>
          {onboardingSpecs.map((spec) => (
            <Col xs={24} md={12} key={spec.platform}>
              <Card
                size="small"
                title={
                  <Space>
                    <Tag color={spec.priority === 'P0' ? 'error' : spec.priority === 'P1' ? 'gold' : 'default'}>
                      {spec.priority}
                    </Tag>
                    <Text strong style={{ fontSize: 13 }}>
                      {spec.title}
                    </Text>
                  </Space>
                }
                extra={
                  <Space size={4}>
                    {(spec.platform === 'tencent_ads' || spec.platform === 'ocean_engine') && (
                      <Button size="small" type="link" onClick={() => onStartOauth(spec.platform)}>
                        OAuth授权
                      </Button>
                    )}
                    <Button size="small" type="link" onClick={() => onAddAccount(spec.platform)}>
                      立即填入
                    </Button>
                  </Space>
                }
              >
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    官方入口：{spec.portalUrl}
                  </Text>
                  {spec.fields.map((f) => (
                    <div key={f.key} style={{ fontSize: 12 }}>
                      <Text strong>{f.label}</Text>{' '}
                      <Tag color={f.requiredForApi ? 'red' : 'blue'} style={{ fontSize: 10, margin: 0 }}>
                        {f.requiredForApi ? 'API 直连必填' : '推荐/回传用'}
                      </Tag>
                      <div style={{ color: '#94a3b8', fontSize: 11 }}>{f.whereToFind}</div>
                    </div>
                  ))}
                  <Alert type="info" showIcon message={spec.readyWithoutApiNote} style={{ marginTop: 4 }} />
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
      </Card>
    </Space>
  );
}
