import assert from "node:assert/strict";
import test from "node:test";
import { loadRelayConfig } from "./config.js";

const DATABASE_URL = "postgresql://relay:secret@127.0.0.1:5432/relay";

test("Relay 配置加载内测默认容量", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: DATABASE_URL,
  });

  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 8790);
  assert.equal(config.publicBaseDomain, "relay.example.com");
  assert.equal(config.publicGatewayUrl, "wss://relay.example.com/relay/gateway");
  assert.equal(config.enrollmentBodyBytes, 8 * 1024);
  assert.equal(config.enrollmentAttemptsPerHour, 5);
  assert.equal(config.enrollmentMaxSources, 2_000);
  assert.equal(config.maxRegisteredGateways, 100);
  assert.equal(config.maxOnlineGateways, 50);
  assert.equal(config.maxAppWebSockets, 100);
  assert.equal(config.publicSummary.maxAppWebSocketsPerGateway, 5);
  assert.equal(config.publicSummary.maxInFlightRequests, 500);
  assert.equal(config.publicSummary.maxInFlightRequestsPerGateway, 20);
  assert.equal(config.publicSummary.requestTimeoutMs, 30_000);
  assert.equal(config.maxRequestBodyBytes, 20 * 1024 * 1024);
  assert.equal(config.maxFrameBytes, 28 * 1024 * 1024);
  assert.equal(config.databaseUrl, DATABASE_URL);
  assert.equal(config.databasePoolMax, 10);
  assert.equal(config.databaseSsl, false);
  assert.equal(config.requireE2ee, true);
  assert.equal(config.publicSummary.requireE2ee, true);
});

test("Relay 配置支持显式关闭或校验 RELAY_REQUIRE_E2EE", () => {
  const disabled = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: DATABASE_URL,
    RELAY_REQUIRE_E2EE: "false",
  });
  assert.equal(disabled.requireE2ee, false);
  assert.equal(disabled.publicSummary.requireE2ee, false);

  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: DATABASE_URL,
      RELAY_REQUIRE_E2EE: "invalid",
    }),
    /RELAY_REQUIRE_E2EE/,
  );
});

test("Relay 配置规范化根域名并拒绝协议和路径", () => {
  assert.equal(
    loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: " Relay.Example.COM. ",
      RELAY_DATABASE_URL: DATABASE_URL,
    }).publicBaseDomain,
    "relay.example.com",
  );

  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "https://relay.example.com/path",
      RELAY_DATABASE_URL: DATABASE_URL,
    }),
    /RELAY_PUBLIC_BASE_DOMAIN/,
  );
  assert.equal(
    loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.preview.local",
      RELAY_PUBLIC_GATEWAY_URL: "ws://127.0.0.1:8790/relay/gateway",
      RELAY_DATABASE_URL: DATABASE_URL,
    }).publicGatewayUrl,
    "ws://127.0.0.1:8790/relay/gateway",
  );
  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_PUBLIC_GATEWAY_URL: "ws://relay.example.com/relay/gateway",
      RELAY_DATABASE_URL: DATABASE_URL,
    }),
    /RELAY_PUBLIC_GATEWAY_URL/,
  );
});

test("Relay 配置要求管理凭据和合法正整数", () => {
  assert.throws(
    () => loadRelayConfig({
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: DATABASE_URL,
    }),
    /RELAY_ADMIN_TOKEN/,
  );
  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: DATABASE_URL,
      RELAY_MAX_ONLINE_GATEWAYS: "0",
    }),
    /RELAY_MAX_ONLINE_GATEWAYS/,
  );
});

test("Relay 配置要求 PostgreSQL 且远程数据库必须启用 TLS", () => {
  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    }),
    /RELAY_DATABASE_URL/,
  );
  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: "mysql://relay.example.com/relay",
    }),
    /RELAY_DATABASE_URL/,
  );
  assert.throws(
    () => loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: "postgresql://relay:secret@db.example.com/relay",
      RELAY_DATABASE_SSL: "false",
    }),
    /RELAY_DATABASE_SSL/,
  );

  const remote = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@db.example.com/relay",
  });
  assert.equal(remote.databaseSsl, true);
});

test("Relay 配置公开摘要不包含管理 Token", () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: DATABASE_URL,
  });

  assert.equal(JSON.stringify(config.publicSummary).includes("admin-secret"), false);
  assert.equal(JSON.stringify(config.publicSummary).includes("relay:secret"), false);
});
