const MAX_CHARS = 32_768;
const MAX_LINES = 400;

/** 只截取 SDK 已执行结果；标准补丁和带行号的 SDK 显示文本不能混用解析器。 */
export function piDiffPreview(details: any): {
  diff: string; diffFormat: "unified" | "text"; diffTruncated: boolean;
} {
  const patch = typeof details?.patch === "string" ? details.patch : "";
  const source = patch || (typeof details?.diff === "string" ? details.diff : "");
  let end = Math.min(source.length, MAX_CHARS);
  let lines = 0;
  // 不 split 完整大字符串：扫描范围固定在预览预算内。
  for (let i = 0; i < end; i++) {
    if (source[i] === "\n" && ++lines >= MAX_LINES) { end = i; break; }
  }
  if (end < source.length && end > 0 && /[\uD800-\uDBFF]/.test(source[end - 1])) end--;
  return { diff: source.slice(0, end), diffFormat: patch ? "unified" : "text", diffTruncated: end < source.length };
}

/** 受支持的补丁上限内线性计数，不 split 大正文，也不把文件头当增删行。 */
export function piDiffCounts(details: any): { insertions?: number; deletions?: number } {
  const patch = details?.patch;
  if (typeof patch !== 'string' || patch.length > 4 * 1024 * 1024 || Buffer.byteLength(patch) > 4 * 1024 * 1024) return {};
  let insertions = 0, deletions = 0, inHunk = false;
  for (let start = 0; start < patch.length;) {
    const newline = patch.indexOf('\n', start);
    const end = newline < 0 ? patch.length : newline;
    if (patch.startsWith('diff --git ', start)) inHunk = false;
    else if (patch.startsWith('@@ ', start)) inHunk = true;
    else if (inHunk && patch[start] === '+') insertions++;
    else if (inHunk && patch[start] === '-') deletions++;
    start = end + 1;
  }
  return { insertions, deletions };
}
