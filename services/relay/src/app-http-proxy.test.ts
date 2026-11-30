import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import {
  createAppHttpProxy,
  isRelayE2eeAllowedHttpPath,
  rewriteGatewayLocation,
  sanitizeRelayHeaders,
} from "./app-http-proxy.js";
import { loadRelayConfig } from "./config.js";

test("Relay HTTP 路径入口过滤代理头并剥离 Gateway ID", async () => {
  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  const forwarded: Array<Record<string, unknown>> = [];
  const proxy = createAppHttpProxy(config, {
    forwardHttp: async (gatewayId: string, input: unknown) => {
      forwarded.push({ gatewayId, input });
      return {
        statusCode: 302,
        headers: {
          "content-type": "application/json",
          connection: "close",
          location: "/console",
        },
        body: Buffer.from('{"ok":true}'),
      };
    },
  } as never);
  const server = http.createServer(async (request, response) => {
    if (!await proxy(request, response)) {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const result = await new Promise<{
    statusCode: number;
    body: string;
    location: string | undefined;
    requestId: string | undefined;
  }>((resolve, reject) => {
    const request = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: "/gw-1234567890abcdef/healthz?check=1",
      method: "POST",
      headers: {
        host: "relay.example.com",
        authorization: "Bearer secret",
        "x-forwarded-for": "attacker",
        "x-rcodex-relay": "spoofed",
        "x-request-id": "app-request-0001",
        "content-type": "application/json",
      },
    }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 0,
        body: Buffer.concat(chunks).toString(),
        location: response.headers.location,
        requestId: response.headers["x-request-id"] as string | undefined,
      }));
    });
    request.on("error", reject);
    request.end("{}");
  });
  server.close();

  assert.deepEqual(result, {
    statusCode: 302,
    body: '{"ok":true}',
    location: "/gw-1234567890abcdef/console",
    requestId: "app-request-0001",
  });
  assert.equal(forwarded[0]?.gatewayId, "gw-1234567890abcdef");
  assert.deepEqual(forwarded[0]?.input, {
    method: "POST",
    path: "/healthz?check=1",
    headers: {
      authorization: "Bearer secret",
      "content-type": "application/json",
      "content-length": "2",
      "x-forwarded-proto": "https",
      "x-forwarded-host": "relay.example.com",
      "x-forwarded-prefix": "/gw-1234567890abcdef",
      "x-forwarded-for": "127.0.0.1",
      "x-request-id": "app-request-0001",
      "x-rcodex-relay": "1",
    },
    body: Buffer.from("{}"),
  });
  assert.equal(result.requestId, "app-request-0001");
});

test("Relay HTTP 只改写 Gateway 站内绝对跳转", () => {
  const prefix = "/gw-1234567890abcdef";
  assert.equal(rewriteGatewayLocation("/console", prefix), `${prefix}/console`);
  assert.equal(rewriteGatewayLocation("/?next=/console", prefix), `${prefix}/?next=/console`);
  assert.equal(rewriteGatewayLocation(prefix, prefix), prefix);
  assert.equal(rewriteGatewayLocation(`${prefix}/console`, prefix), `${prefix}/console`);
  assert.equal(rewriteGatewayLocation("console", prefix), "console");
  assert.equal(rewriteGatewayLocation("//cdn.example.com/app.js", prefix), "//cdn.example.com/app.js");
  assert.equal(
    rewriteGatewayLocation("https://example.com/console", prefix),
    "https://example.com/console",
  );
});

test("Relay HTTP 头部过滤 Host、连接和转发来源", () => {
  assert.deepEqual(sanitizeRelayHeaders({
    host: "secret.internal",
    connection: "upgrade",
    forwarded: "for=attacker",
    "x-forwarded-proto": "http",
    authorization: "Bearer token",
  }), { authorization: "Bearer token" });
});

test("Relay 只信任本机反向代理写入的客户端地址", async () => {
  const { resolveClientAddress, resolveRequestId } = await import("./relay-forwarding.js");
  assert.equal(resolveClientAddress("203.0.113.9", "198.51.100.1"), "203.0.113.9");
  assert.equal(resolveClientAddress("::ffff:127.0.0.1", "spoof, 198.51.100.1"), "198.51.100.1");
  assert.equal(resolveClientAddress("127.0.0.1", "not-an-ip"), "127.0.0.1");
  assert.notEqual(resolveRequestId("abc"), "abc");
  assert.equal(resolveRequestId("req-12345678"), "req-12345678");
  assert.equal(resolveRequestId("bad id with space").length, 36);
});

test("Relay 默认严格模式拦截明文业务 HTTP 请求并放行 E2EE 通道与静态壳", async () => {
  assert.equal(isRelayE2eeAllowedHttpPath("/healthz"), true);
  assert.equal(isRelayE2eeAllowedHttpPath("/e2ee/handshake"), true);
  assert.equal(isRelayE2eeAllowedHttpPath("/e2ee/rpc"), true);
  assert.equal(isRelayE2eeAllowedHttpPath("/console/index.html"), true);
  assert.equal(isRelayE2eeAllowedHttpPath("/sessions"), false);
  assert.equal(isRelayE2eeAllowedHttpPath("/console-api/overview"), false);

  const config = loadRelayConfig({
    RELAY_ADMIN_TOKEN: "admin-secret",
    RELAY_PUBLIC_BASE_DOMAIN: "relay.example.com",
    RELAY_DATABASE_URL: "postgresql://relay:secret@127.0.0.1/relay",
  });
  let forwardCalls = 0;
  const proxy = createAppHttpProxy(config, {
    forwardHttp: async () => {
      forwardCalls += 1;
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        body: Buffer.from('{"ok":true}'),
      };
    },
  } as never);
  const server = http.createServer(async (request, response) => {
    if (!await proxy(request, response)) {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");

  const sendReq = (reqPath: string, method = "GET") => new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1",
      port: address.port,
      path: reqPath,
      method,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => resolve({
        statusCode: res.statusCode ?? 0,
        body: Buffer.concat(chunks).toString("utf8"),
      }));
    });
    req.on("error", reject);
    req.end();
  });

  try {
    const blockedApi = await sendReq("/gw-1234567890abcdef/sessions?limit=10");
    assert.equal(blockedApi.statusCode, 426);
    assert.equal(JSON.parse(blockedApi.body).error, "relay_e2ee_required");

    const blockedConsoleApi = await sendReq("/gw-1234567890abcdef/console-api/overview");
    assert.equal(blockedConsoleApi.statusCode, 426);
    assert.equal(forwardCalls, 0);

    const allowedRpc = await sendReq("/gw-1234567890abcdef/e2ee/rpc", "POST");
    assert.equal(allowedRpc.statusCode, 200);
    const allowedHandshake = await sendReq("/gw-1234567890abcdef/e2ee/handshake", "POST");
    assert.equal(allowedHandshake.statusCode, 200);
    assert.equal(forwardCalls, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
