/** AGC 的记录编号可能超出 JS 安全整数范围，必须在 JSON.parse 之前保护原始数字。 */
export function parseHuaweiJson(raw: string): Record<string, Object> {
  const parts: string[] = [];
  let cursor = 0;
  let start = 0;
  while (cursor < raw.length) {
    const char = raw[cursor];
    if (char === '"') {
      cursor++;
      while (cursor < raw.length) {
        if (raw[cursor] === '\\') { cursor += 2; continue; }
        if (raw[cursor++] === '"') break;
      }
      continue;
    }
    if (char === '-' || (char >= '0' && char <= '9')) {
      const end = cursor;
      while (cursor < raw.length && /[0-9eE+.\-]/.test(raw[cursor])) cursor++;
      const value = raw.substring(end, cursor);
      if (/^-?[1-9]\d{15,}$/.test(value) && !Number.isSafeInteger(Number(value))) {
        parts.push(raw.substring(start, end), '"' + value + '"');
        start = cursor;
      }
      continue;
    }
    cursor++;
  }
  parts.push(raw.substring(start));
  const value = JSON.parse(parts.join('')) as Record<string, Object>;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('华为服务响应无效');
  return value;
}

export function epochMillis(value: Object | undefined): number {
  if (typeof value !== 'string' && typeof value !== 'number') return 0;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric < 100000000000 ? numeric * 1000 : numeric;
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(value)) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/** 只接受接口约定的 URL 字段，不能把对象强转为 [object Object] 再拿去下载。 */
export function downloadLink(value: Object | undefined): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return '';
  const record = value as Record<string, Object>;
  for (const key of ['url', 'downloadUrl', 'newUrl']) {
    if (typeof record[key] === 'string' && String(record[key]).trim().length > 0) {
      return String(record[key]).trim();
    }
  }
  return '';
}
