import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { cloneStoredProviderConfig, type ProviderType } from "./provider-config.js";

function fixture(options = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), "rcoding-fixed-default-"));
  const persistence = new GatewayPersistence(directory);
  const service = new UnifiedProviderConfigService(persistence, options);
  return { persistence, service, close: () => rmSync(directory, { recursive: true, force: true }) };
}
const types: ProviderType[] = ["codex", "openai-compatible", "claude-code", "pi-agent", "deepseek-harness"];
for (const type of types) {
  test(`${type} 保存/快照/摘要/重载都保留明确默认且调整顺序不改变`, () => {
    const ctx = fixture();
    try {
      const provider = ctx.service.create({ type, enabled: true, models: ["first", "chosen"], defaultModel: "chosen" });
      assert.equal(provider.defaultModel, "chosen");
      assert.equal(ctx.service.getStoredSnapshot(provider.id)?.defaultModel, "chosen");
      assert.equal(cloneStoredProviderConfig(ctx.service.getStoredSnapshot(provider.id)!).defaultModel, "chosen");
      const reordered = ctx.service.save(provider.id, { models: ["chosen", "first"] });
      assert.equal(reordered.defaultModel, "chosen");
      assert.equal(new UnifiedProviderConfigService(ctx.persistence).get(provider.id)?.defaultModel, "chosen");
      assert.equal(ctx.service.save(provider.id, { displayName: "Renamed" }).defaultModel, "chosen");
    } finally { ctx.close(); }
  });
  test(`${type} 删除默认必须同时换成另一个具体型号`, () => {
    const ctx = fixture();
    try {
      const provider = ctx.service.create({ type, models: ["first", "chosen"], defaultModel: "chosen" });
      assert.throws(() => ctx.service.save(provider.id, { models: ["first"] }), /provider_default_model_removed/);
      assert.deepEqual(ctx.service.get(provider.id)?.models, ["first", "chosen"]);
      assert.equal(ctx.service.save(provider.id, { models: ["first"], defaultModel: "first" }).defaultModel, "first");
    } finally { ctx.close(); }
  });
  test(`${type} 初次有名单时固定首项但不在后续保存重新选`, () => {
    const ctx = fixture();
    try {
      const provider = ctx.service.create({ type, models: ["first", "second"] });
      assert.equal(provider.defaultModel, "first");
      assert.equal(ctx.service.save(provider.id, { models: ["second", "first"] }).defaultModel, "first");
      assert.equal(ctx.service.save(provider.id, { defaultModel: "second" }).defaultModel, "second");
    } finally { ctx.close(); }
  });
}

test("旧配置默认只初始化并落盘一次，重载和反序不重选", () => {
  const ctx = fixture();
  try {
    ctx.persistence.saveProviderConfigs([{
      id: "old", type: "openai-compatible", providerName: "example", displayName: "Example", enabled: true,
      baseUrl: "https://example.invalid/v1", apiKey: "test-key", models: ["first", "second"], modelsSource: "manual",
      updatedAt: "2026-10-07T00:00:00Z", order: 0,
    } as never]);
    let writes = 0;
    const originalSave = ctx.persistence.saveProviderConfigs.bind(ctx.persistence);
    ctx.persistence.saveProviderConfigs = (configs) => { writes++; originalSave(configs); };
    const initialized = new UnifiedProviderConfigService(ctx.persistence);
    assert.equal(initialized.get("old")?.defaultModel, "first");
    assert.equal(ctx.persistence.loadProviderConfigs()[0]?.defaultModel, "first");
    assert.equal(writes, 1);
    new UnifiedProviderConfigService(ctx.persistence);
    assert.equal(writes, 1);
    initialized.save("old", { models: ["second", "first"] });
    assert.equal(new UnifiedProviderConfigService(ctx.persistence).get("old")?.defaultModel, "first");
    assert.equal(ctx.persistence.loadProviderConfigs()[0]?.apiKey, "test-key");
  } finally { ctx.close(); }
});

test("首次刷新获得名单时固定一次，随后反序或缺省都保留", async () => {
  let models = ["first", "second"];
  const ctx = fixture({ fetch: async () => Response.json({ data: models.map((id) => ({ id })) }) });
  try {
    const provider = ctx.service.create({ type: "openai-compatible", baseUrl: "https://example.invalid/v1" });
    assert.equal(provider.defaultModel, "");
    assert.equal((await ctx.service.refreshModels(provider.id))?.defaultModel, "first");
    models = ["second", "first"];
    assert.equal((await ctx.service.refreshModels(provider.id))?.defaultModel, "first");
    models = ["second"];
    assert.equal((await ctx.service.refreshModels(provider.id))?.defaultModel, "first");
  } finally { ctx.close(); }
});

test("默认型号最多256字符，不截短、不允许换行或非法类型", () => {
  const ctx = fixture();
  try {
    for (const type of types) {
      const id = "m".repeat(256);
      assert.equal(ctx.service.create({ type, models: [id], defaultModel: id }).defaultModel, id);
      for (const bad of ["m".repeat(257), "one\ntwo", 1]) {
        assert.throws(() => ctx.service.create({ type, defaultModel: bad }), /invalid_provider_default_model/);
      }
    }
  } finally { ctx.close(); }
});
