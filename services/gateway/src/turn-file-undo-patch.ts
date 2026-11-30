import { createHash } from "node:crypto";
import path from "node:path";
import { TurnFileUndoError, UNDO_LIMITS } from "./turn-file-undo-types.js";

interface Hunk {
  oldStart: number; oldCount: number; newStart: number; newCount: number;
  beforeText: string; afterText: string;
}
export interface UndoPatch {
  beforePath: string | null; afterPath: string | null;
  oldMode?: number; newMode?: number; hunks: Hunk[];
  oldHash?: string; newHash?: string; renameFrom?: boolean; renameTo?: boolean; similarity?: number;
}
const fail = (): never => { throw new TurnFileUndoError("unsupported_format"); };

/** Git 的 C 引号可包含 UTF-8 八进制字节，不能直接用 JSON.parse 代替。 */
function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  if (!value.endsWith('"')) return fail();
  const chunks: Buffer[] = [];
  for (let i = 1; i < value.length - 1; i++) {
    if (value[i] !== "\\") {
      const cp = String.fromCodePoint(value.codePointAt(i)!);
      chunks.push(Buffer.from(cp)); i += cp.length - 1; continue;
    }
    const octal = value.slice(i + 1).match(/^[0-7]{1,3}/)?.[0];
    if (octal) { chunks.push(Buffer.from([Number.parseInt(octal, 8)])); i += octal.length; continue; }
    const escaped: Record<string, string> = { "\\": "\\", '"': '"', t: "\t", n: "\n", r: "\r", b: "\b", f: "\f", v: "\v", a: "\x07" };
    const decoded = escaped[value[++i]];
    if (decoded === undefined) return fail();
    chunks.push(Buffer.from(decoded));
  }
  try { return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)); } catch { return fail(); }
}

export function normalizeUndoPath(value: string, workspace: string): string {
  if (!value || /[\x00-\x1f\x7f]/.test(value) || value.includes("\\")) throw new TurnFileUndoError("unsafe_path");
  const candidate = path.isAbsolute(value) ? path.relative(workspace, value) : value;
  if (!candidate || path.isAbsolute(candidate) || path.win32.isAbsolute(candidate)
    || candidate.split(/[\\/]/).some((part) => ["..", ".git"].includes(part.toLowerCase()))) {
    throw new TurnFileUndoError("unsafe_path");
  }
  return path.normalize(candidate).split(path.sep).join("/");
}

function fileName(raw: string, workspace: string, prefix = true): string | null {
  const value = unquote(raw);
  if (value === "/dev/null") return null;
  return normalizeUndoPath(prefix && /^[ab]\//.test(value) ? value.slice(2) : value, workspace);
}

function headerPaths(line: string): [string, string] {
  const raw = line.slice("diff --git ".length);
  const quoted = raw.match(/^("(?:\\.|[^"\\])*"|a\/.*?) ("(?:\\.|[^"\\])*"|b\/.*)$/);
  if (!quoted) return fail();
  // 不带引号且含空格时，以 Git 的 b/ 分隔符为界；---/+++ 仍需一致。
  const plain = !raw.startsWith('"') ? raw.match(/^(a\/.*) (b\/.*)$/) : null;
  return [plain?.[1] ?? quoted[1], plain?.[2] ?? quoted[2]];
}

function mode(value: string): number {
  if (!/^100(644|755)$/.test(value)) return fail();
  return Number.parseInt(value, 8) & 0o777;
}

export function parseTurnPatch(diff: string, workspace: string): UndoPatch[] {
  if (Buffer.byteLength(diff) > UNDO_LIMITS.diffBytes) throw new TurnFileUndoError("too_large");
  if (!diff) return [];
  const lines = diff.split("\n");
  if (lines.length > 150_000) throw new TurnFileUndoError("too_large");
  const patches: UndoPatch[] = [];
  let current: UndoPatch | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line && i === lines.length - 1) continue;
    if (line.startsWith("diff --git ")) {
      const [left, right] = headerPaths(line);
      current = { beforePath: fileName(left, workspace), afterPath: fileName(right, workspace), hunks: [] };
      patches.push(current);
      if (patches.length > UNDO_LIMITS.files) throw new TurnFileUndoError("too_large");
      continue;
    }
    if (!current) return fail();
    if (line.startsWith("--- ")) {
      // Git 在含空格的文件头后添加制表分隔符；文件名中的制表符本身是 C 转义。
      const name = fileName(line.slice(4).replace(/\t$/, ""), workspace);
      if (name !== current.beforePath) return fail();
    } else if (line.startsWith("+++ ")) {
      const name = fileName(line.slice(4).replace(/\t$/, ""), workspace);
      if (name !== current.afterPath) return fail();
    } else if (line.startsWith("new file mode ")) {
      current.newMode = mode(line.slice(14)); current.beforePath = null;
    } else if (line.startsWith("deleted file mode ")) {
      current.oldMode = mode(line.slice(18)); current.afterPath = null;
    } else if (line.startsWith("old mode ")) current.oldMode = mode(line.slice(9));
    else if (line.startsWith("new mode ")) current.newMode = mode(line.slice(9));
    else if (line.startsWith("rename from ")) {
      if (fileName(line.slice(12), workspace, false) !== current.beforePath) return fail();
      current.renameFrom = true;
    } else if (line.startsWith("rename to ")) {
      if (fileName(line.slice(10), workspace, false) !== current.afterPath) return fail();
      current.renameTo = true;
    } else if (/^index [a-f\d]+\.\.[a-f\d]+(?: 100(?:644|755))?$/.test(line)) {
      const hashes = line.match(/^index ([a-f\d]+)\.\.([a-f\d]+)/)!;
      current.oldHash = hashes[1]; current.newHash = hashes[2];
      const value = line.match(/ (100\d{3})$/)?.[1];
      if (value) { current.oldMode ??= mode(value); current.newMode ??= mode(value); }
    } else if (/^similarity index \d{1,3}%$/.test(line)) current.similarity = Number(line.match(/\d+/)![0]);
    else if (/^dissimilarity index \d{1,3}%$/.test(line)) continue;
    else if (line.startsWith("@@ ")) {
      const match = line.match(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/);
      if (!match) return fail();
      const [oldStart, oldCount, newStart, newCount] = [Number(match[1]), Number(match[2] ?? 1), Number(match[3]), Number(match[4] ?? 1)];
      if ([oldStart, oldCount, newStart, newCount].some((n) => !Number.isSafeInteger(n) || n > 10_000_000)
        || (oldCount && !oldStart) || (newCount && !newStart)) return fail();
      const oldLines: string[] = [], newLines: string[] = [];
      let previous = "";
      while (oldLines.length < oldCount || newLines.length < newCount || lines[i + 1] === "\\ No newline at end of file") {
        const body = lines[++i];
        if (body === "\\ No newline at end of file") {
          if (!previous) return fail();
          if (previous !== "+") oldLines[oldLines.length - 1] = oldLines.at(-1)!.slice(0, -1);
          if (previous !== "-") newLines[newLines.length - 1] = newLines.at(-1)!.slice(0, -1);
          previous = ""; continue;
        }
        if (!body || ![" ", "+", "-"].includes(body[0])) return fail();
        previous = body[0];
        if (previous !== "+") oldLines.push(body.slice(1) + "\n");
        if (previous !== "-") newLines.push(body.slice(1) + "\n");
        if (oldLines.length > oldCount || newLines.length > newCount) return fail();
      }
      current.hunks.push({ oldStart, oldCount, newStart, newCount, beforeText: oldLines.join(""), afterText: newLines.join("") });
    } else return fail();
  }
  const occupied = new Set<string>();
  for (const patch of patches) {
    if (!patch.beforePath && !patch.afterPath) return fail();
    for (const name of new Set([patch.beforePath, patch.afterPath].filter((p): p is string => p !== null))) {
      if (occupied.has(name)) return fail();
      occupied.add(name);
    }
    if (!patch.hunks.length) {
      if (patch.beforePath === patch.afterPath && patch.oldMode === patch.newMode) return fail();
      // 空文件必须有可核验的 blob 摘要；纯重命名必须明确声明内容完全相同。
      // 不能把只剩文件头的截断差异误判为空文件或纯重命名。
      if ((!patch.beforePath || !patch.afterPath) && (!patch.oldHash || !patch.newHash)) return fail();
      if (patch.beforePath && patch.afterPath && patch.beforePath !== patch.afterPath
        && (!patch.renameFrom || !patch.renameTo || patch.similarity !== 100)) return fail();
    }
  }
  return patches;
}

function verifyBlob(hash: string | undefined, text: string | null): void {
  if (!hash) return;
  if (text === null) { if (!/^0+$/.test(hash)) return fail(); return; }
  const content = Buffer.from(text, "utf8");
  const header = Buffer.from(`blob ${content.length}\0`);
  if (hash.length < 4 || !["sha1", "sha256"].some((algorithm) =>
    createHash(algorithm).update(header).update(content).digest("hex").startsWith(hash))) {
    throw new TurnFileUndoError("conflict");
  }
}

/** 只在原始行位置匹配，保持后续上下文之外的内容，不采用 patch 的模糊偏移。 */
export function reconstructBefore(patch: UndoPatch, after: string | null): string | null {
  if ((patch.afterPath === null) !== (after === null)) throw new TurnFileUndoError("conflict");
  verifyBlob(patch.newHash, after);
  const source = after ?? "";
  let cursor = 0, sourceLine = 0, oldEnd = 0, newEnd = 0;
  const parts: string[] = [];
  for (const hunk of patch.hunks) {
    const oldAnchor = hunk.oldCount ? hunk.oldStart - 1 : hunk.oldStart;
    const newAnchor = hunk.newCount ? hunk.newStart - 1 : hunk.newStart;
    if (oldAnchor < oldEnd || newAnchor < newEnd || oldAnchor - oldEnd !== newAnchor - newEnd) return fail();
    let offset = cursor;
    while (sourceLine < newAnchor) {
      const end = source.indexOf("\n", offset);
      if (end < 0) {
        if (offset === source.length || sourceLine + 1 !== newAnchor) throw new TurnFileUndoError("conflict");
        offset = source.length;
      } else offset = end + 1;
      sourceLine++;
    }
    if (source.slice(offset, offset + hunk.afterText.length) !== hunk.afterText) throw new TurnFileUndoError("conflict");
    parts.push(source.slice(cursor, offset), hunk.beforeText);
    cursor = offset + hunk.afterText.length;
    sourceLine = newAnchor + hunk.newCount;
    oldEnd = oldAnchor + hunk.oldCount; newEnd = newAnchor + hunk.newCount;
  }
  parts.push(source.slice(cursor));
  const before = parts.join("");
  if (patch.beforePath === null) {
    if (before !== "") throw new TurnFileUndoError("conflict");
    verifyBlob(patch.oldHash, null);
    return null;
  }
  if (Buffer.byteLength(before) > UNDO_LIMITS.fileBytes) throw new TurnFileUndoError("too_large");
  verifyBlob(patch.oldHash, before);
  return before;
}
