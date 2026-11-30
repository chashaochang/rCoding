import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import type { ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { translateClaudeSubagentTask } from "./claude-subagent-task-events.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { ClaudeTaskDetailRouter } from "./claude-task-detail-router.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import type { ServerMessage, SessionSubagent, SessionSubagentsUpdatedPayload } from "./protocol.js";
import { SessionHistoryStore, type SessionTimelineEntry } from "./session-history.js";
import type { RemoteSession } from "./session.js";
import { SessionStore } from "./session-store.js";

const started = {
  type: "system",
  subtype: "task_started",
  task_id: "task-1",
  task_type: "local_agent",
  subagent_type: "Explore",
  description: "梳理会话流水加载链路\n第二行细节",
  prompt: "找出首屏白屏原因",
};

test("Claude task_started 只把 local_agent 子 Agent 识别为子 Agent", () => {
  const update = translateClaudeSubagentTask(started, new Set());
  assert.deepEqual(update, {
    agentId: "task-1",
    name: "梳理会话流水加载链路",
    role: "Explore",
    task: "梳理会话流水加载链路",
    summary: "找出首屏白屏原因",
    status: "running",
    activityType: "starting",
    activitySummary: "子 Agent 正在处理任务",
  });
  // 后台 Bash、ambient 任务不进入子 Agent 列表。
  assert.equal(translateClaudeSubagentTask({ ...started, task_type: "local_bash" }, new Set()), undefined);
  assert.equal(translateClaudeSubagentTask({ ...started, ambient: true }, new Set()), undefined);
  // 旧 CLI 没有 task_type 时以 subagent_type 判定。
  const { task_type: _taskType, ...legacy } = started;
  assert.equal(translateClaudeSubagentTask(legacy, new Set())?.agentId, "task-1");
  assert.equal(
    translateClaudeSubagentTask({ ...legacy, subagent_type: undefined }, new Set()),
    undefined,
  );
});

test("Claude task 进度与结束只作用于已登记的子 Agent", () => {
  const known = new Set(["task-1"]);
  const progress = { type: "system", subtype: "task_progress", task_id: "task-1", last_tool_name: "Grep" };
  assert.equal(translateClaudeSubagentTask(progress, new Set()), undefined);
  assert.deepEqual(translateClaudeSubagentTask(progress, known), {
    agentId: "task-1",
    status: "running",
    activityType: "tool",
    activitySummary: "正在使用 Grep",
  });
  assert.deepEqual(
    translateClaudeSubagentTask(
      { type: "system", subtype: "task_notification", task_id: "task-1", status: "completed", summary: "定位到 3 处" },
      known,
    ),
    {
      agentId: "task-1",
      status: "completed",
      result: "定位到 3 处",
      activityType: "completed",
      activitySummary: "子 Agent 已完成",
    },
  );
  assert.equal(
    translateClaudeSubagentTask(
      { type: "system", subtype: "task_notification", task_id: "task-1", status: "stopped", summary: "" },
      known,
    )?.status,
    "interrupted",
  );
  assert.equal(
    translateClaudeSubagentTask(
      { type: "system", subtype: "task_updated", task_id: "task-1", patch: { status: "failed", error: "超时" } },
      known,
    )?.error,
    "超时",
  );
  assert.equal(
    translateClaudeSubagentTask(
      { type: "system", subtype: "task_updated", task_id: "task-1", patch: { is_backgrounded: true } },
      known,
    ),
    undefined,
  );
});

test("Claude usage.tool_uses 保留合法累计值，缺失和非法值保持未知", () => {
  const known = new Set(["task-1"]);
  for (const event of [
    { subtype: "task_progress" },
    ...["completed", "failed", "stopped"].map((status) => ({ subtype: "task_notification", status })),
  ]) {
    for (const count of [0, 1, 27, Number.MAX_SAFE_INTEGER]) {
      const update = translateClaudeSubagentTask({ type: "system", task_id: "task-1", ...event,
        usage: { tool_uses: count } }, known);
      assert.equal(update?.toolCallCount, count);
    }
    for (const usage of [undefined, null, [], {}, { tool_uses: undefined },
      ...[-1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, "3", null, true]
        .map((tool_uses) => ({ tool_uses }))]) {
      const update = translateClaudeSubagentTask({ type: "system", task_id: "task-1", ...event, usage }, known);
      assert.equal(update?.toolCallCount, undefined);
      assert.equal(Object.hasOwn(update!, "toolCallCount"), false);
    }
  }
});

function claudeSession(): RemoteSession {
  return {
    id: "session-1",
    provider: "claude-code",
    providerSessionId: "claude-session-1",
    title: "子 Agent 测试",
    workspacePath: "/workspace",
    status: "running",
    activeTurnId: "turn-1",
    canResume: true,
    resumeStatus: "resumable",
    command: "claude",
    args: ["agent-sdk", "query"],
    prompt: "并行调研",
    createdAt: "2026-10-15T00:00:00.000Z",
    lastUpdatedAt: "2026-10-15T00:00:00.000Z",
  };
}

test("Claude旧轮子工具统计仍入历史，但不回拨当前父会话activeTurnId", () => {
  let listener: ((event: ClaudeRuntimeEvent) => void) | undefined;
  const manager = new CodexSessionManager(
    loadGatewayConfig({}), new SessionStore([{ ...claudeSession(), activeTurnId: "turn-2" }]),
    new ApprovalStore(), new InputRequestStore(), new SessionHistoryStore(),
    { onNotification: () => undefined, onServerRequest: () => undefined } as never,
    { onEvent: (next: typeof listener) => { listener = next; return () => undefined; } } as never,
  );
  listener?.({ type: "output", sessionId: "session-1", providerSessionId: "claude-session-1",
    eventType: "claude-code/toolSnapshot", chunk: "{}",
    jsonPayload: { turnId: "turn-1", toolUseId: "old-tool", toolName: "Write", status: "completed", input: { file_path: "/workspace/old.ts", content: "old" } },
  });
  assert.equal(manager.getSessionById("session-1")?.activeTurnId, "turn-2");
  assert.match(JSON.stringify(manager.listRecentSessionEvents("session-1", 20)), /old-tool/);
  // 普通活动输出仍按既有逻辑推进当前轮次。
  listener?.({ type: "output", sessionId: "session-1", providerSessionId: "claude-session-1",
    eventType: "item/agentMessage/delta", chunk: "{}", jsonPayload: { turnId: "turn-3", delta: "新轮" },
  });
  assert.equal(manager.getSessionById("session-1")?.activeTurnId, "turn-3");
});

for (const parentStatus of ["completed", "failed", "cancelled"] as const) {
  test(`Claude 父会话 ${parentStatus} 仅将缺失终态的子 Agent 标记中断`, () => {
    let listener: ((event: ClaudeRuntimeEvent) => void) | undefined;
    const manager = new CodexSessionManager(
      loadGatewayConfig({}), new SessionStore([claudeSession()]),
      new ApprovalStore(), new InputRequestStore(), new SessionHistoryStore(),
      { onNotification: () => undefined, onServerRequest: () => undefined } as never,
      { onEvent: (next: typeof listener) => { listener = next; return () => undefined; } } as never,
    );
    const snapshots: SessionSubagentsUpdatedPayload[] = [];
    manager.onSessionEvent((event) => {
      if (event.type === "session-subagents-updated") snapshots.push(event.payload);
    });
    for (const status of ["pending", "running", "waitingApproval", "completed", "failed", "interrupted"] as const) {
      listener?.({
        type: "subagent", sessionId: "session-1", providerSessionId: "claude-session-1", turnId: "turn-1",
        update: {
          agentId: status, name: status, status,
          ...(status === "completed" ? { result: "真实完成结果" } : {}),
          ...(status === "failed" ? { error: "真实失败原因" } : {}),
          ...(status === "interrupted" ? { activityType: "interrupted", activitySummary: "用户中断" } : {}),
        },
      });
    }
    const before = snapshots.at(-1)!;
    const finish: ClaudeRuntimeEvent = {
      type: "finished", sessionId: "session-1", providerSessionId: "claude-session-1",
      status: parentStatus, exitCode: parentStatus === "completed" ? 0 : 1,
    };
    listener?.(finish);
    const latest = snapshots.at(-1)!;
    assert.equal(snapshots.length, 7, "收尾只广播一次合并快照");
    assert.equal(latest.parentWaiting, false);
    assert.equal(manager.getSessionById("session-1")?.status, parentStatus);
    for (const status of ["pending", "running", "waitingApproval"]) {
      const agent = latest.agents.find((entry) => entry.id === status)!;
      assert.equal(agent.status, "interrupted");
      assert.equal(agent.activityType, "interrupted");
      assert.match(agent.activitySummary!, /未收到子 Agent 终态/);
      assert.equal(agent.result, undefined);
      assert.equal(agent.error, undefined);
    }
    // 已有终态连同结果、原因、活动与版本保持原样，不由父会话状态覆写。
    for (const status of ["completed", "failed", "interrupted"]) {
      assert.deepEqual(latest.agents.find((agent) => agent.id === status), before.agents.find((agent) => agent.id === status));
    }
    listener?.(finish);
    assert.equal(snapshots.length, 7, "重复结束通知不重复广播子 Agent 快照");
  });
}

function historicalSubagentFixture(entries: SessionTimelineEntry[], provider: RemoteSession["provider"] = "claude-code") {
  const reads: { sessionId: string; limit: number; before?: string }[] = [];
  const history = new SessionHistoryStore({
    loadRecentSessionHistoryEntries: (sessionId, limit) => {
      reads.push({ sessionId, limit });
      return entries.slice(-limit);
    },
    loadRecentSessionHistoryEntriesBefore: (sessionId, limit, before) => {
      reads.push({ sessionId, limit, before });
      return entries.filter((entry) => Date.parse(entry.message.timestamp) < Date.parse(before)).slice(-limit);
    },
  });
  const manager = new CodexSessionManager(loadGatewayConfig({}),
    new SessionStore([{ ...claudeSession(), provider }]), new ApprovalStore(), new InputRequestStore(), history,
    { onNotification: () => undefined, onServerRequest: () => undefined } as never);
  return { manager, history, reads };
}

function historicalSubagentEntry(index: number, agents?: SessionSubagent[]): SessionTimelineEntry {
  const timestamp = new Date(Date.UTC(2026, 10, 2) + index).toISOString();
  return { message: agents ? {
    type: "session-subagents-updated", sessionId: "session-1", timestamp,
    payload: { sessionId: "session-1", threadId: "parent", turnId: "unrelated-current-turn", agents },
  } : {
    type: "session-output", sessionId: "session-1", timestamp,
    payload: { sessionId: "session-1", stream: "stdout", chunk: "普通输出" },
  } };
}

const historicalAgent: SessionSubagent = {
  id: "old-task", threadId: "old-thread", name: "历史任务", status: "completed", turnId: "original-parent-turn",
};

test("历史详情跨页找回被 latest20 淘汰的任务，不扩容快照或污染线程映射", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-02T00:00:00Z") });
  let listener: ((event: ClaudeRuntimeEvent) => void) | undefined;
  const history = new SessionHistoryStore();
  const manager = new CodexSessionManager(loadGatewayConfig({}), new SessionStore([claudeSession()]),
    new ApprovalStore(), new InputRequestStore(), history,
    { onNotification: () => undefined, onServerRequest: () => undefined } as never,
    { onEvent: (next: typeof listener) => { listener = next; } } as never);
  let latest: SessionSubagentsUpdatedPayload | undefined;
  manager.onSessionEvent((event) => { if (event.type === "session-subagents-updated") latest = event.payload; });
  for (let index = 0; index < 25; index += 1) {
    t.mock.timers.tick(1);
    listener?.({ type: "subagent", sessionId: "session-1", providerSessionId: "parent", turnId: `turn-${index}`,
      update: { agentId: `task-${index}`, threadId: `thread-${index}`, name: `任务${index}`, status: "completed" } });
  }
  listener?.({ type: "subagent-output", sessionId: "session-1", providerSessionId: "parent",
    threadId: "thread-0", agentId: "task-0", eventType: "item/completed",
    jsonPayload: { item: { type: "agentMessage", text: "历史任务详情" } } });
  assert.equal(latest!.agents.length, 20);
  assert.equal(latest!.agents.some((agent) => agent.threadId === "thread-0"), false);
  for (let index = 0; index < 550; index += 1) {
    t.mock.timers.tick(1);
    history.append("session-1", { type: "session-output", sessionId: "session-1", timestamp: new Date().toISOString(),
      payload: { sessionId: "session-1", stream: "stdout", chunk: "后续输出" } });
  }
  const recentReads = t.mock.method(history, "listRecentEntries");
  const reads = t.mock.method(history, "listRecentEntriesBefore");
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "thread-24")?.id, "task-24");
  assert.equal(recentReads.mock.callCount(), 0, "latest 命中不扫描历史");
  assert.equal(reads.mock.callCount(), 0);
  const before = JSON.stringify(latest);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", " thread-0 ")?.id, "task-0");
  assert.equal(reads.mock.callCount(), 1);
  assert.match(JSON.stringify(manager.listRecentSessionSubagentEvents("session-1", "thread-0", 20)), /历史任务详情/);
  assert.equal(JSON.stringify(latest), before);
  const recovered = new CodexSessionManager(loadGatewayConfig({}), new SessionStore([claudeSession()]),
    new ApprovalStore(), new InputRequestStore(), history,
    { onNotification: () => undefined, onServerRequest: () => undefined } as never);
  const mappings = (recovered as any).threadToSessionId.size;
  assert.equal(recovered.getSessionSubagentByThreadId("session-1", "thread-0")?.id, "task-0");
  assert.equal((recovered as any).threadToSessionId.size, mappings);
  assert.equal((recovered as any).latestSubagentsBySessionId.size, 0);
});

test("未知 thread、跨父会话快照、缺失会话均不能授权历史详情", () => {
  const foreignEnvelope = historicalSubagentEntry(1, [historicalAgent]);
  foreignEnvelope.message.sessionId = "other-session";
  const foreignPayload = historicalSubagentEntry(2, [historicalAgent]);
  if (foreignPayload.message.type === "session-subagents-updated") foreignPayload.message.payload.sessionId = "other-session";
  const { manager, reads } = historicalSubagentFixture([foreignEnvelope, foreignPayload]);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "old-thread"), undefined);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "unknown-thread"), undefined);
  const count = reads.length;
  assert.equal(manager.getSessionSubagentByThreadId("other-session", "old-thread"), undefined);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", " "), undefined);
  assert.equal(reads.length, count);
  assert.ok(reads.every((read) => read.sessionId === "session-1"));
});

test("历史查找最多四页两千条，最旧预算边界可命中，边界外拒绝", () => {
  const entries = Array.from({ length: 2_001 }, (_, index) => historicalSubagentEntry(index));
  entries[0] = historicalSubagentEntry(0, [historicalAgent]);
  entries[1] = historicalSubagentEntry(1, [{ ...historicalAgent, threadId: "budget-edge" }]);
  const { manager, reads } = historicalSubagentFixture(entries);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "budget-edge")?.id, "old-task");
  assert.equal(reads.length, 4);
  reads.length = 0;
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "old-thread"), undefined);
  assert.equal(reads.length, 4);
  assert.ok(reads.every((read) => read.limit === 500 && read.sessionId === "session-1"));
});

test("活动段首屏不足一页仍通过 before 查找备份历史", (t) => {
  const { manager, history } = historicalSubagentFixture([historicalSubagentEntry(0, [historicalAgent])]);
  t.mock.method(history, "listRecentEntries", () => [historicalSubagentEntry(10)]);
  const before = t.mock.method(history, "listRecentEntriesBefore");
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "old-thread")?.id, "old-task");
  assert.equal(before.mock.callCount(), 1);
  assert.deepEqual(before.mock.calls[0]?.arguments, ["session-1", 500, historicalSubagentEntry(10).message.timestamp]);
});

test("同毫秒溢出页也受两千条检查预算限制，异常游标不循环", (t) => {
  const { manager, history } = historicalSubagentFixture([]);
  const entries = Array.from({ length: 2_001 }, () => historicalSubagentEntry(0));
  entries[0] = historicalSubagentEntry(0, [historicalAgent]);
  const latest = t.mock.method(history, "listRecentEntries", () => entries);
  const previous = t.mock.method(history, "listRecentEntriesBefore", () => { throw new Error("不应读取下一页"); });
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "old-thread"), undefined);
  assert.equal(latest.mock.callCount(), 1);
  assert.equal(previous.mock.callCount(), 0);
  latest.mock.restore();
  previous.mock.restore();
  const repeated = entries.slice(-500);
  t.mock.method(history, "listRecentEntries", () => repeated);
  const stuck = t.mock.method(history, "listRecentEntriesBefore", () => repeated);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "unknown"), undefined);
  assert.equal(stuck.mock.callCount(), 1);
});

test("旧 Claude 父锚仅取 Agent 自身 turnId，Codex 不推断且不伪造来源 ID", () => {
  const entry = historicalSubagentEntry(1, [historicalAgent,
    { ...historicalAgent, threadId: "explicit", parentTurnId: "explicit-parent", originToolCallId: "real-origin" },
    { ...historicalAgent, threadId: "no-turn", turnId: undefined }]);
  const { manager } = historicalSubagentFixture([entry]);
  const recovered = manager.getSessionSubagentByThreadId("session-1", "old-thread")!;
  assert.equal(recovered.parentTurnId, "original-parent-turn");
  assert.equal(recovered.originToolCallId, undefined);
  assert.equal(historicalAgent.parentTurnId, undefined, "历史对象不原地修改");
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "explicit")?.parentTurnId, "explicit-parent");
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "explicit")?.originToolCallId, "real-origin");
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "no-turn")?.parentTurnId, undefined);
  const restored = (manager as any).getSessionSubagentSnapshot("session-1") as SessionSubagentsUpdatedPayload;
  assert.equal(restored.agents[0]?.parentTurnId, "original-parent-turn");
  assert.equal(restored.agents[0]?.originToolCallId, undefined);
  const codex = historicalSubagentFixture([entry], "codex");
  assert.equal(codex.manager.getSessionSubagentByThreadId("session-1", "old-thread")?.parentTurnId, undefined);
});

test("Claude 子 Agent 事件合并成 session-subagents-updated 快照下发", () => {
  let listener: ((event: ClaudeRuntimeEvent) => void) | undefined;
  const manager = new CodexSessionManager(
    loadGatewayConfig({}),
    new SessionStore([claudeSession()]),
    new ApprovalStore(),
    new InputRequestStore(),
    new SessionHistoryStore(),
    {
      onNotification: (_listener: (message: ServerMessage) => void) => undefined,
      onServerRequest: (_listener: (message: unknown) => void) => undefined,
    } as never,
    { onEvent: (next: typeof listener) => { listener = next; return () => undefined; } } as never,
  );
  const snapshots: SessionSubagentsUpdatedPayload[] = [];
  manager.onSessionEvent((event) => {
    if (event.type === "session-subagents-updated") snapshots.push(event.payload);
  });
  const emit = (update: Extract<ClaudeRuntimeEvent, { type: "subagent" }>["update"]) => listener?.({
    type: "subagent",
    sessionId: "session-1",
    providerSessionId: "claude-session-1",
    turnId: "turn-1",
    update,
  });

  emit({ ...translateClaudeSubagentTask(started, new Set())!, threadId: "claude-task-detail" });
  listener?.({
    type: "subagent-output", sessionId: "session-1", providerSessionId: "claude-session-1",
    threadId: "claude-task-detail", agentId: "task-1", eventType: "item/completed",
    jsonPayload: { threadId: "claude-task-detail", itemId: "child-message", item: { id: "child-message", type: "agentMessage", text: "真实子分析" } },
  });
  const history = manager.listRecentSessionSubagentEvents("session-1", "claude-task-detail", 20);
  assert.equal(history.length, 1);
  assert.match(JSON.stringify(history), /真实子分析/);
  assert.doesNotMatch(JSON.stringify(manager.listRecentSessionEvents("session-1", 20)), /真实子分析/);
  assert.equal(manager.getSessionSubagentByThreadId("session-1", "claude-task-detail")?.id, "task-1");
  emit(translateClaudeSubagentTask({ ...started, task_id: "task-2", description: "检查滚动补偿" }, new Set())!);
  emit(translateClaudeSubagentTask(
    { type: "system", subtype: "task_notification", task_id: "task-1", status: "completed", summary: "完成" },
    new Set(["task-1"]),
  )!);

  const latest = snapshots.at(-1)!;
  assert.equal(latest.sessionId, "session-1");
  assert.equal(latest.threadId, "claude-session-1");
  assert.deepEqual(latest.agents.map((agent) => [agent.id, agent.name, agent.status]), [
    ["task-1", "梳理会话流水加载链路", "completed"],
    ["task-2", "检查滚动补偿", "running"],
  ]);
  // 结束通知不带名称，合并时保留启动时的名称与角色。
  assert.equal(latest.agents[0]?.role, "Explore");
  assert.equal(latest.agents[0]?.result, "完成");
});

test("Claude router 到 manager 指标贯通，重复工具观测不刷新，恢复和新 run 隔离", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-02T00:00:00.000Z") });
  let listener: ((event: ClaudeRuntimeEvent) => void) | undefined;
  const history = new SessionHistoryStore();
  const buildManager = () => new CodexSessionManager(
    loadGatewayConfig({}), new SessionStore([claudeSession()]),
    new ApprovalStore(), new InputRequestStore(), history,
    { onNotification: () => undefined, onServerRequest: () => undefined } as never,
    { onEvent: (next: typeof listener) => { listener = next; return () => undefined; } } as never,
  );
  let manager = buildManager();
  const router = new ClaudeTaskDetailRouter();
  const send = (message: Record<string, unknown>, turn = "turn-1") => {
    const batch = router.consume(message, turn);
    for (const { turnId, update } of batch.updates) listener?.({
      type: "subagent", sessionId: "session-1", providerSessionId: "claude-session-1", turnId, update,
    });
    for (const output of batch.outputs) listener?.({
      type: "subagent-output", sessionId: "session-1", providerSessionId: "claude-session-1", ...output,
    });
    return batch;
  };
  let thread = send({ ...started, tool_use_id: "spawn", run_id: "run-01" }).updates[0]!.update.threadId!;
  const snapshot = () => manager.getSessionSubagentByThreadId("session-1", thread)!;
  const assertOrigin = (parentTurnId = "turn-1", originToolCallId = "spawn") => {
    assert.equal(snapshot().parentTurnId, parentTurnId);
    assert.equal(snapshot().originToolCallId, originToolCallId);
  };
  assertOrigin();
  const progress = (count?: number, run = "run-01") => send({
    type: "system", subtype: "task_progress", task_id: "task-1", run_id: run,
    last_tool_name: "Read", usage: { tool_uses: count },
  });
  assert.equal(snapshot().toolCallCount, undefined);
  progress(0);
  assert.equal(snapshot().toolCallCount, 0);
  assert.equal(snapshot().lastToolActivityAt, undefined, "工具名和累计快照不能伪造工具时间");
  const tool = send({ type: "assistant", parent_tool_use_id: "spawn", uuid: "tool-first",
    message: { content: [{ type: "tool_use", id: "read", name: "Read", input: {} }] } });
  const observed = (tool.outputs[0]!.jsonPayload.item as any).timelineItem.createdAt;
  assert.equal(snapshot().lastToolActivityAt, observed);
  assert.equal(snapshot().toolCallCount, 0, "工具详情不当作累计计数源");
  const revision = snapshot().revision;
  const activity = snapshot().lastActivityAt;
  t.mock.timers.tick(1000);
  for (let i = 0; i < 25; i++) send({ type: "tool_progress", parent_tool_use_id: "spawn",
    tool_use_id: "read", elapsed_time_seconds: i });
  send({ type: "user", parent_tool_use_id: "spawn", message: { content: [
    { type: "tool_result", tool_use_id: "read", content: "结果" },
  ] } });
  assert.equal(snapshot().revision, revision, "重复 progress 和结果不广播新的指标快照");
  assert.equal(snapshot().lastActivityAt, activity);
  progress(8);
  progress(8);
  progress(3);
  progress();
  assertOrigin();
  assert.equal(snapshot().toolCallCount, 8);
  assert.equal(snapshot().lastToolActivityAt, observed);
  const nextTool = send({ type: "assistant", parent_tool_use_id: "spawn", uuid: "tool-next",
    message: { content: [{ type: "tool_use", id: "grep", name: "Grep", input: {} }] } });
  const later = (nextTool.outputs[0]!.jsonPayload.item as any).timelineItem.createdAt;
  assert.notEqual(later, observed);
  assert.equal(snapshot().lastToolActivityAt, later);
  send({ type: "system", subtype: "task_notification", task_id: "task-1", run_id: "run-01",
    status: "completed", usage: { tool_uses: 11 } });
  assert.equal(snapshot().toolCallCount, 11);
  assert.equal(snapshot().lastToolActivityAt, later);
  const persisted = history.listRecentEntries("session-1", 500)
    .filter((entry) => entry.message.type === "session-subagents-updated").at(-1)!.message;
  assert.match(JSON.stringify(persisted), /"toolCallCount":11/);
  manager = buildManager();
  assertOrigin();
  assert.equal(snapshot().toolCallCount, 11);
  assert.equal(snapshot().lastToolActivityAt, later);
  assert.equal(progress(99).updates.length, 0, "旧终态后的 progress 不复活或改写计数");
  t.mock.timers.tick(1000);
  thread = send({ ...started, tool_use_id: "spawn-next", run_id: "run-02" }, "turn-2")
    .updates[0]!.update.threadId!;
  assertOrigin("turn-2", "spawn-next");
  assert.equal(snapshot().toolCallCount, undefined);
  assert.equal(snapshot().lastToolActivityAt, undefined);
  // 旧工具输出可以留在详情，但不能把旧时间写入恢复后的新线程。
  listener?.({ type: "subagent-output", sessionId: "session-1", providerSessionId: "claude-session-1", ...tool.outputs[0]! });
  assert.equal(snapshot().lastToolActivityAt, undefined);
  assert.equal(progress(100).updates.length, 0);
  progress(0, "run-02");
  assert.equal(snapshot().toolCallCount, 0);
  assert.equal(snapshot().lastToolActivityAt, undefined);
});
