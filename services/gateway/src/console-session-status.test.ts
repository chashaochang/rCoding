import assert from "node:assert/strict";
import { test } from "node:test";
import {
  renderSessionPixelStatus,
  sessionPixelStatusCells,
  sessionPixelStatusKind,
} from "./console-assets/console-session-status.js";

function createFakeDocument() {
  const createNode = (nodeName) => ({
    nodeName,
    className: "",
    attributes: new Map(),
    children: [],
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
    },
    append(...nodes) {
      this.children.push(...nodes);
    },
  });
  return {
    createElement: createNode,
    createElementNS(_namespace, nodeName) {
      return createNode(nodeName);
    },
  };
}

test("Console 会话状态映射到统一像素语义", () => {
  assert.equal(sessionPixelStatusKind("running"), "running");
  assert.equal(sessionPixelStatusKind("starting"), "running");
  assert.equal(sessionPixelStatusKind("waiting-approval"), "waiting");
  assert.equal(sessionPixelStatusKind("waiting_input"), "waiting");
  assert.equal(sessionPixelStatusKind("pending"), "waiting");
  assert.equal(sessionPixelStatusKind("completed"), "completed");
  assert.equal(sessionPixelStatusKind("failed"), "failed");
  assert.equal(sessionPixelStatusKind("cancelled"), "interrupted");
  assert.equal(sessionPixelStatusKind("unknown"), "unknown");
});

test("Console 活动会话复用稳定对称的 Subagent 像素图案", () => {
  const first = sessionPixelStatusCells("running", "session-alpha");
  const repeated = sessionPixelStatusCells("running", "session-alpha");
  const waiting = sessionPixelStatusCells("waiting", "session-alpha");
  const other = sessionPixelStatusCells("running", "session-beta");

  assert.deepEqual(first, repeated);
  assert.deepEqual(first, waiting);
  assert.notDeepEqual(first, other);
  assert.equal(first.length, 25);
  assert.ok(first.some(Boolean));

  for (let y = 0; y < 5; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      assert.equal(first[y * 5 + x], first[y * 5 + (4 - x)]);
    }
  }
});

test("Console 会话状态使用单 path 整数像素并隐藏完成态", () => {
  const document = createFakeDocument();
  const indicator = renderSessionPixelStatus(
    document,
    "running",
    "session-alpha",
    "session-tab-pixel-status",
  );
  assert.ok(indicator);
  assert.match(indicator.className, /is-running/);
  assert.match(indicator.className, /is-rotating/);
  assert.match(indicator.className, /session-tab-pixel-status/);
  const [svg] = indicator.children;
  const [path] = svg.children;

  assert.equal(svg.attributes.get("viewBox"), "0 0 18 18");
  assert.equal(svg.children.length, 1);
  assert.match(path.attributes.get("d"), /^M\d+ \d+h2v2h-2z/);

  const waiting = renderSessionPixelStatus(document, "waiting-input", "session-alpha");
  assert.ok(waiting);
  assert.match(waiting.className, /is-waiting/);
  assert.doesNotMatch(waiting.className, /is-rotating/);
  assert.equal(waiting.children[0].children[0].attributes.get("d"), path.attributes.get("d"));

  const failed = renderSessionPixelStatus(document, "failed", "session-alpha");
  assert.ok(failed);
  assert.match(failed.className, /is-failed/);
  assert.equal(failed.children[0].children.length, 1);

  const interrupted = renderSessionPixelStatus(document, "cancelled", "session-alpha");
  assert.ok(interrupted);
  assert.match(interrupted.className, /is-interrupted/);
  assert.equal(interrupted.children[0].children.length, 1);

  assert.equal(renderSessionPixelStatus(document, "completed", "session-alpha"), null);
});
