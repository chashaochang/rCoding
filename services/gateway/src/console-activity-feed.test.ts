import assert from "node:assert/strict";
import test from "node:test";
import { buildConsoleActivityFeed } from "./console-activity-feed.js";
import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";

function session(input: Pick<RemoteSession, "id" | "title" | "workspacePath" | "status"> & Partial<RemoteSession>): RemoteSession {
  return {
    command: "codex",
    args: [],
    prompt: input.title,
    createdAt: "2026-06-30T00:00:00.000Z",
    lastUpdatedAt: "2026-06-30T00:30:00.000Z",
    ...input,
  };
}

function entry(message: ServerMessage): SessionTimelineEntry {
  return { message };
}

function outputEvent(
  sessionId: string,
  timestamp: string,
  eventType: string,
  jsonPayload: Record<string, unknown>,
  chunk?: string,
): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      eventType,
      jsonPayload,
      chunk,
    },
  };
}

function approval(sessionId: string, timestamp: string): ServerMessage {
  const approvalRequest: ApprovalRequest = {
    id: "approval-1",
    sessionId,
    status: "pending",
    summary: "允许运行测试命令",
    reason: "",
    source: "event",
    requestMethod: "exec",
    command: "npm test",
    createdAt: timestamp,
    rawEvent: "raw approval secret",
  };
  return {
    type: "approval-requested",
    sessionId,
    timestamp,
    payload: { sessionId, approval: approvalRequest },
  };
}

function inputRequest(sessionId: string, timestamp: string): ServerMessage {
  const request: InputRequest = {
    id: "input-1",
    sessionId,
    threadId: "thread-1",
    turnId: "turn-1",
    itemId: "item-1",
    backendRequestId: "backend-1",
    status: "pending",
    summary: "需要选择发布范围",
    questions: [{
      id: "scope",
      header: "范围",
      question: "选择范围",
      isOther: false,
      isSecret: false,
      options: [
        { label: "只验证", description: "只跑测试" },
        { label: "构建", description: "构建产物" },
      ],
    }],
    createdAt: timestamp,
  };
  return {
    type: "input-requested",
    sessionId,
    timestamp,
    payload: { sessionId, request },
  };
}

const sessions = [
  session({
    id: "s1",
    title: "新增 Console",
    workspacePath: "/data/app",
    status: "running",
    lastUpdatedAt: "2026-06-30T00:20:00.000Z",
  }),
];

const eventsBySession = {
  s1: [
    entry(outputEvent("s1", "2026-06-30T00:01:00.000Z", "item/completed", {
      item: {
        type: "commandExecution",
        id: "cmd-1",
        command: "npm test",
        exitCode: 0,
        aggregatedOutput: "large secret output ".repeat(200),
      },
    })),
    entry(outputEvent("s1", "2026-06-30T00:02:00.000Z", "turn/diff/updated", {
      diff: "diff --git a/secret b/secret\n+secret-token".repeat(100),
      systemPrompt: "hidden system prompt",
    })),
    entry(approval("s1", "2026-06-30T00:03:00.000Z")),
    entry(inputRequest("s1", "2026-06-30T00:04:00.000Z")),
    entry(outputEvent("s1", "2026-06-30T00:05:00.000Z", "thread/tokenUsage/updated", {
      tokenUsage: {
        total: { totalTokens: 1200 },
        last: { totalTokens: 300 },
      },
    })),
    entry({
      type: "error",
      sessionId: "s1",
      timestamp: "2026-06-30T00:05:30.000Z",
      payload: {
        code: "process_spawn_failed",
        message: "Codex 启动失败",
        details: { raw: "error secret" },
      },
    }),
    entry({
      type: "session-status",
      sessionId: "s1",
      timestamp: "2026-06-30T00:06:00.000Z",
      payload: {
        sessionId: "s1",
        status: "running",
        session: sessions[0],
      },
    }),
  ],
};

test("buildConsoleActivityFeed 生成安全活动摘要", () => {
  const feed = buildConsoleActivityFeed({
    sessions,
    eventsBySession,
    limit: 20,
    now: new Date("2026-06-30T00:10:00.000Z"),
  });

  assert.equal(feed.items.some((item) => item.type === "session-status"), true);
  assert.equal(feed.items.some((item) => item.type === "approval"), true);
  assert.equal(feed.items.some((item) => item.type === "input"), true);
  assert.equal(feed.items.some((item) => item.type === "error"), true);
  assert.equal(feed.items.some((item) => item.type === "command"), false);
  assert.equal(feed.items.some((item) => item.type === "change"), false);
  assert.equal(feed.items.some((item) => item.type === "token"), false);
  assert.equal(feed.items.some((item) => item.label === "助手回复"), false);
  assert.equal(feed.items.some((item) => /npm test|文件|Token|助手/.test(item.detail)), false);
  const serialized = JSON.stringify(feed);
  assert.equal(serialized.includes("large secret output"), false);
  assert.equal(serialized.includes("secret-token"), false);
  assert.equal(serialized.includes("hidden system prompt"), false);
  assert.equal(serialized.includes("raw approval secret"), false);
  assert.equal(serialized.includes("error secret"), false);
  assert.equal(serialized.includes("允许运行测试命令"), true);
  assert.equal(serialized.includes("需要选择发布范围"), true);
  assert.equal(serialized.includes("process_spawn_failed"), true);
});

test("buildConsoleActivityFeed 在最近事件没有重要节点时仍生成任务流水", () => {
  const feed = buildConsoleActivityFeed({
    sessions: [
      session({
        id: "metadata-only",
        title: "只剩底层事件",
        workspacePath: "/data/app",
        status: "completed",
        lastTurnStartedAt: "2026-06-30T00:01:00.000Z",
        lastTurnFinishedAt: "2026-06-30T00:05:00.000Z",
        lastUpdatedAt: "2026-06-30T00:05:00.000Z",
      }),
    ],
    eventsBySession: {
      "metadata-only": [
        entry(outputEvent("metadata-only", "2026-06-30T00:05:01.000Z", "thread/tokenUsage/updated", {
          tokenUsage: {
            total: { totalTokens: 1200 },
            last: { totalTokens: 300 },
          },
        })),
      ],
    },
    limit: 20,
    now: new Date("2026-06-30T00:10:00.000Z"),
  });

  assert.equal(feed.items.some((item) => item.label === "任务开始"), true);
  assert.equal(feed.items.some((item) => item.label === "任务结束"), true);
  assert.equal(feed.items.some((item) => item.type === "token"), false);
});

test("buildConsoleActivityFeed 支持 cursor 分页并限制最大 limit", () => {
  const firstPage = buildConsoleActivityFeed({
    sessions,
    eventsBySession,
    limit: 2,
    now: new Date("2026-06-30T00:10:00.000Z"),
  });

  assert.equal(firstPage.items.length, 2);
  assert.equal(firstPage.hasMore, true);
  assert.ok(firstPage.nextCursor);

  const secondPage = buildConsoleActivityFeed({
    sessions,
    eventsBySession,
    limit: 999,
    cursor: firstPage.nextCursor,
    now: new Date("2026-06-30T00:10:00.000Z"),
  });

  assert.equal(secondPage.items.length <= 100, true);
  assert.notEqual(secondPage.items[0]?.id, firstPage.items[0]?.id);
  assert.equal(secondPage.items.some((item) => item.id === firstPage.items[1]?.id), false);
});
