import assert from "node:assert/strict";
import test from "node:test";
import {
  CodexMemoryService,
  memorySettingsFromConfig,
  normalizeMemorySettingsInput,
} from "./codex-memory-service.js";

test("Codex Memory 配置默认关闭并保留启用后的推荐策略", () => {
  assert.deepEqual(memorySettingsFromConfig({}), {
    supported: true,
    enabled: false,
    useMemories: true,
    generateMemories: true,
    disableOnExternalContext: false,
  });
  assert.deepEqual(memorySettingsFromConfig({
    features: { memories: true },
    memories: {
      use_memories: false,
      generate_memories: true,
      no_memories_if_mcp_or_web_search: true,
    },
  }), {
    supported: true,
    enabled: true,
    useMemories: false,
    generateMemories: true,
    disableOnExternalContext: true,
  });
});

test("Codex Memory 配置拒绝非布尔字段", () => {
  assert.throws(
    () => normalizeMemorySettingsInput({ enabled: "true" }),
    /enabled 必须是布尔值/,
  );
});

test("Codex Memory 保存使用结构化热更新并串行处理", async () => {
  const calls: Array<{ method: string; value?: unknown }> = [];
  let config = {
    features: { memories: false },
    memories: {
      use_memories: true,
      generate_memories: true,
      disable_on_external_context: false,
    },
  };
  const client = {
    async readConfig() {
      calls.push({ method: "read" });
      return { config };
    },
    async writeConfigValues(edits: Array<{ keyPath: string; value: unknown }>) {
      calls.push({ method: "write", value: edits });
      config = {
        features: {
          memories: Boolean(edits.find((item) => item.keyPath === "features.memories")?.value),
        },
        memories: {
          use_memories: Boolean(edits.find((item) => item.keyPath === "memories.use_memories")?.value),
          generate_memories: Boolean(edits.find((item) => item.keyPath === "memories.generate_memories")?.value),
          disable_on_external_context: Boolean(edits.find((item) => item.keyPath === "memories.disable_on_external_context")?.value),
        },
      };
    },
    async resetMemory() {
      calls.push({ method: "reset" });
    },
  };
  const service = new CodexMemoryService(client as never);

  const saved = await service.saveSettings({
    enabled: true,
    useMemories: true,
    generateMemories: false,
    disableOnExternalContext: true,
  });
  await service.resetMemory();

  assert.equal(saved.enabled, true);
  assert.equal(saved.generateMemories, false);
  assert.deepEqual(calls.map((call) => call.method), ["read", "write", "reset"]);
  const edits = calls[1]?.value as Array<{ keyPath: string; value: unknown }>;
  assert.deepEqual(edits.map((item) => item.keyPath), [
    "features.memories",
    "memories.use_memories",
    "memories.generate_memories",
    "memories.disable_on_external_context",
  ]);
});
