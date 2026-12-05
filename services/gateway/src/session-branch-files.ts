import { constants, realpathSync } from "node:fs";
import { copyFile, lstat, mkdir, opendir } from "node:fs/promises";
import path from "node:path";
import type { ServerMessage } from "./protocol.js";
import { SessionBranchError } from "./session-branch.js";

/** 助手使用独立目录，复制资源而非硬链接，原聊天清理后仍可读取附件。 */
export async function copyAssistantBranchFiles(source: string, target: string): Promise<void> {
  let entries = 0;
  let bytes = 0;
  const started = Date.now();
  async function copyDirectory(relative: string, depth: number): Promise<void> {
    if (depth > 16) throw new SessionBranchError("branch_files_too_large", "会话文件层级过深，暂时无法分支");
    const from = path.join(source, relative);
    await mkdir(path.join(target, relative), { recursive: true, mode: 0o700 });
    // 流式枚举并把目录计入上限，避免大量空目录绕过文件数限制。
    for await (const entry of await opendir(from)) {
      if (++entries > 5_000 || Date.now() - started > 60_000) {
        throw new SessionBranchError("branch_files_too_large", "会话文件超过分支容量，请整理后重试");
      }
      const name = path.join(relative, entry.name);
      const sourcePath = path.join(source, name);
      const stats = await lstat(sourcePath);
      if (stats.isSymbolicLink()) throw new SessionBranchError("branch_file_link", "会话文件含外部链接，暂时无法完整分支");
      if (stats.isDirectory()) { await copyDirectory(name, depth + 1); continue; }
      if (!stats.isFile()) continue;
      if ((bytes += stats.size) > 512 * 1024 * 1024) {
        throw new SessionBranchError("branch_files_too_large", "会话文件超过分支容量，请整理后重试");
      }
      await copyFile(sourcePath, path.join(target, name), constants.COPYFILE_FICLONE);
    }
  }
  await copyDirectory("", 0);
}

export function remapAssistantBranchPaths(event: ServerMessage, source: string, target: string): ServerMessage {
  let canonicalSource = source;
  try {
    canonicalSource = realpathSync(source);
  } catch {
    // Newly copied attachment directories may already have been moved.
  }
  function visit(value: unknown, key = ""): unknown {
    if (typeof value === "string" && ["absolutePath", "extractedTextAbsolutePath"].includes(key)) {
      if (value.startsWith(`${source}${path.sep}`)) return `${target}${value.slice(source.length)}`;
      try {
        const relative = path.relative(canonicalSource, realpathSync(value));
        if (relative && !relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)) {
          return path.join(target, relative);
        }
      } catch {
        // Missing historical files keep their original references.
      }
    }
    if (Array.isArray(value)) return value.map((item) => visit(item));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, visit(child, name)]));
    }
    return value;
  }
  return visit(event) as ServerMessage;
}
