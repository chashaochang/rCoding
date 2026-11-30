import assert from "node:assert/strict";
import test from "node:test";
import { ApprovalStore } from "./approval-store.js";
import { CodexSessionManager } from "./codex-session-manager.js";
import { loadGatewayConfig } from "./config.js";
import { InputRequestStore } from "./input-request-store.js";
import { SessionHistoryStore } from "./session-history.js";
import { SessionStore } from "./session-store.js";
import type { RemoteSession } from "./session.js";
import type { ServerMessage } from "./protocol.js";
import type { JsonRpcNotification, JsonRpcRequest } from "./codex-app-server-client.js";

function harness() {
  const session: RemoteSession = { id: "s", provider: "codex", providerSessionId: "t",
    title: "测试", prompt: "任务", workspacePath: "/tmp", command: "codex", args: [],
    status: "running", activeTurnId: "turn", createdAt: "2026-10-16T00:00:00Z", lastUpdatedAt: "2026-10-16T00:00:00Z" };
  const store = new SessionStore([session]);
  let notify!: (event: JsonRpcNotification) => void;
  let rpc!: (event: JsonRpcRequest) => void;
  const calls: unknown[][] = [];
  const inputs = new InputRequestStore();
  const history = new SessionHistoryStore();
  const manager = new CodexSessionManager(loadGatewayConfig({}), store, new ApprovalStore(), inputs, history, {
    onNotification: (fn: typeof notify) => { notify = fn; }, onServerRequest: (fn: typeof rpc) => { rpc = fn; },
    steerTurn: async (...args: unknown[]) => { calls.push(args); return "turn"; },
    respond: async (...args: unknown[]) => { calls.push(args); },
  } as never, undefined, undefined, undefined, {
    captureArchiveCursorByThreadId: async () => undefined,
    loadGeneratedImagesByThreadId: async () => [], loadMetadataByThreadId: async () => undefined,
  } as never);
  const events: ServerMessage[] = [];
  manager.onSessionEvent((event) => events.push(event));
  return { manager, inputs, store, events, calls, history,
    notify: (method: string, params: Record<string, unknown>) => notify({ method, params: { threadId: "t", turnId: "turn", ...params } }),
    rpc: (params: Record<string, unknown>) => rpc({ id: 7, method: "item/tool/requestUserInput", params: { threadId: "t", turnId: "turn", ...params } }) };
}

test("真实生命周期保留异步问题，流水与请求关联，答案发送到当前轮次", async () => {
  const h = harness();
  const item = { type: "agentMessage", id: "native-question", text: "使用平台？\n- 电脑",
    delivery: "async", questions: [{ title: "使用平台？", options: ["电脑"] }] };
  h.notify("item/started", { item });
  h.notify("item/completed", { item: { type: item.type, id: item.id, text: item.text } });
  assert.equal(h.store.getSessionById("s")!.status, "running");
  const request = h.manager.listInputRequests("s")[0];
  assert.equal(h.events.filter((event) => event.type === "input-requested").length, 1);
  const output = h.events.filter((event) => event.type === "session-output").at(-1)!;
  assert.equal((output.payload.jsonPayload as any).item.inputRequest.id, request.id);
  await h.manager.resolveInputRequest("s", request.id, { q1: ["电脑"] }, { submissionId: "submission-1" });
  assert.deepEqual(h.calls[0].slice(0, 2), ["t", "turn"]);
  assert.equal(h.calls[0][4], "submission-1");
  assert.equal(h.inputs.getById(request.id)?.status, "submitted");
});

test("旧 RPC 尊重 isBlocking，原生 resolved 恢复等待状态", async () => {
  for (const isBlocking of [true, false]) {
    const h = harness();
    h.rpc({ itemId: "rpc", isBlocking, questions: [{ id: "q", question: "平台", options: null }] });
    assert.equal(h.store.getSessionById("s")!.status, isBlocking ? "waiting-approval" : "running");
    const request = h.manager.listInputRequests("s")[0];
    await h.manager.resolveInputRequest("s", request.id, { q: ["电脑"] }, { submissionId: "answer" });
    h.notify("serverRequest/resolved", { requestId: 7 });
    assert.equal(h.inputs.getById(request.id)?.status, "submitted");
    assert.equal(h.store.getSessionById("s")!.status, "running");
  }
});

test("终态关闭异步问题，历史只恢复题目不重开等待", () => {
  const h = harness();
  h.notify("item/started", { item: { type: "agentMessage", id: "q", delivery: "async", questions: [{ title: "平台" }] } });
  h.notify("turn/completed", { turn: { id: "turn", status: "completed" } });
  assert.equal(h.manager.listInputRequests("s")[0].status, "expired");
  const page = h.manager.listRecentSessionEvents("s", 2000);
  assert.ok(page.some(({ message }) => message.type === "session-output" && (message.payload.jsonPayload as any)?.item?.inputRequest?.status === "expired"));
  assert.equal(h.manager.listInputRequests("s").length, 1);
});
