import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import WebSocket from "ws";
import { loadGatewayConfig } from "./config.js";
import type { ServerMessage } from "./protocol.js";
import { attachGatewayWebSocketServer } from "./websocket-server.js";
import { webSocketClientRegistry } from "./websocket-client-registry.js";

test("当前 App 与 Console 默认接收时间线且慢连接被释放", { timeout: 3000 }, async (t) => {
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let emit!: (message: ServerMessage) => void;
  const manager = { onSessionEvent: (listener: typeof emit) => { emit = listener; return () => {}; },
    subscribeExternalSessionSync: () => () => {} };
  const wss = attachGatewayWebSocketServer(server, config, manager as never);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const base = `ws://127.0.0.1:${address.port}/ws?sessionId=s&token=${encodeURIComponent(config.authToken)}`;
  const app = new WebSocket(`${base}&clientType=app`);
  const consoleSocket = new WebSocket(`${base}&clientType=console`);
  t.after(async () => {
    app.terminate(); consoleSocket.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const appMessages: ServerMessage[] = [], consoleMessages: ServerMessage[] = [];
  app.on("message", (data) => appMessages.push(JSON.parse(data.toString())));
  consoleSocket.on("message", (data) => consoleMessages.push(JSON.parse(data.toString())));
  await Promise.all([app, consoleSocket].map((socket) => new Promise<void>((resolve, reject) => {
    socket.once("open", resolve); socket.once("error", reject);
  })));
  emit({ type: "session-timeline", sessionId: "s", timestamp: "2026-09-07T00:00:00Z", payload: { sessionId: "s", sequence: 1, items: [] } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(appMessages.filter((m) => m.type === "session-timeline").length, 1);
  assert.equal(consoleMessages.filter((m) => m.type === "session-timeline").length, 1);
  const closed = new Promise<void>((resolve) => app.once("close", () => resolve()));
  for (const socket of wss.clients) Object.defineProperty(socket, "bufferedAmount", { value: 9 * 1024 * 1024 });
  emit({ type: "session-status", sessionId: "s", timestamp: "2026-09-07T00:00:01Z", payload: { sessionId: "s", status: "running" } });
  await closed;
});

test("同一 sessionId 的多个 WebSocket 连接复用外部会话同步", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  const subscribedSessionIds: string[] = [];
  let unsubscribeCalls = 0;
  const manager = {
    onSessionEvent: () => () => undefined,
    subscribeExternalSessionSync: (sessionId: string) => {
      subscribedSessionIds.push(sessionId);
      return () => {
        unsubscribeCalls += 1;
      };
    },
  };
  const websocketServer = attachGatewayWebSocketServer(
    server,
    config,
    manager as never,
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/ws?sessionId=session-a&token=${config.authToken}&clientType=app&clientInstanceId=phone-a`,
  );
  const secondSocket = new WebSocket(
    `ws://127.0.0.1:${address.port}/ws?sessionId=session-a&token=${config.authToken}&clientType=console&clientInstanceId=console-a`,
  );

  await Promise.all([
    new Promise<void>((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    }),
    new Promise<void>((resolve, reject) => {
      secondSocket.once("open", resolve);
      secondSocket.once("error", reject);
    }),
  ]);
  assert.deepEqual(subscribedSessionIds, ["session-a"]);
  assert.equal(webSocketClientRegistry.snapshot().totalClients, 2);
  assert.equal(webSocketClientRegistry.snapshot().byType.app, 1);
  assert.equal(webSocketClientRegistry.snapshot().byType.console, 1);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  assert.equal(unsubscribeCalls, 0);

  secondSocket.close();
  await new Promise<void>((resolve) => secondSocket.once("close", resolve));
  assert.equal(unsubscribeCalls, 1);
  assert.equal(webSocketClientRegistry.snapshot().totalClients, 0);

  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("默认 WebSocket 保留命令输出进度并限制载荷大小", async (t) => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
    subscribeExternalSessionSync: () => () => undefined,
  };
  const websocketServer = attachGatewayWebSocketServer(
    server,
    config,
    manager as never,
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/ws?sessionId=session-a&token=${config.authToken}`,
  );
  t.after(async () => {
    socket.terminate();
    await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    webSocketClientRegistry.clearForTests();
  });
  const received: ServerMessage[] = [];
  socket.on("message", (data) => {
    received.push(JSON.parse(data.toString("utf-8")) as ServerMessage);
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  listener?.({
    type: "session-output",
    sessionId: "session-a",
    timestamp: "2026-06-18T10:00:00.000Z",
    payload: {
      sessionId: "session-a",
      stream: "stdout",
      chunk: "大输出".repeat(10_000),
      format: "jsonl",
      eventType: "item/commandExecution/outputDelta",
      jsonPayload: {
        threadId: "thread-a",
        turnId: "turn-a",
        itemId: "command-a",
        delta: "大输出".repeat(10_000),
      },
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(
    received.map((message) => message.type),
    ["gateway-ready", "session-output"],
  );
  const output = received.find((message) => message.type === "session-output");
  assert.equal(output?.type, "session-output");
  if (output?.type === "session-output") {
    assert.ok((output.payload.chunk?.length ?? 0) < "大输出".repeat(10_000).length);
    assert.ok(typeof output.payload.jsonPayload?.delta === "string");
  }

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("WebSocket 对同一连接去重重复会话事件", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
    subscribeExternalSessionSync: () => () => undefined,
  };
  const websocketServer = attachGatewayWebSocketServer(
    server,
    config,
    manager as never,
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/ws?sessionId=session-a&token=${config.authToken}`,
  );
  const received: ServerMessage[] = [];
  socket.on("message", (data) => {
    received.push(JSON.parse(data.toString("utf-8")) as ServerMessage);
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  await new Promise((resolve) => setTimeout(resolve, 20));

  const event: ServerMessage = {
    type: "session-status",
    sessionId: "session-a",
    timestamp: "2026-07-08T10:00:00.000Z",
    payload: {
      sessionId: "session-a",
      status: "running",
    },
  };
  listener?.(event);
  listener?.({ ...event, payload: { ...event.payload } });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(
    received.map((message) => message.type),
    ["gateway-ready", "session-status"],
  );

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});
