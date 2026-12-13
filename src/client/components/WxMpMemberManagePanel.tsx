import {
  CheckCircleOutlined,
  ClockCircleOutlined,
  CrownOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  EyeOutlined,
  FastForwardOutlined,
  LoadingOutlined,
  PlusOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  StopOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Popconfirm,
  Progress,
  Radio,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { ALL_GAMES } from '../../shared/games';
import {
  WX_MP_FULL_AUTHORITY_MASK,
  WX_MP_FUNC_ALL_PAGES_MASK,
  WX_MP_FUNC_BIT_BASE,
  WX_MP_FUNC_BIT_COMMERCIAL,
  WX_MP_FUNC_BIT_FUND,
  WX_MP_FUNC_BIT_ILLEGAL,
  WX_MP_FUNC_BIT_INNER_ADMIN,
  WX_MP_FUNC_FULL_MASK,
  WX_MP_FUNC_PERMISSION_OPTIONS,
  WX_MP_MEMBER_ROLE_OPTIONS,
  WX_MP_ROLE_DATA_ANALYST,
  WX_MP_ROLE_DEVELOPER,
  WX_MP_ROLE_OPERATOR,
  formatAuthorityLabels,
  formatFuncPermissionLabels,
  isActiveMpMemberJobStatus,
  isMemberJobFullySatisfied,
  type WxMpMemberJobRecord,
  type WxMpMemberOverviewResponse,
  type WxMpMemberScopeMode,
  type WxMpProjectMemberRecord,
} from '../../shared/wx-mp-members';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const WECHAT_GAMES = ALL_GAMES.filter((g) => Boolean(g.wechatAppId));

type FuncPermPreset = 'inner_admin' | 'all_pages' | 'custom';

interface GrantFormValues {
  wechat_id: string;
  label?: string;
  authority_bits: number[];
  func_preset: FuncPermPreset;
  func_page_bits?: number[];
  scope_mode: WxMpMemberScopeMode;
  game_keys?: string[];
}

export function WxMpMemberManagePanel() {
  const [loading, setLoading] = useState(false);
  const [overview, setOverview] = useState<WxMpMemberOverviewResponse | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState<number | null>(null);
  const [skippingJobId, setSkippingJobId] = useState<number | null>(null);
  const [scanModalMemberId, setScanModalMemberId] = useState<number | null>(null);
  const [proofJob, setProofJob] = useState<WxMpMemberJobRecord | null>(null);
  const [proofLoading, setProofLoading] = useState(false);
  const [form] = Form.useForm<GrantFormValues>();
  const scopeMode = Form.useWatch('scope_mode', form) || 'all';
  const funcPreset = Form.useWatch('func_preset', form) || 'inner_admin';
  const prevJobStatusRef = useRef<Map<number, string>>(new Map());

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchJson<WxMpMemberOverviewResponse>('/api/manage/mp-members');
      setOverview(res);

      // 监听每个任务从活跃态跃迁到完成/失败，给老板即时轻量提示
      const nextMap = new Map<number, string>();
      for (const m of res.members || []) {
        for (const j of m.jobs || []) {
          if (!j.id) continue;
          nextMap.set(j.id, j.status);
          const prevStatus = prevJobStatusRef.current.get(j.id);
          if (prevStatus && isActiveMpMemberJobStatus(prevStatus) && j.status === 'succeeded') {
            message.success(`✅ ${j.display_name} 已开通「${m.label || m.wechat_id}」全权限！`);
          } else if (prevStatus && isActiveMpMemberJobStatus(prevStatus) && j.status === 'failed') {
            message.error(`${j.display_name} 授权失败：${j.error_message || '请查看原因'}`);
          }
        }
      }
      prevJobStatusRef.current = nextMap;
    } catch (err) {
      if (!silent) {
        message.error(err instanceof Error ? err.message : '加载微信 MP 成员列表失败');
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const hasActiveJobs = (overview?.active_jobs?.length || 0) > 0;

  // 有活跃任务或扫码台开启时，每 2 秒静默轮询刷新二维码与进度
  useEffect(() => {
    if (!hasActiveJobs && scanModalMemberId == null) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, 2000);
    return () => window.clearInterval(timer);
  }, [hasActiveJobs, scanModalMemberId, loadOverview]);

  const aliveSet = useMemo(
    () => new Set(overview?.alive_session_games || []),
    [overview?.alive_session_games],
  );

  const members = overview?.members || [];
  const activeJobs = overview?.active_jobs || [];
  const awaitingJobs = useMemo(
    () => activeJobs.filter((j) => j.status === 'awaiting_scan'),
    [activeJobs],
  );

  const scanModalMember = useMemo(
    () => (scanModalMemberId != null ? members.find((m) => m.id === scanModalMemberId) || null : null),
    [members, scanModalMemberId],
  );

  const scanModalActiveJob = useMemo(() => {
    if (!scanModalMember) return null;
    const memberActive = activeJobs.filter((j) => j.member_id === scanModalMember.id);
    return (
      memberActive.find((j) => j.status === 'awaiting_scan') ||
      memberActive.find((j) => j.status === 'running') ||
      memberActive[0] ||
      null
    );
  }, [scanModalMember, activeJobs]);

  const handleOpenAdd = () => {
    form.setFieldsValue({
      wechat_id: '',
      label: '',
      authority_bits: [WX_MP_ROLE_OPERATOR, WX_MP_ROLE_DEVELOPER, WX_MP_ROLE_DATA_ANALYST],
      func_preset: 'inner_admin',
      func_page_bits: [
        WX_MP_FUNC_BIT_BASE,
        WX_MP_FUNC_BIT_COMMERCIAL,
        WX_MP_FUNC_BIT_ILLEGAL,
        WX_MP_FUNC_BIT_FUND,
      ],
      scope_mode: 'all',
      game_keys: WECHAT_GAMES.map((g) => g.gameKey),
    });
    setAddOpen(true);
  };

  const handleSubmitAdd = async () => {
    const values = await form.validateFields();
    setSubmitting(true);
    try {
      const funcMask =
        values.func_preset === 'inner_admin'
          ? WX_MP_FUNC_FULL_MASK
          : values.func_preset === 'all_pages'
            ? WX_MP_FUNC_ALL_PAGES_MASK
            : values.func_page_bits || [WX_MP_FUNC_BIT_BASE];
      const res = await fetchJson<{
        ok: boolean;
        member_id?: number;
        queued_count?: number;
        message?: string;
        error?: string;
      }>('/api/manage/mp-members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          wechat_id: values.wechat_id,
          label: values.label,
          authority_mask: values.authority_bits,
          func_permission_mask: funcMask,
          scope_mode: values.scope_mode,
          game_keys: values.scope_mode === 'selected' ? values.game_keys : undefined,
        }),
      });
      if (!res.ok) throw new Error(res.error || '发起全游授权失败');
      message.success(res.message || '已入队全游授权任务');
      setAddOpen(false);
      await loadOverview(true);
      if (res.member_id && (res.queued_count || 0) > 0) {
        setScanModalMemberId(res.member_id);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发起授权失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryMember = async (
    memberId: number,
    gameKeys?: string[],
    extra?: { func_permission_mask?: number; force_resync?: boolean },
  ) => {
    setBusyMemberId(memberId);
    try {
      const res = await fetchJson<{ ok: boolean; queued_count?: number; message?: string; error?: string }>(
        `/api/manage/mp-members/${memberId}/retry`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            game_keys: gameKeys,
            func_permission_mask: extra?.func_permission_mask,
            force_resync: extra?.force_resync,
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '重试失败');
      message.success(res.message || '已重新入队');
      await loadOverview(true);
      if ((res.queued_count || 0) > 0) {
        setScanModalMemberId(memberId);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重试失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleCancelMember = async (memberId: number) => {
    setBusyMemberId(memberId);
    try {
      const res = await fetchJson<{ ok: boolean; cancelled_count?: number }>(
        `/api/manage/mp-members/${memberId}/cancel`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
      );
      message.info(`已取消剩余 ${res.cancelled_count || 0} 款待执行任务`);
      await loadOverview(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '取消失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleSkipJob = async (jobId: number) => {
    setSkippingJobId(jobId);
    try {
      await fetchJson(`/api/manage/mp-members/jobs/${jobId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      message.info('已跳过当前游戏，执行器将自动切到下一款…');
      await loadOverview(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '跳过失败');
    } finally {
      setSkippingJobId(null);
    }
  };

  const handleDeleteMember = async (memberId: number) => {
    setBusyMemberId(memberId);
    try {
      await fetchJson(`/api/manage/mp-members/${memberId}`, { method: 'DELETE' });
      message.success('已从台账删除');
      if (scanModalMemberId === memberId) setScanModalMemberId(null);
      await loadOverview(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleViewProof = async (jobId: number) => {
    if (!jobId) return;
    setProofLoading(true);
    try {
      const res = await fetchJson<{ ok: boolean; job?: WxMpMemberJobRecord }>(
        `/api/manage/mp-members/jobs/${jobId}`,
      );
      if (res.ok && res.job) {
        setProofJob(res.job);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载现场回执失败');
    } finally {
      setProofLoading(false);
    }
  };

  const columns: ColumnsType<WxMpProjectMemberRecord> = [
    {
      title: '授权成员 / 微信号',
      key: 'member',
      width: 320,
      render: (_, r) => {
        const roleLabels = formatAuthorityLabels(r.authority_mask);
        const funcMask = r.func_permission_mask ?? WX_MP_FUNC_FULL_MASK;
        const funcLabels = formatFuncPermissionLabels(funcMask);
        return (
          <Space direction="vertical" size={4}>
            <Space size={6} wrap>
              <Text strong>{r.label || r.wechat_id}</Text>
              {r.authority_mask === WX_MP_FULL_AUTHORITY_MASK ? (
                <Tag color="blue" style={{ margin: 0 }}>
                  基础全角色
                </Tag>
              ) : (
                roleLabels.map((lbl) => (
                  <Tag key={lbl} color="blue" style={{ margin: 0 }}>
                    {lbl}
                  </Tag>
                ))
              )}
              {(funcMask & WX_MP_FUNC_BIT_INNER_ADMIN) !== 0 ? (
                <Tag color="gold" icon={<CrownOutlined />} style={{ margin: 0 }}>
                  功能权限管理员
                </Tag>
              ) : funcLabels.length > 0 ? (
                <Tag color="cyan" style={{ margin: 0 }}>
                  {funcLabels.join('+')}
                </Tag>
              ) : null}
            </Space>
            <Text code copyable style={{ fontSize: 12 }}>
              {r.wechat_id}
            </Text>
          </Space>
        );
      },
    },
    {
      title: '全游授权进度（含功能权限）',
      key: 'progress',
      width: 300,
      render: (_, r) => {
        const pct = r.target_count > 0 ? Math.round((r.succeeded_count / r.target_count) * 100) : 0;
        const funcPending = Number(r.func_pending_count || 0);
        return (
          <Space direction="vertical" size={4} style={{ width: '100%' }}>
            <Progress
              percent={pct}
              size="small"
              status={
                r.active_count > 0
                  ? 'active'
                  : r.failed_count > 0 && r.succeeded_count < r.target_count
                    ? 'exception'
                    : pct === 100
                      ? 'success'
                      : 'normal'
              }
              format={() => `${r.succeeded_count}/${r.target_count}`}
            />
            <Space size={6} wrap>
              {funcPending > 0 && (
                <Tag color="orange" icon={<ExclamationCircleOutlined />} style={{ margin: 0 }}>
                  待补功能权限 {funcPending}
                </Tag>
              )}
              {r.awaiting_scan_count > 0 && (
                <Tag color="warning" icon={<QrcodeOutlined />} style={{ margin: 0 }}>
                  待扫码 {r.awaiting_scan_count}
                </Tag>
              )}
              {r.active_count > r.awaiting_scan_count && (
                <Tag color="processing" icon={<SyncOutlined spin />} style={{ margin: 0 }}>
                  执行/排队 {r.active_count - r.awaiting_scan_count}
                </Tag>
              )}
              {r.failed_count > 0 && (
                <Tag color="error" icon={<ExclamationCircleOutlined />} style={{ margin: 0 }}>
                  失败 {r.failed_count}
                </Tag>
              )}
              {r.succeeded_count === r.target_count && r.target_count > 0 && funcPending === 0 && (
                <Tag color="success" icon={<CheckCircleOutlined />} style={{ margin: 0 }}>
                  全游双层全权已生效
                </Tag>
              )}
            </Space>
          </Space>
        );
      },
    },
    {
      title: '更新时间',
      dataIndex: 'updated_at',
      width: 130,
      render: (ts: number) => (ts ? dayjs(ts).format('MM-DD HH:mm') : '—'),
    },
    {
      title: '操作',
      key: 'actions',
      width: 300,
      render: (_, r) => {
        const funcPending = Number(r.func_pending_count || 0);
        return (
          <Space size={6} wrap>
            {r.active_count > 0 ? (
              <>
                <Button
                  size="small"
                  type="primary"
                  icon={<QrcodeOutlined />}
                  onClick={() => setScanModalMemberId(r.id)}
                >
                  {r.awaiting_scan_count > 0 ? '去扫码确认' : '查看扫码台'}
                </Button>
                <Button
                  size="small"
                  icon={<StopOutlined />}
                  loading={busyMemberId === r.id}
                  onClick={() => void handleCancelMember(r.id)}
                >
                  停止剩余
                </Button>
              </>
            ) : funcPending > 0 ? (
              <Button
                size="small"
                type="primary"
                icon={<CrownOutlined />}
                loading={busyMemberId === r.id}
                onClick={() =>
                  void handleRetryMember(r.id, undefined, {
                    func_permission_mask: WX_MP_FUNC_FULL_MASK,
                  })
                }
              >
                一键全游补授功能权限
              </Button>
            ) : (
              r.succeeded_count < r.target_count && (
                <Button
                  size="small"
                  type="primary"
                  ghost
                  icon={<ReloadOutlined />}
                  loading={busyMemberId === r.id}
                  onClick={() => void handleRetryMember(r.id)}
                >
                  继续授权未完成
                </Button>
              )
            )}
            <Popconfirm
              title={`从 GameOS 台账删除「${r.label || r.wechat_id}」记录？`}
              description="仅清理 GameOS 台账与未执行队列，不会把已生效成员从微信公众平台移除。"
              okText="确认删除"
              okButtonProps={{ danger: true }}
              onConfirm={() => void handleDeleteMember(r.id)}
            >
              <Button size="small" danger icon={<DeleteOutlined />} loading={busyMemberId === r.id} />
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  const wechatOnline = Boolean(overview?.wechat_runner_online);

  return (
    <Space direction="vertical" size={14} style={{ width: '100%' }}>
      <Alert
        type={wechatOnline ? 'success' : 'warning'}
        showIcon
        message={
          wechatOnline
            ? `微信 MP 全权限批量授权就绪 · 执行器在线（已保活 ${aliveSet.size}/${WECHAT_GAMES.length} 款游戏免登录直达扫码确认）`
            : '本机微信发版执行器（luckygua-release-runner）当前离线'
        }
        description={
          <span>
            双层全权限闭环：每次授权自动开通 <b>① 基础全角色（运营者 + 开发者 + 数据分析者）</b> +{' '}
            <b>② 功能权限管理（默认授「功能权限管理员」可访问 MP 全局页面与权限配置，每游满 4 人上限时自动兜底授满「基础页面 + 商业化 + 违规处理 + 资金操作」）</b>。
            已绑基础角色的成员补授功能权限全程<b>免扫码</b>自动完成。
          </span>
        }
      />

      {hasActiveJobs && scanModalMemberId == null && (
        <Alert
          type={awaitingJobs.length > 0 ? 'warning' : 'info'}
          showIcon
          icon={awaitingJobs.length > 0 ? <QrcodeOutlined /> : <SyncOutlined spin />}
          message={
            awaitingJobs.length > 0
              ? `当前有 ${awaitingJobs.length} 款游戏等待管理员扫码确认（共 ${activeJobs.length} 款进行中）`
              : `全游 MP 成员授权队列运行中（剩余 ${activeJobs.length} 款游戏）`
          }
          action={
            <Button
              type="primary"
              size="small"
              icon={<QrcodeOutlined />}
              onClick={() => setScanModalMemberId(awaitingJobs[0]?.member_id ?? activeJobs[0]?.member_id ?? null)}
            >
              打开连续扫码台
            </Button>
          }
        />
      )}

      <Card
        size="small"
        title={
          <Space size={8}>
            <SafetyCertificateOutlined style={{ color: '#52c41a' }} />
            <span>微信 MP 全权限项目成员（一键全游扫码授权 · {members.length} 人）</span>
          </Space>
        }
        extra={
          <Space wrap>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadOverview(false)}>
              刷新状态
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={!wechatOnline}
              onClick={handleOpenAdd}
            >
              添加全权限 MP 成员
            </Button>
          </Space>
        }
      >
        <Table<WxMpProjectMemberRecord>
          rowKey="id"
          size="small"
          loading={loading && !overview}
          columns={columns}
          dataSource={members}
          pagination={false}
          locale={{
            emptyText: '尚未配置全权限 MP 成员；点右上角「添加全权限 MP 成员」即可输入 1 个微信号并全游批量扫码授权',
          }}
          expandable={{
            defaultExpandAllRows: true,
            expandedRowRender: (record) => (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '4px 0' }}>
                {record.jobs.map((j) => {
                  const fullySatisfied = isMemberJobFullySatisfied(
                    j,
                    record.authority_mask,
                    record.func_permission_mask ?? WX_MP_FUNC_FULL_MASK,
                  );
                  const needsFuncUpgrade = j.status === 'succeeded' && !fullySatisfied;
                  const color =
                    j.status === 'succeeded'
                      ? fullySatisfied
                        ? 'success'
                        : 'orange'
                      : j.status === 'awaiting_scan'
                        ? 'warning'
                        : j.status === 'running' || (j.status === 'pending' && j.id > 0)
                          ? 'processing'
                          : j.status === 'failed'
                            ? 'error'
                            : 'default';
                  const statusLabel =
                    j.status === 'succeeded'
                      ? needsFuncUpgrade
                        ? '缺功能权限'
                        : j.already_bound_role === 'admin'
                          ? '已是超管'
                          : (j.granted_func_permission & WX_MP_FUNC_BIT_INNER_ADMIN) !== 0
                            ? '全权·功能管理员'
                            : (j.granted_func_permission & WX_MP_FUNC_ALL_PAGES_MASK) === WX_MP_FUNC_ALL_PAGES_MASK
                              ? '全权·4项功能页'
                              : '已生效'
                      : j.status === 'awaiting_scan'
                        ? j.scan_phase === 'login'
                          ? '待扫码登录'
                          : '待扫码确认'
                        : j.status === 'running'
                          ? '执行中'
                          : j.status === 'pending' && j.id > 0
                            ? '排队中'
                            : j.status === 'failed'
                              ? '失败'
                              : j.status === 'cancelled'
                                ? '已跳过'
                                : '未发起';
                  const tip = needsFuncUpgrade
                    ? `基础角色已绑，尚未授「功能权限管理」权限（点此立即免扫码补授）`
                    : j.error_message ||
                      j.func_permission_note ||
                      j.step_text ||
                      (j.member_nickname ? `微信昵称：${j.member_nickname}` : statusLabel);

                  return (
                    <Tooltip key={j.game_key} title={tip}>
                      <Tag
                        color={color}
                        style={{ margin: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        onClick={() => {
                          if (isActiveMpMemberJobStatus(j.status) && j.id > 0) {
                            setScanModalMemberId(record.id);
                          } else if (needsFuncUpgrade || j.status === 'failed' || j.status === 'cancelled' || j.id === 0) {
                            void handleRetryMember(record.id, [j.game_key]);
                          } else if (j.id > 0) {
                            void handleViewProof(j.id);
                          }
                        }}
                      >
                        <span>
                          {j.display_name} · {statusLabel}
                        </span>
                        {j.status === 'succeeded' && !needsFuncUpgrade && j.id > 0 && (
                          <EyeOutlined style={{ fontSize: 11 }} />
                        )}
                        {(needsFuncUpgrade || j.status === 'failed' || j.status === 'cancelled') && (
                          <ReloadOutlined style={{ fontSize: 11 }} />
                        )}
                      </Tag>
                    </Tooltip>
                  );
                })}
              </div>
            ),
          }}
        />
      </Card>

      {/* 新增全权限 MP 成员弹窗 */}
      <Modal
        title="添加微信 MP 全权限项目成员（一键全游批量授权）"
        open={addOpen}
        width={640}
        onCancel={() => setAddOpen(false)}
        onOk={() => void handleSubmitAdd()}
        confirmLoading={submitting}
        okText="发起全游授权并打开扫码台"
        cancelText="取消"
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message="操作前请确认：被添加微信号已在「微信 → 设置 → 朋友权限 → 添加我的方式」开启「通过微信号找到我」"
          description={`已保活 MP 会话的 ${aliveSet.size} 款游戏会优先排在最前面，免登录直接弹出「管理员确认二维码」，扫一个自动跳下一个。`}
        />
        <Form<GrantFormValues> form={form} layout="vertical">
          <Form.Item
            name="wechat_id"
            label="微信号（WeChat ID，非微信昵称）"
            rules={[{ required: true, message: '请输入目标微信号' }]}
          >
            <Input placeholder="例如：wxid_xxxx 或自定义微信号" autoFocus />
          </Form.Item>
          <Form.Item name="label" label="成员备注名（选填，将同步写入微信 MP 备注）">
            <Input placeholder="例如：胡总主号 / 研发负责人" maxLength={30} />
          </Form.Item>
          <Form.Item
            name="authority_bits"
            label="① 第 1 层 · 项目成员基础角色（managev2，默认全选）"
            rules={[{ required: true, message: '请至少勾选一项基础角色' }]}
          >
            <Checkbox.Group style={{ width: '100%' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                {WX_MP_MEMBER_ROLE_OPTIONS.map((opt) => (
                  <Checkbox key={opt.bit} value={opt.bit}>
                    <Text strong>{opt.label}</Text>
                    <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                      {opt.description}
                    </Text>
                  </Checkbox>
                ))}
              </Space>
            </Checkbox.Group>
          </Form.Item>
          <Form.Item
            name="func_preset"
            label="② 第 2 层 · 功能权限管理（functionPermission，自动紧随基础绑定后免扫码授予）"
          >
            <Radio.Group style={{ width: '100%' }}>
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Radio value="inner_admin">
                  <Text strong>功能权限管理员（最高权限・推荐）</Text>
                  <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                    可访问 MP 全局所有页面并配置成员权限（每游限 4 人，满员时自动降级授满全部 4 项功能页）
                  </Text>
                </Radio>
                <Radio value="all_pages">
                  <Text strong>全部 4 项功能页面权限</Text>
                  <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                    基础页面 + 商业化 + 违规处理 + 资金操作（不占用每游 4 个管理员名额）
                  </Text>
                </Radio>
                <Radio value="custom">
                  <Text strong>自定义勾选功能页面</Text>
                </Radio>
              </Space>
            </Radio.Group>
          </Form.Item>
          {funcPreset === 'custom' && (
            <Form.Item
              name="func_page_bits"
              label="勾选具体功能页面权限"
              rules={[{ required: true, message: '请至少勾选基础页面' }]}
            >
              <Checkbox.Group style={{ width: '100%' }}>
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  {WX_MP_FUNC_PERMISSION_OPTIONS.filter((opt) => !opt.isAdminRole).map((opt) => (
                    <Checkbox key={opt.bit} value={opt.bit} disabled={opt.required}>
                      <Text strong>{opt.label}</Text>
                      <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>
                        {opt.description}
                      </Text>
                    </Checkbox>
                  ))}
                </Space>
              </Checkbox.Group>
            </Form.Item>
          )}
          <Form.Item name="scope_mode" label="授权游戏范围">
            <Radio.Group>
              <Radio value="all">全部 {WECHAT_GAMES.length} 款微信小游戏（推荐）</Radio>
              <Radio value="selected">仅自选部分游戏</Radio>
            </Radio.Group>
          </Form.Item>
          {scopeMode === 'selected' && (
            <Form.Item
              name="game_keys"
              label="勾选目标小游戏（绿点表示已有免登录保活会话）"
              rules={[{ required: true, message: '请至少选择 1 款游戏' }]}
            >
              <Checkbox.Group style={{ width: '100%' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8 }}>
                  {WECHAT_GAMES.map((g) => (
                    <Checkbox key={g.gameKey} value={g.gameKey}>
                      <Space size={4}>
                        {aliveSet.has(g.gameKey) && <Badge status="success" />}
                        <span>{g.displayName}</span>
                      </Space>
                    </Checkbox>
                  ))}
                </div>
              </Checkbox.Group>
            </Form.Item>
          )}
        </Form>
      </Modal>

      {/* 连续扫码授权台 Modal */}
      <Modal
        open={scanModalMemberId != null}
        width={680}
        onCancel={() => setScanModalMemberId(null)}
        title={
          <Space size={8}>
            <QrcodeOutlined style={{ color: '#52c41a' }} />
            <span>
              微信 MP 连续扫码授权台
              {scanModalMember ? ` · ${scanModalMember.label || scanModalMember.wechat_id}` : ''}
            </span>
          </Space>
        }
        footer={
          scanModalMember ? (
            <Space wrap>
              {scanModalActiveJob && (
                <Button
                  icon={<FastForwardOutlined />}
                  loading={skippingJobId === scanModalActiveJob.id}
                  onClick={() => void handleSkipJob(scanModalActiveJob.id)}
                >
                  跳过当前游戏（{scanModalActiveJob.display_name}）
                </Button>
              )}
              {scanModalMember.active_count > 0 && (
                <Popconfirm
                  title="取消剩余全部待执行游戏？"
                  onConfirm={() => void handleCancelMember(scanModalMember.id)}
                  okText="确认取消"
                  okButtonProps={{ danger: true }}
                >
                  <Button danger icon={<StopOutlined />}>
                    取消剩余队列
                  </Button>
                </Popconfirm>
              )}
              {scanModalMember.active_count === 0 && scanModalMember.failed_count > 0 && (
                <Button
                  type="primary"
                  icon={<ReloadOutlined />}
                  loading={busyMemberId === scanModalMember.id}
                  onClick={() => void handleRetryMember(scanModalMember.id)}
                >
                  一键重试失败的 {scanModalMember.failed_count} 款
                </Button>
              )}
              <Button type={scanModalMember.active_count === 0 ? 'primary' : 'default'} onClick={() => setScanModalMemberId(null)}>
                {scanModalMember.active_count > 0 ? '后台继续（关闭窗口不中断）' : '完成关闭'}
              </Button>
            </Space>
          ) : null
        }
      >
        {scanModalMember ? (
          <Space direction="vertical" size={14} style={{ width: '100%' }}>
            {/* 顶部进度条与微信号摘要 */}
            <div
              style={{
                padding: '10px 14px',
                borderRadius: 8,
                background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(255,255,255,0.1)',
              }}
            >
              <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 6 }} wrap>
                <Space size={6} wrap>
                  <Text strong>目标微信号：</Text>
                  <Text code>{scanModalMember.wechat_id}</Text>
                  <Tag color="blue" style={{ margin: 0 }}>
                    {formatAuthorityLabels(scanModalMember.authority_mask).join(' + ')}
                  </Tag>
                  <Tag color="gold" style={{ margin: 0 }}>
                    {formatFuncPermissionLabels(scanModalMember.func_permission_mask ?? WX_MP_FUNC_FULL_MASK).join(' + ') || '仅基础角色'}
                  </Tag>
                </Space>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  已生效 <b>{scanModalMember.succeeded_count}</b> / {scanModalMember.target_count} 款
                  {scanModalMember.failed_count > 0 ? ` · 失败 ${scanModalMember.failed_count} 款` : ''}
                </Text>
              </Space>
              <Progress
                percent={
                  scanModalMember.target_count > 0
                    ? Math.round((scanModalMember.succeeded_count / scanModalMember.target_count) * 100)
                    : 0
                }
                status={scanModalMember.active_count > 0 ? 'active' : 'success'}
                size="small"
              />
            </div>

            {/* 当前正在执行的游戏卡片 */}
            {scanModalActiveJob ? (
              <Card
                size="small"
                style={{ textAlign: 'center' }}
                title={
                  <Space size={8}>
                    <Tag color="blue" style={{ margin: 0 }}>
                      当前游戏：{scanModalActiveJob.display_name}
                    </Tag>
                    {scanModalActiveJob.status === 'awaiting_scan' ? (
                      <Tag color={scanModalActiveJob.scan_phase === 'login' ? 'orange' : 'green'} style={{ margin: 0 }}>
                        {scanModalActiveJob.scan_phase === 'login'
                          ? '① 微信 MP 登录扫码（仅首次）'
                          : '② 管理员身份验证扫码（确认赋全权）'}
                      </Tag>
                    ) : (
                      <Tag color="processing" icon={<LoadingOutlined />} style={{ margin: 0 }}>
                        本机自动操作 MP 后台中…
                      </Tag>
                    )}
                  </Space>
                }
              >
                <Space direction="vertical" size={12} align="center" style={{ width: '100%' }}>
                  <Text strong style={{ fontSize: 14 }}>
                    {scanModalActiveJob.step_text}
                  </Text>

                  {scanModalActiveJob.status === 'awaiting_scan' && scanModalActiveJob.qr_image_data_url ? (
                    <div
                      style={{
                        display: 'inline-block',
                        padding: 12,
                        background: '#ffffff',
                        borderRadius: 12,
                        boxShadow: '0 6px 20px rgba(0,0,0,0.28)',
                      }}
                    >
                      <img
                        src={scanModalActiveJob.qr_image_data_url}
                        alt="微信官方二维码"
                        style={{ width: 240, height: 240, objectFit: 'contain', display: 'block' }}
                      />
                    </div>
                  ) : (
                    <div style={{ padding: '28px 0' }}>
                      <Spin size="large" tip="正在自动登录/检索微信号并勾选全权限，请稍候数秒…" />
                    </div>
                  )}

                  {scanModalActiveJob.scan_hint && (
                    <Alert
                      type={scanModalActiveJob.scan_phase === 'login' ? 'info' : 'warning'}
                      showIcon
                      style={{ textAlign: 'left', width: '100%' }}
                      message={scanModalActiveJob.scan_hint}
                    />
                  )}
                </Space>
              </Card>
            ) : (
              <Alert
                type={scanModalMember.failed_count > 0 ? 'warning' : 'success'}
                showIcon
                message={
                  scanModalMember.failed_count > 0
                    ? `本轮批量授权已结束：成功 ${scanModalMember.succeeded_count} 款，失败 ${scanModalMember.failed_count} 款`
                    : `🎉 全部 ${scanModalMember.succeeded_count} 款微信小游戏全权限已开通生效！`
                }
                description={
                  scanModalMember.failed_count > 0
                    ? '可鼠标悬停下方红色游戏标签查看精确原因，修复后点右下角「一键重试失败的款」即可补齐。'
                    : '该微信号现在可直接登录这些游戏的微信公众平台与微信开发者工具，无需重复操作。'
                }
              />
            )}

            {/* 全游状态迷你条 */}
            <div>
              <Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
                全游进度一览（绿色=双层全权已生效 · 橙色=缺功能权限 · 黄色=待扫码 · 蓝色=排队/执行 · 红色=失败）：
              </Text>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {scanModalMember.jobs.map((j) => {
                  const isCur = scanModalActiveJob && j.id === scanModalActiveJob.id;
                  const fullyOk = isMemberJobFullySatisfied(
                    j,
                    scanModalMember.authority_mask,
                    scanModalMember.func_permission_mask ?? WX_MP_FUNC_FULL_MASK,
                  );
                  const color =
                    j.status === 'succeeded'
                      ? fullyOk
                        ? 'success'
                        : 'orange'
                      : j.status === 'awaiting_scan'
                        ? 'warning'
                        : isCur || j.status === 'running'
                          ? 'processing'
                          : j.status === 'failed'
                            ? 'error'
                            : 'default';
                  return (
                    <Tooltip key={j.game_key} title={j.error_message || j.func_permission_note || j.step_text || j.display_name}>
                      <Tag
                        color={color}
                        icon={
                          j.status === 'succeeded' && fullyOk ? (
                            <CheckCircleOutlined />
                          ) : j.status === 'awaiting_scan' ? (
                            <QrcodeOutlined />
                          ) : isCur ? (
                            <LoadingOutlined />
                          ) : j.status === 'failed' ? (
                            <ExclamationCircleOutlined />
                          ) : (
                            <ClockCircleOutlined />
                          )
                        }
                        style={{
                          margin: 0,
                          fontWeight: isCur ? 700 : 400,
                          outline: isCur ? '2px solid #52c41a' : undefined,
                        }}
                      >
                        {j.display_name}
                      </Tag>
                    </Tooltip>
                  );
                })}
              </div>
            </div>
          </Space>
        ) : (
          <Spin />
        )}
      </Modal>

      {/* 单游戏回执截图预览 Modal */}
      <Modal
        open={proofJob != null || proofLoading}
        title={proofJob ? `${proofJob.display_name} · 微信 MP 授权回执` : '正在加载回执…'}
        footer={null}
        width={760}
        onCancel={() => setProofJob(null)}
      >
        {proofLoading ? (
          <div style={{ padding: 40, textAlign: 'center' }}>
            <Spin />
          </div>
        ) : proofJob ? (
          <Space direction="vertical" size={10} style={{ width: '100%' }}>
            <Alert
              type={proofJob.status === 'succeeded' ? 'success' : 'error'}
              showIcon
              message={proofJob.step_text || proofJob.error_message}
            />
            {proofJob.result_screenshot_data_url ? (
              <img
                src={proofJob.result_screenshot_data_url}
                alt="微信 MP 授权回执截图"
                style={{ width: '100%', borderRadius: 8, border: '1px solid rgba(255,255,255,0.12)' }}
              />
            ) : (
              <Text type="secondary">该记录暂无截图</Text>
            )}
          </Space>
        ) : null}
      </Modal>
    </Space>
  );
}
