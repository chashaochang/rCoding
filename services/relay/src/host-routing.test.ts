import assert from "node:assert/strict";
import test from "node:test";
import { gatewayRouteFromUrl } from "./host-routing.js";

test("Relay 路径路由解析 Gateway ID 并保留查询参数", () => {
  assert.deepEqual(
    gatewayRouteFromUrl("/gw-1234567890abcdef/api/health?full=1"),
    {
      gatewayId: "gw-1234567890abcdef",
      publicPathPrefix: "/gw-1234567890abcdef",
      upstreamPath: "/api/health?full=1",
    },
  );
  assert.deepEqual(gatewayRouteFromUrl("/gw-1234567890abcdef?source=qr"), {
    gatewayId: "gw-1234567890abcdef",
    publicPathPrefix: "/gw-1234567890abcdef",
    upstreamPath: "/?source=qr",
  });
  assert.deepEqual(gatewayRouteFromUrl("/gw-1234567890abcdef/"), {
    gatewayId: "gw-1234567890abcdef",
    publicPathPrefix: "/gw-1234567890abcdef",
    upstreamPath: "/",
  });
});

test("Relay 路径路由拒绝非法、嵌套和控制面路径", () => {
  assert.equal(gatewayRouteFromUrl(undefined), undefined);
  assert.equal(gatewayRouteFromUrl("/healthz"), undefined);
  assert.equal(gatewayRouteFromUrl("/admin"), undefined);
  assert.equal(gatewayRouteFromUrl("/relay/gateway"), undefined);
  assert.equal(gatewayRouteFromUrl("/GW-1234567890ABCDEF/ws"), undefined);
  assert.equal(gatewayRouteFromUrl("/gw-1234567890abcde/ws"), undefined);
  assert.equal(gatewayRouteFromUrl("/gw-1234567890abcdef%2Fadmin"), undefined);
  assert.equal(
    gatewayRouteFromUrl(
      "/gw-1234567890abcdef/gw-fedcba0987654321/console",
    ),
    undefined,
  );
});
