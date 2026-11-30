import assert from "node:assert/strict";
import test from "node:test";
import { BoardDeviceStore } from "./board-device.js";

test("BoardDeviceStore creates a scoped board token and validates it", () => {
  const changes: unknown[] = [];
  const store = new BoardDeviceStore([], (snapshot) => changes.push(snapshot));

  const pairing = store.createPairing({
    boardId: "board:abc",
    name: "桌面小看板",
    boardUrl: "http://192.168.1.71:9876/",
    now: new Date("2026-06-02T00:00:00.000Z"),
  });

  assert.equal(pairing.device.id, "board:abc");
  assert.equal(pairing.device.name, "桌面小看板");
  assert.equal(pairing.device.boardUrl, "http://192.168.1.71:9876");
  assert.match(pairing.token, /^rboard_/);
  assert.equal(store.validateWidgetToken(pairing.token, new Date("2026-06-02T01:00:00.000Z")), true);
  assert.equal(store.validateWidgetToken("remote-vibecoding-token"), false);
  assert.equal(changes.length >= 2, true);
});

test("BoardDeviceStore revokes board tokens", () => {
  const store = new BoardDeviceStore();
  const pairing = store.createPairing({ boardId: "desk-board" });

  assert.equal(store.validateWidgetToken(pairing.token), true);
  assert.equal(store.revokeDevice("desk-board"), true);
  assert.equal(store.validateWidgetToken(pairing.token), false);
});
