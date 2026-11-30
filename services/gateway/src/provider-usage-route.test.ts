import assert from "node:assert/strict";
import test from "node:test";
import { ProviderUsageNotFoundError } from "./provider-usage.js";
import {
  resolveProviderUsageRequest,
  type ProviderUsageRouteService,
} from "./provider-usage-route.js";

test("Provider 额度路由按 ID 查询并传递强制刷新参数", async () => {
  const calls: Array<{ id: string; refresh: boolean }> = [];
  const service: ProviderUsageRouteService = {
    async getSnapshot(id, refresh) {
      calls.push({ id, refresh });
      return {
        kind: "unsupported",
        providerId: id,
        providerName: "Provider",
        reason: "not_available",
        fetchedAt: "2026-09-21T00:00:00.000Z",
      };
    },
  };

  const normal = await resolveProviderUsageRequest({
    method: "GET",
    pathname: "/providers/provider%20one/usage",
    searchParams: new URLSearchParams(),
    service,
  });
  const refreshed = await resolveProviderUsageRequest({
    method: "GET",
    pathname: "/providers/provider%20one/usage",
    searchParams: new URLSearchParams("refresh=true"),
    service,
  });

  assert.equal(normal?.status, 200);
  assert.equal(refreshed?.status, 200);
  assert.deepEqual(calls, [
    { id: "provider one", refresh: false },
    { id: "provider one", refresh: true },
  ]);
});

test("Provider 额度路由对不存在项返回稳定 404", async () => {
  const result = await resolveProviderUsageRequest({
    method: "GET",
    pathname: "/providers/missing/usage",
    searchParams: new URLSearchParams(),
    service: {
      async getSnapshot(id) {
        throw new ProviderUsageNotFoundError(id);
      },
    },
  });

  assert.deepEqual(result, {
    status: 404,
    body: { error: "provider_not_found" },
  });
});

test("Provider 额度路由远端失败时返回脱敏 502", async () => {
  const result = await resolveProviderUsageRequest({
    method: "GET",
    pathname: "/providers/main/usage",
    searchParams: new URLSearchParams(),
    service: {
      async getSnapshot() {
        throw new Error("Bearer secret-key from https://private.example");
      },
    },
  });

  assert.equal(result?.status, 502);
  assert.deepEqual(result?.body, {
    error: "provider_usage_failed",
    message: "读取 Provider 额度失败",
  });
  assert.doesNotMatch(JSON.stringify(result), /secret-key|private\.example/);
});

test("Provider 额度路由不接管其他方法和路径", async () => {
  const service: ProviderUsageRouteService = {
    async getSnapshot() {
      throw new Error("不应调用");
    },
  };

  assert.equal(await resolveProviderUsageRequest({
    method: "POST",
    pathname: "/providers/main/usage",
    searchParams: new URLSearchParams(),
    service,
  }), undefined);
  assert.equal(await resolveProviderUsageRequest({
    method: "GET",
    pathname: "/providers/main",
    searchParams: new URLSearchParams(),
    service,
  }), undefined);
});
