import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeClientBaseUrl } from "./client-base-url.js";

test("客户端地址规范化保留官方 Relay Gateway ID 路径", () => {
  assert.equal(
    normalizeClientBaseUrl(
      "https://relay.rcodex.org/gw-8695fa845d44e693",
    ),
    "https://relay.rcodex.org/gw-8695fa845d44e693",
  );
  assert.equal(
    normalizeClientBaseUrl(
      "https://relay.rcodex.org/gw-8695fa845d44e693/",
    ),
    "https://relay.rcodex.org/gw-8695fa845d44e693",
  );
});

test("客户端地址规范化继续支持普通 Gateway 根地址", () => {
  assert.equal(
    normalizeClientBaseUrl("http://192.168.1.10:8787/"),
    "http://192.168.1.10:8787",
  );
  assert.equal(
    normalizeClientBaseUrl("https://gateway.example.com:8443"),
    "https://gateway.example.com:8443",
  );
});

test("客户端地址规范化拒绝无 Gateway ID 的 Relay 根域名", () => {
  assert.equal(
    normalizeClientBaseUrl("https://relay.rcodex.org"),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl("http://relay.rcodex.org/gw-8695fa845d44e693"),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl(
      "https://relay.rcodex.org:8443/gw-8695fa845d44e693",
    ),
    undefined,
  );
});

test("客户端地址规范化拒绝非法路径和相似 Relay 域名", () => {
  assert.equal(
    normalizeClientBaseUrl("https://gateway.example.com/api"),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl(
      "https://relay.rcodex.org/gw-not-a-valid-id",
    ),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl(
      "https://relay.rcodex.org.example.com/gw-8695fa845d44e693",
    ),
    undefined,
  );
});

test("客户端地址规范化拒绝凭据、查询参数和 Fragment", () => {
  assert.equal(
    normalizeClientBaseUrl("https://user:secret@gateway.example.com"),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl("https://gateway.example.com?token=secret"),
    undefined,
  );
  assert.equal(
    normalizeClientBaseUrl("https://gateway.example.com#console"),
    undefined,
  );
});
