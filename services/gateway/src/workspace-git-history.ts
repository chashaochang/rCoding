import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { normalizeAllowedFilesystemRoots } from "./workspace-path.js";
import { runWorkspaceGitCommand, workspaceGitEnvironment, WorkspaceGitError,
  type GitCommandRunner } from "./workspace-git-command.js";
import { resolveWorkspaceGitContext, workspaceGitSafeConfigArgs,
  type WorkspaceGitContext } from "./workspace-git-security.js";

export interface WorkspaceGitHistoryCommit {
  hash: string; shortHash: string; subject: string; author: string; committedAt: string | null;
}
export interface WorkspaceGitHistoryPage {
  state: "repository" | "not-repository";
  entries: WorkspaceGitHistoryCommit[];
  snapshotHead: string | null;
  nextCursor: string | null;
  hasMore: boolean;
  truncated: boolean;
  sampledAt: string;
  cached: boolean;
}
interface Cursor {
  repository: string; head: string; offset: number; expiresAt: number;
}
const validHash = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const cleanText = (value: string, maximum: number): string =>
  value.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, maximum);

function parseCommits(source: Buffer): WorkspaceGitHistoryCommit[] {
  const fields = source.toString("utf8").split("\0");
  const result: WorkspaceGitHistoryCommit[] = [];
  // 每条记录的五个字段都必须以NUL结尾；输出截断时不展示半条提交。
  for (let index = 0; index + 5 < fields.length; index += 5) {
    const hash = fields[index]!.replace(/^\r?\n/, "");
    const shortHash = fields[index + 1]!;
    if (!validHash(hash) || !/^[a-f0-9]{4,64}$/.test(shortHash)) {
      throw new WorkspaceGitError("workspace_git_failed");
    }
    const time = Number(fields[index + 4]) * 1000;
    result.push({ hash, shortHash, subject: cleanText(fields[index + 2]!, 240),
      author: cleanText(fields[index + 3]!, 128),
      committedAt: Number.isFinite(time) && time >= 0 && time <= 8640000000000000
        ? new Date(time).toISOString() : null });
  }
  return result;
}

/** 仅按页读取本地历史：固定HEAD抵抗新提交插入，签名游标不能跨仓库或指定任意Git参数。 */
export class WorkspaceGitHistoryService {
  private readonly secret = randomBytes(32);
  private readonly cache = new Map<string, { expiresAt: number; page: WorkspaceGitHistoryPage }>();
  private readonly pending = new Map<string, Promise<WorkspaceGitHistoryPage>>();
  private readonly runner: GitCommandRunner;
  private readonly now: () => number;
  private active = 0;
  constructor(private readonly allowedRoots: string[], options: {
    runner?: GitCommandRunner; now?: () => number;
  } = {}) {
    this.allowedRoots = normalizeAllowedFilesystemRoots(allowedRoots);
    this.runner = options.runner ?? runWorkspaceGitCommand;
    this.now = options.now ?? Date.now;
  }
  /** 只追加已校验的 canonical 路径，保留已有授权边界、缓存和游标签名密钥。 */
  addAllowedFilesystemRoot(canonicalRoot: string): void {
    if (!this.allowedRoots.includes(canonicalRoot)) this.allowedRoots.push(canonicalRoot);
  }

  get cacheSize(): number { return this.cache.size; }

  async load(input: { workspacePath: string; limit?: number; cursor?: string }): Promise<WorkspaceGitHistoryPage> {
    try {
      const { context } = await resolveWorkspaceGitContext(input.workspacePath, this.allowedRoots);
      if (!context) return this.emptyPage("not-repository");
      const repository = createHash("sha256").update(JSON.stringify([
        context.repositoryRoot, context.gitDir, context.commonDir,
      ])).digest("hex");
      const cursor = input.cursor ? this.decodeCursor(input.cursor, repository) : null;
      const requested = Number.isFinite(input.limit) ? Math.trunc(input.limit!) : 20;
      const limit = Math.max(1, Math.min(20, requested));
      const key = JSON.stringify([repository, input.cursor ?? "", limit]);
      const pending = this.pending.get(key);
      if (pending) return await pending;
      if (this.active >= 2) throw new WorkspaceGitError("workspace_git_busy");
      this.active++;
      const result = this.collect(context, repository, cursor, limit).finally(() => {
        this.active--; this.pending.delete(key);
      });
      this.pending.set(key, result);
      return await result;
    } catch (error) {
      if (error instanceof WorkspaceGitError) throw error;
      throw new WorkspaceGitError("workspace_git_failed");
    }
  }

  private emptyPage(state: WorkspaceGitHistoryPage["state"]): WorkspaceGitHistoryPage {
    return { state, entries: [], snapshotHead: null, nextCursor: null, hasMore: false,
      truncated: false, sampledAt: new Date(this.now()).toISOString(), cached: false };
  }
  private encodeCursor(cursor: Cursor): string {
    const payload = Buffer.from(JSON.stringify(cursor)).toString("base64url");
    return payload + "." + createHmac("sha256", this.secret).update(payload).digest("base64url");
  }
  private decodeCursor(raw: string, repository: string): Cursor {
    if (raw.length > 1024 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(raw)) {
      throw new WorkspaceGitError("workspace_git_invalid_cursor");
    }
    const [payload, signature] = raw.split(".");
    const expected = createHmac("sha256", this.secret).update(payload!).digest();
    const provided = Buffer.from(signature!, "base64url");
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new WorkspaceGitError("workspace_git_invalid_cursor");
    }
    let value: Cursor;
    try { value = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Cursor; }
    catch { throw new WorkspaceGitError("workspace_git_invalid_cursor"); }
    if (!value || value.repository !== repository || !validHash(value.head)
      || !Number.isInteger(value.offset) || value.offset < 1 || value.offset > Number.MAX_SAFE_INTEGER - 20
      || !Number.isFinite(value.expiresAt)) throw new WorkspaceGitError("workspace_git_invalid_cursor");
    if (value.expiresAt <= this.now()) throw new WorkspaceGitError("workspace_git_history_expired");
    return value;
  }

  private async collect(context: WorkspaceGitContext, repository: string, cursor: Cursor | null,
    requestedLimit: number): Promise<WorkspaceGitHistoryPage> {
    const budget = { deadline: Date.now() + 5000, remainingBytes: 128 * 1024 };
    const config = await workspaceGitSafeConfigArgs(context);
    const env = workspaceGitEnvironment();
    const base = ["--no-pager", "--no-optional-locks", "--git-dir=" + context.gitDir,
      "--work-tree=" + context.repositoryRoot, ...config];
    const run = (args: string[]) => this.runner({ cwd: context.repositoryRoot,
      args: [...base, ...args], env, budget });
    const identity = await run(["rev-parse", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"]);
    const locations = identity.stdout.toString("utf8").trimEnd().split("\n");
    if (identity.exitCode !== 0 || identity.truncated || locations.length !== 3
      || path.resolve(context.repositoryRoot, locations[0]!) !== context.repositoryRoot
      || path.resolve(context.repositoryRoot, locations[1]!) !== context.gitDir
      || path.resolve(context.repositoryRoot, locations[2]!) !== context.commonDir) {
      throw new WorkspaceGitError("workspace_git_failed");
    }
    let head = cursor?.head;
    if (!head) {
      const current = await run(["rev-parse", "--verify", "--quiet", "HEAD"]);
      const hash = current.stdout.toString("utf8").trim();
      if (current.exitCode === 1 && !hash && !current.truncated) return this.emptyPage("repository");
      if (current.exitCode !== 0 || current.truncated || !validHash(hash)) {
        throw new WorkspaceGitError("workspace_git_failed");
      }
      head = hash;
    }
    const offset = cursor?.offset ?? 0;
    const limit = requestedLimit;
    const cacheKey = JSON.stringify([repository, head, offset, limit]);
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > this.now()) {
      this.cache.delete(cacheKey); this.cache.set(cacheKey, cached);
      return { ...cached.page, cached: true };
    }
    if (cached) this.cache.delete(cacheKey);
    const log = await run(["log", "--no-show-signature", "--no-decorate", "--no-notes", "--no-color",
      "--max-count=" + (limit + 1), "--skip=" + offset,
      "--format=%H%x00%h%x00%s%x00%an%x00%ct%x00", head, "--"]);
    if (log.exitCode !== 0 && !log.truncated) throw new WorkspaceGitError("workspace_git_failed");
    const commits = parseCommits(log.stdout);
    const nextOffset = offset + Math.min(commits.length, limit);
    const hasMore = !log.truncated && commits.length > limit;
    const page: WorkspaceGitHistoryPage = {
      state: "repository", entries: commits.slice(0, limit), snapshotHead: head,
      hasMore, truncated: log.truncated,
      nextCursor: hasMore ? this.encodeCursor({ repository, head, offset: nextOffset,
        expiresAt: cursor?.expiresAt ?? this.now() + 30 * 60 * 1000 }) : null,
      sampledAt: new Date(this.now()).toISOString(), cached: false,
    };
    this.cache.set(cacheKey, { expiresAt: this.now() + 10000, page });
    while (this.cache.size > 32) this.cache.delete(this.cache.keys().next().value!);
    return page;
  }
}
