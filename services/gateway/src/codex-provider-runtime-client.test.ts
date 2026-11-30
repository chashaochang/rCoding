import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { CodexProviderRuntimeClient, type CodexProviderRuntimeOptions } from "./codex-provider-runtime-client.js";
import type { CodexAppServerClient } from "./codex-app-server-client.js";
import type { GatewayConfig } from "./config.js";
import type { CodexRuntimeProvider } from "./codex-provider-runtime-config.js";

const official: CodexRuntimeProvider = { id: "official", type: "codex", providerName: "openai", displayName: "官方",
  enabled: true, baseUrl: "", models: [], modelsSource: "manual", order: 1, updatedAt: "now" };
const compatible: CodexRuntimeProvider = { ...official, id: "compatible", type: "openai-compatible", providerName: "proxy",
  baseUrl: "http://proxy.example/v1", apiKey: "proxy-secret", models: ["proxy-model"], order: 0 };

function context(maxInstances = 8, overrides: Partial<CodexProviderRuntimeOptions> = {}) {
  const providers = [official, compatible];
  const children = new Map<string, FakeClient>();
  const homes = new Map<string, string>();
  const ports = new Map<string, number>();
  let prepares = 0;
  class FakeClient {
    events = new EventEmitter();
    requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    responses: Array<{ id: string | number; result: Record<string, unknown> }> = [];
    stops = 0;
    constructor(readonly id: string) {}
    async start() { await Promise.resolve(); }
    async stop() { this.stops++; }
    onConnectionReady(fn: () => void) { this.events.on("connection-ready", fn); return () => this.events.off("connection-ready", fn); }
    onNotification(fn: (message: unknown) => void) { this.events.on("notification", fn); return () => this.events.off("notification", fn); }
    onServerRequest(fn: (message: unknown) => void) { this.events.on("server-request", fn); return () => this.events.off("server-request", fn); }
    async request(method: string, params: Record<string, unknown>) {
      this.requests.push({ method, params });
      if (method === "thread/start" || method === "thread/fork") return { thread: { id: `${this.id}-thread` } };
      if (method === "thread/resume") return { thread: { id: params.threadId } };
      return {};
    }
    async respond(id: string | number, result: Record<string, unknown>) { this.responses.push({ id, result }); }
    async listThreads() { return []; }
    getRequestDiagnostics() { return { connected: true, pendingCount: 0, requests: [] }; }
  }
  const router = new CodexProviderRuntimeClient({ codexAppServerPort: 8899, codexCommandArgs: [] } as unknown as GatewayConfig, {
    getProviders: () => providers,
    getSessions: () => [{ id: "legacy", provider: "codex", providerSessionId: "legacy-thread", providerConfigId: compatible.id }],
    runtimeConfig: { homePath: (id: string) => `/private/${id}`, prepare: async (provider: CodexRuntimeProvider) => {
      prepares++; homes.set(provider.id, `/private/${provider.id}`);
      return { homePath: `/private/${provider.id}`, configPath: `/private/${provider.id}/config.toml`,
        commandOverrides: [], environment: { CODEX_HOME: `/private/${provider.id}` } };
    } },
    allocatePort: async () => 19000 + children.size,
    createClient: (config, _environment, provider) => {
      ports.set(provider.id, config.codexAppServerPort);
      const child = new FakeClient(provider.id); children.set(provider.id, child);
      return child as unknown as CodexAppServerClient;
    }, maxInstances, ...overrides,
  });
  return { router, children, providers, homes, ports, prepareCount: () => prepares };
}

test("连接恢复通知携带 Provider 归属且可退订", async () => {
  const c = context(); const observed: Array<string | undefined> = [];
  const unsubscribe = c.router.onConnectionReady((id) => observed.push(id));
  await c.router.start();
  await c.router.startThread({ providerConfigId: compatible.id });
  c.children.get("official")!.events.emit("connection-ready");
  c.children.get("compatible")!.events.emit("connection-ready");
  assert.deepEqual(observed, [official.id, compatible.id]);
  unsubscribe();
  c.children.get("official")!.events.emit("connection-ready");
  assert.equal(observed.length, 2);
  await c.router.stop();
  assert.equal(c.children.get("official")!.events.listenerCount("connection-ready"), 0);
});

test("两个 Provider 并发启动单飞且 RPC 严格跟随线程归属", async () => {
  const c = context();
  await Promise.all([c.router.start(), c.router.start(), c.router.readAccount()]);
  assert.equal(c.prepareCount(), 1);
  const created = await c.router.startThread({ providerConfigId: compatible.id, modelProvider: "proxy" });
  assert.equal(created.thread?.id, "compatible-thread");
  await c.router.request("turn/start", { threadId: "compatible-thread", input: [] });
  assert.equal(c.children.get("official")?.requests.some((r) => r.method === "turn/start"), false);
  assert.equal(c.children.get("compatible")?.requests.at(-1)?.method, "turn/start");
  assert.equal(c.children.get("compatible")?.requests[0]?.params.providerConfigId, undefined);
  await assert.rejects(c.router.request("turn/interrupt", { threadId: "unknown" }), /codex_thread_provider_unknown/);
  await assert.rejects(c.router.resumeThread("compatible-thread", { providerConfigId: official.id }), /codex_thread_provider_mismatch/);
  await c.router.resumeThread("legacy-thread", { providerConfigId: compatible.id, modelProvider: "old-alias" });
  assert.equal(c.children.get("compatible")?.requests.at(-1)?.params.modelProvider, "proxy");
  await c.router.stop();
});

test("不同实例同号审批保留原始 ID 类型且不会串发", async () => {
  const c = context();
  await c.router.start();
  await c.router.startThread({ providerConfigId: compatible.id });
  const approvals: Array<string | number> = [];
  c.router.onServerRequest((message) => approvals.push(message.id));
  c.children.get("official")!.events.emit("server-request", { id: 7, method: "item/commandExecution/requestApproval" });
  c.children.get("compatible")!.events.emit("server-request", { id: "7", method: "item/commandExecution/requestApproval" });
  assert.notEqual(approvals[0], approvals[1]);
  await c.router.respond(approvals[1]!, { decision: "accept" });
  await c.router.respond(approvals[0]!, { decision: "decline" });
  assert.equal(c.children.get("compatible")!.responses[0]?.id, "7");
  assert.equal(c.children.get("official")!.responses[0]?.id, 7);
  await assert.rejects(c.router.respond(7, {}), /codex_approval_provider_unknown/);
  await c.router.stop();
});

test("多份官方配置不会复用同一端口且账号 RPC 保持明确 ID", async () => {
  const c = context();
  const second = { ...official, id: "official_second", order: 2 };
  c.providers.push(second);
  try {
    await c.router.start();
    await c.router.request("account/read", { providerConfigId: second.id });
    assert.equal(c.ports.get(official.id), 8899);
    assert.notEqual(c.ports.get(second.id), c.ports.get(official.id));
    assert.equal(c.children.get(second.id)?.requests.at(-1)?.method, "account/read");
    assert.equal(c.children.get(official.id)?.requests.length, 0);
  } finally { await c.router.stop(); }
});

test("问答 resolved 保持 Provider 和原生 ID 类型隔离，回应后仍可关联", async () => {
  const c = context();
  await c.router.start();
  await c.router.startThread({ providerConfigId: compatible.id });
  const requests: Array<string | number> = [];
  const resolved: unknown[] = [];
  c.router.onServerRequest((m) => requests.push(m.id));
  c.router.onNotification((m) => { if (m.method === "serverRequest/resolved") resolved.push(m.params?.requestId); });
  for (const id of ["official", "compatible"]) {
    c.children.get(id)!.events.emit("server-request", { id: 7, method: "item/tool/requestUserInput" });
  }
  await c.router.respond(requests[0], { answers: {} });
  for (const id of ["compatible", "official"]) {
    c.children.get(id)!.events.emit("notification", { method: "serverRequest/resolved", params: { requestId: 7 } });
  }
  assert.deepEqual(resolved, [requests[1], requests[0]]);
  await c.router.stop();
});

test("目标重载不影响其他实例，活动线程和满载不能被回收", async () => {
  const c = context(2);
  await c.router.start();
  await c.router.startThread({ providerConfigId: compatible.id });
  c.children.get("compatible")!.events.emit("notification", { method: "turn/started", params: { threadId: "compatible-thread" } });
  assert.throws(() => c.router.assertCanChangeProvider(compatible.id), /codex_provider_runtime_busy/);
  c.children.get("official")!.events.emit("notification", { method: "turn/started", params: { threadId: "official-thread" } });
  c.providers.push({ ...compatible, id: "third", providerName: "third" });
  await assert.rejects(c.router.startThread({ providerConfigId: "third" }), /codex_provider_runtime_capacity/);
  c.children.get("compatible")!.events.emit("notification", { method: "turn/completed", params: { threadId: "compatible-thread" } });
  await c.router.invalidateProvider(compatible.id);
  assert.equal(c.children.get("compatible")!.stops, 1);
  assert.equal(c.children.get("official")!.stops, 0);
  await c.router.stop();
});

test("子线程通知继承实例归属且列表不会批量启动兼容实例", async () => {
  const c = context();
  await c.router.start();
  await c.router.listThreads();
  assert.equal(c.prepareCount(), 1);
  await c.router.startThread({ providerConfigId: compatible.id });
  c.children.get("compatible")!.events.emit("notification", { method: "thread/started", params: { thread: { id: "child-thread" } } });
  await c.router.request("thread/read", { threadId: "child-thread" });
  assert.equal(c.children.get("compatible")!.requests.at(-1)?.params.threadId, "child-thread");
  await c.router.stop();
});

test("总请求预算覆盖归属解析和旧归档恢复，超时不能迟到发送", async () => {
  const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 25));
  const lookup = context(8, { resolveUnboundThread: async () => { await delay(); return compatible.id; } });
  await assert.rejects(lookup.router.request("thread/read", { threadId: "unbound" }, { timeoutMs: 5 }), /超时/);
  assert.equal(lookup.children.size, 0);
  await lookup.router.stop();

  const archive = context(8, { recoverArchive: delay });
  await archive.router.startThread({ providerConfigId: compatible.id });
  const child = archive.children.get(compatible.id)!;
  await assert.rejects(archive.router.resumeThread("legacy-thread", { providerConfigId: compatible.id }, { timeoutMs: 5 }), /超时/);
  assert.equal(child.requests.some((r) => r.method === "thread/resume"), false);
  await archive.router.stop();
});

test("官方登录期间不回收实例，读到成功账号后解除登录占用", async () => {
  const c = context();
  await c.router.request("account/login/start", { providerConfigId: official.id, type: "chatgptDeviceCode" });
  assert.throws(() => c.router.assertCanChangeProvider(official.id), /runtime_busy/);
  // 未完成登录前重新发起官方登录或退出，不被上一轮 10 分钟登录窗口自锁。
  assert.doesNotThrow(() => c.router.assertCanManageOfficialAccount(official.id, "login"));
  assert.doesNotThrow(() => c.router.assertCanManageOfficialAccount(official.id, "logout"));
  const child = c.children.get(official.id)!;
  const original = child.request.bind(child);
  child.request = async (method, params) => method === "account/read"
    ? { account: { type: "chatgpt" } } as unknown as Awaited<ReturnType<typeof original>> : original(method, params);
  await c.router.request("account/read", { providerConfigId: official.id });
  assert.doesNotThrow(() => c.router.assertCanChangeProvider(official.id));
  await c.router.stop();
});

test("账号状态只读冷启动不阻塞官方登录，活动会话仍阻塞登录", async () => {
  let releasePrepare!: () => void;
  const prepareGate = new Promise<void>((resolve) => { releasePrepare = resolve; });
  let gated = true;
  const c = context(8, {
    runtimeConfig: {
      homePath: (id: string) => `/private/${id}`,
      prepare: async (provider: CodexRuntimeProvider) => {
        if (gated && provider.id === official.id) await prepareGate;
        return { homePath: `/private/${provider.id}`, configPath: `/private/${provider.id}/config.toml`,
          commandOverrides: [], environment: { CODEX_HOME: `/private/${provider.id}` } };
      },
    },
  });
  const readPromise = c.router.request("account/read", { providerConfigId: official.id });
  await Promise.resolve();
  assert.doesNotThrow(() => c.router.assertCanManageOfficialAccount(official.id, "login"));
  const loginPromise = c.router.request("account/login/start", { providerConfigId: official.id, type: "chatgptDeviceCode" });
  gated = false;
  releasePrepare();
  await Promise.all([readPromise, loginPromise]);

  c.children.get(official.id)!.events.emit("notification", { method: "turn/started", params: { threadId: "official-turn" } });
  assert.throws(() => c.router.assertCanManageOfficialAccount(official.id, "login"), /codex_provider_runtime_busy/);
  await c.router.stop();
});

test("推理规则更新不打断任务或审批，空闲后单飞重建并恢复原线程", async () => {
  let revision = "one";
  const c = context(8, { getReasoningPolicyRevision: () => revision });
  await c.router.startThread({ providerConfigId: compatible.id });
  const old = c.children.get(compatible.id)!;
  old.events.emit("notification", { method: "turn/started", params: { threadId: "compatible-thread" } });
  let approval: string | number | undefined;
  c.router.onServerRequest((message) => { approval = message.id; });
  old.events.emit("server-request", { id: "approval", method: "item/commandExecution/requestApproval" });
  revision = "two";
  await assert.rejects(c.router.startThread({ providerConfigId: compatible.id }), /reasoning_update_pending/);
  assert.equal(old.stops, 0);
  await c.router.request("turn/interrupt", { threadId: "compatible-thread" });
  await c.router.respond(approval!, { decision: "accept" });
  assert.equal(old.responses[0]?.id, "approval");
  assert.equal(old.stops, 0);
  old.events.emit("notification", { method: "turn/completed", params: { threadId: "compatible-thread" } });
  await Promise.all([c.router.resumeThread("compatible-thread", { providerConfigId: compatible.id }),
    c.router.startThread({ providerConfigId: compatible.id })]);
  assert.equal(old.stops, 1);
  assert.equal(c.prepareCount(), 2);
  assert.notEqual(c.children.get(compatible.id), old);
  await c.router.stop();
});

test("只变更其他协议或无变化保存不重建 Codex 实例", async () => {
  const c = context(8, { getReasoningPolicyRevision: () => "codex-unchanged" });
  await c.router.startThread({ providerConfigId: compatible.id });
  await c.router.resumeThread("compatible-thread", { providerConfigId: compatible.id });
  assert.equal(c.prepareCount(), 1);
  assert.equal(c.children.get(compatible.id)?.stops, 0);
  await c.router.stop();
});


test("Provider 历史发现超过 200 和 10000 条，不批量启动实例", async () => {
  const sessions = Array.from({ length: 10001 }, (_, i) => ({ id: `s-${i}`, provider: "codex",
    providerSessionId: `thread-${i}`, providerConfigId: compatible.id }));
  const c = context(8, { getSessions: () => sessions });
  await c.router.start();
  try {
    const threads = await c.router.listThreads();
    assert.equal(threads.length, 10001);
    assert.equal(threads.at(-1)?.id, "thread-10000");
    assert.equal((await c.router.listThreads(210)).length, 210);
    assert.equal(c.prepareCount(), 1);
  } finally { await c.router.stop(); }
});
