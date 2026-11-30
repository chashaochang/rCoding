import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inheritInitialCodexProvider, readCodexImport } from "./codex-provider-import.js";
import { GatewayPersistence } from "./persistence.js";
import { UnifiedProviderConfigService } from "./unified-provider-config-service.js";
import { resolveCodexArchiveProviderId } from "./provider-config.js";
import { CodexSessionImportService } from "./codex-session-import.js";
import { CodexProviderRuntimeConfig } from "./codex-provider-runtime-config.js";
import type { GatewayConfig } from "./config.js";

const text = `model_provider = "WorkAPI"
model = "demo"
[model_providers.WorkAPI]
name = "Work API"
base_url = "https://work.invalid/v1"
env_key = "WORK_API_KEY"
wire_api = "responses"
`;
test("首次继承、另加 Provider、重载后仍能发现并匹配原归档，不修改宿主文件", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "provider-host-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "config.toml"), auth = path.join(dir, "auth.json");
  const sessions = path.join(dir, "sessions"), dataDir = path.join(dir, "gateway");
  await mkdir(sessions); await mkdir(dataDir);
  const id = "01a0559a-4a49-7273-b251-86297c77387b";
  const archive = path.join(sessions, `rollout-2026-06-16T20-48-10-${id}.jsonl`);
  const meta = { timestamp: "2026-06-16T12:48:11.044Z", type: "session_meta", payload: {
    id, cwd: "/project", source: "vscode", originator: "codex_cli_rs", model_provider: "WorkAPI" } };
  const history = `${JSON.stringify(meta)}\n${JSON.stringify({ timestamp: meta.timestamp, type: "event_msg",
    payload: { type: "user_message", message: "existing" } })}\n`;
  await writeFile(archive, history); await writeFile(auth, '{"sample":"never-copy"}'); await writeFile(configPath, text);
  const db = new GatewayPersistence(dataDir), fresh = !db.hasProviderConfigs();
  const service = new UnifiedProviderConfigService(db);
  const inherited = await inheritInitialCodexProvider(fresh, configPath, service);
  assert.ok(inherited);
  service.ensureOfficialCodexProvider();
  const extra = service.create({ type: "openai-compatible", providerName: "extra", baseUrl: "https://extra.invalid" });
  const runtime = new CodexProviderRuntimeConfig({ dataDir } as GatewayConfig, { loadBundledCatalog: async () => ({ models: [{ slug: "demo" }] }) });
  for (const item of [inherited, extra]) {
    const snapshot = service.getStoredSnapshot(item.id);
    assert.ok(snapshot?.type === "openai-compatible");
    const prepared = await runtime.prepare(snapshot);
    assert.ok(prepared.configPath.startsWith(`${dataDir}${path.sep}`));
    if (item === inherited) assert.match(await readFile(prepared.configPath, "utf8"), /^model_provider = "WorkAPI"$/m);
  }
  const restored = new UnifiedProviderConfigService(db);
  await inheritInitialCodexProvider(!db.hasProviderConfigs(), configPath, restored);
  assert.equal(restored.list().length, 3);
  assert.equal(restored.findFirstEnabledForSessionProvider("codex")?.id, inherited.id);
  const index = new CodexSessionImportService(sessions);
  assert.equal((await index.listLocalArchiveThreads(new Set()))[0]?.id, id);
  assert.equal(resolveCodexArchiveProviderId(restored.getAllProviders(), (await index.loadMetadataByThreadId(id))?.modelProvider), inherited.id);
  assert.deepEqual(await Promise.all([configPath, auth, archive].map(file => readFile(file, "utf8"))), [text, '{"sample":"never-copy"}', history]);
});

test("官方首选在新增兼容项后仍保留；官方历史不改绑", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "provider-official-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = new GatewayPersistence(dir), service = new UnifiedProviderConfigService(db);
  const official = service.ensureOfficialCodexProvider(true);
  service.create({ type: "openai-compatible", providerName: "custom", baseUrl: "https://other.invalid" });
  const restored = new UnifiedProviderConfigService(db);
  assert.equal(restored.findFirstEnabledForSessionProvider("codex")?.id, official.id);
  assert.equal(resolveCodexArchiveProviderId(restored.getAllProviders(), "openai"), official.id);
});

test("预览脱敏、只从本机配置解析密钥；重名另存及重复确认有界", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "provider-preview-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const configPath = path.join(dir, "config.toml"); await writeFile(configPath, text);
  const rows = [{ providerName: "workapi", baseUrl: "https://other.invalid" }];
  const options = { configPath, existing: () => rows, environment: { WORK_API_KEY: "test-secret" } };
  const preview = await readCodexImport({}, options);
  const item = preview.candidates[0]!;
  assert.ok(item.hasKey); assert.ok(!JSON.stringify(preview).includes("test-secret"));
  assert.equal(item.target, "WorkAPI_2");
  assert.equal(preview.selected(item.key, item.revision).apiKey, "test-secret");
  const pasted = await readCodexImport({ toml: text }, options);
  assert.equal(pasted.candidates[0]!.hasKey, false);
  assert.equal(pasted.selected(item.key, pasted.candidates[0]!.revision).apiKey, undefined);
  rows.push({ providerName: item.target, baseUrl: item.baseUrl });
  const again = await readCodexImport({ key: item.key, revision: item.revision }, options);
  assert.equal(again.candidates[0]?.reason, "已导入"); assert.throws(() => again.selected());
  await assert.rejects(readCodexImport({ toml: "[" }, options), /TOML/);
  await assert.rejects(readCodexImport({ toml: "x".repeat(262145) }, options), /256/);
});
