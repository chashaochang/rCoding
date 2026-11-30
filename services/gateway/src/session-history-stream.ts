import { open } from "node:fs/promises";
import type { SessionTimelineEntry } from "./session-history.js";

const MAX_LINE_BYTES = 8 * 1024 * 1024;

/** 固定每个文件的结束偏移，新增日志不会改变已经开始的快照。 */
export async function* streamHistoryFiles(
  files: Array<{ path: string; fallbackPath?: string }>,
): AsyncGenerator<SessionTimelineEntry> {
  for (const file of files) {
    const handle = await open(file.path, "r").catch(async (error) => {
      if (file.fallbackPath && (error as NodeJS.ErrnoException).code === "ENOENT") return open(file.fallbackPath, "r");
      throw error;
    });
    const size = (await handle.stat()).size;
    if (!size) { await handle.close(); continue; }
    const stream = handle.createReadStream({ highWaterMark: 64 * 1024, end: size - 1, encoding: "utf8", autoClose: false });
    let pending = "";
    try {
      for await (const chunk of stream) {
        pending += String(chunk);
        let newline: number;
        while ((newline = pending.indexOf("\n")) >= 0) {
          const line = pending.slice(0, newline);
          pending = pending.slice(newline + 1);
          if (Buffer.byteLength(line) > MAX_LINE_BYTES) throw new Error("单条会话历史过大，暂时无法分支");
          if (!line.trim()) continue;
          const entry = JSON.parse(line) as SessionTimelineEntry;
          if (!entry.message?.type || !entry.message.timestamp) throw new Error("会话历史损坏，暂时无法分支");
          yield entry;
        }
        if (Buffer.byteLength(pending) > MAX_LINE_BYTES) throw new Error("单条会话历史过大，暂时无法分支");
      }
      if (pending.trim()) throw new Error("会话历史尚未写入完成，请稍后重试");
    } finally {
      stream.destroy();
      await handle.close();
    }
  }
}
