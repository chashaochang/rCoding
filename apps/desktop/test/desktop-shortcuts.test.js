import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  installDesktopShortcuts,
  resolveDesktopShortcut,
} from "../src/desktop-shortcuts.js";

const cases = [
  [{ type: "keyDown", key: "G", control: true, shift: true }, "new"],
  [{ type: "keyDown", key: ",", control: true }, "manage"],
  [{ type: "keyDown", key: "r", control: true }, "reload"],
  [{ type: "keyDown", key: "R", control: true, shift: true }, "forceReload"],
  [{ type: "keyDown", key: "0", control: true }, "resetZoom"],
  [{ type: "keyDown", key: "+", control: true, shift: true }, "zoomIn"],
  [{ type: "keyDown", key: "=", control: true }, "zoomIn"],
  [{ type: "keyDown", key: "-", control: true }, "zoomOut"],
];

test("窗口快捷键只映射原菜单已有命令", () => {
  for (const [input, action] of cases) {
    assert.equal(resolveDesktopShortcut(input), action);
  }
  for (const input of [
    { type: "keyUp", key: "r", control: true },
    { type: "keyDown", key: "p", control: true },
    { type: "keyDown", key: "r", alt: true },
    { type: "keyDown", key: "r" },
  ]) {
    assert.equal(resolveDesktopShortcut(input), null);
  }
});

test("命中快捷键才阻止默认行为并调用固定动作", () => {
  const contents = new EventEmitter();
  const calls = [];
  const actions = Object.fromEntries([
    "new",
    "manage",
    "reload",
    "forceReload",
    "resetZoom",
    "zoomIn",
    "zoomOut",
  ].map((name) => [name, () => calls.push(name)]));
  const uninstall = installDesktopShortcuts([contents], actions);

  for (const [input, action] of cases) {
    let prevented = false;
    contents.emit("before-input-event", {
      preventDefault: () => { prevented = true; },
    }, input);
    assert.equal(prevented, true, action);
  }
  let unmatchedPrevented = false;
  contents.emit("before-input-event", {
    preventDefault: () => { unmatchedPrevented = true; },
  }, { type: "keyDown", key: "p", control: true });
  assert.equal(unmatchedPrevented, false);
  assert.deepEqual(calls, cases.map(([, action]) => action));

  uninstall();
  assert.equal(contents.listenerCount("before-input-event"), 0);
});

test("macOS Command 键可复用同一窗口快捷键映射", () => {
  assert.equal(resolveDesktopShortcut({
    type: "keyDown",
    key: "r",
    meta: true,
  }), "reload");
});
