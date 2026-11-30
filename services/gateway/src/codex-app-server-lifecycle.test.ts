import assert from "node:assert/strict";
import { getEventListeners, once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import { CodexAppServerClient } from "./codex-app-server-client.js";
import { loadGatewayConfig } from "./config.js";

type Rpc = { id: string; method: string; params: Record<string, unknown> };
type RequestOptions = { timeoutMs?: number; signal?: AbortSignal };

test("初始化完成后发连接就绪通知，并发复用不重复、重新连接会再次通知", async () => {
  await withFakeServer((socket, rpc) => socket.send(JSON.stringify({ id: rpc.id, result: {} })), async (client, sockets) => {
    let ready = 0;
    const unsubscribe = client.onConnectionReady(() => { ready++; });
    await Promise.all([client.request("thread/read", {}), client.request("thread/read", {})]);
    assert.equal(ready, 1);
    const connection = (client as unknown as { socket: WebSocket }).socket;
    const closed = once(connection, "close");
    sockets[0]!.terminate(); await closed;
    await client.request("thread/read", {});
    assert.equal(ready, 2);
    unsubscribe();
  });
});

async function withFakeServer(
  receive: (socket: WebSocket, rpc: Rpc) => void,
  run: (client: CodexAppServerClient, sockets: WebSocket[]) => Promise<void>,
  initialize?: (socket: WebSocket, rpc: Rpc) => void,
) {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const sockets: WebSocket[] = [];
  server.on("connection", (socket) => {
    sockets.push(socket);
    socket.on("message", (raw) => {
      const rpc = JSON.parse(raw.toString()) as Rpc;
      if (rpc.method === "initialize") {
        if (initialize) initialize(socket, rpc);
        else socket.send(JSON.stringify({ id: rpc.id, result: {} }));
      } else {
        receive(socket, rpc);
      }
    });
  });
  const client = new CodexAppServerClient(loadGatewayConfig({
    CODEX_APP_SERVER_PORT: String(address.port),
  }));
  const internals = client as unknown as {
    ensureServerProcess: () => Promise<void>;
    pendingRequests: Map<string, { reject: (error: Error) => void }>;
    socket?: WebSocket;
  };
  internals.ensureServerProcess = async () => {};
  try {
    await run(client, sockets);
  } finally {
    for (const pending of internals.pendingRequests.values()) {
      pending.reject(new Error("fake_server_cleanup"));
    }
    internals.pendingRequests.clear();
    internals.socket?.terminate();
    for (const socket of sockets) socket.terminate();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function requestWithOptions(
  client: CodexAppServerClient,
  options: RequestOptions,
) {
  return (client.request as (
    method: string,
    params: Record<string, unknown>,
    options: RequestOptions,
  ) => Promise<unknown>)("thread/resume", { threadId: "fake-thread" }, options);
}

async function settledError(promise: Promise<unknown>) {
  return Promise.race([
    promise.then(() => "resolved", (error: Error) => error),
    delay(200).then(() => "still-pending"),
  ]);
}

test("轻量恢复与分叉不请求全量轮次历史", async () => {
  const client = new CodexAppServerClient(loadGatewayConfig({}));
  const calls: Rpc[] = [];
  client.request = async <T>(method: string, params: Record<string, unknown>) => {
    calls.push({ id: "fake", method, params });
    return { thread: { id: "fake-thread" } } as T;
  };
  await client.resumeThread("fake-thread", { model: "fake-model" });
  await client.forkThread("fake-thread", { model: "fake-model" });
  assert.deepEqual(calls.map((call) => call.params.excludeTurns), [true, true]);
  assert.deepEqual(calls.map((call) => call.params.model), ["fake-model", "fake-model"]);
});

test("RPC 不回包时超时并删除等待请求", async () => {
  await withFakeServer(() => {}, async (client) => {
    const result = await settledError(requestWithOptions(client, { timeoutMs: 30 }));
    assert.ok(result instanceof Error);
    assert.equal((result as Error & { kind?: string }).kind, "timeout");
    assert.equal((client as any).pendingRequests.size, 0);
  });
});

test("RPC 回包前连接关闭会结束等待而非永久悬挂", async () => {
  await withFakeServer((socket) => socket.close(1011, "fake-close"), async (client) => {
    const result = await settledError(requestWithOptions(client, { timeoutMs: 1000 }));
    assert.ok(result instanceof Error);
    assert.equal((result as Error & { kind?: string }).kind, "disconnected");
    assert.equal((client as any).pendingRequests.size, 0);
  });
});

test("RPC 取消后不消费迟到回包且连接仍可复用", async () => {
  let first: Rpc | undefined;
  await withFakeServer((socket, rpc) => {
    if (!first) first = rpc;
    else socket.send(JSON.stringify({ id: rpc.id, result: { ok: true } }));
  }, async (client, sockets) => {
    const controller = new AbortController();
    const pending = settledError(requestWithOptions(client, {
      signal: controller.signal,
      timeoutMs: 1000,
    }));
    while (!first) await delay(1);
    controller.abort();
    const result = await pending;
    assert.ok(result instanceof Error);
    assert.equal((result as Error & { kind?: string }).kind, "cancelled");
    sockets[0]!.send(JSON.stringify({ id: first.id, result: { late: true } }));
    assert.deepEqual(await client.request("fake/ping", {}), { ok: true });
    assert.equal((client as any).pendingRequests.size, 0);
  });
});

test("并发业务请求只建立并初始化一条连接", async () => {
  await withFakeServer((socket, rpc) => {
    socket.send(JSON.stringify({ id: rpc.id, result: {} }));
  }, async (client, sockets) => {
    await Promise.all(Array.from({ length: 8 }, () => client.request("fake/ping", {})));
    assert.equal(sockets.length, 1);
  });
});

test("旧连接关闭不会清除新连接或结束其请求", async () => {
  await withFakeServer((socket, rpc) => {
    socket.send(JSON.stringify({ id: rpc.id, result: { ok: true } }));
  }, async (client, sockets) => {
    await client.start();
    const first = (client as any).socket as WebSocket;
    await (client as any).connectSocket();
    const second = (client as any).socket as WebSocket;
    assert.notEqual(first, second);
    const closed = once(first, "close");
    sockets[0]!.close();
    await closed;
    assert.equal((client as any).socket, second);
    first.terminate();
  });
});

test("请求预先取消不会启动后端或建立连接", async () => {
  await withFakeServer(() => {}, async (client, sockets) => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(requestWithOptions(client, { signal: controller.signal }),
      { kind: "cancelled" });
    assert.equal(sockets.length, 0);
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
  });
});

test("等待初始化也受业务请求总超时限制且不会迟到发送", async () => {
  await withFakeServer(() => assert.fail("不得发送业务请求"), async (client) => {
    let resolve!: () => void;
    client.start = () => new Promise<void>((done) => { resolve = done; });
    const result = await settledError(requestWithOptions(client, { timeoutMs: 20 }));
    resolve();
    assert.ok(result instanceof Error);
    assert.equal((result as any).kind, "timeout");
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
  });
});

test("初始化失败会关闭未初始化连接并允许下次重新连接", async () => {
  let attempts = 0;
  await withFakeServer((socket, rpc) => {
    socket.send(JSON.stringify({ id: rpc.id, result: { ok: true } }));
  }, async (client, sockets) => {
    await assert.rejects(client.start(), /fake-initialize-failure/);
    await delay(10);
    assert.equal((client as any).socket, undefined);
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
    assert.equal(sockets[0]!.readyState, WebSocket.CLOSED);
    assert.deepEqual(await client.request("fake/ping", {}), { ok: true });
    assert.equal(sockets.length, 2);
  }, (socket, rpc) => {
    attempts++;
    socket.send(JSON.stringify(attempts === 1
      ? { id: rpc.id, error: { message: "fake-initialize-failure" } }
      : { id: rpc.id, result: {} }));
  });
});

test("同步序列化或发送失败立即清理请求和取消监听", async () => {
  await withFakeServer(() => {}, async (client) => {
    await client.start();
    const controller = new AbortController();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    await assert.rejects(client.request("fake/cyclic", cyclic, {
      signal: controller.signal,
    }));
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
    (client as any).socket.send = () => { throw new Error("fake-send-failure"); };
    await assert.rejects(client.request("fake/send", {}, {
      signal: controller.signal,
    }), { kind: "disconnected" });
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});

test("成功和后端失败都移除取消监听及等待请求", async () => {
  await withFakeServer((socket, rpc) => {
    socket.send(JSON.stringify(rpc.method === "fake/error"
      ? { id: rpc.id, error: { message: "fake-error", code: -32000 } }
      : { id: rpc.id, result: { ok: true } }));
  }, async (client) => {
    const controller = new AbortController();
    await client.request("fake/ok", {}, { signal: controller.signal });
    await assert.rejects(client.request("fake/error", {}, {
      signal: controller.signal,
    }), /fake-error/);
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});

test("在途请求最多512项且诊断只返回20项不泄露参数", async () => {
  await withFakeServer(() => {}, async (client) => {
    await client.start();
    const controllers = Array.from({ length: 512 }, () => new AbortController());
    const requests = controllers.map((controller) => client.request("fake/wait", {
      prompt: "private-prompt", token: "private-token",
    }, { signal: controller.signal }).catch((error: Error) => error));
    await delay(10);
    await assert.rejects(client.request("fake/overflow", {}), { kind: "overloaded" });
    const diagnostics = client.getRequestDiagnostics();
    assert.equal(diagnostics.pendingCount, 512);
    assert.equal(diagnostics.requests.length, 20);
    assert.equal(JSON.stringify(diagnostics).includes("private"), false);
    controllers.forEach((controller) => controller.abort());
    await Promise.all(requests);
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
    assert.ok(controllers.every((controller) =>
      getEventListeners(controller.signal, "abort").length === 0));
  });
});

test("无效RPC数据只结束所属连接请求而不崩溃", async () => {
  await withFakeServer((socket) => socket.send("not-json"), async (client) => {
    await assert.rejects(client.request("fake/ping", {}), { kind: "disconnected" });
    assert.equal(client.getRequestDiagnostics().pendingCount, 0);
  });
});

test("已发送RPC超时明确标记执行结果未知", async () => {
  await withFakeServer(() => {}, async (client) => {
    // 先完成握手，避免并行测试负载把 20ms 超时耗在连接阶段，误测成未发送。
    await client.start();
    const error = await settledError(client.request("turn/start", {}, { timeoutMs: 20 }));
    assert.ok(error instanceof Error);
    assert.equal((error as any).requestSent, true);
  });
});

test("活动轮次查询只获取最近一项元数据", async () => {
  const client = new CodexAppServerClient(loadGatewayConfig({}));
  let params: Record<string, unknown> | undefined;
  client.request = async <T>(method: string, input: Record<string, unknown>) => {
    assert.equal(method, "thread/turns/list");
    params = input;
    return { data: [{ id: "active-turn", status: "inProgress" }] } as T;
  };
  assert.equal(await client.readActiveTurnId("fake-thread"), "active-turn");
  assert.deepEqual(params, {
    threadId: "fake-thread", limit: 1, sortDirection: "desc", itemsView: "notLoaded",
  });
});

test("活动轮次元数据读取保留秒和毫秒开始时间且不获取正文", async () => {
  const client = new CodexAppServerClient(loadGatewayConfig({}));
  const signal = new AbortController().signal;
  let startedAt: unknown = 1790906720;
  (client as any).request = async (method: string, params: Record<string, unknown>, options: unknown) => {
    assert.equal(method, "thread/turns/list");
    assert.deepEqual(params, {
      threadId: "fake-thread", limit: 1, sortDirection: "desc", itemsView: "notLoaded",
    });
    assert.deepEqual(options, { signal });
    return { data: [{ id: "active-turn", status: "inProgress", startedAt }] };
  };
  for (const timestamp of [1790906720, 1790906720000, "2026-10-02T02:05:20.000Z"]) {
    startedAt = timestamp;
    assert.deepEqual(await client.readActiveTurn("fake-thread", { signal }), {
      id: "active-turn", startedAt: "2026-10-02T02:05:20.000Z",
    });
  }
  startedAt = "invalid-time";
  assert.deepEqual(await client.readActiveTurn("fake-thread", { signal }), {
    id: "active-turn", startedAt: undefined,
  });
});
