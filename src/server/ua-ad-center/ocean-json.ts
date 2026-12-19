/**
 * 巨量引擎 OpenAPI v3.0 19 位 int64 ID 无损 JSON 编解码工具。
 *
 * 背景：巨量引擎 `instance_id`（如 7697505441156251674）、`project_id`、`promotion_id`、
 * `asset_id` 均为 19 位无符号整型，超出 JS `Number.MAX_SAFE_INTEGER`（16 位 9007199254740991）。
 * 直接 `JSON.parse` 或 `Number(id)` 会把末 3 位舍入成 `000`，导致小游戏建单失败与紧急停投失效。
 */

const OCEAN_INT64_KEY_PATTERN =
  /"(instance_id|project_id|promotion_id|cdp_project_id|cdp_promotion_id|asset_id|advertiser_id|material_id|campaign_id|ad_id|id)"\s*:\s*(\d{16,20})(?=\s*[,}\]])/g;

const OCEAN_INT64_ARRAY_KEY_PATTERN =
  /"(ids|project_ids|promotion_ids|asset_ids|instance_ids|advertiser_ids)"\s*:\s*\[([^\]]*)\]/g;

const OCEAN_INT64_OUTBOUND_KEYS = new Set([
  'instance_id',
  'project_id',
  'promotion_id',
  'cdp_project_id',
  'cdp_promotion_id',
  'asset_id',
  'advertiser_id',
  'material_id',
  'campaign_id',
  'ad_id',
  'ids',
  'project_ids',
  'promotion_ids',
  'asset_ids',
  'instance_ids',
  'advertiser_ids',
]);

const RAW_INT64_PREFIX = '__OCEAN_RAW_INT64_';
const RAW_INT64_SUFFIX = '__';

/**
 * 无损解析巨量引擎响应 JSON：将所有 16~20 位关键 ID 字段及 ID 数组元素先转为字符串再解析，彻底避免精度丢失。
 */
export function parseOceanJson<T = Record<string, unknown>>(text: string): T {
  const safeText = String(text || '')
    .replace(OCEAN_INT64_KEY_PATTERN, '"$1":"$2"')
    .replace(OCEAN_INT64_ARRAY_KEY_PATTERN, (_m, key: string, inner: string) => {
      const quoted = inner.replace(/(^|,|\s)(\d{16,20})(?=\s*(?:,|$))/g, '$1"$2"');
      return `"${key}":[${quoted}]`;
    });
  return JSON.parse(safeText) as T;
}

function tagOutboundInt64Values(value: unknown, parentKey?: string): unknown {
  if (typeof value === 'string') {
    if (parentKey && OCEAN_INT64_OUTBOUND_KEYS.has(parentKey) && /^\d{10,20}$/.test(value.trim())) {
      return `${RAW_INT64_PREFIX}${value.trim()}${RAW_INT64_SUFFIX}`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => tagOutboundInt64Values(item, parentKey));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = tagOutboundInt64Values(v, k);
    }
    return out;
  }
  return value;
}

/**
 * 无损序列化巨量引擎请求 JSON：对 int64 ID 字段（无论传入 19 位字符串还是数字）输出原始无引号整型 JSON，
 * 既避免 JS Number 精度截断，又 100% 满足巨量 Go/Thrift 后端强类型 int64 校验。
 */
export function stringifyOceanJson(payload: unknown): string {
  const tagged = tagOutboundInt64Values(payload);
  return JSON.stringify(tagged).replace(
    new RegExp(`"${RAW_INT64_PREFIX}(\\d{10,20})${RAW_INT64_SUFFIX}"`, 'g'),
    '$1',
  );
}
