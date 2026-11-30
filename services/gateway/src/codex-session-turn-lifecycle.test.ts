import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import type { ServerMessage } from "./protocol.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";

const finishedAt = "2026-10-02T02:05:20.963Z";
const startedAt = 1790906720;

function harness(overrides: Partial<RemoteSession> = {}) {
  const session: RemoteSession = {
    id: "session-1", provider: "codex", providerSessionId: "thread-1",
    title: "自动续轮", workspacePath: "/tmp", status: "completed",
    command: "codex", args: [], prompt: "继续", canResume: true,
    resumeStatus: "resumable", createdAt: "2026-10-01T00:00:00.000Z",
    lastUpdatedAt: finishedAt, finishedAt, lastTurnFinishedAt: finishedAt,
    lastTurnStartedAt: "2026-10-01T15:48:30.021Z", ...overrides,
  };
  const counts = { writes: 0 };
  const store = new SessionStore([session], () => { counts.writes++; });
  let listener!: (message: { method: string; params: Record<string, unknown> }) => void;
  const manager = new CodexSessionManager(
    loadGatewayConfig({}), store, new ApprovalStore(), new InputRequestStore(),
    new SessionHistoryStore(), {
      onNotification: (callback: typeof listener) => { listener = callback; },
      onServerRequest: () => {},
    } as never, undefined, undefined, undefined, {
      loadMetadataByThreadId: async () => undefined,
      loadGeneratedImagesByThreadId: async () => [],
    } as never,
  );
  const events: ServerMessage[] = [];
  manager.onSessionEvent((event) => { events.push(event); });
  const notify = (method: string, params: Record<string, unknown>) =>
    listener({ method, params: { threadId: "thread-1", ...params } });
  const begin = (id = "turn-new", start: unknown = startedAt) =>
    notify("turn/started", { turn: { id, status: "inProgress", startedAt: start } });
  return { manager, store, counts, events, notify, begin,
    current: () => store.getSessionById(session.id)! };
}

test("自动续轮 started 从终态恢复运行并广播完整快照", () => {
  const h = harness();
  h.begin();
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "turn-new");
  assert.equal(h.current().finishedAt, undefined);
  assert.ok(Date.parse(h.current().lastTurnStartedAt!) >= Date.parse(finishedAt));
  const events = h.events.filter((event) => event.type === "session-status");
  assert.equal(events.length, 1);
  assert.equal((events[0].payload as { session: RemoteSession }).session.activeTurnId, "turn-new");
});

test("同秒自动续轮兼容后端秒精度与网关毫秒结束时间", () => {
  const h = harness();
  h.begin();
  assert.equal(h.current().lastTurnStartedAt, finishedAt);
});

test("重复 started 保持开始时间和授权等待且不重复持久化", () => {
  const h = harness({ status: "waiting-approval", activeTurnId: "turn-new",
    finishedAt: undefined, lastTurnStartedAt: finishedAt });
  for (let i = 0; i < 20; i++) h.begin();
  assert.equal(h.current().status, "waiting-approval");
  assert.equal(h.current().lastTurnStartedAt, finishedAt);
  assert.equal(h.counts.writes, 0);
  assert.equal(h.events.filter((event) => event.type === "session-status").length, 0);
});

test("结束轮次的迟到 started 不会重新激活会话", () => {
  const h = harness({ lastCompletedTurnId: "turn-old" });
  h.begin("turn-old", undefined);
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().activeTurnId, undefined);
  assert.equal(h.counts.writes, 0);
});

test("迟到旧 completed 不结束正在执行的新轮次", () => {
  const h = harness({ status: "running", activeTurnId: "turn-new",
    finishedAt: undefined, lastTurnStartedAt: finishedAt,
    lastCompletedTurnId: "turn-old" });
  h.notify("turn/completed", { turn: { id: "turn-old", status: "completed" } });
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "turn-new");
  assert.equal(h.current().lastTurnFinishedAt, finishedAt);
  assert.equal(h.events.filter((event) => event.type === "session-finished").length, 0);
});

test("带旧 turnId 的迟到 idle 不结束新轮次", () => {
  const h = harness({ status: "running", activeTurnId: "turn-new",
    finishedAt: undefined, lastTurnStartedAt: finishedAt,
    lastCompletedTurnId: "turn-old" });
  h.notify("thread/status/changed", { turnId: "turn-old", status: { type: "idle" } });
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "turn-new");
  assert.equal(h.counts.writes, 0);
});

test("旧轮次输出不会覆盖新轮次 ID，相同轮次输出不写快照", () => {
  const h = harness({ status: "running", activeTurnId: "turn-new",
    finishedAt: undefined, lastTurnStartedAt: finishedAt,
    lastCompletedTurnId: "turn-old" });
  h.notify("item/agentMessage/delta", { turnId: "turn-old", delta: "迟到输出" });
  for (let i = 0; i < 20; i++) {
    h.notify("item/agentMessage/delta", { turnId: "turn-new", delta: "输出" });
  }
  assert.equal(h.current().activeTurnId, "turn-new");
  assert.equal(h.counts.writes, 0);
});

test("当前轮完成记录 ID，下一轮仍正常开始", () => {
  const h = harness({ status: "running", activeTurnId: "turn-first",
    finishedAt: undefined, lastTurnStartedAt: finishedAt });
  h.notify("turn/completed", { turn: { id: "turn-first", status: "completed" } });
  assert.equal(h.current().status, "completed");
  assert.equal(h.current().lastCompletedTurnId, "turn-first");
  h.begin("turn-first", undefined);
  assert.equal(h.current().status, "completed");
  h.begin("turn-second", null);
  assert.equal(h.current().status, "running");
  assert.equal(h.current().activeTurnId, "turn-second");
});

test("明显早于上次结束的 started 不恢复旧轮次", () => {
  const h = harness();
  h.begin("turn-stale", startedAt - 2);
  assert.equal(h.current().status, "completed");
  assert.equal(h.counts.writes, 0);
});

test("没有活动轮次 ID 的 started 不改变终态", () => {
  const h = harness();
  h.notify("turn/started", { turn: { status: "inProgress" } });
  assert.equal(h.current().status, "completed");
  assert.equal(h.counts.writes, 0);
});

test("完成后的迟到旧 idle 不替换最近完成轮次标识", () => {
  const h = harness({ lastCompletedTurnId: "turn-latest" });
  h.notify("thread/status/changed", { turnId: "turn-old", status: { type: "idle" } });
  assert.equal(h.current().lastCompletedTurnId, "turn-latest");
  h.begin("turn-latest", undefined);
  assert.equal(h.current().status, "completed");
});

test("缺少活动 ID 的输出补齐会话并广播，重复输出不写快照", () => {
  const h = harness({ status: "running", finishedAt: undefined,
    lastTurnStartedAt: finishedAt });
  h.notify("item/agentMessage/delta", { turnId: "turn-new", delta: "输出" });
  assert.equal(h.current().activeTurnId, "turn-new");
  assert.equal(h.events.filter((event) => event.type === "session-status").length, 1);
  assert.equal(h.counts.writes, 1);
});
