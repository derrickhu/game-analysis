import { useState } from 'react';
import { Button, Col, Row, Space, Tag, Tooltip } from 'antd';
import {
  AlertOutlined,
  BarChartOutlined,
  CompassOutlined,
  DownOutlined,
  FireOutlined,
  RiseOutlined,
  UpOutlined,
} from '@ant-design/icons';

import { PUBLISHER_PLATFORM_META, type PublisherPlatform } from '../../shared/publishing';
import type {
  ContentPipelineAnalytics,
  HookDirectionInsightRow,
  NextContentDirective,
} from '../../shared/publishing-content-analytics';

const PLATFORM_ACCENT: Record<PublisherPlatform, string> = {
  wx_channels: '#22c55e',
  douyin: '#a855f7',
  kuaishou: '#ff4906',
  xiaohongshu: '#fb7185',
  bilibili: '#38bdf8',
};

function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 100_000) return `${(n / 10_000).toFixed(1)}w`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(2)}w`;
  return n.toLocaleString();
}

function fmtPct(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return `${(v * 100).toFixed(v >= 0.1 ? 1 : 2)}%`;
}

function verdictStyle(verdict: HookDirectionInsightRow['verdict']): {
  bg: string;
  border: string;
  color: string;
} {
  if (verdict === 'scale') {
    return { bg: 'rgba(16, 185, 129, 0.16)', border: 'rgba(52, 211, 153, 0.45)', color: '#34d399' };
  }
  if (verdict === 'iterate') {
    return { bg: 'rgba(56, 189, 248, 0.15)', border: 'rgba(56, 189, 248, 0.42)', color: '#38bdf8' };
  }
  if (verdict === 'caution') {
    return { bg: 'rgba(245, 158, 11, 0.16)', border: 'rgba(251, 191, 36, 0.45)', color: '#fbbf24' };
  }
  return { bg: 'rgba(100, 116, 139, 0.18)', border: 'rgba(148, 163, 184, 0.32)', color: '#cbd5e1' };
}

function directiveStyle(d: NextContentDirective): {
  bg: string;
  border: string;
  badgeBg: string;
  badgeColor: string;
  icon: string;
} {
  if (d.kind === 'alert') {
    return {
      bg: 'linear-gradient(145deg, rgba(120, 53, 15, 0.34), rgba(30, 20, 24, 0.92))',
      border: 'rgba(251, 191, 36, 0.5)',
      badgeBg: 'rgba(245, 158, 11, 0.22)',
      badgeColor: '#fcd34d',
      icon: '⚠️',
    };
  }
  if (d.kind === 'scale') {
    return {
      bg: 'linear-gradient(145deg, rgba(6, 78, 59, 0.34), rgba(13, 24, 42, 0.94))',
      border: 'rgba(52, 211, 153, 0.45)',
      badgeBg: 'rgba(16, 185, 129, 0.22)',
      badgeColor: '#6ee7b7',
      icon: '🔥',
    };
  }
  if (d.kind === 'platform_fit') {
    return {
      bg: 'linear-gradient(145deg, rgba(12, 74, 110, 0.34), rgba(13, 22, 42, 0.94))',
      border: 'rgba(56, 189, 248, 0.42)',
      badgeBg: 'rgba(56, 189, 248, 0.2)',
      badgeColor: '#7dd3fc',
      icon: '🎯',
    };
  }
  if (d.kind === 'gap') {
    return {
      bg: 'linear-gradient(145deg, rgba(88, 28, 135, 0.28), rgba(15, 22, 42, 0.94))',
      border: 'rgba(192, 132, 252, 0.4)',
      badgeBg: 'rgba(168, 85, 247, 0.2)',
      badgeColor: '#d8b4fe',
      icon: '🚀',
    };
  }
  return {
    bg: 'rgba(15, 23, 42, 0.72)',
    border: 'rgba(148, 163, 184, 0.26)',
    badgeBg: 'rgba(100, 116, 139, 0.22)',
    badgeColor: '#cbd5e1',
    icon: '🧭',
  };
}

interface Props {
  analytics: ContentPipelineAnalytics;
  activeDirectionKey: string | null;
  onSelectDirection: (key: string | null) => void;
  onFilterWarnings: () => void;
  onSortByPlays: () => void;
}

/**
 * 顶级发行复盘 × 下一批内容制作方向罗盘
 * - 严格基于真实四平台回流数据 + 口令码归因（零估算、零造数）
 * - 左：题材钩子方向表现对比（点击任意方向可一键筛选下方母片矩阵）+ 四平台单条流量偏好
 * - 右：数据驱动的下一批制作方向决策建议（含异常可见拦截、赢家方向放量、缺口补发、冷启动提示）
 */
export function ContentDirectionCompass({
  analytics,
  activeDirectionKey,
  onSelectDirection,
  onFilterWarnings,
  onSortByPlays,
}: Props) {
  const [collapsed, setCollapsed] = useState(false);

  const { totals, directionInsights, platformAffinities, directives } = analytics;
  const overallEngRate = totals.total_plays > 0 ? totals.total_engagements / totals.total_plays : null;
  const maxDirAvgPlays = Math.max(1, ...directionInsights.map((d) => d.avg_plays_per_slot));

  return (
    <div
      style={{
        borderRadius: 14,
        background: 'linear-gradient(155deg, rgba(16, 25, 48, 0.96), rgba(10, 15, 30, 0.98))',
        border: '1px solid rgba(99, 102, 241, 0.3)',
        boxShadow: '0 8px 28px rgba(2, 6, 23, 0.36)',
        overflow: 'hidden',
      }}
    >
      {/* 顶部执行摘要条 */}
      <div
        style={{
          padding: '12px 16px',
          borderBottom: collapsed ? 'none' : '1px solid rgba(148, 163, 184, 0.16)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 10,
          background: 'linear-gradient(90deg, rgba(56, 189, 248, 0.08), rgba(168, 85, 247, 0.06) 55%, transparent)',
        }}
      >
        <Space wrap size={10} align="center">
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 14,
              fontWeight: 800,
              color: '#f8fafc',
              letterSpacing: 0.2,
            }}
          >
            <CompassOutlined style={{ color: '#38bdf8', fontSize: 16 }} />
            内容表现复盘 × 下一批制作方向罗盘
          </span>
          <span
            style={{
              fontSize: 11,
              color: '#94a3b8',
              padding: '2px 8px',
              borderRadius: 999,
              background: 'rgba(15, 23, 42, 0.72)',
              border: '1px solid rgba(148, 163, 184, 0.2)',
            }}
          >
            已追踪 {totals.tracked_slots}/{totals.published_slots} 条已发作品 · 100% 实回流数据
          </span>
        </Space>

        <Space wrap size={8} align="center">
          {/* 4 枚实时 KPI 摘要药丸 */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 12,
              padding: '4px 12px',
              borderRadius: 999,
              background: 'rgba(15, 23, 42, 0.8)',
              border: '1px solid rgba(148, 163, 184, 0.2)',
              fontSize: 12,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            <span>
              <span style={{ color: '#94a3b8' }}>总播放 </span>
              <strong style={{ color: '#f8fafc', fontSize: 13 }}>{fmtCount(totals.total_plays)}</strong>
            </span>
            <span style={{ color: 'rgba(148,163,184,0.35)' }}>|</span>
            <span>
              <span style={{ color: '#94a3b8' }}>总互动 </span>
              <strong style={{ color: '#38bdf8', fontSize: 13 }}>{fmtCount(totals.total_engagements)}</strong>
              {overallEngRate !== null && (
                <span style={{ color: '#34d399', marginLeft: 4, fontWeight: 600 }}>
                  ({fmtPct(overallEngRate)})
                </span>
              )}
            </span>
            <span style={{ color: 'rgba(148,163,184,0.35)' }}>|</span>
            <span>
              <span style={{ color: '#94a3b8' }}>口令进游 </span>
              <strong style={{ color: totals.total_attributed_users > 0 ? '#34d399' : '#cbd5e1', fontSize: 13 }}>
                {totals.total_attributed_users > 0 ? `+${totals.total_attributed_users}` : '0'}
              </strong>
            </span>
          </div>

          {totals.warning_slots > 0 && (
            <Tooltip title="点击立即筛选存在可见性/限流异常的内容母片">
              <button
                type="button"
                onClick={onFilterWarnings}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '4px 10px',
                  borderRadius: 999,
                  background: 'rgba(245, 158, 11, 0.2)',
                  border: '1px solid rgba(251, 191, 36, 0.55)',
                  color: '#fcd34d',
                  fontSize: 12,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <AlertOutlined />
                异常可见 {totals.warning_slots}
              </button>
            </Tooltip>
          )}

          <Button
            size="small"
            type="text"
            icon={collapsed ? <DownOutlined /> : <UpOutlined />}
            onClick={() => setCollapsed((v) => !v)}
            style={{ color: '#94a3b8', fontSize: 12 }}
          >
            {collapsed ? '展开罗盘' : '收起'}
          </Button>
        </Space>
      </div>

      {!collapsed && (
        <div style={{ padding: 16 }}>
          <Row gutter={[16, 16]}>
            {/* 左列：题材钩子方向表现对比 + 四平台流量偏好 */}
            <Col xs={24} xl={14}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%' }}>
                {/* 1) 题材钩子方向表现榜单 */}
                <div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      marginBottom: 8,
                    }}
                  >
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#cbd5e1', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <BarChartOutlined style={{ color: '#38bdf8' }} />
                      各题材方向表现对比
                      <span style={{ fontWeight: 400, color: '#64748b' }}>（点击行可筛选下方对应母片）</span>
                    </span>
                    {activeDirectionKey && (
                      <Button
                        size="small"
                        type="link"
                        style={{ padding: 0, height: 'auto', fontSize: 12 }}
                        onClick={() => onSelectDirection(null)}
                      >
                        清除方向筛选
                      </Button>
                    )}
                  </div>

                  {directionInsights.length === 0 ? (
                    <div
                      style={{
                        padding: '18px 14px',
                        borderRadius: 10,
                        background: 'rgba(15, 23, 42, 0.5)',
                        border: '1px dashed rgba(148, 163, 184, 0.24)',
                        color: '#94a3b8',
                        fontSize: 12,
                        textAlign: 'center',
                      }}
                    >
                      暂无内容母片，新增成片并发布后将自动按题材钩子聚合各平台表现
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                      {directionInsights.map((row) => {
                        const active = activeDirectionKey === row.direction_key;
                        const vs = verdictStyle(row.verdict);
                        const barWidthPct =
                          row.tracked_slots > 0 && row.avg_plays_per_slot > 0
                            ? Math.max(8, Math.round((row.avg_plays_per_slot / maxDirAvgPlays) * 100))
                            : 0;
                        const bestPlatMeta = row.best_platform ? PUBLISHER_PLATFORM_META[row.best_platform] : null;
                        const bestPlatAccent = row.best_platform ? PLATFORM_ACCENT[row.best_platform] : '#94a3b8';

                        return (
                          <Tooltip key={row.direction_key} title={row.recommendation} placement="topLeft">
                            <button
                              type="button"
                              onClick={() => onSelectDirection(active ? null : row.direction_key)}
                              style={{
                                width: '100%',
                                textAlign: 'left',
                                padding: '9px 12px',
                                borderRadius: 10,
                                background: active
                                  ? 'linear-gradient(90deg, rgba(56, 189, 248, 0.16), rgba(30, 41, 59, 0.9))'
                                  : 'rgba(15, 23, 42, 0.68)',
                                borderTop: `1px solid ${active ? 'rgba(56, 189, 248, 0.65)' : 'rgba(148, 163, 184, 0.16)'}`,
                                borderRight: `1px solid ${active ? 'rgba(56, 189, 248, 0.65)' : 'rgba(148, 163, 184, 0.16)'}`,
                                borderBottom: `1px solid ${active ? 'rgba(56, 189, 248, 0.65)' : 'rgba(148, 163, 184, 0.16)'}`,
                                borderLeft: `3px solid ${row.color}`,
                                cursor: 'pointer',
                                transition: 'all 0.15s ease',
                              }}
                            >
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  gap: 8,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                  <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc' }}>
                                    {row.label}
                                  </span>
                                  <span style={{ fontSize: 11, color: '#94a3b8' }}>
                                    {row.piece_count} 支 · 已发 {row.published_slots} 槽
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 700,
                                      padding: '1px 7px',
                                      borderRadius: 999,
                                      background: vs.bg,
                                      border: `1px solid ${vs.border}`,
                                      color: vs.color,
                                    }}
                                  >
                                    {row.verdict_label}
                                  </span>
                                  {bestPlatMeta && (
                                    <span
                                      style={{
                                        fontSize: 10,
                                        fontWeight: 600,
                                        color: bestPlatAccent,
                                        padding: '1px 6px',
                                        borderRadius: 6,
                                        background: 'rgba(15, 23, 42, 0.85)',
                                        border: `1px solid ${bestPlatAccent}44`,
                                      }}
                                    >
                                      👑 {bestPlatMeta.shortLabel}
                                    </span>
                                  )}
                                </div>

                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 12,
                                    fontSize: 12,
                                    fontVariantNumeric: 'tabular-nums',
                                  }}
                                >
                                  <span>
                                    <span style={{ color: '#64748b' }}>总播 </span>
                                    <strong style={{ color: '#f8fafc' }}>{fmtCount(row.total_plays)}</strong>
                                  </span>
                                  <span>
                                    <span style={{ color: '#64748b' }}>均播 </span>
                                    <strong style={{ color: '#e2e8f0' }}>{fmtCount(row.avg_plays_per_slot)}</strong>
                                  </span>
                                  <span>
                                    <span style={{ color: '#64748b' }}>互动 </span>
                                    <strong
                                      style={{
                                        color:
                                          row.engagement_rate !== null && row.engagement_rate >= 0.04
                                            ? '#34d399'
                                            : '#cbd5e1',
                                      }}
                                    >
                                      {fmtPct(row.engagement_rate)}
                                    </strong>
                                  </span>
                                  {row.attributed_users > 0 && (
                                    <Tag color="success" style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                                      🎮 +{row.attributed_users}
                                    </Tag>
                                  )}
                                </div>
                              </div>

                              {/* 相对播放进度条 */}
                              <div
                                style={{
                                  marginTop: 7,
                                  height: 4,
                                  borderRadius: 999,
                                  background: 'rgba(148, 163, 184, 0.14)',
                                  overflow: 'hidden',
                                }}
                              >
                                <div
                                  style={{
                                    width: `${barWidthPct}%`,
                                    height: '100%',
                                    borderRadius: 999,
                                    background: `linear-gradient(90deg, ${row.color}, ${row.color}aa)`,
                                    transition: 'width 0.3s ease',
                                  }}
                                />
                              </div>
                            </button>
                          </Tooltip>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 2) 四平台单条表现与题材偏好速览 */}
                <div>
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#cbd5e1',
                      marginBottom: 8,
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <RiseOutlined style={{ color: '#a855f7' }} />
                    各传播渠道单条表现与题材偏好
                  </div>
                  <Row gutter={[8, 8]}>
                    {platformAffinities.map((pa) => {
                      const accent = PLATFORM_ACCENT[pa.platform];
                      return (
                        <Col xs={12} sm={6} key={pa.platform}>
                          <Tooltip title={pa.advice}>
                            <div
                              style={{
                                padding: '9px 10px',
                                borderRadius: 10,
                                background: 'rgba(15, 23, 42, 0.72)',
                                borderTop: `2.5px solid ${accent}`,
                                borderRight: `1px solid ${pa.warning_count > 0 ? 'rgba(251, 191, 36, 0.45)' : 'rgba(148, 163, 184, 0.18)'}`,
                                borderBottom: `1px solid ${pa.warning_count > 0 ? 'rgba(251, 191, 36, 0.45)' : 'rgba(148, 163, 184, 0.18)'}`,
                                borderLeft: `1px solid ${pa.warning_count > 0 ? 'rgba(251, 191, 36, 0.45)' : 'rgba(148, 163, 184, 0.18)'}`,
                                height: '100%',
                                fontVariantNumeric: 'tabular-nums',
                              }}
                            >
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <span style={{ fontSize: 12, fontWeight: 700, color: accent }}>
                                  {pa.short_label}
                                </span>
                                {pa.warning_count > 0 ? (
                                  <span style={{ fontSize: 10, fontWeight: 700, color: '#fcd34d' }}>
                                    ⚠️{pa.warning_count}异常
                                  </span>
                                ) : (
                                  <span style={{ fontSize: 10, color: '#64748b' }}>
                                    {pa.tracked_slots}/{pa.published_slots}条
                                  </span>
                                )}
                              </div>
                              <div style={{ marginTop: 5, display: 'flex', alignItems: 'baseline', gap: 4 }}>
                                <span style={{ fontSize: 17, fontWeight: 800, color: '#f8fafc', lineHeight: 1.1 }}>
                                  {pa.tracked_slots > 0 ? fmtCount(pa.avg_plays) : '—'}
                                </span>
                                <span style={{ fontSize: 10, color: '#94a3b8' }}>
                                  {pa.platform === 'xiaohongshu' ? '均阅读' : '均播/条'}
                                </span>
                              </div>
                              <div
                                style={{
                                  marginTop: 4,
                                  fontSize: 11,
                                  color: '#94a3b8',
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  gap: 4,
                                }}
                              >
                                <span>互动 {fmtPct(pa.engagement_rate)}</span>
                                {pa.attributed_users > 0 && (
                                  <span style={{ color: '#34d399', fontWeight: 700 }}>+{pa.attributed_users}人</span>
                                )}
                              </div>
                              <div
                                style={{
                                  marginTop: 4,
                                  fontSize: 10,
                                  color: pa.top_direction_label !== '待积累' ? '#e2e8f0' : '#64748b',
                                  whiteSpace: 'nowrap',
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                }}
                              >
                                偏好：{pa.top_direction_label}
                              </div>
                            </div>
                          </Tooltip>
                        </Col>
                      );
                    })}
                  </Row>
                </div>
              </div>
            </Col>

            {/* 右列：数据驱动的「下一批制作方向决策建议」 */}
            <Col xs={24} xl={10}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 9, height: '100%' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <span
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: '#cbd5e1',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    <FireOutlined style={{ color: '#f59e0b' }} />
                    下一批内容制作方向建议
                  </span>
                  {totals.total_plays > 0 && (
                    <Button
                      size="small"
                      type="link"
                      style={{ padding: 0, height: 'auto', fontSize: 11 }}
                      onClick={onSortByPlays}
                    >
                      按播放降序看赢家 →
                    </Button>
                  )}
                </div>

                {directives.map((d) => {
                  const st = directiveStyle(d);
                  return (
                    <div
                      key={d.id}
                      style={{
                        padding: '11px 13px',
                        borderRadius: 11,
                        background: st.bg,
                        border: `1px solid ${st.border}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 5,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                        <span style={{ fontSize: 13, fontWeight: 700, color: '#f8fafc', lineHeight: 1.35 }}>
                          {st.icon} {d.title}
                        </span>
                        <span
                          style={{
                            flexShrink: 0,
                            fontSize: 10,
                            fontWeight: 800,
                            padding: '1px 7px',
                            borderRadius: 999,
                            background: st.badgeBg,
                            color: st.badgeColor,
                          }}
                        >
                          {d.priority}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: '#cbd5e1', lineHeight: 1.55 }}>{d.detail}</div>
                      {d.kind === 'alert' && (
                        <div>
                          <Button
                            size="small"
                            type="link"
                            style={{ padding: 0, height: 'auto', fontSize: 12, color: '#fcd34d', fontWeight: 600 }}
                            onClick={onFilterWarnings}
                          >
                            立即定位异常母片 →
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </Col>
          </Row>
        </div>
      )}
    </div>
  );
}
