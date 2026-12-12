import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from 'antd';
import type { UploadProps } from 'antd';
import {
  BankOutlined,
  CheckCircleOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  EyeInvisibleOutlined,
  EyeOutlined,
  FileImageOutlined,
  FileProtectOutlined,
  FileTextOutlined,
  GlobalOutlined,
  IdcardOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import type { ColumnsType } from 'antd/es/table';

import {
  COMPANY_DOC_TYPE_LABELS,
  PLATFORM_CERT_STATUS_META,
  type CompanyDocumentSummary,
  type CompanyDocumentType,
  type CompanyEntityRecord,
  type CompanyOverviewResponse,
  type CompanyPlatformCertItem,
  type CompanySoftcopyrightItem,
  type PlatformCertStatus,
} from '../../shared/company';
import { fetchJson } from '../fetchJson';
import { publicPath } from '../publicBase';

const { Title, Text, Paragraph } = Typography;

function maskSecret(val: string, reveal: boolean, head = 4, tail = 4): string {
  const s = (val || '').trim();
  if (!s) return '—';
  if (reveal || s.length <= head + tail) return s;
  return `${s.slice(0, head)}${'•'.repeat(Math.min(8, s.length - head - tail))}${s.slice(-tail)}`;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取本地文件失败'));
    reader.readAsDataURL(file);
  });
}

export function CompanyPage() {
  const [entities, setEntities] = useState<CompanyEntityRecord[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [activeTab, setActiveTab] = useState('profile');

  // 编辑/新建公司主体 Modal
  const [entityModalOpen, setEntityModalOpen] = useState(false);
  const [editingEntity, setEditingEntity] = useState<CompanyEntityRecord | null>(null);
  const [savingEntity, setSavingEntity] = useState(false);
  const [entityForm] = Form.useForm();

  // 上传证件附件 Modal
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [pendingDataUrl, setPendingDataUrl] = useState('');
  const [pendingFileName, setPendingFileName] = useState('');
  const [pendingMimeType, setPendingMimeType] = useState('');
  const [docForm] = Form.useForm();

  // 高清证件预览 Modal
  const [previewDoc, setPreviewDoc] = useState<CompanyDocumentSummary | null>(null);

  // 平台认证条目 Modal
  const [certModalOpen, setCertModalOpen] = useState(false);
  const [editingCertId, setEditingCertId] = useState<string | null>(null);
  const [certForm] = Form.useForm();

  // 软著条目 Modal
  const [scModalOpen, setScModalOpen] = useState(false);
  const [editingScId, setEditingScId] = useState<string | null>(null);
  const [scForm] = Form.useForm();

  const loadEntities = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchJson<CompanyOverviewResponse>('/api/company/entities');
      const list = res.entities || [];
      setEntities(list);
      setSelectedId((prev) => {
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id ?? null;
      });
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载公司主体数据失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadEntities();
  }, [loadEntities]);

  const current = useMemo(
    () => entities.find((e) => e.id === selectedId) || entities[0] || null,
    [entities, selectedId],
  );

  const copyText = async (text: string, label: string) => {
    const clean = (text || '').trim();
    if (!clean) {
      message.warning(`${label} 暂无内容`);
      return;
    }
    try {
      await navigator.clipboard.writeText(clean);
      message.success(`已复制${label}`);
    } catch {
      message.error('复制失败，请手动选中复制');
    }
  };

  const renderCopyable = (value: string, label: string, masked = false) => {
    const clean = (value || '').trim();
    if (!clean) return <Text type="secondary">—</Text>;
    return (
      <Space size={6} wrap>
        <Text strong={label.includes('代码') || label.includes('账号') || label.includes('名称')}>
          {masked ? maskSecret(clean, revealSensitive) : clean}
        </Text>
        <Tooltip title={`复制${label}`}>
          <Button
            type="text"
            size="small"
            icon={<CopyOutlined />}
            onClick={() => void copyText(clean, label)}
          />
        </Tooltip>
      </Space>
    );
  };

  const handleCopyAuthBundle = () => {
    if (!current) return;
    const lines = [
      `主体名称：${current.company_name}`,
      `统一社会信用代码：${current.credit_code}`,
      `企业类型：${current.company_type || '企业法人'}`,
      `法定代表人：${current.legal_representative}`,
      `注册地址：${current.registered_address}`,
      `对公账户名称：${current.bank_account_name || current.company_name}`,
      `开户银行：${current.bank_name}`,
      `对公账号：${current.bank_account_no}`,
      current.bank_cnaps_code ? `联行号：${current.bank_cnaps_code}` : '',
    ].filter(Boolean);
    void copyText(lines.join('\n'), '全套企业认证基础包');
  };

  const handleCopyInvoiceBundle = () => {
    if (!current) return;
    const lines = [
      `发票抬头：${current.invoice_title || current.company_name}`,
      `纳税人识别号：${current.invoice_tax_no || current.credit_code}`,
      `注册地址：${current.registered_address}`,
      current.invoice_phone || current.contact_phone
        ? `电话：${current.invoice_phone || current.contact_phone}`
        : '',
      `开户银行：${current.bank_name}`,
      `银行账号：${current.bank_account_no}`,
      current.invoice_email ? `收票邮箱：${current.invoice_email}` : '',
    ].filter(Boolean);
    void copyText(lines.join('\n'), '企业开票信息');
  };

  const handleCopyBankBundle = () => {
    if (!current) return;
    const lines = [
      `户名：${current.bank_account_name || current.company_name}`,
      `开户行：${current.bank_name}`,
      `账号：${current.bank_account_no}`,
      current.bank_cnaps_code ? `开户行联行号：${current.bank_cnaps_code}` : '',
    ].filter(Boolean);
    void copyText(lines.join('\n'), '对公基本账户信息');
  };

  const openEntityModal = (entity: CompanyEntityRecord | null) => {
    setEditingEntity(entity);
    if (entity) {
      entityForm.setFieldsValue(entity);
    } else {
      entityForm.resetFields();
      entityForm.setFieldsValue({
        valid_until: '长期有效',
        is_default: entities.length === 0,
      });
    }
    setEntityModalOpen(true);
  };

  const handleSaveEntity = async () => {
    const vals = await entityForm.validateFields();
    setSavingEntity(true);
    try {
      const url = editingEntity
        ? `/api/company/entities/${editingEntity.id}`
        : '/api/company/entities';
      const method = editingEntity ? 'PATCH' : 'POST';
      const res = await fetchJson<{ ok: boolean; entity?: CompanyEntityRecord; error?: string }>(
        url,
        {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(vals),
        },
      );
      if (!res.ok || !res.entity) throw new Error(res.error || '保存失败');
      message.success(editingEntity ? '公司主体信息已更新' : '新公司主体已创建');
      setEntityModalOpen(false);
      await loadEntities();
      setSelectedId(res.entity.id);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存公司主体失败');
    } finally {
      setSavingEntity(false);
    }
  };

  const handleDeleteEntity = async (id: number) => {
    try {
      await fetchJson(`/api/company/entities/${id}`, { method: 'DELETE' });
      message.success('已删除该公司主体及附件');
      await loadEntities();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除失败');
    }
  };

  const openDocUploadModal = () => {
    docForm.resetFields();
    docForm.setFieldsValue({ doc_type: 'business_license' });
    setPendingDataUrl('');
    setPendingFileName('');
    setPendingMimeType('');
    setDocModalOpen(true);
  };

  const uploadProps: UploadProps = {
    beforeUpload: async (file) => {
      if (file.size > 9.5 * 1024 * 1024) {
        message.error('单个文件需小于 9.5MB');
        return Upload.LIST_IGNORE;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        setPendingDataUrl(dataUrl);
        setPendingFileName(file.name);
        setPendingMimeType(file.type || 'image/jpeg');
        if (!docForm.getFieldValue('title')) {
          docForm.setFieldValue('title', file.name.replace(/\.[^.]+$/, ''));
        }
        message.success(`已读取文件：${file.name}`);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '文件读取失败');
      }
      return false;
    },
    maxCount: 1,
    showUploadList: false,
    accept: 'image/*,.pdf',
  };

  const handleUploadDoc = async () => {
    if (!current) return;
    const vals = await docForm.validateFields();
    if (!pendingDataUrl) {
      message.warning('请先选择要上传的证件图片或 PDF 文件');
      return;
    }
    setUploadingDoc(true);
    try {
      const tags = String(vals.tagsText || '')
        .split(/[\s,，]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/company/entities/${current.id}/documents`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            doc_type: vals.doc_type,
            title: vals.title,
            file_name: pendingFileName,
            mime_type: pendingMimeType,
            local_source_path: vals.local_source_path || '',
            tags,
            notes: vals.notes || '',
            data_url: pendingDataUrl,
          }),
        },
      );
      if (!res.ok) throw new Error(res.error || '上传失败');
      message.success('证件已私密入库（受经分鉴权保护）');
      setDocModalOpen(false);
      await loadEntities();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '上传证件失败');
    } finally {
      setUploadingDoc(false);
    }
  };

  const handleDeleteDoc = async (docId: number) => {
    try {
      await fetchJson(`/api/company/documents/${docId}`, { method: 'DELETE' });
      message.success('已删除该证件');
      await loadEntities();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '删除证件失败');
    }
  };

  const saveExtraPatch = async (nextExtra: CompanyEntityRecord['extra'], okMsg: string) => {
    if (!current) return;
    try {
      await fetchJson(`/api/company/entities/${current.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ extra: nextExtra }),
      });
      message.success(okMsg);
      await loadEntities();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '更新失败');
    }
  };

  const openCertModal = (item?: CompanyPlatformCertItem) => {
    if (item) {
      setEditingCertId(item.id);
      certForm.setFieldsValue(item);
    } else {
      setEditingCertId(null);
      certForm.resetFields();
      certForm.setFieldsValue({ status: 'in_progress' });
    }
    setCertModalOpen(true);
  };

  const handleSaveCert = async () => {
    if (!current) return;
    const vals = await certForm.validateFields();
    const prevList = current.extra?.platform_certs || [];
    const nextItem: CompanyPlatformCertItem = {
      id: editingCertId || `cert_${Date.now()}`,
      platform: vals.platform,
      account_name: vals.account_name,
      account_id: vals.account_id || '',
      status: vals.status as PlatformCertStatus,
      verified_at: vals.verified_at || '',
      expires_at: vals.expires_at || '',
      notes: vals.notes || '',
    };
    const nextList = editingCertId
      ? prevList.map((c) => (c.id === editingCertId ? nextItem : c))
      : [...prevList, nextItem];
    await saveExtraPatch(
      { ...current.extra, platform_certs: nextList },
      editingCertId ? '平台认证记录已更新' : '已新增平台认证记录',
    );
    setCertModalOpen(false);
  };

  const handleDeleteCert = async (id: string) => {
    if (!current) return;
    const nextList = (current.extra?.platform_certs || []).filter((c) => c.id !== id);
    await saveExtraPatch({ ...current.extra, platform_certs: nextList }, '已删除平台认证记录');
  };

  const openScModal = (item?: CompanySoftcopyrightItem) => {
    if (item) {
      setEditingScId(item.id);
      scForm.setFieldsValue(item);
    } else {
      setEditingScId(null);
      scForm.resetFields();
      scForm.setFieldsValue({ status: 'registered' });
    }
    setScModalOpen(true);
  };

  const handleSaveSc = async () => {
    if (!current) return;
    const vals = await scForm.validateFields();
    const prevList = current.extra?.softcopyrights || [];
    const nextItem: CompanySoftcopyrightItem = {
      id: editingScId || `sc_${Date.now()}`,
      game_name: vals.game_name,
      software_name: vals.software_name,
      reg_no: vals.reg_no || '',
      status: vals.status,
      file_hint: vals.file_hint || '',
      notes: vals.notes || '',
    };
    const nextList = editingScId
      ? prevList.map((c) => (c.id === editingScId ? nextItem : c))
      : [...prevList, nextItem];
    await saveExtraPatch(
      { ...current.extra, softcopyrights: nextList },
      editingScId ? '软著台账已更新' : '已新增软著记录',
    );
    setScModalOpen(false);
  };

  const handleDeleteSc = async (id: string) => {
    if (!current) return;
    const nextList = (current.extra?.softcopyrights || []).filter((c) => c.id !== id);
    await saveExtraPatch({ ...current.extra, softcopyrights: nextList }, '已删除软著记录');
  };

  const certColumns: ColumnsType<CompanyPlatformCertItem> = [
    {
      title: '平台 / 渠道',
      dataIndex: 'platform',
      key: 'platform',
      width: 170,
      render: (v: string) => <Text strong>{v}</Text>,
    },
    {
      title: '账号 / 资产名称',
      dataIndex: 'account_name',
      key: 'account_name',
      width: 180,
    },
    {
      title: '账号 ID / 域名',
      dataIndex: 'account_id',
      key: 'account_id',
      width: 210,
      render: (v: string) => (v ? renderCopyable(v, '账号 ID') : <Text type="secondary">—</Text>),
    },
    {
      title: '认证状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (st: PlatformCertStatus) => {
        const meta = PLATFORM_CERT_STATUS_META[st] || { label: st, color: 'default' };
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '有效期 / 节点',
      key: 'dates',
      width: 170,
      render: (_, r) => (
        <Space direction="vertical" size={0}>
          {r.verified_at && <Text style={{ fontSize: 12 }}>认证：{r.verified_at}</Text>}
          {r.expires_at && (
            <Text type="secondary" style={{ fontSize: 12 }}>
              到期：{r.expires_at}
            </Text>
          )}
          {!r.verified_at && !r.expires_at && <Text type="secondary">—</Text>}
        </Space>
      ),
    },
    {
      title: '备注',
      dataIndex: 'notes',
      key: 'notes',
      ellipsis: true,
    },
    {
      title: '操作',
      key: 'ops',
      width: 110,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => openCertModal(r)}>
            编辑
          </Button>
          <Popconfirm title="删除该平台认证记录？" onConfirm={() => void handleDeleteCert(r.id)}>
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const scColumns: ColumnsType<CompanySoftcopyrightItem> = [
    {
      title: '游戏 / 项目',
      dataIndex: 'game_name',
      key: 'game_name',
      width: 150,
      render: (v: string) => <Text strong>{v}</Text>,
    },
    {
      title: '软著全称 / 简称',
      dataIndex: 'software_name',
      key: 'software_name',
      width: 220,
    },
    {
      title: '登记号',
      dataIndex: 'reg_no',
      key: 'reg_no',
      width: 180,
      render: (v: string) => (v ? renderCopyable(v, '软著登记号') : <Text type="secondary">待补录</Text>),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (st: CompanySoftcopyrightItem['status']) => {
        if (st === 'registered') return <Tag color="success">已下证</Tag>;
        if (st === 'updating') return <Tag color="processing">变更中</Tag>;
        return <Tag color="gold">办理中</Tag>;
      },
    },
    {
      title: '本地归档文件参考',
      dataIndex: 'file_hint',
      key: 'file_hint',
      ellipsis: true,
      render: (v: string) => (v ? <Text code>{v}</Text> : <Text type="secondary">—</Text>),
    },
    {
      title: '备注',
      dataIndex: 'notes',
      key: 'notes',
      ellipsis: true,
    },
    {
      title: '操作',
      key: 'ops',
      width: 110,
      render: (_, r) => (
        <Space size={4}>
          <Button size="small" type="link" onClick={() => openScModal(r)}>
            编辑
          </Button>
          <Popconfirm title="删除该软著记录？" onConfirm={() => void handleDeleteSc(r.id)}>
            <Button size="small" type="link" danger>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const docs = current?.documents || [];
  const certs = current?.extra?.platform_certs || [];
  const softcopyrights = current?.extra?.softcopyrights || [];

  return (
    <div style={{ maxWidth: 1380, margin: '0 auto', padding: '20px 24px 48px' }}>
      {/* 顶部标题栏 + 主体切换 */}
      <Row justify="space-between" align="middle" gutter={[16, 12]} style={{ marginBottom: 18 }}>
        <Col>
          <Space align="center" size={12}>
            <SafetyCertificateOutlined style={{ fontSize: 26, color: 'var(--brand, #1677ff)' }} />
            <div>
              <Title level={4} style={{ margin: 0 }}>
                公司主体与企业资质管理
              </Title>
              <Text type="secondary" style={{ fontSize: 13 }}>
                统一沉淀营业执照、对公基本户、开票信息、私密证件库与平台认证/软著台账 · 认证备案与开票一键复用
              </Text>
            </div>
          </Space>
        </Col>
        <Col>
          <Space wrap>
            {entities.length > 1 && (
              <Select
                style={{ minWidth: 230 }}
                value={current?.id}
                onChange={(v) => setSelectedId(v)}
                options={entities.map((e) => ({
                  value: e.id,
                  label: `${e.company_name}${e.is_default ? '（默认）' : ''}`,
                }))}
              />
            )}
            <Button
              icon={revealSensitive ? <EyeInvisibleOutlined /> : <EyeOutlined />}
              onClick={() => setRevealSensitive((v) => !v)}
            >
              {revealSensitive ? '脱敏隐藏号段' : '显示完整号段'}
            </Button>
            <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void loadEntities()}>
              刷新
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openEntityModal(null)}>
              新增公司主体
            </Button>
          </Space>
        </Col>
      </Row>

      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 18 }}
        message="安全与复用说明"
        description="所有公司主体信息与证件扫描件均加密存储于经分私有 MySQL 数据库，所有接口与图片原图流严格受经分 Basic Auth 鉴权保护，不会暴露至任何公开 CDN。后续办理微信/抖音认证、ICP 备案、软著申请或开票时可直接在此一键复制或下载高清原件。"
      />

      {loading && !current ? (
        <div style={{ textAlign: 'center', padding: 80 }}>
          <Spin size="large" tip="正在加载公司主体档案…" />
        </div>
      ) : !current ? (
        <Card>
          <Empty description="尚未录入公司主体信息">
            <Button type="primary" icon={<PlusOutlined />} onClick={() => openEntityModal(null)}>
              立即录入第一家公司主体
            </Button>
          </Empty>
        </Card>
      ) : (
        <>
          {/* 顶部核心主体卡片 + 高频一键复制工具条 */}
          <Card
            style={{ marginBottom: 18 }}
            bodyStyle={{ padding: '18px 22px' }}
          >
            <Row justify="space-between" align="middle" gutter={[16, 16]}>
              <Col xs={24} lg={14}>
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  <Space wrap align="center">
                    <Title level={4} style={{ margin: 0 }}>
                      {current.company_name}
                    </Title>
                    {current.is_default && <Tag color="blue">默认主体</Tag>}
                    {current.company_type && <Tag>{current.company_type}</Tag>}
                    <Badge status="success" text="存续（在营）" />
                  </Space>
                  <Space wrap size={18}>
                    <Text type="secondary">
                      统一社会信用代码：
                      <Text strong code style={{ marginLeft: 4 }}>
                        {current.credit_code || '—'}
                      </Text>
                      {current.credit_code && (
                        <Button
                          type="text"
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => void copyText(current.credit_code, '统一社会信用代码')}
                        />
                      )}
                    </Text>
                    <Text type="secondary">
                      法定代表人：<Text strong>{current.legal_representative || '—'}</Text>
                    </Text>
                    {current.registered_capital && (
                      <Text type="secondary">
                        注册资本：<Text strong>{current.registered_capital}</Text>
                      </Text>
                    )}
                    {current.established_date && (
                      <Text type="secondary">
                        成立日期：<Text strong>{current.established_date}</Text>
                      </Text>
                    )}
                  </Space>
                </Space>
              </Col>
              <Col xs={24} lg={10} style={{ textAlign: 'right' }}>
                <Space wrap style={{ justifyContent: 'flex-end' }}>
                  <Button type="primary" icon={<CopyOutlined />} onClick={handleCopyAuthBundle}>
                    一键复制认证主体包
                  </Button>
                  <Button icon={<BankOutlined />} onClick={handleCopyBankBundle}>
                    复制对公账户
                  </Button>
                  <Button icon={<FileTextOutlined />} onClick={handleCopyInvoiceBundle}>
                    复制开票资料
                  </Button>
                  <Button icon={<EditOutlined />} onClick={() => openEntityModal(current)}>
                    编辑档案
                  </Button>
                  <Popconfirm
                    title={`确认删除「${current.company_name}」及其全部证件附件？`}
                    onConfirm={() => void handleDeleteEntity(current.id)}
                  >
                    <Button danger icon={<DeleteOutlined />} />
                  </Popconfirm>
                </Space>
              </Col>
            </Row>
          </Card>

          {/* 四大核心模块 Tabs */}
          <Tabs
            activeKey={activeTab}
            onChange={setActiveTab}
            type="card"
            items={[
              {
                key: 'profile',
                label: (
                  <span>
                    <IdcardOutlined /> 工商主体 · 对公账户 · 开票
                  </span>
                ),
                children: (
                  <Space direction="vertical" size={16} style={{ width: '100%' }}>
                    <Row gutter={[16, 16]}>
                      <Col xs={24} lg={12}>
                        <Card
                          title={
                            <Space>
                              <SafetyCertificateOutlined />
                              <span>工商登记核心信息</span>
                            </Space>
                          }
                          extra={
                            <Button size="small" icon={<EditOutlined />} onClick={() => openEntityModal(current)}>
                              修改
                            </Button>
                          }
                        >
                          <Descriptions column={1} size="small" bordered labelStyle={{ width: 148 }}>
                            <Descriptions.Item label="企业名称（全称）">
                              {renderCopyable(current.company_name, '企业名称')}
                            </Descriptions.Item>
                            <Descriptions.Item label="统一社会信用代码">
                              {renderCopyable(current.credit_code, '统一社会信用代码')}
                            </Descriptions.Item>
                            <Descriptions.Item label="组织机构代码">
                              {renderCopyable(current.org_code, '组织机构代码')}
                            </Descriptions.Item>
                            <Descriptions.Item label="企业类型">
                              {current.company_type || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="法定代表人">
                              {renderCopyable(current.legal_representative, '法定代表人')}
                            </Descriptions.Item>
                            <Descriptions.Item label="注册资本">
                              {current.registered_capital || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="成立 / 核准日期">
                              {current.established_date || '—'}
                              {current.approval_date ? `（核准：${current.approval_date}）` : ''}
                            </Descriptions.Item>
                            <Descriptions.Item label="营业期限">
                              {current.valid_until || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="登记机关">
                              {current.registration_authority || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="行业分类">
                              {current.industry_category || '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="注册住所">
                              {renderCopyable(current.registered_address, '注册住所')}
                            </Descriptions.Item>
                            <Descriptions.Item label="邮编">
                              {renderCopyable(current.postal_code, '邮编')}
                            </Descriptions.Item>
                          </Descriptions>
                        </Card>
                      </Col>

                      <Col xs={24} lg={12}>
                        <Space direction="vertical" size={16} style={{ width: '100%' }}>
                          <Card
                            title={
                              <Space>
                                <BankOutlined />
                                <span>银行对公基本账户（打款验证 / 结算）</span>
                              </Space>
                            }
                            extra={
                              <Button size="small" icon={<CopyOutlined />} onClick={handleCopyBankBundle}>
                                一键复制
                              </Button>
                            }
                          >
                            <Descriptions column={1} size="small" bordered labelStyle={{ width: 148 }}>
                              <Descriptions.Item label="对公账户户名">
                                {renderCopyable(current.bank_account_name || current.company_name, '对公账户户名')}
                              </Descriptions.Item>
                              <Descriptions.Item label="开户银行全称">
                                {renderCopyable(current.bank_name, '开户银行全称')}
                              </Descriptions.Item>
                              <Descriptions.Item label="对公银行账号">
                                {renderCopyable(current.bank_account_no, '对公银行账号', true)}
                              </Descriptions.Item>
                              <Descriptions.Item label="开户行联行号">
                                {renderCopyable(current.bank_cnaps_code, '开户行联行号')}
                              </Descriptions.Item>
                              <Descriptions.Item label="开户日期 / 客户号">
                                {current.bank_opened_date || '—'}
                                {current.bank_customer_no ? ` · 客户号 ${current.bank_customer_no}` : ''}
                              </Descriptions.Item>
                            </Descriptions>
                          </Card>

                          <Card
                            title={
                              <Space>
                                <FileTextOutlined />
                                <span>开票信息 · 官号与官网资产</span>
                              </Space>
                            }
                            extra={
                              <Button size="small" icon={<CopyOutlined />} onClick={handleCopyInvoiceBundle}>
                                复制开票资料
                              </Button>
                            }
                          >
                            <Descriptions column={1} size="small" bordered labelStyle={{ width: 148 }}>
                              <Descriptions.Item label="发票抬头">
                                {renderCopyable(current.invoice_title || current.company_name, '发票抬头')}
                              </Descriptions.Item>
                              <Descriptions.Item label="纳税人识别号">
                                {renderCopyable(current.invoice_tax_no || current.credit_code, '纳税人识别号')}
                              </Descriptions.Item>
                              <Descriptions.Item label="收票邮箱 / 电话">
                                {renderCopyable(current.invoice_email, '收票邮箱')}
                                {current.invoice_phone && (
                                  <span style={{ marginLeft: 12 }}>
                                    {renderCopyable(current.invoice_phone, '开票电话', true)}
                                  </span>
                                )}
                              </Descriptions.Item>
                              <Descriptions.Item label="常用认证联系人">
                                {current.contact_name || '—'}
                                {current.contact_phone && (
                                  <span style={{ marginLeft: 8 }}>
                                    {renderCopyable(current.contact_phone, '联系人手机号', true)}
                                  </span>
                                )}
                              </Descriptions.Item>
                              <Descriptions.Item label="公司官网 / ICP">
                                <Space wrap>
                                  {current.official_website ? (
                                    <a href={current.official_website} target="_blank" rel="noreferrer">
                                      <GlobalOutlined /> {current.official_website}
                                    </a>
                                  ) : (
                                    '—'
                                  )}
                                  {current.icp_license && <Tag>{current.icp_license}</Tag>}
                                </Space>
                              </Descriptions.Item>
                              <Descriptions.Item label="官方视频号">
                                {current.wx_channels_name || '—'}
                                {current.wx_channels_id && (
                                  <span style={{ marginLeft: 8 }}>
                                    {renderCopyable(current.wx_channels_id, '视频号ID')}
                                  </span>
                                )}
                              </Descriptions.Item>
                              <Descriptions.Item label="官方微信公众号">
                                {current.wx_official_account || <Text type="secondary">暂未注册认证</Text>}
                              </Descriptions.Item>
                            </Descriptions>
                          </Card>
                        </Space>
                      </Col>
                    </Row>

                    <Card
                      title="最新工商经营范围（含增项许可经营项目）"
                      extra={
                        <Button
                          size="small"
                          icon={<CopyOutlined />}
                          onClick={() => void copyText(current.business_scope, '经营范围')}
                        >
                          复制经营范围
                        </Button>
                      }
                    >
                      <Paragraph style={{ marginBottom: current.notes ? 12 : 0 }}>
                        {current.business_scope || '—'}
                      </Paragraph>
                      {current.notes && (
                        <Alert type="warning" showIcon message="备注" description={current.notes} />
                      )}
                    </Card>
                  </Space>
                ),
              },
              {
                key: 'documents',
                label: (
                  <span>
                    <FileImageOutlined /> 证件与附件库 ({docs.length})
                  </span>
                ),
                children: (
                  <Card
                    title="私密企业证件库（营业执照 / 开户证明 / 域名证书 / 信用公示）"
                    extra={
                      <Button type="primary" icon={<UploadOutlined />} onClick={openDocUploadModal}>
                        上传新证件
                      </Button>
                    }
                  >
                    {docs.length === 0 ? (
                      <Empty description="暂无已入库证件扫描件">
                        <Button type="primary" icon={<UploadOutlined />} onClick={openDocUploadModal}>
                          上传营业执照 / 开户证明
                        </Button>
                      </Empty>
                    ) : (
                      <Row gutter={[16, 16]}>
                        {docs.map((doc) => {
                          const rawUrl = publicPath(`/api/company/documents/${doc.id}/raw`);
                          const downloadUrl = publicPath(
                            `/api/company/documents/${doc.id}/raw?download=1`,
                          );
                          const isImg = doc.mime_type.startsWith('image/');
                          return (
                            <Col xs={24} sm={12} lg={8} key={doc.id}>
                              <Card
                                hoverable
                                size="small"
                                cover={
                                  isImg ? (
                                    <div
                                      onClick={() => setPreviewDoc(doc)}
                                      style={{
                                        height: 200,
                                        background: '#0f172a0d',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        overflow: 'hidden',
                                        cursor: 'pointer',
                                      }}
                                    >
                                      <img
                                        src={rawUrl}
                                        alt={doc.title}
                                        style={{
                                          width: '100%',
                                          height: '100%',
                                          objectFit: 'contain',
                                        }}
                                      />
                                    </div>
                                  ) : (
                                    <div
                                      style={{
                                        height: 200,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        background: '#fafafa',
                                      }}
                                    >
                                      <FileProtectOutlined style={{ fontSize: 44, color: '#1677ff' }} />
                                      <Text type="secondary" style={{ marginTop: 8 }}>
                                        {doc.file_name}
                                      </Text>
                                    </div>
                                  )
                                }
                                actions={[
                                  <Tooltip title="高清预览" key="view">
                                    <Button
                                      type="text"
                                      size="small"
                                      icon={<EyeOutlined />}
                                      onClick={() => setPreviewDoc(doc)}
                                    >
                                      预览
                                    </Button>
                                  </Tooltip>,
                                  <a key="dl" href={downloadUrl} download={doc.file_name}>
                                    <Button type="text" size="small" icon={<DownloadOutlined />}>
                                      下载
                                    </Button>
                                  </a>,
                                  <Popconfirm
                                    key="del"
                                    title={`删除「${doc.title}」？`}
                                    onConfirm={() => void handleDeleteDoc(doc.id)}
                                  >
                                    <Button type="text" size="small" danger icon={<DeleteOutlined />}>
                                      删除
                                    </Button>
                                  </Popconfirm>,
                                ]}
                              >
                                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                                  <Space wrap>
                                    <Tag color="blue">
                                      {COMPANY_DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}
                                    </Tag>
                                    <Text strong>{doc.title}</Text>
                                  </Space>
                                  <Text type="secondary" style={{ fontSize: 12 }}>
                                    {doc.file_name} · {formatBytes(doc.file_size)}
                                  </Text>
                                  {doc.local_source_path && (
                                    <Text
                                      type="secondary"
                                      ellipsis={{ tooltip: doc.local_source_path }}
                                      style={{ fontSize: 11 }}
                                    >
                                      本机原档：{doc.local_source_path}
                                    </Text>
                                  )}
                                  {doc.notes && (
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                      {doc.notes}
                                    </Text>
                                  )}
                                </Space>
                              </Card>
                            </Col>
                          );
                        })}
                      </Row>
                    )}
                  </Card>
                ),
              },
              {
                key: 'certs',
                label: (
                  <span>
                    <CheckCircleOutlined /> 平台认证与官号资产 ({certs.length})
                  </span>
                ),
                children: (
                  <Card
                    title="各平台企业认证状态与官方账号资产台账"
                    extra={
                      <Button type="primary" icon={<PlusOutlined />} onClick={() => openCertModal()}>
                        新增平台认证
                      </Button>
                    }
                  >
                    <Table
                      rowKey="id"
                      columns={certColumns}
                      dataSource={certs}
                      pagination={false}
                      size="middle"
                      scroll={{ x: 960 }}
                    />
                  </Card>
                ),
              },
              {
                key: 'softcopyrights',
                label: (
                  <span>
                    <FileProtectOutlined /> 软著台账 ({softcopyrights.length})
                  </span>
                ),
                children: (
                  <Card
                    title="名下软件著作权登记台账"
                    extra={
                      <Button type="primary" icon={<PlusOutlined />} onClick={() => openScModal()}>
                        新增软著记录
                      </Button>
                    }
                  >
                    <Table
                      rowKey="id"
                      columns={scColumns}
                      dataSource={softcopyrights}
                      pagination={false}
                      size="middle"
                      scroll={{ x: 900 }}
                    />
                  </Card>
                ),
              },
            ]}
          />
        </>
      )}

      {/* 新建/编辑公司主体 Modal */}
      <Modal
        open={entityModalOpen}
        title={editingEntity ? `编辑公司主体：${editingEntity.company_name}` : '新增公司主体'}
        width={820}
        confirmLoading={savingEntity}
        onCancel={() => setEntityModalOpen(false)}
        onOk={() => void handleSaveEntity()}
        okText="保存主体档案"
      >
        <Form form={entityForm} layout="vertical" size="middle">
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item
                label="公司全称（与营业执照完全一致）"
                name="company_name"
                rules={[{ required: true, message: '请填写公司全称' }]}
              >
                <Input placeholder="例如：深圳幸运呱科技有限公司" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="简称" name="short_name">
                <Input placeholder="例如：幸运呱科技" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="默认主体" name="is_default" valuePropName="checked">
                <Switch checkedChildren="是" unCheckedChildren="否" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={10}>
              <Form.Item label="18 位统一社会信用代码" name="credit_code">
                <Input placeholder="91440300..." maxLength={24} />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="组织机构代码" name="org_code">
                <Input placeholder="XXXXXXXX-X" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="企业类型" name="company_type">
                <Input placeholder="有限责任公司（自然人独资）" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={6}>
              <Form.Item label="法定代表人" name="legal_representative">
                <Input />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="注册资本" name="registered_capital">
                <Input placeholder="100万人民币" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="成立日期" name="established_date">
                <Input placeholder="2026-03-09" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="核准日期" name="approval_date">
                <Input placeholder="2026-08-18" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={14}>
              <Form.Item label="注册地址（住所）" name="registered_address">
                <Input />
              </Form.Item>
            </Col>
            <Col span={4}>
              <Form.Item label="邮编" name="postal_code">
                <Input placeholder="518000" />
              </Form.Item>
            </Col>
            <Col span={6}>
              <Form.Item label="营业期限" name="valid_until">
                <Input placeholder="长期有效" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="登记机关" name="registration_authority">
                <Input placeholder="深圳市市场监督管理局" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="行业分类" name="industry_category">
                <Input placeholder="G-信息传输、计算机服务和软件业" />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="对公银行开户行全称" name="bank_name">
                <Input placeholder="中国光大银行股份有限公司..." />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="对公银行账号" name="bank_account_no">
                <Input />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item label="开户行联行号" name="bank_cnaps_code">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="开户日期" name="bank_opened_date">
                <Input placeholder="2026-03-16" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="银行客户号" name="bank_customer_no">
                <Input />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item label="收票邮箱" name="invoice_email">
                <Input placeholder="finance@luckygua.cn" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="常用联系人" name="contact_name">
                <Input />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="联系人手机号" name="contact_phone">
                <Input />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={8}>
              <Form.Item label="官网域名" name="official_website">
                <Input placeholder="https://www.luckygua.cn" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="官方视频号名称" name="wx_channels_name">
                <Input placeholder="幸运呱呱哒" />
              </Form.Item>
            </Col>
            <Col span={8}>
              <Form.Item label="官方视频号 ID" name="wx_channels_id">
                <Input placeholder="sph..." />
              </Form.Item>
            </Col>
          </Row>

          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="ICP 备案号" name="icp_license">
                <Input placeholder="粤ICP备..." />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="官方微信公众号" name="wx_official_account">
                <Input placeholder="后续注册认证后填写" />
              </Form.Item>
            </Col>
          </Row>

          <Form.Item label="经营范围" name="business_scope">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item label="备注" name="notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 上传证件附件 Modal */}
      <Modal
        open={docModalOpen}
        title="上传公司证件（私密入库 · 受经分鉴权保护）"
        confirmLoading={uploadingDoc}
        onCancel={() => setDocModalOpen(false)}
        onOk={() => void handleUploadDoc()}
        okText="上传入库"
      >
        <Form form={docForm} layout="vertical">
          <Form.Item label="证件类型" name="doc_type" rules={[{ required: true }]}>
            <Select
              options={Object.entries(COMPANY_DOC_TYPE_LABELS).map(([k, v]) => ({
                value: k,
                label: v,
              }))}
            />
          </Form.Item>
          <Form.Item
            label="证件标题"
            name="title"
            rules={[{ required: true, message: '请输入证件标题' }]}
          >
            <Input placeholder="例如：营业执照（副本高清原件）" />
          </Form.Item>
          <Form.Item label="选择图片或 PDF（≤ 9.5MB）">
            <Upload {...uploadProps}>
              <Button icon={<UploadOutlined />}>
                {pendingFileName ? `已选：${pendingFileName}（点此重选）` : '选择本地证件文件'}
              </Button>
            </Upload>
          </Form.Item>
          <Form.Item label="本机归档路径备注（可选）" name="local_source_path">
            <Input placeholder="例如：~/Documents/幸运呱/公司资质/证件/营业执照-副本.jpg" />
          </Form.Item>
          <Form.Item label="说明备注（可选）" name="notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 高清证件预览 Modal */}
      <Modal
        open={Boolean(previewDoc)}
        title={previewDoc ? `${previewDoc.title}（${previewDoc.file_name}）` : ''}
        width={920}
        footer={
          previewDoc ? (
            <Space>
              <a
                href={publicPath(`/api/company/documents/${previewDoc.id}/raw?download=1`)}
                download={previewDoc.file_name}
              >
                <Button type="primary" icon={<DownloadOutlined />}>
                  下载原件
                </Button>
              </a>
              <Button onClick={() => setPreviewDoc(null)}>关闭</Button>
            </Space>
          ) : null
        }
        onCancel={() => setPreviewDoc(null)}
      >
        {previewDoc &&
          (previewDoc.mime_type.startsWith('image/') ? (
            <div style={{ textAlign: 'center', maxHeight: '72vh', overflow: 'auto' }}>
              <img
                src={publicPath(`/api/company/documents/${previewDoc.id}/raw`)}
                alt={previewDoc.title}
                style={{ maxWidth: '100%', borderRadius: 8 }}
              />
            </div>
          ) : (
            <iframe
              title={previewDoc.title}
              src={publicPath(`/api/company/documents/${previewDoc.id}/raw`)}
              style={{ width: '100%', height: '70vh', border: 'none' }}
            />
          ))}
      </Modal>

      {/* 平台认证记录 Modal */}
      <Modal
        open={certModalOpen}
        title={editingCertId ? '编辑平台认证记录' : '新增平台认证记录'}
        onCancel={() => setCertModalOpen(false)}
        onOk={() => void handleSaveCert()}
      >
        <Form form={certForm} layout="vertical">
          <Form.Item label="平台 / 渠道" name="platform" rules={[{ required: true }]}>
            <Input placeholder="例如：微信视频号 / 微信开放平台 / 抖音开放平台" />
          </Form.Item>
          <Form.Item label="账号 / 资产名称" name="account_name" rules={[{ required: true }]}>
            <Input placeholder="例如：幸运呱呱哒" />
          </Form.Item>
          <Form.Item label="账号 ID / 域名" name="account_id">
            <Input placeholder="例如：sphOsXkiJye4oqG" />
          </Form.Item>
          <Form.Item label="状态" name="status" rules={[{ required: true }]}>
            <Select
              options={Object.entries(PLATFORM_CERT_STATUS_META).map(([k, v]) => ({
                value: k,
                label: v.label,
              }))}
            />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item label="认证日期" name="verified_at">
                <Input placeholder="2026-12-12" />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item label="到期日期" name="expires_at">
                <Input placeholder="2027-12-12" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="备注" name="notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      {/* 软著记录 Modal */}
      <Modal
        open={scModalOpen}
        title={editingScId ? '编辑软著记录' : '新增软著记录'}
        onCancel={() => setScModalOpen(false)}
        onOk={() => void handleSaveSc()}
      >
        <Form form={scForm} layout="vertical">
          <Form.Item label="对应游戏 / 项目" name="game_name" rules={[{ required: true }]}>
            <Input placeholder="例如：花花妙屋" />
          </Form.Item>
          <Form.Item label="软著全称 / 简称" name="software_name" rules={[{ required: true }]}>
            <Input placeholder="例如：花花妙屋游戏软件 V1.0" />
          </Form.Item>
          <Form.Item label="登记号（选填）" name="reg_no">
            <Input placeholder="例如：2026SR..." />
          </Form.Item>
          <Form.Item label="状态" name="status" rules={[{ required: true }]}>
            <Select
              options={[
                { value: 'registered', label: '已下证' },
                { value: 'updating', label: '变更中' },
                { value: 'applying', label: '办理中' },
              ]}
            />
          </Form.Item>
          <Form.Item label="本地归档文件名" name="file_hint">
            <Input placeholder="例如：~/Documents/幸运呱/软著/花花妙屋.pdf" />
          </Form.Item>
          <Form.Item label="备注" name="notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
