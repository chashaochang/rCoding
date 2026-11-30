import fs from "node:fs/promises";
import { safeUtf8Page } from "./agent-content-value.js";

/** 普通正文页只读请求范围及 UTF-8 边界，不为 256KB 请求加载整个大文件。 */
export async function readDirectContentPage(file: string, offset: number, maxBytes: number, retentionLimit: number) {
  const handle = await fs.open(file, "r");
  try {
    const { size } = await handle.stat();
    if (size > retentionLimit) return undefined; // 尚未压缩的头尾保留布局走原保留逻辑。
    const requested = Math.min(size, Math.max(0, Math.trunc(offset) || 0));
    const start = Math.max(0, requested - 3);
    const length = Math.min(size - start, maxBytes + requested - start + 4);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, start);
    const page = safeUtf8Page(buffer.subarray(0, bytesRead), requested - start, maxBytes);
    return { buffer: page.buffer, start: page.start + start, end: page.end + start, retainedBytes: size, bytesRead };
  } finally { await handle.close(); }
}
