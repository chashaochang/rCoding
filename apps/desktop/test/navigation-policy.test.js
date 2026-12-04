import assert from "node:assert/strict";
import test from "node:test";
import {
  NAVIGATION_ACTION,
  classifyNavigation,
} from "../src/navigation-policy.js";

const origin = "https://gateway.example.com";

test("Gateway 同源导航允许", () => {
  assert.equal(
    classifyNavigation("https://gateway.example.com/console", origin),
    NAVIGATION_ACTION.ALLOW,
  );
  assert.equal(
    classifyNavigation("https://gateway.example.com/rcoding/file.zip", origin),
    NAVIGATION_ACTION.ALLOW,
  );
});

test("Relay 导航只允许当前 Gateway 路径", () => {
  const relay = "https://relay.rcodex.org/gw-1234567890abcdef";
  assert.equal(
    classifyNavigation(
      "https://relay.rcodex.org/gw-1234567890abcdef/console",
      relay,
    ),
    NAVIGATION_ACTION.ALLOW,
  );
  assert.equal(
    classifyNavigation(
      "https://relay.rcodex.org/gw-fedcba0987654321/console",
      relay,
    ),
    NAVIGATION_ACTION.DENY,
  );
  assert.equal(
    classifyNavigation("https://relay.rcodex.org/admin", relay),
    NAVIGATION_ACTION.DENY,
  );
  assert.equal(
    classifyNavigation(
      "https://relay.rcodex.org/gw-1234567890abcdef%2Fadmin",
      relay,
    ),
    NAVIGATION_ACTION.DENY,
  );
});

test("其他 HTTP 和 HTTPS 地址交给系统浏览器", () => {
  assert.equal(
    classifyNavigation("https://docs.example.com/help", origin),
    NAVIGATION_ACTION.EXTERNAL,
  );
  assert.equal(
    classifyNavigation("http://gateway.example.com/console", origin),
    NAVIGATION_ACTION.EXTERNAL,
  );
  assert.equal(
    classifyNavigation("https://gateway.example.com:8443/console", origin),
    NAVIGATION_ACTION.EXTERNAL,
  );
});

test("危险协议和非法地址被拒绝", () => {
  for (const target of [
    "file:///C:/Windows/System32/cmd.exe",
    "data:text/html,hello",
    "javascript:alert(1)",
    "blob:https://gateway.example.com/id",
    "not a url",
  ]) {
    assert.equal(
      classifyNavigation(target, origin),
      NAVIGATION_ACTION.DENY,
      target,
    );
  }
});
