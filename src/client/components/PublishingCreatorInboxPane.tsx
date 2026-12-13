import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Empty,
  Input,
  Select,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
} from 'antd';
import {
  CopyOutlined,
  LinkOutlined,
  ReloadOutlined,
  RobotOutlined,
  SendOutlined,
  WechatOutlined,
} from '@ant-design/icons';

import {
  PUBLISHER_PLATFORM_META,
  type CreatorAiIntent,
  type CreatorMessagesResponse,
  type CreatorOutreachMessage,
  type CreatorOutreachRecord,
  type CreatorOutreachStatus,
} from '../../shared/publishing';
import { fetchJson } from '../fetchJson';

const { Text } = Typography;

const INTENT_META: Record<Exclude<CreatorAiIntent, ''>, { label: string; color: string }> = {
  high_intent: { label: '高意向', color: 'green' },
  asking_fee: { label: '问报价', color: 'gold' },
  declined: { label: '暂婉拒', color: 'red' },
  auto_reply: { label: '自动回复', color: 'default' },
  neutral: { label: '待跟进', color: 'blue' },
};

const STATUS_OPTIONS: Array<{ value: CreatorOutreachStatus; label: string }> = [
  { value: 'queued', label: '待破冰' },
  { value: 'contacted', label: '已发私信' },
  { value: 'replied', label: '对方已回' },
  { value: 'kit_sent', label: '已发合作页' },
  { value: 'published', label: '已出片' },
  { value: 'declined', label: '暂不合作' },
];

function formatShortTime(ts?: number | null): string {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diffMin = Math.floor((now.getTime() - d.getTime()) / 60_000);
  if (diffMin < 1) return '刚刚';
  if (diffMin < 60) return `${diffMin}分钟前`;
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (isToday) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function formatFans(n: number): string {
  if (!n) return '';
  return n >= 10000 ? `${(n / 10000).toFixed(1)}万粉` : `${n}粉`;
}

interface Props {
  creators: CreatorOutreachRecord[];
  bdWechat: string;
  initialCreatorId?: number | null;
  onRefreshAll: () => Promise<void>;
  onStatusChange: (row: CreatorOutreachRecord, nextStatus: CreatorOutreachStatus) => Promise<void>;
}

export function PublishingCreatorInboxPane({
  creators,
  bdWechat,
  initialCreatorId,
  onRefreshAll,
  onStatusChange,
}: Props) {
  const [threadFilter, setThreadFilter] = useState<'all' | 'unread' | 'high'>('all');
  const [activeId, setActiveId] = useState<number | null>(initialCreatorId ?? null);
  const [loadingMsgs, setLoadingMsgs] = useState(false);
  const [activeCreator, setActiveCreator] = useState<CreatorOutreachRecord | null>(null);
  const [messages, setMessages] = useState<CreatorOutreachMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [genAi, setGenAi] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  // Threads that have any real conversation, sent DM, queued DM, or inbound reply
  const threads = useMemo(() => {
    const activeThreads = creators.filter(
      (c) =>
        Boolean(c.last_message_at) ||
        Boolean(c.last_message_preview) ||
        c.unread_count > 0 ||
        c.dm_job_status === 'sent' ||
        c.dm_job_status === 'queued' ||
        c.dm_job_status === 'sending' ||
        c.status === 'replied' ||
        c.status === 'contacted' ||
        c.status === 'kit_sent' ||
        c.status === 'published',
    );
    const filtered = activeThreads.filter((c) => {
      if (threadFilter === 'unread') return c.unread_count > 0 || c.last_message_direction === 'inbound';
      if (threadFilter === 'high') return c.ai_intent === 'high_intent' || c.ai_intent === 'asking_fee' || c.status === 'replied';
      return true;
    });
    return filtered.sort((a, b) => {
      if ((b.unread_count > 0 ? 1 : 0) !== (a.unread_count > 0 ? 1 : 0)) {
        return (b.unread_count > 0 ? 1 : 0) - (a.unread_count > 0 ? 1 : 0);
      }
      return (b.last_message_at || b.updated_at || 0) - (a.last_message_at || a.updated_at || 0);
    });
  }, [creators, threadFilter]);

  useEffect(() => {
    if (initialCreatorId) {
      setActiveId(initialCreatorId);
    }
  }, [initialCreatorId]);

  useEffect(() => {
    if (!activeId && threads.length > 0) {
      setActiveId(threads[0].id);
    }
  }, [activeId, threads]);

  const loadThread = useCallback(async (id: number, markRead = true) => {
    setLoadingMsgs(true);
    try {
      const res = await fetchJson<CreatorMessagesResponse>(
        `/api/publishing/cps/outreach/${id}/messages?mark_read=${markRead ? '1' : '0'}`,
      );
      setActiveCreator(res.creator);
      setMessages(res.messages || []);
      if (markRead) {
        void onRefreshAll();
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载对话记录失败');
    } finally {
      setLoadingMsgs(false);
    }
  }, [onRefreshAll]);

  useEffect(() => {
    if (activeId) {
      void loadThread(activeId, true);
    } else {
      setActiveCreator(null);
      setMessages([]);
    }
  }, [activeId, loadThread]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  const handleSendReply = async (textOverride?: string) => {
    if (!activeCreator) return;
    const text = (textOverride ?? draft).trim();
    if (!text) return;
    setSending(true);
    try {
      const res = await fetchJson<{ ok: boolean; error?: string }>(
        `/api/publishing/cps/outreach/${activeCreator.id}/reply`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ content: text }),
        },
      );
      if (!res.ok) throw new Error(res.error || '发送失败');
      setDraft('');
      message.success('已加入发送队列，本机执行器将在数秒内送达');
      await loadThread(activeCreator.id, false);
      await onRefreshAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '发送失败');
    } finally {
      setSending(false);
    }
  };

  const handleGenerateAiDraft = async () => {
    if (!activeCreator) return;
    setGenAi(true);
    try {
      const res = await fetchJson<{ ok: boolean; creator?: CreatorOutreachRecord; error?: string }>(
        `/api/publishing/cps/outreach/${activeCreator.id}/ai-draft`,
        { method: 'POST' },
      );
      if (!res.ok || !res.creator) throw new Error(res.error || '生成失败');
      setActiveCreator(res.creator);
      if (res.creator.ai_draft_reply) {
        setDraft(res.creator.ai_draft_reply);
        message.success('已根据对话生成真人回复草稿');
      }
      await onRefreshAll();
    } catch (err) {
      message.error(err instanceof Error ? err.message : 'AI 起草失败');
    } finally {
      setGenAi(false);
    }
  };

  const quickReplies = useMemo(() => {
    if (!activeCreator) return [];
    const rate =
      activeCreator.target_game_key === 'jiancai'
        ? '40% 注册 + 30% 回流'
        : activeCreator.target_game_key === 'hotpot'
          ? '35% 注册 + 15% 回流'
          : '官方顶格 45% 注册 + 45% 30天回流';
    return [
      {
        label: '发合作页素材',
        text: `《${activeCreator.target_display_name}》的干净实机录屏和截图都放这里了，直接就能下：${activeCreator.kit_url}`,
      },
      {
        label: `约加微信 ${bdWechat}`,
        text: `方便的话加下我商务微信 ${bdWechat}，通过后把常用素材包和详细挂载步骤发你～`,
      },
      {
        label: '说明结算比例',
        text: `微信视频号「变现任务中心」搜《${activeCreator.target_display_name}》直挂就行，现在线上实设 ${rate}，0 押金微信次日自动结算。`,
      },
      {
        label: '回应保底/报价',
        text: `我们主力走高比例官方纯 CPS（0 押金自动结算），暂不走固定坑位费；如果你单条能跑起量，加我微信 ${bdWechat} 可以聊额外阶梯激励。`,
      },
    ];
  }, [activeCreator, bdWechat]);

  const canReplyInApp = Boolean(
    activeCreator && (activeCreator.platform === 'bilibili' || activeCreator.platform === 'douyin') && activeCreator.can_direct_dm,
  );

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(270px, 330px) minmax(0, 1fr)',
        gap: 12,
        minHeight: 540,
      }}
    >
      {/* 左栏：极简会话列表 */}
      <div
        style={{
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: 12,
          background: 'rgba(15, 23, 42, 0.55)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '10px 12px',
            borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <Space size={4}>
            {[
              { k: 'all', label: '全部' },
              { k: 'unread', label: '有回复' },
              { k: 'high', label: '高意向' },
            ].map((item) => (
              <Button
                key={item.k}
                size="small"
                type={threadFilter === item.k ? 'primary' : 'text'}
                onClick={() => setThreadFilter(item.k as typeof threadFilter)}
              >
                {item.label}
              </Button>
            ))}
          </Space>
          <Tooltip title="刷新最新收件箱消息（本机每 3 分钟自动同步 B站/抖音）">
            <Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => void onRefreshAll()} />
          </Tooltip>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', maxHeight: 520 }}>
          {threads.length === 0 ? (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无会话，去「达人名单」选几位点发私信即可开启"
              style={{ marginTop: 64 }}
            />
          ) : (
            threads.map((t) => {
              const selected = t.id === activeId;
              const pm = PUBLISHER_PLATFORM_META[t.platform];
              const intentInfo = t.ai_intent ? INTENT_META[t.ai_intent] : null;
              return (
                <div
                  key={t.id}
                  onClick={() => setActiveId(t.id)}
                  style={{
                    padding: '11px 12px',
                    cursor: 'pointer',
                    borderBottom: '1px solid rgba(148, 163, 184, 0.1)',
                    background: selected ? 'rgba(56, 189, 248, 0.14)' : 'transparent',
                    transition: 'background 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <Space size={5} style={{ minWidth: 0 }}>
                      <Badge dot={t.unread_count > 0} offset={[-2, 2]}>
                        <Tag color={pm?.tagColor || 'blue'} style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 5px' }}>
                          {pm?.shortLabel || t.platform}
                        </Tag>
                      </Badge>
                      <Text strong ellipsis style={{ maxWidth: 130, fontSize: 13 }}>
                        {t.creator_name}
                      </Text>
                    </Space>
                    <Text type="secondary" style={{ fontSize: 11, flexShrink: 0 }}>
                      {formatShortTime(t.last_message_at || t.dm_sent_at || t.updated_at)}
                    </Text>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 5 }}>
                    <Text
                      type={t.unread_count > 0 ? undefined : 'secondary'}
                      ellipsis
                      style={{ fontSize: 12, flex: 1, fontWeight: t.unread_count > 0 ? 600 : 400 }}
                    >
                      {t.last_message_direction === 'inbound' ? '对方: ' : t.last_message_preview ? '我: ' : ''}
                      {t.last_message_preview ||
                        (t.dm_job_status === 'queued'
                          ? '首轮私信排队发送中…'
                          : t.dm_job_status === 'sent'
                            ? '首轮私信已发出，等待回复'
                            : '点击查看沟通详情')}
                    </Text>
                    {intentInfo && (
                      <Tag color={intentInfo.color} style={{ margin: 0, fontSize: 10, lineHeight: '16px', padding: '0 5px' }}>
                        {intentInfo.label}
                      </Tag>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 右栏：清爽双向聊天气泡 + AI 一键起草回复 */}
      <div
        style={{
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: 12,
          background: 'rgba(15, 23, 42, 0.48)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
        }}
      >
        {!activeCreator ? (
          <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Empty description="选择左侧任意达人查看双向沟通记录" />
          </div>
        ) : (
          <>
            {/* 会话顶栏：只留最核心信息 */}
            <div
              style={{
                padding: '10px 14px',
                borderBottom: '1px solid rgba(148, 163, 184, 0.16)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
              }}
            >
              <Space size={8} wrap>
                <Text strong style={{ fontSize: 14 }}>{activeCreator.creator_name}</Text>
                {activeCreator.follower_count > 0 && (
                  <Tag style={{ margin: 0, fontSize: 11 }}>{formatFans(activeCreator.follower_count)}</Tag>
                )}
                <Tag color="geekblue" style={{ margin: 0, fontSize: 11 }}>
                  {activeCreator.target_display_name}
                </Tag>
                {activeCreator.profile_url && (
                  <a href={activeCreator.profile_url} target="_blank" rel="noopener noreferrer" style={{ fontSize: 12 }}>
                    <LinkOutlined /> 主页
                  </a>
                )}
                {activeCreator.contact_wechat && (
                  <Tag
                    color="green"
                    icon={<WechatOutlined />}
                    style={{ margin: 0, cursor: 'pointer', fontFamily: 'monospace' }}
                    onClick={() => {
                      void navigator.clipboard?.writeText(activeCreator.contact_wechat);
                      message.success(`已复制微信号：${activeCreator.contact_wechat}`);
                    }}
                  >
                    {activeCreator.contact_wechat}
                  </Tag>
                )}
              </Space>
              <Space size={6}>
                <Select
                  size="small"
                  value={activeCreator.status}
                  style={{ width: 112 }}
                  options={STATUS_OPTIONS}
                  onChange={(v) => void onStatusChange(activeCreator, v as CreatorOutreachStatus)}
                />
                <Button
                  size="small"
                  icon={<ReloadOutlined />}
                  loading={loadingMsgs}
                  onClick={() => void loadThread(activeCreator.id, false)}
                />
              </Space>
            </div>

            {/* 聊天记录时间线 */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px', maxHeight: 330 }}>
              {loadingMsgs && messages.length === 0 ? (
                <div style={{ textAlign: 'center', padding: 40 }}><Spin /></div>
              ) : messages.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="本机执行器每 3 分钟自动同步站内聊天记录，或直接在下方发消息"
                />
              ) : (
                <Space direction="vertical" size={10} style={{ width: '100%' }}>
                  {messages.map((m) => {
                    const isOut = m.direction === 'outbound';
                    return (
                      <div
                        key={m.id}
                        style={{
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: isOut ? 'flex-end' : 'flex-start',
                        }}
                      >
                        <div
                          style={{
                            maxWidth: '78%',
                            padding: '9px 13px',
                            borderRadius: isOut ? '12px 12px 3px 12px' : '12px 12px 12px 3px',
                            background: isOut ? 'rgba(16, 185, 129, 0.2)' : 'rgba(51, 65, 85, 0.85)',
                            border: isOut
                              ? '1px solid rgba(16, 185, 129, 0.35)'
                              : '1px solid rgba(148, 163, 184, 0.25)',
                            fontSize: 13,
                            lineHeight: 1.55,
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                        >
                          {m.content}
                        </div>
                        <Space size={6} style={{ marginTop: 3, fontSize: 11 }}>
                          <Text type="secondary">{formatShortTime(m.sent_at)}</Text>
                          {isOut && m.send_status === 'queued' && <Tag color="gold" style={{ margin: 0, fontSize: 10 }}>等待送达</Tag>}
                          {isOut && m.send_status === 'sending' && <Tag color="processing" style={{ margin: 0, fontSize: 10 }}>发送中</Tag>}
                          {isOut && m.send_status === 'failed' && (
                            <Tooltip title={m.send_error}>
                              <Tag color="error" style={{ margin: 0, fontSize: 10 }}>发送失败</Tag>
                            </Tooltip>
                          )}
                        </Space>
                      </div>
                    );
                  })}
                  <div ref={bottomRef} />
                </Space>
              )}
            </div>

            {/* AI 意向判定 & 一键草稿建议条 */}
            {(activeCreator.ai_draft_reply || activeCreator.ai_intent_reason) && (
              <div
                style={{
                  margin: '0 14px 8px',
                  padding: '8px 12px',
                  borderRadius: 10,
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Space size={6}>
                    <RobotOutlined style={{ color: '#38bdf8' }} />
                    <Text style={{ fontSize: 12, fontWeight: 600 }}>AI 沟通建议</Text>
                    {activeCreator.ai_intent && INTENT_META[activeCreator.ai_intent] && (
                      <Tag color={INTENT_META[activeCreator.ai_intent].color} style={{ margin: 0, fontSize: 11 }}>
                        {INTENT_META[activeCreator.ai_intent].label}
                      </Tag>
                    )}
                    {activeCreator.ai_intent_reason && (
                      <Text type="secondary" style={{ fontSize: 11 }}>{activeCreator.ai_intent_reason}</Text>
                    )}
                  </Space>
                  {activeCreator.ai_draft_reply && (
                    <Space size={4}>
                      <Button size="small" onClick={() => setDraft(activeCreator.ai_draft_reply)}>
                        填入编辑
                      </Button>
                      {canReplyInApp && (
                        <Button
                          size="small"
                          type="primary"
                          loading={sending}
                          onClick={() => void handleSendReply(activeCreator.ai_draft_reply)}
                        >
                          一键直接发
                        </Button>
                      )}
                    </Space>
                  )}
                </div>
                {activeCreator.ai_draft_reply && (
                  <Text style={{ fontSize: 12, color: '#cbd5e1' }}>{activeCreator.ai_draft_reply}</Text>
                )}
              </div>
            )}

            {/* 底部快捷话术 + 回复输入栏 */}
            <div style={{ padding: '10px 14px', borderTop: '1px solid rgba(148, 163, 184, 0.16)' }}>
              <Space wrap size={5} style={{ marginBottom: 8 }}>
                {quickReplies.map((q) => (
                  <Button key={q.label} size="small" onClick={() => setDraft(q.text)} style={{ fontSize: 11 }}>
                    {q.label}
                  </Button>
                ))}
                <Button
                  size="small"
                  icon={<RobotOutlined />}
                  loading={genAi}
                  onClick={() => void handleGenerateAiDraft()}
                  style={{ fontSize: 11 }}
                >
                  AI 起草回复
                </Button>
              </Space>

              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
                <Input.TextArea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  autoSize={{ minRows: 2, maxRows: 4 }}
                  placeholder={
                    canReplyInApp
                      ? `直接输入回复内容，按 ⌘+Enter 或点右侧发送（经本机执行器直接发给 ${activeCreator.creator_name}）`
                      : '该平台不支持网页自动发消息，可点上方快捷话术复制后去微信发送'
                  }
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canReplyInApp) {
                      e.preventDefault();
                      void handleSendReply();
                    }
                  }}
                />
                {canReplyInApp ? (
                  <Button
                    type="primary"
                    icon={<SendOutlined />}
                    loading={sending}
                    disabled={!draft.trim()}
                    onClick={() => void handleSendReply()}
                    style={{ height: 52 }}
                  >
                    发送
                  </Button>
                ) : (
                  <Button
                    icon={<CopyOutlined />}
                    disabled={!draft.trim()}
                    onClick={() => {
                      void navigator.clipboard?.writeText(draft);
                      message.success('已复制回复内容');
                    }}
                    style={{ height: 52 }}
                  >
                    复制
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
