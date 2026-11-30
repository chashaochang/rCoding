import assert from "node:assert/strict";
import test from "node:test";
import { parseGatewayRelayFrame } from "./relay-protocol.js";

test("Gateway Relay 协议接受版本一对象帧", () => {
  assert.deepEqual(parseGatewayRelayFrame(JSON.stringify({
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  })), {
    version: 1,
    type: "gateway-ready",
    payload: { gatewayId: "gw-1234567890abcdef" },
  });
});

test("Gateway Relay 协议拒绝未知版本和非法 ID", () => {
  assert.equal(parseGatewayRelayFrame(JSON.stringify({
    version: 2,
    type: "ping",
    payload: {},
  })), undefined);
  assert.equal(parseGatewayRelayFrame(JSON.stringify({
    version: 1,
    type: "http-request",
    requestId: "?",
    payload: {},
  })), undefined);
});

test("Gateway Relay 协议限制 stream-close 观测关闭码范围", () => {
  assert.notEqual(parseGatewayRelayFrame(JSON.stringify({
    version: 1,
    type: "stream-close",
    streamId: "stream-12345678",
    payload: { code: 1006, reason: "abnormal_close" },
  })), undefined);

  for (const code of [999, 5000, 1000.5]) {
    assert.equal(parseGatewayRelayFrame(JSON.stringify({
      version: 1,
      type: "stream-close",
      streamId: "stream-12345678",
      payload: { code, reason: "invalid_close" },
    })), undefined);
  }
});
