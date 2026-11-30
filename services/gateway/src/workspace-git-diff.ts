import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { completeGitOutput, validateGitPath, verifyCommit, type GitBrowserContext } from "./workspace-git-browser-context.js";
import { WorkspaceGitError } from "./workspace-git-command.js";
import { buildSessionDiffChunkFromIndex, buildSessionDiffLineIndex } from "./session-changes.js";

export interface GitCommitFile { path: string; originalPath?: string; status: string }
export interface GitDiffInput { workspacePath: string; path: string; originalPath?: string;
  commit?: string; group?: string; cursor?: number; snapshotId?: string }
const MAX_DIFF_BYTES = 4 * 1024 * 1024;

export async function gitCommitFiles(context: GitBrowserContext, hash: string): Promise<GitCommitFile[]> {
  await verifyCommit(context, hash);
  // -m 会逐个父提交输出；显式指定差异模式，让文件列表与下方 show 的第一父提交一致。
  const output = completeGitOutput(await context.run(["diff-tree", "--root", "--diff-merges=first-parent", "-r",
    "--no-commit-id", "--no-ext-diff", "--no-textconv", "--name-status", "-z", "-M", hash, "--"]));
  const parts = output.toString("utf8").split("\0");
  const entries: GitCommitFile[] = [];
  for (let i = 0; i < parts.length - 1;) {
    const status = parts[i++]!;
    const first = parts[i++];
    if (!first || !/^[AMDRCTUXB][0-9]*$/.test(status)) throw new WorkspaceGitError("workspace_git_failed");
    const renamed = /^[RC]/.test(status);
    const file = renamed ? parts[i++] : first;
    if (!file) throw new WorkspaceGitError("workspace_git_failed");
    entries.push({ path: file, status: status[0]!, ...(renamed ? { originalPath: first } : {}) });
  }
  return entries;
}

async function untrackedDiff(context: GitBrowserContext, file: string): Promise<string> {
  const requested = path.resolve(context.repositoryRoot, file);
  const real = await fs.realpath(requested);
  const relative = path.relative(context.repositoryRoot, real);
  if (relative.startsWith(".." + path.sep) || relative === ".." || path.isAbsolute(relative)) throw new WorkspaceGitError("workspace_not_allowed");
  const stat = await fs.lstat(requested);
  // 未跟踪的链接只显示链接自身，不读取它指向的外部内容。
  let buffer: Buffer;
  if (stat.isSymbolicLink()) buffer = Buffer.from(await fs.readlink(requested));
  else {
    const handle = await fs.open(real, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      const stat = await handle.stat();
      if (!stat.isFile()) throw new WorkspaceGitError("workspace_git_invalid_path");
      if (stat.size > MAX_DIFF_BYTES) throw new WorkspaceGitError("workspace_git_too_large");
      const storage = Buffer.alloc(MAX_DIFF_BYTES + 1);
      let bytesRead = 0;
      while (bytesRead < storage.length) {
        const read = await handle.read(storage, bytesRead, storage.length - bytesRead, null);
        if (!read.bytesRead) break;
        bytesRead += read.bytesRead;
      }
      if (bytesRead > MAX_DIFF_BYTES) throw new WorkspaceGitError("workspace_git_too_large");
      buffer = storage.subarray(0, bytesRead);
    } finally { await handle.close(); }
  }
  if (buffer.includes(0)) return "Binary files /dev/null and b/" + file + " differ\n";
  const text = buffer.toString("utf8");
  const lines = text.replace(/\n$/, "").split("\n");
  if (!text) return "";
  return `--- /dev/null\n+++ b/${JSON.stringify(file)}\n@@ -0,0 +1,${lines.length} @@\n`
    + lines.map(line => "+" + line).join("\n") + "\n" + (text.endsWith("\n") ? "" : "\\ No newline at end of file\n");
}

export async function gitFileDiff(context: GitBrowserContext, input: GitDiffInput) {
  const file = validateGitPath(input.path);
  const paths = [file];
  if (input.originalPath) paths.push(validateGitPath(input.originalPath));
  let content: string;
  if (input.commit) {
    await verifyCommit(context, input.commit);
    content = completeGitOutput(await context.run(["show", "--format=", "--first-parent", "--diff-merges=first-parent",
      "--no-ext-diff", "--no-textconv", "--no-color", "--no-notes", "--no-show-signature", "--no-renames",
      "--src-prefix=a/", "--dst-prefix=b/", input.commit, "--", ...paths])).toString("utf8");
  } else if (input.group === "untracked") content = await untrackedDiff(context, file);
  else {
    if (!["staged", "unstaged"].includes(input.group || "")) throw new WorkspaceGitError("workspace_git_invalid_path");
    content = completeGitOutput(await context.run(["diff", ...(input.group === "staged" ? ["--cached"] : []),
      "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--ignore-submodules=all",
      "--src-prefix=a/", "--dst-prefix=b/", "--", ...paths])).toString("utf8");
  }
  if (Buffer.byteLength(content) > MAX_DIFF_BYTES) throw new WorkspaceGitError("workspace_git_too_large");
  const snapshotId = createHash("sha256").update(content).digest("hex");
  if (input.snapshotId && input.snapshotId !== snapshotId) throw new WorkspaceGitError("workspace_git_changed");
  return { content, snapshotId, binary: /^Binary files |^GIT binary patch/m.test(content) };
}

export function gitDiffPage(data: { content: string; snapshotId: string; binary: boolean }, input: GitDiffInput) {
  const chunk = buildSessionDiffChunkFromIndex(buildSessionDiffLineIndex(data.content), input.path, input.cursor ?? 0, 300);
  return { ...chunk, path: input.path, diff: chunk?.diff ?? "", nextCursor: chunk?.nextCursor ?? null,
    totalLines: chunk?.totalLines ?? 0, snapshotId: data.snapshotId, binary: data.binary };
}
