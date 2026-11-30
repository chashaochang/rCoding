import type { FileHandle } from "node:fs/promises";
import path from "node:path";

// 恢复检查不加载整个 JSONL：总量 32MiB（调用方约束），单行 4MiB、最多十万条。
// SDK 会跳过损坏行，Gateway 则拒绝不完整上下文，避免把丢失历史当成正常续聊。
export async function validatePiHistory(handle: FileHandle, cwd: string): Promise<boolean> {
  const buffer = Buffer.alloc(64 * 1024);
  let pending = Buffer.alloc(0);
  let headerSeen = false;
  let messages = 0;
  let bytes = 0;
  const ids = new Set<string>();
  const line = (raw: Buffer): boolean => {
    if (!raw.toString("utf8").trim()) return true;
    const value = JSON.parse(raw.toString("utf8"));
    if (!headerSeen) {
      headerSeen = true;
      return value.type === "session" && value.version === 3 && typeof value.id === "string"
        && value.id.length > 0 && typeof value.cwd === "string" && path.resolve(value.cwd) === path.resolve(cwd);
    }
    if (typeof value.type !== "string" || typeof value.id !== "string" || value.id.length > 256
      || !value.id || ids.has(value.id) || ids.size >= 100_000
      || (value.parentId !== null && !ids.has(value.parentId))) return false;
    ids.add(value.id);
    if (value.type === "message") {
      if (!value.message || typeof value.message.role !== "string") return false;
      if (value.message.role === "user" || value.message.role === "assistant") messages++;
    }
    return true;
  };
  try {
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      bytes += bytesRead;
      if (bytes > 32 * 1024 * 1024) return false;
      pending = Buffer.concat([pending, buffer.subarray(0, bytesRead)]);
      let start = 0;
      let end: number;
      while ((end = pending.indexOf(10, start)) >= 0) {
        if (end - start > 4 * 1024 * 1024 || !line(pending.subarray(start, end))) return false;
        start = end + 1;
      }
      pending = Buffer.from(pending.subarray(start));
      if (pending.length > 4 * 1024 * 1024) return false;
    }
    if (pending.length && !line(pending)) return false;
    return headerSeen && messages > 0;
  } catch { return false; }
}
