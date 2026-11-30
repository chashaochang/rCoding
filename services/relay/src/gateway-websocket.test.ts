import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { WebSocket } from "ws";
import { loadRelayConfig } from "./config.js";
import { GatewayConnectionRegistry } from "./connection-registry.js";
import { GatewayWebSocketEndpoint } from "./gateway-websocket.js";
import type { RelayFrame } from "./protocol.js";

class FakeStore {
  authenticate(gatewayId: string, token: string) {
    return gatewayId === "gw-1234567890abcdef" && token === "valid-token-value";
  }
  recordConnected() {}
}

test("Relay 单个 Gateway 帧处理异常不会关闭控制连接", async () => {
  const config = relayTestConfig();
  const registry = new GatewayConnectionRegistry(new FakeStore() as never, 1);
  let handledFrames = 0;
  const endpoint = new GatewayWebSocketEndpoint(config, registry, {
    handleGatewayFrame: () => {
      handledFrames += 1;
      throw new Error("single_frame_failed");
    },
    handleGatewayDisconnected: () => {},
    get streamCount() { return 0; },
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    endpoint.handleUpgrade(request, socket, head);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const socket = await openRegisteredGateway(address.port);
  socket.send(JSON.stringify(pongFrame("2026-09-28T00:00:00.000Z")));
  await waitFor(() => handledFrames === 1);
  assert.equal(socket.readyState, WebSocket.OPEN);

  socket.send(JSON.stringify(pongFrame("2026-09-28T00:00:01.000Z")));
  await waitFor(() => handledFrames === 2);
  assert.equal(socket.readyState, WebSocket.OPEN);

  socket.close();
  endpoint.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

test("Relay 非法 Gateway 控制帧仍关闭控制连接", async () => {
  const config = relayTestConfig();
  const registry = new GatewayConnectionRegistry(new FakeStore() as never, 1);
  const endpoint = new GatewayWebSocketEndpoint(config, registry, {
    handleGatewayFrame: () => {},
    handleGatewayDisconnected: () => {},
    get streamCount() { return 0; },
  } as never);
  const server = http.createServer();
  server.on("upgrade", (request, socket, head) => {
    endpoint.handleUpgrade(request, socket, head);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const socket = await openSocket(`ws://127.0.0.1:${address.port}/relay/gateway`);
  const closed = waitForClose(socket);
  socket.send("not-json");
  assert.equal((await closed).code, 1008);

  endpoint.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function relayTestConfig() {
  return loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
}

function pongFrame(timestamp: string): RelayFrame {
  return {
    version: 1,
    type: "pong",
    payload: { timestamp },
  };
}

async function openRegisteredGateway(port: number): Promise<WebSocket> {
  const socket = await openSocket(`ws://127.0.0.1:${port}/relay/gateway`);
  socket.send(JSON.stringify({
    version: 1,
    type: "gateway-register",
    payload: {
      gatewayId: "gw-1234567890abcdef",
      token: "valid-token-value",
      gatewayVersion: "1.5.5",
    },
  }));
  const frame = await waitForMessage(socket);
  assert.equal(frame.type, "gateway-ready");
  return socket;
}

function openSocket(url: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.once("open", () => resolve(socket));
    socket.once("error", reject);
  });
}

function waitForMessage(socket: WebSocket): Promise<RelayFrame> {
  return new Promise((resolve, reject) => {
    socket.once("message", (data) => {
      try {
        resolve(JSON.parse(data.toString("utf8")) as RelayFrame);
      } catch (error) {
        reject(error);
      }
    });
    socket.once("error", reject);
  });
}

function waitForClose(socket: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    socket.once("close", (code, reason) => resolve({
      code,
      reason: reason.toString("utf8"),
    }));
  });
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("等待 Relay Gateway WebSocket 测试事件超时");
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
