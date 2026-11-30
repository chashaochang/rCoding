import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import WebSocket from "ws";
import { loadGatewayConfig } from "./config.js";
import { attachConsoleWebSocketServer, type ConsoleSocketMessage } from "./console-websocket-server.js";
import type { ServerMessage } from "./protocol.js";
import { webSocketClientRegistry } from "./websocket-client-registry.js";

function waitForMessages(
  socket: WebSocket,
  count: number,
): Promise<ConsoleSocketMessage[]> {
  const messages: ConsoleSocketMessage[] = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`只收到 ${messages.length} 条消息`));
    }, 1_000);
    socket.on("message", (data) => {
      messages.push(JSON.parse(data.toString("utf-8")) as ConsoleSocketMessage);
      if (messages.length >= count) {
        clearTimeout(timer);
        resolve(messages);
      }
    });
  });
}

function waitForMessageType(
  socket: WebSocket,
  type: ConsoleSocketMessage["type"],
): Promise<ConsoleSocketMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`未收到 ${type}`)), 1_000);
    const listener = (data: WebSocket.RawData) => {
      const message = JSON.parse(data.toString()) as ConsoleSocketMessage;
      if (message.type !== type) {
        return;
      }
      clearTimeout(timer);
      socket.off("message", listener);
      resolve(message);
    };
    socket.on("message", listener);
  });
}

test("Console WebSocket 连接后发送 ready 和初始快照", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  const manager = {
    onSessionEvent: () => () => undefined,
  };
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    manager,
    async () => ({
      generatedAt: "2026-07-08T00:00:00.000Z",
      summary: { ok: true },
      serverHealth: { status: "ok" },
      activityFeed: { items: [] },
      sessions: [{ id: "session-a" }],
    }),
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`,
  );
  const messages = await waitForMessages(socket, 2);

  assert.deepEqual(messages.map((message) => message.type), [
    "console-ready",
    "console-snapshot",
  ]);
  assert.deepEqual(messages[1]?.payload.summary, { ok: true });
  assert.deepEqual(messages[1]?.payload.sessions, [{ id: "session-a" }]);
  assert.equal("activityFeed" in (messages[1]?.payload ?? {}), false);
  assert.equal(typeof messages[0]?.payload.connectionId, "string");
  assert.equal(webSocketClientRegistry.snapshot().byType.console, 1);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("分页 Console 初始快照省略全量会话", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let includeSessions: boolean | undefined;
  let compact: boolean | undefined;
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    { onSessionEvent: () => () => undefined },
    async (request) => {
      includeSessions = request.includeSessions;
      compact = request.compact;
      return {
        generatedAt: "2026-08-26T00:00:00.000Z",
        summary: { ok: true },
        serverHealth: { status: "ok" },
        ...(request.includeSessions
          ? { sessions: [{ id: "session-a" }] }
          : {}),
      };
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&sessionListMode=paginated&view=console`,
  );
  const messages = await waitForMessages(socket, 2);

  assert.equal(includeSessions, false);
  assert.equal(compact, true);
  assert.equal(messages[1]?.type, "console-snapshot");
  assert.equal("sessions" in (messages[1]?.payload ?? {}), false);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 合并连续会话事件后只推送轻量增量", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  let snapshotBuilds = 0;
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
  };
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    manager,
    async () => {
      snapshotBuilds += 1;
      return {
        generatedAt: "2026-07-08T00:00:00.000Z",
        summary: { builds: snapshotBuilds },
        serverHealth: { status: "ok" },
        activityFeed: { items: [] },
        sessions: [],
      };
    },
    {
      debounceMs: 120,
      getSessionsByIds: (sessionIds) => sessionIds.map((id) => ({
        id,
        status: "running",
        prompt: "不得重复进入全量快照",
      })),
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");

  const socket = new WebSocket(
    `ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`,
  );
  const messages = waitForMessages(socket, 3);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  const event: ServerMessage = {
    type: "session-status",
    sessionId: "session-a",
    timestamp: "2026-07-08T00:00:01.000Z",
    payload: {
      sessionId: "session-a",
      status: "running",
    },
  };
  listener?.(event);
  listener?.({
    ...event,
    timestamp: "2026-07-08T00:00:02.000Z",
  });

  const received = await messages;
  assert.deepEqual(received.map((message) => message.type), [
    "console-ready",
    "console-snapshot",
    "console-sessions-update",
  ]);
  assert.equal(snapshotBuilds, 1);
  const update = received[2];
  assert.equal(update?.type, "console-sessions-update");
  if (update?.type === "console-sessions-update") {
    assert.equal(update.payload.revision, 1);
    assert.equal(update.payload.requiresReconcile, false);
    assert.deepEqual(update.payload.sessions, [{
      id: "session-a",
      status: "running",
      prompt: "不得重复进入全量快照",
    }]);
    assert.equal(update.payload.events.length, 1);
    assert.equal(update.payload.events[0]?.type, "session-status");
    assert.equal("payload" in (update.payload.events[0] ?? {}), false);
  }

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 增量不会携带命令输出正文", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let listener: ((message: ServerMessage) => void) | undefined;
  const manager = {
    onSessionEvent: (nextListener: (message: ServerMessage) => void) => {
      listener = nextListener;
      return () => undefined;
    },
  };
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    manager,
    async () => ({
      generatedAt: "2026-07-14T00:00:00.000Z",
      summary: {},
      serverHealth: {},
      activityFeed: { items: [{ detail: "旧活动数据" }] },
      sessions: [],
    }),
    {
      debounceMs: 100,
      getSessionsByIds: (sessionIds) => sessionIds.map((id) => ({ id, status: "running" })),
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const socket = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}`);
  const messages = waitForMessages(socket, 3);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });

  listener?.({
    type: "session-output",
    sessionId: "session-a",
    timestamp: "2026-07-14T00:00:01.000Z",
    payload: {
      sessionId: "session-a",
      stream: "stdout",
      chunk: "SENSITIVE_OUTPUT_".repeat(2_000),
    },
  });

  const received = await messages;
  const serialized = JSON.stringify(received[2]);
  assert.equal(received[2]?.type, "console-sessions-update");
  assert.doesNotMatch(serialized, /SENSITIVE_OUTPUT/);
  assert.ok(Buffer.byteLength(serialized) < 2_000);

  socket.close();
  await new Promise<void>((resolve) => socket.once("close", resolve));
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});

test("Console WebSocket 客户端变化只推送轻量客户端统计", async () => {
  webSocketClientRegistry.clearForTests();
  const config = loadGatewayConfig({});
  const server = http.createServer();
  let snapshotBuilds = 0;
  const websocketServer = attachConsoleWebSocketServer(
    server,
    config,
    { onSessionEvent: () => () => undefined },
    async () => {
      snapshotBuilds += 1;
      return {
        generatedAt: "2026-07-14T00:00:00.000Z",
        summary: {},
        serverHealth: {},
        sessions: [],
      };
    },
  );

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const socketA = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&clientType=console&clientInstanceId=a`);
  await waitForMessages(socketA, 2);

  const clientUpdate = waitForMessageType(socketA, "console-clients-update");
  const socketB = new WebSocket(`ws://127.0.0.1:${address.port}/console-ws?token=${config.authToken}&clientType=console&clientInstanceId=b`);
  await waitForMessages(socketB, 2);
  const message = await clientUpdate;

  assert.equal(message.type, "console-clients-update");
  if (message.type === "console-clients-update") {
    assert.equal(message.payload.totalConnections, 2);
    assert.equal(message.payload.consoleConnections, 2);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(message)) < 1_000);
  assert.equal(snapshotBuilds, 2);

  socketB.close();
  socketA.close();
  await Promise.all([
    new Promise<void>((resolve) => socketA.once("close", resolve)),
    new Promise<void>((resolve) => socketB.once("close", resolve)),
  ]);
  await new Promise<void>((resolve) => websocketServer.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
  webSocketClientRegistry.clearForTests();
});
