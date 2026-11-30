import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { shouldReconcileTerminalSession } from "./console-assets/console-session-terminal-reconcile.js";

test("Console 只在打开会话从非终态进入终态时对账", () => {
  assert.equal(
    shouldReconcileTerminalSession(
      { id: "session-1", status: "running" },
      { id: "session-1", status: "completed" },
    ),
    true,
  );
  assert.equal(
    shouldReconcileTerminalSession(
      { id: "session-1", status: "completed" },
      { id: "session-1", status: "completed" },
    ),
    false,
  );
  assert.equal(
    shouldReconcileTerminalSession(
      { id: "session-1", status: "running" },
      { id: "session-1", status: "waiting-approval" },
    ),
    false,
  );
  for (const status of ["failed", "cancelled"]) {
    assert.equal(
      shouldReconcileTerminalSession(
        { id: "session-1", status: "running" },
        { id: "session-1", status },
      ),
      true,
    );
  }
});

test("Console 状态通道终态更新接入详情防抖对账", () => {
  const source = readFileSync(
    new URL("./console-assets/console.js", import.meta.url),
    "utf8",
  );

  assert.match(
    source,
    /applyConsoleSessionUpdates\(payload\)[\s\S]*?shouldReconcileTerminalSession\([\s\S]*?scheduleSessionRefresh\(tab\.id\)/,
  );
});
