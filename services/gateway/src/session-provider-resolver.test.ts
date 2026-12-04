import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { GatewayPersistence } from "./persistence.js";
import {
  collectProviderSessionReferences,
  SessionProviderResolver,
} from "./session-provider-resolver.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

function createContext() {
  const directory = mkdtempSync(path.join(tmpdir(), "rcoding-provider-resolver-"));
  const service = new UnifiedProviderConfigService(
    new GatewayPersistence(directory),
  );
  return {
    directory,
    service,
    resolver: new SessionProviderResolver(service),
  };
}

test("会话按具体 Provider ID 解析并校验运行时类型", () => {
  const context = createContext();
  try {
    const provider = context.service.create({
      type: "openai-compatible",
      displayName: "OpenRouter",
      providerName: "openrouter",
      baseUrl: "https://openrouter.example.com/v1",
      models: ["gpt-5.6"],
    });

    const resolved = context.resolver.resolveForStart({
      provider: "codex",
      providerConfigId: provider.id,
    });
    assert.equal(resolved.config.id, provider.id);
    assert.equal(resolved.sessionProvider, "codex");
    assert.equal(resolved.displayName, "OpenRouter");
    assert.throws(
      () => context.resolver.resolveForStart({
        provider: "claude-code",
        providerConfigId: provider.id,
      }),
      /session_provider_type_mismatch/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("旧请求按运行时选择首个可用 Provider", () => {
  const context = createContext();
  try {
    context.service.create({
      type: "pi-agent",
      displayName: "Disabled PI",
      enabled: false,
    });
    const enabled = context.service.create({
      type: "pi-agent",
      displayName: "Enabled PI",
      enabled: true,
    });

    const resolved = context.resolver.resolveForStart({
      provider: "pi-agent",
    });
    assert.equal(resolved.config.id, enabled.id);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Codex 默认只选择 OpenAI Compatible 且允许显式官方绑定", () => {
  const context = createContext();
  try {
    const official = context.service.create({
      type: "codex",
      displayName: "Official Codex",
    });
    const compatible = context.service.create({
      type: "openai-compatible",
      displayName: "Compatible",
      providerName: "compatible",
      baseUrl: "https://compatible.example.com/v1",
    });

    assert.equal(
      context.resolver.resolveForStart({ provider: "codex" }).config.id,
      compatible.id,
    );
    assert.equal(
      context.resolver.resolveForExistingSession({ provider: "codex" }).config.id,
      compatible.id,
    );
    assert.equal(
      context.resolver.resolveForStart({
        provider: "codex",
        providerConfigId: official.id,
      }).config.id,
      official.id,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("显式失效 Codex Provider ID 不回退到兼容默认项", () => {
  const context = createContext();
  try {
    const compatible = context.service.create({
      type: "openai-compatible",
      displayName: "Compatible",
      providerName: "compatible",
      baseUrl: "https://compatible.example.com/v1",
    });

    assert.throws(() => context.resolver.resolveForStart({
      provider: "codex",
      providerConfigId: "provider-from-old-client",
    }), /session_provider_config_missing/);
    assert.equal(context.resolver.resolveForStart({ provider: "codex" }).config.id, compatible.id);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("绑定配置缺失或禁用时不会静默回退", () => {
  const context = createContext();
  try {
    const disabled = context.service.create({
      type: "deepseek-harness",
      displayName: "Disabled DeepSeek",
      enabled: false,
    });
    context.service.create({
      type: "deepseek-harness",
      displayName: "Enabled DeepSeek",
      enabled: true,
    });

    assert.throws(
      () => context.resolver.resolveBound("missing"),
      /session_provider_config_missing/,
    );
    assert.throws(
      () => context.resolver.resolveBound(disabled.id),
      /session_provider_config_disabled/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("历史未绑定请求使用默认项但孤儿 Provider ID 严格报错", () => {
  const context = createContext();
  try {
    context.service.create({
      type: "codex",
      displayName: "Disabled Codex",
      providerName: "disabled_codex",
      enabled: false,
    });
    const enabledCodex = context.service.create({
      type: "openai-compatible",
      displayName: "Primary Codex",
      providerName: "primary_codex",
      baseUrl: "https://primary.example.com/v1",
      enabled: true,
    });
    const enabledClaude = context.service.create({
      type: "claude-code",
      displayName: "Primary Claude",
      enabled: true,
    });

    const missingId = context.resolver.resolveForExistingSession({
      provider: "codex",
    });
    assert.throws(() => context.resolver.resolveForExistingSession({
      provider: "codex",
      providerConfigId: "deleted-provider",
    }), /session_provider_config_missing/);
    const claude = context.resolver.resolveForExistingSession({
      provider: "claude-code",
    });

    assert.equal(missingId.config.id, enabledCodex.id);
    assert.equal(claude.config.id, enabledClaude.id);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("历史会话有效绑定保持不变且停用绑定不会自动切换", () => {
  const context = createContext();
  try {
    const disabled = context.service.create({
      type: "pi-agent",
      displayName: "Disabled PI",
      enabled: false,
    });
    const enabled = context.service.create({
      type: "pi-agent",
      displayName: "Enabled PI",
      enabled: true,
    });

    const resolved = context.resolver.resolveForExistingSession({
      provider: "pi-agent",
      providerConfigId: enabled.id,
    });
    assert.equal(resolved.config.id, enabled.id);
    assert.throws(
      () => context.resolver.resolveForExistingSession({
        provider: "pi-agent",
        providerConfigId: disabled.id,
      }),
      /session_provider_config_disabled/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Codex 类 Provider 名称必须唯一", () => {
  const context = createContext();
  try {
    context.service.create({
      type: "openai-compatible",
      displayName: "Primary",
      providerName: "shared",
      baseUrl: "https://primary.example.com/v1",
    });
    assert.throws(
      () => context.service.create({
        type: "openai-compatible",
        displayName: "Secondary",
        providerName: "shared",
        baseUrl: "https://secondary.example.com/v1",
      }),
      /provider_name_conflict/,
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("解析结果是配置快照，不受后续保存影响", () => {
  const context = createContext();
  try {
    const provider = context.service.create({
      type: "pi-agent",
      displayName: "PI",
      enabled: true,
      models: ["model-a"],
      approvedTools: ["read"],
    });
    const resolved = context.resolver.resolveBound(provider.id);
    context.service.save(provider.id, {
      models: ["model-b"],
      defaultModel: "model-b",
      approvedTools: ["write"],
    });

    assert.deepEqual(resolved.config.models, ["model-a"]);
    assert.equal(resolved.config.defaultModel, "model-a");
    assert.equal(context.service.get(provider.id)?.defaultModel, "model-b");
    assert.deepEqual(
      resolved.config.type === "pi-agent"
        ? resolved.config.approvedTools
        : [],
      ["read"],
    );
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("Provider 会话引用统计忽略不可继续会话并限制返回 ID 数量", () => {
  const sessions = Array.from({ length: 30 }, (_, index) => ({
    id: `session-${index}`,
    providerConfigId: "provider-a",
    canResume: index === 29 ? false : true,
  }));
  sessions.push({
    id: "other-provider",
    providerConfigId: "provider-b",
    canResume: true,
  });

  const references = collectProviderSessionReferences(sessions, "provider-a");

  assert.equal(references.count, 29);
  assert.equal(references.sessionIds.length, 20);
  assert.deepEqual(
    references.sessionIds,
    Array.from({ length: 20 }, (_, index) => `session-${index}`),
  );
});
