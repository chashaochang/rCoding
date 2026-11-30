import { parseTurnPatch, reconstructBefore } from "./turn-file-undo-patch.js";
import { UndoWorkspaceAccess, imagesEqual, undoHash, type UndoWorkspace } from "./turn-file-undo-files.js";
import { TurnFileUndoError, UNDO_LIMITS, type UndoRecord, type UndoImage, type UndoFile } from "./turn-file-undo-types.js";

export async function captureTurnFiles(
  record: UndoRecord, diff: string, workspace: UndoWorkspace, access: UndoWorkspaceAccess,
): Promise<Map<string, Buffer>> {
  const patches = parseTurnPatch(diff, workspace.root);
  if (!patches.length) throw new TurnFileUndoError("record_missing");
  const contents = new Map<string, Buffer>();
  let totalBytes = 0;
  const image = (text: string | null, mode: number): UndoImage | null => {
    if (text === null) return null;
    const content = Buffer.from(text, "utf8");
    totalBytes += content.length;
    if (content.length > UNDO_LIMITS.fileBytes || totalBytes > UNDO_LIMITS.turnBytes) throw new TurnFileUndoError("too_large");
    const sha256 = undoHash(content);
    contents.set(sha256, content);
    return { sha256, bytes: content.length, mode };
  };
  for (const patch of patches) {
    const after = patch.afterPath ? await access.read(workspace, patch.afterPath) : null;
    if (patch.beforePath && patch.beforePath !== patch.afterPath && await access.read(workspace, patch.beforePath)) throw new TurnFileUndoError("conflict");
    const beforeText = reconstructBefore(patch, after?.content.toString("utf8") ?? null);
    if (process.platform !== "win32" && after && patch.newMode !== undefined
      && (after.image.mode & 0o111) !== (patch.newMode & 0o111)) throw new TurnFileUndoError("conflict");
    // Git 只记录可执行位。已有文件保留实际读写权限，删除文件重建时默认仅属主可读写。
    const oldMode = after ? (after.image.mode & ~0o111) | ((patch.oldMode ?? after.image.mode) & 0o111)
      : (patch.oldMode ?? 0o644) & 0o111 ? 0o700 : 0o600;
    const beforeImage = image(beforeText, process.platform === "win32" ? after?.image.mode ?? 0o666 : oldMode);
    const afterImage = image(after?.content.toString("utf8") ?? null, after?.image.mode ?? 0o600);
    if (patch.beforePath && patch.beforePath !== patch.afterPath) record.files.push({ path: patch.beforePath, before: beforeImage, after: null });
    if (patch.afterPath) record.files.push({ path: patch.afterPath, before: patch.afterPath === patch.beforePath ? beforeImage : null, after: afterImage });
    record.changes.push({ path: patch.afterPath ?? patch.beforePath!,
      ...(patch.beforePath && patch.afterPath && patch.beforePath !== patch.afterPath ? { previousPath: patch.beforePath } : {}),
      status: !patch.beforePath ? "added" : !patch.afterPath ? "deleted" : patch.beforePath !== patch.afterPath ? "renamed" : "modified" });
  }
  // 收集过程中若文件又发生变化，整个记录失效，不能将不同时刻的文件混作同一轮终态。
  for (const file of record.files) {
    if (!imagesEqual((await access.read(workspace, file.path))?.image ?? null, file.after)) throw new TurnFileUndoError("conflict");
  }
  record.workspacePath = workspace.root; record.workspaceIdentity = workspace.identity;
  return contents;
}

export function expectedUndoImage(record: UndoRecord, file: UndoFile): UndoImage | null {
  return record.state === "undone" ? file.before : file.after;
}
