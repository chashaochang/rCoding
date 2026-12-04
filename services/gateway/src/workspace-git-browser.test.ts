import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { WorkspaceGitBrowserService } from "./workspace-git-browser.js";
import { WorkspaceGitStatusService } from "./workspace-git-status.js";
import { handleWorkspaceGitBrowserRoute } from "./workspace-git-browser-route.js";
import { workspaceGitEnvironment } from "./workspace-git-command.js";
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "commit.gpgSign=false", ...args], { cwd, encoding: "utf8", env: workspaceGitEnvironment(), stdio: ["pipe", "pipe", "pipe"] }).trim();
}
async function fixture(t: test.TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-git-browser-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  git(root, "init", "-b", "main"); git(root, "config", "user.name", "Test"); git(root, "config", "user.email", "test@example.invalid");
  await fs.writeFile(path.join(root, "a.txt"), "one\n"); git(root, "add", "."); git(root, "commit", "-m", "first");
  const status = new WorkspaceGitStatusService([root]);
  const service = new WorkspaceGitBrowserService([root], () => status.invalidate());
  return { root, service, status, first: git(root, "rev-parse", "HEAD") };
}
test("分支分页搜索、切换及状态缓存失效", async t => {
  const { root, service, status, first } = await fixture(t);
  for (let i = 0; i < 55; i++) git(root, "branch", `feature/${i}`);
  assert.equal((await service.branches(root, "feature/", 0)).entries.length, 50);
  assert.equal((await service.branches(root, "feature/", 50)).entries.length, 5);
  await status.load({ workspacePath: root });
  await service.switchBranch(root, "refs/heads/feature/1", first);
  assert.equal((await status.load({ workspacePath: root })).branch, "feature/1");
});
test("脏文件与错误HEAD拒绝切换；远程跟踪不执行hooks", async t => {
  const { root, service, first } = await fixture(t);
  git(root, "checkout", "-b", "feature");
  await fs.writeFile(path.join(root, "a.txt"), "feature\n"); git(root, "commit", "-am", "feature");
  const feature = git(root, "rev-parse", "HEAD"); git(root, "checkout", "main");
  await fs.writeFile(path.join(root, "a.txt"), "unsaved\n");
  await assert.rejects(service.switchBranch(root, "refs/heads/feature", first), /workspace_git_switch_conflict/);
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "unsaved\n");
  assert.equal(git(root, "branch", "--show-current"), "main");
  await assert.rejects(service.switchBranch(root, "refs/heads/feature", feature), /workspace_git_changed/);
  git(root, "checkout", "--", "a.txt");
  const marker = path.join(root, "hook-ran");
  await fs.writeFile(path.join(root, ".git/hooks/post-checkout"), `#!/bin/sh\ntouch '${marker}'\n`, { mode: 0o755 });
  git(root, "remote", "add", "origin", "https://example.invalid/no-network.git");
  git(root, "update-ref", "refs/remotes/origin/remote-test", feature);
  await service.switchBranch(root, "refs/remotes/origin/remote-test", first);
  assert.equal(git(root, "branch", "--show-current"), "remote-test");
  await assert.rejects(fs.stat(marker), { code: "ENOENT" });
});
test("提交文件及diff支持根提交、改名、删除、二进制和分页", async t => {
  const { root, service, first } = await fixture(t);
  assert.deepEqual((await service.files(root, first, 0)).entries, [{ path: "a.txt", status: "A" }]);
  assert.match((await service.diff({ workspacePath: root, commit: first, path: "a.txt" })).diff, /\+one/);
  git(root, "mv", "a.txt", "renamed.txt");
  await fs.writeFile(path.join(root, "large.txt"), Array.from({ length: 800 }, (_, i) => `line-${i}\n`).join(""));
  await fs.writeFile(path.join(root, "binary.bin"), Buffer.from([0, 1, 2])); git(root, "add", "."); git(root, "commit", "-m", "changes");
  const hash = git(root, "rev-parse", "HEAD");
  assert.equal((await service.files(root, hash, 0)).entries.find(f => f.path === "renamed.txt")?.originalPath, "a.txt");
  const diff = await service.diff({ workspacePath: root, commit: hash, path: "large.txt" });
  assert.equal(diff.nextCursor, 300); assert.ok(diff.totalLines > 800);
  const next = await service.diff({ workspacePath: root, commit: hash, path: "large.txt", cursor: 300, snapshotId: diff.snapshotId });
  assert.equal(next.cursor, 300); assert.match(next.diff, /line-500/);
  assert.equal((await service.diff({ workspacePath: root, commit: hash, path: "binary.bin" })).binary, true);
  git(root, "rm", "renamed.txt"); git(root, "commit", "-m", "delete");
  assert.match((await service.diff({ workspacePath: root, commit: git(root, "rev-parse", "HEAD"), path: "renamed.txt" })).diff, /-one/);
});
test("当前暂存/未暂存及未跟踪diff，快照与字面路径校验", async t => {
  const { root, service } = await fixture(t);
  await fs.writeFile(path.join(root, "a.txt"), "staged\n"); git(root, "add", "a.txt");
  await fs.writeFile(path.join(root, "a.txt"), "working\n");
  assert.match((await service.diff({ workspacePath: root, path: "a.txt", group: "staged" })).diff, /\+staged/);
  const first = await service.diff({ workspacePath: root, path: "a.txt", group: "unstaged" });
  assert.match(first.diff, /\+working/);
  await fs.writeFile(path.join(root, "a.txt"), "changed-again\n");
  await assert.rejects(service.diff({ workspacePath: root, path: "a.txt", group: "unstaged", snapshotId: first.snapshotId }), /workspace_git_changed/);
  await fs.writeFile(path.join(root, ":(glob)*.txt"), "literal\n");
  assert.match((await service.diff({ workspacePath: root, path: ":(glob)*.txt", group: "untracked" })).diff, /\+literal/);
  await assert.rejects(service.diff({ workspacePath: root, path: "../outside", group: "untracked" }), /workspace_git_invalid_path/);
  await assert.rejects(service.files(root, "HEAD;echo bad", 0), /workspace_git_invalid_ref/);
  await fs.symlink("/etc/passwd", path.join(root, "outside"));
  await assert.rejects(service.diff({ workspacePath: root, path: "outside", group: "untracked" }), /workspace_not_allowed/);
});
test("浏览接口先校验认证、方法和分页参数", async t => {
  const { service, root } = await fixture(t);
  let reads = 0;
  const input = { method: "POST", pathname: "/filesystem/workspace/git-switch", authorized: false,
    searchParams: new URLSearchParams(), readBody: async () => { reads++; return { workspacePath: root, ref: "refs/heads/main" }; } };
  assert.equal((await handleWorkspaceGitBrowserRoute(input, service))?.statusCode, 401); assert.equal(reads, 0);
  assert.equal((await handleWorkspaceGitBrowserRoute({ ...input, authorized: true, method: "GET" }, service))?.statusCode, 405);
  assert.equal((await handleWorkspaceGitBrowserRoute({ ...input, authorized: true, method: "GET", pathname: "/filesystem/workspace/git-branches",
    searchParams: new URLSearchParams({ workspacePath: root, offset: "-1" }) }, service))?.statusCode, 400);
});

test("合并提交仅比较第一父提交，提交文件可越过50条分页", async t => {
  const { root, service } = await fixture(t);
  git(root, "checkout", "-b", "feature");
  for (let i = 0; i < 65; i++) await fs.writeFile(path.join(root, `feature-${i}.txt`), "feature\n");
  git(root, "add", "."); git(root, "commit", "-m", "feature files");
  git(root, "checkout", "main"); await fs.writeFile(path.join(root, "main-only.txt"), "main\n");
  git(root, "add", "."); git(root, "commit", "-m", "main file");
  git(root, "merge", "--no-ff", "feature", "-m", "merge");
  const hash = git(root, "rev-parse", "HEAD");
  const first = await service.files(root, hash, 0), second = await service.files(root, hash, 50);
  assert.equal(first.total, 65); assert.equal(first.entries.length, 50); assert.equal(second.entries.length, 15);
  assert.equal(second.hasMore, false); assert.ok(![...first.entries, ...second.entries].some(f => f.path === "main-only.txt"));
  assert.match((await service.diff({ workspacePath: root, commit: hash, path: "feature-0.txt" })).diff, /\+feature/);
});
