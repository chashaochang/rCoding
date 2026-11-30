import test from "node:test";
import assert from "node:assert/strict";
import { mergeSessionSubagentPayload } from "./session-subagent-state.js";
import type { SessionSubagentsUpdatedPayload } from "./protocol.js";

test("父发起锚与子 turn 生命周期独立，换线程或明确新父发起才重绑", () => {
  let payload: SessionSubagentsUpdatedPayload = { sessionId: "s", threadId: "parent", agents: [] };
  const merge = (patch: Partial<SessionSubagentsUpdatedPayload["agents"][number]>) => {
    payload = mergeSessionSubagentPayload(payload, { ...payload, agents: [{
      id: "a", name: "Agent", status: "running", updatedAt: new Date().toISOString(), ...patch,
    }] }, 20);
    return payload.agents[0]!;
  };
  merge({ threadId: "child", parentTurnId: "parent-1", originToolCallId: "spawn-1" });
  for (const patch of [{ turnId: "child-1" }, { status: "completed" as const },
    { turnId: "child-2", activityType: "starting" as const }, { parentTurnId: undefined, originToolCallId: undefined }]) {
    const agent = merge(patch);
    assert.equal(agent.parentTurnId, "parent-1");
    assert.equal(agent.originToolCallId, "spawn-1");
  }
  payload = JSON.parse(JSON.stringify(payload));
  assert.equal(merge({ turnId: "child-3" }).originToolCallId, "spawn-1");
  assert.equal(merge({ threadId: "other-child" }).parentTurnId, undefined);
  assert.equal(payload.agents[0]!.originToolCallId, undefined);
  merge({ parentTurnId: "parent-2", originToolCallId: "spawn-2" });
  assert.equal(merge({ parentTurnId: "parent-3" }).originToolCallId, undefined, "新父轮次缺少调用 ID 不得拼旧锚");
  merge({ originToolCallId: "spawn-3" });
  assert.equal(merge({ originToolCallId: "spawn-4" }).parentTurnId, undefined, "新发起缺少父轮次不得拼旧锚");
});

test("子 Agent revision 仅在状态内容变化时递增且不接受较旧更新", () => {
  const payload: SessionSubagentsUpdatedPayload = { sessionId: "s", threadId: "p", agents: [{
    id: "a", name: "Agent", status: "completed", updatedAt: "2026-01-01T00:00:00Z",
    result: "上一轮结果", error: "上一轮错误", turnId: "old",
  }] };
  const first = mergeSessionSubagentPayload(undefined, payload, 20);
  const duplicate = mergeSessionSubagentPayload(first, { ...first, agents: [{
    ...first.agents[0]!, updatedAt: new Date().toISOString(),
  }] }, 20);
  assert.equal(duplicate.agents[0], first.agents[0], "相同内容复用身份以保护刷新竞态和去重");
  const running = mergeSessionSubagentPayload(first, { ...first, agents: [{
    ...first.agents[0]!, status: "running", activityType: "starting", updatedAt: new Date().toISOString(),
  }] }, 20);
  assert.equal(running.agents[0]!.revision, 2);
  assert.equal(running.agents[0]!.status, "running");
  assert.equal(running.agents[0]!.error, undefined);
  assert.equal(running.agents[0]!.result, undefined);
  assert.deepEqual(mergeSessionSubagentPayload(running, payload, 20).agents, running.agents);
});

test("子 Agent 序号从持久快照继续且保持 20 项上限", () => {
  const payload: SessionSubagentsUpdatedPayload = { sessionId: "s", threadId: "p", agents: Array.from({ length: 24 }, (_, i) => ({
    id: `a-${i}`, name: "Agent", status: "running", updatedAt: new Date().toISOString(),
  })) };
  const first = mergeSessionSubagentPayload(undefined, payload, 20);
  assert.equal(first.agents.length, 20);
  assert.equal(first.agents[0]!.id, "a-4");
  const restored = JSON.parse(JSON.stringify(first));
  restored.agents[0].revision = 48;
  const next = mergeSessionSubagentPayload(restored, { ...first, agents: [{
    ...first.agents[0]!, status: "completed", updatedAt: new Date().toISOString(),
  }] }, 20);
  assert.equal(next.agents[0]!.revision, 49);
});

test("子 Agent 本轮计数单调，工具时间独立，持久化后继续合并", () => {
  let payload: SessionSubagentsUpdatedPayload = { sessionId: "s", threadId: "p", agents: [] };
  const merge = (patch: Partial<SessionSubagentsUpdatedPayload["agents"][number]>) => {
    payload = mergeSessionSubagentPayload(payload, { ...payload, agents: [{
      id: "a", name: "Agent", status: "running", threadId: "child", turnId: "run-1",
      updatedAt: new Date().toISOString(), ...patch,
    }] }, 20);
    return payload.agents[0]!;
  };
  assert.equal(merge({}).toolCallCount, undefined);
  assert.equal(merge({ toolCallCount: 0 }).toolCallCount, 0);
  const observed = "2026-01-01T00:00:01.000Z";
  const first = merge({ toolCallCount: 7, lastToolActivityAt: observed });
  assert.equal(merge({ toolCallCount: 7, lastToolActivityAt: observed }), first);
  for (const count of [3, 0, undefined, -1, NaN, Infinity, 1.5]) {
    const next = merge({ toolCallCount: count, lastActivityAt: "2026-01-02T00:00:00.000Z" });
    assert.equal(next.toolCallCount, 7);
    assert.equal(next.lastToolActivityAt, observed);
  }
  assert.equal(merge({ lastToolActivityAt: "invalid" }).lastToolActivityAt, observed);
  assert.equal(merge({ lastToolActivityAt: "2026-01-01T00:00:00.000Z" }).lastToolActivityAt, observed);
  payload = JSON.parse(JSON.stringify(payload));
  const done = merge({ status: "completed", toolCallCount: 9 });
  assert.equal(done.toolCallCount, 9);
  assert.equal(done.lastToolActivityAt, observed);
  const restarted = merge({});
  assert.equal(restarted.toolCallCount, undefined);
  assert.equal(restarted.lastToolActivityAt, undefined);
});

test("运行中的子 Agent 切换 thread 或 turn 时不继承旧指标，允许新运行从 0 开始", () => {
  for (const patch of [{ threadId: "new-thread" }, { turnId: "new-turn" }]) {
    const previous: SessionSubagentsUpdatedPayload = { sessionId: "s", threadId: "p", agents: [{
      id: "a", name: "Agent", status: "running", threadId: "old-thread", turnId: "old-turn",
      toolCallCount: 30, lastToolActivityAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    }] };
    for (const metrics of [{}, { toolCallCount: 0 }]) {
      const next = mergeSessionSubagentPayload(previous, { ...previous, agents: [{
        id: "a", name: "Agent", status: "running", updatedAt: new Date().toISOString(), ...patch, ...metrics,
      }] }, 20).agents[0]!;
      assert.equal(next.toolCallCount, metrics.toolCallCount);
      assert.equal(next.lastToolActivityAt, undefined);
    }
  }
});
