import test from "node:test";
import assert from "node:assert/strict";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig, type GatewayConfig } from "./config.js";
import { SessionStore } from "./session-store.js";
import { ApprovalStore } from "./approval-store.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import type { RemoteSession } from "./session.js";

function createTestConfig(): GatewayConfig {
  // 使用真实配置加载器补齐当前全部必填字段，避免手写夹具随配置演进失效。
  return loadGatewayConfig({
    GATEWAY_HOST: "127.0.0.1",
    GATEWAY_PORT: "8787",
    GATEWAY_AUTH_USERNAME: "test",
    GATEWAY_AUTH_PASSWORD: "test",
    GATEWAY_AUTH_TOKEN: "test-token",
  });
}

function createTestSession(): RemoteSession {
  return {
    id: "session-1",
    title: "test",
    workspacePath: "/tmp/project",
    status: "waiting-approval",
    canResume: true,
    resumeStatus: "resumable",
    command: "codex app-server",
    args: ["thread/start", "turn/start"],
    prompt: "test",
    createdAt: "2026-05-19T00:00:00.000Z",
    lastUpdatedAt: "2026-05-19T00:00:00.000Z",
  };
}

test("resolveApproval 支持 backendRequestId 为 0 的首个审批请求", async () => {
  const respondedPayloads: Array<{ requestId: string | number; result: Record<string, unknown> }> = [];
  const appServerClientStub = {
    onNotification: () => () => {},
    onServerRequest: () => () => {},
    respond: async (requestId: string | number, result: Record<string, unknown>) => {
      respondedPayloads.push({ requestId, result });
    },
  };

  const sessionStore = new SessionStore([createTestSession()]);
  const approvalStore = new ApprovalStore();
  const approval = approvalStore.createApproval({
    sessionId: "session-1",
    threadId: "session-1",
    turnId: "turn-1",
    itemId: "item-1",
    backendRequestId: 0,
    summary: "item/commandExecution/requestApproval",
    reason: "Codex 请求人工授权",
    source: "event",
  });

  const manager = new CodexSessionManager(
    createTestConfig(),
    sessionStore,
    approvalStore,
    new InputRequestStore(),
    new SessionHistoryStore(),
    appServerClientStub as never,
  );

  const resolvedApproval = await manager.resolveApproval("session-1", approval.id, "approved", "approved");

  assert.ok(resolvedApproval);
  assert.equal(resolvedApproval.status, "approved");
  assert.deepEqual(respondedPayloads, [{ requestId: 0, result: { decision: "accept" } }]);
  assert.equal(sessionStore.getSessionById("session-1")?.status, "running");
});
