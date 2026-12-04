import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GatewayPersistence } from "./persistence.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { SessionInsightService } from "./session-insight-service.js";
import type { SessionTimelineEntry } from "./session-history.js";

function session(): RemoteSession {
  return {
    id: "s1",
    title: "洞察恢复",
    workspacePath: "/data/project",
    status: "completed",
    command: "codex",
    args: [],
    prompt: "实现",
    createdAt: "2026-09-10T00:00:00.000Z",
    lastUpdatedAt: "2026-09-10T00:10:00.000Z",
  };
}

function userEntry(index: number): SessionTimelineEntry {
  const message: ServerMessage = {
    type: "session-user-input",
    sessionId: "s1",
    timestamp: `2026-09-10T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
    payload: { sessionId: "s1", prompt: `round ${index}` },
  };
  return { message };
}

function diffEntry(turnId = "turn-1"): SessionTimelineEntry {
  const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1 +1 @@
-old
+next`;
  return {
    message: {
      type: "session-output",
      sessionId: "s1",
      timestamp: "2026-09-10T00:10:00.000Z",
      payload: {
        sessionId: "s1",
        stream: "event",
        eventType: "turn/diff/updated",
        jsonPayload: { diff, turnId },
      },
    },
  };
}

test("会话洞察从有界历史单飞恢复并持久化", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-insight-service-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    const current = session();
    const entries = [userEntry(1), userEntry(2), diffEntry()];
    let loadCount = 0;
    const service = new SessionInsightService({
      persistence,
      getSession: () => current,
      loadRecentEntries: (_sessionId, maxEntries) => {
        loadCount += 1;
        assert.equal(maxEntries, 5_000);
        return entries;
      },
      hasEarlierHistory: () => false,
    });

    const [overview, changes] = await Promise.all([
      service.getOverview(current),
      service.getChangesSummary(current),
    ]);
    assert.equal(loadCount, 1);
    assert.equal(overview.counts.turns, 2);
    assert.equal(overview.completeness, "complete");
    assert.equal(changes.changedFilesCount, 1);
    assert.match(await service.getDiff(current, "src/a.ts") ?? "", /\+next/);
    assert.deepEqual(await service.getTurnFileChanges(current, ["turn-1"]), {
      "turn-1": {
        totalCount: 1,
        truncated: false,
        files: [{
          path: "src/a.ts",
          status: "modified",
          insertions: 1,
          deletions: 1,
          updatedAt: "2026-09-10T00:10:00.000Z",
        }],
      },
    });

    await service.flush();
    assert.equal(persistence.loadSessionCockpit("s1")?.counts.turns, 2);
    assert.equal(persistence.loadSessionChangeIndex("s1")?.files["src/a.ts"]?.path, "src/a.ts");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("已有持久化逐轮索引时查询不会重新扫描历史", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-insight-restored-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    const current = session();
    const writer = new SessionInsightService({
      persistence,
      getSession: () => current,
      loadRecentEntries: () => [],
      hasEarlierHistory: () => false,
    });
    writer.record("s1", diffEntry());
    await writer.flush();

    let loadCount = 0;
    const restored = new SessionInsightService({
      persistence,
      getSession: () => current,
      loadRecentEntries: () => {
        loadCount += 1;
        return [];
      },
      hasEarlierHistory: () => true,
    });

    assert.deepEqual(
      { ...await restored.getTurnFileCounts(current, ["turn-1"]) },
      { "turn-1": 1 },
    );
    assert.equal(
      (await restored.getTurnFileChanges(current, ["turn-1"]))["turn-1"]
        ?.files[0]?.path,
      "src/a.ts",
    );
    assert.equal(loadCount, 0);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("存在更早归档时标记为有界恢复", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-insight-bounded-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    const current = session();
    const service = new SessionInsightService({
      persistence,
      getSession: () => current,
      loadRecentEntries: () => [userEntry(1)],
      hasEarlierHistory: () => true,
    });

    const overview = await service.getOverview(current);
    assert.equal(overview.completeness, "bounded-recovery");
    assert.equal((await service.getChangesSummary(current)).completeness, "bounded-recovery");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("实时事件在 250ms 窗口内合并元数据写入", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-insight-live-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    const current = session();
    const service = new SessionInsightService({
      persistence,
      getSession: () => current,
      loadRecentEntries: () => [],
      hasEarlierHistory: () => false,
    });

    for (let index = 0; index < 100; index += 1) {
      service.record("s1", userEntry(index));
    }
    await service.flush();
    assert.equal(persistence.loadSessionCockpit("s1")?.counts.turns, 100);
    await service.delete("s1");
    assert.equal(persistence.loadSessionCockpit("s1"), undefined);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
