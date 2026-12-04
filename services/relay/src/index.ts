import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAdminRoute } from "./admin-route.js";
import { RelayAnalyticsQuery } from "./analytics-query.js";
import { RelayAnalyticsStore } from "./analytics-store.js";
import { createAppHttpProxy } from "./app-http-proxy.js";
import { AppWebSocketEndpoint } from "./app-websocket.js";
import { loadRelayConfig, type RelayConfig } from "./config.js";
import { GatewayConnectionRegistry } from "./connection-registry.js";
import {
  createRelayDatabase,
  type RelaySqlClient,
} from "./database.js";
import { runRelayDatabaseMigrations } from "./database-migrations.js";
import { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";
import { createEnrollmentRoute } from "./enrollment-route.js";
import { GatewayWebSocketEndpoint } from "./gateway-websocket.js";
import { RelayRouter } from "./relay-router.js";
import { RelayRegistryStore } from "./registry-store.js";
import { RelayUsageQuery } from "./usage-query.js";
import { createUsageRoute } from "./usage-route.js";
import { RelayUsageStore } from "./usage-store.js";

export interface RelayRuntime {
  server: http.Server;
  store: RelayRegistryStore;
  connections: GatewayConnectionRegistry;
  router: RelayRouter;
  analytics: RelayAnalyticsStore;
  start(): Promise<void>;
  close(): Promise<void>;
}

export interface RelayRuntimeDependencies {
  database?: RelaySqlClient;
}

export async function createRelayRuntime(
  config: RelayConfig,
  dependencies: RelayRuntimeDependencies = {},
): Promise<RelayRuntime> {
  const startedAt = new Date();
  const database = dependencies.database ?? createRelayDatabase({
    connectionString: config.databaseUrl,
    max: config.databasePoolMax,
    ssl: config.databaseSsl ? { rejectUnauthorized: true } : false,
  });
  try {
    await database.verifyConnection();
    await runRelayDatabaseMigrations(database);
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
  const store = new RelayRegistryStore(database, config.maxRegisteredGateways);
  try {
    await store.load();
  } catch (error) {
    await database.close().catch(() => undefined);
    throw error;
  }
  const analytics = new RelayAnalyticsStore(database, {
    maxPendingGatewayUpdates: config.maxRegisteredGateways,
  });
  const analyticsQuery = new RelayAnalyticsQuery(database);
  const connections = new GatewayConnectionRegistry(
    store,
    config.maxOnlineGateways,
    analytics,
  );
  const router = new RelayRouter(config, connections, store, analytics);
  const gatewayWebSocket = new GatewayWebSocketEndpoint(
    config,
    connections,
    router,
    analytics,
  );
  const appWebSocket = new AppWebSocketEndpoint(config, router);
  const appHttpProxy = createAppHttpProxy(config, router);
  const enrollmentRoute = createEnrollmentRoute({
    config,
    store,
    limiter: new RelayEnrollmentRateLimiter(
      config.enrollmentAttemptsPerHour,
      config.enrollmentMaxSources,
    ),
  });
  const usageRoute = createUsageRoute({ store: new RelayUsageStore(database) });
  const adminRoute = createAdminRoute({
    config,
    store,
    connections,
    router,
    analyticsQuery,
    usageQuery: new RelayUsageQuery(database),
    startedAt,
  });

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://relay.local");
    if (await enrollmentRoute(request, response)) {
      return;
    }
    if (await usageRoute(request, response)) {
      return;
    }
    if (request.method === "GET" && url.pathname === "/healthz") {
      writeJson(response, 200, {
        ok: true,
        service: "rcoding-relay",
        database: "ok",
        analytics: analytics.health.ok ? "ok" : "degraded",
        onlineGateways: connections.size,
      });
      return;
    }
    if (await adminRoute(request, response)) {
      return;
    }
    if (await appHttpProxy(request, response)) {
      return;
    }
    writeJson(response, 404, { error: "not_found" });
  });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url ?? "/", "http://relay.local");
    if (url.pathname === "/relay/gateway") {
      gatewayWebSocket.handleUpgrade(request, socket, head);
      return;
    }
    if (appWebSocket.handleUpgrade(request, socket, head)) {
      return;
    }
    socket.destroy();
  });

  return {
    server,
    store,
    connections,
    router,
    analytics,
    start: () => new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", reject);
        gatewayWebSocket.startHeartbeat();
        resolve();
      });
    }),
    close: async () => {
      gatewayWebSocket.close();
      appWebSocket.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      let flushError: unknown;
      try {
        await Promise.all([store.flush(), analytics.flush()]);
      } catch (error) {
        flushError = error;
      } finally {
        await database.close();
      }
      if (flushError) {
        throw flushError;
      }
    },
  };
}

function writeJson(response: http.ServerResponse, statusCode: number, body: unknown): void {
  const serialized = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(serialized.length));
  response.end(serialized);
}

async function main(): Promise<void> {
  const config = loadRelayConfig();
  const runtime = await createRelayRuntime(config);
  await runtime.start();
  console.log(`[relay] listening on http://${config.host}:${config.port}`);
  console.log(`[relay] public domain ${config.publicBaseDomain}`);
  const shutdown = async () => {
    process.removeListener("SIGINT", shutdown);
    process.removeListener("SIGTERM", shutdown);
    await runtime.close();
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (entryPath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error("[relay] startup failed:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
