import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { RemoteSession } from "./session.js";
import { SessionReconciliationService } from "./session-reconciliation-service.js";
import type { ReconciliationResult } from "./codex-session-reconciliation.js";

function harness(count = 1) {
  let now = 1_800_000_000_000;
  const sessions: RemoteSession[] = Array.from({ length: count }, (_, index) => ({
    id: `s${index}`, provider: "codex", providerConfigId: "p", providerSessionId: `t${index}`,
    status: "running", activeTurnId: `turn${index}`, title: "test", prompt: "", args: [], command: "fake",
    workspacePath: "/tmp", createdAt: new Date(now - 60_000).toISOString(), lastUpdatedAt: new Date(now - 60_000).toISOString(),
  }));
  const calls: string[] = []; const logs: unknown[] = [];
  const host = { listSessions: () => sessions, getSession: (id: string) => sessions.find((s) => s.id === id),
    reconcile: async (target: { sessionId: string }, _signal: AbortSignal): Promise<ReconciliationResult> => {
      calls.push(target.sessionId);
      return { kind: "active", recoveredItems: 0, scannedEntries: 0, scannedBytes: 0, nativeRequests: 1, elapsedMs: 1 };
    },
  };
  const service = new SessionReconciliationService(host, { now: () => now, log: (event) => logs.push(event) });
  return { service, host, sessions, calls, logs, advance: (ms: number) => { now += ms; } };
}

test("每批检查有上限，不遍历历史或不支持的 Provider", async () => {
  const h = harness(7);
  h.sessions.push({ ...h.sessions[0]!, id: "history", status: "completed", activeTurnId: undefined });
  h.sessions.push({ ...h.sessions[0]!, id: "other-provider", provider: "pi-agent" });
  await h.service.checkNow();
  assert.equal(h.calls.length, 4);
  await h.service.checkNow();
  assert.equal(h.calls.length, 7);
  assert.equal(h.service.diagnostics().pendingCount, 7);
});

test("实时事件推迟静默检查，idle 仍会安排补齐，正常完成移除待检查轮次", async () => {
  const h = harness(); const session = h.sessions[0]!;
  h.service.observe(session, { method: "item/agentMessage/delta", params: { threadId: "t0", turnId: "turn0" } });
  await h.service.checkNow(); assert.equal(h.calls.length, 0);
  h.service.observe(session, { method: "thread/status/changed", params: { threadId: "t0", status: { type: "idle" } } });
  h.sessions[0] = { ...session, status: "completed", activeTurnId: undefined, lastCompletedTurnId: "turn0" };
  h.advance(1_000); await h.service.checkNow(); assert.equal(h.calls.length, 1);
  h.service.observe(h.sessions[0], { method: "turn/completed", params: { threadId: "t0", turn: { id: "turn0" } } });
  assert.equal(h.service.diagnostics().pendingCount, 0);
});

test("失败按指数退避，不改变业务状态，重连可提前核对", async () => {
  const h = harness(); let calls = 0;
  h.host.reconcile = async () => { calls++; throw new Error("offline with secret=hidden"); };
  await h.service.checkNow(); assert.equal(calls, 1);
  h.advance(29_999); await h.service.checkNow(); assert.equal(calls, 1);
  h.advance(1); await h.service.checkNow(); assert.equal(calls, 2);
  h.advance(30_000); await h.service.checkNow(); assert.equal(calls, 2);
  h.service.connectionReady("p"); await h.service.checkNow(); assert.equal(calls, 3);
  assert.equal(h.sessions[0]?.status, "running");
  assert.ok(!JSON.stringify(h.logs).includes("secret"));
});

test("并发触发共享一轮检查且关停取消在途工作", async () => {
  const h = harness(); let calls = 0;
  h.host.reconcile = (_target, signal) => new Promise((_resolve, reject) => {
    calls++; signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const first = h.service.checkNow(); const second = h.service.checkNow();
  assert.equal(first, second);
  await h.service.stop(); await first;
  assert.equal(calls, 1);
  await h.service.checkNow(); assert.equal(calls, 1);
});

test("启动后定时器自动检查，停止后不再自行发起检查", async () => {
  const h = harness();
  let observed!: () => void;
  const checked = new Promise<void>((resolve) => { observed = resolve; });
  const reconcile = h.host.reconcile;
  h.host.reconcile = async (target, signal) => { const result = await reconcile(target, signal); observed(); return result; };
  h.service.start(); h.service.start();
  await Promise.race([checked, delay(250).then(() => { throw new Error("自动检查未执行"); })]);
  await h.service.stop();
  assert.equal(h.calls.length, 1);
  assert.equal(h.service.diagnostics().enabled, false);
  h.service.connectionReady("p");
  await delay(5);
  assert.equal(h.calls.length, 1);
});

test("过期绑定清除，已补齐的迟到事件去重且新轮次不受影响", async () => {
  const h = harness();
  h.service.connectionReady("p");
  h.sessions[0] = { ...h.sessions[0]!, providerConfigId: "new" };
  h.service.recordReplayed({ type: "session-output", sessionId: "s0", timestamp: "2026-10-14T00:00:00Z",
    payload: { sessionId: "s0", stream: "event", eventType: "item/completed",
      jsonPayload: { threadId: "t0", turnId: "turn0", item: { id: "item" } } } });
  const event = { method: "item/completed", params: { threadId: "t0", turnId: "turn0", item: { id: "item" } } };
  assert.equal(h.service.ignoreLateNotification("s0", event), true);
  assert.equal(h.service.ignoreLateNotification("s0", { ...event, params: { ...event.params, turnId: "new-turn" } }), false);
  h.advance(16 * 60_000);
  assert.equal(h.service.ignoreLateNotification("s0", event), false);
  await h.service.checkNow();
  assert.equal(h.calls.length, 1);
});
