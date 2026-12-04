import assert from "node:assert/strict";
import test from "node:test";
import {
  gatewayConsoleUrl,
  gatewayHealthUrl,
  gatewayRoutePrefix,
  gatewayStoragePartition,
  gatewayWebOrigin,
  isUrlWithinGatewayScope,
  normalizeGatewayOrigin,
} from "../src/gateway-url.js";

test("Gateway 地址会规范化为 origin", () => {
  assert.equal(
    normalizeGatewayOrigin("192.168.1.10:8787"),
    "http://192.168.1.10:8787",
  );
  assert.equal(
    normalizeGatewayOrigin(" https://code.example.com/console/ "),
    "https://code.example.com",
  );
  assert.equal(
    normalizeGatewayOrigin("http://localhost:8787/"),
    "http://localhost:8787",
  );
  assert.equal(
    normalizeGatewayOrigin("https://relay.rcodex.org/gw-1234567890abcdef"),
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
  assert.equal(
    normalizeGatewayOrigin("relay.rcodex.org/gw-1234567890abcdef"),
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
  assert.equal(
    normalizeGatewayOrigin("https://relay.rcodex.org/gw-1234567890abcdef/console/"),
    "https://relay.rcodex.org/gw-1234567890abcdef",
  );
});

test("Gateway 地址拒绝不安全或含凭据的输入", () => {
  assert.throws(
    () => normalizeGatewayOrigin(""),
    /请输入 Gateway 地址/,
  );
  assert.throws(
    () => normalizeGatewayOrigin("ftp://example.com"),
    /只支持 HTTP 或 HTTPS/,
  );
  assert.throws(
    () => normalizeGatewayOrigin("https://user:pass@example.com"),
    /不能包含用户名或密码/,
  );
  assert.throws(
    () => normalizeGatewayOrigin("https://example.com/path"),
    /只能填写 Gateway 根地址、Console 地址或官方 Relay 地址/,
  );
  assert.throws(
    () => normalizeGatewayOrigin("https://example.com?token=x"),
    /不能包含查询参数/,
  );
  assert.throws(
    () => normalizeGatewayOrigin("https://example.com#console"),
    /不能包含片段/,
  );
  for (const invalidRelay of [
    "http://relay.rcodex.org/gw-1234567890abcdef",
    "https://relay.rcodex.org.evil.example/gw-1234567890abcdef",
    "https://relay.rcodex.org/gw-invalid",
    "https://relay.rcodex.org/GW-1234567890ABCDEF",
    "https://relay.rcodex.org/gw-1234567890abcdef/admin",
    "https://relay.rcodex.org/gw-1234567890abcdef?source=desktop",
    "https://relay.rcodex.org/gw-1234567890abcdef#console",
  ]) {
    assert.throws(
      () => normalizeGatewayOrigin(invalidRelay),
      /Gateway|Relay|查询参数|片段/,
      invalidRelay,
    );
  }
});

test("Gateway 路由由规范化 origin 生成", () => {
  assert.equal(
    gatewayHealthUrl("https://code.example.com"),
    "https://code.example.com/healthz",
  );
  assert.equal(
    gatewayConsoleUrl("https://code.example.com"),
    "https://code.example.com/console",
  );
  assert.equal(
    gatewayHealthUrl("https://relay.rcodex.org/gw-1234567890abcdef"),
    "https://relay.rcodex.org/gw-1234567890abcdef/healthz",
  );
  assert.equal(
    gatewayConsoleUrl("https://relay.rcodex.org/gw-1234567890abcdef"),
    "https://relay.rcodex.org/gw-1234567890abcdef/console",
  );
});

test("Gateway 地址提供浏览器安全范围和存储分区", () => {
  const direct = "https://gateway.example.com";
  const relay = "https://relay.rcodex.org/gw-1234567890abcdef";

  assert.equal(gatewayWebOrigin(direct), "https://gateway.example.com");
  assert.equal(gatewayRoutePrefix(direct), "");
  assert.equal(gatewayStoragePartition(direct), "persist:rcodex-console");
  assert.equal(gatewayWebOrigin(relay), "https://relay.rcodex.org");
  assert.equal(gatewayRoutePrefix(relay), "/gw-1234567890abcdef");
  assert.equal(
    gatewayStoragePartition(relay),
    "persist:rcodex-console-relay-gw-1234567890abcdef",
  );
});

test("Relay 导航只允许当前 Gateway 路径范围", () => {
  const direct = "https://gateway.example.com";
  const relay = "https://relay.rcodex.org/gw-1234567890abcdef";

  assert.equal(
    isUrlWithinGatewayScope(
      "https://relay.rcodex.org/gw-1234567890abcdef/console",
      relay,
    ),
    true,
  );
  assert.equal(
    isUrlWithinGatewayScope(
      "https://relay.rcodex.org/gw-1234567890abcdef/console/console.js",
      relay,
    ),
    true,
  );
  assert.equal(
    isUrlWithinGatewayScope(
      "https://relay.rcodex.org/gw-fedcba0987654321/console",
      relay,
    ),
    false,
  );
  assert.equal(
    isUrlWithinGatewayScope("https://relay.rcodex.org/", relay),
    false,
  );
  assert.equal(
    isUrlWithinGatewayScope(
      "https://relay.rcodex.org/gw-1234567890abcdef%2Fadmin",
      relay,
    ),
    false,
  );
  assert.equal(
    isUrlWithinGatewayScope("https://gateway.example.com/rcoding/file.zip", direct),
    true,
  );
});
