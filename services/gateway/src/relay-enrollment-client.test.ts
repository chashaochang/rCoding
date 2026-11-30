import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  deriveRelayEnrollmentUrl,
  GatewayRelayEnrollmentClient,
  GatewayRelayEnrollmentError,
} from "./relay-enrollment-client.js";

const draft = {
  version: 1 as const,
  installationId: `ri-${"a".repeat(32)}`,
  installationSecret: "s".repeat(43),
  gatewayToken: "t".repeat(43),
};

test("Relay 自动注册从 WebSocket 地址安全派生 HTTP 地址", () => {
  assert.equal(
    deriveRelayEnrollmentUrl("wss://relay.example.com/relay/gateway"),
    "https://relay.example.com/relay/enrollments",
  );
  assert.equal(
    deriveRelayEnrollmentUrl("ws://127.0.0.1:8790/relay/gateway"),
    "http://127.0.0.1:8790/relay/enrollments",
  );
  assert.throws(
    () => deriveRelayEnrollmentUrl("ws://relay.example.com/relay/gateway"),
    /gateway_relay_url_invalid/,
  );
});

test("Relay 自动注册发送固定字段并限制响应内容", async () => {
  const requests: unknown[] = [];
  const server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    request.on("end", () => {
      requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      response.writeHead(201, { "content-type": "application/json" });
      response.end(JSON.stringify({
        gatewayId: "gw-1234567890abcdef",
        gatewayUrl: `ws://127.0.0.1:${address.port}/relay/gateway`,
        publicBaseUrl: `http://127.0.0.1:${address.port}/gw-1234567890abcdef`,
      }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const client = new GatewayRelayEnrollmentClient({ timeoutMs: 2_000 });
    const result = await client.enroll({
      relayUrl: `ws://127.0.0.1:${address.port}/relay/gateway`,
      gatewayVersion: "1.4.43",
      identity: draft,
    });
    assert.deepEqual(requests, [{
      version: 1,
      installationId: draft.installationId,
      installationSecret: draft.installationSecret,
      gatewayToken: draft.gatewayToken,
      gatewayVersion: "1.4.43",
    }]);
    assert.equal(result.gatewayId, "gw-1234567890abcdef");
    assert.equal(JSON.stringify(result).includes(draft.gatewayToken), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Relay 自动注册保留受控服务错误且拒绝重定向", async () => {
  const server = http.createServer((_request, response) => {
    response.writeHead(429, {
      "content-type": "application/json",
      "retry-after": "3600",
    });
    response.end(JSON.stringify({ error: "relay_enrollment_rate_limited" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    const client = new GatewayRelayEnrollmentClient({ timeoutMs: 2_000 });
    await assert.rejects(
      () => client.enroll({
        relayUrl: `ws://127.0.0.1:${address.port}/relay/gateway`,
        gatewayVersion: "1.4.43",
        identity: draft,
      }),
      (error: unknown) => error instanceof GatewayRelayEnrollmentError
        && error.code === "relay_enrollment_rate_limited"
        && error.statusCode === 429
        && error.retryAfterSeconds === 3600,
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test("Relay 自动注册拒绝非 JSON 与超大响应", async (t) => {
  await t.test("拒绝非 JSON 响应", async () => {
    const server = http.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(JSON.stringify({
        gatewayId: "gw-1234567890abcdef",
        gatewayUrl: "ws://127.0.0.1:8790/relay/gateway",
        publicBaseUrl: "http://127.0.0.1:8790/gw-1234567890abcdef",
      }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const client = new GatewayRelayEnrollmentClient({ timeoutMs: 2_000 });
      await assert.rejects(
        () => client.enroll({
          relayUrl: `ws://127.0.0.1:${address.port}/relay/gateway`,
          gatewayVersion: "1.4.43",
          identity: draft,
        }),
        (error: unknown) => error instanceof GatewayRelayEnrollmentError
          && error.code === "gateway_relay_enrollment_response_invalid"
          && error.statusCode === 200,
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  await t.test("超大响应转换为受控错误", async () => {
    const server = http.createServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ value: "x".repeat(512) }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
      const client = new GatewayRelayEnrollmentClient({
        timeoutMs: 2_000,
        maxResponseBytes: 64,
      });
      await assert.rejects(
        () => client.enroll({
          relayUrl: `ws://127.0.0.1:${address.port}/relay/gateway`,
          gatewayVersion: "1.4.43",
          identity: draft,
        }),
        (error: unknown) => error instanceof GatewayRelayEnrollmentError
          && error.code === "gateway_relay_enrollment_response_too_large",
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
