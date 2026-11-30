import { normalizeAllowedFilesystemRoots } from "./workspace-path.js";
import { WorkspaceGitError, runWorkspaceGitCommand, type GitCommandRunner } from "./workspace-git-command.js";
import { gitBrowserContext, type GitBrowserContext } from "./workspace-git-browser-context.js";
import { listGitBranches, switchGitBranch } from "./workspace-git-branches.js";
import { gitCommitFiles, gitFileDiff, gitDiffPage, type GitDiffInput } from "./workspace-git-diff.js";

/** 详情按需读取；最多两个读取任务和一个仓库切换，不启动网络 fetch 或后台扫描。 */
export class WorkspaceGitBrowserService {
  private active = 0;
  private readonly switching = new Set<string>();
  private readonly filesCache = new Map<string, { expires: number; files: Awaited<ReturnType<typeof gitCommitFiles>> }>();
  constructor(private readonly allowedRoots: string[], private readonly invalidate: () => Promise<void> = async () => {},
    private readonly runner: GitCommandRunner = runWorkspaceGitCommand) {
    this.allowedRoots = normalizeAllowedFilesystemRoots(allowedRoots);
  }
  addAllowedFilesystemRoot(root: string): void { if (!this.allowedRoots.includes(root)) this.allowedRoots.push(root); }
  private async read<T>(workspace: string, action: (context: GitBrowserContext) => Promise<T>): Promise<T> {
    if (this.active >= 2) throw new WorkspaceGitError("workspace_git_busy");
    this.active++;
    try { return await action(await gitBrowserContext(workspace, this.allowedRoots, this.runner)); }
    finally { this.active--; }
  }
  branches(workspace: string, query: string, offset: number) {
    return this.read(workspace, context => listGitBranches(context, query, offset));
  }
  switchBranch(workspace: string, ref: string, expectedHead?: string) {
    return this.read(workspace, async context => {
      if (this.switching.has(context.commonDir)) throw new WorkspaceGitError("workspace_git_busy");
      this.switching.add(context.commonDir);
      try {
        const result = await switchGitBranch(context, ref, expectedHead);
        await this.invalidate();
        return result;
      } finally { this.switching.delete(context.commonDir); }
    });
  }
  files(workspace: string, commit: string, offset: number) {
    return this.read(workspace, async context => {
      const key = JSON.stringify([context.gitDir, commit]);
      let cached = this.filesCache.get(key);
      if (!cached || cached.expires < Date.now()) {
        cached = { expires: Date.now() + 30000, files: await gitCommitFiles(context, commit) };
        this.filesCache.delete(key); this.filesCache.set(key, cached);
        while (this.filesCache.size > 1 && (this.filesCache.size > 8
          || [...this.filesCache.values()].reduce((sum, item) => sum + item.files.length, 0) > 50000)) {
          this.filesCache.delete(this.filesCache.keys().next().value!);
        }
      }
      const entries = cached.files.slice(offset, offset + 50);
      return { entries, hasMore: offset + entries.length < cached.files.length, nextOffset: offset + entries.length, total: cached.files.length };
    });
  }
  diff(input: GitDiffInput) {
    return this.read(input.workspacePath, async context => gitDiffPage(await gitFileDiff(context, input), input));
  }
}
