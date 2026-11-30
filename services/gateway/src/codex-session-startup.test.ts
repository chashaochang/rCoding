import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import { CodexAppServerTransientError } from "./codex-app-server-client.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import { SessionStartupOperation } from "./session-startup-operation.js";
import type { RemoteSession } from "./session.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function harness(timeout = 60_000) {
  const resume = deferred<{ thread: { id: string } }>();
  const turn = deferred<string>();
  const counts = { start: 0, replay: 0, bridge: 0, interrupt: [] as string[] };
  let notify!: (event: { method: string; params: Record<string, unknown> }) => void;
  const session: RemoteSession = {
    id: "fake-session", provider: "codex", providerSessionId: "fake-thread",
    title: "fake", workspacePath: "/tmp", status: "completed",
    canResume: true, resumeStatus: "resumable", command: "fake", args: [],
    prompt: "fake", createdAt: "2026-09-30T00:00:00.000Z",
    lastUpdatedAt: "2026-09-30T00:00:00.000Z",
    finishedAt: "2026-09-30T00:00:00.000Z",
  };
  const store = new SessionStore([session]);
  const client = {
    onNotification: (listener: typeof notify) => { notify = listener; },
    onServerRequest: () => {},
    resumeThread: async (..._args: unknown[]): Promise<any> => resume.promise,
    startThread: async () => {
      counts.bridge++;
      return { thread: { id: "fake-bridge" } };
    },
    startTurn: async (): Promise<string> => { counts.start++; return "fake-turn"; },
    updateThreadSettings: async (
      _thread: string,
      _input: Record<string, unknown>,
      _options?: { signal?: AbortSignal },
    ): Promise<void> => {},
    interruptTurn: async (_thread: string, id: string) => { counts.interrupt.push(id); },
    readActiveTurnId: async () => "already-active",
    readActiveTurn: async (): Promise<{ id: string; startedAt?: string } | undefined> =>
      ({ id: "already-active", startedAt: "2026-10-02T02:05:20.000Z" }),
  };
  const manager = new CodexSessionManager(
    loadGatewayConfig({ CODEX_APP_SERVER_REQUEST_TIMEOUT_MS: String(timeout) }),
    store, new ApprovalStore(), new InputRequestStore(), new SessionHistoryStore(),
    client as never, undefined, undefined, undefined, {
      loadReplayByThreadId: async () => { counts.replay++; return undefined; },
      loadMetadataByThreadId: async () => undefined,
      captureArchiveCursorByThreadId: async () => undefined,
    } as never,
  );
  const start = () => manager.continueSession({ sessionId: session.id, prompt: "continue" });
  const current = () => store.getSessionById(session.id)!;
  return { manager, store, client, resume, turn, counts, start, current,
    notify: (event: Parameters<typeof notify>[0]) => notify(event) };
}

async function waitForResume() {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

test("准备续轮收到 idle 不会提前完成或发出完成事件", async () => {
  const h = harness();
  const events: string[] = [];
  h.manager.onSessionEvent((event) => events.push(event.type));
  const pending = h.start();
  await waitForResume();
  h.notify({ method: "thread/status/changed",
    params: { threadId: "fake-thread", status: { type: "idle" } } });
  assert.equal(h.current().status, "starting");
  assert.equal(events.includes("session-finished"), false);
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await pending;
  assert.equal(h.current().status, "running");
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
});

test("取消无轮次 ID 的准备阶段会解锁且迟到恢复不能启动任务", async () => {
  const h = harness();
  const first = h.start().catch((error: Error) => error);
  await waitForResume();
  const stopped = await Promise.race([
    h.manager.interruptSession("fake-session").catch((error: Error) => error),
    delay(200).then(() => "still-pending"),
  ]);
  assert.ok(typeof stopped === "object" && !(stopped instanceof Error));
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().canResume, true);
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
  const outcome = await first;
  assert.ok(outcome instanceof CodexAppServerTransientError);
  assert.equal(outcome.kind, "cancelled");
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await waitForResume();
  assert.equal(h.counts.start, 0);
  assert.equal(h.counts.replay, 0);
  h.client.resumeThread = async () => ({ thread: { id: "fake-thread" } });
  await h.start();
  assert.equal(h.counts.start, 1);
});

test("暂态恢复失败不会读取全历史或桥接新线程", async () => {
  for (const kind of ["timeout", "disconnected", "cancelled"] as const) {
    const h = harness();
    h.client.resumeThread = async () => {
      throw new CodexAppServerTransientError(kind, "fake-transient");
    };
    await assert.rejects(h.start(), CodexAppServerTransientError);
    assert.equal(h.counts.replay, 0);
    assert.equal(h.counts.bridge, 0);
    assert.equal(h.current().providerSessionId, "fake-thread");
    assert.equal(h.current().canResume, true);
    assert.equal(h.current().status, "completed");
    assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
  }
});

test("准备阶段总等待超时可解锁并阻止迟到执行", async () => {
  const h = harness(30);
  const result = await Promise.race([
    h.start().catch((error: Error) => error),
    delay(200).then(() => "still-pending"),
  ]);
  assert.ok(result instanceof CodexAppServerTransientError);
  assert.equal(result.kind, "timeout");
  assert.equal(h.current().status, "completed");
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await waitForResume();
  assert.equal(h.counts.start, 0);
});

test("已发出 turn/start 时取消等待真实轮次 ID 后再中断", async () => {
  const h = harness();
  h.client.startTurn = async () => { h.counts.start++; return h.turn.promise; };
  const first = h.start().catch((error: Error) => error);
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await waitForResume();
  let interruptSettled = false;
  const stopped = h.manager.interruptSession("fake-session").then(
    (session) => { interruptSettled = true; return session; },
    (error: Error) => { interruptSettled = true; return error; },
  );
  await waitForResume();
  assert.equal(interruptSettled, false);
  h.turn.resolve("actual-turn");
  await stopped;
  await first;
  assert.deepEqual(h.counts.interrupt, ["actual-turn"]);
  assert.equal(h.counts.start, 1);
  assert.equal(h.current().status, "cancelled");
});

test("后端已有活动轮次时恢复不会重复发送用户任务", async () => {
  const h = harness();
  h.store.updateSession("fake-session", (current) => ({ ...current,
    lastTurnStartedAt: "2026-09-29T00:00:00.000Z",
    lastTurnFinishedAt: "2026-09-30T00:00:00.000Z",
  }));
  h.client.resumeThread = async () => ({
    thread: { id: "fake-thread", status: { type: "active" } },
  });
  await assert.rejects(h.start(), /已有任务/);
  assert.equal(h.counts.start, 0);
  assert.equal(h.counts.replay, 0);
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "already-active");
  assert.equal(h.current().lastTurnStartedAt, "2026-10-02T02:05:20.000Z");
});

test("恢复查询期间底层已结束时不遗留无轮次 ID 的运行态", async () => {
  const h = harness();
  h.client.resumeThread = async () => ({
    thread: { id: "fake-thread", status: { type: "active" } },
  });
  h.client.readActiveTurn = async () => undefined;
  await assert.rejects(h.start(), /已有任务/);
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().activeTurnId, undefined);
  assert.equal(h.counts.start, 0);
});

test("启动超时上限与RPC一致且无效值不会溢出为1ms", () => {
  for (const [timeoutMs, expected] of [[900_000, 300_000], [NaN, 60_000]]) {
    const operation = new SessionStartupOperation(timeoutMs!);
    try {
      assert.equal((operation as any).timer._idleTimeout, expected);
    } finally {
      operation.finish();
    }
  }
});

test("准备取消立即移除监听且迟到拒绝不会产生未处理异常", async () => {
  const operation = new SessionStartupOperation(60_000);
  let reject!: (error: Error) => void;
  const work = new Promise<void>((_resolve, fail) => { reject = fail; });
  const result = operation.wait(work).catch((error: Error) => error);
  operation.cancel();
  assert.equal((await result as CodexAppServerTransientError).kind, "cancelled");
  assert.equal(getEventListeners(operation.controller.signal, "abort").length, 0);
  reject(new Error("late-work-failure"));
  await waitForResume();
  operation.finish();
});

test("活动通知后的准备取消仍可恢复终态而不是永久运行", async () => {
  const h = harness();
  const first = h.start().catch((error: Error) => error);
  await waitForResume();
  h.notify({ method: "thread/status/changed",
    params: { threadId: "fake-thread", status: { type: "active" } } });
  assert.equal(h.current().status, "starting");
  await h.manager.interruptSession("fake-session");
  await first;
  assert.equal(h.current().status, "completed");
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
});

test("turn/start回包丢失不会错误恢复可重试终态且可核对中断", async () => {
  const h = harness();
  h.resume.resolve({ thread: { id: "fake-thread" } });
  h.client.startTurn = async () => {
    h.counts.start++;
    throw new CodexAppServerTransientError("timeout", "response-lost", true);
  };
  await assert.rejects(h.start(), CodexAppServerTransientError);
  assert.equal(h.current().status, "running");
  await assert.rejects(h.start(), /已有任务/);
  assert.equal(h.counts.start, 1);
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
  await h.manager.interruptSession("fake-session");
  assert.deepEqual(h.counts.interrupt, ["already-active"]);
});

test("启动取消后确认丢失仍核对实际轮次并完成中断", async () => {
  const h = harness();
  let fail!: (error: Error) => void;
  h.client.startTurn = () => new Promise<string>((_resolve, reject) => { fail = reject; });
  const first = h.start().catch((error: Error) => error);
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await waitForResume();
  const stopped = h.manager.interruptSession("fake-session");
  fail(new CodexAppServerTransientError("disconnected", "response-lost", true));
  await stopped;
  await first;
  assert.deepEqual(h.counts.interrupt, ["already-active"]);
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
});

test("启动未发送就失败可恢复原终态而不占用会话", async () => {
  const h = harness();
  h.resume.resolve({ thread: { id: "fake-thread" } });
  h.client.startTurn = async () => {
    throw new CodexAppServerTransientError("overloaded", "not-sent");
  };
  await assert.rejects(h.start(), { kind: "overloaded" });
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().canResume, true);
});

test("清除默认档位仍属于可取消的准备阶段且迟到结果不能启动轮次", async () => {
  const h = harness();
  const settings = deferred<void>();
  let signal: AbortSignal | undefined;
  h.client.updateThreadSettings = async (_thread, input, options) => {
    assert.equal(input.reasoningEffort, null);
    signal = options?.signal;
    await settings.promise;
  };
  const pending = h.start().catch((error: Error) => error);
  h.resume.resolve({ thread: { id: "fake-thread" } });
  await waitForResume();
  try {
    assert.ok(signal);
    const stopped = await Promise.race([
      h.manager.interruptSession("fake-session"),
      delay(200).then(() => "still-pending"),
    ]);
    assert.notEqual(stopped, "still-pending");
    assert.equal(signal.aborted, true);
    assert.equal((await pending as CodexAppServerTransientError).kind, "cancelled");
    assert.equal(h.current().status, "completed");
    assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
  } finally {
    settings.resolve();
    await pending;
  }
  assert.equal(h.counts.start, 0);
});

test("默认档位设置回包丢失不会误判为已经启动任务", async () => {
  const h = harness();
  h.resume.resolve({ thread: { id: "fake-thread" } });
  h.client.updateThreadSettings = async () => {
    throw new CodexAppServerTransientError("timeout", "settings-response-lost", true);
  };
  await assert.rejects(h.start(), { kind: "timeout" });
  assert.equal(h.counts.start, 0);
  assert.equal(h.current().status, "completed");
  assert.equal(h.manager.getSessionRuntimeDiagnostics().turnLock.lockedCount, 0);
});
