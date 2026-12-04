import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { normalizeUndoPath } from "./turn-file-undo-patch.js";
import { TurnFileUndoError, UNDO_LIMITS, type UndoImage } from "./turn-file-undo-types.js";

export interface UndoWorkspace { root: string; identity: string }
export interface UndoReadFile { image: UndoImage; content: Buffer }
export const undoHash = (content: Buffer | string): string => createHash("sha256").update(content).digest("hex");
export const within = (target: string, root: string): boolean => {
  const rel = path.relative(root, target);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
export const imagesEqual = (a: UndoImage | null, b: UndoImage | null): boolean =>
  a === null || b === null ? a === b : a.sha256 === b.sha256 && a.bytes === b.bytes && a.mode === b.mode;
const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === "ENOENT";

/** 启动保护也用于尚未创建的工作区，只解析已有父级，不创建目录。 */
export async function canonicalUndoBoundary(input: string): Promise<string> {
  let current = path.resolve(input);
  const missing: string[] = [];
  while (true) {
    try { return path.join(await fs.realpath(current), ...missing.reverse()); }
    catch (error) {
      if (!isMissing(error) || path.dirname(current) === current) throw error;
      missing.push(path.basename(current)); current = path.dirname(current);
    }
  }
}

export async function readBoundedFile(file: string, maximum: number): Promise<Buffer> {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1) throw new TurnFileUndoError("unsafe_path");
    if (before.size > maximum) throw new TurnFileUndoError("too_large");
    const chunks: Buffer[] = [];
    let total = 0;
    while (true) {
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maximum + 1 - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      if (total > maximum) throw new TurnFileUndoError("too_large");
      chunks.push(buffer.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    if (before.size !== total || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new TurnFileUndoError("conflict");
    return Buffer.concat(chunks, total);
  } finally { await handle.close(); }
}

/** 同步目录项，让 rename/unlink 在进程或主机中断后仍有可恢复的落盘顺序。 */
export async function syncUndoDirectory(directory: string): Promise<void> {
  if (process.platform === "win32") return; // Windows 不支持以普通文件句柄 fsync 目录。
  const handle = await fs.open(directory, constants.O_RDONLY);
  try { await handle.sync(); } finally { await handle.close(); }
}

export async function writeUndoJson(file: string, value: unknown): Promise<void> {
  const temporary = `${file}.tmp-${randomUUID()}`;
  try {
    const handle = await fs.open(temporary, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value)); await handle.sync(); }
    finally { await handle.close(); }
    await fs.rename(temporary, file);
    await syncUndoDirectory(path.dirname(file));
  } finally { await fs.rm(temporary, { force: true }); }
}

export class UndoWorkspaceAccess {
  constructor(private readonly allowedRoots: string[], private readonly storageRoot: string) {}

  async resolve(requested: string): Promise<UndoWorkspace> {
    const root = await fs.realpath(requested).catch(() => { throw new TurnFileUndoError("unsafe_path"); });
    const roots = await Promise.all(this.allowedRoots.map((r) => canonicalUndoBoundary(r)));
    const stat = await fs.stat(root);
    if (!stat.isDirectory() || !roots.some((r) => within(root, r)) || within(root, await canonicalUndoBoundary(this.storageRoot))) throw new TurnFileUndoError("unsafe_path");
    return { root, identity: `${stat.dev}:${stat.ino}` };
  }

  private async target(workspace: UndoWorkspace, relative: string, createParents = false): Promise<string> {
    const normalized = normalizeUndoPath(relative, workspace.root);
    if (normalized !== relative) throw new TurnFileUndoError("unsafe_path");
    const resolved = await this.resolve(workspace.root);
    if (resolved.root !== workspace.root || resolved.identity !== workspace.identity) throw new TurnFileUndoError("unsafe_path");
    const target = path.join(workspace.root, relative);
    if (within(target, await canonicalUndoBoundary(this.storageRoot))) throw new TurnFileUndoError("unsafe_path");
    let parent = workspace.root;
    for (const segment of relative.split("/").slice(0, -1)) {
      parent = path.join(parent, segment);
      let stat = await fs.lstat(parent).catch((error) => { if (!isMissing(error)) throw error; return null; });
      if (!stat && createParents) {
        await fs.mkdir(parent).catch((error: NodeJS.ErrnoException) => { if (error.code !== "EEXIST") throw error; });
        await syncUndoDirectory(path.dirname(parent));
        stat = await fs.lstat(parent);
      }
      if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new TurnFileUndoError("unsafe_path");
    }
    return target;
  }

  async read(workspace: UndoWorkspace, relative: string): Promise<UndoReadFile | null> {
    const target = await this.target(workspace, relative);
    const before = await fs.lstat(target).catch((error) => { if (!isMissing(error)) throw error; return null; });
    if (!before) return null;
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1) throw new TurnFileUndoError("unsafe_path");
    const content = await readBoundedFile(target, UNDO_LIMITS.fileBytes);
    const after = await fs.lstat(await this.target(workspace, relative));
    if (before.ino !== after.ino || before.dev !== after.dev || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) throw new TurnFileUndoError("conflict");
    if (content.includes(0)) throw new TurnFileUndoError("unsupported_format");
    try { new TextDecoder("utf-8", { fatal: true }).decode(content); }
    catch { throw new TurnFileUndoError("unsupported_format"); }
    return { content, image: { sha256: undoHash(content), bytes: content.length, mode: after.mode & 0o777 } };
  }

  async write(workspace: UndoWorkspace, relative: string, expected: UndoImage | null, desired: UndoImage | null, content: Buffer | null): Promise<void> {
    if (desired && (!content || content.length !== desired.bytes || undoHash(content) !== desired.sha256)) throw new TurnFileUndoError("storage_error");
    if (!imagesEqual((await this.read(workspace, relative))?.image ?? null, expected)) throw new TurnFileUndoError("conflict");
    const target = await this.target(workspace, relative, desired !== null);
    if (!desired) {
      if (expected) { await fs.unlink(target); await syncUndoDirectory(path.dirname(target)); }
      return;
    }
    const temporary = path.join(path.dirname(target), `.rcoding-undo-${randomUUID()}.tmp`);
    try {
      const handle = await fs.open(temporary, "wx", 0o600);
      try { await handle.writeFile(content!); await handle.chmod(desired.mode); await handle.sync(); }
      finally { await handle.close(); }
      // 写入准备期间文件仍可能被外部编辑，再读一次并重新检查父目录。
      if (!imagesEqual((await this.read(workspace, relative))?.image ?? null, expected)) throw new TurnFileUndoError("conflict");
      await this.target(workspace, relative);
      if (expected) await fs.rename(temporary, target);
      else await fs.link(temporary, target); // 原本不存在的文件使用排他创建，不能覆盖新出现的文件。
    } finally { await fs.rm(temporary, { force: true }); }
    await syncUndoDirectory(path.dirname(target));
    if (!imagesEqual((await this.read(workspace, relative))?.image ?? null, desired)) throw new TurnFileUndoError("conflict");
  }
}
