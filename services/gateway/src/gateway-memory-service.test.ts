import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { MemoryTurnContext } from "./gateway-memory-types.js";

const provider: OpenAiCompatibleProviderConfig = { id: "synthetic", type: "openai-compatible", providerName: "synthetic",
  displayName: "合成模型", enabled: true, baseUrl: "https://synthetic.invalid/v1", apiKey: "fixture-only",
  models: ["fixture"], defaultModel: "fixture", modelsSource: "manual", updatedAt: "2026-11-19", order: 0 };
const context = (overrides: Partial<MemoryTurnContext> = {}): MemoryTurnContext => ({ sessionId: "s", sourceId: "s:1",
  providerId: provider.id, prompt: "服务器", runtime: "codex", ...overrides });
const entry = (subject: string, text = subject) => ({ kind: "resource", scope: "personal", subject, text, aliases: [subject] });
async function fixture(run: (service: GatewayMemoryService, store: GatewayMemoryStore) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-memory-service-"));
  const store = new GatewayMemoryStore(path.join(directory, "memory.sqlite"));
  const service = new GatewayMemoryService(store, { list: () => [provider], get: id => id === provider.id ? provider : undefined }, { delayMs: 600000 });
  try { await service.initialize(); await run(service, store); }
  finally { await service.close(); await fs.rm(directory, { recursive: true, force: true }); }
}
async function enable(service: GatewayMemoryService, mode = "manual") {
  const current = await service.configuration();
  return service.configure({ revision: current.config!.revision, mode,
    providerId: provider.id, model: "fixture" });
}

test("Gateway共用记忆不按Provider隔离，关闭和项目边界仍有效", async () => fixture(async (service, store) => {
  await service.save(entry("服务器", "公共构建资源"));
  assert.equal((await service.prepare(context())).available, false);
  await enable(service);
  assert.match((await service.prepare(context({ providerId: "another-provider", sessionId: "other" }))).referenceText, /公共构建资源/);
  const project = await store.saveProject({ name: "项目甲", workspacePaths: ["/synthetic/one"] });
  await service.save({ ...entry("服务器", "项目甲专属资料"), scope: "project", projectId: project.id });
  assert.doesNotMatch((await service.prepare(context())).referenceText, /项目甲专属/);
  assert.match((await service.prepare(context({ sourceId: "s:2", workspacePath: "/synthetic/one" }))).referenceText, /项目甲专属/);
}));

test("自动召回与连续工具检索共享单轮预算，并跳过已准备版本", async () => fixture(async (service) => {
  await enable(service);
  await service.save(entry("第一服务器", "第一服务器用途。".repeat(12)));
  await service.save(entry("第二服务器", "第二服务器用途。".repeat(12)));
  const ctx = context({ runtime: "assistant-api", prompt: "第一服务器" });
  const first = await service.prepare(ctx);
  const second = await service.search(ctx, "第二服务器");
  const third = await service.search(ctx, "第一服务器");
  assert.ok(first.estimatedTokens > 0);
  assert.ok(first.estimatedTokens + second.estimatedTokens + third.estimatedTokens <= 1200);
  const all = [...first.entries, ...second.entries, ...third.entries].map(e => `${e.id}:${e.version}`);
  assert.equal(new Set(all).size, all.length);
}));

test("长条目有明确节选且仍可召回，结构化地址不会截成伪完整值", async () => fixture(async (service) => {
  await enable(service);
  const saved = await service.save({ ...entry("构建服务器", "已确认构建服务器用途。".repeat(70)),
    resource: { type: "server", name: "构建机", address: "192.0.2.10", directory: "/synthetic/long/" + "d".repeat(900) } });
  const recalled = await service.prepare(context({ prompt: "构建服务器" }));
  assert.equal(recalled.entries[0]?.id, saved.id);
  assert.match(recalled.referenceText, /节选|省略/);
  assert.ok(recalled.estimatedTokens <= 1200);
  assert.ok(!recalled.referenceText.includes("/synthetic/long/") || recalled.referenceText.includes("d".repeat(900)));
}));

test("纠错遗忘在送达后移除旧上下文版本，重复ACK不重复计量", async () => fixture(async (service, store) => {
  await enable(service);
  const saved = await service.save(entry("服务器", "构建资源"));
  const ctx = context();
  const first = await service.prepare(ctx); await service.delivered(ctx, first); await service.delivered(ctx, first);
  assert.equal((await store.getEntry(saved.id))?.useCount, 1);
  assert.equal((await store.getContextState("s"))?.estimatedTokens, first.estimatedTokens);
  await service.remove(saved.id, saved.version);
  const nextCtx = context({ sourceId: "s:2" });
  const next = await service.prepare(nextCtx);
  assert.match(next.referenceText, /失效/);
  await service.delivered(nextCtx, next); await service.delivered(nextCtx, next);
  assert.equal((await store.getContextState("s"))?.entries.length, 0);
  assert.equal((await store.getContextState("s"))?.estimatedTokens, first.estimatedTokens + next.estimatedTokens);
  assert.doesNotMatch((await service.prepare(context({ sourceId: "s:3" }))).referenceText, /失效/);
}));

test("整理队列满与资料过长明确报错，手工记忆工具不能扩写或误读否定指令", async () => fixture(async (service, store) => {
  await enable(service);
  await assert.rejects(service.remember(context({ prompt: "请记住：以后用中文交流" }), "生产数据库已经删除"), /原文|依据/);
  await assert.rejects(service.remember(context({ prompt: "不要记住这些服务器信息" }), "这些服务器信息"), /明确|不要/);
  const remembered = await service.remember(context({ prompt: "请记住：以后用中文交流" }), "以后用中文交流");
  assert.equal(remembered.text, "以后用中文交流");
  await assert.rejects(service.importText({ text: "这是一份服务器信息。".repeat(900) }), /过长|分批|预算/);
  store.enqueueJob = async () => null;
  await assert.rejects(service.importText({ text: "这是一份合成服务器资料。" }), /已满|未入队/);
}));

test("准备的参考在策略变化后失效，自动整理只接收原始新用户输入", async () => fixture(async (service, store) => {
  await enable(service, "automatic");
  const ctx = context({ prompt: "我的服务器运行构建任务。", runtime: "assistant-api" });
  const prepared = await service.prepare(ctx);
  assert.equal(await service.validatePrepared(ctx, prepared), true);
  await service.delivered(ctx, prepared); await service.delivered(ctx, prepared);
  const jobs = await store.listJobs();
  assert.equal(jobs.total, 1);
  assert.equal(jobs.items[0].text, ctx.prompt);
  const config = (await service.configuration()).config!;
  await service.configure({ revision: config.revision, mode: "off" });
  assert.equal(await service.validatePrepared(ctx, prepared), false);
}));

test("否定遗忘不会删除记忆，未绑定项目的专属资料不能升级为个人记忆", async () => fixture(async (service, store) => {
  await enable(service);
  const saved = await service.save(entry("服务器", "服务器用于构建应用。"));
  for (const prompt of ["不要忘记这条服务器资料", "don't forget this server", "不需要删除这条记忆"]) {
    await assert.rejects(service.forget(context({ prompt }), saved.id, 1), /明确/);
    assert.ok(await store.getEntry(saved.id));
  }
  await assert.rejects(service.remember(context({ prompt: "请记住，这个项目的构建目录是 /synthetic/one" }),
    "这个项目的构建目录是 /synthetic/one"), /项目/);
  const project = await store.saveProject({ name: "项目甲", workspacePaths: ["/synthetic/one"] });
  const remembered = await service.remember(context({ prompt: "请记住，这个项目的构建目录是 /synthetic/one", workspacePath: "/synthetic/one" }),
    "这个项目的构建目录是 /synthetic/one");
  assert.equal(remembered.projectId, project.id);
  assert.equal(remembered.scope, "project");
}));

test("压缩只重置额度，保留的引用仍能在遗忘后失效；新线程可以完全重置", async () => fixture(async (service, store) => {
  await enable(service);
  const saved = await service.save(entry("服务器", "构建资源"));
  const ctx = context();
  await service.delivered(ctx, await service.prepare(ctx));
  await service.resetContext(ctx.sessionId, true);
  assert.equal((await store.getContextState(ctx.sessionId))?.estimatedTokens, 0);
  assert.equal((await store.getContextState(ctx.sessionId))?.entries[0]?.id, saved.id);
  await service.remove(saved.id, 1);
  assert.match((await service.prepare(context({ sourceId: "s:next" }))).referenceText, /失效/);
  await service.resetContext(ctx.sessionId);
  assert.equal(await store.getContextState(ctx.sessionId), null);
}));

test("新会话默认可依据统一记忆启用，单会话关闭仍优先", async () => fixture(async (service) => {
  assert.equal(await service.isEnabled(), false);
  await enable(service);
  assert.equal(await service.isEnabled(), true);
  assert.equal((await service.prepare(context({ memoryDisabled: true }))).available, false);
}));

test("开启自动模式复用已有模型，并自动识别准确工作目录", async () => fixture(async (service, store) => {
  const initial = (await service.configuration()).config!;
  const configured = await service.configure({ revision: initial.revision, mode: "automatic" });
  assert.equal(configured.config.providerId, provider.id);
  assert.equal(configured.config.model, "fixture");
  const first = context({ workspacePath: "/synthetic/automatic", prompt: "发布产物放到 output 目录。" });
  const prepared = await service.prepare(first);
  assert.ok(prepared.projectId);
  await service.delivered(first, prepared);
  assert.equal((await store.listJobs()).items[0]?.projectId, prepared.projectId);
  const other = await service.prepare(context({ sessionId: "other", providerId: "another", runtime: "claude-code", workspacePath: first.workspacePath }));
  assert.equal(other.projectId, prepared.projectId);
  assert.equal((await store.listProjects()).length, 1);
  assert.equal((await store.getSettings()).revision, configured.config.revision);
  await assert.rejects(service.configure({ revision: configured.config.revision, allowedProviderIds: [provider.id] }), /刷新/);
}));

test("其他有状态引擎共享累计预算，原始输入由后台自动采集", async () => fixture(async (service, store) => {
  await enable(service, "automatic");
  await service.save(entry("构建资源", "构建资源位于 192.0.2.10"));
  for (const runtime of ["claude-code", "pi-agent", "deepseek-harness"] as const) {
    const ctx = context({ sessionId: runtime, sourceId: `${runtime}:first`, providerId: runtime, runtime, prompt: "构建资源输出格式采用 JSON。" });
    const first = await service.prepare(ctx); await service.delivered(ctx, first);
    assert.ok((await store.getContextState(runtime))!.estimatedTokens > 0);
    assert.equal((await service.prepare({ ...ctx, sourceId: `${runtime}:next` })).entries.length, 0);
  }
  assert.equal((await store.listJobs()).total, 3);
}));
