import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { loadRelayConfig } from "./config.js";
import {
  createEnrollmentRoute,
  resolveEnrollmentSourceAddress,
} from "./enrollment-route.js";
import { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";
import type {
  RelayEnrollmentInput,
  RelayEnrollmentResult,
} from "./registry-store.js";

const VALID_BODY = {
  version: 1,
  installationId: `ri-${"a".repeat(32)}`,
  installationSecret: "s".repeat(43),
  gatewayToken: "t".repeat(43),
  gatewayVersion: "1.4.43",
};

test("Relay 注册限流仅信任本机单层反向代理覆盖的来源地址", () => {
  assert.equal(
    resolveEnrollmentSourceAddress("127.0.0.1", "198.51.100.10"),
    "198.51.100.10",
  );
  assert.equal(
    resolveEnrollmentSourceAddress("::ffff:127.0.0.1", "2001:db8::10"),
    "2001:db8::10",
  );
  assert.equal(
    resolveEnrollmentSourceAddress("203.0.113.7", "198.51.100.10"),
    "203.0.113.7",
  );
  assert.equal(
    resolveEnrollmentSourceAddress(
      "127.0.0.1",
      "198.51.100.10, 203.0.113.7",
    ),
    "127.0.0.1",
  );
  assert.equal(
    resolveEnrollmentSourceAddress("127.0.0.1", "not-an-ip"),
    "127.0.0.1",
  );
});

test("Relay 注册接口自动批准并返回可连接地址", async () => {
  const requests: RelayEnrollmentInput[] = [];
  const route = createEnrollmentRoute({
    config: loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.rcodex.org",
      RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
    }),
    store: {
      enroll: async (input: RelayEnrollmentInput): Promise<RelayEnrollmentResult> => {
        requests.push(input);
        return {
          created: requests.length === 1,
          gateway: gatewayRecord("gw-1234567890abcdef"),
        };
      },
    } as never,
    limiter: new RelayEnrollmentRateLimiter(5, 100),
  });
  const server = http.createServer(async (request, response) => {
    if (!await route(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const first = await postJson(address.port, VALID_BODY);
    assert.equal(first.statusCode, 201);
    assert.deepEqual(first.body, {
      gatewayId: "gw-1234567890abcdef",
      gatewayUrl: "wss://relay.rcodex.org/relay/gateway",
      publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
    });
    const repeated = await postJson(address.port, VALID_BODY);
    assert.equal(repeated.statusCode, 200);
    assert.equal(requests.length, 2);
    assert.equal(JSON.stringify(first.body).includes(VALID_BODY.gatewayToken), false);
  } finally {
    server.close();
  }
});

test("Relay 注册接口拒绝非法、超限、冲突和禁用请求", async () => {
  const errors = [
    "relay_enrollment_identity_conflict",
    "relay_gateway_disabled",
    "relay_gateway_capacity_reached",
  ];
  const route = createEnrollmentRoute({
    config: loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
      RELAY_ENROLLMENT_ATTEMPTS_PER_HOUR: "20",
    }),
    store: {
      enroll: async () => {
        const code = errors.shift();
        throw new Error(code ?? "database_unavailable");
      },
    } as never,
    limiter: new RelayEnrollmentRateLimiter(20, 100),
  });
  const server = http.createServer(async (request, response) => {
    if (!await route(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const invalid = await postJson(address.port, { ...VALID_BODY, version: 2 });
    assert.equal(invalid.statusCode, 400);
    assert.equal((invalid.body as { error: string }).error, "relay_enrollment_invalid");
    assert.equal((await postJson(address.port, VALID_BODY)).statusCode, 409);
    assert.equal((await postJson(address.port, VALID_BODY)).statusCode, 403);
    assert.equal((await postJson(address.port, VALID_BODY)).statusCode, 503);
    assert.equal((await postJson(address.port, VALID_BODY)).statusCode, 503);
    const oversized = await postRaw(address.port, JSON.stringify({
      ...VALID_BODY,
      padding: "x".repeat(9_000),
    }));
    assert.equal(oversized.statusCode, 413);
  } finally {
    server.close();
  }
});

test("Relay 本机控制连接不会把公开访问地址降级为 HTTP", async () => {
  const route = createEnrollmentRoute({
    config: loadRelayConfig({
      RELAY_ADMIN_TOKEN: "admin-secret",
      RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
      RELAY_PUBLIC_GATEWAY_URL: "ws://127.0.0.1:8790/relay/gateway",
      RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
    }),
    store: {
      enroll: async () => ({
        created: true,
        gateway: gatewayRecord("gw-1234567890abcdef"),
      }),
    } as never,
    limiter: new RelayEnrollmentRateLimiter(5, 100),
  });
  const server = http.createServer(async (request, response) => {
    if (!await route(request, response)) response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const response = await postJson(address.port, VALID_BODY);
    assert.equal(response.statusCode, 201);
    assert.deepEqual(response.body, {
      gatewayId: "gw-1234567890abcdef",
      gatewayUrl: "ws://127.0.0.1:8790/relay/gateway",
      publicBaseUrl: "https://relay.example.com/gw-1234567890abcdef",
    });
  } finally {
    server.close();
  }
});

function gatewayRecord(id: string) {
  return {
    id,
    name: "Gateway abcdef",
    createdAt: "2026-09-16T10:00:00.000Z",
    disabled: false,
    lastConnectedAt: null,
    lastActiveAt: null,
    gatewayVersion: "1.4.43",
    requestCount: 0,
    websocketCount: 0,
    bytesFromApp: 0,
    bytesToApp: 0,
    errorCount: 0,
  };
}

async function postJson(port: number, body: unknown) {
  return postRaw(port, JSON.stringify(body));
}

async function postRaw(
  port: number,
  body: string,
): Promise<{ statusCode: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port,
      path: "/relay/enrollments",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(body)),
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({
          statusCode: response.statusCode ?? 0,
          body: text ? JSON.parse(text) : undefined,
        });
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}
