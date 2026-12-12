import type { FeedbackDeviceInfo } from '../shared/player-feedback';

/** 反馈自由文本也可能包含联系方式。不要把微信返回的原始用户资料或附件带入分诊。 */
export function redactFeedbackText(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, 12000)
    .replace(/https?:\/\/\S+/gi, '[链接]')
    .replace(/[\w.+-]{1,64}@[\w.-]{1,255}\.[a-z]{2,}/gi, '[邮箱]')
    .replace(/(?:微信号?|微訊|手机号?|电话|联系我|qq|vx|wx|open_?id|union_?id|access_token|appsecret)\s*[:：=]?\s*[\w.+@-]{4,}/gi, '[已脱敏]')
    .replace(/(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}|\d{7,}[Xx]?/g, '[号码]')
    .replace(/[a-zA-Z0-9_-]{24,}/g, '[标识]');
}

export function feedbackDeviceInfo(value: unknown): FeedbackDeviceInfo | null {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const aliases: Record<string, unknown> = { wechatVersion: raw.version, sdkVersion: raw.SDKVersion };
  const device: FeedbackDeviceInfo = {};
  for (const key of ['brand', 'model', 'system', 'platform', 'cpuType', 'wechatVersion', 'sdkVersion'] as const) {
    const text = redactFeedbackText(raw[key] ?? aliases[key]);
    if (text) device[key] = text.slice(0, 64);
  }
  for (const key of ['memorySize', 'benchmarkLevel'] as const) {
    const n = raw[key];
    if (typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1_000_000) device[key] = n;
  }
  return Object.keys(device).length ? device : null;
}
