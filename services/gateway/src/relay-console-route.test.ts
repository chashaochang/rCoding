import assert from "node:assert/strict";
import test from "node:test";
import { GatewayRelayControlError } from "./relay-controller.js";
import { handleGatewayRelayConsoleRoute } from "./relay-console-route.js";

const status = {
  configured: true,
  enabled: false,
  connectionState: "disabled" as const,
  gatewayId: "gw-1234567890abcdef",
  publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
};

test("Relay Console 路由返回脱敏状态并执行用户开关", async () => {
  const changes: boolean[] = [];
  const controller = {
    getStatus: () => status,
    setEnabled: async (enabled: boolean) => {
      changes.push(enabled);
      return { ...status, enabled, connectionState: enabled ? "connecting" as const : "disabled" as const };
    },
  };

  const current = await handleGatewayRelayConsoleRoute({
    method: "GET",
    pathname: "/console-api/relay",
    body: undefined,
    controller,
  });
  assert.deepEqual(current, { statusCode: 200, body: status });

  const updated = await handleGatewayRelayConsoleRoute({
    method: "POST",
    pathname: "/console-api/relay",
    body: { enabled: true },
    controller,
  });
  assert.equal(updated?.statusCode, 200);
  assert.deepEqual(changes, [true]);
  assert.doesNotMatch(JSON.stringify(updated), /token/i);
});

test("Relay Console 路由拒绝非法开关和未配置状态", async () => {
  const controller = {
    getStatus: () => status,
    setEnabled: async () => {
      throw new GatewayRelayControlError("gateway_relay_not_configured");
    },
  };

  assert.deepEqual(await handleGatewayRelayConsoleRoute({
    method: "POST",
    pathname: "/console-api/relay",
    body: {},
    controller,
  }), {
    statusCode: 400,
    body: {
      error: "gateway_relay_enabled_required",
      message: "需要选择开启或关闭远程访问。",
    },
  });

  assert.deepEqual(await handleGatewayRelayConsoleRoute({
    method: "POST",
    pathname: "/console-api/relay",
    body: { enabled: true },
    controller,
  }), {
    statusCode: 409,
    body: {
      error: "gateway_relay_not_configured",
      message: "尚未配置远程访问服务地址。",
    },
  });
});
