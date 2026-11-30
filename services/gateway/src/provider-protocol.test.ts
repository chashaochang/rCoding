import assert from "node:assert/strict";
import test from "node:test";
import type {
  ProviderType,
  StoredProviderConfig,
} from "./provider-config.js";
import { enabledAgentProviders } from "./provider-protocol.js";

function provider(
  type: ProviderType,
  enabled = true,
  order = 0,
): StoredProviderConfig {
  return {
    id: `${type}-${order}`,
    type,
    displayName: type,
    models: [],
    modelsSource: "manual",
    updatedAt: "2026-09-12T00:00:00.000Z",
    order,
    enabled,
    ...((type === "codex" || type === "openai-compatible")
      ? { baseUrl: enabled ? "http://127.0.0.1:4000" : "" }
      : {}),
  } as StoredProviderConfig;
}

test("协议按统一配置动态声明已启用会话 Provider", () => {
  assert.deepEqual(
    enabledAgentProviders([
      provider("deepseek-harness", true, 3),
      provider("pi-agent", false, 2),
      provider("claude-code", true, 1),
      provider("openai-compatible", true, 0),
    ]),
    ["codex", "claude-code", "deepseek-harness"],
  );
});

test("协议去重并保持稳定顺序", () => {
  assert.deepEqual(
    enabledAgentProviders([
      provider("pi-agent", true, 4),
      provider("claude-code", true, 3),
      provider("deepseek-harness", true, 2),
      provider("pi-agent", true, 1),
      provider("codex", true, 0),
    ]),
    ["codex", "claude-code", "deepseek-harness", "pi-agent"],
  );
});

test("协议覆盖六十五份配置并忽略上限外的配置", () => {
  const providers = Array.from(
    { length: 64 },
    (_, index) => provider("codex", true, index),
  );
  providers.push(provider("pi-agent", true, 64));
  providers.push(provider("claude-code", true, 65));

  assert.deepEqual(enabledAgentProviders(providers), ["codex", "pi-agent"]);
});
