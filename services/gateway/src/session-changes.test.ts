import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { SessionTimelineEntry } from "./session-history.js";
import {
  buildSessionChanges,
  buildSessionDiffChunk,
  buildSessionFileDiffChunk,
  extractSessionChangeUpdates,
  filterWhitespaceOnlyChanges,
} from "./session-changes.js";

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function diffMessage(diff: string, timestamp = "2026-06-01T01:00:00.000Z"): ServerMessage {
  return {
    type: "session-output",
    sessionId: "s1",
    timestamp,
    payload: {
      sessionId: "s1",
      stream: "event",
      chunk: diff,
      format: "jsonl",
      eventType: "turn/diff/updated",
      jsonPayload: { diff },
    },
  };
}

test("buildSessionChanges 从 unified diff 提炼文件元数据且不返回 diff 正文", () => {
  const summary = buildSessionChanges([
    entry(
      diffMessage(`diff --git a/apps/mobile/lib/a.dart b/apps/mobile/lib/a.dart
--- a/apps/mobile/lib/a.dart
+++ b/apps/mobile/lib/a.dart
@@ -1,2 +1,3 @@
 void main() {
+  print('hi');
 }
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1 +1 @@
-old
+new`),
    ),
  ]);

  assert.equal(summary.changedFilesCount, 2);
  assert.equal(summary.insertions, 2);
  assert.equal(summary.deletions, 1);
  assert.deepEqual(
    summary.files.map((file) => ({ path: file.path, status: file.status })),
    [
      { path: "apps/mobile/lib/a.dart", status: "modified" },
      { path: "README.md", status: "modified" },
    ],
  );
  assert.equal(Object.hasOwn(summary.files[0] as unknown as Record<string, unknown>, "diff"), false);
});

test("extractSessionChangeUpdates 按文件拆分并保留 diff 正文", () => {
  const updates = extractSessionChangeUpdates(entry(diffMessage(`diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+next`)));

  assert.deepEqual(
    updates.map(({ path, insertions, deletions }) => ({ path, insertions, deletions })),
    [{ path: "src/a.ts", insertions: 1, deletions: 1 }],
  );
  assert.match(updates[0].diff, /\+next/);
});

test("extractSessionChangeUpdates 保留重命名前路径", () => {
  const updates = extractSessionChangeUpdates(entry(diffMessage(`diff --git a/src/old.ts b/src/new.ts
similarity index 100%
rename from src/old.ts
rename to src/new.ts`)));

  assert.equal(updates[0].status, "renamed");
  assert.equal(updates[0].path, "src/new.ts");
  assert.equal(updates[0].previousPath, "src/old.ts");
});

test("buildSessionFileDiffChunk 对单文件 diff 分页", () => {
  const lines = [
    "diff --git a/lib/big.dart b/lib/big.dart",
    "--- a/lib/big.dart",
    "+++ b/lib/big.dart",
    "@@ -1 +1 @@",
    ...Array.from({ length: 360 }, (_, index) => `+line ${index}`),
  ];
  const chunk = buildSessionFileDiffChunk([entry(diffMessage(lines.join("\n")))], "lib/big.dart", 0);

  assert.ok(chunk);
  assert.equal(chunk.path, "lib/big.dart");
  assert.equal(chunk.cursor, 0);
  assert.equal(chunk.nextCursor, 300);
  assert.equal(chunk.truncated, true);
  assert.equal(chunk.totalLines, 364);
  assert.equal(chunk.diff.split("\n").length, 300);

  const next = buildSessionFileDiffChunk([entry(diffMessage(lines.join("\n")))], "lib/big.dart", chunk.nextCursor);
  assert.ok(next);
  assert.equal(next.cursor, 300);
  assert.equal(next.truncated, false);
});

test("Diff 忽略空白只移除成对的纯空白改动且保持分页边界", () => {
  const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,3 +1,3 @@
-const value =  1;
+const value = 1;
-const name = "old";
+const name = "next";
 keep();`;
  const filtered = filterWhitespaceOnlyChanges(diff);
  assert.doesNotMatch(filtered, /^[-+]const value/m);
  assert.match(filtered, /^ const value = 1;/m);
  assert.match(filtered, /-const name = "old";/);
  assert.match(filtered, /\+const name = "next";/);

  const chunk = buildSessionDiffChunk(diff, "src/a.ts", 0, 4, true);
  assert.ok(chunk);
  assert.equal(chunk.maxLines, 4);
  assert.equal(chunk.diff.split("\n").length, 4);
  assert.equal(chunk.ignoreWhitespace, true);
});

test("Diff 后续分页返回 split 视图所需的真实起始行号", () => {
  const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -10,4 +20,4 @@
 keep1
-old
+next
 keep2`;
  const chunk = buildSessionDiffChunk(diff, "src/a.ts", 6, 2);
  assert.ok(chunk);
  assert.equal(chunk.oldLineStart, 12);
  assert.equal(chunk.newLineStart, 21);
  assert.equal(chunk.diff, "+next\n keep2");
});
