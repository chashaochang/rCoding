import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeCodeRuntimeClient } from "./claude-code-runtime-client.js";
import { createClaudeSettingsOverlay } from "./claude-code-settings-overlay.js";
import { loadGatewayConfig } from "./config.js";

const runtime = {
  enabled: true, command: "claude", homePath: "", defaultModel: "", models: [],
  permissionMode: "default" as const, autoApprove: false,
  baseUrl: "https://example.invalid", apiKey: "sentinel-provider-key",
};

test("Claude flag 设置通过私有文件传递且可重复释放", async () => {
  const overlay = await createClaudeSettingsOverlay(runtime);
  const file = overlay.options.settings!;
  try {
    assert.ok(file);
    assert.ok(!JSON.stringify(overlay.options).includes(runtime.apiKey));
    assert.equal(JSON.parse(readFileSync(file, "utf8")).env.ANTHROPIC_API_KEY, runtime.apiKey);
    if (process.platform !== "win32") {
      assert.equal(statSync(file).mode & 0o777, 0o600);
      assert.equal(statSync(path.dirname(file)).mode & 0o777, 0o700);
    }
  } finally {
    await Promise.all([overlay.dispose(), overlay.dispose()]);
  }
  assert.equal(existsSync(path.dirname(file)), false);
});

test("Claude 原生登录不创建额外设置文件", async () => {
  const overlay = await createClaudeSettingsOverlay({ ...runtime, baseUrl: undefined, apiKey: undefined });
  assert.equal(overlay.options.settings, undefined);
  await overlay.dispose();
});

for (const mode of ["models", "extensions", "timeout", "factory-error"] as const) {
  test(`Claude 探测 ${mode} 后释放设置文件`, async () => {
    let file = "";
    const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({}), ((input) => {
      file = input.options?.settings as string;
      assert.equal(JSON.parse(readFileSync(file, "utf8")).env.ANTHROPIC_API_KEY, runtime.apiKey);
      if (mode === "factory-error") throw new Error("factory failed");
      const pending = () => new Promise<never>(() => {});
      return {
        supportedModels: async () => [],
        supportedCommands: mode === "timeout" ? pending : async () => [],
        supportedAgents: async () => [],
        mcpServerStatus: async () => [],
        close: () => {},
      } as never;
    }) as typeof query);
    const result = mode === "models"
      ? client.discoverModels(runtime, new AbortController().signal)
      : client.inspectExtensions(runtime, "/tmp", 20);
    if (mode === "factory-error" || mode === "timeout") await assert.rejects(result);
    else await result;
    assert.ok(file);
    assert.equal(existsSync(path.dirname(file)), false);
  });
}

for (const mode of ["completed", "stream-error", "factory-error"] as const) {
  test(`Claude 轮次 ${mode} 后释放设置文件`, async () => {
    let file = "";
    const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({}), ((input) => {
      file = input.options?.settings as string;
      assert.ok(existsSync(file));
      if (mode === "factory-error") throw new Error("factory failed");
      return (async function* () {
        yield { type: "system", session_id: "overlay-test" };
        if (mode === "stream-error") throw new Error("stream failed");
      })() as never;
    }) as typeof query, () => runtime);
    const finished = new Promise<void>((resolve) => {
      client.onEvent((event) => { if (event.type === "finished") resolve(); });
    });
    const started = client.startTurn({ sessionId: "test", workspacePath: "/tmp", prompt: "hi" });
    if (mode === "factory-error") await assert.rejects(started, /factory failed/);
    else { await started; await finished; }
    assert.ok(file);
    assert.equal(existsSync(path.dirname(file)), false);
  });
}
