import { EventEmitter } from "node:events";
import net from "node:net";
import { CodexAppServerClient, CodexAppServerTransientError,
  type AppServerThread, type CodexRequestOptions, type JsonRpcNotification, type JsonRpcRequest } from "./codex-app-server-client.js";
import { CodexNotInstalledError } from "./codex-command.js";
import { CodexProviderRuntimeConfig, isolatedCodexEnvironment, type CodexRuntimeProvider,
  type PreparedCodexRuntime } from "./codex-provider-runtime-config.js";
import type { GatewayConfig } from "./config.js";
import { isProviderRuntimeEnabled, type StoredProviderConfig } from "./provider-config.js";
import { getModelReasoningPolicyRevision } from "./model-reasoning-policy.js";

const FRESH_POLICY_METHODS = new Set(["thread/start", "thread/resume", "thread/fork", "turn/start", "thread/settings/update"]);

interface BoundSession {
  id: string; provider?: string; providerConfigId?: string; providerSessionId?: string;
  pastProviderSessionIds?: string[]; status?: string; workspacePath?: string; title?: string;
}
interface RuntimeEntry {
  providerId: string; client?: CodexAppServerClient; ready: Promise<CodexAppServerClient>;
  starting: boolean; inFlight: number; lastUsed: number; activeThreads: Set<string>;
  loadedThreads: Set<string>; unsubscribe: Array<() => void>;
  policyRevision: string;
}
export interface CodexProviderRuntimeOptions {
  getProviders: () => StoredProviderConfig[];
  getProvider?: (id: string) => StoredProviderConfig | undefined;
  getSessions: () => BoundSession[];
  runtimeConfig?: Pick<CodexProviderRuntimeConfig, "homePath" | "prepare">;
  allocatePort?: () => Promise<number>;
  createClient?: (config: GatewayConfig, environment: Record<string, string>, provider: CodexRuntimeProvider) => CodexAppServerClient;
  hasArchive?: (threadId: string) => Promise<boolean>;
  recoverArchive?: (threadId: string, providerId: string, homePath: string) => Promise<void>;
  resolveUnboundThread?: (threadId: string) => Promise<string | undefined>;
  maxInstances?: number;
  getReasoningPolicyRevision?: () => string;
}

async function freePort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const port = (server.address() as net.AddressInfo).port;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

/** 复用原客户端 API，但连接、认证与所有线程 RPC 都按 Provider ID 隔离。 */
export class CodexProviderRuntimeClient extends CodexAppServerClient {
  private readonly runtimes = new Map<string, RuntimeEntry>();
  private readonly threadOwners = new Map<string, string>();
  private readonly routerEvents = new EventEmitter().setMaxListeners(128);
  private readonly approvalOwners = new Map<string, { entry: RuntimeEntry; originalId: string | number }>();
  private readonly nativeRequestIds = new Map<string, string>();
  private readonly changingProviders = new Set<string>();
  private readonly loginDeadlines = new Map<string, number>();
  private readonly awaitingRequests = new Map<string, number>();
  private readonly nonAccountReadRequests = new Map<string, number>();
  private readonly runtimeConfig: Pick<CodexProviderRuntimeConfig, "homePath" | "prepare">;
  private readonly maxInstances: number;
  private sequence = 0;
  private allocation: Promise<void> = Promise.resolve();

  constructor(private readonly gatewayConfig: GatewayConfig, private readonly options: CodexProviderRuntimeOptions) {
    super(gatewayConfig);
    this.runtimeConfig = options.runtimeConfig ?? new CodexProviderRuntimeConfig(gatewayConfig);
    this.maxInstances = Math.min(8, Math.max(1, options.maxInstances ?? 8));
    this.refreshBindings();
  }

  override onNotification(listener: (message: JsonRpcNotification) => void): () => void {
    this.routerEvents.on("notification", listener);
    return () => { this.routerEvents.off("notification", listener); };
  }

  override onConnectionReady(listener: (providerConfigId?: string) => void): () => void {
    this.routerEvents.on("connection-ready", listener);
    return () => { this.routerEvents.off("connection-ready", listener); };
  }

  override onServerRequest(listener: (message: JsonRpcRequest) => void): () => void {
    this.routerEvents.on("server-request", listener);
    return () => { this.routerEvents.off("server-request", listener); };
  }

  override async start(): Promise<void> {
    if (this.gatewayConfig.codexRuntimeAvailable === false) return;
    const official = this.options.getProviders().find((p) => p.type === "codex" && isProviderRuntimeEnabled(p));
    if (official) await this.runtime(official.id);
  }

  getProviderHomePath(providerId: string): string { return this.runtimeConfig.homePath(providerId); }

  async resolveThreadProviderId(threadId: string): Promise<string | undefined> {
    this.refreshBindings();
    const id = this.threadOwners.get(threadId) ?? await this.options.resolveUnboundThread?.(threadId);
    if (id) this.bindThread(threadId, id);
    return id;
  }

  override async stop(): Promise<void> {
    const entries = [...this.runtimes.values()];
    await Promise.all(entries.map(async (entry) => {
      await entry.ready.catch(() => undefined);
      await this.removeEntry(entry);
    }));
    this.approvalOwners.clear();
    this.loginDeadlines.clear();
  }

  override async restart(): Promise<void> {
    // 旧接口只能重启官方实例；不能再因修改一份兼容配置打断其他会话。
    await this.invalidateProvider(this.officialProvider().id);
    await this.start();
  }

  assertCanChangeProvider(providerId: string): void {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    const entry = this.runtimes.get(providerId);
    const activeSession = this.options.getSessions().some((session) => session.providerConfigId === providerId
      && ["starting", "running", "waiting-approval"].includes(session.status ?? ""));
    if (activeSession || (this.awaitingRequests.get(providerId) ?? 0) > 0 || (entry && this.isBusy(entry))) throw new Error("codex_provider_runtime_busy");
  }

  /** 官方账号登录/退出仅需排除活动会话、审批和非状态查询请求，不被只读查询或过期登录窗口自锁。 */
  assertCanManageOfficialAccount(providerId: string, _action: "login" | "logout"): void {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    this.provider(providerId);
    const entry = this.runtimes.get(providerId);
    const activeSession = this.options.getSessions().some((session) => session.providerConfigId === providerId
      && ["starting", "running", "waiting-approval"].includes(session.status ?? ""));
    const hasApproval = entry ? [...this.approvalOwners.values()].some((approval) => approval.entry === entry) : false;
    if (activeSession || (this.nonAccountReadRequests.get(providerId) ?? 0) > 0
      || (entry && (entry.activeThreads.size > 0 || hasApproval))) {
      throw new Error("codex_provider_runtime_busy");
    }
  }

  async invalidateProvider(providerId: string): Promise<void> {
    this.assertCanChangeProvider(providerId);
    this.changingProviders.add(providerId);
    try {
      const entry = this.runtimes.get(providerId);
      if (entry) await this.removeEntry(entry);
    } finally { this.changingProviders.delete(providerId); }
  }

  async withProviderMutation<T>(providerId: string, operation: () => T | Promise<T>): Promise<T> {
    if (this.changingProviders.has(providerId)) throw new Error("codex_provider_runtime_changing");
    this.assertCanChangeProvider(providerId);
    this.changingProviders.add(providerId);
    try {
      return await operation();
    } finally {
      const entry = this.runtimes.get(providerId);
      try { if (entry) await this.removeEntry(entry); }
      finally { this.changingProviders.delete(providerId); }
    }
  }

  override async request<TResponse>(method: string, params: Record<string, unknown>, options: CodexRequestOptions = {}): Promise<TResponse> {
    if (options.signal?.aborted) throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
    const startedAt = Date.now();
    const timeoutMs = Math.min(300_000, Math.max(1, options.timeoutMs ?? this.gatewayConfig.codexAppServerRequestTimeoutMs ?? 60_000));
    const remaining = () => {
      if (options.signal?.aborted) throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
      const budget = timeoutMs - (Date.now() - startedAt);
      if (budget <= 0) throw new CodexAppServerTransientError("timeout", `Codex 请求超时：${method}`);
      return budget;
    };
    const threadId = typeof params.threadId === "string" ? params.threadId : undefined;
    let providerId = typeof params.providerConfigId === "string" ? params.providerConfigId : undefined;
    if (threadId) {
      let owner = this.threadOwners.get(threadId);
      if (!owner) { this.refreshBindings(); owner = this.threadOwners.get(threadId); }
      if (!owner && this.options.resolveUnboundThread) owner = await this.waitWithinBudget(
        this.options.resolveUnboundThread(threadId), remaining(), options.signal);
      if (!owner) throw new Error("codex_thread_provider_unknown");
      if (providerId && providerId !== owner) throw new Error("codex_thread_provider_mismatch");
      providerId = owner;
      this.bindThread(threadId, owner);
    }
    if (!providerId && typeof params.modelProvider === "string") {
      providerId = this.options.getProviders().find((p) => (p.type === "codex" || p.type === "openai-compatible")
        && p.providerName === params.modelProvider)?.id;
      if (!providerId) throw new Error("session_provider_config_missing");
    }
    providerId ??= this.officialProvider().id;
    const provider = this.provider(providerId);
    const startupBudget = remaining();
    const isAccountRead = method === "account/read";
    this.awaitingRequests.set(providerId, (this.awaitingRequests.get(providerId) ?? 0) + 1);
    if (!isAccountRead) this.nonAccountReadRequests.set(providerId, (this.nonAccountReadRequests.get(providerId) ?? 0) + 1);
    let entry: RuntimeEntry;
    try { entry = await this.waitWithinBudget(this.runtime(providerId, FRESH_POLICY_METHODS.has(method)), startupBudget, options.signal); }
    catch (error) {
      this.releaseAwaitingRequest(providerId);
      if (!isAccountRead) this.releaseNonAccountReadRequest(providerId);
      throw error;
    }
    if (options.signal?.aborted) {
      this.releaseAwaitingRequest(providerId);
      if (!isAccountRead) this.releaseNonAccountReadRequest(providerId);
      throw new CodexAppServerTransientError("cancelled", "Codex 请求已取消");
    }
    if (this.runtimes.get(providerId) !== entry
      || (FRESH_POLICY_METHODS.has(method) && entry.policyRevision !== this.reasoningPolicyRevision())) {
      this.releaseAwaitingRequest(providerId);
      if (!isAccountRead) this.releaseNonAccountReadRequest(providerId);
      throw this.reasoningUpdatePending();
    }
    const routed = { ...params };
    delete routed.providerConfigId;
    if (["thread/start", "thread/resume", "thread/fork"].includes(method)) routed.modelProvider = provider.providerName;
    entry.inFlight++;
    entry.lastUsed = Date.now();
    try {
      if (threadId && ["thread/resume", "thread/fork"].includes(method)) {
        if (this.options.recoverArchive) await this.waitWithinBudget(
          this.options.recoverArchive(threadId, providerId, this.runtimeConfig.homePath(providerId)), remaining(), options.signal);
      }
      // 空闲实例被回收后，仅重连是不够的：执行类 RPC 前先恢复它自己的线程。
      if (threadId && !entry.loadedThreads.has(threadId)
        && !["thread/resume", "thread/fork", "thread/read", "thread/items/list", "thread/turns/list", "thread/archive", "thread/unarchive"].includes(method)) {
        if (this.options.recoverArchive) await this.waitWithinBudget(
          this.options.recoverArchive(threadId, providerId, this.runtimeConfig.homePath(providerId)), remaining(), options.signal);
        await entry.client!.resumeThread(threadId, { modelProvider: provider.providerName },
          { ...options, timeoutMs: remaining() });
        entry.loadedThreads.add(threadId);
      }
      if (threadId && ["turn/start", "turn/steer"].includes(method)) entry.activeThreads.add(threadId);
      const response = await entry.client!.request<TResponse>(method, routed,
        { ...options, timeoutMs: remaining() });
      const resultThread = (response as { thread?: AppServerThread } | undefined)?.thread;
      if (method === "account/login/start") this.loginDeadlines.set(providerId, Date.now() + 10 * 60 * 1000);
      if (method === "account/login/cancel" || method === "account/logout") this.loginDeadlines.delete(providerId);
      if (method === "account/read" && (response as { account?: unknown } | undefined)?.account) this.loginDeadlines.delete(providerId);
      if (resultThread?.id) {
        this.bindThread(resultThread.id, providerId);
        if (["thread/start", "thread/resume", "thread/fork"].includes(method)) entry.loadedThreads.add(resultThread.id);
      }
      return response;
    } catch (error) {
      if (threadId && method === "turn/start" && (!(error instanceof CodexAppServerTransientError) || !error.requestSent)) {
        entry.activeThreads.delete(threadId);
      }
      throw error;
    } finally {
      entry.inFlight--;
      entry.lastUsed = Date.now();
      this.releaseAwaitingRequest(providerId);
      if (!isAccountRead) this.releaseNonAccountReadRequest(providerId);
    }
  }

  override async respond(requestId: string | number, result: Record<string, unknown>): Promise<void> {
    const approval = typeof requestId === "string" ? this.approvalOwners.get(requestId) : undefined;
    if (!approval?.entry.client) throw new Error("codex_approval_provider_unknown");
    await approval.entry.client.respond(approval.originalId, result);
    this.approvalOwners.delete(String(requestId));
  }

  override async listThreads(maxThreads = Number.POSITIVE_INFINITY): Promise<AppServerThread[]> {
    this.refreshBindings();
    const limit = Math.max(1, maxThreads);
    const threads = new Map<string, AppServerThread>();
    // 只读取已经启动的实例，不因历史列表请求拉起全部 65 份配置。
    for (const entry of this.runtimes.values()) {
      if (entry.starting || !entry.client) continue;
      for (const thread of await entry.client.listThreads(limit - threads.size)) {
        this.bindThread(thread.id, entry.providerId);
        threads.set(thread.id, thread);
        if (threads.size >= limit) return [...threads.values()];
      }
    }
    for (const session of this.options.getSessions()) {
      if (threads.size >= limit) break;
      if ((session.provider ?? "codex") !== "codex" || !session.providerConfigId) continue;
      const config = this.options.getProviders().find((p) => p.id === session.providerConfigId);
      if (!config || !isProviderRuntimeEnabled(config)) continue;
      const id = session.providerSessionId || session.id;
      if (!threads.has(id) && (!this.options.hasArchive || await this.options.hasArchive(id))) {
        threads.set(id, { id, preview: session.title, cwd: session.workspacePath });
      }
    }
    return [...threads.values()];
  }

  override getRequestDiagnostics() {
    const snapshots = [...this.runtimes.entries()].map(([id, entry]) => ({ id, diagnostics: entry.client?.getRequestDiagnostics() }));
    return { connected: snapshots.some((s) => s.diagnostics?.connected),
      pendingCount: snapshots.reduce((count, s) => count + (s.diagnostics?.pendingCount ?? 0), 0),
      requests: snapshots.flatMap((s) => (s.diagnostics?.requests ?? []).map((r) => ({ ...r, id: `${s.id}:${r.id}` }))).slice(0, 20) };
  }

  private provider(id: string): CodexRuntimeProvider {
    const provider = this.options.getProvider ? this.options.getProvider(id) : this.options.getProviders().find((p) => p.id === id);
    if (!provider || (provider.type !== "codex" && provider.type !== "openai-compatible")) throw new Error("session_provider_config_missing");
    if (!isProviderRuntimeEnabled(provider)) throw new Error("session_provider_config_disabled");
    return provider;
  }

  private officialProvider(): CodexRuntimeProvider {
    const provider = this.options.getProviders().find((p) => p.type === "codex");
    if (!provider) throw new Error("official_codex_provider_missing");
    return this.provider(provider.id);
  }

  private refreshBindings(): void {
    for (const session of this.options.getSessions()) {
      if ((session.provider ?? "codex") !== "codex" || !session.providerConfigId) continue;
      this.bindThread(session.providerSessionId || session.id, session.providerConfigId);
      for (const id of session.pastProviderSessionIds ?? []) this.bindThread(id, session.providerConfigId);
    }
  }

  private bindThread(threadId: string, providerId: string): void {
    const owner = this.threadOwners.get(threadId);
    if (owner && owner !== providerId) throw new Error("codex_thread_provider_mismatch");
    this.threadOwners.set(threadId, providerId);
  }

  private isBusy(entry: RuntimeEntry): boolean {
    return entry.starting || entry.inFlight > 0 || entry.activeThreads.size > 0
      || (this.awaitingRequests.get(entry.providerId) ?? 0) > 0
      || (this.loginDeadlines.get(entry.providerId) ?? 0) > Date.now()
      || [...this.approvalOwners.values()].some((approval) => approval.entry === entry);
  }

  private async waitWithinBudget<T>(operation: Promise<T>, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new CodexAppServerTransientError("timeout", "Codex 请求等待超时")), timeoutMs);
      timer.unref();
      const abort = () => finish(new CodexAppServerTransientError("cancelled", "Codex 请求已取消"));
      let settled = false;
      const finish = (error?: unknown, value?: T) => {
        if (settled) return;
        settled = true; clearTimeout(timer); signal?.removeEventListener("abort", abort);
        if (error) reject(error); else resolve(value!);
      };
      signal?.addEventListener("abort", abort, { once: true });
      operation.then((value) => finish(undefined, value), (error) => finish(error));
      if (signal?.aborted) abort();
    });
  }

  private reasoningPolicyRevision(): string {
    return this.options.getReasoningPolicyRevision?.() ?? getModelReasoningPolicyRevision("codex");
  }

  private reasoningUpdatePending(): CodexAppServerTransientError {
    return new CodexAppServerTransientError("overloaded", "codex_model_reasoning_update_pending: 模型推理级别正在应用，请在当前任务结束后重试。");
  }

  private policyUpdateBlocked(entry: RuntimeEntry): boolean {
    // 排队的新请求可以共同等待单飞刷新；执行、审批和账号授权不能被重建打断。
    return entry.starting || entry.inFlight > 0 || entry.activeThreads.size > 0
      || (this.loginDeadlines.get(entry.providerId) ?? 0) > Date.now()
      || [...this.approvalOwners.values()].some((approval) => approval.entry === entry);
  }

  private async runtime(providerId: string, requireFreshPolicy = false): Promise<RuntimeEntry> {
    if (this.changingProviders.has(providerId)) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_changing");
    const provider = this.provider(providerId);
    const existing = this.runtimes.get(providerId);
    if (existing) {
      await existing.ready;
      const stale = existing.policyRevision !== this.reasoningPolicyRevision();
      if (!stale || this.policyUpdateBlocked(existing)) {
        if (stale && requireFreshPolicy) throw this.reasoningUpdatePending();
        if (!existing.client?.getRequestDiagnostics().connected) {
          existing.loadedThreads.clear();
          await existing.client?.start();
        }
        return existing;
      }
    }
    // 只串行化名额预留/回收；不同 Provider 的进程握手可以并行。
    let release!: () => void;
    const previous = this.allocation;
    this.allocation = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    let entry: RuntimeEntry;
    try {
      if (this.changingProviders.has(providerId)) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_changing");
      let raced = this.runtimes.get(providerId);
      if (raced && raced.policyRevision !== this.reasoningPolicyRevision()) {
        if (this.policyUpdateBlocked(raced)) {
          if (requireFreshPolicy) throw this.reasoningUpdatePending();
        } else {
          await this.removeEntry(raced);
          raced = undefined;
        }
      }
      if (raced) entry = raced;
      else {
        if (this.runtimes.size >= this.maxInstances) {
          const idle = [...this.runtimes.values()].filter((candidate) => !this.isBusy(candidate))
            .sort((a, b) => a.lastUsed - b.lastUsed)[0];
          if (!idle) throw new CodexAppServerTransientError("overloaded", "codex_provider_runtime_capacity");
          await this.removeEntry(idle);
        }
        entry = { providerId, starting: true, inFlight: 0, lastUsed: Date.now(), activeThreads: new Set(),
          loadedThreads: new Set(), unsubscribe: [], policyRevision: this.reasoningPolicyRevision(),
          ready: undefined as unknown as Promise<CodexAppServerClient> };
        this.runtimes.set(providerId, entry);
        entry.ready = this.createRuntime(entry, this.provider(providerId)).catch(async (error) => {
          await this.removeEntry(entry); throw error;
        }).finally(() => { entry.starting = false; });
      }
    } finally { release(); }
    await entry.ready;
    return entry;
  }

  private async createRuntime(entry: RuntimeEntry, provider: CodexRuntimeProvider): Promise<CodexAppServerClient> {
    if (this.gatewayConfig.codexRuntimeAvailable === false) {
      throw new CodexNotInstalledError();
    }
    const prepared: PreparedCodexRuntime = await this.runtimeConfig.prepare(provider);
    // 只有首份官方配置使用固定健康检查端口，其他官方账号也必须独占端口。
    const primaryOfficialId = this.options.getProviders().find((item) => item.type === "codex")?.id;
    const port = provider.id === primaryOfficialId && this.gatewayConfig.codexAppServerPort > 0
      ? this.gatewayConfig.codexAppServerPort : await (this.options.allocatePort ?? freePort)();
    const config = { ...this.gatewayConfig, codexAppServerPort: port, codexConfigPath: prepared.configPath,
      codexCommandArgs: [...(this.gatewayConfig.codexCommandArgs ?? []), ...prepared.commandOverrides] };
    const client = this.options.createClient?.(config, prepared.environment, provider)
      ?? new CodexAppServerClient(config, prepared.environment, { isolated: true,
        environment: isolatedCodexEnvironment(process.env, prepared.environment) });
    entry.client = client;
    if (typeof client.onConnectionReady === "function") {
      entry.unsubscribe.push(client.onConnectionReady(() => this.routerEvents.emit("connection-ready", provider.id)));
    }
    entry.unsubscribe.push(client.onNotification((message) => this.receiveNotification(entry, message)));
    entry.unsubscribe.push(client.onServerRequest((message) => {
      if (this.approvalOwners.size >= this.maxInstances * 128) {
        void client.stop();
        return;
      }
      const id = `codex:${provider.id}:${++this.sequence}`;
      this.approvalOwners.set(id, { entry, originalId: message.id });
      // 已回应但未收到 resolved 的历史关联有上限，活动请求仍由 approvalOwners 保护。
      if (this.nativeRequestIds.size >= this.maxInstances * 128) {
        for (const [key, mapped] of this.nativeRequestIds) {
          if (!this.approvalOwners.has(mapped)) { this.nativeRequestIds.delete(key); break; }
        }
      }
      this.nativeRequestIds.set(JSON.stringify([entry.providerId, message.id]), id);
      this.routerEvents.emit("server-request", { ...message, id });
    }));
    await client.start();
    return client;
  }

  private receiveNotification(entry: RuntimeEntry, message: JsonRpcNotification): void {
    if (message.method === "serverRequest/resolved") {
      const key = JSON.stringify([entry.providerId, message.params?.requestId]);
      const routedId = this.nativeRequestIds.get(key);
      if (routedId) {
        message = { ...message, params: { ...message.params, requestId: routedId } };
        this.nativeRequestIds.delete(key);
        this.approvalOwners.delete(routedId);
      }
    }
    if (message.method === "account/login/completed") this.loginDeadlines.delete(entry.providerId);
    const thread = message.params?.thread as AppServerThread | undefined;
    const threadId = typeof message.params?.threadId === "string" ? message.params.threadId : thread?.id;
    if (threadId) {
      try { this.bindThread(threadId, entry.providerId); } catch { return; }
      if (message.method === "turn/started") entry.activeThreads.add(threadId);
      if (message.method === "turn/completed" || message.method === "thread/closed") entry.activeThreads.delete(threadId);
      if (message.method === "thread/started") entry.loadedThreads.add(threadId);
    }
    if (message.method.startsWith("account/") && this.options.getProviders().find((p) => p.id === entry.providerId)?.type !== "codex") return;
    this.routerEvents.emit("notification", { ...message, params: { ...message.params, providerConfigId: entry.providerId } });
  }

  private async removeEntry(entry: RuntimeEntry): Promise<void> {
    // 确认自有进程退出后才释放名额；停止失败不能丢失 PID 跟踪或复用端口。
    await entry.client?.stop();
    if (this.runtimes.get(entry.providerId) === entry) this.runtimes.delete(entry.providerId);
    entry.unsubscribe.splice(0).forEach((unsubscribe) => unsubscribe());
    for (const [id, approval] of this.approvalOwners) if (approval.entry === entry) this.approvalOwners.delete(id);
    for (const [key] of this.nativeRequestIds) {
      if (JSON.parse(key)[0] === entry.providerId) this.nativeRequestIds.delete(key);
    }
    this.loginDeadlines.delete(entry.providerId);
  }

  private releaseAwaitingRequest(providerId: string): void {
    const count = (this.awaitingRequests.get(providerId) ?? 1) - 1;
    if (count > 0) this.awaitingRequests.set(providerId, count);
    else this.awaitingRequests.delete(providerId);
  }

  private releaseNonAccountReadRequest(providerId: string): void {
    const count = (this.nonAccountReadRequests.get(providerId) ?? 1) - 1;
    if (count > 0) this.nonAccountReadRequests.set(providerId, count);
    else this.nonAccountReadRequests.delete(providerId);
  }
}
