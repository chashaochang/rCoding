import assert from "node:assert/strict";
import test from "node:test";
import { parseRelayFrame } from "./protocol-runtime.js";

const maxFrameBytes = 1024 * 1024;

test("Relay 协议解析合法 Gateway 注册和 HTTP 请求", () => {
  const register = parseRelayFrame(JSON.stringify({
    version: 1,
    type: "gateway-register",
    payload: {
      gatewayId: "gw-12345678",
      token: "0123456789abcdef",
      gatewayVersion: "1.4.43",
    },
  }), maxFrameBytes);
  assert.equal(register.ok, true);

  const request = parseRelayFrame(JSON.stringify({
    version: 1,
    type: "http-request",
    requestId: "request-12345678",
    payload: {
      method: "POST",
      path: "/sessions?limit=20",
      headers: { authorization: "Bearer hidden" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    },
  }), maxFrameBytes);
  assert.equal(request.ok, true);
});

test("Relay 协议拒绝未知版本、绝对路径和超限帧", () => {
  assert.equal(parseRelayFrame(JSON.stringify({
    version: 2,
    type: "ping",
    payload: { timestamp: new Date().toISOString() },
  }), maxFrameBytes).error, "relay_protocol_mismatch");

  assert.equal(parseRelayFrame(JSON.stringify({
    version: 1,
    type: "http-request",
    requestId: "request-12345678",
    payload: {
      method: "GET",
      path: "https://example.com/secret",
      headers: {},
      bodyBase64: "",
    },
  }), maxFrameBytes).error, "relay_http_request_invalid");

  assert.equal(
    parseRelayFrame("x".repeat(32), 16).error,
    "relay_frame_too_large",
  );
});

test("Relay 协议限制 stream-close 观测关闭码范围", () => {
  assert.equal(parseRelayFrame(JSON.stringify({
    version: 1,
    type: "stream-close",
    streamId: "stream-12345678",
    payload: { code: 1006, reason: "abnormal_close" },
  }), maxFrameBytes).ok, true);

  for (const code of [999, 5000, 1000.5]) {
    assert.equal(parseRelayFrame(JSON.stringify({
      version: 1,
      type: "stream-close",
      streamId: "stream-12345678",
      payload: { code, reason: "invalid_close" },
    }), maxFrameBytes).error, "relay_stream_close_invalid");
  }
});
