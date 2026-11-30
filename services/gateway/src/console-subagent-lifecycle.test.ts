import test from "node:test";
import assert from "node:assert/strict";
import { mergeSessionSubagentMessage, sessionSubagentSnapshotFromEvents } from "./console-assets/console-utils.js";

test("旧 Codex 快照只从同一子线程的 started 恢复父锚，不改变终态", () => {
  const raw = (kind: string, id: string) => ({type: "session-output", payload: {jsonPayload: {
    turnId: "parent", item: {type: "subAgentActivity", kind, id, agentThreadId: "child"},
  }}});
  const snapshot = {type: "session-subagents-updated", payload: {agents: [{id: "child", threadId: "child", status: "completed", revision: 8}]}};
  const project = (entries: unknown[]) => sessionSubagentSnapshotFromEvents(entries, {provider: "codex"}).agents[0];
  assert.equal(project([snapshot, raw("interacted", "later")]).parentTurnId, "");
  const a = project([snapshot, raw("started", "launch"), raw("completed", "later")]);
  assert.deepEqual([a.parentTurnId, a.originToolCallId, a.status], ["parent", "launch", "completed"]);
});

function event(revision: number | undefined, status: string, turnId: string, second: number, activityType?: string) {
  return { type: "session-subagents-updated", sessionId: "session", timestamp: `2026-10-22T10:00:0${second}.000Z`, payload: {
    sessionId: "session", threadId: "parent", agents: [{ id: "agent", name: "Worker", revision, status, turnId, activityType }],
  } };
}

test("Console 父锚白名单保留，子轮次更新和原始 wait 不改发起锚", () => {
  const raw = (tool: string, id: string, turnId = "parent") => ({ type: "session-output", timestamp: "2026-10-22T10:00:01.000Z",
    payload: { eventType: "item/completed", jsonPayload: { turnId, item: {
      type: "collabAgentToolCall", tool, id, receiverThreadIds: ["agent"], agentsStates: { agent: "running" },
    } } } });
  const spawn = raw("spawnAgent", "spawn-1");
  const child = event(1, "running", "child-1", 2);
  Object.assign(child.payload.agents[0]!, { threadId: "agent" });
  const nextChild = event(2, "running", "child-2", 3);
  const messages = [spawn, child, raw("wait", "wait-1", "other-parent"), nextChild];
  const history = sessionSubagentSnapshotFromEvents(messages);
  assert.equal(history.agents[0].parentTurnId, "parent");
  assert.equal(history.agents[0].originToolCallId, "spawn-1");
  let live = null;
  for (const message of messages) live = mergeSessionSubagentMessage(live, message);
  assert.deepEqual(live.agents, history.agents);
  const changed = event(3, "running", "child-3", 4);
  Object.assign(changed.payload.agents[0]!, { threadId: "new-thread" });
  const rebound = mergeSessionSubagentMessage(live, changed);
  assert.equal(rebound.agents[0].parentTurnId, "");
  assert.equal(rebound.agents[0].originToolCallId, "");
  Object.assign(changed.payload.agents[0]!, { threadId: "agent", parentTurnId: "parent-new", originToolCallId: "spawn-new" });
  const explicit = mergeSessionSubagentMessage(live, changed);
  assert.equal(explicit.agents[0].parentTurnId, "parent-new");
  assert.equal(explicit.agents[0].originToolCallId, "spawn-new");
  const partial = event(4, "running", "child-4", 5);
  Object.assign(partial.payload.agents[0]!, { originToolCallId: "spawn-other" });
  assert.equal(mergeSessionSubagentMessage(explicit, partial).agents[0].parentTurnId, "");
  const unknown = sessionSubagentSnapshotFromEvents([event(1, "running", "child-only", 1)]).agents[0];
  assert.equal(unknown.parentTurnId, "");
  assert.equal(unknown.originToolCallId, "");
  assert.equal(sessionSubagentSnapshotFromEvents([raw("wait", "wait-unknown")]), null);
});

test("Console 按服务端子 Agent revision 恢复运行并丢弃迟到快照", () => {
  const completed = event(1, "completed", "old", 1);
  const restarted = event(2, "running", "old", 2, "starting");
  const running = event(3, "running", "new", 3, "command");
  const replay = sessionSubagentSnapshotFromEvents([completed, restarted, running, completed]);
  assert.equal(sessionSubagentSnapshotFromEvents([completed, restarted]).activeCount, 1);
  assert.deepEqual(replay.agents, sessionSubagentSnapshotFromEvents([running]).agents);
  assert.equal(replay.activeCount, 1);
  let live = null;
  for (const message of [completed, restarted, running, completed]) {
    live = mergeSessionSubagentMessage(live, message);
  }
  assert.deepEqual(live.agents, replay.agents);
  assert.equal(sessionSubagentSnapshotFromEvents([running, event(4, "completed", "new", 4)]).completedCount, 1);
});

test("Console 工具指标实时与历史一致，同运行单调合并，新运行清空", () => {
  const metricEvent = (revision: number, fields: Record<string, unknown>) => {
    const message = event(revision, "running", "turn", revision);
    Object.assign(message.payload.agents[0]!, { threadId: "run-1", ...fields });
    return message;
  };
  const time = "2026-11-02T10:20:30.000Z";
  const first = metricEvent(1, { toolCallCount: 5, lastToolActivityAt: time });
  const duplicate = metricEvent(2, { toolCallCount: 5, lastToolActivityAt: time });
  const olderMetrics = metricEvent(3, { toolCallCount: 2, lastToolActivityAt: "2026-11-02T09:00:00Z" });
  const missing = metricEvent(4, {});
  const invalid = metricEvent(5, { toolCallCount: -1, lastToolActivityAt: "invalid" });
  const messages = [first, duplicate, olderMetrics, missing, invalid, first];
  let live = null;
  for (const message of messages) live = mergeSessionSubagentMessage(live, message);
  const history = sessionSubagentSnapshotFromEvents(messages);
  assert.deepEqual(live.agents, history.agents);
  assert.equal(history.agents[0].toolCallCount, 5);
  assert.equal(history.agents[0].lastToolActivityAt, time);
  for (const fields of [{ threadId: "run-2" }, { turnId: "new" }]) {
    const next = mergeSessionSubagentMessage(live, metricEvent(6, fields));
    assert.equal(next.agents[0].toolCallCount, undefined);
    assert.equal(next.agents[0].lastToolActivityAt, undefined);
  }
  const ended = mergeSessionSubagentMessage(live, metricEvent(6, { status: "completed" }));
  const resumed = mergeSessionSubagentMessage(ended, metricEvent(7, { activityType: "starting", toolCallCount: 0 }));
  assert.equal(resumed.agents[0].toolCallCount, 0);
  assert.equal(resumed.agents[0].lastToolActivityAt, undefined);
  const zero = sessionSubagentSnapshotFromEvents([metricEvent(1, { toolCallCount: 0 })]);
  assert.equal(zero.agents[0].toolCallCount, 0);
  assert.equal(zero.agents[0].lastToolActivityAt, undefined);
  for (const toolCallCount of [null, "0", -1, 1.2, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(sessionSubagentSnapshotFromEvents([metricEvent(1, { toolCallCount })]).agents[0].toolCallCount, undefined);
  }
});

function legacyTaskEvents(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    type: "session-subagents-updated",
    sessionId: "session",
    timestamp: new Date(Date.UTC(2026, 10, 2, 10, 0, index)).toISOString(),
    payload: { turnId: "snapshot-current-turn", agents: [{
      id: `task-${index}`, turnId: `parent-${index}`, status: "completed",
    }] },
  }));
}

test("Console 25 个旧任务默认仅保留最新 20，历史窗口显式 200 全保留且不修改输入", () => {
  const entries = legacyTaskEvents(25).map((message) => ({ message }));
  const original = structuredClone(entries);
  const latest = sessionSubagentSnapshotFromEvents(entries);
  const history = sessionSubagentSnapshotFromEvents(entries, { limit: 200, provider: "claude-code" });
  assert.equal(latest.totalCount, 20);
  assert.deepEqual(latest.agents.map((agent) => agent.id), entries.slice(-20).map(({ message }) => message.payload.agents[0]!.id));
  assert.equal(history.totalCount, 25);
  assert.equal(history.completedCount, 25);
  assert.deepEqual(history.agents.map((agent) => agent.parentTurnId), entries.map(({ message }) => message.payload.agents[0]!.turnId));
  let live = null;
  for (const { message } of entries) live = mergeSessionSubagentMessage(live, message);
  assert.deepEqual(live, latest);
  assert.deepEqual(entries, original);
});

test("Console 历史聚合容量最多 200，有限小数向下取整，非法容量安全回落", () => {
  const entries = legacyTaskEvents(225);
  for (const limit of [200, 201, 10000, Number.MAX_VALUE]) {
    const snapshot = sessionSubagentSnapshotFromEvents(entries, { limit });
    assert.equal(snapshot.totalCount, 200);
    assert.equal(snapshot.agents[0].id, "task-25");
    assert.equal(snapshot.agents.at(-1).id, "task-224");
  }
  for (const limit of [undefined, null, NaN, Infinity, -Infinity, "200"]) {
    assert.equal(sessionSubagentSnapshotFromEvents(entries, { limit }).totalCount, 20);
  }
  for (const limit of [0, -5, 0.5]) {
    assert.equal(sessionSubagentSnapshotFromEvents(entries, { limit }).totalCount, 1);
  }
  assert.equal(sessionSubagentSnapshotFromEvents(entries, { limit: 25.9 }).totalCount, 25);
  assert.equal(sessionSubagentSnapshotFromEvents(entries, null).totalCount, 20);
});

test("Console 仅 Claude 缺父锚旧任务借用自身 turn，不借 snapshot turn 或覆盖明确父锚", () => {
  const message = legacyTaskEvents(1)[0]!;
  Object.assign(message.payload, { agents: [
    { id: "legacy", turnId: "own-parent", status: "completed" },
    { id: "explicit", turnId: "child", parentTurnId: "explicit-parent", status: "running" },
    { id: "unknown", status: "running" },
  ] });
  for (const provider of [undefined, "codex", "other", "claude-code"]) {
    const snapshot = sessionSubagentSnapshotFromEvents([message], { limit: 200, provider });
    assert.deepEqual(snapshot.agents.map((agent) => agent.parentTurnId), [
      provider === "claude-code" ? "own-parent" : "", "explicit-parent", "",
    ]);
    assert.equal(snapshot.turnId, "snapshot-current-turn");
  }
});

test("Console 原始 spawn/wait/close 在历史聚合全程沿用容量，不提前裁为 20", () => {
  const raw = (tool: string, second: number, ids: string[]) => ({
    type: "session-output", timestamp: `2026-11-02T10:00:0${second}.000Z`,
    payload: { jsonPayload: { turnId: "raw-parent", item: {
      type: "collabAgentToolCall", tool, id: `call-${second}`, receiverThreadIds: ids,
      agentsStates: Object.fromEntries(ids.map((id) => [id, tool === "spawnAgent" ? "running" : "completed"])),
    } } },
  });
  const ids = Array.from({ length: 25 }, (_, index) => `raw-${index}`);
  const entries = [raw("spawnAgent", 1, ids), raw("wait", 2, [ids[0]!]), raw("closeAgent", 3, [ids[1]!])];
  const snapshot = sessionSubagentSnapshotFromEvents(entries, { limit: 200, provider: "codex" });
  assert.equal(snapshot.totalCount, 25);
  assert.equal(snapshot.completedCount, 2);
  assert.equal(snapshot.activeCount, 23);
  assert.equal(snapshot.agents[0].parentTurnId, "raw-parent");
  assert.equal(snapshot.agents[1].status, "completed");
  assert.equal(sessionSubagentSnapshotFromEvents(entries).totalCount, 20);
  assert.equal(sessionSubagentSnapshotFromEvents([
    raw("spawnAgent", 1, Array.from({ length: 225 }, (_, index) => `raw-${index}`)),
  ], { limit: 999 }).totalCount, 200);
});

test("Console 扩容历史仍按 revision 和旧时间戳拒绝乱序，不让兼容父锚干扰新运行", () => {
  const completed = event(1, "completed", "old", 1);
  const restarted = event(2, "running", "old", 2, "starting");
  const running = event(3, "running", "new", 3, "command");
  const padding = legacyTaskEvents(24);
  for (const provider of ["claude-code", "codex"]) {
    const options = { limit: 200, provider };
    const replay = sessionSubagentSnapshotFromEvents([completed, ...padding, restarted, running, completed, restarted], options);
    assert.equal(replay.totalCount, 25);
    assert.deepEqual(replay.agents.find((agent) => agent.id === "agent"), sessionSubagentSnapshotFromEvents([running], options).agents[0]);
    const old = event(undefined, "completed", "old", 1);
    const next = event(undefined, "running", "new", 3, "command");
    const legacy = sessionSubagentSnapshotFromEvents([old, ...padding, next, old], options);
    assert.equal(legacy.activeCount, 1);
    assert.equal(legacy.agents.find((agent) => agent.id === "agent").turnId, "new");
    assert.equal(sessionSubagentSnapshotFromEvents([old, ...padding, event(undefined, "running", "old", 2)], options).completedCount, 25);
    const finish = { type: "session-finished", timestamp: "2026-10-22T10:00:02.000Z", payload: { status: "completed" } };
    assert.equal(sessionSubagentSnapshotFromEvents([running, finish], options).activeCount, 1);
  }
});

test("旧格式快照允许更新轮次恢复运行，较旧快照和同轮迟到 active 不能回退", () => {
  const old = event(undefined, "completed", "old", 1);
  const next = event(undefined, "running", "new", 3, "command");
  assert.equal(sessionSubagentSnapshotFromEvents([old, next, old]).activeCount, 1);
  assert.equal(sessionSubagentSnapshotFromEvents([old, event(undefined, "running", "old", 2)]).completedCount, 1);
});
