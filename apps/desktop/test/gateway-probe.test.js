import assert from "node:assert/strict";
import test from "node:test";
import {
  GatewayConnectionError,
  probeGateway,
} from "../src/gateway-probe.js";

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("健康检查返回规范化的 Gateway 信息", async () => {
  const calls = [];
  const result = await probeGateway("http://127.0.0.1:8787", {
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return jsonResponse({
        ok: true,
        gatewayName: "Home Gateway",
        gatewayVersion: "1.5.1-beta.1",
        timestamp: "2026-08-27T00:00:00.000Z",
      });
    },
  });

  assert.deepEqual(result, {
    origin: "http://127.0.0.1:8787",
    gatewayName: "Home Gateway",
    gatewayVersion: "1.5.1-beta.1",
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:8787/healthz");
  assert.equal(calls[0].options.headers.accept, "application/json");
  assert.ok(calls[0].options.signal instanceof AbortSignal);
});

test("健康检查忽略异常或缺失的 Gateway 版本", async () => {
  for (const gatewayVersion of [undefined, "../invalid", "v".repeat(81)]) {
    const result = await probeGateway("http://127.0.0.1:8787", {
      fetchImpl: async () => jsonResponse({
        ok: true,
        gatewayName: "Home Gateway",
        gatewayVersion,
      }),
    });

    assert.deepEqual(result, {
      origin: "http://127.0.0.1:8787",
      gatewayName: "Home Gateway",
    });
  }
});

test("HTTP 错误和非 Gateway 响应使用稳定错误码", async () => {
  await assert.rejects(
    () => probeGateway("http://127.0.0.1:8787", {
      fetchImpl: async () => jsonResponse({ ok: false }, 503),
    }),
    (error) => error instanceof GatewayConnectionError
      && error.code === "http_error"
      && error.status === 503,
  );

  await assert.rejects(
    () => probeGateway("http://127.0.0.1:8787", {
      fetchImpl: async () => jsonResponse({ ok: true }),
    }),
    (error) => error instanceof GatewayConnectionError
      && error.code === "invalid_gateway",
  );
});

test("网络错误会映射为可展示的稳定错误码", async () => {
  const cases = [
    [{ name: "AbortError" }, "timeout"],
    [{ cause: { code: "ENOTFOUND" } }, "dns_error"],
    [{ cause: { code: "ECONNREFUSED" } }, "connection_refused"],
    [{ cause: { code: "DEPTH_ZERO_SELF_SIGNED_CERT" } }, "certificate_error"],
    [{ message: "socket closed" }, "network_error"],
  ];

  for (const [source, expectedCode] of cases) {
    await assert.rejects(
      () => probeGateway("https://gateway.example.com", {
        fetchImpl: async () => {
          throw Object.assign(new Error("request failed"), source);
        },
      }),
      (error) => error instanceof GatewayConnectionError
        && error.code === expectedCode
        && !error.message.includes("token"),
      expectedCode,
    );
  }
});
