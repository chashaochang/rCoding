import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";
import type { JsonRpcNotification } from "./codex-app-server-client.js";
import type { ServerMessage } from "./protocol.js";

const completedAt = 1_791_950_000;
async function harness(options: { idleOnResume?: boolean; resumeFails?: boolean; status?: string; persistedIdle?: boolean } = {}) {
  const session: RemoteSession = { id: "recovery-session", provider: "codex", providerConfigId: "provider",
    providerSessionId: "thread", status: "running", activeTurnId: "turn", title: "自修复夹具",
    prompt: "任务", latestPrompt: "任务", workspacePath: "/tmp", args: [], command: "fake",
    createdAt: "2026-10-14T00:00:00.000Z", lastUpdatedAt: "2026-10-14T00:00:00.000Z",
    lastTurnStartedAt: "2026-10-14T00:00:00.000Z", lastCompletedTurnId: "previous", canResume: true };
  if (options.persistedIdle) Object.assign(session, { status: "completed", activeTurnId: undefined,
    pendingReconciliationTurnId: "turn", lastCompletedTurnId: "turn" });
  const store = new SessionStore([session]);
  const history = new SessionHistoryStore();
  const listeners = new Set<(event: JsonRpcNotification) => void>();
  let ready!: (id?: string) => void;
  const methods: string[] = [];
  const notify = (method: string, params: Record<string, unknown>) => {
    for (const listener of listeners) listener({ method, params: { threadId: "thread", ...params } });
  };
  const client = {
    onNotification: (listener: (event: JsonRpcNotification) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onServerRequest: () => () => {},
    onConnectionReady: (listener: typeof ready) => { ready = listener; return () => {}; },
    listThreads: async () => [{ id: "thread" }],
    resumeThread: async () => {
      if (options.resumeFails) throw new Error("disconnected");
      if (options.idleOnResume) notify("thread/status/changed", { status: { type: "idle" } });
      return { thread: { id: "thread" } };
    },
    request: async <T>(method: string): Promise<T> => {
      methods.push(method);
      if (method === "thread/turns/list") return { data: [{ id: "turn", status: options.status ?? "completed", completedAt }] } as T;
      assert.equal(method, "thread/items/list");
      return { data: [{ turnId: "turn", item: { id: "final-item", type: "agentMessage", phase: "final_answer", text: "已完成的完整最终回复" }, completedAtMs: completedAt * 1000 }] } as T;
    },
  };
  const manager = new CodexSessionManager(loadGatewayConfig({}), store, new ApprovalStore(), new InputRequestStore(),
    history, client as never, undefined, undefined, undefined, {
      loadMetadataByThreadId: async () => undefined,
      loadGeneratedImagesByThreadId: async () => [],
    } as never);
  const events: ServerMessage[] = [];
  manager.onSessionEvent((event) => events.push(event));
  await manager.restorePersistedSessions();
  return { manager, store, history, events, methods, client, notify, ready: () => ready("provider"),
    current: () => store.getSessionById(session.id)!, check: () => manager.reconcileSessionsOnce() };
}

test("启动 resume 失败后仍能只读补齐原会话和最终回复", async () => {
  const h = await harness({ resumeFails: true });
  await h.check();
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().providerSessionId, "thread");
  assert.equal(h.current().activeTurnId, undefined);
  assert.equal(h.current().lastCompletedTurnId, "turn");
  assert.equal(h.current().lastTurnFinishedAt, new Date(completedAt * 1000).toISOString());
  assert.equal(h.current().canResume, true);
  const answer = h.events.findIndex((event) => event.type === "session-output" && event.payload.eventType === "item/completed");
  const finish = h.events.findIndex((event) => event.type === "session-finished");
  assert.ok(answer >= 0 && finish > answer);
  assert.match(JSON.stringify(h.history.listRecentEntries("recovery-session", 100)), /已完成的完整最终回复/);
  assert.ok(h.methods.every((method) => method === "thread/turns/list" || method === "thread/items/list"));
  const before = h.events.length;
  await h.check(); assert.equal(h.events.length, before);
  assert.equal(h.manager.getSessionRuntimeDiagnostics().reconciliation.recoveredChecks, 1);
});

test("重启后先收到 idle 仍补齐最终回复且不重复发完成事件", async () => {
  const h = await harness({ idleOnResume: true });
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().pendingReconciliationTurnId, "turn");
  const cursor = h.events.at(-1)!.timestamp;
  await delay(2);
  h.ready(); await h.check();
  assert.equal(h.events.filter((event) => event.type === "session-finished").length, 1);
  assert.equal(h.events.filter((event) => event.type === "session-output" && event.payload.eventType === "item/completed").length, 1);
  assert.equal(h.current().lastTurnFinishedAt, new Date(completedAt * 1000).toISOString());
  assert.equal(h.current().pendingReconciliationTurnId, undefined);
  assert.ok(h.current().lastUpdatedAt > cursor);
  // 增量同步按到达时间读取；原生完成时间仍在会话与条目元数据中。
  const incremental = h.history.listRecentEntriesAfter("recovery-session", 100, cursor);
  const recoveredAnswer = incremental.find(({ message }) => message.type === "session-output" && message.payload.eventType === "item/completed")?.message;
  assert.ok(recoveredAnswer);
  assert.equal((recoveredAnswer.payload as any).jsonPayload.completedAtMs, completedAt * 1000);
  h.notify("item/completed", { turnId: "turn", item: { id: "final-item", type: "agentMessage", text: "已完成的完整最终回复" } });
  h.notify("turn/completed", { turn: { id: "turn", status: "completed" } });
  assert.equal(h.events.filter((event) => event.type === "session-output" && event.payload.eventType === "item/completed").length, 1);
  assert.equal(h.events.filter((event) => event.type === "session-finished").length, 1);
});

test("idle 待补齐标记跨第二次重启仍能恢复输出", async () => {
  const h = await harness({ persistedIdle: true });
  await h.check();
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().pendingReconciliationTurnId, undefined);
  assert.match(JSON.stringify(h.history.listRecentEntries("recovery-session", 100)), /已完成的完整最终回复/);
});

test("提前 idle 与原生 inProgress 不一致时恢复同一轮运行态", async () => {
  const h = await harness({ idleOnResume: true, status: "inProgress" });
  h.ready(); await h.check();
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "turn");
  assert.equal(h.current().lastCompletedTurnId, "previous");
  assert.equal(h.current().finishedAt, undefined);
  assert.deepEqual(h.methods, ["thread/turns/list"]);
});

test("线程 systemError 的待核对状态可恢复，用户取消不会自动复活", async () => {
  const h = await harness({ status: "inProgress" });
  h.notify("thread/status/changed", { status: { type: "systemError" } });
  assert.equal(h.current().status, "failed");
  h.ready(); await h.check();
  assert.equal(h.current().status, "running");
  h.store.updateSession("recovery-session", (s) => ({ ...s, status: "cancelled", activeTurnId: undefined, lastCompletedTurnId: "turn" }));
  h.ready(); await h.check();
  assert.equal(h.current().status, "cancelled");
});

test("失败和中断按原生结果恢复，等待授权且仍活跃时保持等待", async () => {
  for (const [status, expected] of [["failed", "failed"], ["interrupted", "cancelled"]]) {
    const h = await harness({ status }); await h.check();
    assert.equal(h.current().status, expected);
  }
  const h = await harness({ status: "inProgress" });
  h.store.updateSession("recovery-session", (s) => ({ ...s, status: "waiting-approval" }));
  await h.check(); assert.equal(h.current().status, "waiting-approval");
});

test("旧轮次补齐期间收到新轮开始，不会覆盖新状态或重复发用户输入", async () => {
  const h = await harness(); const request = h.client.request;
  h.client.request = async <T>(method: string) => {
    const response = await request<T>(method);
    if (method === "thread/items/list") h.notify("turn/started", { turn: { id: "new-turn", status: "inProgress", startedAt: completedAt + 1 } });
    return response;
  };
  await h.check();
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "new-turn");
  assert.equal(h.events.some((event) => event.type === "session-finished" || event.type === "session-user-input"), false);
});

test("真实完成与后台查询并发不会重复保存输出", async () => {
  const h = await harness(); const request = h.client.request;
  h.client.request = async <T>(method: string) => {
    const response = await request<T>(method);
    if (method === "thread/items/list") {
      h.notify("item/completed", { turnId: "turn", item: { id: "final-item", type: "agentMessage", text: "已完成的完整最终回复" } });
      h.notify("turn/completed", { turn: { id: "turn", status: "completed" } });
    }
    return response;
  };
  await h.check();
  assert.equal(h.current().status, "completed");
  assert.equal(h.events.filter((event) => event.type === "session-output" && event.payload.eventType === "item/completed").length, 1);
  assert.equal(h.events.filter((event) => event.type === "session-output" && event.payload.eventType === "turn/completed").length, 1);
  assert.equal(h.events.filter((event) => event.type === "session-finished").length, 1);
});
