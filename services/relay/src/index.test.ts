import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { loadRelayConfig } from "./config.js";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import { createRelayRuntime } from "./index.js";

test("Relay 服务提供健康检查和受保护管理接口", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const runtime = await createRelayRuntime(
    { ...config, port: 0 },
    { database: new EmptyDatabase() },
  );
  await runtime.start();
  const address = runtime.server.address();
  assert.ok(address && typeof address !== "string");
  const health = await requestJson(address.port, "/healthz");
  assert.equal(health.statusCode, 200);
  assert.equal((health.body as { service: string }).service, "rcoding-relay");
  assert.equal((health.body as { database: string }).database, "ok");

  const gatewayHealth = await requestJson(
    address.port,
    "/gw-1234567890abcdef/healthz",
  );
  assert.equal(gatewayHealth.statusCode, 404);
  assert.equal(
    (gatewayHealth.body as { error: string }).error,
    "relay_gateway_not_found",
  );

  const unauthorized = await requestJson(address.port, "/admin/api/summary");
  assert.equal(unauthorized.statusCode, 401);
  const authorized = await requestJson(address.port, "/admin/api/summary", "admin-secret");
  assert.equal(authorized.statusCode, 200);
  assert.equal((authorized.body as { registeredGateways: number }).registeredGateways, 0);
  const analytics = await requestJson(
    address.port,
    "/admin/api/analytics?range=24h",
    "admin-secret",
  );
  assert.equal(analytics.statusCode, 200);
  assert.equal((analytics.body as { points: unknown[] }).points.length, 24);
  const invalidRange = await requestJson(
    address.port,
    "/admin/api/analytics?range=90d",
    "admin-secret",
  );
  assert.equal(invalidRange.statusCode, 400);
  const loginPage = await requestText(address.port, "/admin/login");
  assert.equal(loginPage.statusCode, 200);
  assert.match(loginPage.body, /<body class="login-page">/);
  assert.match(loginPage.body, /id="admin-login-form"/);
  assert.match(loginPage.body, /id="token"/);
  assert.match(loginPage.body, /id="login-message"[^>]+aria-live="polite"/);
  assert.doesNotMatch(loginPage.body, /id="chart-requests"|id="gateways"/);
  const adminPage = await requestText(address.port, "/admin");
  assert.equal(adminPage.statusCode, 200);
  assert.match(adminPage.body, /class="topbar"/);
  assert.match(adminPage.body, /data-view="users"/);
  assert.match(adminPage.body, /id="logout"/);
  assert.match(adminPage.body, /id="theme-toggle"/);
  assert.match(adminPage.body, /id="chart-status"/);
  assert.match(adminPage.body, /id="dist-app"/);
  assert.match(adminPage.body, /90 天/);
  assert.doesNotMatch(adminPage.body, /id="token"|id="admin-login-form"/);
  assert.doesNotMatch(adminPage.body, /create-gateway|创建凭据|Gateway Token/);
  const loginScript = await requestText(address.port, "/admin/login.js");
  assert.equal(loginScript.statusCode, 200);
  assert.match(loginScript.body, /sessionStorage\.setItem\(sessionKey, token\)/);
  assert.match(loginScript.body, /fetch\('\/admin\/api\/summary'/);
  assert.match(loginScript.body, /window\.location\.replace\('\/admin'\)/);
  assert.doesNotMatch(loginScript.body, /analytics\?range=|\/gateways/);
  const adminScript = await requestText(address.port, "/admin/admin.js");
  assert.match(adminScript.body, /30_000/);
  assert.match(adminScript.body, /analytics\?range=/);
  assert.match(adminScript.body, /usage\?range=/);
  assert.match(adminScript.body, /sessionStorage\.removeItem\(SESSION_KEY\)/);
  assert.match(adminScript.body, /window\.location\.replace\('\/admin\/login'\)/);
  assert.doesNotMatch(adminScript.body, /querySelector\('#token'\)|tokenInput/);
  for (const asset of ["/admin/admin-charts.js", "/admin/admin-format.js", "/admin/admin-theme.js", "/admin/admin-usage.js"]) {
    assert.equal((await requestText(address.port, asset)).statusCode, 200, asset);
  }
  const adminStyles = await requestText(address.port, "/admin/admin.css");
  assert.equal(adminStyles.statusCode, 200);
  assert.match(adminStyles.body, /data-resolved-theme="dark"/);
  assert.match(adminStyles.body, /Inter Variable/);
  assert.doesNotMatch(adminStyles.body, /radial-gradient|letter-spacing: -/);
  const font = await requestText(address.port, "/admin/fonts/inter-latin.woff2");
  assert.equal(font.statusCode, 200);
  const icon = await requestText(address.port, "/admin/icon.png");
  assert.equal(icon.statusCode, 200);
  const usage = await requestJson(address.port, "/admin/api/usage?range=30d", "admin-secret");
  assert.equal(usage.statusCode, 200);
  assert.equal((usage.body as { daily: unknown[] }).daily.length, 30);
  const usageInvalid = await requestJson(address.port, "/admin/api/usage?range=1y", "admin-secret");
  assert.equal(usageInvalid.statusCode, 400);
  const reportRejected = await requestJson(address.port, "/relay/reports", undefined, "POST", { version: 1 });
  assert.equal(reportRejected.statusCode, 400);
  const createRejected = await requestJson(
    address.port,
    "/admin/api/gateways",
    "admin-secret",
    "POST",
    { name: "manual" },
  );
  assert.equal(createRejected.statusCode, 405);
  await runtime.close();
});

class EmptyDatabase implements RelaySqlClient, RelaySqlTransaction {
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    _text: string,
  ): Promise<RelaySqlQueryResult<Row>> {
    return { rows: [], rowCount: 0 };
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

async function requestJson(
  port: number,
  requestPath: string,
  token?: string,
  method = "GET",
  body?: unknown,
): Promise<{ statusCode: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const serialized = body === undefined ? undefined : JSON.stringify(body);
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(serialized
          ? {
              "content-type": "application/json",
              "content-length": String(Buffer.byteLength(serialized)),
            }
          : {}),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 0,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      }));
    });
    request.on("error", reject);
    request.end(serialized);
  });
}

async function requestText(
  port: number,
  requestPath: string,
): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: requestPath,
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    request.on("error", reject);
    request.end();
  });
}
