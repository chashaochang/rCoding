import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import type { RemoteSession } from "./session.js";
import { isPathWithinAllowedRoots, normalizeWorkspacePath } from "./workspace-path.js";
import { resolveWorkspaceGitContext, type WorkspaceGitContext } from "./workspace-git-security.js";

interface FileWorkspaceInput {
  session: RemoteSession;
  allowedFilesystemRoots: string[];
  worktreePath?: string;
}

export function sessionFileWorkspace(input: FileWorkspaceInput): string {
  if (!input.session.workspacePath?.trim()) throw new Error("workspace_not_allowed");
  const workspace = normalizeWorkspacePath(input.session.workspacePath);
  if (!isPathWithinAllowedRoots(workspace, input.allowedFilesystemRoots)) throw new Error("workspace_not_allowed");
  return workspace;
}

async function verifyWorktreeRegistration(context: WorkspaceGitContext): Promise<void> {
  const dotGit = path.join(context.repositoryRoot, ".git");
  if ((await fs.lstat(dotGit)).isSymbolicLink()) throw new Error("session_file_path_escape");
  if (context.gitDir === context.commonDir) {
    if (context.gitDir !== dotGit) throw new Error("session_file_path_escape");
    return;
  }
  if (path.dirname(context.gitDir) !== path.join(context.commonDir, "worktrees")) {
    throw new Error("session_file_path_escape");
  }
  // 同一个 commondir 不足以证明登记：复制 .git 文件即可伪造，必须核验 Git 的反向指针。
  const handle = await fs.open(path.join(context.gitDir, "gitdir"), constants.O_RDONLY
    | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!(await handle.stat()).isFile()) throw new Error("session_file_path_escape");
    const buffer = Buffer.alloc(4097);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const pointer = buffer.subarray(0, bytesRead).toString("utf8").replace(/\r?\n$/, "");
    if (bytesRead > 4096 || !pointer || pointer.includes("\0")
      || path.resolve(context.gitDir, pointer) !== dotGit) throw new Error("session_file_path_escape");
  } finally {
    await handle.close();
  }
}

async function linkedWorkspace(input: FileWorkspaceInput, directory: string, exactRoot: boolean): Promise<string> {
  const workspace = sessionFileWorkspace(input);
  if (!path.isAbsolute(directory) || directory.length > 4096 || directory.includes("\0")) {
    throw new Error("session_file_path_escape");
  }
  if (!isPathWithinAllowedRoots(directory, input.allowedFilesystemRoots)) throw new Error("session_file_path_escape");
  try {
    const source = (await resolveWorkspaceGitContext(workspace, input.allowedFilesystemRoots)).context;
    const target = (await resolveWorkspaceGitContext(directory, input.allowedFilesystemRoots)).context;
    // 子目录会话不能借 worktree 功能扩大到整个仓库，普通目录也不能冒充 worktree。
    if (!source || !target || workspace !== source.repositoryRoot
      || source.commonDir !== target.commonDir
      || (exactRoot && normalizeWorkspacePath(directory) !== target.repositoryRoot)) {
      throw new Error("session_file_path_escape");
    }
    await verifyWorktreeRegistration(source);
    await verifyWorktreeRegistration(target);
    return target.repositoryRoot;
  } catch {
    throw new Error("session_file_path_escape");
  }
}

export async function resolveSessionFileWorkspace(input: FileWorkspaceInput): Promise<string> {
  const workspace = sessionFileWorkspace(input);
  if (!input.worktreePath || input.worktreePath === workspace) return workspace;
  return linkedWorkspace(input, input.worktreePath, true);
}

export async function resolveLinkedFileWorkspace(input: FileWorkspaceInput & { absolutePath: string }): Promise<string> {
  // 不扫描 worktree 列表或仓库文件，只沿目标目录读取有界元数据；每次请求重新验证，无授权缓存。
  return linkedWorkspace(input, path.dirname(input.absolutePath), false);
}
