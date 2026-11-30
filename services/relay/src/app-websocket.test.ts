import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { WebSocket } from "ws";
import { AppWebSocketEndpoint } from "./app-websocket.js";
import { loadRelayConfig } from "./config.js";
import type { RelayStreamCallbacks } from "./relay-router.js";

test("Relay WebSocket 路径剥离 Gateway ID 后打开 App 与 Console 流", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
    RELAY_REQUIRE_E2EE: "false",
  });
  const opened: Array<Record<string, unknown>> = [];
  const sent: Array<Record<string, unknown>> = [];
  const closed: Array<Record<string, unknown>> = [];
  const endpoint = new AppWebSocketEndpoint(config, {
    openStream: (gatewayId: string, path: string, headers: unknown) => {
      opened.push({ gatewayId, path, headers });
      return `stream-${opened.length}`;
    },
    sendStreamData: (streamId: string, data: Buffer, binary: boolean) => {
      sent.push({ streamId, data: data.toString("utf8"), binary });
    },
    closeStream: (streamId: string, code: number, reason: string) => {
      closed.push({ streamId, code, reason });
    },
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!endpoint.handleUpgrade(request, socket, head)) {
      socket.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const appSocket = await openSocket(
    `ws://127.0.0.1:${address.port}/gw-1234567890abcdef/ws?token=app`,
  );
  appSocket.send("hello");
  await waitFor(() => sent.length === 1);
  appSocket.close(1000, "done");
  await waitFor(() => closed.length === 1);

  const consoleSocket = await openSocket(
    `ws://127.0.0.1:${address.port}/gw-1234567890abcdef/console-ws?token=console`,
  );
  consoleSocket.close(1000, "done");
  await waitFor(() => closed.length === 2);

  assert.equal(opened[0]?.gatewayId, "gw-1234567890abcdef");
  assert.equal(opened[0]?.path, "/ws?token=app");
  assert.equal(opened[1]?.path, "/console-ws?token=console");
  assert.deepEqual(sent[0], {
    streamId: "stream-1",
    data: "hello",
    binary: false,
  });

  endpoint.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("Relay WebSocket 拒绝控制面和非 WebSocket Gateway 路径", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const endpoint = new AppWebSocketEndpoint(config, {
    openStream: () => "unexpected",
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!endpoint.handleUpgrade(request, socket, head)) {
      socket.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  await assert.rejects(
    openSocket(`ws://127.0.0.1:${address.port}/relay/gateway`),
  );
  await assert.rejects(
    openSocket(`ws://127.0.0.1:${address.port}/gw-1234567890abcdef/api/health`),
  );

  endpoint.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("Relay 将 Gateway 的不可发送关闭码安全降级后关闭 App", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
    RELAY_REQUIRE_E2EE: "false",
  });
  let callbacks: RelayStreamCallbacks | undefined;
  const endpoint = new AppWebSocketEndpoint(config, {
    openStream: (
      _gatewayId: string,
      _path: string,
      _headers: unknown,
      streamCallbacks: RelayStreamCallbacks,
    ) => {
      callbacks = streamCallbacks;
      return "stream-close-12345678";
    },
    closeStream: () => {},
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!endpoint.handleUpgrade(request, socket, head)) {
      socket.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const appSocket = await openSocket(
    `ws://127.0.0.1:${address.port}/gw-1234567890abcdef/ws`,
  );
  assert.ok(callbacks);
  const closePromise = waitForClose(appSocket);
  let closeError: unknown;
  try {
    callbacks.onClose(1006, `gateway_${"异常".repeat(80)}`);
  } catch (error) {
    closeError = error;
    appSocket.terminate();
  }
  const closed = await closePromise;

  endpoint.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  assert.equal(closeError, undefined);
  assert.equal(closed.code, 1011);
  assert.ok(Buffer.byteLength(closed.reason, "utf8") <= 123);
});

test("Relay 默认严格模式仅允许 /e2ee/ws 并以 4426 关闭明文 WebSocket", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const opened: Array<{ gatewayId: string; path: string }> = [];
  const endpoint = new AppWebSocketEndpoint(config, {
    openStream: (gatewayId: string, path: string) => {
      opened.push({ gatewayId, path });
      return `stream-${opened.length}`;
    },
    sendStreamData: () => {},
    closeStream: () => {},
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    if (!endpoint.handleUpgrade(request, socket, head)) {
      socket.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  try {
    const plainWs = await openSocket(
      `ws://127.0.0.1:${address.port}/gw-1234567890abcdef/ws?token=plain`,
    );
    const plainClosed = await waitForClose(plainWs);
    assert.equal(plainClosed.code, 4426);
    assert.equal(plainClosed.reason, "relay_e2ee_required");
    assert.equal(opened.length, 0);

    const e2eeWs = await openSocket(
      `ws://127.0.0.1:${address.port}/gw-1234567890abcdef/e2ee/ws?sessionId=0123456789abcdef0123456789abcdef&streamNonce=AAAAAAAAAAAAAAAAAAAAAA`,
    );
    await waitFor(() => opened.length === 1);
    assert.equal(opened[0]?.gatewayId, "gw-1234567890abcdef");
    assert.match(opened[0]?.path ?? "", /^\/e2ee\/ws\?/);
    e2eeWs.close(1000, "done");
  } finally {
    endpoint.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

function waitForClose(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    socket.once("close", (code, reason) => resolve({ code, reason: reason.toString() }));
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("等待 WebSocket 测试事件超时");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
