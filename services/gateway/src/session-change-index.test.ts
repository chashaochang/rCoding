import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { SessionChangeIndexStore } from "./session-change-index.js";

function entry(diff: string, timestamp: string, turnId = ""): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-output",
    sessionId: "s1",
    timestamp,
    payload: {
      sessionId: "s1",
      stream: "event",
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: { diff, ...(turnId ? { turnId } : {}) },
    },
  };
  return { message };
}

function turnEntry(turnId: string): SessionTimelineEntry {
  return {
    message: {
      type: "session-output",
      sessionId: "s1",
      timestamp: "2026-09-10T01:00:00.000Z",
      payload: {
        sessionId: "s1",
        stream: "event",
        eventType: "turn/completed",
        jsonPayload: { turnId },
      },
    },
  };
}

test("本轮改动按 turnId 去重，旧快照和未知轮次不冒充零改动", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", turnEntry("first"));
  store.record("s1", entry(modified("src/a.ts", ["old"], ["one"]), "2026-09-10T01:00:01.000Z", "first"));
  store.record("s1", entry(modified("src/a.ts", ["old"], ["two"]), "2026-09-10T01:00:02.000Z", "first"));
  store.record("s1", entry(modified("src/a.ts", ["old"], ["three"]), "2026-09-10T01:00:03.000Z", "second"));
  store.record("s1", turnEntry("empty"));

  assert.deepEqual({ ...store.turnFileCounts("s1", ["first", "second", "empty", "missing"]) }, {
    first: 1,
    second: 1,
    empty: 0,
  });
  const restored = new SessionChangeIndexStore();
  restored.seed(store.snapshot("s1")!);
  assert.deepEqual({ ...restored.turnFileCounts("s1", ["first", "second", "empty"]) }, {
    first: 1,
    second: 1,
    empty: 0,
  });
  const legacy = new SessionChangeIndexStore();
  legacy.seed({
    ...store.snapshot("s1")!,
    turns: undefined,
    turnFiles: undefined,
  });
  assert.deepEqual({ ...legacy.turnFileCounts("s1", ["first", "empty"]) }, {});
});

test("逐轮文件摘要保留路径状态和行数且不携带 diff", () => {
  const store = new SessionChangeIndexStore();
  const timestamp = "2026-09-28T01:00:00.000Z";
  store.record(
    "s1",
    entry(modified("src/a.ts", ["old"], ["one", "two"]), timestamp, "turn-1"),
  );

  assert.deepEqual(store.turnFileChanges("s1", ["turn-1"]), {
    "turn-1": {
      totalCount: 1,
      truncated: false,
      files: [{
        path: "src/a.ts",
        status: "modified",
        insertions: 2,
        deletions: 1,
        updatedAt: timestamp,
      }],
    },
  });
  assert.equal(
    JSON.stringify(store.turnFileChanges("s1", ["turn-1"])).includes("diff --git"),
    false,
  );
});

test("逐轮文件摘要合并重复更新并正确处理重命名和新增后删除", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", entry(
    modified("src/a.ts", ["old"], ["one"]),
    "2026-09-28T01:00:00.000Z",
    "turn-1",
  ));
  store.record("s1", entry(
    modified("src/a.ts", ["old"], ["one", "two"]),
    "2026-09-28T01:00:01.000Z",
    "turn-1",
  ));
  store.record("s1", entry(`diff --git a/src/a.ts b/src/b.ts
similarity index 100%
rename from src/a.ts
rename to src/b.ts`, "2026-09-28T01:00:02.000Z", "turn-1"));
  store.record("s1", entry(`diff --git a/src/temp.ts b/src/temp.ts
new file mode 100644
--- /dev/null
+++ b/src/temp.ts
@@ -0,0 +1 @@
+temp`, "2026-09-28T01:00:03.000Z", "turn-1"));
  store.record("s1", entry(`diff --git a/src/temp.ts b/src/temp.ts
deleted file mode 100644
--- a/src/temp.ts
+++ /dev/null
@@ -1 +0,0 @@
-temp`, "2026-09-28T01:00:04.000Z", "turn-1"));

  const summary = store.turnFileChanges("s1", ["turn-1"])["turn-1"];
  assert.equal(summary.totalCount, 1);
  assert.deepEqual(summary.files.map((file) => file.path), ["src/b.ts"]);
  assert.equal(summary.files[0]?.status, "renamed");
});

test("逐轮文件摘要限制为 32 项并保留真实总数", () => {
  const store = new SessionChangeIndexStore();
  for (let index = 0; index < 33; index += 1) {
    store.record("s1", entry(
      modified(`src/file-${String(index).padStart(2, "0")}.ts`, ["old"], ["new"]),
      `2026-09-28T01:00:${String(index).padStart(2, "0")}.000Z`,
      "turn-large",
    ));
  }

  const summary = store.turnFileChanges("s1", ["turn-large"])["turn-large"];
  assert.equal(summary.files.length, 32);
  assert.equal(summary.totalCount, 33);
  assert.equal(summary.truncated, true);
});

test("旧快照路径可恢复为未知逐轮摘要且不伪造行数", () => {
  const store = new SessionChangeIndexStore();
  store.seed({
    version: 1,
    sessionId: "s1",
    files: {},
    turns: { legacy: ["src/legacy.ts"] },
    completeness: "complete",
  });

  assert.deepEqual(store.turnFileChanges("s1", ["legacy"]), {
    legacy: {
      totalCount: 1,
      truncated: false,
      files: [{
        path: "src/legacy.ts",
        status: "unknown",
        insertions: 0,
        deletions: 0,
        updatedAt: "",
      }],
    },
  });
});

function modified(path: string, removed: string[], added: string[]): string {
  return [
    `diff --git a/${path} b/${path}`,
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
}

test("改动索引同一路径只保留最新完整 diff", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", entry(modified("src/a.ts", ["old"], ["one"]), "2026-09-10T01:00:00.000Z"));
  store.record("s1", entry(modified("src/a.ts", ["old"], ["one", "two"]), "2026-09-10T01:01:00.000Z"));

  const summary = store.getSummary("s1");
  assert.equal(summary.changedFilesCount, 1);
  assert.equal(summary.insertions, 2);
  assert.equal(summary.deletions, 1);
  assert.match(store.getDiff("s1", "src/a.ts") ?? "", /\+two/);
});

test("新增文件随后删除时从本会话净改动移除", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", entry(`diff --git a/src/new.ts b/src/new.ts
new file mode 100644
--- /dev/null
+++ b/src/new.ts
@@ -0,0 +1 @@
+value`, "2026-09-10T01:00:00.000Z"));
  store.record("s1", entry(`diff --git a/src/new.ts b/src/new.ts
deleted file mode 100644
--- a/src/new.ts
+++ /dev/null
@@ -1 +0,0 @@
-value`, "2026-09-10T01:01:00.000Z"));

  assert.equal(store.getSummary("s1").changedFilesCount, 0);
});

test("重命名替换旧路径并保留来源", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", entry(`diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts`, "2026-09-10T01:00:00.000Z"));

  const page = store.list("s1");
  assert.equal(page.files[0].path, "src/new.ts");
  assert.equal(page.files[0].previousPath, "src/old.ts");
  assert.equal(page.files[0].status, "renamed");
});

test("同一轮先编辑再重命名只计最终路径", () => {
  const store = new SessionChangeIndexStore();
  store.record("s1", entry(modified("src/old.ts", ["old"], ["new"]), "2026-09-10T01:00:00.000Z", "turn-rename"));
  store.record("s1", entry(`diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts`, "2026-09-10T01:00:01.000Z", "turn-rename"));

  assert.deepEqual({ ...store.turnFileCounts("s1", ["turn-rename"]) }, { "turn-rename": 1 });
});

test("轮次索引只保留最近 128 轮，淘汰的轮次不报假计数", () => {
  const store = new SessionChangeIndexStore();
  for (let index = 0; index < 130; index += 1) {
    store.record("s1", turnEntry(`turn-${index}`));
  }
  assert.deepEqual({ ...store.turnFileCounts("s1", ["turn-0", "turn-1", "turn-2", "turn-129"]) }, {
    "turn-2": 0,
    "turn-129": 0,
  });
  assert.equal(Object.keys(store.snapshot("s1")?.turns || {}).length, 128);
});

test("改动索引支持搜索、状态筛选和稳定分页", () => {
  const store = new SessionChangeIndexStore();
  for (let index = 0; index < 120; index += 1) {
    store.record(
      "s1",
      entry(
        modified(`src/module-${String(index).padStart(3, "0")}.ts`, ["old"], ["new"]),
        `2026-09-10T01:${String(Math.floor(index / 60)).padStart(2, "0")}:${String(index % 60).padStart(2, "0")}.000Z`,
      ),
    );
  }

  const first = store.list("s1", { limit: 50, query: "module" });
  const second = store.list("s1", { limit: 50, cursor: first.nextCursor });
  assert.equal(first.files.length, 50);
  assert.equal(first.totalCount, 120);
  assert.equal(first.nextCursor, "50");
  assert.equal(second.files.length, 50);
  assert.equal(second.cursor, "50");
  assert.equal(Object.hasOwn(first.files[0] as unknown as Record<string, unknown>, "diff"), false);
});

test("5000 文件查询只返回当前页且快照不包含 diff", () => {
  const store = new SessionChangeIndexStore();
  for (let index = 0; index < 5_000; index += 1) {
    store.record(
      "s1",
      entry(modified(`src/f-${index}.ts`, ["old"], ["new"]), `2026-09-10T01:00:${String(index % 60).padStart(2, "0")}.000Z`),
    );
  }

  const page = store.list("s1", { limit: 50 });
  const snapshot = store.snapshot("s1");
  assert.equal(page.files.length, 50);
  assert.equal(page.totalCount, 5_000);
  assert.equal(JSON.stringify(snapshot).includes("diff --git"), false);
});
