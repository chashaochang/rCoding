import assert from "node:assert/strict";
import test from "node:test";
import { buildDiagnosticsInsights } from "./diagnostics-insights.js";
import type { ServerHealthSnapshot } from "./server-health.js";
import { getWebSocketClientSnapshot } from "./websocket-client-registry.js";

test("资源采集超时/失败不阻断其他诊断，不伪造资源零值", async () => {
  const timeout = await buildDiagnosticsInsights({
    loadServerHealth: () => new Promise<ServerHealthSnapshot>(() => {}),
    getClients: getWebSocketClientSnapshot, timeoutMs: 10,
  });
  assert.equal(timeout.serverHealth, null);
  assert.equal(timeout.clients.totalClients, 0);
  const failed = await buildDiagnosticsInsights({
    loadServerHealth: async () => { throw new Error("private-path"); },
    getClients: getWebSocketClientSnapshot,
  });
  assert.equal(failed.serverHealth, null);
  assert.equal(JSON.stringify(failed).includes("private-path"), false);
});
