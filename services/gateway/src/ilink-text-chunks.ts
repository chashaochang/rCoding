// 官方适配器采用 4000 字符；这里按 UTF-8 字节收紧，中文和 emoji 同样留在上限内。
export const ILINK_TEXT_CHUNK_BYTES = 4_000;
export const MAX_ILINK_CONTENT_BYTES = 64 * 1024;
const PREFIX_BUDGET_BYTES = 32;

export function splitIlinkText(text: string): string[] {
  const totalBytes = Buffer.byteLength(text, "utf8");
  if (totalBytes > MAX_ILINK_CONTENT_BYTES) throw new Error("ilink_message_too_long");
  if (totalBytes <= ILINK_TEXT_CHUNK_BYTES) return [text];
  const budget = ILINK_TEXT_CHUNK_BYTES - PREFIX_BUDGET_BYTES;
  const chunks: string[] = [];
  let current = "";
  let bytes = 0;
  // 不拆开 emoji 组合、代理对和组合音标；边界空白随正文保留。
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)) {
    const size = Buffer.byteLength(segment, "utf8");
    if (size > budget) throw new Error("ilink_message_too_long");
    if (bytes + size > budget) {
      const newline = current.lastIndexOf("\n") + 1;
      const end = newline > current.length / 2 ? newline : current.length;
      chunks.push(current.slice(0, end));
      current = current.slice(end);
      bytes = Buffer.byteLength(current, "utf8");
    }
    current += segment;
    bytes += size;
  }
  if (current) chunks.push(current);
  return chunks.map((chunk, index) => `[${index + 1}/${chunks.length}]\n${chunk}`);
}
