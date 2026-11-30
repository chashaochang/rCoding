import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DeepSeekHarnessRemoteRuntimeClient, type DeepSeekHarnessRemoteRuntimeClientOptions } from "./deepseek-harness-remote-runtime-client.js";
import type { HarnessSocket } from "./deepseek-harness-v2-stream.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

const config: DeepSeekHarnessProviderConfig = { id: "modern", type: "deepseek-harness", displayName: "DSH", enabled: true,
  baseUrl: "http://localhost:3080", authToken: "test-token", models: [], defaultModel: "", command: "dsh", order: 0,
  modelsSource: "manual", updatedAt: "now" };

function fakeRuntime(unauthorizedFirst = false) {
  const sockets: Array<EventEmitter & HarnessSocket> = [];
  const calls: any[] = [];
  let logins = 0;
  let prompts = 0;
  let promptsReady!: () => void;
  const submitted = new Promise<void>((resolve) => { promptsReady = resolve; });
  const fetcher: typeof fetch = async (url, options) => {
    if (String(url).includes("?token=")) {
      logins++;
      return new Response(null, { status: 303, headers: { "set-cookie": `dsh-auth-test=cookie${logins}; Max-Age=3600` } });
    }
    const body = JSON.parse(String(options?.body)); calls.push(body);
    let value = {};
    if (body.method === "session/create") value = { sessionId: body.payload.args.request.sessionId };
    if (body.method === "session/prompt" && ++prompts >= 2) promptsReady();
    return Response.json({ rpcId: body.rpcId, result: { ok: true, value } });
  };
  const factory: NonNullable<DeepSeekHarnessRemoteRuntimeClientOptions["webSocketFactory"]> = (url, options) => {
    assert.equal(url, "ws://localhost:3080/api/remote.mux");
    assert.equal((options?.headers as any).Cookie, `dsh-auth-test=cookie${logins}`);
    const socket = new EventEmitter() as EventEmitter & HarnessSocket;
    const generation = sockets.length;
    socket.readyState = 0;
    socket.close = () => { if (socket.readyState !== 3) { socket.readyState = 3; socket.emit("close"); } };
    const item = (streamId: string, value: unknown) => socket.emit("message", JSON.stringify({ type: "item", streamId, value }));
    socket.send = (raw, callback) => {
      const frame = JSON.parse(raw);
      if (frame.endpoint === "$events") queueMicrotask(() => item(frame.streamId, { type: "ready", clientId: `client${generation}` }));
      if (frame.endpoint === "session/follow") queueMicrotask(() => {
        const resume = frame.payload.args.request.maxMessages === 1000;
        item(frame.streamId, { type: "snapshot", cursor: resume ? 12 : 10, hasMore: false,
          records: resume ? [
            { type: "event", event: { seq: 11, type: "assistant/message", data: {
              turn: 1, step: 1, message: { content: [{ type: "text", text: "恢复的完成消息" }] }, stream: [],
            } } },
            { type: "event", event: { seq: 12, type: "turn/end", data: { reason: { kind: "completed" } } } },
          ] : [],
        });
      });
      callback?.();
    };
    sockets.push(socket);
    queueMicrotask(() => {
      if (generation === 0 && unauthorizedFirst) socket.emit("unexpected-response", {}, { statusCode: 401 });
      else { socket.readyState = 1; socket.emit("open"); }
    });
    return socket;
  };
  const client = new DeepSeekHarnessRemoteRuntimeClient({} as any, { fetch: fetcher, webSocketFactory: factory, requestTimeoutMs: 500 });
  return { client, sockets, calls, submitted, logins: () => logins };
}

test("DSH 并发启动复用认证和连接，断线恢复终态不重发 prompt，续聊可中断", { timeout: 5000 }, async (t) => {
  const runtime = fakeRuntime();
  const received: any[] = [];
  let complete!: () => void;
  const finished = new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("重连未完成")), 3000);
    t.after(() => clearTimeout(timeout));
    complete = () => { clearTimeout(timeout); resolve(); };
  });
  runtime.client.onEvent((event) => {
    received.push(event);
    if (received.filter((e) => e.type === "finished").length === 2) complete();
  });
  t.after(() => runtime.sockets.forEach((s) => s.close()));
  await Promise.all(["one", "two"].map((id) => runtime.client.startTurn({
    sessionId: id, providerSessionId: `native-${id}`, workspacePath: "/workspace", prompt: "ping", providerConfig: config,
  })));
  await runtime.submitted;
  assert.equal(runtime.sockets.length, 1);
  assert.equal(runtime.logins(), 1);
  runtime.sockets[0]!.close();
  await finished;
  assert.equal(runtime.sockets.length, 2);
  assert.equal(runtime.logins(), 1);
  assert.equal(runtime.calls.filter((c) => c.method === "session/prompt").length, 2);
  assert.equal(received.filter((e) => e.eventType === "item/completed").length, 2);
  assert.deepEqual(received.filter((e) => e.type === "finished").map((e) => e.exitStatus), ["completed", "completed"]);
  await runtime.client.startTurn({ sessionId: "one", providerSessionId: "native-one", workspacePath: "/workspace", prompt: "again", providerConfig: config });
  await runtime.client.interruptSession("one");
  assert.equal(runtime.calls.filter((c) => c.method === "session/cancel").length, 1);
  assert.equal(received.at(-1).exitStatus, "cancelled");
});

test("DSH WebSocket 401 只换票一次并复用新的认证身份", { timeout: 5000 }, async (t) => {
  const runtime = fakeRuntime(true);
  t.after(() => runtime.sockets.forEach((s) => s.close()));
  await Promise.all(["one", "two"].map((id) => runtime.client.startTurn({
    sessionId: id, providerSessionId: `native-${id}`, workspacePath: "/workspace", prompt: "ping", providerConfig: config,
  })));
  await runtime.submitted;
  assert.equal(runtime.logins(), 2);
  assert.equal(runtime.sockets.length, 2);
  await runtime.client.interruptSession("one");
  await runtime.client.interruptSession("two");
});
