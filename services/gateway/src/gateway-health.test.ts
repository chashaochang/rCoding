import assert from "node:assert/strict";
import test from "node:test";
import { buildGatewayHealthResponse } from "./gateway-health.js";

test("Gateway 健康检查包含 Console 缓存使用的版本信息", () => {
  const result = buildGatewayHealthResponse(
    {
      gatewayName: "Home Gateway",
      gatewayVersion: "1.5.1",
    },
    () => new Date("2026-09-20T00:00:00.000Z"),
  );

  assert.deepEqual(result, {
    ok: true,
    gatewayName: "Home Gateway",
    gatewayVersion: "1.5.1",
    timestamp: "2026-09-20T00:00:00.000Z",
  });
});
