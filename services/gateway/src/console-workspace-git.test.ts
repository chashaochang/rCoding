import assert from "node:assert/strict";
import test from "node:test";
import { performance } from "node:perf_hooks";
import {
  mergeWorkspaceGitEntries,
  workspaceGitGroups,
  workspaceGitStatusLabel,
  nextSessionSidePanel,
} from "./console-assets/console-workspace-git-data.js";
import { createWorkspaceGitController } from "./console-assets/console-workspace-git.js";

function files(overrides: Record<string, unknown> = {}) {
  return {
    state: "repository", repositoryRoot: "/repo", branch: "main", detached: false,
    snapshotId: "snapshot-a", commit: null,
    counts: { staged: 1, unstaged: 1, untracked: 0 },
    entries: [{ path: "a.ts", indexStatus: "M", worktreeStatus: "M" }],
    sampledAt: "2026-10-08T01:00:00.000Z", truncated: false,
    offset: 0, hasMore: false, nextOffset: null, ...overrides,
  };
}
function history(overrides: Record<string, unknown> = {}) {
  return {
    state: "repository", snapshotHead: "head-a",
    entries: [{ hash: "a".repeat(40), shortHash: "aaaaaaa", subject: "首次提交",
      author: "作者", committedAt: "2026-10-08T01:00:00.000Z" }],
    sampledAt: "2026-10-08T01:00:00.000Z",
    hasMore: false, nextCursor: null, truncated: false, ...overrides,
  };
}
function deferred() {
  let resolve!: (value: any) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no; });
  return { resolve, reject, promise };
}
const context = { workspacePath: "/repo", authKey: "test-account", active: true };

test("Git 分组区分双状态、未跟踪、冲突和重命名", () => {
  const input = [
    { path: "both", indexStatus: "M", worktreeStatus: "M" },
    { path: "new", indexStatus: "?", worktreeStatus: "?" },
    { path: "renamed", originalPath: "old", indexStatus: "R", worktreeStatus: " " },
    { path: "conflict", indexStatus: "U", worktreeStatus: "U" },
  ];
  const grouped = workspaceGitGroups(input);
  assert.deepEqual(grouped.staged.map((x: any) => x.path), ["both", "renamed", "conflict"]);
  assert.deepEqual(grouped.unstaged.map((x: any) => x.path), ["both", "conflict"]);
  assert.deepEqual(grouped.untracked.map((x: any) => x.path), ["new"]);
  assert.equal(workspaceGitStatusLabel(input[3], "staged"), "冲突");
  assert.equal(workspaceGitStatusLabel(input[2], "staged"), "重命名");
});

test("Git 合并按路径/hash去重不截断，侧栏点击互斥", () => {
  const input = Array.from({ length: 2500 }, (_, i) => ({ path: String(i) }));
  assert.equal(mergeWorkspaceGitEntries(input, input, "path").length, 2500);
  for (const current of [null, "files", "details", "git"]) {
    for (const requested of ["files", "details", "git"]) {
      assert.equal(nextSessionSidePanel(current, requested), current === requested ? null : requested);
    }
  }
});

test("Git 未打开不请求，打开并行只读GET且同工作区重复激活不重读", async () => {
  const calls: string[] = [];
  const controller = createWorkspaceGitController({
    requestJson: async (url: string, options: any) => {
      calls.push(url);
      assert.equal(options.method, "GET");
      return url.includes("git-status") ? files() : history();
    },
  });
  await controller.activate({ ...context, active: false });
  assert.equal(calls.length, 0);
  await controller.activate(context);
  await controller.activate(context);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /workspacePath=%2Frepo/);
  assert.match(calls[1], /limit=10/);
  assert.equal(controller.getView().files.entries[0].path, "a.ts");
  controller.deactivate();
  await controller.loadMore("history");
  assert.equal(calls.length, 2);
});

test("Git 关闭/换工作区后迟到结果不回填，重开使用10秒缓存", async () => {
  const late = deferred();
  let clock = 100;
  let calls = 0;
  const controller = createWorkspaceGitController({
    now: () => clock,
    requestJson: async (url: string) => {
      calls++;
      if (url.includes("workspacePath=%2Frepo-a")) return late.promise;
      return url.includes("git-status") ? files() : history();
    },
  });
  const first = controller.activate({ ...context, workspacePath: "/repo-a" });
  await controller.activate({ ...context, workspacePath: "/repo-b" });
  late.resolve(files({ branch: "stale" }));
  await first;
  assert.equal(controller.getView().workspacePath, "/repo-b");
  assert.equal(controller.getView().files.branch, "main");
  controller.deactivate();
  await controller.activate({ ...context, workspacePath: "/repo-b" });
  assert.equal(calls, 4);
  controller.deactivate();
  clock += 10001;
  await controller.activate({ ...context, workspacePath: "/repo-b" });
  assert.equal(calls, 6);
});

test("Git 文件快照变化不拼接，历史固定HEAD滚动追加且单飞", async () => {
  const pending = deferred();
  const calls: string[] = [];
  const controller = createWorkspaceGitController({
    requestJson: async (url: string) => {
      calls.push(url);
      if (url.includes("git-status")) {
        return url.includes("offset=50")
          ? files({ snapshotId: "changed", entries: [{ path: "b.ts" }] })
          : files({ hasMore: true, nextOffset: 50 });
      }
      return url.includes("cursor=next")
        ? pending.promise : history({ hasMore: true, nextCursor: "next" });
    },
  });
  await controller.activate(context);
  await controller.loadMore("files");
  assert.equal(controller.getView().files.entries.length, 1);
  assert.match(controller.getView().filesError, /刷新/);
  const one = controller.loadMore("history");
  const two = controller.loadMore("history");
  pending.resolve(history({ entries: [{ hash: "b".repeat(40), subject: "第二条" }] }));
  await Promise.all([one, two]);
  assert.equal(controller.getView().history.entries.length, 2);
  assert.equal(calls.filter((x) => x.includes("cursor=next")).length, 1);
});

test("Git 单项刷新失败保留旧内容和采样时间，历史HEAD变化不混合", async () => {
  let fail = false;
  const controller = createWorkspaceGitController({
    requestJson: async (url: string) => {
      if (url.includes("git-status")) {
        if (fail) throw new Error("无法读取 Git 状态");
        return files();
      }
      if (url.includes("cursor=next")) return history({ snapshotHead: "other-head" });
      return history({ hasMore: true, nextCursor: "next" });
    },
  });
  await controller.activate(context);
  const old = controller.getView().files;
  fail = true;
  await controller.refresh();
  assert.equal(controller.getView().files, old);
  assert.equal(controller.getView().filesError, "无法读取 Git 状态");
  assert.equal(controller.getView().historyError, "");
  await controller.loadMore("history");
  assert.equal(controller.getView().history.entries.length, 1);
  assert.match(controller.getView().historyError, /刷新/);
});

test("Git认证变化与clear移除缓存，缓存最多8个工作区", async () => {
  let calls = 0;
  const controller = createWorkspaceGitController({
    requestJson: async (url: string) => {
      calls++;
      return url.includes("git-status") ? files() : history();
    },
  });
  for (let i = 0; i < 12; i++) await controller.activate({ ...context, workspacePath: "/repo-" + i });
  assert.equal(controller.cacheSize, 8);
  await controller.activate({ ...context, workspacePath: "/repo-11", authKey: "other-account" });
  assert.equal(calls, 26);
  assert.equal(controller.cacheSize, 1);
  controller.clear();
  assert.equal(controller.cacheSize, 0);
  assert.equal(controller.getView().files, null);
  assert.equal(controller.getView().active, false);
});

test("Git空仓库/非仓库不制造默认分支，输出截断和游标过期保留数据", async () => {
  const controller = createWorkspaceGitController({
    requestJson: async (url: string) => {
      if (url.includes("git-status")) return files({ state: "not-repository", branch: null, entries: [] });
      if (url.includes("cursor=next")) throw Object.assign(new Error("提交记录已过期，请刷新"), { code: "workspace_git_history_expired" });
      return history({ hasMore: true, nextCursor: "next", truncated: true });
    },
  });
  await controller.activate(context);
  assert.equal(controller.getView().files.branch, null);
  await controller.loadMore("history");
  assert.equal(controller.getView().history.entries.length, 1);
  assert.match(controller.getView().historyError, /刷新/);
});

test("Git超过2000项继续分页；分组压力验证", async () => {
  const input = Array.from({ length: 2000 }, (_, i) => ({
    path: i + ".ts", indexStatus: "M", worktreeStatus: "M",
  }));
  let calls = 0;
  const controller = createWorkspaceGitController({
    requestJson: async (url: string) => {
      calls++;
      return url.includes("git-status") ? files({ entries: input, hasMore: true, nextOffset: 2000 }) : history();
    },
  });
  await controller.activate(context);
  await controller.loadMore("files");
  assert.equal(calls, 3);
  const start = performance.now();
  for (let i = 0; i < 100; i++) assert.equal(workspaceGitGroups(input).staged.length, 2000);
  assert.ok(performance.now() - start < 1500);
});
