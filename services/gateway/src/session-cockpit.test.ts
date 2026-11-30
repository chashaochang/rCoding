import test from "node:test";
import assert from "node:assert/strict";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { SessionCockpitStore } from "./session-cockpit.js";

function session(input: Partial<RemoteSession> = {}): RemoteSession {
  return {
    id: "s1",
    title: "会话驾驶舱",
    workspacePath: "/data/project",
    status: "running",
    command: "codex",
    args: [],
    prompt: "实现功能",
    createdAt: "2026-09-10T01:00:00.000Z",
    lastUpdatedAt: "2026-09-10T01:00:00.000Z",
    ...input,
  };
}

function commandMessage(command: string, exitCode = 0, id = "cmd-1"): ServerMessage {
  return {
    type: "session-output",
    sessionId: "s1",
    timestamp: "2026-09-10T01:01:00.000Z",
    payload: {
      sessionId: "s1",
      stream: "event",
      eventType: "item/completed",
      jsonPayload: {
        item: { id, type: "commandExecution", command, exitCode },
      },
    },
  };
}

test("驾驶舱增量统计轮次、工具和验证结果", () => {
  const store = new SessionCockpitStore();
  const current = session();
  store.record(current, {
    message: {
      type: "session-user-input",
      sessionId: "s1",
      timestamp: "2026-09-10T01:00:10.000Z",
      payload: { sessionId: "s1", prompt: "继续" },
    },
  });
  store.record(current, { message: commandMessage("npm test") });

  const snapshot = store.get("s1");
  assert.equal(snapshot?.counts.turns, 1);
  assert.equal(snapshot?.counts.tools, 1);
  assert.equal(snapshot?.verification[0].type, "test");
  assert.equal(snapshot?.verification[0].status, "passed");
  assert.equal(snapshot?.verification[0].detail, "npm test");
  assert.equal(snapshot?.verification[0].exitCode, 0);
  assert.equal(snapshot?.verification[0].timestamp, "2026-09-10T01:01:00.000Z");
});

test("相同工具完成事件不会重复计数", () => {
  const store = new SessionCockpitStore();
  const current = session();
  const message = commandMessage("npm run build");
  store.record(current, { message });
  store.record(current, { message });
  assert.equal(store.get("s1")?.counts.tools, 1);
});

test("失败命令形成失败验证但不从输出文本猜测成功", () => {
  const store = new SessionCockpitStore();
  const current = session();
  store.record(current, { message: commandMessage("npm run build", 1) });
  store.record(current, { message: commandMessage("echo npm publish success", 0, "cmd-2") });

  const snapshot = store.get("s1");
  assert.equal(snapshot?.counts.failures, 1);
  assert.equal(snapshot?.verification[0].status, "failed");
  assert.equal(snapshot?.verification[0].detail, "npm run build");
  assert.equal(snapshot?.verification[0].exitCode, 1);
  assert.equal(snapshot?.verification.some((item) => item.type === "release"), false);
});

test("验证证据限制命令长度和最近条数", () => {
  const store = new SessionCockpitStore();
  const current = session();
  const suffix = "x".repeat(220);
  for (let index = 0; index < 16; index += 1) {
    store.record(current, {
      message: commandMessage(`npm test -- --case=${index} ${suffix}`, 0, `cmd-${index}`),
    });
  }

  const verification = store.get("s1")?.verification || [];
  assert.equal(verification.length, 12);
  assert.match(verification[0]?.detail || "", /--case=4/);
  assert.equal(verification.at(-1)?.detail?.length, 160);
  assert.equal(verification.at(-1)?.detail?.endsWith("..."), true);
});

test("计划和子 Agent 使用最新结构化快照", () => {
  const store = new SessionCockpitStore();
  const current = session();
  store.record(current, {
    message: {
      type: "session-plan-updated",
      sessionId: "s1",
      timestamp: "2026-09-10T01:02:00.000Z",
      payload: {
        sessionId: "s1",
        threadId: "thread-1",
        turnId: "turn-1",
        explanation: null,
        steps: [
          { step: "分析", status: "completed" },
          { step: "编码", status: "inProgress" },
        ],
      },
    },
  });
  store.record(current, {
    message: {
      type: "session-subagents-updated",
      sessionId: "s1",
      timestamp: "2026-09-10T01:03:00.000Z",
      payload: {
        sessionId: "s1",
        threadId: "thread-1",
        agents: [
          { id: "a1", name: "A", status: "running", updatedAt: "2026-09-10T01:03:00.000Z" },
          { id: "a2", name: "B", status: "running", updatedAt: "2026-09-10T01:03:00.000Z" },
        ],
      },
    },
  });

  const snapshot = store.get("s1");
  assert.deepEqual(snapshot?.plan.map((item) => item.status), ["completed", "running"]);
  assert.equal(snapshot?.counts.subagents, 2);
  assert.equal(snapshot?.counts.peakParallelSubagents, 2);
});

test("驾驶舱限制最近活动和产物数量", () => {
  const store = new SessionCockpitStore();
  const current = session();
  for (let index = 0; index < 30; index += 1) {
    store.record(current, {
      message: {
        type: "session-generated-image",
        sessionId: "s1",
        timestamp: `2026-09-10T01:04:${String(index % 60).padStart(2, "0")}.000Z`,
        payload: {
          sessionId: "s1",
          imageId: `image-${index}`,
          sha256: `sha-${index}`,
          mimeType: "image/png",
          byteSize: 1,
          relativePath: `images/${index}.png`,
          historyAvailable: true,
        },
      },
    });
  }

  assert.equal(store.get("s1")?.recentActivities.length, 20);
  assert.equal(store.get("s1")?.artifacts.length, 20);
});
