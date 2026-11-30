import path from "node:path";
import { resolveWorkspaceGitContext, workspaceGitSafeConfigArgs, type WorkspaceGitContext } from "./workspace-git-security.js";
import { runWorkspaceGitCommand, workspaceGitEnvironment, WorkspaceGitError, type GitCommandRunner } from "./workspace-git-command.js";

export interface GitBrowserContext extends WorkspaceGitContext {
  run: (args: string[]) => ReturnType<GitCommandRunner>;
}
export const isCommitHash = (value: string): boolean => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
export async function gitBrowserContext(workspacePath: string, roots: string[], runner = runWorkspaceGitCommand): Promise<GitBrowserContext> {
  const { context } = await resolveWorkspaceGitContext(workspacePath, roots);
  if (!context) throw new WorkspaceGitError("invalid_workspace_path");
  const budget = { deadline: Date.now() + 10000, remainingBytes: 16 * 1024 * 1024 };
  const base = ["--no-pager", "--literal-pathspecs", "--no-optional-locks", "--git-dir=" + context.gitDir,
    "--work-tree=" + context.repositoryRoot, ...await workspaceGitSafeConfigArgs(context)];
  const run = (args: string[]) => runner({ cwd: context.repositoryRoot, args: [...base, ...args], env: workspaceGitEnvironment(), budget });
  const identity = await run(["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]);
  const locations = identity.stdout.toString("utf8").trimEnd().split("\n");
  if (identity.exitCode !== 0 || identity.truncated || locations.length !== 3
    || [context.repositoryRoot, context.gitDir, context.commonDir].some((value, index) =>
      path.resolve(context.repositoryRoot, locations[index]!) !== value)) throw new WorkspaceGitError("workspace_git_failed");
  return { ...context, run };
}
export function completeGitOutput(result: Awaited<ReturnType<GitCommandRunner>>): Buffer {
  if (result.truncated) throw new WorkspaceGitError("workspace_git_too_large");
  if (result.exitCode !== 0) throw new WorkspaceGitError("workspace_git_failed");
  return result.stdout;
}
export async function verifyCommit(context: GitBrowserContext, hash: string): Promise<void> {
  if (!isCommitHash(hash)) throw new WorkspaceGitError("workspace_git_invalid_ref");
  const result = await context.run(["cat-file", "-t", hash]);
  if (result.exitCode !== 0 || result.stdout.toString().trim() !== "commit") throw new WorkspaceGitError("workspace_git_invalid_ref");
}
export function validateGitPath(file: string): string {
  // --literal-pathspecs 禁用 :(...) 等模式；路径仍必须限制在仓库内。
  if (!file || file.length > 4096 || file.includes("\0") || file.includes("\\") || file.startsWith("/")
    || file.split("/").some(part => part === ".." || part === ".git") || /^[A-Za-z]:/.test(file)) {
    throw new WorkspaceGitError("workspace_git_invalid_path");
  }
  return file;
}
