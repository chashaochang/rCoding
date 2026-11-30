import test from "node:test";
import assert from "node:assert/strict";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import type { ServerMessage } from "./protocol.js";
import { sessionSubagentSnapshotFromEvents } from "./console-assets/console-utils.js";

async function fixture(read?: (method: string) => Promise<unknown>) {
  let notify: (message: { method: string; params: Record<string, unknown> }) => void = () => {};
  const events: ServerMessage[] = [];
  const history = new SessionHistoryStore();
  const manager = new CodexSessionManager(
    loadGatewayConfig({}), new SessionStore([]), new ApprovalStore(),
    new InputRequestStore(), history, {
      onNotification: (listener: typeof notify) => { notify = listener; },
      onServerRequest: () => {},
      request: async (method: string) => method === "thread/start"
        ? { thread: { id: "parent" } } : read ? read(method) : {},
      startTurn: async () => "parent-turn",
    } as never,
  );
  manager.onSessionEvent((event) => events.push(event));
  const session = await manager.startSession({ workspacePath: "/data/project", prompt: "检查子线程状态" });
  const child = (method: string, params: Record<string, unknown> = {}) => notify({
    method, params: { threadId: "child", ...params },
  });
  const activity = (kind: string) => notify({ method: "item/completed", params: {
    threadId: "parent", turnId: "parent-turn",
    item: { type: "subAgentActivity", id: `activity-${kind}`, kind, agentThreadId: "child", agentPath: "/root/worker" },
  } });
  const agent = () => events.filter((event) => event.type === "session-subagents-updated").at(-1)!.payload.agents[0];
  activity("started");
  return { manager, session, events, history, notify, child, activity, agent };
}

test("Codex spawn 父锚经子 turn 更新、wait 和历史恢复保持，明确新发起才重绑", async () => {
  const f = await fixture();
  assert.equal(f.agent().parentTurnId, "parent-turn");
  assert.equal(f.agent().originToolCallId, "activity-started");
  f.activity("interacted");
  assert.equal(f.agent().originToolCallId, "activity-started");
  const collab = (tool: string, id: string, turnId: string) => f.notify({ method: "item/completed", params: {
    threadId: "parent", turnId, item: { type: "collabAgentToolCall", tool, id,
      receiverThreadIds: ["child"], agentsStates: { child: "running" } },
  } });
  const assertOrigin = () => {
    assert.equal(f.agent().parentTurnId, "parent-turn");
    assert.equal(f.agent().originToolCallId, "spawn-1");
  };
  collab("spawnAgent", "spawn-1", "parent-turn");
  assertOrigin();
  f.child("turn/started", { turn: { id: "child-1", status: "inProgress", startedAt: 100 } });
  assertOrigin();
  f.child("turn/completed", { turn: { id: "child-1", status: "completed" } });
  f.child("turn/started", { turn: { id: "child-2", status: "inProgress", startedAt: 200 } });
  assertOrigin();
  collab("wait", "wait-other", "parent-next");
  assertOrigin();
  collab("closeAgent", "close-other", "parent-next");
  assertOrigin();
  const restored = sessionSubagentSnapshotFromEvents(JSON.parse(JSON.stringify(
    f.manager.listRecentSessionEvents(f.session.id, 500),
  )));
  assert.equal(restored.agents[0].originToolCallId, "spawn-1");
  assert.equal(restored.agents[0].parentTurnId, "parent-turn");
  const recoveredManager = new CodexSessionManager(loadGatewayConfig({}), new SessionStore([f.session]),
    new ApprovalStore(), new InputRequestStore(), f.history,
    { onNotification: () => {}, onServerRequest: () => {} } as never);
  const recovered = recoveredManager.getSessionSubagentByThreadId(f.session.id, "child")!;
  assert.equal(recovered.parentTurnId, "parent-turn");
  assert.equal(recovered.originToolCallId, "spawn-1");
  // 原生规范化白名单必须保留明确携带的锚，不能从事件的当前父轮次倒推。
  f.notify({ method: "subagents/updated", params: { threadId: "parent", turnId: "unrelated",
    agents: [{ id: "child", threadId: "child", status: "running", parentTurnId: "parent-next", originToolCallId: "spawn-2" }],
  } });
  assert.equal(f.agent().parentTurnId, "parent-next");
  assert.equal(f.agent().originToolCallId, "spawn-2");
});

test("子 Agent 启动的 idle 不会锁死随后真实的新轮次", async () => {
  const f = await fixture();
  f.child("thread/status/changed", { status: { type: "idle" } });
  f.child("thread/status/changed", { status: { type: "active" } });
  f.child("turn/started", { turn: { id: "child-1", status: "inProgress", startedAt: 100 } });
  assert.equal(f.agent().status, "running");
  assert.equal(f.agent().turnId, "child-1");
  assert.equal(f.manager.getSessionById(f.session.id)?.activeTurnId, "parent-turn");
});

test("已完成子 Agent 接到后续任务会恢复运行，迟到旧轮次不能覆盖新轮次", async () => {
  const f = await fixture();
  f.child("turn/started", { turn: { id: "child-1", status: "inProgress", startedAt: 100 } });
  f.child("turn/completed", { turn: { id: "child-1", status: "completed" } });
  assert.equal(f.agent().status, "completed");
  f.activity("interacted");
  assert.equal(f.agent().status, "running", "尚无新 turnId 的再次派活也必须显示运行中");
  f.child("thread/status/changed", { status: { type: "idle" } });
  f.child("turn/completed", { turn: { id: "child-1", status: "completed" } });
  assert.equal(f.agent().status, "running", "新轮次启动前不得用旧终态收尾");
  f.child("turn/started", { turn: { id: "child-2", status: "inProgress", startedAt: 200 } });
  f.child("item/started", { turnId: "child-2", item: { type: "commandExecution", command: "npm test" } });
  const current = f.agent();
  f.child("turn/completed", { turn: { id: "child-1", status: "failed" } });
  f.child("item/started", { turnId: "child-1", item: { type: "fileChange", changes: [] } });
  f.child("turn/started", { turn: { id: "child-1", status: "inProgress", startedAt: 100 } });
  assert.deepEqual(f.agent(), current);
  const replay = sessionSubagentSnapshotFromEvents(f.events);
  const live = sessionSubagentSnapshotFromEvents([f.events.filter((e) => e.type === "session-subagents-updated").at(-1)]);
  assert.equal(replay.activeCount, 1);
  assert.deepEqual(replay.agents, live.agents);
  f.child("turn/completed", { turn: { id: "child-2", status: "completed" } });
  assert.equal(f.agent().status, "completed");
  f.child("thread/status/changed", { status: { type: "active" } });
  f.child("turn/started", { turn: { id: "child-2", status: "inProgress", startedAt: 200 } });
  assert.equal(f.agent().status, "completed", "同轮迟到启动不能复活已结束轮次");
});

test("子线程刷新在等待响应期间出现新轮次时丢弃旧响应", async () => {
  let resolveRead!: (value: unknown) => void;
  const read = new Promise((resolve) => { resolveRead = resolve; });
  const f = await fixture(async (method) => method === "thread/read" ? read : { data: [{
    turnId: "old-turn", createdAt: 100,
    item: { type: "commandExecution", command: "old command" },
  }] });
  f.child("turn/started", { turn: { id: "child-new", status: "inProgress", startedAt: 200 } });
  const current = f.agent();
  resolveRead({ thread: { id: "child", status: { type: "idle" }, updatedAt: 100 } });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(f.agent(), current);
});

test("中断子 Agent 仅由新轮次恢复且正确展示中断终态", async () => {
  const f = await fixture();
  f.child("turn/started", { turn: { id: "child-1", status: "inProgress", startedAt: 100 } });
  f.child("turn/completed", { turn: { id: "child-1", status: "interrupted" } });
  assert.equal(f.agent().status, "interrupted");
  assert.equal(f.agent().activityType, "interrupted");
  f.child("thread/status/changed", { status: { type: "active" } });
  assert.equal(f.agent().status, "interrupted");
  f.child("turn/started", { turn: { id: "child-2", status: "inProgress", startedAt: 200 } });
  assert.equal(f.agent().status, "running");
});
