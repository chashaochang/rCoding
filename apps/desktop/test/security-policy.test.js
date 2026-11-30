import assert from "node:assert/strict";
import test from "node:test";
import { isPermissionAllowed } from "../src/security-policy.js";

const origin = "https://gateway.example.com";

test("只允许 Gateway 同源的剪贴板写入权限", () => {
  assert.equal(
    isPermissionAllowed("clipboard-sanitized-write", origin, origin),
    true,
  );
  assert.equal(
    isPermissionAllowed("clipboard-write", origin, origin),
    true,
  );
  assert.equal(
    isPermissionAllowed("clipboard-read", origin, origin),
    false,
  );
  assert.equal(
    isPermissionAllowed(
      "clipboard-sanitized-write",
      "https://other.example.com",
      origin,
    ),
    false,
  );
  assert.equal(
    isPermissionAllowed(
      "clipboard-write",
      "https://relay.rcodex.org/gw-1234567890abcdef/console",
      "https://relay.rcodex.org/gw-1234567890abcdef",
    ),
    true,
  );
});

test("系统和硬件权限默认拒绝", () => {
  for (const permission of [
    "media",
    "geolocation",
    "notifications",
    "midi",
    "midiSysex",
    "pointerLock",
    "fullscreen",
    "openExternal",
    "display-capture",
    "window-management",
    "serial",
    "bluetooth",
    "usb",
    "idle-detection",
    "unknown-permission",
  ]) {
    assert.equal(isPermissionAllowed(permission, origin, origin), false, permission);
  }
});
