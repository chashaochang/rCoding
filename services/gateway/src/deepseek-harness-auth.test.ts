import test from "node:test";
import assert from "node:assert/strict";
import { DeepSeekHarnessAuth } from "./deepseek-harness-auth.js";
import type { DeepSeekHarnessProviderConfig } from "./provider-config.js";

const provider = { id: "dsh", baseUrl: "http://localhost:3080", authToken: "launch-token" } as DeepSeekHarnessProviderConfig;
test("DSH 以启动 Token 换 Cookie，复用并隔离 Token 和地址", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const auth = new DeepSeekHarnessAuth({ fetch: (async (url, init) => {
    calls.push({ url: String(url), init });
    await new Promise((resolve) => setImmediate(resolve));
    return new Response(null, { status: 303, headers: {
      "set-cookie": "dsh-auth-host=v1.test.signature; Max-Age=3600; Path=/; HttpOnly", location: "./",
    } });
  }) as typeof fetch });
  const results = await Promise.all(Array.from({ length: 10 }, () => auth.cookie(provider)));
  assert.deepEqual(new Set(results), new Set(["dsh-auth-host=v1.test.signature"]));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.url, "http://localhost:3080/?token=launch-token");
  assert.equal(calls[0]?.init?.redirect, "manual");
  await auth.cookie({ ...provider, authToken: "new-token" });
  await auth.cookie({ ...provider, baseUrl: "http://other:3080" });
  assert.equal(calls.length, 3);
});

test("DSH 登录拒绝跳转及无效 Cookie，错误不含 Token", async () => {
  for (const response of [new Response("no", { status: 401 }),
    new Response(null, { status: 302, headers: { location: "https://other.example" } }),
    new Response(null, { status: 303, headers: { "set-cookie": "other=value" } })]) {
    const auth = new DeepSeekHarnessAuth({ fetch: (async () => response) as typeof fetch });
    await assert.rejects(auth.cookie(provider), (error: Error) =>
      /Token|认证/.test(error.message) && !error.message.includes("launch-token"));
  }
});

test("DSH Cookie 失效后至多重新认证一次，无 Token 的 401 提示输入", async () => {
  let exchanges = 0; let apiCalls = 0;
  const auth = new DeepSeekHarnessAuth({ fetch: (async (url, init) => {
    if (String(url).includes("?token=")) {
      exchanges++;
      return new Response(null, { status: 303, headers: {
        "set-cookie": `dsh-auth-host=cookie${exchanges}; Max-Age=3600`,
      } });
    }
    apiCalls++;
    assert.equal(new Headers(init?.headers).get("cookie"), `dsh-auth-host=cookie${exchanges}`);
    return new Response("unauthorized", { status: 401 });
  }) as typeof fetch });
  await assert.rejects(auth.fetch(provider, "/api/session/modelCatalog", { method: "POST" }), /Token/);
  assert.equal(exchanges, 2); assert.equal(apiCalls, 2);
  const anonymous = new DeepSeekHarnessAuth({ fetch: (async () => new Response(null, { status: 401 })) as typeof fetch });
  await assert.rejects(anonymous.fetch({ ...provider, authToken: undefined }, "/api/llm.models"), /Token/);
});
