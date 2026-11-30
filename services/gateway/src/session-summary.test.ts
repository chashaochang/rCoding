import test from "node:test";
import assert from "node:assert/strict";
import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import { buildSessionSummary } from "./session-summary.js";

function session(input: Partial<RemoteSession> = {}): RemoteSession {
  return {
    id: "s1",
    title: "研发任务",
    workspacePath: "/data/remote_vibecoding_app",
    status: input.status ?? "running",
    activeTurnId: "turn-1",
    canResume: true,
    resumeStatus: "resumable",
    command: "codex",
    args: [],
    prompt: "推进研发",
    createdAt: "2026-06-01T00:00:00.000Z",
    lastUpdatedAt: "2026-06-01T01:00:00.000Z",
    ...input,
  };
}

function approval(): ApprovalRequest {
  return {
    id: "a1",
    sessionId: "s1",
    status: "pending",
    summary: "允许执行 npm test",
    reason: "",
    source: "event",
    createdAt: "2026-06-01T00:10:00.000Z",
  };
}

function inputRequest(): InputRequest {
  return {
    id: "i1",
    sessionId: "s1",
    threadId: "thread",
    turnId: "turn",
    itemId: "item",
    backendRequestId: 1,
    status: "pending",
    summary: "选择研发范围",
    questions: [],
    createdAt: "2026-06-01T00:11:00.000Z",
  };
}

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function completedCommand(command: string, timestamp = "2026-06-01T00:20:00.000Z"): ServerMessage {
  return {
    type: "session-output",
    sessionId: "s1",
    timestamp,
    payload: {
      sessionId: "s1",
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        item: {
          type: "commandExecution",
          command,
          exitCode: 0,
          aggregatedOutput: "large output should not leak",
        },
      },
    },
  };
}

function diffEvent(): ServerMessage {
  const diff = `diff --git a/lib/a.dart b/lib/a.dart
--- a/lib/a.dart
+++ b/lib/a.dart
@@ -1 +1,2 @@
+hello`;
  return {
    type: "session-output",
    sessionId: "s1",
    timestamp: "2026-06-01T00:30:00.000Z",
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

test("buildSessionSummary 返回轻量概览和下一步建议", () => {
  const summary = buildSessionSummary({
    session: session(),
    approvals: [approval()],
    inputRequests: [inputRequest()],
    events: [entry(completedCommand("npm test")), entry(diffEvent())],
  });

  assert.equal(summary.sessionId, "s1");
  assert.equal(summary.statusLabel, "执行中");
  assert.equal(summary.nextAction, "先处理 1 个授权请求");
  assert.equal(summary.changedFilesCount, 1);
  assert.equal(summary.latestCommand, "npm test");
  assert.equal(summary.latestTest, "npm test");
  assert.equal(summary.pendingApprovalCount, 1);
  assert.equal(summary.pendingInputCount, 1);
  assert.ok(summary.progressItems.length >= 2);
  assert.equal(JSON.stringify(summary).includes("large output should not leak"), false);
});

for (const transport of ["async-message", "server-request"] as const) {
  test(`buildSessionSummary 的非阻塞 ${transport} 保留待答计数且允许继续插话`, () => {
    const summary = buildSessionSummary({
      session: session(), approvals: [], events: [],
      inputRequests: [{ ...inputRequest(), transport, isBlocking: false }],
    });
    assert.equal(summary.pendingInputCount, 1);
    assert.equal(summary.statusLabel, "执行中");
    assert.equal(summary.nextAction, "等待当前轮完成，必要时可插话调整");
  });
}

test("buildSessionSummary 的旧记录缺省阻塞，混合待答只提示阻塞项", () => {
  const summary = buildSessionSummary({
    session: session(), approvals: [], events: [],
    inputRequests: [inputRequest(), { ...inputRequest(), id: "async", transport: "async-message" }],
  });
  assert.equal(summary.pendingInputCount, 2);
  assert.equal(summary.nextAction, "先回答 1 个选择项");
});

test("buildSessionSummary 的非阻塞问答不影响授权优先级", () => {
  const summary = buildSessionSummary({
    session: session(), approvals: [approval()], events: [],
    inputRequests: [{ ...inputRequest(), transport: "async-message", isBlocking: false }],
  });
  assert.equal(summary.pendingInputCount, 1);
  assert.equal(summary.nextAction, "先处理 1 个授权请求");
});
