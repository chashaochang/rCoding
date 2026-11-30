import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { DeepSeekHarnessRemoteRuntimeClient } from "./deepseek-harness-remote-runtime-client.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

test("DSH 0.2 真实 HTTP/WS 完成认证、目录、订阅后提交、正文与失败详情", { timeout: 5000 }, async (t) => {
  const calls: Array<{ method: string; payload: any }> = [];
  let logins = 0;
  let socket: WebSocket;
  let eventsId = "";
  let followId = "";
  let seq = 10;
  let answered!: () => void;
  const allResponses = new Promise<void>((resolve) => { answered = resolve; });
  const event = (type: string, data: unknown) => socket.send(JSON.stringify({ type: "item",
    streamId: followId, value: { type: "event", event: { seq: ++seq, type, data } } }));
  const remoteEvent = (value: unknown) => socket.send(JSON.stringify({ type: "item", streamId: eventsId, value }));
  const server = createServer(async (req, res) => {
    if (req.url === "/?token=launch-secret") {
      logins++; res.writeHead(303, { "set-cookie": "dsh-auth-test=cookie; Max-Age=3600", location: "./" }); res.end(); return;
    }
    if (req.headers.cookie !== "dsh-auth-test=cookie") { res.writeHead(401); res.end(); return; }
    let body = ""; for await (const chunk of req) body += chunk;
    const request = JSON.parse(body); calls.push(request);
    const args = request.payload.args;
    const method = request.method;
    let value: unknown;
    if (method === "session/modelCatalog") value = { groups: [{ id: "provider", models: [{ id: "model" }] }] };
    else if (method === "agentPresets/list") value = { presets: [{ id: "standard", isDefault: true }] };
    else if (method === "skills/list") {
      assert.equal(args.request.sessionId, "native"); value = { skills: [{ name: "test-skill" }] };
    } else if (method === "$events/result") {
      assert.equal(request.payload.clientId, "client"); value = {};
      if (calls.filter((call) => call.method === "$events/result").length === 4) answered();
    }
    else if (method === "session/create") {
      assert.equal(args.request.cwd, "/workspace"); value = { sessionId: "native", agentPreset: "standard" };
    } else if (method === "session/selectModel") value = { selected: args.request };
    else if (method === "commands/execute") {
      assert.deepEqual(args.submittedAttachments, []); assert.equal("images" in args, false);
      value = { result: { kind: "success" } };
    } else if (method === "session/prompt") {
      assert.ok(eventsId); assert.ok(followId); assert.ok(args.request.requestId);
      value = { accepted: true };
      setTimeout(() => {
        event("turn/start", { turn: 1 });
        for (const eventId of ["approve", "reject"]) remoteEvent({ type: "waterfall", eventId,
          agentId: "native", event: "approval/request", request: { toolName: "Bash", reason: "test approval" } });
        remoteEvent({ type: "waterfall", eventId: "other-session", agentId: "unrelated", event: "approval/request", request: {} });
        remoteEvent({ type: "waterfall", eventId: "question", agentId: "native", event: "user-questions/request", request: {} });
        socket.send(JSON.stringify({ type: "item", streamId: followId, value: {
          type: "assistant-stream", frame: { type: "start", attemptId: "attempt", turn: 1, step: 1, revision: 1 },
        } }));
        socket.send(JSON.stringify({ type: "item", streamId: followId, value: {
          type: "assistant-stream", frame: { type: "chunk", attemptId: "attempt", index: 0, revision: 2,
            chunk: { type: "text-delta", text: "连接成功" } },
        } }));
        event("assistant/message", { turn: 1, step: 1, message: { content: [{ type: "text", text: "连接成功" }] }, stream: [], usage: { inputTokens: 10, outputTokens: 3 } });
        event("turn/end", { reason: { kind: "error", error: { message: "上游测试错误" } } });
      }, 10);
    } else { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ type: "server-response", rpcId: request.rpcId, result: { ok: true, value } }));
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, sock, head) => {
    assert.equal(req.url, "/api/remote.mux");
    assert.equal(req.headers.cookie, "dsh-auth-test=cookie");
    wss.handleUpgrade(req, sock, head, (ws) => wss.emit("connection", ws));
  });
  wss.on("connection", (ws) => {
    socket = ws;
    ws.on("message", (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type !== "open") return;
      if (message.endpoint === "$events") {
        eventsId = message.streamId;
        ws.send(JSON.stringify({ type: "item", streamId: eventsId, value: { type: "ready", clientId: "client" } }));
      } else if (message.endpoint === "session/follow") {
        followId = message.streamId;
        assert.equal(message.payload.args.request.address.sessionId, "native");
        ws.send(JSON.stringify({ type: "item", streamId: followId, value: { type: "snapshot", cursor: 10,
          records: [{ type: "event", event: { seq: 10, type: "turn/end", data: { reason: { kind: "completed" } } } }], hasMore: false } }));
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    for (const ws of wss.clients) ws.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const config = { id: "modern", type: "deepseek-harness", displayName: "DSH", enabled: true,
    baseUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}`, authToken: "launch-secret",
    models: ["model"], defaultModel: "model", command: "dsh", order: 0, modelsSource: "manual", updatedAt: "now",
  } satisfies DeepSeekHarnessProviderConfig;
  const client = new DeepSeekHarnessRemoteRuntimeClient({} as any, { requestTimeoutMs: 1000, maxReconnectAttempts: 0 });
  assert.equal((await client.testConfig(config)).ok, true);
  assert.deepEqual(await client.refreshModels(config), ["model"]);
  assert.equal((await client.listAgentPresets(config)).presets[0]?.id, "standard");
  assert.deepEqual(await client.listSkills(config, "native"), { skills: [{ name: "test-skill" }] });
  const received: any[] = [];
  const approvals: Promise<boolean>[] = [];
  const finished = new Promise<any>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("turn timeout")), 2000);
    client.onEvent((event) => {
      received.push(event);
      if (event.type === "approval-requested") approvals.push(client.resolvePermission(event.backendRequestId,
        event.backendRequestId === "approve" ? "approved" : "rejected"));
      if (event.type === "finished") { clearTimeout(timeout); resolve(event); }
    });
  });
  await client.startTurn({ sessionId: "local", workspacePath: "/workspace", prompt: "ping", permissionMode: "full", providerConfig: config });
  assert.equal((await finished).errorMessage, "上游测试错误");
  assert.ok(received.some((event) => event.eventType === "item/agentMessage/delta" && event.chunk === "连接成功"));
  assert.ok(received.some((event) => event.eventType === "item/completed" && event.chunk === "连接成功"));
  assert.equal(logins, 1);
  assert.equal(calls.filter((call) => call.method === "session/prompt").length, 1);
  assert.deepEqual(await Promise.all(approvals), [true, true]);
  await allResponses;
  const responses = calls.filter((call) => call.method === "$events/result");
  assert.deepEqual(responses.map((call) => [call.payload.eventId, call.payload.outcome]), [
    ["approve", { kind: "result", value: "allowed-once" }], ["reject", { kind: "result", value: "rejected" }],
    ["other-session", { kind: "next" }], ["question", { kind: "next" }],
  ]);
});
