import { constants } from "node:fs";
import { lstat, mkdir, open, writeFile } from "node:fs/promises";
import { TextDecoder } from "node:util";

export const PI_WRITE_SNAPSHOT_BYTES = 1024 * 1024;
const MAX_DIFF_LINES = 20_000;
let activeSnapshots = 0;
function withinLineBudget(text: string): boolean {
  let lines = 1;
  for (let i = 0; i < text.length; i++) if (text[i] === "\n" && ++lines > MAX_DIFF_LINES) return false;
  return true;
}
type Snapshot = { text: string; exists: boolean } | { unavailable: true };

/** 不读取设备/FIFO，不跟随末级符号链接；预算内读取并核对同一文件身份。 */
async function snapshot(file: string): Promise<Snapshot> {
  let handle;
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size > PI_WRITE_SNAPSHOT_BYTES) return { unavailable: true };
    handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = await handle.stat();
    if (!before.isFile() || before.dev !== info.dev || before.ino !== info.ino) return { unavailable: true };
    const buffer = Buffer.alloc(PI_WRITE_SNAPSHOT_BYTES + 1);
    let size = 0;
    while (size < buffer.length) {
      const read = await handle.read(buffer, size, buffer.length - size, size);
      if (!read.bytesRead) break;
      size += read.bytesRead;
    }
    const after = await handle.stat();
    if (size > PI_WRITE_SNAPSHOT_BYTES || before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || before.ctimeMs !== after.ctimeMs || buffer.subarray(0, size).includes(0)) return { unavailable: true };
    return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size)), exists: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: "", exists: false };
    return { unavailable: true };
  } finally { await handle?.close().catch(() => {}); }
}

/** 线性前后缀比较，只形成一个变更块，避免重复行触发平方级 LCS。保留 EOF 换行差异。 */
export function writePatch(before: string, after: string, file: string, created: boolean): string {
  if (before === after && !created) return "";
  const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const oldLines = lines(before), newLines = lines(after);
  let prefix = 0, suffix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix++;
  while (suffix < oldLines.length - prefix && suffix < newLines.length - prefix
    && oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]) suffix++;
  const start = Math.max(0, prefix - 3);
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + 3);
  const newEnd = Math.min(newLines.length, newLines.length - suffix + 3);
  const name = file.replace(/[\r\n\t]/g, " ");
  const result = [`--- ${created ? "/dev/null" : `a/${name}`}\n+++ b/${name}\n`,
    `@@ -${oldEnd === start ? start : start + 1},${oldEnd - start} +${newEnd === start ? start : start + 1},${newEnd - start} @@\n`];
  const add = (mark: string, line: string) => result.push(mark + line + (line.endsWith("\n") ? "" : "\n\\ No newline at end of file\n"));
  for (let i = start; i < prefix; i++) add(" ", oldLines[i]);
  for (let i = prefix; i < oldLines.length - suffix; i++) add("-", oldLines[i]);
  for (let i = prefix; i < newLines.length - suffix; i++) add("+", newLines[i]);
  for (let i = oldLines.length - suffix; i < oldEnd; i++) add(" ", oldLines[i]);
  return result.join("");
}

export interface PiWriteFactory {
  createWriteToolDefinition?: (cwd: string, options?: { operations: {
    mkdir(dir: string): Promise<void>;
    writeFile(file: string, content: string): Promise<void>;
  } }) => any;
}

/** 在 SDK write 的 operations 内观察，沿用它的路径解析、文件队列和取消语义。
 * 每次执行独立闭包，不能把并行工具的快照存到共享字段，也不能在外面二次加同一把锁。
 */
export function createPiWriteDiffTool(sdk: PiWriteFactory, cwd: string): any | undefined {
  const factory = sdk.createWriteToolDefinition;
  if (!factory) return undefined;
  const definition = factory(cwd);
  return { ...definition, async execute(id: string, params: any, signal: AbortSignal | undefined, update: any, ctx: any) {
    let details: Record<string, unknown> = { diffUnavailable: true };
    const tool = factory(cwd, { operations: {
      mkdir: async dir => { await mkdir(dir, { recursive: true }); },
      writeFile: async (file, content) => {
        // 跨会话并发也有上限；仅跳过差异采集，不排队占住 SDK 文件锁。
        if (activeSnapshots >= 8) { signal?.throwIfAborted(); await writeFile(file, content, "utf8"); return; }
        activeSnapshots++;
        try {
          const before = await snapshot(file);
          signal?.throwIfAborted();
          await writeFile(file, content, "utf8");
          // 超预算时不再读取新文件，差异观察失败不改变已经成功的写入结果。
          if ("unavailable" in before || Buffer.byteLength(content) > PI_WRITE_SNAPSHOT_BYTES) return;
          const after = await snapshot(file);
          if ("unavailable" in after || !after.exists || after.text !== content
            || !withinLineBudget(before.text) || !withinLineBudget(after.text)) return;
          details = { patch: writePatch(before.text, after.text, String(params.path), !before.exists),
            fileChangeKind: !before.exists ? "created" : before.text === after.text ? "unchanged" : "modified" };
        } finally { activeSnapshots--; }
      },
    } });
    const result = await tool.execute(id, params, signal, update, ctx);
    return { ...result, details: { ...result.details, ...details } };
  } };
}
