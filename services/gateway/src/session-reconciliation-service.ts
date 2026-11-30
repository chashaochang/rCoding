import type { JsonRpcNotification } from "./codex-app-server-client.js";
import type { ServerMessage } from "./protocol.js";
import type { RemoteSession } from "./session.js";
import { matchesReconciliationTarget, reconciliationTarget,
  type ReconciliationResult, type ReconciliationTarget } from "./codex-session-reconciliation.js";

interface PendingCheck { target: ReconciliationTarget; nextCheckAt: number; failures: number }
interface ReplayedTurn { turnId: string; itemIds: Set<string>; terminal: boolean; expiresAt: number }
interface ReconciliationHost {
  listSessions: () => RemoteSession[];
  getSession: (sessionId: string) => RemoteSession | undefined;
  reconcile: (target: ReconciliationTarget, signal: AbortSignal) => Promise<ReconciliationResult>;
}
interface ReconciliationOptions {
  now?: () => number;
  intervalMs?: number;
  maxPerPass?: number;
  log?: (event: Record<string, unknown>) => void;
}

/** 调度仅保留活动/待补齐轮次；网络错误退避，不能根据静默时间推断任务失败。 */
export class SessionReconciliationService {
  private readonly pending = new Map<string, PendingCheck>();
  private readonly replayed = new Map<string, ReplayedTurn>();
  private readonly now: () => number;
  private readonly intervalMs: number;
  private readonly maxPerPass: number;
  private readonly log: (event: Record<string, unknown>) => void;
  private controller = new AbortController();
  private timer?: NodeJS.Timeout;
  private inFlight?: Promise<void>;
  private enabled = false;
  private stopped = false;
  private checkingSessionId?: string;
  private totalChecks = 0;
  private recoveredChecks = 0;
  private recoveredItems = 0;
  private errors = 0;
  private lastResult?: Record<string, unknown>;

  constructor(private readonly host: ReconciliationHost, options: ReconciliationOptions = {}) {
    this.now = options.now ?? Date.now;
    this.intervalMs = options.intervalMs ?? 30_000;
    this.maxPerPass = options.maxPerPass ?? 4;
    this.log = options.log ?? ((event) => console.info("[session-reconciliation]", JSON.stringify(event)));
  }

  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.stopped = false;
    this.controller = new AbortController();
    this.seed(true);
    this.schedule(0);
  }

  async stop(): Promise<void> {
    this.enabled = false;
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.controller.abort();
    await this.inFlight;
  }

  watch(session: RemoteSession, immediate = false): void {
    const target = reconciliationTarget(session);
    if (!target) return;
    const existing = this.pending.get(session.id);
    if (existing && matchesReconciliationTarget(session, existing.target)) {
      if (immediate) { existing.nextCheckAt = this.now(); existing.failures = 0; }
      return;
    }
    const lastUpdated = Date.parse(session.lastUpdatedAt);
    this.pending.set(session.id, { target, failures: 0, nextCheckAt: immediate ? this.now()
      : Math.min(this.now(), Number.isFinite(lastUpdated) ? lastUpdated : this.now()) + this.intervalMs });
  }

  connectionReady(providerConfigId?: string): void {
    for (const session of this.host.listSessions()) {
      if (providerConfigId === undefined || session.providerConfigId === providerConfigId) this.watch(session, true);
    }
    for (const entry of this.pending.values()) {
      if (providerConfigId === undefined || entry.target.providerConfigId === providerConfigId) {
        entry.nextCheckAt = this.now(); entry.failures = 0;
      }
    }
    this.schedule(0);
  }

  observe(session: RemoteSession, message: JsonRpcNotification): void {
    const params = message.params ?? {};
    const turnId = params.turnId ?? (params.turn as { id?: string } | undefined)?.id;
    const current = this.pending.get(session.id);
    if (message.method === "turn/completed") {
      if (current?.target.turnId === turnId) this.pending.delete(session.id);
      return;
    }
    if (message.method === "turn/started" && turnId !== this.replayed.get(session.id)?.turnId) this.replayed.delete(session.id);
    this.watch(session);
    const entry = this.pending.get(session.id);
    if (!entry || (turnId && turnId !== entry.target.turnId)) return;
    if (message.method === "thread/status/changed" && (params.status as { type?: string } | undefined)?.type === "idle") {
      // 留一秒给正常 turn/completed 到达，避免每一轮正常完成都读取原生归档。
      entry.nextCheckAt = this.now() + 1_000;
      this.schedule(1_000);
    } else if (session.activeTurnId === entry.target.turnId) {
      entry.nextCheckAt = this.now() + this.intervalMs;
      entry.failures = 0;
    }
  }

  recordReplayed(event: ServerMessage): void {
    if (event.type !== "session-output" || !event.sessionId) return;
    const json = event.payload.jsonPayload as { turnId?: string; turn?: { id?: string }; item?: { id?: string } } | undefined;
    const turnId = json?.turnId ?? json?.turn?.id;
    if (!turnId) return;
    const existing = this.replayed.get(event.sessionId);
    const record = existing?.turnId === turnId ? existing : { turnId, itemIds: new Set<string>(), terminal: false, expiresAt: 0 };
    if (event.payload.eventType === "item/completed" && json?.item?.id && record.itemIds.size < 5_000) record.itemIds.add(json.item.id);
    if (event.payload.eventType === "turn/completed") record.terminal = true;
    record.expiresAt = this.now() + 15 * 60_000;
    this.replayed.delete(event.sessionId);
    this.replayed.set(event.sessionId, record);
    // 只保存标识，不缓存回复内容；最近 16 段补齐的轮次用于抑制迟到的重复通知。
    while (this.replayed.size > 16) this.replayed.delete(this.replayed.keys().next().value!);
  }

  ignoreLateNotification(sessionId: string, message: JsonRpcNotification): boolean {
    const record = this.replayed.get(sessionId);
    if (!record) return false;
    if (this.now() >= record.expiresAt) { this.replayed.delete(sessionId); return false; }
    const params = message.params ?? {};
    if ((params.turnId ?? (params.turn as { id?: string } | undefined)?.id) !== record.turnId) return false;
    return message.method === "turn/completed" ? record.terminal
      : message.method === "item/completed" && record.itemIds.has(String((params.item as { id?: string } | undefined)?.id));
  }

  checkNow(): Promise<void> {
    if (this.inFlight) return this.inFlight;
    if (this.stopped) return Promise.resolve();
    const task = this.checkPass().finally(() => {
      if (this.inFlight === task) this.inFlight = undefined;
      this.schedule(this.intervalMs);
    });
    this.inFlight = task;
    return task;
  }

  diagnostics() {
    return { enabled: this.enabled, pendingCount: this.pending.size, checkingSessionId: this.checkingSessionId,
      totalChecks: this.totalChecks, recoveredChecks: this.recoveredChecks, recoveredItems: this.recoveredItems,
      errors: this.errors, lastResult: this.lastResult };
  }

  private seed(immediate = false): void {
    for (const [id, entry] of this.pending) {
      if (!matchesReconciliationTarget(this.host.getSession(id), entry.target)) this.pending.delete(id);
    }
    for (const session of this.host.listSessions()) this.watch(session, immediate);
  }

  private schedule(delayMs: number): void {
    if (!this.enabled || this.stopped || this.inFlight) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.checkNow(); }, delayMs);
    this.timer.unref();
  }

  private async checkPass(): Promise<void> {
    this.seed();
    const due = [...this.pending.values()].filter((entry) => entry.nextCheckAt <= this.now())
      .sort((a, b) => a.nextCheckAt - b.nextCheckAt).slice(0, this.maxPerPass);
    for (const entry of due) {
      if (this.stopped) break;
      const id = entry.target.sessionId;
      if (this.pending.get(id) !== entry) continue;
      this.checkingSessionId = id;
      this.totalChecks++;
      try {
        const result = await this.host.reconcile(entry.target, this.controller.signal);
        if (this.stopped) break;
        this.lastResult = { sessionId: id, turnId: entry.target.turnId, ...result };
        if (result.kind === "recovered") {
          this.recoveredChecks++; this.recoveredItems += result.recoveredItems;
          this.log({ event: "recovered", ...this.lastResult });
        }
        if (this.pending.get(id) !== entry) continue;
        if (result.kind === "recovered" || result.kind === "obsolete") this.pending.delete(id);
        else { entry.failures = 0; entry.nextCheckAt = this.now() + this.intervalMs; }
      } catch (error) {
        if (this.stopped) break;
        this.errors++;
        entry.failures++;
        const retryMs = Math.min(300_000, this.intervalMs * 2 ** Math.min(4, entry.failures - 1));
        entry.nextCheckAt = this.now() + retryMs;
        // 上游异常可能包含请求或认证信息；日志仅允许内部错误码与异常类型。
        const reason = error instanceof Error && /^[a-z_]{1,100}$/.test(error.message)
          ? error.message : error instanceof Error ? error.name : "unknown";
        this.lastResult = { sessionId: id, turnId: entry.target.turnId, kind: "retry", reason, retryMs };
        this.log({ event: "retry", ...this.lastResult });
      } finally { this.checkingSessionId = undefined; }
    }
  }
}
