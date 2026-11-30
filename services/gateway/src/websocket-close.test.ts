import assert from "node:assert/strict";
import test from "node:test";
import {
  closeWebSocketSafely,
  normalizeObservedWebSocketCloseCode,
  normalizeSendableWebSocketCloseCode,
  truncateWebSocketCloseReason,
} from "./websocket-close.js";

test("Gateway WebSocket 关闭码区分观测值与可发送值", () => {
  for (const code of [1000, 1014, 3000, 4999]) {
    assert.equal(normalizeObservedWebSocketCloseCode(code), code);
    assert.equal(normalizeSendableWebSocketCloseCode(code), code);
  }

  for (const code of [1004, 1005, 1006, 1015, 2999]) {
    assert.equal(normalizeObservedWebSocketCloseCode(code), code);
    assert.equal(normalizeSendableWebSocketCloseCode(code), 1011);
  }

  for (const code of [999, 5000, 1000.5, "1000", undefined]) {
    assert.equal(normalizeObservedWebSocketCloseCode(code), 1011);
    assert.equal(normalizeSendableWebSocketCloseCode(code), 1011);
  }
});

test("Gateway WebSocket 关闭原因按 UTF-8 完整字符限制为 123 字节", () => {
  const reason = `relay_${"异常".repeat(80)}`;
  const truncated = truncateWebSocketCloseReason(reason);

  assert.ok(Buffer.byteLength(truncated, "utf8") <= 123);
  assert.equal(reason.startsWith(truncated), true);
  assert.equal(truncated.includes("�"), false);
});

test("Gateway WebSocket 安全关闭在 close 抛错时终止当前连接", () => {
  let terminated = false;
  const result = closeWebSocketSafely({
    readyState: 1,
    close: () => {
      throw new TypeError("invalid close");
    },
    terminate: () => {
      terminated = true;
    },
  }, 1006, "abnormal_close");

  assert.equal(result.code, 1011);
  assert.equal(result.codeWasNormalized, true);
  assert.equal(result.terminated, true);
  assert.equal(terminated, true);
});
