import assert from "node:assert/strict";
import test from "node:test";
import { CodexProviderBoundClient } from "./codex-provider-bound-client.js";
import { CodexProviderServices } from "./codex-provider-services.js";
import type { CodexAppServerClient, JsonRpcNotification } from "./codex-app-server-client.js";
import type { GatewayConfig } from "./config.js";
import type { StoredProviderConfig } from "./provider-config.js";

function fixture() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
  const listeners = new Set<(message: JsonRpcNotification) => void>();
  const router = {
    request: async (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      return { config: { features: { memories: params.providerConfigId === "compatible" } }, data: [] };
    },
    onNotification: (listener: (message: JsonRpcNotification) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  } as unknown as CodexAppServerClient;
  return { calls, listeners, router };
}

test("兼容配置绑定所有记忆与插件 RPC，不落到官方默认实例", async () => {
  const { calls, router } = fixture();
  const client = new CodexProviderBoundClient({} as GatewayConfig, router, "compatible");
  await client.readConfig(); await client.resetMemory(); await client.listPlugins();
  assert.deepEqual(calls.map((item) => item.method), ["config/read", "memory/reset", "plugin/list"]);
  assert(calls.every((item) => item.params.providerConfigId === "compatible"));
});

test("缓存失效通知只发给所属 Provider，退订释放监听器", () => {
  const { router, listeners } = fixture();
  const client = new CodexProviderBoundClient({} as GatewayConfig, router, "compatible");
  let count = 0; const stop = client.onNotification(() => count++);
  for (const id of ["official", "compatible"]) for (const listener of listeners) listener({ method: "skills/changed", params: { providerConfigId: id } });
  assert.equal(count, 1); stop(); assert.equal(listeners.size, 0);
});

test("各 Provider 记忆配置和缓存隔离，配置变更清理订阅，失效ID不回退", async () => {
  const { router, listeners } = fixture();
  let providers = ["official", "compatible"].map((id) => ({ id, displayName: id, type: id === "official" ? "codex" : "openai-compatible", enabled: true,
    baseUrl: "https://example.com/v1", updatedAt: "v1" } as StoredProviderConfig));
  const services = new CodexProviderServices({} as GatewayConfig, router, () => providers);
  const first = services.get("compatible");
  assert.equal((await first.memory.getSettings()).enabled, true);
  assert.equal((await services.get("official").memory.getSettings()).enabled, false);
  assert.equal(services.get("compatible"), first); assert.equal(listeners.size, 2);
  providers = providers.map((p) => ({ ...p, updatedAt: "v2" }));
  assert.notEqual(services.get("compatible"), first); assert.equal(listeners.size, 1);
  providers = []; assert.throws(() => services.get("compatible"), /config_missing/); assert.equal(listeners.size, 0);
});

test("65份Provider仅按需创建服务，重复命中缓存不发RPC", () => {
  const { router, listeners, calls } = fixture();
  const providers = Array.from({ length: 65 }, (_, i) => ({ id: String(i), type: "openai-compatible", enabled: true,
    baseUrl: "https://example.com/v1", updatedAt: "v1" } as StoredProviderConfig));
  const services = new CodexProviderServices({} as GatewayConfig, router, () => providers);
  assert.equal(listeners.size, 0);
  const entries = providers.map((p) => services.get(p.id));
  const started = performance.now();
  for (let i = 0; i < 10000; i++) assert.equal(services.get(String(i % 65)), entries[i % 65]);
  console.info(`[provider-services] 65 providers / 10000 cache lookups: ${(performance.now() - started).toFixed(1)}ms`);
  assert.equal(listeners.size, 65); assert.equal(calls.length, 0);
});
