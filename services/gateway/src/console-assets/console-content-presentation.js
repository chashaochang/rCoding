// 列表只处理已有摘要的有界副本；完整结果和复制原文不经过此函数。
export function plainTextSummary(value, limit = 240) {
  const max = Math.max(1, Math.min(500, Number.isFinite(limit) ? Math.floor(limit) : 240));
  const text = String(value ?? '').slice(0, 4096)
    .replace(/```[^\n]*\n?|```/g, ' ')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>\n]{1,300}>/g, '')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/gm, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .replace(/\s+/g, ' ').trim();
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
}

export function dailyCronTime(expression) {
  const parts = /^(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*$/.exec(String(expression || '').trim());
  if (!parts || Number(parts[1]) > 59 || Number(parts[2]) > 23) return '';
  return `${parts[2].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
}
