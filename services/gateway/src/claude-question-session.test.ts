import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import type { ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";

function harness() {
  let listener!: (event: ClaudeRuntimeEvent) => void;
  const sessions = new SessionStore([{ id: "s", provider: "claude-code", providerSessionId: "p",
    title: "提问", prompt: "提问", workspacePath: "/tmp", status: "running", activeTurnId: "t",
    command: "claude", args: [], createdAt: "2026-10-31T00:00:00Z", lastUpdatedAt: "2026-10-31T00:00:00Z" }]);
  const inputs = new InputRequestStore();
  const rejected: unknown[][] = [];
  new CodexSessionManager(loadGatewayConfig({}), sessions, new ApprovalStore(), inputs, new SessionHistoryStore(),
    { onNotification() {}, onServerRequest() {} } as never,
    { onEvent(next: typeof listener) { listener = next; return () => {}; }, resolveInput(...args: unknown[]) { rejected.push(args); return true; } } as never);
  const question: ClaudeRuntimeEvent = { type: "input-requested", sessionId: "s", providerSessionId: "p", turnId: "t",
    backendRequestId: "native", toolUseId: "tool", questions: [{ id: "q1", question: "选择？", header: "选择", isOther: true,
      isSecret: false, multiSelect: true, options: [{ label: "A", description: "" }, { label: "B", description: "" }] }] };
  return { emit: (event: ClaudeRuntimeEvent) => listener(event), sessions, inputs, rejected, question };
}

test("Claude 提问保留等待状态，SDK关闭卡片后恢复，旧轮事件不能回拨", () => {
  const h = harness();
  h.emit(h.question);
  assert.equal(h.sessions.getSessionById("s")?.status, "waiting-approval");
  assert.equal(h.inputs.listBySession("s")[0].transport, "claude-tool");
  h.emit({ type: "status", sessionId: "s", providerSessionId: "p", status: "running", activeTurnId: "t" });
  assert.equal(h.sessions.getSessionById("s")?.status, "waiting-approval");
  h.emit({ type: "input-closed", sessionId: "s", providerSessionId: "p", backendRequestId: "native" });
  assert.equal(h.inputs.listBySession("s")[0].status, "expired");
  assert.equal(h.sessions.getSessionById("s")?.status, "running");
  h.emit({ ...h.question, turnId: "old", backendRequestId: "late" });
  assert.equal(h.sessions.getSessionById("s")?.activeTurnId, "t");
  assert.equal(h.inputs.listBySession("s").length, 1);
  assert.equal(h.rejected.length, 1);
});

test("Claude init 绑定真实线程后可提交，轮次结束使待答问题过期", () => {
  const h = harness();
  h.emit(h.question);
  h.emit({ type: "started", sessionId: "s", providerSessionId: "real-thread" });
  const request = h.inputs.listBySession("s")[0];
  assert.equal(request.threadId, "real-thread");
  assert.equal(request.ownerThreadId, "real-thread");
  assert.equal(request.status, "pending");
  h.emit({ type: "finished", sessionId: "s", providerSessionId: "real-thread", status: "completed" });
  assert.equal(h.inputs.getById(request.id)?.status, "expired");
  h.emit({ ...h.question, backendRequestId: "after-finish" });
  assert.equal(h.inputs.listBySession("s").length, 1);
  assert.equal(h.sessions.getSessionById("s")?.status, "completed");
});
