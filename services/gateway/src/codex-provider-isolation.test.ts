import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayPersistence } from "./persistence.js";
import { isProviderRuntimeEnabled } from "./provider-config.js";
import { SessionProviderResolver } from "./session-provider-resolver.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

function context() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rcoding-official-isolation-"));
  const service = new UnifiedProviderConfigService(new GatewayPersistence(directory));
  return { service, resolver: new SessionProviderResolver(service),
    cleanup: () => rmSync(directory, { recursive: true, force: true }) };
}

test("官方 Codex 默认启用且不要求第三方地址或密钥", () => {
  const c = context();
  try {
    const official = c.service.create({ type: "codex", displayName: "Codex 官方" });
    assert.equal(official.enabled, true);
    assert.equal(official.requiresApiKey, false);
    assert.equal(official.hasApiKey, false);
    assert.equal(official.baseUrl, "");
    const stored = c.service.getStoredSnapshot(official.id)!;
    assert.equal(isProviderRuntimeEnabled(stored), true);
    assert.equal("providerName" in stored && stored.providerName, "openai");
  } finally { c.cleanup(); }
});

test("官方 Codex 不接受第三方端点和密钥，兼容 Provider 不能占用 openai 标识", () => {
  const c = context();
  try {
    assert.throws(() => c.service.create({ type: "codex", baseUrl: "https://proxy.example/v1" }),
      /official_codex_custom_endpoint_unsupported/);
    assert.throws(() => c.service.create({ type: "codex", apiKey: "not-an-official-login" }),
      /official_codex_custom_endpoint_unsupported/);
    assert.throws(() => c.service.create({ type: "openai-compatible", providerName: "openai",
      baseUrl: "https://proxy.example/v1" }), /provider_name_reserved/);
  } finally { c.cleanup(); }
});

test("显式失效 Provider ID 不自动切换，未绑定旧请求仍可使用已有兼容默认", () => {
  const c = context();
  try {
    const compatible = c.service.create({ type: "openai-compatible", providerName: "compatible",
      baseUrl: "https://proxy.example/v1" });
    assert.equal(c.resolver.resolveForStart({ provider: "codex" }).config.id, compatible.id);
    assert.throws(() => c.resolver.resolveForStart({ provider: "codex", providerConfigId: "deleted-id" }),
      /session_provider_config_missing/);
    assert.throws(() => c.resolver.resolveForExistingSession({ provider: "codex", providerConfigId: "deleted-id" }),
      /session_provider_config_missing/);
    assert.equal(c.resolver.resolveForExistingSession({ provider: "codex", providerConfigId: compatible.id }).config.id,
      compatible.id);
  } finally { c.cleanup(); }
});

test("官方初始化幂等并追加到兼容项之后，不抢占默认选择", () => {
  const c = context();
  try {
    const compatible = c.service.create({ type: "openai-compatible", providerName: "compatible",
      baseUrl: "https://proxy.example/v1" });
    const first = c.service.ensureOfficialCodexProvider();
    const second = c.service.ensureOfficialCodexProvider();
    assert.equal(first.id, second.id);
    assert.equal(c.service.list().length, 2);
    assert.equal(c.resolver.resolveForStart({ provider: "codex" }).config.id, compatible.id);
    assert.equal(c.resolver.resolveForStart({ provider: "codex", providerConfigId: first.id }).config.id, first.id);
  } finally { c.cleanup(); }
});

test("旧六十四份兼容配置满额时仍可幂等追加官方项并保留全部绑定", () => {
  const c = context();
  try {
    const compatible = Array.from({ length: 64 }, (_, index) => c.service.create({
      type: "openai-compatible", providerName: `compatible_${index}`,
      baseUrl: "https://proxy.example/v1", apiKey: `test-key-${index}`,
      models: [`model-${index}`],
    }));
    const snapshots = compatible.map((item) => c.service.getStoredSnapshot(item.id));
    const official = c.service.ensureOfficialCodexProvider();
    assert.equal(c.service.ensureOfficialCodexProvider().id, official.id);
    assert.equal(c.service.list().length, 65);
    assert.equal(c.service.list().at(-1)?.id, official.id);
    assert.deepEqual(compatible.map((item) => c.service.getStoredSnapshot(item.id)), snapshots);
    assert.equal(c.resolver.resolveForStart({ provider: "codex" }).config.id, compatible[0].id);
    assert.equal(c.resolver.resolveForStart({ provider: "codex", providerConfigId: official.id }).config.id,
      official.id);
    assert.throws(() => c.service.create({ type: "codex" }), /provider_limit_reached/);
    assert.throws(() => c.service.create({ type: "pi-agent" }), /provider_limit_reached/);
    c.service.delete(official.id);
    assert.throws(() => c.service.create({ type: "pi-agent" }), /provider_limit_reached/);
    assert.equal(c.service.ensureOfficialCodexProvider().type, "codex");
  } finally { c.cleanup(); }
});

test("先创建官方项仍可保存六十四份原有类型配置且总量有界", () => {
  const c = context();
  try {
    c.service.ensureOfficialCodexProvider();
    for (let index = 0; index < 64; index += 1) c.service.create({ type: "pi-agent" });
    assert.equal(c.service.list().length, 65);
    assert.throws(() => c.service.create({ type: "pi-agent" }), /provider_limit_reached/);
  } finally { c.cleanup(); }
});
