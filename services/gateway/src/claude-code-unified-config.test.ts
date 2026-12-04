import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ClaudeCodeConfigService } from "./claude-code-config-service.js";
import { ClaudeCodeUnifiedConfig } from "./claude-code-unified-config.js";
import type { GatewayConfig } from "./config.js";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";

function gatewayConfig(): GatewayConfig {
  return {
    host: "0.0.0.0",
    port: 8787,
    gatewayName: "test-gateway",
    gatewayVersion: "1.0.0",
    dataDir: "data",
    updateManifestFilePath: "../../deploy/version/version.json",
    appReleaseDirectory: "../../apps/mobile/build/app/outputs/flutter-apk",
    allowedFilesystemRoots: ["/data"],
    codexCommand: "codex",
    codexDefaultArgs: [],
    codexAvailableModels: ["gpt-5.5"],
    codexConfigPath: "/tmp/codex-config.toml",
    codexAppServerPort: 8899,
    codexAppServerStartupTimeoutMs: 60_000,
    enableClaudeCode: true,
    claudeCommand: "claude",
    claudeHomePath: "/tmp/claude",
    claudeDefaultModel: "claude-sonnet-default",
    claudeAvailableModels: ["claude-sonnet-default"],
    claudePermissionMode: "default",
    claudeAutoApprove: false,
    authUsername: "user",
    authPassword: "pass",
    authToken: "token",
    updateManifestUrl: "",
  };
}

function createContext() {
  const directory = mkdtempSync(path.join(tmpdir(), "rcoding-claude-unified-"));
  const persistence = new GatewayPersistence(directory);
  const legacy = new ClaudeCodeConfigService(gatewayConfig(), persistence);
  const unified = new UnifiedProviderConfigService(persistence);
  const facade = new ClaudeCodeUnifiedConfig(unified, legacy);
  return { directory, persistence, legacy, unified, facade };
}

test("Claude 运行时统一读取 Provider 配置并向旧接口返回脱敏摘要", async () => {
  const context = createContext();
  try {
    const provider = context.unified.findFirstByType("claude-code");
    assert.equal(provider?.type, "claude-code");
    context.unified.save(provider!.id, {
      enabled: true,
      command: "/usr/local/bin/claude-new",
      homePath: "/tmp/claude-new",
      baseUrl: "https://api.example.com/v1",
      apiKey: "unified-secret",
      defaultModel: "claude-opus",
      models: ["claude-opus"],
      permissionMode: "acceptEdits",
      autoApprove: true,
    });

    assert.equal(context.facade.getRuntimeConfig().command, "/usr/local/bin/claude-new");
    assert.equal(context.facade.getRuntimeConfig().apiKey, "unified-secret");
    assert.equal(context.facade.getSummary()?.hasApiKey, true);
    assert.equal("apiKey" in (context.facade.getSummary() as object), false);

    await context.facade.syncLegacyMirror();
    assert.equal(context.legacy.getRuntimeConfig().apiKey, "unified-secret");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("旧 App 保存会更新统一 Provider，并保留未重新输入的 API Key", async () => {
  const context = createContext();
  try {
    const provider = context.unified.findFirstByType("claude-code")!;
    context.unified.save(provider.id, { apiKey: "stored-secret" });
    await context.facade.syncLegacyMirror();

    const summary = await context.facade.save({
      command: "claude-app",
      apiKey: "",
      models: ["claude-app-model"],
      defaultModel: "claude-app-model",
    });

    const stored = context.unified.findFirstByType("claude-code");
    assert.equal(stored?.type === "claude-code" ? stored.command : "", "claude-app");
    assert.equal(stored?.apiKey, "stored-secret");
    assert.deepEqual(summary.models, ["claude-app-model"]);
    assert.equal(context.legacy.getRuntimeConfig().apiKey, "stored-secret");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("删除最后一个 Claude Provider 后禁用并清除旧配置回退", async () => {
  const context = createContext();
  try {
    const provider = context.unified.findFirstByType("claude-code")!;
    context.unified.save(provider.id, { enabled: true, apiKey: "secret" });
    context.unified.delete(provider.id);
    await context.facade.syncLegacyMirror();

    assert.equal(context.facade.getRuntimeConfig().enabled, false);
    assert.equal(context.facade.getRuntimeConfig().apiKey, undefined);

    await context.facade.save({
      enabled: true,
      command: "claude-restored",
      homePath: "/tmp/restored",
      models: ["claude-restored-model"],
    });
    assert.equal(context.unified.findFirstByType("claude-code")?.type, "claude-code");
    assert.equal(context.facade.getRuntimeConfig().enabled, true);
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});

test("旧连接测试通过统一 Provider 合并草稿和已保存密钥", async () => {
  const context = createContext();
  try {
    const provider = context.unified.findFirstByType("claude-code")!;
    context.unified.save(provider.id, { enabled: true, apiKey: "stored-secret" });
    let capturedApiKey: string | undefined;
    context.unified.registerRuntimeTester("claude-code", async (draft) => {
      capturedApiKey = draft.apiKey;
      return { ok: true, version: "2.0.0" };
    });

    const result = await context.facade.testDraft({
      command: "claude-draft",
      apiKey: "",
    });

    assert.deepEqual(result, {
      ok: true,
      command: "claude-draft",
      version: "2.0.0",
      message: undefined,
    });
    assert.equal(capturedApiKey, "stored-secret");
  } finally {
    rmSync(context.directory, { recursive: true, force: true });
  }
});
