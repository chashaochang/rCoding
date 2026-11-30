import path from "node:path";
import { createHash } from "node:crypto";
import { normalizeAllowedFilesystemRoots } from "./workspace-path.js";
import {
  runWorkspaceGitCommand, workspaceGitEnvironment, WorkspaceGitError,
  type GitCommandRunner,
} from "./workspace-git-command.js";
import {
  resolveWorkspaceGitContext, workspaceGitSafeConfigArgs, type WorkspaceGitContext,
} from "./workspace-git-security.js";

export interface WorkspaceGitEntry {
  path: string;
  indexStatus: string;
  worktreeStatus: string;
  originalPath?: string;
}
export interface WorkspaceGitCommit {
  hash: string;
  shortHash: string;
  subject: string;
  committedAt: string | null;
}
interface GitSnapshot {
  snapshotId: string;
  repositoryRoot: string;
  branch: string | null;
  detached: boolean;
  commit: WorkspaceGitCommit | null;
  counts: { staged: number; unstaged: number; untracked: number };
  entries: WorkspaceGitEntry[];
  sampledAt: string;
  truncated: boolean;
}
export interface WorkspaceGitStatusPage extends Omit<GitSnapshot, "repositoryRoot"> {
  state: "repository" | "not-repository";
  repositoryRoot: string | null;
  offset: number;
  limit: number;
  readEntryCount: number;
  hasMore: boolean;
  nextOffset: number | null;
  cached: boolean;
}

export function parseWorkspaceGitPorcelain(output: Buffer): {
  branch: string | null; detached: boolean; entries: WorkspaceGitEntry[]; truncated: boolean;
} {
  const entries: WorkspaceGitEntry[] = [];
  let cursor = 0;
  let branch: string | null = null;
  let detached = false;
  let truncated = false;
  const next = (): string | null => {
    const end = output.indexOf(0, cursor);
    if (end < 0) return null;
    const value = output.subarray(cursor, end).toString("utf8");
    cursor = end + 1;
    return value;
  };
  while (cursor < output.length) {
    const record = next();
    if (record === null) { truncated = true; break; }
    if (record.startsWith("## ")) {
      const header = record.slice(3);
      detached = /^HEAD(?: |$)/.test(header);
      branch = detached ? null : header.replace(/^(?:No commits yet on |Initial commit on )/, "")
        .split("...")[0]!.split(" [")[0]!;
      if (branch !== null && branch.length > 1024) { branch = null; truncated = true; }
      continue;
    }
    if (record.length < 4 || record[2] !== " " || !/^[ MADRCU?!T]{2}/.test(record)) {
      throw new WorkspaceGitError("workspace_git_failed");
    }
    const entry: WorkspaceGitEntry = { indexStatus: record[0]!, worktreeStatus: record[1]!, path: record.slice(3) };
    // porcelain v1 -z 反转了文本模式的改名顺序：新路径 NUL 旧路径 NUL。
    if (/[RC]/.test(record.slice(0, 2))) {
      const originalPath = next();
      if (originalPath === null) { truncated = true; break; }
      entry.originalPath = originalPath;
    }
    entries.push(entry);
  }
  return { branch, detached, entries, truncated };
}

export class WorkspaceGitStatusService {
  private readonly cache = new Map<string, { expiresAt: number; snapshot: GitSnapshot }>();
  private readonly pending = new Map<string, Promise<GitSnapshot>>();
  private active = 0;
  private readonly runner: GitCommandRunner;
  private readonly now: () => number;
  constructor(private readonly allowedRoots: string[], options: {
    runner?: GitCommandRunner; now?: () => number;
  } = {}) {
    this.allowedRoots = normalizeAllowedFilesystemRoots(allowedRoots);
    this.runner = options.runner ?? runWorkspaceGitCommand;
    this.now = options.now ?? Date.now;
  }
  /** 仅接收存储层校验过的 canonical 路径；绝不再次 realpath 已有授权根。 */
  addAllowedFilesystemRoot(canonicalRoot: string): void {
    if (!this.allowedRoots.includes(canonicalRoot)) this.allowedRoots.push(canonicalRoot);
  }

  async invalidate(): Promise<void> {
    await Promise.allSettled([...this.pending.values()]);
    this.cache.clear();
  }

  get cacheSize(): number { return this.cache.size; }

  async load(input: { workspacePath: string; offset?: number; limit?: number }): Promise<WorkspaceGitStatusPage> {
    const offset = Math.max(0, Math.trunc(input.offset ?? 0));
    const limit = Math.max(1, Math.min(50, Math.trunc(input.limit ?? 50)));
    try {
      // 命中缓存前仍验证工作区和元数据真实位置，缓存不能绕过授权校验。
      const { context } = await resolveWorkspaceGitContext(input.workspacePath, this.allowedRoots);
      if (!context) return { state: "not-repository", repositoryRoot: null, branch: null, detached: false,
        snapshotId: "", commit: null, counts: { staged: 0, unstaged: 0, untracked: 0 }, entries: [],
        sampledAt: new Date(this.now()).toISOString(), truncated: false, offset, limit,
        readEntryCount: 0, hasMore: false, nextOffset: null, cached: false };
      const key = JSON.stringify([context.repositoryRoot, context.gitDir, context.commonDir]);
      let cached = false;
      let snapshot: GitSnapshot;
      const entry = this.cache.get(key);
      if (entry && entry.expiresAt > this.now()) {
        this.cache.delete(key);
        this.cache.set(key, entry);
        cached = true;
        snapshot = entry.snapshot;
      } else {
        if (entry) this.cache.delete(key);
        let pending = this.pending.get(key);
        if (!pending) {
          if (this.active >= 2) throw new WorkspaceGitError("workspace_git_busy");
          this.active++;
          pending = this.collect(context).then((result) => {
            this.cache.set(key, { expiresAt: this.now() + 10000, snapshot: result });
            while (this.cache.size > 1 && (this.cache.size > 32
              || [...this.cache.values()].reduce((sum, item) => sum + item.snapshot.entries.length, 0) > 50000)) this.cache.delete(this.cache.keys().next().value!);
            return result;
          }).finally(() => { this.active--; this.pending.delete(key); });
          this.pending.set(key, pending);
        }
        snapshot = await pending;
      }
      const entries = snapshot.entries.slice(offset, offset + limit);
      const hasMore = offset + entries.length < snapshot.entries.length;
      return { ...snapshot, entries, state: "repository", offset, limit,
        readEntryCount: snapshot.entries.length, hasMore, nextOffset: hasMore ? offset + entries.length : null, cached };
    } catch (error) {
      if (error instanceof WorkspaceGitError) throw error;
      throw new WorkspaceGitError("workspace_git_failed");
    }
  }

  private async collect(context: WorkspaceGitContext): Promise<GitSnapshot> {
    const budget = { deadline: Date.now() + 5000, remainingBytes: 16 * 1024 * 1024 };
    const configArgs = await workspaceGitSafeConfigArgs(context);
    const base = ["--no-pager", "--no-optional-locks", "--git-dir=" + context.gitDir,
      "--work-tree=" + context.repositoryRoot, ...configArgs];
    const env = workspaceGitEnvironment();
    const run = (args: string[]) => this.runner({
      cwd: context.repositoryRoot, args: [...base, ...args], env, budget,
    });
    const identity = await run(["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]);
    const locations = identity.stdout.toString("utf8").trimEnd().split("\n");
    if (identity.exitCode !== 0 || identity.truncated || locations.length !== 3
      || path.resolve(context.repositoryRoot, locations[0]!) !== context.repositoryRoot
      || path.resolve(context.repositoryRoot, locations[1]!) !== context.gitDir
      || path.resolve(context.repositoryRoot, locations[2]!) !== context.commonDir) {
      throw new WorkspaceGitError("workspace_git_failed");
    }
    const log = await run(["log", "-1", "--no-show-signature", "--no-decorate", "--no-notes", "--no-color",
      "--format=%H%x00%h%x00%s%x00%ct%x00"]);
    let commit: WorkspaceGitCommit | null = null;
    const [hash, shortHash, subject, timestamp] = log.stdout.toString("utf8").split("\0");
    if (log.exitCode === 0 && !log.truncated && hash?.match(/^[a-f0-9]{40,64}$/)
      && shortHash?.match(/^[a-f0-9]{4,64}$/)) {
      const time = Number(timestamp) * 1000;
      commit = { hash, shortHash, subject: (subject ?? "").slice(0, 240),
        committedAt: Number.isFinite(time) && time >= 0 && time <= 8640000000000000
          ? new Date(time).toISOString() : null };
    }
    const status = await run(["status", "--porcelain=v1", "-z", "--branch", "--untracked-files=all",
      "--ignore-submodules=all", "--no-ahead-behind"]);
    if (status.exitCode !== 0 && !status.truncated) throw new WorkspaceGitError("workspace_git_failed");
    if (status.truncated) throw new WorkspaceGitError("workspace_git_too_large");
    const parsed = parseWorkspaceGitPorcelain(status.stdout);
    if (parsed.truncated) throw new WorkspaceGitError("workspace_git_failed");
    const counts = { staged: 0, unstaged: 0, untracked: 0 };
    for (const entry of parsed.entries) {
      if (entry.indexStatus === "?" && entry.worktreeStatus === "?") counts.untracked++;
      else {
        if (entry.indexStatus !== " ") counts.staged++;
        if (entry.worktreeStatus !== " ") counts.unstaged++;
      }
    }
    // 摘要只覆盖已读取的状态内容，缓存过期但内容未变时仍能连续追加；截断仍明确标识。
    const snapshotId = createHash("sha256").update(status.stdout).digest("hex");
    return { snapshotId, repositoryRoot: context.repositoryRoot, branch: parsed.branch, detached: parsed.detached,
      commit, counts, entries: parsed.entries, sampledAt: new Date(this.now()).toISOString(),
      truncated: parsed.truncated || status.truncated || log.truncated };
  }
}
