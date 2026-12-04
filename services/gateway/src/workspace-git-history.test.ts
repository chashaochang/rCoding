import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { WorkspaceGitHistoryService } from "./workspace-git-history.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { handleWorkspaceGitHistoryRoute } from "./workspace-git-route.js";
import { runWorkspaceGitCommand, workspaceGitEnvironment } from "./workspace-git-command.js";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgSign=false", ...args], {
    cwd, encoding: "utf8", env: workspaceGitEnvironment(),
  });
}
async function fixture(t: test.TestContext, commits = 25): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-git-history-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  git(directory, ["init", "-b", "main"]);
  git(directory, ["config", "user.name", "测试作者"]);
  git(directory, ["config", "user.email", "test@example.invalid"]);
  for (let i = 0; i < commits; i++) git(directory, ["commit", "--allow-empty", "-m", "提交 " + i]);
  return directory;
}

test("真实提交按页读取且固定HEAD，新提交不使下一页重复或遗漏", async (t) => {
  const directory = await fixture(t);
  const expected = git(directory, ["log", "--format=%H"]).trim().split("\n");
  const service = new WorkspaceGitHistoryService([directory]);
  const first = await service.load({ workspacePath: directory, limit: 10 });
  assert.equal(first.entries.length, 10);
  assert.equal(first.entries[0]?.subject, "提交 24");
  assert.equal(first.entries[0]?.author, "测试作者");
  assert.ok(first.entries[0]?.committedAt);
  assert.equal(first.hasMore, true);
  git(directory, ["commit", "--allow-empty", "-m", "新插入的提交"]);
  const next = await service.load({ workspacePath: directory, limit: 20, cursor: first.nextCursor! });
  assert.deepEqual([...first.entries, ...next.entries].map((item) => item.hash), expected);
  assert.equal(next.hasMore, false);
  assert.equal(next.nextCursor, null);
  assert.equal(next.snapshotHead, first.snapshotHead);
  assert.equal((await service.load({ workspacePath: directory })).entries[0]?.subject, "新插入的提交");
});

test("热追加根立即开放新仓库，旧游标/缓存继续有效且不重新解析旧根", async (t) => {
  const original = await fixture(t, 3);
  const added = await fixture(t, 1);
  const outside = await fixture(t, 1);
  const service = new WorkspaceGitHistoryService([original]);
  const first = await service.load({ workspacePath: original, limit: 1 });
  await assert.rejects(service.load({ workspacePath: added }), /workspace_not_allowed/);
  service.addAllowedFilesystemRoot(await fs.realpath(added));
  service.addAllowedFilesystemRoot(await fs.realpath(added));
  assert.equal((await service.load({ workspacePath: added })).state, "repository");
  assert.equal((await service.load({ workspacePath: original, limit: 1 })).cached, true);
  const next = await service.load({ workspacePath: original, cursor: first.nextCursor! });
  assert.equal(next.entries.length, 2);
  assert.equal(next.snapshotHead, first.snapshotHead);
  const moved = original + "-moved";
  t.after(() => fs.rm(moved, { recursive: true, force: true }));
  await fs.rename(original, moved); await fs.symlink(outside, original, "dir");
  service.addAllowedFilesystemRoot(added);
  await assert.rejects(service.load({ workspacePath: original }), /workspace_not_allowed/);
  await assert.rejects(service.load({ workspacePath: outside }), /workspace_not_allowed/);
});

test("merge图多页不重复、不跳过分支提交，支持游离HEAD与未提交仓库", async (t) => {
  const directory = await fixture(t, 1);
  git(directory, ["checkout", "-b", "topic"]);
  git(directory, ["commit", "--allow-empty", "-m", "分支提交"]);
  git(directory, ["checkout", "main"]);
  git(directory, ["commit", "--allow-empty", "-m", "主线提交"]);
  git(directory, ["merge", "--no-ff", "topic", "-m", "合并提交"]);
  git(directory, ["checkout", "--detach"]);
  const service = new WorkspaceGitHistoryService([directory]);
  const hashes: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await service.load({ workspacePath: directory, limit: 2, cursor });
    hashes.push(...page.entries.map((item) => item.hash));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  assert.deepEqual(hashes, git(directory, ["log", "--format=%H"]).trim().split("\n"));
  const empty = await fixture(t, 0);
  const page = await new WorkspaceGitHistoryService([empty]).load({ workspacePath: empty });
  assert.equal(page.state, "repository");
  assert.deepEqual(page.entries, []);
  assert.equal(page.hasMore, false);
  assert.equal(page.snapshotHead, null);
});

test("游标篡改、跨仓库、过期与越权工作区均拒绝，缓存不扩大权限", async (t) => {
  const firstRepo = await fixture(t, 3);
  const secondRepo = await fixture(t, 3);
  let now = 1_000_000;
  const service = new WorkspaceGitHistoryService([firstRepo, secondRepo], { now: () => now });
  const first = await service.load({ workspacePath: firstRepo, limit: 1 });
  const cursor = first.nextCursor!;
  await assert.rejects(() => service.load({ workspacePath: firstRepo, cursor: cursor + "x" }), /workspace_git_invalid_cursor/);
  await assert.rejects(() => service.load({ workspacePath: secondRepo, cursor }), /workspace_git_invalid_cursor/);
  now += 30 * 60 * 1000 + 1;
  await assert.rejects(() => service.load({ workspacePath: firstRepo, cursor }), /workspace_git_history_expired/);
  const outside = await fixture(t, 1);
  await assert.rejects(() => service.load({ workspacePath: outside }), /workspace_not_allowed/);
});

test("历史只读，不修改索引且不执行仓库fsmonitor，响应有界并复用缓存", async (t) => {
  const directory = await fixture(t, 25);
  await fs.writeFile(path.join(directory, "tracked"), "original");
  git(directory, ["add", "tracked"]);
  git(directory, ["commit", "-m", "有文件的提交"]);
  await fs.writeFile(path.join(directory, "tracked"), "changed");
  const indexBefore = await fs.readFile(path.join(directory, ".git/index"));
  const marker = path.join(directory, "must-not-run");
  git(directory, ["config", "core.fsmonitor", "touch " + marker]);
  let logs = 0;
  const service = new WorkspaceGitHistoryService([directory], { runner: async (request) => {
    if (request.args.includes("log")) logs++;
    return runWorkspaceGitCommand(request);
  } });
  const first = await service.load({ workspacePath: directory, limit: 999 });
  const second = await service.load({ workspacePath: directory, limit: 999 });
  assert.equal(first.entries.length, 20);
  assert.equal(second.cached, true);
  assert.equal(logs, 1);
  assert.deepEqual(await fs.readFile(path.join(directory, ".git/index")), indexBefore);
  await assert.rejects(() => fs.stat(marker), { code: "ENOENT" });
});

test("相同历史请求合并，超过两个不同读取请求限流", async (t) => {
  const directory = await fixture(t, 4);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reads = 0;
  const service = new WorkspaceGitHistoryService([directory], { runner: async (request) => {
    if (request.args.includes("log")) { reads++; await gate; }
    return runWorkspaceGitCommand(request);
  } });
  const first = service.load({ workspacePath: directory, limit: 1 });
  const duplicate = service.load({ workspacePath: directory, limit: 1 });
  const second = service.load({ workspacePath: directory, limit: 2 });
  while (reads < 2) await new Promise((resolve) => setTimeout(resolve, 5));
  await assert.rejects(() => service.load({ workspacePath: directory, limit: 3 }), /workspace_git_busy/);
  release();
  const pages = await Promise.all([first, duplicate, second]);
  assert.deepEqual(pages[0]?.entries, pages[1]?.entries);
  assert.equal(reads, 2);
});

test("历史认证、非法分页和错误响应不暴露原始异常", async (t) => {
  const directory = await fixture(t, 1);
  const service = new WorkspaceGitHistoryService([directory]);
  const request = { method: "GET", pathname: "/filesystem/workspace/git-history",
    authorized: false, searchParams: new URLSearchParams({ workspacePath: directory }) };
  assert.equal((await handleWorkspaceGitHistoryRoute(request, service))?.statusCode, 401);
  assert.equal((await handleWorkspaceGitHistoryRoute({ ...request, authorized: true }, service))?.statusCode, 200);
  assert.equal((await handleWorkspaceGitHistoryRoute({ ...request, authorized: true,
    searchParams: new URLSearchParams({ workspacePath: directory, limit: "-1" }) }, service))?.statusCode, 400);
  const failure = new WorkspaceGitHistoryService([directory], { runner: async () => {
    throw new Error("secret:private /private/path");
  } });
  const result = await handleWorkspaceGitHistoryRoute({ ...request, authorized: true }, failure);
  assert.equal(result?.statusCode, 503);
  assert.doesNotMatch(JSON.stringify(result), /secret|private/);
});

test("文件快照摘要在缓存过期但状态相同时稳定，变化时不同", async (t) => {
  const directory = await fixture(t, 1);
  let now = 1000;
  const service = new WorkspaceGitStatusService([directory], { now: () => now });
  const first = await service.load({ workspacePath: directory });
  now += 11000;
  assert.equal((await service.load({ workspacePath: directory })).snapshotId, first.snapshotId);
  await fs.writeFile(path.join(directory, "new-file"), "new");
  now += 11000;
  assert.notEqual((await service.load({ workspacePath: directory })).snapshotId, first.snapshotId);
});

test("2006条真实历史持续分页完整读取，LRU最多32页", async (t) => {
  const directory = await fixture(t, 1);
  const initialHead = git(directory, ["rev-parse", "HEAD"]).trim();
  let input = "";
  for (let i = 0; i < 2005; i++) {
    const subject = "c" + String(i).padStart(4, "0");
    input += "commit refs/heads/main\ncommitter Test <test@example.invalid> " + (1760000000 + i)
      + " +0000\ndata 5\n" + subject + "\n" + (i === 0 ? "from " + initialHead + "\n" : "") + "\n";
  }
  execFileSync("git", ["fast-import", "--quiet"], { cwd: directory, input, env: workspaceGitEnvironment() });
  const service = new WorkspaceGitHistoryService([directory]);
  const before = performance.now();
  let cursor: string | undefined;
  let count = 0;
  let last;
  do {
    last = await service.load({ workspacePath: directory, cursor, limit: 20 });
    count += last.entries.length;
    cursor = last.nextCursor ?? undefined;
  } while (cursor);
  assert.equal(count, 2006);
  assert.equal(last.truncated, false);
  assert.equal(last.hasMore, false);
  assert.equal(service.cacheSize, 32);
  console.info("[git-history-performance] 2006 commits, 101 pages, cache=32, ms=" + (performance.now() - before).toFixed(2));
});

test("128KiB输出限制不会展示不完整提交或继续无界翻页", async (t) => {
  const directory = await fixture(t, 1);
  const message = path.join(directory, ".git", "large-message");
  await fs.writeFile(message, "x".repeat(160000));
  git(directory, ["commit", "--allow-empty", "-F", message]);
  const page = await new WorkspaceGitHistoryService([directory]).load({ workspacePath: directory });
  assert.equal(page.truncated, true);
  assert.equal(page.hasMore, false);
  assert.deepEqual(page.entries, []);
});

test("历史缺失对象时不执行partial-clone自动fetch", async (t) => {
  const directory = await fixture(t, 1);
  const hash = git(directory, ["rev-parse", "HEAD"]).trim();
  const marker = path.join(directory, "unexpected-fetch");
  git(directory, ["config", "remote.origin.promisor", "true"]);
  git(directory, ["config", "remote.origin.url", "ext::sh -c 'touch " + marker + "'"]);
  git(directory, ["config", "protocol.ext.allow", "always"]);
  git(directory, ["config", "extensions.partialClone", "origin"]);
  await fs.unlink(path.join(directory, ".git/objects", hash.slice(0, 2), hash.slice(2)));
  await assert.rejects(() => new WorkspaceGitHistoryService([directory]).load({ workspacePath: directory }), /workspace_git_failed/);
  await assert.rejects(() => fs.stat(marker), { code: "ENOENT" });
});
