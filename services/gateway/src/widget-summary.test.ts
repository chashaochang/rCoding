import test from "node:test";
import assert from "node:assert/strict";
import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { buildWidgetSummary } from "./widget-summary.js";

function session(input: Partial<RemoteSession> & { id: string; status: RemoteSession["status"] }): RemoteSession {
  return {
    id: input.id,
    title: input.title ?? `任务 ${input.id}`,
    workspacePath: input.workspacePath ?? "/data/remote_vibecoding_app",
    status: input.status,
    canResume: input.canResume,
    resumeStatus: input.resumeStatus,
    command: "codex",
    args: [],
    prompt: "test",
    createdAt: input.createdAt ?? "2026-05-22T00:00:00.000Z",
    lastUpdatedAt: input.lastUpdatedAt ?? "2026-05-22T01:00:00.000Z",
    provider: input.provider,
    modelLabel: input.modelLabel,
    latestPrompt: input.latestPrompt,
    hiddenAt: input.hiddenAt,
    finishedAt: input.finishedAt,
    lastTurnFinishedAt: input.lastTurnFinishedAt,
  };
}

function approval(sessionId: string, summary: string): ApprovalRequest {
  return {
    id: `approval-${sessionId}`,
    sessionId,
    status: "pending",
    summary,
    reason: "",
    source: "event",
    createdAt: "2026-05-22T01:20:00.000Z",
  };
}

function inputRequest(sessionId: string): InputRequest {
  return {
    id: `input-${sessionId}`,
    sessionId,
    threadId: "thread",
    turnId: "turn",
    itemId: "item",
    backendRequestId: 1,
    status: "pending",
    summary: "选择发布策略",
    questions: [],
    createdAt: "2026-05-22T01:21:00.000Z",
  };
}

function tokenEvent(sessionId: string, timestamp: string, totalTokens: number, lastTokens: number): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total: {
            totalTokens,
          },
          last: {
            totalTokens: lastTokens,
          },
          modelContextWindow: 200000,
        },
      },
    },
  };
}

function detailedTokenEvent(
  sessionId: string,
  timestamp: string,
  total: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
  last: { inputTokens: number; cachedInputTokens: number; outputTokens: number; totalTokens: number },
): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: "",
      format: "jsonl",
      eventType: "thread/tokenUsage/updated",
      jsonPayload: {
        tokenUsage: {
          total,
          last,
          modelContextWindow: 200000,
        },
      },
    },
  };
}

function assistantCompletedEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: text,
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        item: {
          type: "agentMessage",
          text,
        },
      },
    },
  };
}

function assistantDeltaEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: text,
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        itemId: "agent-1",
        delta: text,
      },
    },
  };
}

function assistantDeltaWithoutChunkEvent(sessionId: string, timestamp: string, text: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      format: "jsonl",
      eventType: "item/agentMessage/delta",
      jsonPayload: {
        itemId: "agent-1",
        delta: text,
      },
    },
  };
}

function commandCompletedEvent(sessionId: string, timestamp: string, command: string): ServerMessage {
  return {
    type: "session-output",
    sessionId,
    timestamp,
    payload: {
      sessionId,
      stream: "event",
      chunk: command,
      format: "jsonl",
      eventType: "item/completed",
      jsonPayload: {
        item: {
          type: "commandExecution",
          command,
        },
      },
    },
  };
}

test("widget summary 优先展示待授权会话，并统计待处理数量", () => {
  const waiting = session({
    id: "waiting",
    status: "completed",
    title: "发布 APK",
    lastUpdatedAt: "2026-05-22T01:30:00.000Z",
  });
  const running = session({
    id: "running",
    status: "running",
    title: "后台执行",
    lastUpdatedAt: "2026-05-22T01:40:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.1.28",
    now: new Date("2026-05-22T02:00:00.000Z"),
    sessions: [running, waiting],
    listApprovals: (sessionId) => sessionId === "waiting" ? [approval(sessionId, "执行 ./gradlew")] : [],
    listInputRequests: (sessionId) => sessionId === "waiting" ? [inputRequest(sessionId)] : [],
    listEvents: () => [],
  });

  assert.equal(summary.primarySession?.id, "waiting");
  assert.equal(summary.primarySession?.statusLabel, "待处理");
  assert.equal(summary.primarySession?.pendingApprovalCount, 1);
  assert.equal(summary.primarySession?.pendingInputCount, 1);
  assert.equal(summary.counts.running, 1);
  assert.equal(summary.counts.waitingApproval, 1);
  assert.equal(summary.counts.pendingInput, 1);
  assert.equal(summary.counts.completed, 1);
  assert.equal(summary.counts.failed, 0);
  assert.equal(summary.counts.cancelled, 0);
});

test("widget summary 会把 token usage 聚合为最近 12 小时趋势", () => {
  const active = session({
    id: "active",
    status: "completed",
    title: "统计 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.1.28",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: assistantCompletedEvent(sessionId, "2026-05-22T02:30:00.000Z", "已经完成小组件状态刷新优化。") },
      { message: tokenEvent(sessionId, "2026-05-22T01:10:00.000Z", 1200, 1200) },
      { message: tokenEvent(sessionId, "2026-05-22T02:20:00.000Z", 4200, 3000) },
    ],
  });

  assert.equal(summary.primarySession?.activitySummary, "最新回复：已经完成小组件状态刷新优化。");
  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 4200);
  assert.equal(summary.primarySession?.tokenUsage?.lastTokens, 3000);
  assert.equal(summary.tokenTrend.totalTokens, 4200);
  assert.equal(summary.tokenTrend.sevenDayTokens, 4200);
  assert.equal(summary.tokenTrend.peakHourlyTokens, 3000);
  assert.equal(summary.tokenTrend.todayTokens, 4200);
});

test("widget summary 活动摘要优先展示最新流式回复和命令状态", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "后台守候诊断",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.2.17",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: commandCompletedEvent(sessionId, "2026-05-22T02:20:00.000Z", "flutter test") },
      { message: assistantDeltaEvent(sessionId, "2026-05-22T02:30:00.000Z", "我正在检查后台守候的最新状态。") },
    ],
  });

  assert.equal(summary.primarySession?.title, "后台守候诊断");
  assert.equal(summary.primarySession?.statusLabel, "执行中");
  assert.equal(summary.primarySession?.activitySummary, "最新回复：我正在检查后台守候的最新状态。");
});

test("widget summary 流式事件缺少 chunk 时仍能读取 delta 摘要", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "后台守候诊断",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.2.17",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: assistantDeltaWithoutChunkEvent(sessionId, "2026-05-22T02:30:00.000Z", "缺少 chunk 也应该可读。") },
    ],
  });

  assert.equal(summary.primarySession?.activitySummary, "最新回复：缺少 chunk 也应该可读。");
});

test("widget summary 当前会话本轮用量使用原始 token 而不是扣缓存后的有效 token", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "长会话 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.1.49",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      {
        message: detailedTokenEvent(
          sessionId,
          "2026-05-22T02:20:00.000Z",
          { inputTokens: 225000, cachedInputTokens: 219000, outputTokens: 500, totalTokens: 225500 },
          { inputTokens: 221808, cachedInputTokens: 221568, outputTokens: 237, totalTokens: 222045 },
        ),
      },
    ],
  });

  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 225500);
  assert.equal(summary.primarySession?.tokenUsage?.lastTokens, 222045);
  assert.equal(summary.tokenTrend.peakHourlyTokens, 222045);
  assert.equal(summary.tokenTrend.todayTokens, 222045);
});

test("widget summary 优先使用 usage ledger 作为小组件全局累计", () => {
  const active = session({
    id: "active",
    status: "completed",
    title: "统计 token",
    lastUpdatedAt: "2026-05-22T02:10:00.000Z",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.1.31",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: (sessionId) => [
      { message: tokenEvent(sessionId, "2026-05-22T02:20:00.000Z", 4200, 3000) },
    ],
    usageLedger: {
      totalTokens: 12000,
      sevenDayTokens: 9000,
      todayTokens: 7000,
      lastHourTokens: 2000,
      peakHourlyTokens: 5000,
      points: [{ hour: "2026-05-22T02:00:00.000Z", tokens: 2000 }],
    },
  });

  assert.equal(summary.primarySession?.tokenUsage?.totalTokens, 4200);
  assert.equal(summary.tokenTrend.totalTokens, 12000);
  assert.equal(summary.tokenTrend.sevenDayTokens, 9000);
  assert.equal(summary.tokenTrend.todayTokens, 7000);
  assert.equal(summary.tokenTrend.windowHours, 1);
});

test("widget summary 标题优先展示最近需求文案", () => {
  const active = session({
    id: "active",
    status: "running",
    title: "第一次需求标题",
    latestPrompt: "最近一轮需求文案",
  });

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.1.41",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [active],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(summary.primarySession?.title, "最近一轮需求文案");
});

test("widget summary 只读取主会话最近动态，不扫描所有会话历史", () => {
  const waiting = session({
    id: "waiting",
    status: "completed",
    title: "等待授权",
    lastUpdatedAt: "2026-05-22T01:30:00.000Z",
  });
  const completed = session({
    id: "completed",
    status: "completed",
    title: "已完成任务",
    lastUpdatedAt: "2026-05-22T01:40:00.000Z",
  });
  const calls: string[] = [];

  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.2.40",
    now: new Date("2026-05-22T03:00:00.000Z"),
    sessions: [completed, waiting],
    listApprovals: (sessionId) => sessionId === "waiting" ? [approval(sessionId, "确认发布")] : [],
    listInputRequests: () => [],
    listEvents: (sessionId) => {
      calls.push(sessionId);
      return [
        { message: assistantCompletedEvent(sessionId, "2026-05-22T02:30:00.000Z", "这是主会话的最新动态。") },
      ];
    },
    usageLedger: {
      totalTokens: 0,
      sevenDayTokens: 0,
      todayTokens: 0,
      lastHourTokens: 0,
      peakHourlyTokens: 0,
      points: [],
    },
  });

  assert.deepEqual(calls, ["waiting"]);
  assert.equal(summary.primarySession?.id, "waiting");
  assert.equal(summary.primarySession?.activitySummary, "需要授权：确认发布");
});

test("widget summary 返回看板时钟和天气字段", () => {
  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.3.9",
    now: new Date("2026-06-24T01:30:00.000Z"),
    sessions: [],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
    clockTimezone: "Asia/Shanghai",
    weather: {
      configured: true,
      city: "杭州",
      displayName: "杭州市 · 浙江省 · 中国",
      temperatureC: 29,
      apparentTemperatureC: 31,
      weatherCode: 1,
      conditionLabel: "少云",
      precipitationProbability: 20,
      sunsetTime: "2026-06-24T19:04",
      updatedAt: "2026-06-24T09:00",
      stale: false,
    },
  });

  assert.equal(summary.clock.timezone, "Asia/Shanghai");
  assert.equal(summary.clock.localTime, "09:30");
  assert.equal(summary.weather.city, "杭州");
  assert.equal(summary.weather.conditionLabel, "少云");
  assert.equal(summary.weather.sunsetTime, "2026-06-24T19:04");
});

test("widget summary 返回最多十二个活跃和两小时内近期会话", () => {
  const now = new Date("2026-07-28T12:00:00.000Z");
  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.4.22",
    now,
    sessions: [
      session({ id: "running-old", status: "running", lastUpdatedAt: "2026-07-27T12:00:00.000Z" }),
      session({ id: "recent", status: "completed", lastUpdatedAt: "2026-07-28T11:30:00.000Z" }),
      session({ id: "expired", status: "completed", lastUpdatedAt: "2026-07-28T08:00:00.000Z" }),
      session({ id: "waiting", status: "waiting-approval", lastUpdatedAt: "2026-07-28T11:50:00.000Z" }),
      session({ id: "starting", status: "starting", lastUpdatedAt: "2026-07-28T11:40:00.000Z" }),
      session({ id: "running", status: "running", lastUpdatedAt: "2026-07-28T11:20:00.000Z" }),
      session({ id: "failed", status: "failed", lastUpdatedAt: "2026-07-28T11:10:00.000Z" }),
      ...Array.from({ length: 10 }, (_, index) => session({
        id: `recent-${index}`,
        status: "completed",
        lastUpdatedAt: new Date(now.getTime() - (index + 1) * 60_000).toISOString(),
      })),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(summary.overlaySessions.length, 12);
  assert.equal(summary.overlaySessions.some((item) => item.id === "expired"), false);
  assert.equal(summary.overlaySessions.some((item) => item.id === "running-old"), true);
  assert.equal(summary.overlaySessions[0]?.id, "waiting");
});

test("widget summary 只为完成和失败会话生成单调结果标识", () => {
  const summary = buildWidgetSummary({
    gatewayName: "rCoding",
    gatewayVersion: "1.4.22",
    now: new Date("2026-07-28T12:00:00.000Z"),
    sessions: [
      session({
        id: "done",
        status: "completed",
        lastUpdatedAt: "2026-07-28T11:00:00.000Z",
        lastTurnFinishedAt: "2026-07-28T10:59:00.000Z",
      }),
      session({ id: "failed", status: "failed", lastUpdatedAt: "2026-07-28T11:10:00.000Z" }),
      session({ id: "running", status: "running", lastUpdatedAt: "2026-07-28T11:20:00.000Z" }),
    ],
    listApprovals: () => [],
    listInputRequests: () => [],
    listEvents: () => [],
  });

  assert.equal(
    summary.overlaySessions.find((item) => item.id === "done")?.resultMarker,
    "completed:2026-07-28T10:59:00.000Z",
  );
  assert.equal(
    summary.overlaySessions.find((item) => item.id === "failed")?.resultMarker,
    "failed:2026-07-28T11:10:00.000Z",
  );
  assert.equal(summary.overlaySessions.find((item) => item.id === "running")?.resultMarker, undefined);
});
