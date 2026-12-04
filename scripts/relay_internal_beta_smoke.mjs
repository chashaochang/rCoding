#!/usr/bin/env node

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const requireFromGateway = createRequire(
  path.join(repositoryRoot, "services/gateway/package.json"),
);
const wsPackage = requireFromGateway("ws");
const WebSocket = wsPackage.WebSocket ?? wsPackage;
const { WebSocketServer } = wsPackage;

const { loadRelayConfig } = await import(
  path.join(repositoryRoot, "services/relay/dist/config.js")
);
const { createRelayRuntime } = await import(
  path.join(repositoryRoot, "services/relay/dist/index.js")
);
const { createRelayDatabase } = await import(
  path.join(repositoryRoot, "services/relay/dist/database.js")
);
const { GatewayRelayClient } = await import(
  path.join(repositoryRoot, "services/gateway/dist/relay-client.js")
);
const { GatewayRelayController } = await import(
  path.join(repositoryRoot, "services/gateway/dist/relay-controller.js")
);
const { GatewayRelayEnrollmentClient } = await import(
  path.join(repositoryRoot, "services/gateway/dist/relay-enrollment-client.js")
);
const { GatewayRelayIdentityStore } = await import(
  path.join(repositoryRoot, "services/gateway/dist/relay-identity-store.js")
);
const { GatewayRelayPreferenceStore } = await import(
  path.join(repositoryRoot, "services/gateway/dist/relay-preference-store.js")
);

const adminToken = "relay-smoke-admin-token";
const requestBodySecret = "relay-smoke-body-secret";
const testDatabaseUrl = process.env.RELAY_TEST_DATABASE_URL?.trim();
if (!testDatabaseUrl) {
  throw new Error(
    "RELAY_TEST_DATABASE_URL 必填；Relay 冒烟不提供 JSON 或内存数据库降级。",
  );
}
const capturedLogs = [];
const originalConsole = {
  log: console.log,
  warn: console.warn,
  error: console.error,
};

for (const level of ["log", "warn", "error"]) {
  console[level] = (...args) => {
    capturedLogs.push(args.map((item) => String(item)).join(" "));
    originalConsole[level](...args);
  };
}

let relayRuntime;
let gatewayRelayClient;
let gatewayRelayController;
let loopbackServer;
let loopbackWebSocketServer;
let appSocket;
let consoleSocket;
let adminDatabase;
let databaseSchema;
let gatewayDataDirectory;

try {
  const baseRelayConfig = loadRelayConfig({
    RELAY_ADMIN_TOKEN: adminToken,
    RELAY_PUBLIC_BASE_DOMAIN: "relay.test",
    RELAY_DATABASE_URL: testDatabaseUrl,
    RELAY_HEARTBEAT_INTERVAL_MS: "1000",
    RELAY_HEARTBEAT_TIMEOUT_MS: "5000",
    RELAY_REQUEST_TIMEOUT_MS: "5000",
  });
  adminDatabase = createRelayDatabase({
    connectionString: baseRelayConfig.databaseUrl,
    max: 2,
    ssl: baseRelayConfig.databaseSsl ? { rejectUnauthorized: true } : false,
  });
  await adminDatabase.verifyConnection();
  databaseSchema = `relay_smoke_${randomBytes(8).toString("hex")}`;
  await adminDatabase.query(`CREATE SCHEMA "${databaseSchema}"`);
  const scopedDatabaseUrl = new URL(testDatabaseUrl);
  scopedDatabaseUrl.searchParams.set(
    "options",
    `-c search_path=${databaseSchema}`,
  );
  const relayConfig = loadRelayConfig({
    RELAY_ADMIN_TOKEN: adminToken,
    RELAY_PUBLIC_BASE_DOMAIN: "relay.test",
    RELAY_DATABASE_URL: scopedDatabaseUrl.toString(),
    RELAY_HEARTBEAT_INTERVAL_MS: "1000",
    RELAY_HEARTBEAT_TIMEOUT_MS: "5000",
    RELAY_REQUEST_TIMEOUT_MS: "5000",
  });
  const runtimeRelayConfig = {
    ...relayConfig,
    port: 0,
    publicSummary: { ...relayConfig.publicSummary, port: 0 },
  };
  relayRuntime = await createRelayRuntime(runtimeRelayConfig);
  await relayRuntime.start();
  const relayPort = listeningPort(relayRuntime.server);
  runtimeRelayConfig.publicGatewayUrl = `ws://127.0.0.1:${relayPort}/relay/gateway`;
  runtimeRelayConfig.publicSummary.publicGatewayUrl = runtimeRelayConfig.publicGatewayUrl;

  ({ server: loopbackServer, websocketServer: loopbackWebSocketServer } =
    await createLoopbackGateway());
  const gatewayPort = listeningPort(loopbackServer);
  gatewayDataDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "rcoding-relay-smoke-"),
  );
  const identityStore = new GatewayRelayIdentityStore(
    path.join(gatewayDataDirectory, "relay-identity.json"),
  );
  gatewayRelayController = new GatewayRelayController({
    relayServiceUrl: `ws://127.0.0.1:${relayPort}/relay/gateway`,
    gatewayVersion: "1.4.43",
    preferenceStore: new GatewayRelayPreferenceStore(
      path.join(gatewayDataDirectory, "relay-preference.json"),
    ),
    identityStore,
    enrollmentClient: new GatewayRelayEnrollmentClient(),
    clientFactory: (identity) => {
      gatewayRelayClient = new GatewayRelayClient({
        gatewayPort,
        gatewayVersion: "1.4.43",
        relayUrl: identity.gatewayUrl,
        gatewayId: identity.gatewayId,
        gatewayToken: identity.gatewayToken,
      });
      return gatewayRelayClient;
    },
  });
  await gatewayRelayController.loadPreference();
  await gatewayRelayController.activateAfterGatewayListen();
  assert.equal(relayRuntime.store.list().length, 0);
  const enabledStatus = await gatewayRelayController.setEnabled(true);
  console.log("[smoke] Relay 开启状态", JSON.stringify({
    configured: enabledStatus.configured,
    enabled: enabledStatus.enabled,
    connectionState: enabledStatus.connectionState,
    gatewayId: enabledStatus.gatewayId,
    lastErrorCode: enabledStatus.lastErrorCode,
    registeredGateways: relayRuntime.store.list().length,
    onlineGateways: relayRuntime.connections.size,
  }));
  await waitFor(() => relayRuntime.connections.size === 1, "Gateway 未注册上线");

  const identity = await identityStore.load();
  assert.ok(identity?.gatewayId);
  assert.ok(identity.gatewayUrl);
  assert.ok(identity.publicBaseUrl);
  const gatewayId = identity.gatewayId;
  const gatewayToken = identity.gatewayToken;
  const publicPathPrefix = `/${gatewayId}`;
  assert.equal(identity.publicBaseUrl, `https://relay.test${publicPathPrefix}`);
  const repeatedEnrollment = await requestJson({
    port: relayPort,
    path: "/relay/enrollments",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: 1,
      installationId: identity.installationId,
      installationSecret: identity.installationSecret,
      gatewayToken: identity.gatewayToken,
      gatewayVersion: "1.4.43",
    }),
  });
  assert.equal(repeatedEnrollment.statusCode, 200);
  assert.equal(repeatedEnrollment.body.gatewayId, gatewayId);
  assert.equal(repeatedEnrollment.body.gatewayUrl, identity.gatewayUrl);
  assert.equal(repeatedEnrollment.body.publicBaseUrl, identity.publicBaseUrl);

  const relayHealth = await requestJson({
    port: relayPort,
    path: "/healthz",
  });
  assert.equal(relayHealth.statusCode, 200);
  assert.equal(relayHealth.body.service, "rcoding-relay");

  const gatewayHealth = await requestJson({
    port: relayPort,
    path: `${publicPathPrefix}/healthz`,
  });
  assert.equal(gatewayHealth.statusCode, 200);
  assert.deepEqual(gatewayHealth.body, {
    ok: true,
    source: "loopback-gateway",
  });

  const echo = await requestJson({
    port: relayPort,
    path: `${publicPathPrefix}/echo`,
    method: "POST",
    headers: {
      authorization: "Bearer smoke-app-token",
      "content-type": "text/plain",
    },
    body: requestBodySecret,
    parseJson: false,
  });
  assert.equal(echo.statusCode, 200);
  assert.equal(echo.body, requestBodySecret);

  appSocket = new WebSocket(
    `ws://127.0.0.1:${relayPort}${publicPathPrefix}/ws?token=smoke-app-token`,
  );
  const gatewayPush = waitForMessage(appSocket, "gateway-push:/ws");
  await waitForOpen(appSocket);
  assert.equal(await gatewayPush, "gateway-push:/ws");
  const echoMessage = waitForMessage(appSocket, "gateway-echo:app-message");
  appSocket.send("app-message");
  assert.equal(await echoMessage, "gateway-echo:app-message");

  consoleSocket = new WebSocket(
    `ws://127.0.0.1:${relayPort}${publicPathPrefix}/console-ws?token=smoke-console-token`,
  );
  const consolePush = waitForMessage(
    consoleSocket,
    "gateway-push:/console-ws",
  );
  await waitForOpen(consoleSocket);
  assert.equal(await consolePush, "gateway-push:/console-ws");
  const consoleEcho = waitForMessage(
    consoleSocket,
    "gateway-echo:console-message",
  );
  consoleSocket.send("console-message");
  assert.equal(await consoleEcho, "gateway-echo:console-message");

  const summary = await requestJson({
    port: relayPort,
    path: "/admin/api/summary",
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(summary.statusCode, 200);
  assert.equal(summary.body.registeredGateways, 1);
  assert.equal(summary.body.onlineGateways, 1);

  await relayRuntime.store.flush();
  await relayRuntime.analytics.flush();
  const analytics = await requestJson({
    port: relayPort,
    path: "/admin/api/analytics?range=24h",
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(analytics.statusCode, 200);
  assert.equal(analytics.body.summary.registeredGateways, 1);
  assert.equal(analytics.body.summary.activeToday, 1);
  assert.ok(analytics.body.points.some((point) => point.requestCount >= 2));
  assert.ok(analytics.body.points.some((point) => point.websocketCount >= 2));

  appSocket.close(1000, "smoke_complete");
  await waitForClose(appSocket);
  appSocket = undefined;
  consoleSocket.close(1000, "smoke_complete");
  await waitForClose(consoleSocket);
  consoleSocket = undefined;
  await gatewayRelayController.setEnabled(false);
  const retainedIdentity = await identityStore.load();
  assert.equal(retainedIdentity?.gatewayId, gatewayId);
  assert.equal(relayRuntime.store.list().length, 1);
  gatewayRelayClient = undefined;
  await waitFor(() => relayRuntime.connections.size === 0, "Gateway 未及时离线");

  const offline = await requestJson({
    port: relayPort,
    path: `${publicPathPrefix}/healthz`,
  });
  assert.equal(offline.statusCode, 503);
  assert.equal(offline.body.error, "relay_gateway_offline");

  const disabled = await requestJson({
    port: relayPort,
    path: `/admin/api/gateways/${gatewayId}/disable`,
    method: "POST",
    headers: { authorization: `Bearer ${adminToken}` },
  });
  assert.equal(disabled.statusCode, 200);
  const disabledEnrollment = await requestJson({
    port: relayPort,
    path: "/relay/enrollments",
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      version: 1,
      installationId: identity.installationId,
      installationSecret: identity.installationSecret,
      gatewayToken: identity.gatewayToken,
      gatewayVersion: "1.4.43",
    }),
  });
  assert.equal(disabledEnrollment.statusCode, 403);
  assert.equal(disabledEnrollment.body.error, "relay_gateway_disabled");

  await relayRuntime.close();
  relayRuntime = undefined;
  await closeLoopbackGateway(loopbackWebSocketServer, loopbackServer);
  loopbackWebSocketServer = undefined;
  loopbackServer = undefined;

  const persisted = JSON.stringify((await adminDatabase.query(
    `SELECT id, name, token_hash, installation_id_hash,
            installation_secret_hash, request_count, websocket_count,
            bytes_from_app, bytes_to_app, error_count
     FROM "${databaseSchema}".relay_gateways`,
  )).rows);
  const metricCount = await adminDatabase.query(
    `SELECT COUNT(*)::integer AS count
     FROM "${databaseSchema}".relay_metric_buckets`,
  );
  const activityCount = await adminDatabase.query(
    `SELECT COUNT(*)::integer AS count
     FROM "${databaseSchema}".relay_gateway_activity`,
  );
  assert.ok(Number(metricCount.rows[0]?.count ?? 0) > 0);
  assert.ok(Number(activityCount.rows[0]?.count ?? 0) > 0);
  const logs = capturedLogs.join("\n");
  for (const secret of [
    gatewayToken,
    identity.installationSecret,
    requestBodySecret,
    "smoke-app-token",
    "smoke-console-token",
  ]) {
    assert.doesNotMatch(persisted, new RegExp(escapeRegExp(secret)));
    assert.doesNotMatch(logs, new RegExp(escapeRegExp(secret)));
  }

  console.log("Relay 内测冒烟通过：用户开启、自动注册、幂等、路径 HTTP、App WebSocket、Console WebSocket、关闭保留身份、禁用防绕过、PostgreSQL、趋势统计和敏感信息检查均正常。");
} finally {
  console.log = originalConsole.log;
  console.warn = originalConsole.warn;
  console.error = originalConsole.error;
  if (appSocket && appSocket.readyState < WebSocket.CLOSING) {
    appSocket.terminate();
  }
  if (consoleSocket && consoleSocket.readyState < WebSocket.CLOSING) {
    consoleSocket.terminate();
  }
  await gatewayRelayController?.shutdown().catch(() => undefined);
  await gatewayRelayClient?.stop().catch(() => undefined);
  await relayRuntime?.close().catch(() => undefined);
  if (loopbackWebSocketServer && loopbackServer) {
    await closeLoopbackGateway(loopbackWebSocketServer, loopbackServer).catch(
      () => undefined,
    );
  }
  if (adminDatabase && databaseSchema) {
    await adminDatabase.query(`DROP SCHEMA IF EXISTS "${databaseSchema}" CASCADE`)
      .catch(() => undefined);
  }
  await adminDatabase?.close().catch(() => undefined);
  if (gatewayDataDirectory) {
    await fs.rm(gatewayDataDirectory, { recursive: true, force: true })
      .catch(() => undefined);
  }
}

async function createLoopbackGateway() {
  const websocketServer = new WebSocketServer({ noServer: true });
  const server = http.createServer(async (request, response) => {
    if (request.url === "/healthz") {
      writeJson(response, 200, { ok: true, source: "loopback-gateway" });
      return;
    }
    if (request.url === "/echo" && request.method === "POST") {
      assert.equal(request.headers.authorization, "Bearer smoke-app-token");
      const chunks = [];
      for await (const chunk of request) {
        chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks);
      response.statusCode = 200;
      response.setHeader("content-type", "text/plain; charset=utf-8");
      response.setHeader("content-length", String(body.length));
      response.end(body);
      return;
    }
    writeJson(response, 404, { error: "not_found" });
  });
  server.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url ?? "/", "http://gateway.local")
      .pathname;
    if (pathname !== "/ws" && pathname !== "/console-ws") {
      socket.destroy();
      return;
    }
    websocketServer.handleUpgrade(request, socket, head, (websocket) => {
      websocketServer.emit("connection", websocket, request);
    });
  });
  websocketServer.on("connection", (socket, request) => {
    const pathname = new URL(request.url ?? "/", "http://gateway.local")
      .pathname;
    socket.send(`gateway-push:${pathname}`);
    socket.on("message", (data, isBinary) => {
      if (isBinary) {
        socket.send(data, { binary: true });
        return;
      }
      socket.send(`gateway-echo:${data.toString()}`);
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  return { server, websocketServer };
}

function requestJson({
  port,
  path: requestPath,
  method = "GET",
  headers = {},
  body = "",
  parseJson = true,
}) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: requestPath,
      method,
      headers: {
        ...headers,
        ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}),
      },
    }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({
          statusCode: response.statusCode ?? 0,
          body: parseJson ? JSON.parse(text) : text,
        });
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

function waitForOpen(socket) {
  if (socket.readyState === WebSocket.OPEN) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("App WebSocket 建立超时")), 5000);
    socket.once("open", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

function waitForMessage(socket, expected) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`未收到 WebSocket 消息: ${expected}`)),
      5000,
    );
    const onMessage = (data) => {
      const message = data.toString();
      if (message !== expected) {
        return;
      }
      clearTimeout(timer);
      socket.off("message", onMessage);
      resolve(message);
    };
    socket.on("message", onMessage);
  });
}

function waitForClose(socket) {
  if (socket.readyState === WebSocket.CLOSED) {
    return Promise.resolve();
  }
  return new Promise((resolve) => socket.once("close", resolve));
}

async function waitFor(predicate, message) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(message);
}

function listeningPort(server) {
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

function writeJson(response, statusCode, body) {
  const serialized = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(serialized.length));
  response.end(serialized);
}

async function closeLoopbackGateway(websocketServer, server) {
  for (const socket of websocketServer.clients) {
    socket.terminate();
  }
  await new Promise((resolve) => websocketServer.close(() => resolve()));
  await new Promise((resolve) => server.close(() => resolve()));
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
