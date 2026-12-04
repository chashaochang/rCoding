// 非推理验收：真实私有 app-server、独立认证和配置、具体旧归档迁移；不调用 turn/start。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { CodexAppServerClient, type CodexAccountReadResponse } from "../src/codex-app-server-client.js";
import { CodexProviderRuntimeClient } from "../src/codex-provider-runtime-client.js";
import { CodexProviderArchiveTransfer } from "../src/codex-provider-archive-transfer.js";
import { CodexSessionImportService } from "../src/codex-session-import.js";
import { loadGatewayConfig } from "../src/config.js";
import { CodexProviderRuntimeConfig, isolatedCodexEnvironment, type CodexRuntimeProvider } from "../src/codex-provider-runtime-config.js";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-isolation-smoke-"));
let inferenceRequests = 0;
const endpoint = http.createServer((req, res) => {
  if (req.url?.includes("responses") || req.url?.includes("completions")) inferenceRequests++;
  res.writeHead(503).end();
});
let router: CodexProviderRuntimeClient | undefined;
try {
  await new Promise<void>((resolve, reject) => { endpoint.once("error", reject); endpoint.listen(0, "127.0.0.1", resolve); });
  const base = { ...loadGatewayConfig(), dataDir: root, codexAppServerPort: 0 };
  const configs = new CodexProviderRuntimeConfig(base);
  const official: CodexRuntimeProvider = { id: "official", type: "codex", providerName: "openai", displayName: "官方测试",
    baseUrl: "", enabled: true, models: [], modelsSource: "manual", updatedAt: "smoke", order: 1 };
  const compatible: CodexRuntimeProvider = { ...official, id: "compatible", type: "openai-compatible", providerName: "isolation_proxy",
    baseUrl: `http://127.0.0.1:${(endpoint.address() as net.AddressInfo).port}/v1`, apiKey: "local-compatible-test-key",
    models: ["private-smoke-model"], order: 0 };
  const providers = [official, compatible];
  const officialConfig = await configs.prepare(official);
  // 只在本轮临时官方 home 写入无效测试密钥，验证文件凭据归属，不执行真实登录。
  await fs.writeFile(path.join(officialConfig.homePath, "auth.json"),
    JSON.stringify({ OPENAI_API_KEY: "local-official-test-key" }), { mode: 0o600 });
  const legacyRoot = path.join(root, "legacy", "sessions");
  await fs.mkdir(legacyRoot, { recursive: true });
  const archiveId = randomUUID();
  const fileName = `rollout-2026-10-06T00-00-00-${archiveId}.jsonl`;
  const archive = [
    { timestamp: "2026-10-06T00:00:00.000Z", type: "session_meta", payload: { id: archiveId,
      timestamp: "2026-10-06T00:00:00.000Z", cwd: root, originator: "codex_cli_rs", cli_version: "0.160.0",
      source: "cli", model_provider: "legacy-proxy" } },
    { timestamp: "2026-10-06T00:00:01.000Z", type: "response_item", payload: { type: "message",
      role: "user", content: [{ type: "input_text", text: "isolation archive fixture" }] } },
  ].map((line) => JSON.stringify(line)).join("\n") + "\n";
  await fs.writeFile(path.join(legacyRoot, fileName), archive, { mode: 0o600 });
  const importer = new CodexSessionImportService(() => [path.join(configs.homePath(compatible.id), "sessions"), legacyRoot]);
  const transfer = new CodexProviderArchiveTransfer(legacyRoot, (id) => importer.findArchivePathByThreadId(id));
  const processes: Array<{ home: string; port: number }> = [];
  router = new CodexProviderRuntimeClient(base, {
    getProviders: () => providers,
    getSessions: () => [{ id: "legacy", provider: "codex", providerSessionId: archiveId, providerConfigId: compatible.id }],
    runtimeConfig: configs,
    recoverArchive: async (id, providerId, home) => { await transfer.recover(id, providerId, home); importer.invalidateArchiveIndex(); },
    createClient: (config, environment) => {
      processes.push({ home: environment.CODEX_HOME, port: config.codexAppServerPort });
      return new CodexAppServerClient(config, environment, { isolated: true,
        environment: isolatedCodexEnvironment({ ...process.env, OPENAI_API_KEY: "global-test-key", OPENAI_BASE_URL: "http://invalid.example" }, environment) });
    },
  });
  await router.start();
  const created = await router.startThread({ cwd: root, providerConfigId: official.id });
  assert.ok(created.thread?.id);
  const resumed = await router.resumeThread(archiveId, { cwd: root, providerConfigId: compatible.id, modelProvider: "legacy-proxy" });
  assert.equal(resumed.thread?.id, archiveId);
  assert.equal(resumed.modelProvider, compatible.providerName);
  assert.equal(await fs.readFile(path.join(legacyRoot, fileName), "utf8"), archive);
  const effective = async (id: string) => (await router!.request<{ config: Record<string, unknown> }>("config/read",
    { providerConfigId: id, includeLayers: false })).config;
  const officialEffective = await effective(official.id);
  const compatibleEffective = await effective(compatible.id);
  assert.equal(officialEffective.model_provider, "openai");
  assert.equal(compatibleEffective.model_provider, "isolation_proxy");
  assert.equal(compatibleEffective.cli_auth_credentials_store, "file");
  const custom = (compatibleEffective.model_providers as Record<string, Record<string, unknown>>).isolation_proxy;
  assert.equal(custom.base_url, compatible.baseUrl);
  assert.equal(custom.requires_openai_auth, false);
  const officialAccount = await router.request<CodexAccountReadResponse>("account/read", { providerConfigId: official.id, refreshToken: false });
  const compatibleAccount = await router.request<CodexAccountReadResponse>("account/read", { providerConfigId: compatible.id, refreshToken: false });
  assert.equal(officialAccount.account?.type, "apiKey");
  assert.equal(compatibleAccount.account, null);
  await assert.rejects(fs.stat(path.join(configs.homePath(compatible.id), "auth.json")), { code: "ENOENT" });
  const catalog = JSON.parse(await fs.readFile(path.join(configs.homePath(compatible.id), "rcoding-model-catalog.json"), "utf8"));
  assert.deepEqual(catalog.models.map((model: { slug: string }) => model.slug), ["private-smoke-model"]);
  const read = await router.request<{ thread: { id: string } }>("thread/read", { threadId: archiveId, includeTurns: false });
  assert.equal(read.thread.id, archiveId);
  assert.notEqual(processes[0].home, processes[1].home);
  assert.notEqual(processes[0].port, processes[1].port);
  await router.withProviderMutation(compatible.id, async () => {});
  assert.equal((await router.readAccount()).account?.type, "apiKey");
  assert.equal(inferenceRequests, 0);
  console.log(JSON.stringify({ ok: true, instances: processes.length, effectiveConfig: true,
    accountIsolation: true, modelCatalogIsolation: true, archiveResume: true, targetReloadIsolation: true, inferenceRequests }));
} finally {
  await router?.stop();
  await new Promise<void>((resolve) => endpoint.close(() => resolve()));
  await fs.rm(root, { recursive: true, force: true });
}
