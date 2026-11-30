import assert from "node:assert/strict";
import { test } from "node:test";
import { SessionChangeIndexStore } from "./session-change-index.js";
import {
  buildSessionDiffChunkFromIndex,
  buildSessionDiffLineIndex,
} from "./session-changes.js";
import { SessionCockpitStore } from "./session-cockpit.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";

const session: RemoteSession = {
  id: "performance-session",
  title: "性能边界",
  workspacePath: "/data/project",
  status: "running",
  command: "codex",
  args: [],
  prompt: "实现功能",
  createdAt: "2026-09-10T00:00:00.000Z",
  lastUpdatedAt: "2026-09-10T00:00:00.000Z",
};

function timeline(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

test("会话驾驶舱在 2000 条实时事件后仍保持 64KiB 内轻量快照", () => {
  const store = new SessionCockpitStore();
  for (let index = 0; index < 2_000; index += 1) {
    store.record(session, timeline({
      type: "session-user-input",
      sessionId: session.id,
      timestamp: new Date(Date.UTC(2026, 8, 10, 0, 0, index)).toISOString(),
      payload: { sessionId: session.id, prompt: `round ${index}` },
    }));
  }
  const snapshot = store.get(session.id);
  assert.ok(snapshot);
  assert.equal(snapshot.counts.turns, 2_000);
  assert.ok(snapshot.recentActivities.length <= 20);
  assert.ok(Buffer.byteLength(JSON.stringify(snapshot), "utf8") < 64 * 1024);
});

test("5000 个改动文件只返回当前 50 项且摘要不携带 Diff 正文", () => {
  const store = new SessionChangeIndexStore();
  for (let index = 0; index < 5_000; index += 1) {
    const filePath = `src/modules/module-${index}.ts`;
    const diff = `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n@@ -1 +1 @@\n-old\n+next`;
    store.record(session.id, timeline({
      type: "session-output",
      sessionId: session.id,
      timestamp: new Date(Date.UTC(2026, 8, 10, 0, 0, index)).toISOString(),
      payload: {
        sessionId: session.id,
        stream: "event",
        eventType: "turn/diff/updated",
        jsonPayload: { diff },
      },
    }));
  }
  const page = store.list(session.id, { limit: 50 });
  const summary = store.getSummary(session.id, 5);
  assert.equal(page.totalCount, 5_000);
  assert.equal(page.files.length, 50);
  assert.equal(summary.files.length, 5);
  assert.equal(JSON.stringify(page).includes("diff --git"), false);
  assert.equal(JSON.stringify(summary).includes("diff --git"), false);
});

test("10 万行 Diff 建立一次索引后每页只截取 300 行", () => {
  const diff = [
    "diff --git a/src/big.ts b/src/big.ts",
    "--- a/src/big.ts",
    "+++ b/src/big.ts",
    "@@ -1,100000 +1,100000 @@",
    ...Array.from({ length: 100_000 }, (_, index) => `+line ${index}`),
  ].join("\n");
  const index = buildSessionDiffLineIndex(diff);
  const first = buildSessionDiffChunkFromIndex(index, "src/big.ts", 0, 300);
  const last = buildSessionDiffChunkFromIndex(index, "src/big.ts", 99_900, 300);
  assert.ok(first);
  assert.ok(last);
  assert.equal(index.lineOffsets.length, 100_004);
  assert.equal(first.diff.split("\n").length, 300);
  assert.ok(last.diff.split("\n").length <= 300);
  assert.equal(first.nextCursor, 300);
});
