import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { WebSocket } from "ws";
import { GatewayConnectionRegistry } from "./connection-registry.js";

class FakeStore {
  connected: unknown[] = [];
  authenticate(id: string, token: string) {
    return id === "gw-1234567890abcdef" && token === "valid-token-value";
  }
  recordConnected(...args: unknown[]) {
    this.connected.push(args);
  }
}

class FakeSocket extends EventEmitter {
  bufferedAmount = 0;
  closed: Array<[number, string]> = [];
  terminated = false;
  send() {}
  close(code: number, reason: string) {
    this.closed.push([code, reason]);
  }
  terminate() {
    this.terminated = true;
  }
}

test("Relay 连接注册表认证并用新连接替换旧连接", () => {
  const connected: unknown[] = [];
  const registry = new GatewayConnectionRegistry(
    FakeStore.prototype as never,
    2,
    {
      recordGatewayConnected: (...args: unknown[]) => connected.push(args),
    } as never,
  );
  const store = new FakeStore();
  Object.assign(registry as object, { store });
  assert.equal(registry.authenticate("gw-1234567890abcdef", "valid-token-value"), true);

  const first = new FakeSocket();
  const second = new FakeSocket();
  registry.register("gw-1234567890abcdef", "1.4.43", first as unknown as WebSocket, 1_000);
  registry.register("gw-1234567890abcdef", "1.4.43", second as unknown as WebSocket, 2_000);
  assert.deepEqual(first.closed, [[4001, "replaced_by_new_connection"]]);
  assert.equal(registry.get("gw-1234567890abcdef")?.socket, second);
  assert.deepEqual(store.connected, [
    ["gw-1234567890abcdef", "1.4.43", new Date(1_000)],
    ["gw-1234567890abcdef", "1.4.43", new Date(2_000)],
  ]);
  assert.deepEqual(connected, [
    ["gw-1234567890abcdef", "1.4.43", 1, new Date(1_000)],
    ["gw-1234567890abcdef", "1.4.43", 1, new Date(2_000)],
  ]);
});

test("Relay 连接注册表关闭过期连接并执行在线容量", () => {
  const store = { authenticate: () => true, recordConnected: () => undefined } as never;
  const registry = new GatewayConnectionRegistry(store, 1);
  const first = new FakeSocket();
  registry.register("gw-1234567890abcdef", "1.4.43", first as unknown as WebSocket, 1_000);
  assert.throws(
    () => registry.register("gw-fedcba0987654321", "1.4.43", new FakeSocket() as unknown as WebSocket),
    /capacity/,
  );
  assert.deepEqual(registry.closeStale(62_000, 60_000), ["gw-1234567890abcdef"]);
  assert.equal(first.terminated, true);
});
