export const PI_PREVIEW_CHARS = 32_768;
export const PI_CONTENT_MAX_BYTES = 4 * 1024 * 1024;

export function piTextPrefix(value: string, limit: number): string {
  let end = Math.min(value.length, Math.max(0, limit));
  if (end < value.length && end > 0 && /[\uD800-\uDBFF]/.test(value[end - 1])) end--;
  return value.slice(0, end);
}

/** 仅采集可展示正文，图片、签名和其他 SDK 内部字段不能进入会话流。 */
export function piTextSnapshot(value: unknown, limit = PI_PREVIEW_CHARS, type = 'text') {
  let text = '', totalChars = 0;
  const add = (part: unknown) => {
    if (typeof part !== 'string') return;
    totalChars += part.length;
    if (text.length < limit) text += part.slice(0, limit - text.length);
  };
  if (typeof value === 'string') add(value);
  else if (Array.isArray(value)) {
    for (const block of value) if (block?.type === type) add(type === 'thinking' ? block.thinking : block.text);
  }
  if (text.length < totalChars && /[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
  return { text, totalChars, truncated: totalChars > text.length };
}
