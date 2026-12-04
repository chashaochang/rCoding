import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { GatewayPersistence } from "./persistence.js";
import type { RemoteSession } from "./session.js";
import type { SessionCockpitSnapshot } from "./session-cockpit.js";
import type { SessionChangeIndexSnapshot } from "./session-change-index.js";

function session(revision: number): RemoteSession {
  return {
    id: "session-1",
    title: `revision-${revision}`,
    workspacePath: "/data/workspace",
    status: "completed",
    command: "codex",
    args: [],
    prompt: "persist",
    createdAt: "2026-08-26T00:00:00.000Z",
    lastUpdatedAt: new Date(revision).toISOString(),
  };
}

test("GatewayPersistence 合并保存 sessions.json 并保持原数组格式", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-session-persistence-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    for (let revision = 1; revision <= 100; revision += 1) {
      persistence.saveSessions([session(revision)]);
    }
    await persistence.flushSessions();

    const filePath = path.join(tempDir, "sessions.json");
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as RemoteSession[];
    assert.equal(Array.isArray(parsed), true);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.title, "revision-100");
    assert.equal(new GatewayPersistence(tempDir).loadSessions()[0]?.title, "revision-100");
    assert.deepEqual(
      (await fs.readdir(tempDir)).filter((name) => name.endsWith(".tmp")),
      [],
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("GatewayPersistence 保留 DeepSeek Harness Agent 模式元数据", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-session-preset-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    persistence.saveSessions([{
      ...session(1),
      provider: "deepseek-harness",
      agentPreset: "cordis",
      agentPresetName: "创造模式",
    }]);
    await persistence.flushSessions();

    const reloaded = new GatewayPersistence(tempDir).loadSessions()[0];
    assert.equal(reloaded?.agentPreset, "cordis");
    assert.equal(reloaded?.agentPresetName, "创造模式");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("GatewayPersistence 按会话持久化驾驶舱、索引和独立 diff", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-session-insight-"));
  try {
    const persistence = new GatewayPersistence(tempDir);
    const cockpit: SessionCockpitSnapshot = {
      version: 1,
      sessionId: "session-1",
      completeness: "complete",
      sessionType: "development",
      status: "running",
      counts: {
        turns: 2,
        tools: 3,
        subagents: 0,
        activeSubagents: 0,
        peakParallelSubagents: 0,
        pendingApprovals: 0,
        pendingInputs: 0,
        warnings: 0,
        failures: 0,
      },
      plan: [],
      recentActivities: [],
      verification: [],
      artifacts: [],
      startedAt: "2026-09-10T00:00:00.000Z",
      updatedAt: "2026-09-10T00:01:00.000Z",
    };
    const changes: SessionChangeIndexSnapshot = {
      version: 1,
      sessionId: "session-1",
      files: {
        "src/a.ts": {
          path: "src/a.ts",
          status: "modified",
          insertions: 1,
          deletions: 1,
          hasLargeDiff: false,
          summary: "1 增 / 1 删",
          updatedAt: "2026-09-10T00:01:00.000Z",
          language: "TypeScript",
          module: "src",
        },
      },
      updatedAt: "2026-09-10T00:01:00.000Z",
      completeness: "complete",
    };

    for (let revision = 0; revision < 100; revision += 1) {
      persistence.saveSessionCockpit("session-1", {
        ...cockpit,
        counts: { ...cockpit.counts, tools: revision },
      });
      persistence.saveSessionChangeIndex("session-1", changes);
      persistence.saveSessionDiff("session-1", "src/a.ts", `diff revision ${revision}`);
    }
    await persistence.flushSessionInsights("session-1");

    const reloaded = new GatewayPersistence(tempDir);
    assert.equal(reloaded.loadSessionCockpit("session-1")?.counts.tools, 99);
    assert.equal(reloaded.loadSessionChangeIndex("session-1")?.files["src/a.ts"]?.language, "TypeScript");
    assert.equal(reloaded.loadSessionDiff("session-1", "src/a.ts"), "diff revision 99");
    const insightRoot = path.join(tempDir, "session-insights", "session-1");
    assert.equal((await fs.readdir(path.join(insightRoot, "diffs"))).length, 1);

    await persistence.deleteSessionInsights("session-1");
    await assert.rejects(fs.access(insightRoot));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
