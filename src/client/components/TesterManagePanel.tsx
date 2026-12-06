import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloudSyncOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Space,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useState } from 'react';

import {
  type GameTesterQuotaRow,
  type GameTesterRecord,
  type OpenPlatformStatusSummary,
  type TesterActionResponse,
  type TesterRole,
  type TesterScopeMode,
  type TestersOverviewResponse,
} from '../../shared/game-release';
import { ALL_GAMES } from '../../shared/games';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const ROLE_META: Record<TesterRole, { label: string; color: string }> = {
  qa: { label: '内部测试', color: 'blue' },
  dev: { label: '研发策划', color: 'purple' },
  partner: { label: '外部合作', color: 'gold' },
};

const WECHAT_GAMES = ALL_GAMES.filter((g) => Boolean(g.wechatAppId));

interface AddTesterFormValues {
  wechat_id: string;
  label?: string;
  role: TesterRole;
  scope_mode: TesterScopeMode;
  game_keys?: string[];
}

export function TesterManagePanel() {
  const [loading, setLoading] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [testers, setTesters] = useState<GameTesterRecord[]>([]);
  const [quotas, setQuotas] = useState<GameTesterQuotaRow[]>([]);
  const [openPlat, setOpenPlat] = useState<OpenPlatformStatusSummary | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm<AddTesterFormValues>();
  const scopeMode = Form.useWatch('scope_mode', form) || 'all';

  const load = useCallback(async (refreshWechat = false) => {
    setLoading(true);
    try {
      const qs = refreshWechat ? '?refresh=1' : '';
      const res = await fetchJson<TestersOverviewResponse>(`/api/manage/testers${qs}`);
      setTesters(res.testers || []);
      setQuotas(res.game_quotas || []);
      setOpenPlat(res.open_platform || null);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载体验成员失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const handleOpenAdd = () => {
    form.setFieldsValue({
      wechat_id: '',
      label: '',
      role: 'qa',
      scope_mode: 'all',
      game_keys: WECHAT_GAMES.map((g) => g.gameKey),
    });
    setAddOpen(true);
  };

  const handleSave = async () => {
    const values = await form.validateFields();
    setSaving(true);
    try {
      const res = await fetchJson<TesterActionResponse>('/api/manage/testers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      if (!res.ok) throw new Error(res.error || '保存失败');
      message.success(res.message || '已保存');
      setAddOpen(false);
      await load(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSyncOne = async (id: number) => {
    setBusyId(id);
    try {
      const res = await fetchJson<TesterActionResponse>(`/api/manage/testers/${id}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!res.ok) throw new Error(res.error || '同步失败');
      message.success(res.message || '同步完成');
      await load(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '同步失败');
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await fetchJson<{ ok: boolean; message?: string; error?: string }>(
        '/api/manage/testers/sync-all',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
      );
      if (!res.ok) throw new Error(res.error || '全游同步失败');
      message.success(res.message || '全游同步完成');
      await load(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '全游同步失败');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleDelete = async (id: number) => {
    setBusyId(id);
    try {
      const res = await fetchJson<TesterActionResponse>(`/api/manage/testers/${id}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(res.error || '移出失败');
      message.success(res.message || '已移出');
      await load(false);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '移出失败');
    } finally {
      setBusyId(null);
    }
  };

  const authCount = openPlat?.authorized_count ?? 0;
  const totalGames = quotas.length || WECHAT_GAMES.length;

  const columns: ColumnsType<GameTesterRecord> = [
    {
      title: '成员 / 备注',
      key: 'member',
      width: 240,
      render: (_, r) => {
        const rm = ROLE_META[r.role] || ROLE_META.qa;
        return (
          <Space direction="vertical" size={2}>
            <Space size={6}>
              <Text strong>{r.label || r.wechat_id}</Text>
              <Tag color={rm.color} style={{ margin: 0 }}>
                {rm.label}
              </Tag>
            </Space>
            <Text code copyable style={{ fontSize: 12 }}>
              {r.wechat_id}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '覆盖范围',
      key: 'scope',
      width: 150,
      render: (_, r) =>
        r.scope_mode === 'all' ? (
          <Tag color="geekblue">全部 {r.target_count} 款游戏</Tag>
        ) : (
          <Tag>自选 {r.target_count} 款游戏</Tag>
        ),
    },
    {
      title: '微信同步状态',
      key: 'status',
      width: 260,
      render: (_, r) => (
        <Space wrap size={6}>
          {r.synced_count > 0 && (
            <Tag icon={<CheckCircleOutlined />} color="success">
              已生效 {r.synced_count}/{r.target_count}
            </Tag>
          )}
          {r.pending_count > 0 && (
            <Tag icon={<ClockCircleOutlined />} color="warning">
              待授权同步 {r.pending_count}
            </Tag>
          )}
          {r.failed_count > 0 && (
            <Tag icon={<ExclamationCircleOutlined />} color="error">
              失败 {r.failed_count}
            </Tag>
          )}
        </Space>
      ),
    },
    {
      title: '更新时间',
      dataIndex: 'updated_at',
      width: 140,
      render: (ts: number) => (ts ? dayjs(ts).format('MM-DD HH:mm') : '—'),
    },
    {
      title: '操作',
      key: 'actions',
      width: 190,
      render: (_, r) => (
        <Space size={8}>
          <Button
            size="small"
            icon={<CloudSyncOutlined />}
            loading={busyId === r.id}
            onClick={() => void handleSyncOne(r.id)}
          >
            同步微信
          </Button>
          <Popconfirm
            title={`确认将「${r.label || r.wechat_id}」从全游体验名单移出？`}
            description="已授权的小游戏会自动调用微信 /wxa/unbind_tester 解除体验资格。"
            okText="确认移出"
            okButtonProps={{ danger: true }}
            onConfirm={() => void handleDelete(r.id)}
          >
            <Button size="small" danger icon={<DeleteOutlined />} loading={busyId === r.id}>
              全游移出
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type={authCount > 0 ? 'success' : 'info'}
        showIcon
        message={
          authCount > 0
            ? `已直连 ${authCount}/${totalGames} 款小游戏，添加体验成员即自动写入微信`
            : `第三方平台审核中（当前直连 0/${totalGames} 款）· 已支持先预录工作室体验名单`
        }
        description={
          authCount > 0
            ? '一次填写微信号，系统自动并发调用各小游戏 /wxa/bind_tester；移出时自动全游解绑。'
            : '你现在就可以先把同事/合作方的微信号统一录进名单。等微信开放平台审核通过、完成授权的那一刻，系统会自动把名单里的所有人一键同步进全部 14 款小游戏，免去逐个后台重复添加。'
        }
      />

      <Card
        size="small"
        title={
          <Space size={8}>
            <TeamOutlined />
            <span>工作室体验成员矩阵（{testers.length} 人）</span>
          </Space>
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void load(true)}>
              刷新人数
            </Button>
            <Button icon={<CloudSyncOutlined />} loading={syncingAll} onClick={() => void handleSyncAll()}>
              一键全游同步
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={handleOpenAdd}>
              新增体验成员
            </Button>
          </Space>
        }
      >
        <Space direction="vertical" size={14} style={{ width: '100%' }}>
          {quotas.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {quotas.map((q) => (
                <Tag
                  key={q.game_key}
                  color={q.third_party_authorized ? 'green' : 'default'}
                  style={{ margin: 0, fontSize: 12 }}
                >
                  {q.display_name}：{q.experiencer_count != null ? `${q.experiencer_count}人` : '—'}
                </Tag>
              ))}
            </div>
          )}

          <Table<GameTesterRecord>
            rowKey="id"
            size="small"
            loading={loading}
            columns={columns}
            dataSource={testers}
            pagination={false}
            expandable={{
              expandedRowRender: (record) => (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '4px 0' }}>
                  {record.bindings.map((b) => {
                    const color =
                      b.status === 'synced' ? 'success' : b.status === 'failed' ? 'error' : 'warning';
                    const text =
                      b.status === 'synced' ? '已生效' : b.status === 'failed' ? '失败' : '待授权';
                    return (
                      <Tooltip key={b.game_key} title={b.wx_errmsg || text}>
                        <Tag color={color} style={{ margin: 0 }}>
                          {b.display_name} · {text}
                        </Tag>
                      </Tooltip>
                    );
                  })}
                </div>
              ),
            }}
            locale={{
              emptyText: '暂无工作室体验成员。点击右上角「新增体验成员」，填一次微信号即可覆盖全部 14 款小游戏。',
            }}
          />
        </Space>
      </Card>

      <Modal
        title="新增工作室体验成员（一键覆盖全部小游戏）"
        open={addOpen}
        confirmLoading={saving}
        onOk={() => void handleSave()}
        onCancel={() => setAddOpen(false)}
        okText="保存并同步微信"
        width={560}
      >
        <Form<AddTesterFormValues> form={form} layout="vertical">
          <Form.Item
            label="微信号（wechatid，非昵称 / 非手机号）"
            name="wechat_id"
            rules={[{ required: true, message: '请填写对方微信号' }]}
            extra="对方需在微信「我 → 设置 → 朋友权限 → 添加我的方式」开启微信号搜索，微信 /wxa/bind_tester 才能绑定成功。"
          >
            <Input placeholder="例如：wxid_xxx 或自定义微信号" />
          </Form.Item>
          <Form.Item label="备注姓名" name="label">
            <Input placeholder="例如：测试小王 / 策划小李 / 商务合作方" />
          </Form.Item>
          <Form.Item label="成员角色" name="role">
            <Radio.Group>
              <Radio.Button value="qa">内部测试</Radio.Button>
              <Radio.Button value="dev">研发策划</Radio.Button>
              <Radio.Button value="partner">外部合作</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item label="生效游戏范围" name="scope_mode">
            <Radio.Group>
              <Radio.Button value="all">全部 {WECHAT_GAMES.length} 款小游戏（推荐）</Radio.Button>
              <Radio.Button value="selected">自选指定游戏</Radio.Button>
            </Radio.Group>
          </Form.Item>
          {scopeMode === 'selected' && (
            <Form.Item
              label="勾选需要开通体验服的游戏"
              name="game_keys"
              rules={[{ required: true, message: '请至少选择 1 款游戏' }]}
            >
              <Checkbox.Group
                options={WECHAT_GAMES.map((g) => ({
                  label: g.displayName,
                  value: g.gameKey,
                }))}
              />
            </Form.Item>
          )}
        </Form>
      </Modal>
    </Space>
  );
}
