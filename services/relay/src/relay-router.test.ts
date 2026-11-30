import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { WebSocket } from "ws";
import { loadRelayConfig } from "./config.js";
import { GatewayConnectionRegistry } from "./connection-registry.js";
import type { RelayFrame } from "./protocol.js";
import { RelayRouteError, RelayRouter } from "./relay-router.js";

class FakeSocket extends EventEmitter {
  bufferedAmount = 0;
  sent: RelayFrame[] = [];
  terminated = false;
  send(raw: string) {
    this.sent.push(JSON.parse(raw) as RelayFrame);
  }
  close() {}
  terminate() {
    this.terminated = true;
  }
}

class FakeStore {
  public disabled = false;
  public deltas: unknown[] = [];
  get(id: string) {
    return id === "gw-1234567890abcdef"
      ? { id, disabled: this.disabled }
      : undefined;
  }
  authenticate() { return true; }
  recordConnected() {}
  recordTraffic(_id: string, delta: unknown) { this.deltas.push(delta); }
}

class FakeAnalytics {
  events: Array<{ type: string; args: unknown[] }> = [];
  recordTraffic(...args: unknown[]) {
    this.events.push({ type: "traffic", args });
  }
  recordAppWebSocketOpened(...args: unknown[]) {
    this.events.push({ type: "websocket", args });
  }
}

test("Relay 路由匹配 HTTP 响应并释放并发额度", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  const record = registry.register(
    "gw-1234567890abcdef",
    "1.4.43",
    socket as unknown as WebSocket,
  );
  const analytics = new FakeAnalytics();
  const router = new RelayRouter(config, registry, store as never, analytics as never);
  const responsePromise = router.forwardHttp("gw-1234567890abcdef", {
    method: "GET",
    path: "/healthz",
    headers: {},
    body: Buffer.alloc(0),
  });
  const request = socket.sent[0];
  assert.equal(request?.type, "http-request");
  router.handleGatewayFrame("gw-1234567890abcdef", {
    version: 1,
    type: "http-response",
    requestId: request?.requestId ?? "",
    payload: {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from('{"ok":true}').toString("base64"),
    },
  });
  const response = await responsePromise;
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.toString(), '{"ok":true}');
  assert.equal(record.inFlightRequests, 0);
  assert.equal(router.pendingRequestCount, 0);
  assert.deepEqual(store.deltas, [
    { requestCount: 1, bytesFromApp: 0 },
    { bytesToApp: Buffer.byteLength('{"ok":true}') },
  ]);
  assert.equal(analytics.events.filter((event) => event.type === "traffic").length, 2);
});

test("Relay 路由转发 WebSocket 数据并在 Gateway 断线时关闭", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  registry.register("gw-1234567890abcdef", "1.4.43", socket as unknown as WebSocket);
  const analytics = new FakeAnalytics();
  const router = new RelayRouter(config, registry, store as never, analytics as never);
  const received: string[] = [];
  const closed: string[] = [];
  const streamId = router.openStream("gw-1234567890abcdef", "/ws", {}, {
    onData: (data) => received.push(data.toString()),
    onClose: (_code, reason) => closed.push(reason),
  });
  router.handleGatewayFrame("gw-1234567890abcdef", {
    version: 1,
    type: "stream-data",
    streamId,
    payload: { binary: false, dataBase64: Buffer.from("hello").toString("base64") },
  });
  assert.deepEqual(received, ["hello"]);
  assert.deepEqual(store.deltas, [
    { websocketCount: 1 },
    { bytesToApp: 5 },
  ]);
  assert.equal(analytics.events.some((event) => event.type === "websocket"), true);
  router.handleGatewayDisconnected("gw-1234567890abcdef");
  assert.deepEqual(closed, ["relay_gateway_offline"]);
  assert.equal(router.streamCount, 0);
});

test("Relay 路由限制控制面关闭码和关闭原因", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  registry.register("gw-1234567890abcdef", "1.4.43", socket as unknown as WebSocket);
  const router = new RelayRouter(config, registry, store as never);
  const streamId = router.openStream("gw-1234567890abcdef", "/ws", {}, {
    onData: () => {},
    onClose: () => {},
  });

  router.closeStream(streamId, 999, `app_${"异常".repeat(80)}`);

  const frame = socket.sent.at(-1);
  assert.equal(frame?.type, "stream-close");
  if (frame?.type !== "stream-close") {
    assert.fail("缺少 stream-close 帧");
  }
  assert.equal(frame.payload.code, 1011);
  assert.ok(Buffer.byteLength(frame.payload.reason ?? "", "utf8") <= 123);
});

test("Relay HTTP 发送背压只拒绝当前请求且保留 Gateway 控制连接", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  const connection = registry.register(
    "gw-1234567890abcdef",
    "1.4.43",
    socket as unknown as WebSocket,
  );
  const router = new RelayRouter(config, registry, store as never);
  socket.bufferedAmount = config.maxBufferedBytes;

  await assert.rejects(
    router.forwardHttp("gw-1234567890abcdef", {
      method: "GET",
      path: "/sessions",
      headers: {},
      body: Buffer.alloc(0),
    }),
    (error: unknown) => (
      error instanceof RelayRouteError && error.code === "relay_gateway_slow"
    ),
  );

  assert.equal(socket.terminated, false);
  assert.equal(connection.inFlightRequests, 0);
  assert.equal(router.pendingRequestCount, 0);
});

test("Relay stream 发送背压只关闭目标 App 流", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  const connection = registry.register(
    "gw-1234567890abcdef",
    "1.4.43",
    socket as unknown as WebSocket,
  );
  const router = new RelayRouter(config, registry, store as never);
  const closed: Array<{ code: number; reason: string }> = [];
  const streamId = router.openStream("gw-1234567890abcdef", "/ws", {}, {
    onData: () => {},
    onClose: (code, reason) => closed.push({ code, reason }),
  });
  socket.bufferedAmount = config.maxBufferedBytes;

  assert.doesNotThrow(() => {
    router.sendStreamData(streamId, Buffer.from("hello"), false);
  });

  assert.equal(socket.terminated, false);
  assert.equal(router.streamCount, 0);
  assert.equal(connection.appWebSockets, 0);
  assert.deepEqual(closed, [{ code: 1013, reason: "relay_gateway_slow" }]);
  const closeFrame = socket.sent.at(-1);
  assert.equal(closeFrame?.type, "stream-close");
  if (closeFrame?.type !== "stream-close") {
    assert.fail("缺少 stream-close 帧");
  }
  assert.equal(closeFrame.streamId, streamId);
  assert.equal(closeFrame.payload.code, 1013);
  assert.equal(closeFrame.payload.reason, "relay_gateway_slow");
});

test("Relay Gateway 数据回调异常只关闭目标 App 流", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const store = new FakeStore();
  const registry = new GatewayConnectionRegistry(store as never, 1);
  const socket = new FakeSocket();
  const connection = registry.register(
    "gw-1234567890abcdef",
    "1.4.43",
    socket as unknown as WebSocket,
  );
  const router = new RelayRouter(config, registry, store as never);
  const closed: Array<{ code: number; reason: string }> = [];
  const streamId = router.openStream("gw-1234567890abcdef", "/ws", {}, {
    onData: () => {
      throw new Error("app_stream_callback_failed");
    },
    onClose: (code, reason) => closed.push({ code, reason }),
  });

  assert.doesNotThrow(() => {
    router.handleGatewayFrame("gw-1234567890abcdef", {
      version: 1,
      type: "stream-data",
      streamId,
      payload: {
        binary: false,
        dataBase64: Buffer.from("hello").toString("base64"),
      },
    });
  });

  assert.equal(socket.terminated, false);
  assert.equal(router.streamCount, 0);
  assert.equal(connection.appWebSockets, 0);
  assert.deepEqual(closed, [{ code: 1011, reason: "relay_stream_callback_failed" }]);
});
