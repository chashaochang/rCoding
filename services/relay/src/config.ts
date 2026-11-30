export interface RelayConfig {
  host: string;
  port: number;
  publicBaseDomain: string;
  publicGatewayUrl: string;
  adminToken: string;
  databaseUrl: string;
  databasePoolMax: number;
  databaseSsl: boolean;
  maxRegisteredGateways: number;
  maxOnlineGateways: number;
  maxAppWebSockets: number;
  maxAppWebSocketsPerGateway: number;
  maxInFlightRequests: number;
  maxInFlightRequestsPerGateway: number;
  maxRequestBodyBytes: number;
  maxFrameBytes: number;
  maxBufferedBytes: number;
  requestTimeoutMs: number;
  heartbeatIntervalMs: number;
  heartbeatTimeoutMs: number;
  enrollmentBodyBytes: number;
  enrollmentAttemptsPerHour: number;
  enrollmentMaxSources: number;
  requireE2ee: boolean;
  publicSummary: RelayPublicConfigSummary;
}

export interface RelayPublicConfigSummary {
  host: string;
  port: number;
  publicBaseDomain: string;
  publicGatewayUrl: string;
  maxRegisteredGateways: number;
  maxOnlineGateways: number;
  maxAppWebSockets: number;
  maxAppWebSocketsPerGateway: number;
  maxInFlightRequests: number;
  maxInFlightRequestsPerGateway: number;
  maxRequestBodyBytes: number;
  requestTimeoutMs: number;
  enrollmentAttemptsPerHour: number;
  requireE2ee: boolean;
}

function requiredSecret(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value || value.length < 12) {
    throw new Error(`${key} must contain at least 12 characters`);
  }
  return value;
}

function positiveInteger(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
): number {
  const raw = env[key]?.trim();
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${key} must be a positive integer`);
  }
  return parsed;
}

function normalizeBaseDomain(value: string | undefined): string {
  const normalized = value?.trim().replace(/\.$/, "").toLowerCase();
  if (
    !normalized
    || normalized.includes("://")
    || normalized.includes("/")
    || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(normalized)
  ) {
    throw new Error("RELAY_PUBLIC_BASE_DOMAIN must be a DNS domain without protocol or path");
  }
  return normalized;
}

function normalizePublicGatewayUrl(
  value: string | undefined,
  publicBaseDomain: string,
): string {
  const raw = value?.trim() || `wss://${publicBaseDomain}/relay/gateway`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("RELAY_PUBLIC_GATEWAY_URL must be a valid WebSocket URL");
  }
  const loopback = ["127.0.0.1", "localhost", "::1"].includes(
    parsed.hostname.toLowerCase(),
  );
  if (
    !new Set(["ws:", "wss:"]).has(parsed.protocol)
    || (parsed.protocol === "ws:" && !loopback)
    || parsed.pathname !== "/relay/gateway"
    || parsed.search
    || parsed.hash
    || parsed.username
    || parsed.password
  ) {
    throw new Error(
      "RELAY_PUBLIC_GATEWAY_URL must use wss:// and /relay/gateway; ws:// is loopback-only",
    );
  }
  return parsed.toString();
}

function parseDatabaseConfig(env: NodeJS.ProcessEnv): {
  databaseUrl: string;
  databasePoolMax: number;
  databaseSsl: boolean;
} {
  const databaseUrl = env.RELAY_DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("RELAY_DATABASE_URL is required");
  }
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("RELAY_DATABASE_URL must be a valid PostgreSQL URL");
  }
  if (!new Set(["postgres:", "postgresql:"]).has(parsed.protocol)) {
    throw new Error("RELAY_DATABASE_URL must use postgres or postgresql protocol");
  }
  const databaseHost = parsed.hostname.toLowerCase();
  const loopbackDatabase = ["127.0.0.1", "localhost", "::1"].includes(databaseHost);
  const sslSetting = env.RELAY_DATABASE_SSL?.trim().toLowerCase();
  if (sslSetting && !["true", "false"].includes(sslSetting)) {
    throw new Error("RELAY_DATABASE_SSL must be true or false");
  }
  const databaseSsl = sslSetting ? sslSetting === "true" : !loopbackDatabase;
  if (!loopbackDatabase && !databaseSsl) {
    throw new Error("RELAY_DATABASE_SSL must be enabled for non-loopback PostgreSQL");
  }
  return {
    databaseUrl,
    databasePoolMax: positiveInteger(env, "RELAY_DATABASE_POOL_MAX", 10),
    databaseSsl,
  };
}

export function loadRelayConfig(
  env: NodeJS.ProcessEnv = process.env,
): RelayConfig {
  const host = env.RELAY_HOST?.trim() || "127.0.0.1";
  const port = positiveInteger(env, "RELAY_PORT", 8790);
  if (port > 65_535) {
    throw new Error("RELAY_PORT must be a valid TCP port");
  }

  const publicBaseDomain = normalizeBaseDomain(
    env.RELAY_PUBLIC_BASE_DOMAIN,
  );
  const publicGatewayUrl = normalizePublicGatewayUrl(
    env.RELAY_PUBLIC_GATEWAY_URL,
    publicBaseDomain,
  );
  const maxRegisteredGateways = positiveInteger(
    env,
    "RELAY_MAX_REGISTERED_GATEWAYS",
    100,
  );
  const maxOnlineGateways = positiveInteger(
    env,
    "RELAY_MAX_ONLINE_GATEWAYS",
    50,
  );
  const maxAppWebSockets = positiveInteger(
    env,
    "RELAY_MAX_APP_WEBSOCKETS",
    100,
  );
  const maxRequestBodyBytes = positiveInteger(
    env,
    "RELAY_MAX_REQUEST_BODY_BYTES",
    20 * 1024 * 1024,
  );
  const maxAppWebSocketsPerGateway = positiveInteger(
    env,
    "RELAY_MAX_APP_WEBSOCKETS_PER_GATEWAY",
    5,
  );
  const maxInFlightRequests = positiveInteger(
    env,
    "RELAY_MAX_IN_FLIGHT_REQUESTS",
    500,
  );
  const maxInFlightRequestsPerGateway = positiveInteger(
    env,
    "RELAY_MAX_IN_FLIGHT_REQUESTS_PER_GATEWAY",
    20,
  );
  const requestTimeoutMs = positiveInteger(
    env,
    "RELAY_REQUEST_TIMEOUT_MS",
    30_000,
  );
  const enrollmentAttemptsPerHour = positiveInteger(
    env,
    "RELAY_ENROLLMENT_ATTEMPTS_PER_HOUR",
    5,
  );
  const requireE2eeSetting = env.RELAY_REQUIRE_E2EE?.trim().toLowerCase();
  if (requireE2eeSetting && !["true", "false"].includes(requireE2eeSetting)) {
    throw new Error("RELAY_REQUIRE_E2EE must be true or false");
  }
  const requireE2ee = requireE2eeSetting ? requireE2eeSetting === "true" : true;
  const database = parseDatabaseConfig(env);

  const publicSummary: RelayPublicConfigSummary = {
    host,
    port,
    publicBaseDomain,
    publicGatewayUrl,
    maxRegisteredGateways,
    maxOnlineGateways,
    maxAppWebSockets,
    maxAppWebSocketsPerGateway,
    maxInFlightRequests,
    maxInFlightRequestsPerGateway,
    maxRequestBodyBytes,
    requestTimeoutMs,
    enrollmentAttemptsPerHour,
    requireE2ee,
  };

  return {
    host,
    port,
    publicBaseDomain,
    publicGatewayUrl,
    adminToken: requiredSecret(env, "RELAY_ADMIN_TOKEN"),
    ...database,
    maxRegisteredGateways,
    maxOnlineGateways,
    maxAppWebSockets,
    maxAppWebSocketsPerGateway,
    maxInFlightRequests,
    maxInFlightRequestsPerGateway,
    maxRequestBodyBytes,
    maxFrameBytes: positiveInteger(
      env,
      "RELAY_MAX_FRAME_BYTES",
      28 * 1024 * 1024,
    ),
    maxBufferedBytes: positiveInteger(
      env,
      "RELAY_MAX_BUFFERED_BYTES",
      8 * 1024 * 1024,
    ),
    requestTimeoutMs,
    heartbeatIntervalMs: positiveInteger(
      env,
      "RELAY_HEARTBEAT_INTERVAL_MS",
      20_000,
    ),
    heartbeatTimeoutMs: positiveInteger(
      env,
      "RELAY_HEARTBEAT_TIMEOUT_MS",
      60_000,
    ),
    enrollmentBodyBytes: positiveInteger(
      env,
      "RELAY_ENROLLMENT_BODY_BYTES",
      8 * 1024,
    ),
    enrollmentAttemptsPerHour,
    enrollmentMaxSources: positiveInteger(
      env,
      "RELAY_ENROLLMENT_MAX_SOURCES",
      2_000,
    ),
    requireE2ee,
    publicSummary,
  };
}
